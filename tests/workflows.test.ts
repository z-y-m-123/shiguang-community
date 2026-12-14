import { afterEach, beforeEach, expect, it } from 'vitest'
import request from 'supertest'
import { createDatabase } from '../server/db.js'
import { createApp } from '../server/app.js'
let db: ReturnType<typeof createDatabase>
let app: ReturnType<typeof createApp>
beforeEach(() => {
  db = createDatabase(':memory:')
  app = createApp(db)
})
afterEach(() => db.close())
async function member(email = 'member@example.com') {
  const client = request.agent(app)
  if (email === 'member@example.com')
    await client.post('/api/auth/login').send({ email, password: 'welcome2026' }).expect(200)
  else
    await client
      .post('/api/auth/register')
      .send({ email, name: '社区成员', password: 'example-password' })
      .expect(201)
  return client
}
const message = '我在图书馆门口看到耳机充电盒，已交给社区服务台，请核对。'
it('shares the contact hint only with the accepted responder', async () => {
  const owner = await member(),
    first = await member('first@example.com'),
    second = await member('second@example.com')
  for (const client of [first, second])
    await client.post('/api/reports/r-2/tips').send({ message }).expect(201)
  await first.post('/api/reports/r-2/tips').send({ message }).expect(409)
  await first.get('/api/reports/r-2/claims').expect(403)
  const replies = (await owner.get('/api/reports/r-2/claims')).body
  expect(replies[0]).not.toHaveProperty('claimantEmail')
  const mine = await first.get('/api/my/responses')
  expect(mine.body[0].contactHint).toBeNull()
  await owner
    .patch('/api/claims/' + mine.body[0].id)
    .send({ decision: 'approve' })
    .expect(200)
  expect((await first.get('/api/my/responses')).body[0]).toMatchObject({
    status: 'approved',
    contactHint: '站内认领后核验'
  })
  expect((await second.get('/api/my/responses')).body[0]).toMatchObject({
    status: 'rejected',
    contactHint: null
  })
})
it('closes pending claims when a report is resolved manually', async () => {
  const owner = await member(),
    guest = await member('guest@example.com')
  await guest.post('/api/reports/r-1/claims').send({ message }).expect(201)
  const id = (await guest.get('/api/my/responses')).body[0].id
  await owner.patch('/api/reports/r-1/resolve').expect(200)
  await owner
    .patch('/api/claims/' + id)
    .send({ decision: 'approve' })
    .expect(409)
  expect((await guest.get('/api/my/responses')).body[0].status).toBe('rejected')
})
it('accepts exactly one of two competing requests and counts a gift once', async () => {
  const owner = await member(),
    a = await member('a@example.com'),
    b = await member('b@example.com')
  for (const client of [a, b])
    await client.post('/api/community/items/ci-2/requests').send({ message }).expect(201)
  const pending = (await owner.get('/api/community/items/ci-2/requests')).body
  const results = await Promise.all(
    pending.map(({ id }: { id: string }) =>
      owner.patch('/api/community/requests/' + id).send({ decision: 'approve' })
    )
  )
  expect(results.map((r) => r.status).sort()).toEqual([200, 409])
  const winner = (await a.get('/api/my/community-items')).body.requests[0].status === 'approved' ? a : b
  const complete = '/api/community/items/ci-2/complete'
  await (winner === a ? b : a).patch(complete).expect(403)
  for (let i = 0; i < 2; i++)
    expect((await owner.patch(complete)).body.status).toBe('awaiting_confirmation')
  const mine = (await owner.get('/api/my/community-items')).body.items
  expect(mine.find((i: { id: string }) => i.id === 'ci-2')).toMatchObject({
    ownerConfirmed: true,
    requesterConfirmed: false
  })
  expect((await request(app).get('/api/community/summary')).body.gifts).toBe(0)
  await winner.patch(complete).expect(200)
  await winner.patch(complete).expect(409)
  expect((await request(app).get('/api/community/summary')).body).toMatchObject({
    gifts: 1,
    fulfilled: 1
  })
})
it('excludes expired loans even if a request was made before expiry', async () => {
  const owner = await member(),
    guest = await member('guest@example.com')
  await guest.post('/api/community/items/ci-1/requests').send({ message }).expect(201)
  const id = (await guest.get('/api/my/community-items')).body.requests[0].id
  db.prepare("UPDATE community_items SET available_until='2000-01-01T00:00:00Z' WHERE id='ci-1'").run()
  await owner
    .patch('/api/community/requests/' + id)
    .send({ decision: 'approve' })
    .expect(409)
  expect((await request(app).get('/api/community/items?mode=lend')).body).toEqual([])
  expect((await request(app).get('/api/community/summary')).body.active).toBe(1)
  await guest.post('/api/community/items/ci-1/requests').send({ message }).expect(404)
})
it('searches literal wildcards and escape characters', async () => {
  db.prepare("UPDATE reports SET title='100%_!纯棉' WHERE id='r-1'").run()
  for (const q of ['%', '_', '!', '%_!'])
    expect((await request(app).get('/api/reports').query({ q })).body.total).toBe(1)
})
