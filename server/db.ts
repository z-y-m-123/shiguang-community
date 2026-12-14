import Database from 'better-sqlite3'
import bcrypt from 'bcryptjs'

export function createDatabase(filename = process.env.DB_PATH ?? 'data/shiguang.sqlite') {
  const db = new Database(filename)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','admin')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('lost','found')),
      title TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL,
      location TEXT NOT NULL, happened_at TEXT NOT NULL, contact_hint TEXT NOT NULL,
      author_id TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','published','resolved','rejected')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS claims (
      id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES reports(id), claimant_id TEXT NOT NULL REFERENCES users(id),
      message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(report_id, claimant_id)
    );
    CREATE INDEX IF NOT EXISTS reports_browse ON reports(status, kind, category, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS one_approved_claim ON claims(report_id) WHERE status='approved';
    CREATE INDEX IF NOT EXISTS claims_report ON claims(report_id, status);
    CREATE TABLE IF NOT EXISTS community_items (
      id TEXT PRIMARY KEY, mode TEXT NOT NULL CHECK(mode IN ('lend','give')),
      title TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL,
      location TEXT NOT NULL, available_until TEXT, author_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'listed' CHECK(status IN ('listed','reserved','completed','withdrawn')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS item_requests (
      id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES community_items(id),
      requester_id TEXT NOT NULL REFERENCES users(id), message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','declined','cancelled')),
      owner_confirmed_at TEXT, requester_confirmed_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(item_id, requester_id)
    );
    CREATE INDEX IF NOT EXISTS community_items_browse ON community_items(status, mode, created_at DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS one_approved_request ON item_requests(item_id) WHERE status='approved';
    CREATE INDEX IF NOT EXISTS item_requests_item ON item_requests(item_id, status);
  `)
  // Keep existing local databases usable when the handoff workflow is upgraded.
  const requestColumns = new Set(
    (db.prepare('PRAGMA table_info(item_requests)').all() as Array<{ name: string }>).map(
      (column) => column.name
    )
  )
  if (!requestColumns.has('owner_confirmed_at'))
    db.exec('ALTER TABLE item_requests ADD COLUMN owner_confirmed_at TEXT')
  if (!requestColumns.has('requester_confirmed_at'))
    db.exec('ALTER TABLE item_requests ADD COLUMN requester_confirmed_at TEXT')
  if (process.env.NODE_ENV === 'production') {
    if (db.prepare("SELECT id FROM users WHERE id IN ('u-member','u-admin')").get())
      throw new Error('Use a separate database without demo accounts in production')
    return db
  }
  const addUser = db.prepare(
    'INSERT OR IGNORE INTO users (id,email,display_name,password_hash,role) VALUES (@id,@email,@name,@hash,@role)'
  )
  addUser.run({
    id: 'u-member',
    email: 'member@example.com',
    name: '小林',
    hash: bcrypt.hashSync('welcome2026', 10),
    role: 'member'
  })
  addUser.run({
    id: 'u-admin',
    email: 'admin@example.com',
    name: '社区管理员',
    hash: bcrypt.hashSync('moderate2026', 10),
    role: 'admin'
  })
  const count = (db.prepare('SELECT count(*) AS n FROM reports').get() as { n: number }).n
  if (count === 0) {
    const insert =
      db.prepare(`INSERT INTO reports (id,kind,title,category,description,location,happened_at,contact_hint,author_id,status)
      VALUES (@id,@kind,@title,@category,@description,@location,@happened,@contact,'u-member','published')`)
    const seed = db.transaction(() => {
      insert.run({
        id: 'r-1',
        kind: 'found',
        title: '中央广场拾到一把透明长柄伞',
        category: '雨伞',
        description: '周二傍晚在一楼靠窗座位附近发现，伞柄有浅蓝色挂绳。已交至图书馆服务台。',
        location: '中央广场 · 图书馆',
        happened: '2026-12-10T17:30:00.000Z',
        contact: '图书馆一楼服务台'
      })
      insert.run({
        id: 'r-2',
        kind: 'lost',
        title: '寻找黑色无线耳机充电盒',
        category: '数码产品',
        description: '黑色椭圆盒，盒面有一枚银色星星贴纸。最后一次确认在图书馆附近。',
        location: '中央广场 · 图书馆',
        happened: '2026-12-11T10:00:00.000Z',
        contact: '站内认领后核验'
      })
      insert.run({
        id: 'r-3',
        kind: 'found',
        title: '一串带橙色绳结的钥匙',
        category: '证件与钥匙',
        description: '约三把钥匙和一个圆形门禁扣，没有可识别个人信息。',
        location: '中央广场 · 社区中心',
        happened: '2026-12-12T12:15:00.000Z',
        contact: '社区中心服务台'
      })
    })
    seed()
  }
  const itemCount = (db.prepare('SELECT count(*) AS n FROM community_items').get() as { n: number }).n
  if (itemCount === 0) {
    const insertItem =
      db.prepare(`INSERT INTO community_items(id,mode,title,category,description,location,available_until,author_id,status)
      VALUES(@id,@mode,@title,@category,@description,@location,@available,'u-member','listed')`)
    insertItem.run({
      id: 'ci-1',
      mode: 'lend',
      title: '可以借用的六角扳手套装',
      category: '工具',
      description: '常用规格齐全，适合自行车和家具简单维修。借用时请确认配件数量，使用后擦拭归还。',
      location: '中央广场 · 社区工具柜',
      available: new Date(Date.now() + 30 * 86400000).toISOString()
    })
    insertItem.run({
      id: 'ci-2',
      mode: 'give',
      title: '赠送一盆好养的绿萝',
      category: '生活用品',
      description: '换办公室后多出一盆绿萝，长势很好，连盆一起送给需要的人。请自带袋子或纸箱。',
      location: '中央广场 · 图书馆东门',
      available: null
    })
  }
  return db
}
