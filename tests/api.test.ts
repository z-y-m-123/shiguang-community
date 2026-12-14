import { afterEach, describe, expect, it } from 'vitest'
import request from 'supertest'
import { createApp } from '../server/app.js'
import { createDatabase } from '../server/db.js'

const db = createDatabase(':memory:')
const app = createApp(db)
const cookie = (response: request.Response) => response.headers['set-cookie']?.[0]?.split(';')[0] ?? ''
afterEach(() => db.exec(`DELETE FROM claims; DELETE FROM reports WHERE id NOT IN ('r-1','r-2','r-3')`))

describe('Shiguang API', () => {
  it('requires login and never returns contact hints publicly', async () => {
    const blocked = await request(app).post('/api/reports').send({})
    expect(blocked.status).toBe(401)
    const publicList = await request(app).get('/api/reports')
    expect(publicList.status).toBe(200)
    expect(publicList.body.items[0]).not.toHaveProperty('contactHint')
  })
  it('validates reports, submits to moderation, and only publishes after admin approval', async () => {
    const member = cookie(
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'member@example.com', password: 'welcome2026' })
    )
    const created = await request(app).post('/api/reports').set('Cookie', member).send({
      kind: 'found',
      title: '银色保温杯',
      category: '其他',
      description: '银色杯身，底部贴有一张小熊贴纸，杯盖有轻微凹痕。',
      location: '中央广场 · 图书馆',
      happenedAt: '2026-12-13T07:30:00.000Z',
      contactHint: '请站内联系'
    })
    expect(created.status).toBe(201)
    expect(created.body.status).toBe('pending')
    expect((await request(app).get('/api/reports?q=保温杯')).body.total).toBe(0)
    const admin = cookie(
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'admin@example.com', password: 'moderate2026' })
    )
    const queue = await request(app).get('/api/moderation/reports').set('Cookie', admin)
    expect(queue.body.some((item: { id: string }) => item.id === created.body.id)).toBe(true)
    expect(
      (
        await request(app)
          .patch(`/api/moderation/reports/${created.body.id}`)
          .set('Cookie', admin)
          .send({ decision: 'publish' })
      ).status
    ).toBe(200)
    expect((await request(app).get('/api/reports?q=保温杯')).body.total).toBe(1)
  })
  it('enforces claim ownership and atomically resolves an item after approval', async () => {
    const member = cookie(
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'member@example.com', password: 'welcome2026' })
    )
    const owner = await request(app)
      .post('/api/auth/register')
      .send({ email: 'owner@example.com', name: '王同学', password: 'safe-password-2026' })
    const ownerCookie = cookie(owner)
    const created = await request(app).post('/api/reports').set('Cookie', ownerCookie).send({
      kind: 'found',
      title: '实验楼拾到一本蓝色笔记本',
      category: '书籍文具',
      description: '蓝色封面，首页写有课程代码，内页夹着一张手绘电路图。',
      location: '中央广场 · 实验楼',
      happenedAt: '2026-12-12T08:00:00.000Z',
      contactHint: '服务台'
    })
    const admin = cookie(
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'admin@example.com', password: 'moderate2026' })
    )
    await request(app)
      .patch(`/api/moderation/reports/${created.body.id}`)
      .set('Cookie', admin)
      .send({ decision: 'publish' })
    const applied = await request(app)
      .post(`/api/reports/${created.body.id}/claims`)
      .set('Cookie', member)
      .send({ message: '封面内侧有我写的名字缩写，最后一页贴了红色电路图说明。' })
    expect(applied.status).toBe(201)
    const claimList = await request(app)
      .get(`/api/reports/${created.body.id}/claims`)
      .set('Cookie', ownerCookie)
    expect(claimList.body).toHaveLength(1)
    const denied = await request(app)
      .patch(`/api/claims/${claimList.body[0].id}`)
      .set('Cookie', member)
      .send({ decision: 'approve' })
    expect(denied.status).toBe(403)
    const accepted = await request(app)
      .patch(`/api/claims/${claimList.body[0].id}`)
      .set('Cookie', ownerCookie)
      .send({ decision: 'approve' })
    expect(accepted.body.status).toBe('approved')
    expect((await request(app).get(`/api/reports/${created.body.id}`)).status).toBe(404)
  })
  it('paginates and safely filters reports', async () => {
    const result = await request(app).get('/api/reports?kind=found&limit=1&page=1')
    expect(result.status).toBe(200)
    expect(result.body.items).toHaveLength(1)
    expect(result.body.pages).toBeGreaterThan(1)
    expect((await request(app).get('/api/reports?limit=99')).status).toBe(400)
  })
  it('runs a community lending cycle and counts only completed handoffs', async () => {
    const owner = cookie(
      await request(app)
        .post('/api/auth/login')
        .send({ email: 'member@example.com', password: 'welcome2026' })
    )
    const guest = cookie(
      await request(app)
        .post('/api/auth/register')
        .send({ email: 'borrower@example.com', name: '借用同学', password: 'safe-password-2026' })
    )
    const created = await request(app)
      .post('/api/community/items')
      .set('Cookie', owner)
      .send({
        mode: 'lend',
        title: '可借用的电动螺丝刀',
        category: '工具',
        description: '电量充足，配有常用批头，适合小型家具维修，请在借用后按时归还。',
        location: '社区服务台',
        availableUntil: new Date(Date.now() + 86400000).toISOString()
      })
    expect(created.status).toBe(201)
    expect(created.body.status).toBe('listed')
    expect(
      (
        await request(app)
          .post(`/api/community/items/${created.body.id}/requests`)
          .set('Cookie', owner)
          .send({ message: '我想修理书架，周末使用后会在周日归还。' })
      ).status
    ).toBe(400)
    const applied = await request(app)
      .post(`/api/community/items/${created.body.id}/requests`)
      .set('Cookie', guest)
      .send({ message: '我想修理书架，周末使用后会在周日归还。' })
    expect(applied.status).toBe(201)
    const requests = await request(app)
      .get(`/api/community/items/${created.body.id}/requests`)
      .set('Cookie', owner)
    expect(requests.body).toHaveLength(1)
    expect(
      (await request(app).get(`/api/community/items/${created.body.id}/requests`).set('Cookie', guest))
        .status
    ).toBe(403)
    expect(
      (
        await request(app)
          .patch(`/api/community/requests/${requests.body[0].id}`)
          .set('Cookie', guest)
          .send({ decision: 'approve' })
      ).status
    ).toBe(403)
    expect((await request(app).get('/api/community/summary')).body.returns).toBe(0)
    expect(
      (
        await request(app)
          .patch(`/api/community/requests/${requests.body[0].id}`)
          .set('Cookie', owner)
          .send({ decision: 'approve' })
      ).body.status
    ).toBe('approved')
    expect(
      (await request(app).get(`/api/community/items/${created.body.id}/requests`).set('Cookie', owner))
        .body[0].requesterName
    ).toBe('借用同学')
    const myActivity = await request(app).get('/api/my/community-items').set('Cookie', guest)
    expect(myActivity.body.requests[0]).toMatchObject({
      itemId: created.body.id,
      status: 'approved',
      ownerName: '小林'
    })
    expect((await request(app).get('/api/community/summary')).body.fulfilled).toBe(0)
    const outsider = cookie(
      await request(app)
        .post('/api/auth/register')
        .send({ email: 'outsider@example.com', name: '旁观成员', password: 'safe-password-2026' })
    )
    expect(
      (
        await request(app)
          .patch(`/api/community/items/${created.body.id}/complete`)
          .set('Cookie', outsider)
      ).status
    ).toBe(403)
    expect(
      (await request(app).patch(`/api/community/items/${created.body.id}/complete`).set('Cookie', guest))
        .body.status
    ).toBe('awaiting_confirmation')
    expect((await request(app).get('/api/community/summary')).body.fulfilled).toBe(0)
    const confirmations = await request(app)
      .get(`/api/community/items/${created.body.id}/requests`)
      .set('Cookie', owner)
    expect(confirmations.body[0]).toMatchObject({ ownerConfirmed: false, requesterConfirmed: true })
    expect(
      (await request(app).patch(`/api/community/items/${created.body.id}/complete`).set('Cookie', owner))
        .body.status
    ).toBe('completed')
    expect(
      (await request(app).patch(`/api/community/items/${created.body.id}/complete`).set('Cookie', owner))
        .status
    ).toBe(409)
    const summary = (await request(app).get('/api/community/summary')).body
    expect(summary.returns).toBe(1)
    expect(summary.fulfilled).toBe(1)
  })
})
