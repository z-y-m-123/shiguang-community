import crypto from 'node:crypto'
import express, { type NextFunction, type Request, type Response } from 'express'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import type Database from 'better-sqlite3'
import { createDatabase } from './db.js'

type User = { id: string; email: string; display_name: string; role: 'member' | 'admin' }
type AuthedRequest = Request & { user?: User }
const JWT_SECRET = process.env.SESSION_SECRET ?? crypto.randomBytes(32).toString('hex')
const cookieName = 'shiguang_session'
const reportInput = z.object({
  kind: z.enum(['lost', 'found']),
  title: z.string().trim().min(5).max(100),
  category: z.enum(['数码产品', '证件与钥匙', '雨伞', '衣物配饰', '书籍文具', '其他']),
  description: z.string().trim().min(15).max(1200),
  location: z.string().trim().min(3).max(100),
  happenedAt: z.string().datetime(),
  contactHint: z.string().trim().min(3).max(100)
})

function parseCookies(header = ''): Record<string, string> {
  return Object.fromEntries(
    header
      .split(';')
      .map((part) => part.trim().split(/=(.*)/s).slice(0, 2))
      .filter(([key, value]) => key && value !== undefined)
      .map(([key, value]) => [key, decodeURIComponent(value)])
  )
}
function setSession(res: Response, token: string) {
  res.setHeader(
    'Set-Cookie',
    `${cookieName}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=28800${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
  )
}

export function createApp(db: Database.Database = createDatabase(':memory:')) {
  const app = express()
  app.disable('x-powered-by')
  app.use(helmet({ contentSecurityPolicy: false }))
  app.use(express.json({ limit: '64kb' }))
  app.use(
    ['/api/auth/login', '/api/auth/register'],
    rateLimit({ windowMs: 60_000, limit: 15, standardHeaders: 'draft-8', legacyHeaders: false })
  )
  app.get('/api/health', (_req, res) =>
    res.json({ status: 'ok', demo: process.env.NODE_ENV !== 'production' })
  )
  app.post('/api/auth/register', async (req, res) => {
    const parsed = z
      .object({
        email: z.string().email().max(254),
        name: z.string().trim().min(2).max(30),
        password: z.string().min(10).max(100)
      })
      .safeParse(req.body)
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: '注册信息不符合要求', details: parsed.error.flatten().fieldErrors })
    const { email, name, password } = parsed.data
    const id = crypto.randomUUID()
    try {
      db.prepare('INSERT INTO users (id,email,display_name,password_hash) VALUES (?,?,?,?)').run(
        id,
        email.toLowerCase(),
        name,
        await bcrypt.hash(password, 12)
      )
    } catch {
      return res.status(409).json({ error: '该邮箱已经注册' })
    }
    const user = db.prepare('SELECT id,email,display_name,role FROM users WHERE id=?').get(id) as User
    setSession(res, jwt.sign({ sub: id }, JWT_SECRET, { expiresIn: '8h', issuer: 'shiguang' }))
    res.status(201).json({ user: publicUser(user) })
  })
  app.post('/api/auth/login', async (req, res) => {
    const parsed = z
      .object({ email: z.string().email().max(254), password: z.string().min(1).max(100) })
      .safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: '请输入有效邮箱和密码' })
    const row = db
      .prepare('SELECT id,email,display_name,password_hash,role FROM users WHERE email=?')
      .get(parsed.data.email.toLowerCase()) as (User & { password_hash: string }) | undefined
    if (!row || !(await bcrypt.compare(parsed.data.password, row.password_hash)))
      return res.status(401).json({ error: '邮箱或密码不正确' })
    setSession(res, jwt.sign({ sub: row.id }, JWT_SECRET, { expiresIn: '8h', issuer: 'shiguang' }))
    res.json({ user: publicUser(row) })
  })
  app.post('/api/auth/logout', (_req, res) => {
    res.setHeader('Set-Cookie', `${cookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`)
    res.status(204).end()
  })
  const auth = (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const token = parseCookies(req.headers.cookie)[cookieName]
      const claims = jwt.verify(token ?? '', JWT_SECRET, { issuer: 'shiguang' }) as jwt.JwtPayload
      const user = db
        .prepare('SELECT id,email,display_name,role FROM users WHERE id=?')
        .get(claims.sub) as User | undefined
      if (!user) return res.status(401).json({ error: '请先登录' })
      req.user = user
      next()
    } catch {
      return res.status(401).json({ error: '请先登录' })
    }
  }
  const admin = (req: AuthedRequest, res: Response, next: NextFunction) =>
    req.user?.role === 'admin' ? next() : res.status(403).json({ error: '需要管理员权限' })
  app.get('/api/auth/me', auth, (req: AuthedRequest, res) => res.json({ user: publicUser(req.user!) }))
  app.get('/api/reports', (req, res) => {
    const query = z
      .object({
        kind: z.enum(['lost', 'found']).optional(),
        category: z.string().max(30).optional(),
        q: z.string().trim().max(100).optional(),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(30).default(12)
      })
      .safeParse(req.query)
    if (!query.success) return res.status(400).json({ error: '搜索条件无效' })
    const { kind, category, q, page, limit } = query.data
    const where = ['status = ?']
    const args: unknown[] = ['published']
    if (kind) {
      where.push('kind = ?')
      args.push(kind)
    }
    if (category) {
      where.push('category = ?')
      args.push(category)
    }
    if (q) {
      where.push(
        "(title LIKE ? ESCAPE '!' OR description LIKE ? ESCAPE '!' OR location LIKE ? ESCAPE '!')"
      )
      args.push(`%${escapeLike(q)}%`, `%${escapeLike(q)}%`, `%${escapeLike(q)}%`)
    }
    const clause = where.join(' AND ')
    const total = (
      db.prepare(`SELECT count(*) AS n FROM reports WHERE ${clause}`).get(...args) as { n: number }
    ).n
    const items = db
      .prepare(
        `SELECT r.*,u.display_name AS author_name FROM reports r JOIN users u ON u.id=r.author_id WHERE ${clause
          .replace(/\bstatus\b/g, 'r.status')
          .replace(/\bkind\b/g, 'r.kind')
          .replace(/\bcategory\b/g, 'r.category')} ORDER BY r.created_at DESC, r.id LIMIT ? OFFSET ?`
      )
      .all(...args, limit, (page - 1) * limit)
    res.json({ items: items.map(publicReport), page, limit, total, pages: Math.ceil(total / limit) })
  })
  app.get('/api/reports/:id', (req, res) => {
    const item = db
      .prepare(
        "SELECT r.*,u.display_name AS author_name FROM reports r JOIN users u ON u.id=r.author_id WHERE r.id=? AND r.status='published'"
      )
      .get(req.params.id)
    return item ? res.json(publicReport(item)) : res.status(404).json({ error: '没有找到这条信息' })
  })
  app.post('/api/reports', auth, (req: AuthedRequest, res) => {
    const parsed = reportInput.safeParse(req.body)
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: '请检查信息内容', details: parsed.error.flatten().fieldErrors })
    const item = parsed.data
    const id = crypto.randomUUID()
    db.prepare(
      `INSERT INTO reports(id,kind,title,category,description,location,happened_at,contact_hint,author_id) VALUES(?,?,?,?,?,?,?,?,?)`
    ).run(
      id,
      item.kind,
      item.title,
      item.category,
      item.description,
      item.location,
      item.happenedAt,
      item.contactHint,
      req.user!.id
    )
    const created = db
      .prepare(
        'SELECT r.*,u.display_name AS author_name FROM reports r JOIN users u ON u.id=r.author_id WHERE r.id=?'
      )
      .get(id)
    res.status(201).json(publicReport(created))
  })
  app.post(['/api/reports/:id/claims', '/api/reports/:id/tips'], auth, (req: AuthedRequest, res) => {
    const parsed = z.object({ message: z.string().trim().min(20).max(500) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: '请提供至少 20 字的物品特征用于核验' })
    const report = db
      .prepare("SELECT * FROM reports WHERE id=? AND status='published'")
      .get(req.params.id) as { id: string; kind: string; author_id: string } | undefined
    if (!report) return res.status(404).json({ error: '没有找到这条招领信息' })
    const expectedKind = req.path.endsWith('/tips') ? 'lost' : 'found'
    if (report.kind !== expectedKind) return res.status(400).json({ error: '请按线索类型提交信息' })
    if (report.author_id === req.user!.id)
      return res.status(400).json({ error: '不能回应自己发布的信息' })
    try {
      db.prepare('INSERT INTO claims(id,report_id,claimant_id,message) VALUES(?,?,?,?)').run(
        crypto.randomUUID(),
        report.id,
        req.user!.id,
        parsed.data.message
      )
    } catch {
      return res.status(409).json({ error: '你已回应过该线索' })
    }
    res.status(201).json({ status: 'pending', message: '信息已提交，等待发布者核验' })
  })
  app.get('/api/reports/:id/claims', auth, (req: AuthedRequest, res) => {
    const owner = db.prepare('SELECT author_id FROM reports WHERE id=?').get(req.params.id) as
      { author_id: string } | undefined
    if (!owner) return res.status(404).json({ error: '没有找到这条信息' })
    if (owner.author_id !== req.user!.id && req.user!.role !== 'admin')
      return res.status(403).json({ error: '只有发布者可以查看认领申请' })
    const claims = db
      .prepare(
        'SELECT c.id,c.message,c.status,c.created_at,u.display_name AS claimant_name FROM claims c JOIN users u ON u.id=c.claimant_id WHERE c.report_id=? ORDER BY c.created_at DESC'
      )
      .all(req.params.id)
    res.json(
      claims.map((value) => {
        const c = value as Record<string, unknown>
        return {
          id: c.id,
          message: c.message,
          status: c.status,
          createdAt: c.created_at,
          claimantName: c.claimant_name
        }
      })
    )
  })
  app.patch('/api/claims/:id', auth, (req: AuthedRequest, res) => {
    const parsed = z.object({ decision: z.enum(['approve', 'reject']) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: '审核操作无效' })
    const claim = db
      .prepare(
        'SELECT c.status,r.id AS report_id,r.author_id,r.status AS report_status FROM claims c JOIN reports r ON r.id=c.report_id WHERE c.id=?'
      )
      .get(req.params.id) as
      { status: string; report_id: string; author_id: string; report_status: string } | undefined
    if (!claim) return res.status(404).json({ error: '认领申请不存在' })
    if (claim.author_id !== req.user!.id && req.user!.role !== 'admin')
      return res.status(403).json({ error: '只有发布者可以处理认领申请' })
    if (claim.status !== 'pending' || claim.report_status !== 'published')
      return res.status(409).json({ error: '该申请已经处理' })
    const next = parsed.data.decision === 'approve' ? 'approved' : 'rejected'
    const apply = db.transaction(() => {
      db.prepare("UPDATE claims SET status=? WHERE id=? AND status='pending'").run(next, req.params.id)
      if (next === 'approved') {
        db.prepare("UPDATE reports SET status='resolved' WHERE id=? AND status='published'").run(
          claim.report_id
        )
        db.prepare(
          "UPDATE claims SET status='rejected' WHERE report_id=? AND id<>? AND status='pending'"
        ).run(claim.report_id, req.params.id)
      }
    })
    apply()
    res.json({ status: next })
  })
  app.get('/api/my/responses', auth, (req: AuthedRequest, res) => {
    const responses = db
      .prepare(
        `SELECT c.id,c.status,c.message,r.kind,r.title,r.location,
      CASE WHEN c.status='approved' THEN r.contact_hint END AS contactHint
      FROM claims c JOIN reports r ON r.id=c.report_id
      WHERE c.claimant_id=? ORDER BY c.created_at DESC,c.id`
      )
      .all(req.user!.id)
    res.json(responses)
  })
  app.get('/api/my/reports', auth, (req: AuthedRequest, res) => {
    const rows = db
      .prepare(
        'SELECT r.*,u.display_name AS author_name FROM reports r JOIN users u ON u.id=r.author_id WHERE r.author_id=? ORDER BY r.created_at DESC'
      )
      .all(req.user!.id)
    res.json(
      rows.map((value) => {
        const row = value as Record<string, unknown>
        return { ...publicReport(row), contactHint: row.contact_hint }
      })
    )
  })
  app.patch('/api/reports/:id/resolve', auth, (req: AuthedRequest, res) => {
    const report = db.prepare('SELECT author_id,status FROM reports WHERE id=?').get(req.params.id) as
      { author_id: string; status: string } | undefined
    if (!report) return res.status(404).json({ error: '没有找到这条信息' })
    if (report.author_id !== req.user!.id && req.user!.role !== 'admin')
      return res.status(403).json({ error: '只有发布者可以更新状态' })
    if (report.status !== 'published') return res.status(409).json({ error: '当前状态不能标记为已解决' })
    db.transaction(() => {
      db.prepare("UPDATE reports SET status='resolved' WHERE id=? AND status='published'").run(
        req.params.id
      )
      db.prepare("UPDATE claims SET status='rejected' WHERE report_id=? AND status='pending'").run(
        req.params.id
      )
    }).immediate()
    res.json({ status: 'resolved' })
  })
  app.get('/api/moderation/reports', auth, admin, (_req, res) => {
    const rows = db
      .prepare(
        "SELECT r.*,u.display_name AS author_name FROM reports r JOIN users u ON u.id=r.author_id WHERE r.status='pending' ORDER BY r.created_at"
      )
      .all()
    res.json(rows.map(publicReport))
  })
  app.patch('/api/moderation/reports/:id', auth, admin, (req, res) => {
    const parsed = z.object({ decision: z.enum(['publish', 'reject']) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: '审核操作无效' })
    const update = db
      .prepare("UPDATE reports SET status=? WHERE id=? AND status='pending'")
      .run(parsed.data.decision === 'publish' ? 'published' : 'rejected', req.params.id)
    if (!update.changes) return res.status(404).json({ error: '待审核信息不存在' })
    res.json({ status: parsed.data.decision === 'publish' ? 'published' : 'rejected' })
  })
  const communityItemInput = z.object({
    mode: z.enum(['lend', 'give']),
    title: z.string().trim().min(5).max(100),
    category: z.enum(['工具', '生活用品', '书籍文具', '数码产品', '其他']),
    description: z.string().trim().min(20).max(800),
    location: z.string().trim().min(3).max(100),
    availableUntil: z.string().datetime().nullable().optional()
  })
  app.get('/api/community/summary', (_req, res) => {
    const totals = db
      .prepare(
        `SELECT
      COUNT(*) FILTER (WHERE i.status='listed' AND (i.mode='give' OR julianday(i.available_until)>julianday('now'))) AS active,
      COUNT(*) FILTER (WHERE i.mode='give' AND i.status='completed' AND q.id IS NOT NULL) AS gifts,
      COUNT(*) FILTER (WHERE i.mode='lend' AND i.status='completed' AND q.id IS NOT NULL) AS returns
      FROM community_items i LEFT JOIN item_requests q ON q.item_id=i.id AND q.status='approved'
      AND q.owner_confirmed_at IS NOT NULL AND q.requester_confirmed_at IS NOT NULL`
      )
      .get() as { active: number; gifts: number; returns: number }
    res.json({ ...totals, fulfilled: totals.gifts + totals.returns })
  })
  app.get('/api/community/items', (req, res) => {
    const parsed = z.object({ mode: z.enum(['lend', 'give']).optional() }).safeParse(req.query)
    if (!parsed.success) return res.status(400).json({ error: '筛选条件无效' })
    const rows = db
      .prepare(
        `SELECT i.*,u.display_name AS author_name FROM community_items i JOIN users u ON u.id=i.author_id WHERE i.status='listed' AND (i.mode='give' OR julianday(i.available_until)>julianday('now')) ${parsed.data.mode ? 'AND i.mode=?' : ''} ORDER BY i.created_at DESC`
      )
      .all(...(parsed.data.mode ? [parsed.data.mode] : []))
    res.json(rows.map(communityItem))
  })
  app.post('/api/community/items', auth, (req: AuthedRequest, res) => {
    const parsed = communityItemInput.safeParse(req.body)
    if (!parsed.success)
      return res
        .status(400)
        .json({ error: '请检查物品信息', details: parsed.error.flatten().fieldErrors })
    const item = parsed.data
    if (item.mode === 'lend' && (!item.availableUntil || Date.parse(item.availableUntil) <= Date.now()))
      return res.status(400).json({ error: '请设置可借用截止日期' })
    const id = crypto.randomUUID()
    db.prepare(
      'INSERT INTO community_items(id,mode,title,category,description,location,available_until,author_id) VALUES(?,?,?,?,?,?,?,?)'
    ).run(
      id,
      item.mode,
      item.title,
      item.category,
      item.description,
      item.location,
      item.mode === 'give' ? null : item.availableUntil,
      req.user!.id
    )
    const row = db
      .prepare(
        'SELECT i.*,u.display_name AS author_name FROM community_items i JOIN users u ON u.id=i.author_id WHERE i.id=?'
      )
      .get(id)
    res.status(201).json(communityItem(row))
  })
  app.post('/api/community/items/:id/requests', auth, (req: AuthedRequest, res) => {
    const parsed = z.object({ message: z.string().trim().min(10).max(300) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: '请简单说明用途和预计归还时间' })
    const item = db
      .prepare(
        "SELECT id,mode,author_id FROM community_items WHERE id=? AND status='listed' AND (mode='give' OR julianday(available_until)>julianday('now'))"
      )
      .get(req.params.id) as { id: string; mode: string; author_id: string } | undefined
    if (!item) return res.status(404).json({ error: '这件物品暂不可申请' })
    if (item.author_id === req.user!.id) return res.status(400).json({ error: '不能申请自己发布的物品' })
    try {
      db.prepare('INSERT INTO item_requests(id,item_id,requester_id,message) VALUES(?,?,?,?)').run(
        crypto.randomUUID(),
        item.id,
        req.user!.id,
        parsed.data.message
      )
    } catch {
      return res.status(409).json({ error: '你已经申请过这件物品' })
    }
    res.status(201).json({ status: 'pending', message: '申请已送达发布者' })
  })
  app.get('/api/my/community-items', auth, (req: AuthedRequest, res) => {
    const items = db
      .prepare(
        "SELECT i.*,u.display_name AS author_name,q.owner_confirmed_at,q.requester_confirmed_at FROM community_items i JOIN users u ON u.id=i.author_id LEFT JOIN item_requests q ON q.item_id=i.id AND q.status='approved' WHERE i.author_id=? ORDER BY i.created_at DESC"
      )
      .all(req.user!.id)
      .map((value) => {
        const row = value as Record<string, unknown>
        return {
          ...communityItem(row),
          ownerConfirmed: Boolean(row.owner_confirmed_at),
          requesterConfirmed: Boolean(row.requester_confirmed_at)
        }
      })
    const requests = db
      .prepare(
        'SELECT q.id,q.item_id,q.message,q.status,q.created_at,q.owner_confirmed_at,q.requester_confirmed_at,i.title,i.mode,i.location,i.available_until,i.status AS item_status,u.display_name AS owner_name FROM item_requests q JOIN community_items i ON i.id=q.item_id JOIN users u ON u.id=i.author_id WHERE q.requester_id=? ORDER BY q.created_at DESC'
      )
      .all(req.user!.id)
      .map((value) => {
        const row = value as Record<string, unknown>
        return {
          id: row.id,
          itemId: row.item_id,
          title: row.title,
          mode: row.mode,
          message: row.message,
          status: row.status,
          itemStatus: displayItemStatus(row.item_status, row.available_until),
          createdAt: row.created_at,
          location: row.location,
          ownerName: row.owner_name,
          ownerConfirmed: Boolean(row.owner_confirmed_at),
          requesterConfirmed: Boolean(row.requester_confirmed_at)
        }
      })
    res.json({ items, requests })
  })
  app.get('/api/community/items/:id/requests', auth, (req: AuthedRequest, res) => {
    const item = db.prepare('SELECT author_id FROM community_items WHERE id=?').get(req.params.id) as
      { author_id: string } | undefined
    if (!item) return res.status(404).json({ error: '没有找到这件物品' })
    if (item.author_id !== req.user!.id) return res.status(403).json({ error: '只有发布者可以查看申请' })
    const requests = db
      .prepare(
        'SELECT q.id,q.message,q.status,q.created_at,q.owner_confirmed_at,q.requester_confirmed_at,u.display_name AS requester_name FROM item_requests q JOIN users u ON u.id=q.requester_id WHERE q.item_id=? ORDER BY q.created_at DESC'
      )
      .all(req.params.id)
    res.json(
      requests.map((value) => {
        const row = value as Record<string, unknown>
        return {
          id: row.id,
          message: row.message,
          status: row.status,
          createdAt: row.created_at,
          requesterName: row.requester_name,
          ownerConfirmed: Boolean(row.owner_confirmed_at),
          requesterConfirmed: Boolean(row.requester_confirmed_at)
        }
      })
    )
  })
  app.patch('/api/community/requests/:id', auth, (req: AuthedRequest, res) => {
    const parsed = z.object({ decision: z.enum(['approve', 'decline']) }).safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: '申请处理操作无效' })
    const row = db
      .prepare(
        'SELECT q.status,i.id AS item_id,i.author_id,i.status AS item_status FROM item_requests q JOIN community_items i ON i.id=q.item_id WHERE q.id=?'
      )
      .get(req.params.id) as
      { status: string; item_id: string; author_id: string; item_status: string } | undefined
    if (!row) return res.status(404).json({ error: '申请不存在' })
    if (row.author_id !== req.user!.id) return res.status(403).json({ error: '只有发布者可以处理申请' })
    if (row.status !== 'pending') return res.status(409).json({ error: '该申请已处理' })
    if (parsed.data.decision === 'approve' && row.item_status !== 'listed')
      return res.status(409).json({ error: '物品已被预订或已过期' })
    const apply = db.transaction(() => {
      const next = parsed.data.decision === 'approve' ? 'approved' : 'declined'
      db.prepare("UPDATE item_requests SET status=? WHERE id=? AND status='pending'").run(
        next,
        req.params.id
      )
      if (next === 'approved') {
        const changed = db
          .prepare(
            "UPDATE community_items SET status='reserved' WHERE id=? AND status='listed' AND (mode='give' OR julianday(available_until)>julianday('now'))"
          )
          .run(row.item_id)
        if (!changed.changes) throw new Error('ITEM_ALREADY_RESERVED')
        db.prepare(
          "UPDATE item_requests SET status='declined' WHERE item_id=? AND id<>? AND status='pending'"
        ).run(row.item_id, req.params.id)
      }
    })
    try {
      apply.immediate()
    } catch (error) {
      if ((error as Error).message === 'ITEM_ALREADY_RESERVED')
        return res.status(409).json({ error: '物品已被预订或已过期' })
      throw error
    }
    res.json({ status: parsed.data.decision === 'approve' ? 'approved' : 'declined' })
  })
  app.patch('/api/community/items/:id/complete', auth, (req: AuthedRequest, res) => {
    const item = db
      .prepare(
        "SELECT i.author_id,i.mode,q.id AS request_id,q.requester_id FROM community_items i JOIN item_requests q ON q.item_id=i.id AND q.status='approved' WHERE i.id=? AND i.status='reserved'"
      )
      .get(req.params.id) as
      { author_id: string; mode: string; request_id: string; requester_id: string } | undefined
    if (!item) return res.status(409).json({ error: '当前物品没有待确认的交接' })
    const isOwner = item.author_id === req.user!.id
    const isRequester = item.requester_id === req.user!.id
    if (!isOwner && !isRequester) return res.status(403).json({ error: '只有交接双方可以确认' })
    const column = isOwner ? 'owner_confirmed_at' : 'requester_confirmed_at'
    const outcome = db
      .transaction(() => {
        db.prepare(
          `UPDATE item_requests SET ${column}=COALESCE(${column},CURRENT_TIMESTAMP) WHERE id=? AND status='approved'`
        ).run(item.request_id)
        const confirmations = db
          .prepare('SELECT owner_confirmed_at,requester_confirmed_at FROM item_requests WHERE id=?')
          .get(item.request_id) as {
          owner_confirmed_at: string | null
          requester_confirmed_at: string | null
        }
        if (confirmations.owner_confirmed_at && confirmations.requester_confirmed_at) {
          db.prepare(
            "UPDATE community_items SET status='completed' WHERE id=? AND status='reserved'"
          ).run(req.params.id)
          return 'completed'
        }
        return 'awaiting_confirmation'
      })
      .immediate()
    res.json({ status: outcome, confirmedBy: isOwner ? 'owner' : 'requester', mode: item.mode })
  })
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('request failed', err.message)
    res.status(500).json({ error: '服务暂时不可用' })
  })
  return app
}
function publicUser(user: User) {
  return { id: user.id, email: user.email, name: user.display_name, role: user.role }
}
function publicReport(value: unknown) {
  const r = value as Record<string, unknown>
  return {
    id: r.id,
    kind: r.kind,
    title: r.title,
    category: r.category,
    description: r.description,
    location: r.location,
    happenedAt: r.happened_at,
    authorName: r.author_name,
    status: r.status,
    createdAt: r.created_at
  }
}
function displayItemStatus(status: unknown, until: unknown) {
  return status === 'listed' && typeof until === 'string' && Date.parse(until) <= Date.now()
    ? 'expired'
    : status
}
function communityItem(value: unknown) {
  const r = value as Record<string, unknown>
  return {
    id: r.id,
    mode: r.mode,
    title: r.title,
    category: r.category,
    description: r.description,
    location: r.location,
    availableUntil: r.available_until,
    authorName: r.author_name,
    status: displayItemStatus(r.status, r.available_until),
    createdAt: r.created_at
  }
}
function escapeLike(value: string) {
  return value.replace(/[!%_]/g, (character) => '!' + character)
}
