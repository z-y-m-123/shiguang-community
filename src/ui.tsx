import { useEffect, useState } from 'react'
import {
  ArrowRight,
  Check,
  MapPin,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  UserRound,
  X
} from 'lucide-react'
import { api } from './api'
import { CommunityLoop } from './community.js'
type User = { id: string; email: string; name: string; role: 'member' | 'admin' }
type Report = {
  id: string
  kind: 'lost' | 'found'
  title: string
  category: string
  description: string
  location: string
  happenedAt: string
  authorName: string
  status: string
  contactHint?: string
}
type Results = { items: Report[]; page: number; pages: number; total: number }
type ClaimRecord = { id: string; message: string; status: string; claimantName: string }
type Reply = {
  id: string
  kind: string
  title: string
  status: string
  message: string
  contactHint: string | null
}
const stateLabel: Record<string, string> = {
  pending: '待审核',
  published: '已公开',
  resolved: '已完成',
  rejected: '未通过'
}
function localTime() {
  const d = new Date()
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

const categories = ['全部', '数码产品', '证件与钥匙', '雨伞', '衣物配饰', '书籍文具', '其他']
export function App() {
  const [user, setUser] = useState<User | null>(null),
    [list, setList] = useState<Report[]>([]),
    [kind, setKind] = useState('all'),
    [category, setCategory] = useState('全部'),
    [q, setQuery] = useState(''),
    [page, setPage] = useState(1),
    [pages, setPages] = useState(1),
    [total, setTotal] = useState(0),
    [view, setView] = useState('feed'),
    [modal, setModal] = useState(''),
    [selected, setSelected] = useState<Report | null>(null),
    [err, setError] = useState(''),
    [toast, setToast] = useState(''),
    [busy, setBusy] = useState(false),
    [register, setRegister] = useState(false),
    [claims, setClaims] = useState<Record<string, ClaimRecord[]>>({})
  const [login, setLogin] = useState({ email: '', password: '', name: '' }),
    [claim, setClaim] = useState(''),
    [form, setForm] = useState({
      kind: 'lost',
      title: '',
      category: '数码产品',
      description: '',
      location: '',
      happenedAt: localTime(),
      contactHint: ''
    })
  function changeView(next: string) {
    if (next === view) return
    setList([])
    setResponses([])
    setClaims({})
    setLoading(true)
    setView(next)
  }
  const [demo, setDemo] = useState(false)
  const [responses, setResponses] = useState<Reply[]>([])
  const [revision, refresh] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  useEffect(() => {
    api<{ user: User }>('/api/auth/me')
      .then((r) => setUser(r.user))
      .catch(() => {})
    api<{ demo: boolean }>('/api/health')
      .then((r) => setDemo(r.demo))
      .catch(() => {})
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    const fetchList = async () => {
      setLoading(true)
      setLoadError('')
      setList([])
      setResponses([])
      setClaims({})
      const options = { signal: controller.signal }
      try {
        if (view === 'mine') {
          const [mine, replies] = await Promise.all([
            api<Report[]>('/api/my/reports', options),
            api<Reply[]>('/api/my/responses', options)
          ])
          setList(mine)
          setResponses(replies)
        } else if (view === 'moderation')
          setList(await api<Report[]>('/api/moderation/reports', options))
        else {
          const p = new URLSearchParams({ page: String(page), limit: '9' })
          if (kind !== 'all') p.set('kind', kind)
          if (category !== '全部') p.set('category', category)
          if (q.trim()) p.set('q', q.trim())
          const r = await api<Results>('/api/reports?' + p, options)
          setList(r.items)
          setPages(r.pages)
          setTotal(r.total)
        }
      } catch (e) {
        if (!controller.signal.aborted) setLoadError((e as Error).message)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void fetchList()
    return () => controller.abort()
  }, [page, kind, category, q, view, revision, user?.id])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 2800)
    return () => clearTimeout(t)
  }, [toast])
  const open = (name: string, item?: Report) => {
    setError('')
    if (item) setSelected(item)
    setClaim('')
    setModal(name)
  }
  const reportSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/api/reports', {
        method: 'POST',
        body: JSON.stringify({ ...form, happenedAt: new Date(form.happenedAt).toISOString() })
      })
      setModal('')
      setToast('信息已提交，审核通过后公开展示')
      setForm({ ...form, title: '', description: '', location: '', contactHint: '' })
      changeView('mine')
      refresh((v) => v + 1)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const claimSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api(`/api/reports/${selected?.id}/${selected?.kind === 'lost' ? 'tips' : 'claims'}`, {
        method: 'POST',
        body: JSON.stringify({ message: claim })
      })
      setModal('')
      setClaim('')
      setToast('已提交，可在「我的发布」查看回应进度')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const authSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = await api<{ user: User }>(register ? '/api/auth/register' : '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(login)
      })
      setUser(r.user)
      setModal('')
      setLogin({ name: '', email: '', password: '' })
      setRegister(false)
      setToast(`欢迎${register ? '加入' : '回来'}，${r.user.name}`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const review = async (id: string, decision: 'publish' | 'reject') => {
    try {
      await api(`/api/moderation/reports/${id}`, { method: 'PATCH', body: JSON.stringify({ decision }) })
      setList(list.filter((item) => item.id !== id))
      setToast(decision === 'publish' ? '已通过审核' : '已拒绝该信息')
    } catch (e) {
      setToast((e as Error).message)
    }
  }
  const resolve = async (id: string) => {
    try {
      await api(`/api/reports/${id}/resolve`, { method: 'PATCH' })
      setClaims({})
      setList(list.map((item) => (item.id === id ? { ...item, status: 'resolved' } : item)))
      setToast('已标记为完成')
    } catch (e) {
      setToast((e as Error).message)
    }
  }
  const loadClaims = async (item: Report) => {
    try {
      const result = await api<ClaimRecord[]>(`/api/reports/${item.id}/claims`)
      setClaims((current) => ({ ...current, [item.id]: result }))
    } catch (e) {
      setToast((e as Error).message)
    }
  }
  const decideClaim = async (item: Report, id: string, decision: 'approve' | 'reject') => {
    try {
      await api(`/api/claims/${id}`, { method: 'PATCH', body: JSON.stringify({ decision }) })
      await loadClaims(item)
      if (decision === 'approve')
        setList(list.map((row) => (row.id === item.id ? { ...row, status: 'resolved' } : row)))
      setToast(decision === 'approve' ? '已采纳，线索已关闭' : '已标记为不匹配')
    } catch (e) {
      setToast((e as Error).message)
    }
  }
  const mode = (item: Report) => {
    if (!user) {
      open('login')
      return
    }
    open('claim', item)
  }
  return (
    <div className="site">
      <header>
        <a className="logo">
          <span>
            <Sparkles size={17} />
          </span>
          拾光<em>.</em>
        </a>
        <nav>
          <button
            onClick={() =>
              document.getElementById('community-loop')?.scrollIntoView({ behavior: 'smooth' })
            }
          >
            借用与赠送
          </button>
          <button className={view === 'feed' ? 'active' : ''} onClick={() => changeView('feed')}>
            发现
          </button>
          {user && (
            <button
              className={view === 'mine' ? 'active' : ''}
              onClick={() => {
                changeView('mine')
                refresh((v) => v + 1)
              }}
            >
              我的发布
            </button>
          )}
          {user?.role === 'admin' && (
            <button
              onClick={() => {
                changeView('moderation')
                refresh((v) => v + 1)
              }}
            >
              内容审核
            </button>
          )}
        </nav>
        <div className="head-right">
          {user ? (
            <>
              <span className="user">{user.name}</span>
              <button
                className="quiet"
                onClick={async () => {
                  await api('/api/auth/logout', { method: 'POST' })
                  setUser(null)
                  changeView('feed')
                  setClaims({})
                  setList([])
                  setResponses([])
                }}
              >
                退出
              </button>
            </>
          ) : (
            <button className="quiet" onClick={() => open('login')}>
              <UserRound size={16} /> 登录
            </button>
          )}
          <button className="primary" onClick={() => (user ? open('report') : open('login'))}>
            <Plus size={16} /> 发布线索
          </button>
        </div>
      </header>
      <main>
        <section className="hero">
          <div>
            <div className="overline">
              <i /> 城市社区 · 物品互助平台
            </div>
            <h1>
              丢失的日常，
              <br />
              <i>在这里重新相遇。</i>
            </h1>
            <p>一条线索，一份善意。让遗失物找到主人，让拾获者的好心被看见。</p>
            <div className="hero-buttons">
              <button className="primary big" onClick={() => (user ? open('report') : open('login'))}>
                <Plus size={17} />
                发布寻物 / 招领
              </button>
              <button
                className="link"
                onClick={() => {
                  changeView('feed')
                  setKind('found')
                  setCategory('全部')
                  setQuery('')
                  setPage(1)
                  document.querySelector('.board')?.scrollIntoView({ behavior: 'smooth' })
                }}
              >
                看看大家捡到了什么 <ArrowRight size={15} />
              </button>
            </div>
            <div className="pledge">
              <div>
                <i>林</i>
                <i>陈</i>
                <i>周</i>
                <b>+</b>
              </div>
              <span>
                <strong>每一份拾获</strong>，都值得一个好结局
              </span>
            </div>
          </div>
          <div className="visual">
            <div className="ring r1" />
            <div className="ring r2" />
            <article>
              <small>FOUND · COMMUNITY</small>
              <b>☂</b>
              <footer>
                一把透明伞 <span>图书馆 · 1F</span>
              </footer>
            </article>
            <aside>
              <Check size={16} />
              <div>
                <b>已成功归还</b>
                <small>门禁卡 · 示例</small>
              </div>
              ✳
            </aside>
            <label>
              <MapPin size={14} /> 城市街区
            </label>
          </div>
        </section>
        <section className="steps">
          <span>
            <b>01</b> 先确认物品信息
          </span>
          <i />
          <span>
            <b>02</b> 提交认领线索
          </span>
          <i />
          <span>
            <b>03</b> 线下核验后归还
          </span>
          <aside>
            <ShieldCheck size={16} /> 注册账号 · 信息审核后公开
          </aside>
        </section>
        <section className="board">
          <div className="section-title">
            <div>
              <small>
                社区互助 ·{' '}
                {view === 'mine' ? 'MY POSTS' : view === 'moderation' ? 'MODERATION' : 'LIVE UPDATES'}
              </small>
              <h2>
                {view === 'mine' ? '我的发布' : view === 'moderation' ? '待审核信息' : '最近发布的线索'}
              </h2>
              <p>最近发生的遗失与拾获，愿每条线索都能带来好消息。</p>
            </div>
            <button className="outline" onClick={() => (user ? open('report') : open('login'))}>
              <Plus size={16} /> 发布一条
            </button>
          </div>
          {view === 'feed' && (
            <>
              <div className="controls">
                <div className="tabs">
                  {[
                    ['all', '全部线索'],
                    ['lost', '寻物'],
                    ['found', '拾获']
                  ].map(([v, label]) => (
                    <button
                      className={kind === v ? 'chosen' : ''}
                      onClick={() => {
                        setKind(v)
                        setPage(1)
                      }}
                      key={v}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="search">
                  <Search size={16} />
                  <input
                    placeholder="搜索物品、地点或关键词"
                    value={q}
                    onChange={(e) => {
                      setQuery(e.target.value)
                      setPage(1)
                    }}
                  />
                </label>
              </div>
              <div className="filters">
                {categories.map((c) => (
                  <button
                    className={category === c ? 'picked' : ''}
                    key={c}
                    onClick={() => {
                      setCategory(c)
                      setPage(1)
                    }}
                  >
                    {c}
                  </button>
                ))}
                <span>{total} 条公开线索</span>
              </div>
            </>
          )}
          {loadError && (
            <p role="alert">
              {loadError}{' '}
              <button className="outline" onClick={() => refresh((v) => v + 1)}>
                重新加载
              </button>
            </p>
          )}
          {loading && <p role="status">正在加载…</p>}
          {view === 'mine' && responses.length > 0 && (
            <section className="mine-panel">
              <h3>我的回应</h3>
              {responses.map((reply) => (
                <div className="mine-row" key={reply.id}>
                  <div>
                    <b>{reply.title}</b>
                    <span>{reply.message}</span>
                    {reply.contactHint && <p>联系提示 · {reply.contactHint}</p>}
                  </div>
                  <strong>
                    {reply.status === 'approved'
                      ? '已采纳'
                      : reply.status === 'pending'
                        ? '待核验'
                        : '未采纳'}
                  </strong>
                </div>
              ))}
            </section>
          )}
          <div className="grid">
            {list.map((item, i) => (
              <article className="card" key={item.id}>
                <div className={`illustration art${i % 3}`}>
                  <span className={item.kind === 'found' ? 'badge found' : 'badge lost'}>
                    {view !== 'feed'
                      ? stateLabel[item.status]
                      : item.kind === 'found'
                        ? '拾获待认领'
                        : '正在寻找'}
                  </span>
                  <span className="cat">{item.category}</span>
                  <b>
                    {item.category === '雨伞'
                      ? '☂'
                      : item.category === '数码产品'
                        ? '◉'
                        : item.category === '证件与钥匙'
                          ? '⚿'
                          : '✳'}
                  </b>
                </div>
                <div className="card-info">
                  <small>
                    {item.authorName} <i />{' '}
                    {new Date(item.happenedAt).toLocaleDateString('zh-CN', {
                      month: 'short',
                      day: 'numeric'
                    })}
                  </small>
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                  <div className="place">
                    <MapPin size={14} />
                    {item.location}
                  </div>
                  {view === 'mine' && user && item.contactHint && (
                    <div className="owner-hint">你的联系提示：{item.contactHint}</div>
                  )}
                  <div className="card-foot">
                    <span>{item.kind === 'found' ? '线下核验后领取' : '站内联系发布者'}</span>
                    {view === 'moderation' ? (
                      <span className="review-actions">
                        <button onClick={() => void review(item.id, 'reject')}>拒绝</button>
                        <button onClick={() => void review(item.id, 'publish')}>通过</button>
                      </span>
                    ) : view === 'mine' ? (
                      <span className="review-actions">
                        {item.status === 'published' && (
                          <button onClick={() => void resolve(item.id)}>标记完成</button>
                        )}
                        <button onClick={() => void loadClaims(item)}>
                          {item.kind === 'found' ? '查看认领' : '查看线索'}
                        </button>
                      </span>
                    ) : (
                      <button onClick={() => mode(item)}>
                        {item.kind === 'found' ? '认领线索' : '提供线索'} <ArrowRight size={14} />
                      </button>
                    )}
                  </div>
                  {view === 'mine' && claims[item.id]?.length === 0 && <p>暂时没有回应</p>}
                  {view === 'mine' &&
                    claims[item.id]?.map((claim) => (
                      <div className="claim-item" key={claim.id}>
                        <b>
                          {claim.claimantName} ·{' '}
                          {claim.status === 'approved'
                            ? '已采纳'
                            : claim.status === 'pending'
                              ? '待核验'
                              : '未采纳'}
                        </b>
                        <p>{claim.message}</p>
                        {item.status === 'published' && claim.status === 'pending' && (
                          <span className="review-actions">
                            <button onClick={() => void decideClaim(item, claim.id, 'reject')}>
                              暂不匹配
                            </button>
                            <button onClick={() => void decideClaim(item, claim.id, 'approve')}>
                              采纳并完成
                            </button>
                          </span>
                        )}
                      </div>
                    ))}
                </div>
              </article>
            ))}
          </div>
          {!loading && !loadError && !list.length && (
            <div className="empty">
              {view === 'mine'
                ? '暂无个人发布。'
                : view === 'moderation'
                  ? '暂无待审核信息。'
                  : '暂时没有找到相关线索。换个关键词试试。'}
            </div>
          )}
          {view === 'feed' && pages > 1 && (
            <div className="pager">
              <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                上一页
              </button>
              <span>
                {page} / {pages}
              </span>
              <button disabled={page === pages} onClick={() => setPage(page + 1)}>
                下一页
              </button>
            </div>
          )}
        </section>
        <CommunityLoop
          key={user?.id ?? 'visitor'}
          user={user}
          onLogin={() => open('login')}
          onToast={setToast}
        />
        <section className="safety">
          <ShieldCheck />
          <div>
            <b>安全地完成物品交接</b>
            <span>先核验物品细节，再约在社区公共场所当面交接。切勿公开身份证号、手机号或详细住址。</span>
          </div>
          <button onClick={() => setToast('请在社区公共场所完成交接，切勿先行转账。')}>
            安全指南 <ArrowRight size={15} />
          </button>
        </section>
      </main>
      <footer>
        <a className="logo">
          <span>
            <Sparkles size={15} />
          </span>
          拾光<em>.</em>
        </a>
        <span>失物招领 · 短期借用 · 免费赠送</span>
        <small>MADE WITH CARE · COMMUNITY 2026</small>
      </footer>
      {toast && (
        <div className="toast">
          <Check size={16} />
          {toast}
          <button onClick={() => setToast('')}>
            <X size={14} />
          </button>
        </div>
      )}
      {modal && (
        <div
          className="shade"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setModal('')
          }}
        >
          <section className="modal">
            <button className="close" onClick={() => setModal('')}>
              <X />
            </button>
            <small>
              {modal === 'login'
                ? 'WELCOME BACK'
                : modal === 'report'
                  ? 'SHARE A CLUE'
                  : 'CLAIM VERIFICATION'}
            </small>
            <h2>
              {modal === 'login'
                ? register
                  ? '创建社区账号'
                  : '登录社区互助平台'
                : modal === 'report'
                  ? '发布一条社区线索'
                  : selected?.kind === 'lost'
                    ? '提供寻物线索'
                    : '描述你熟悉的物品特征'}
            </h2>
            <p>
              {modal === 'login'
                ? '使用常用邮箱，和大家一起让善意传递。'
                : modal === 'report'
                  ? '请提供清晰的地点和时间，联系提示仅向被采纳的回应者展示。'
                  : selected?.kind === 'lost'
                    ? '请说明看到物品的时间、地点和去向。'
                    : '请描述只有物主才知道的细节，发布者将据此核验。'}
            </p>
            {err && <div className="error">{err}</div>}
            {modal === 'login' ? (
              <form onSubmit={authSubmit}>
                {register && (
                  <label>
                    你的称呼
                    <input
                      required
                      minLength={2}
                      maxLength={30}
                      value={login.name}
                      onChange={(e) => setLogin({ ...login, name: e.target.value })}
                      placeholder="大家怎么称呼你"
                    />
                  </label>
                )}
                <label>
                  邮箱
                  <input
                    required
                    type="email"
                    placeholder="name@example.com"
                    value={login.email}
                    onChange={(e) => setLogin({ ...login, email: e.target.value })}
                  />
                </label>
                <label>
                  密码
                  <input
                    required
                    type="password"
                    minLength={register ? 10 : 1}
                    maxLength={100}
                    placeholder={register ? '至少 10 个字符' : '请输入密码'}
                    value={login.password}
                    onChange={(e) => setLogin({ ...login, password: e.target.value })}
                  />
                </label>
                <button className="primary wide" disabled={busy}>
                  {busy ? '处理中…' : register ? '创建账号' : '登录'}
                </button>
                <button
                  type="button"
                  className="auth-switch"
                  onClick={() => {
                    setRegister(!register)
                    setError('')
                  }}
                >
                  {register ? '已经有账号？返回登录' : '还没有账号？立即注册'}
                </button>
                {demo && !register && (
                  <small className="hint">演示账号 member@example.com · welcome2026</small>
                )}
              </form>
            ) : modal === 'report' ? (
              <form onSubmit={reportSubmit}>
                <div className="switch">
                  <button
                    type="button"
                    className={form.kind === 'lost' ? 'on' : ''}
                    onClick={() => setForm({ ...form, kind: 'lost' })}
                  >
                    我丢失了
                  </button>
                  <button
                    type="button"
                    className={form.kind === 'found' ? 'on' : ''}
                    onClick={() => setForm({ ...form, kind: 'found' })}
                  >
                    我捡到了
                  </button>
                </div>
                <label>
                  物品标题
                  <input
                    required
                    minLength={5}
                    maxLength={100}
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="例如：图书馆拾到一把透明伞"
                  />
                </label>
                <div className="row">
                  <label>
                    类别
                    <select
                      value={form.category}
                      onChange={(e) => setForm({ ...form, category: e.target.value })}
                    >
                      {categories.slice(1).map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    发生时间
                    <input
                      type="datetime-local"
                      value={form.happenedAt}
                      onChange={(e) => setForm({ ...form, happenedAt: e.target.value })}
                    />
                  </label>
                </div>
                <label>
                  物品特征
                  <textarea
                    required
                    minLength={15}
                    maxLength={1200}
                    rows={3}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="颜色、品牌、特殊标记，请避免敏感信息"
                  />
                </label>
                <div className="row">
                  <label>
                    地点
                    <input
                      required
                      minLength={3}
                      value={form.location}
                      onChange={(e) => setForm({ ...form, location: e.target.value })}
                      placeholder="街区 · 地点或区域"
                    />
                  </label>
                  <label>
                    联系提示
                    <input
                      required
                      minLength={3}
                      value={form.contactHint}
                      onChange={(e) => setForm({ ...form, contactHint: e.target.value })}
                      placeholder="站内认领后核验"
                    />
                  </label>
                </div>
                <button className="primary wide" disabled={busy}>
                  {busy ? '提交中…' : '提交审核'}
                </button>
                <small className="hint">审核通过后展示。请勿填写电话、身份证号与详细住址。</small>
              </form>
            ) : (
              <form onSubmit={claimSubmit}>
                <label>
                  {selected?.kind === 'lost' ? '线索说明' : '物品特征'}
                  <textarea
                    required
                    minLength={20}
                    maxLength={500}
                    rows={5}
                    value={claim}
                    onChange={(e) => setClaim(e.target.value)}
                    placeholder="请描述具体细节，至少 20 个字"
                  />
                </label>
                <button className="primary wide" disabled={busy}>
                  {busy ? '提交中…' : selected?.kind === 'lost' ? '提交线索' : '提交认领申请'}
                </button>
                <small className="hint">发布者和协助核验的管理员可查看，请勿留下敏感信息。</small>
              </form>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
