import { api as call } from './api'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Check, HandHeart, MapPin, PackageCheck, Plus, Repeat2, X } from 'lucide-react'

type User = { id: string; name: string; role: string }
type Item = {
  id: string
  mode: 'lend' | 'give'
  title: string
  category: string
  description: string
  location: string
  availableUntil: string | null
  ownerConfirmed?: boolean
  requesterConfirmed?: boolean
  authorName: string
  status: string
}
type RequestRow = {
  id: string
  message: string
  status: string
  requesterName: string
  ownerConfirmed: boolean
  requesterConfirmed: boolean
}
type MyRequest = {
  id: string
  itemId: string
  title: string
  mode: 'lend' | 'give'
  message: string
  status: string
  itemStatus: string
  createdAt: string
  location: string
  ownerName: string
  ownerConfirmed: boolean
  requesterConfirmed: boolean
}
type Stats = { active: number; gifts: number; returns: number; fulfilled: number }

export function CommunityLoop({
  user,
  onLogin,
  onToast
}: {
  user: User | null
  onLogin: () => void
  onToast: (message: string) => void
}) {
  const [items, setItems] = useState<Item[]>([]),
    [mine, setMine] = useState<Item[]>([]),
    [myRequests, setMyRequests] = useState<MyRequest[]>([]),
    [stats, setStats] = useState<Stats>({ active: 0, gifts: 0, returns: 0, fulfilled: 0 }),
    [filter, setFilter] = useState<'all' | 'lend' | 'give'>('all'),
    [showMine, setShowMine] = useState(false),
    [requests, setRequests] = useState<Record<string, RequestRow[]>>({}),
    [modal, setModal] = useState<'create' | 'request' | ''>(''),
    [selected, setSelected] = useState<Item | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('')
  const [form, setForm] = useState({
    mode: 'lend' as 'lend' | 'give',
    title: '',
    category: '工具',
    description: '',
    location: '',
    availableUntil: ''
  })
  const refresh = useCallback(async () => {
    try {
      const query = filter === 'all' ? '' : `?mode=${filter}`
      const [rows, summary] = await Promise.all([
        call<Item[]>(`/api/community/items${query}`),
        call<Stats>('/api/community/summary')
      ])
      setItems(rows)
      setStats(summary)
    } catch (e) {
      onToast((e as Error).message)
    }
  }, [filter, onToast])
  useEffect(() => {
    void refresh()
  }, [refresh])
  const loadMine = async () => {
    if (!user) {
      onLogin()
      return
    }
    try {
      const data = await call<{ items: Item[]; requests: MyRequest[] }>('/api/my/community-items')
      setMine(data.items)
      setMyRequests(data.requests)
      setShowMine(true)
    } catch (e) {
      onToast((e as Error).message)
    }
  }
  const loadRequests = async (item: Item) => {
    try {
      const rows = await call<RequestRow[]>(`/api/community/items/${item.id}/requests`)
      setRequests((current) => ({ ...current, [item.id]: rows }))
    } catch (e) {
      onToast((e as Error).message)
    }
  }
  const create = async (e: FormEvent) => {
    e.preventDefault()
    if (!user) {
      setModal('')
      onLogin()
      return
    }
    setBusy(true)
    setError('')
    try {
      await call('/api/community/items', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          availableUntil:
            form.mode === 'lend' && form.availableUntil
              ? new Date(`${form.availableUntil}T23:59:00`).toISOString()
              : null
        })
      })
      setModal('')
      setForm({ ...form, title: '', description: '', location: '' })
      onToast('物品已发布，社区成员现在可以申请')
      await refresh()
      await loadMine()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const request = async (e: FormEvent) => {
    e.preventDefault()
    if (!selected) return
    if (!user) {
      setModal('')
      onLogin()
      return
    }
    setBusy(true)
    setError('')
    try {
      await call(`/api/community/items/${selected.id}/requests`, {
        method: 'POST',
        body: JSON.stringify({ message })
      })
      setModal('')
      setMessage('')
      onToast('申请已送达物品发布者')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const decide = async (item: Item, id: string, decision: 'approve' | 'decline') => {
    try {
      await call(`/api/community/requests/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ decision })
      })
      await loadRequests(item)
      await refresh()
      await loadMine()
      onToast(decision === 'approve' ? '已确认申请，请在赠送交接或借物归还后确认完成' : '已婉拒申请')
    } catch (e) {
      onToast((e as Error).message)
    }
  }
  const complete = async (item: Item) => {
    try {
      const result = await call<{ status: string }>(`/api/community/items/${item.id}/complete`, {
        method: 'PATCH'
      })
      onToast(
        result.status === 'completed'
          ? item.mode === 'lend'
            ? '双方已确认归还，记入社区循环'
            : '双方已确认交接，感谢分享'
          : '你的确认已记录，等待另一方确认'
      )
      await refresh()
      await loadMine()
      await loadRequests(item)
    } catch (e) {
      onToast((e as Error).message)
    }
  }
  const confirmRequest = async (req: MyRequest) => {
    try {
      const result = await call<{ status: string }>(`/api/community/items/${req.itemId}/complete`, {
        method: 'PATCH'
      })
      onToast(
        result.status === 'completed'
          ? '双方已确认交接，记入社区互助记录'
          : '你的确认已记录，等待发布者确认'
      )
      await refresh()
      await loadMine()
    } catch (e) {
      onToast((e as Error).message)
    }
  }
  return (
    <section className="community-loop" id="community-loop">
      <div className="loop-heading">
        <div>
          <small>SHARE MORE · WASTE LESS</small>
          <h2>
            <Repeat2 size={22} /> 让好物继续发挥价值
          </h2>
          <p>借出去、送给需要的人。双方确认后，才会记入社区互助记录。</p>
        </div>
        <button className="primary" onClick={() => (user ? setModal('create') : onLogin())}>
          <Plus size={16} /> 发布可借 / 可赠物品
        </button>
      </div>
      <div className="impact-strip">
        <div>
          <span>
            <PackageCheck size={16} /> 当前可申请
          </span>
          <b>{stats.active}</b>
          <small>件物品</small>
        </div>
        <div>
          <span>
            <HandHeart size={16} /> 已完成赠送
          </span>
          <b>{stats.gifts}</b>
          <small>次交接</small>
        </div>
        <div>
          <span>
            <Repeat2 size={16} /> 已完成借用
          </span>
          <b>{stats.returns}</b>
          <small>次归还</small>
        </div>
        <div>
          <span>
            <Check size={16} /> 已完成互助
          </span>
          <b>{stats.fulfilled}</b>
          <small>次交接</small>
        </div>
        <p>双方都确认后才计入交接完成，不把浏览或待处理申请计作成果。</p>
      </div>
      <div className="loop-toolbar">
        <div className="tabs">
          {(
            [
              ['all', '全部'],
              ['lend', '短期借用'],
              ['give', '免费赠送']
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              className={filter === value ? 'chosen' : ''}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          className="text-action"
          onClick={() => (showMine ? setShowMine(false) : void loadMine())}
        >
          {showMine ? '返回社区物品' : '我的物品'}
        </button>
      </div>
      {showMine && user && (
        <div className="mine-panel">
          <button
            className="text-action"
            onClick={() => {
              setRequests({})
              void loadMine()
              void refresh()
            }}
          >
            刷新进度
          </button>
          <div className="mine-section">
            <h3>我发布的物品</h3>
            {mine.length ? (
              mine.map((item) => (
                <div className="mine-row" key={item.id}>
                  <div>
                    <b>{item.title}</b>
                    <span>
                      {item.mode === 'lend' ? '借用' : '赠送'} ·{' '}
                      {item.status === 'expired'
                        ? '已过期'
                        : item.status === 'listed'
                          ? '可申请'
                          : item.status === 'reserved'
                            ? item.requesterConfirmed
                              ? '申请人已确认'
                              : item.mode === 'lend'
                                ? '待归还'
                                : '待交接'
                            : item.status === 'completed'
                              ? item.ownerConfirmed && item.requesterConfirmed
                                ? '双方已确认'
                                : '历史完成记录'
                              : '已下架'}
                    </span>
                  </div>
                  <div>
                    {(item.status === 'listed' || item.status === 'reserved') && (
                      <button onClick={() => void loadRequests(item)}>查看申请</button>
                    )}
                    {item.status === 'reserved' && (
                      <button
                        className="filled"
                        disabled={item.ownerConfirmed}
                        onClick={() => void complete(item)}
                      >
                        {item.ownerConfirmed
                          ? '已确认 · 等待对方'
                          : item.mode === 'lend'
                            ? '确认收回'
                            : '确认交接'}
                      </button>
                    )}
                  </div>
                  {requests[item.id]?.length === 0 && <p>暂无申请</p>}
                  {requests[item.id]?.map((req) => (
                    <div className="request-row" key={req.id}>
                      <b>{req.requesterName}</b>
                      <span>
                        {req.message}
                        {req.status === 'approved' && (
                          <small className="confirmation-note">
                            {' '}
                            · 双方确认：我方{req.ownerConfirmed ? '已确认' : '待确认'}，申请人
                            {req.requesterConfirmed ? '已确认' : '待确认'}
                          </small>
                        )}
                      </span>
                      {req.status === 'pending' && (
                        <div>
                          <button onClick={() => void decide(item, req.id, 'decline')}>婉拒</button>
                          <button
                            className="filled"
                            onClick={() => void decide(item, req.id, 'approve')}
                          >
                            确认申请
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ))
            ) : (
              <p>你还没有发布物品。</p>
            )}
          </div>
          <div className="mine-section">
            <h3>我的申请</h3>
            {myRequests.length ? (
              myRequests.map((req) => (
                <div className="mine-row" key={req.id}>
                  <div>
                    <b>{req.title}</b>
                    <span>
                      {req.mode === 'lend' ? '短期借用' : '免费赠送'} · 发布者 {req.ownerName} ·{' '}
                      {req.location}
                    </span>
                    <p className="my-request-message">{req.message}</p>
                  </div>
                  <div className={`request-status status-${req.status}`}>
                    {req.status === 'pending' ? (
                      req.itemStatus === 'expired' ? (
                        '物品已过期'
                      ) : (
                        '等待确认'
                      )
                    ) : req.status === 'approved' && req.itemStatus === 'reserved' ? (
                      <>
                        {req.ownerConfirmed ? '发布者已确认' : '等待发布者确认'} ·{' '}
                        {req.requesterConfirmed
                          ? '你已确认交接'
                          : req.mode === 'lend'
                            ? '请在归还后确认'
                            : '请在交接后确认'}
                        {!req.requesterConfirmed && (
                          <button className="filled" onClick={() => void confirmRequest(req)}>
                            {req.mode === 'lend' ? '确认已归还' : '确认已交接'}
                          </button>
                        )}
                      </>
                    ) : req.status === 'approved' ? (
                      req.ownerConfirmed && req.requesterConfirmed ? (
                        '双方已确认，互助记录已完成'
                      ) : (
                        '历史完成记录'
                      )
                    ) : req.status === 'declined' ? (
                      '暂未匹配'
                    ) : (
                      '已取消'
                    )}
                  </div>
                </div>
              ))
            ) : (
              <p>你还没有提交物品申请。</p>
            )}
          </div>
        </div>
      )}
      <div className="loop-grid">
        {items.map((item, index) => (
          <article className="loop-card" key={item.id}>
            <div className={`loop-art loop-art-${index % 3}`}>
              <span>{item.mode === 'lend' ? '短期借用' : '免费赠送'}</span>
              <b>{item.mode === 'lend' ? <Repeat2 size={34} /> : <HandHeart size={34} />}</b>
              <small>{item.category}</small>
            </div>
            <div className="loop-card-body">
              <small>{item.authorName} · 社区成员</small>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
              <div className="loop-place">
                <MapPin size={13} />
                {item.location}
              </div>
              {item.availableUntil && (
                <div className="available">
                  可借至 {new Date(item.availableUntil).toLocaleDateString('zh-CN')}
                </div>
              )}
              <div className="loop-actions">
                <button
                  className="filled"
                  onClick={() => {
                    if (!user) {
                      onLogin()
                      return
                    }
                    setMessage('')
                    setError('')
                    setSelected(item)
                    setModal('request')
                  }}
                >
                  我需要这件物品 <ArrowRight size={14} />
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
      {!items.length && (
        <div className="loop-empty">还没有可循环的物品。发布第一件闲置物品，让它找到下一位使用者。</div>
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
            <small>COMMUNITY CIRCULARITY</small>
            <h2>{modal === 'create' ? '发布一件社区好物' : '申请使用这件好物'}</h2>
            <p>
              {modal === 'create'
                ? '说明物品状态、交接地点和使用方式。平台不收取费用。'
                : '简单介绍用途。发布者确认后，请在约定的公共地点完成交接。'}
            </p>
            {error && <div className="error">{error}</div>}
            {modal === 'create' ? (
              <form onSubmit={create}>
                <div className="switch">
                  <button
                    type="button"
                    className={form.mode === 'lend' ? 'on' : ''}
                    onClick={() => setForm({ ...form, mode: 'lend' })}
                  >
                    短期借用
                  </button>
                  <button
                    type="button"
                    className={form.mode === 'give' ? 'on' : ''}
                    onClick={() => setForm({ ...form, mode: 'give' })}
                  >
                    免费赠送
                  </button>
                </div>
                <label>
                  物品名称
                  <input
                    required
                    minLength={5}
                    maxLength={100}
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="例如：电钻，可借三天"
                  />
                </label>
                <div className="row">
                  <label>
                    类别
                    <select
                      value={form.category}
                      onChange={(e) => setForm({ ...form, category: e.target.value })}
                    >
                      {['工具', '生活用品', '书籍文具', '数码产品', '其他'].map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  {form.mode === 'lend' && (
                    <label>
                      可借至
                      <input
                        required
                        type="date"
                        value={form.availableUntil}
                        onChange={(e) => setForm({ ...form, availableUntil: e.target.value })}
                      />
                    </label>
                  )}
                </div>
                <label>
                  物品说明
                  <textarea
                    required
                    minLength={20}
                    maxLength={800}
                    rows={3}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    placeholder="物品状态、配件和交接注意事项"
                  />
                </label>
                <label>
                  安全交接地点
                  <input
                    required
                    minLength={3}
                    maxLength={100}
                    value={form.location}
                    onChange={(e) => setForm({ ...form, location: e.target.value })}
                    placeholder="选择社区公共区域"
                  />
                </label>
                <button className="primary wide" disabled={busy}>
                  {busy ? '发布中…' : '发布物品'}
                </button>
                <small className="hint">为保护隐私，请勿在说明中留下手机号或精确住址。</small>
              </form>
            ) : (
              <form onSubmit={request}>
                <label>
                  申请说明
                  <textarea
                    required
                    minLength={10}
                    maxLength={300}
                    rows={4}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="说明用途；如为借用，请说明预计归还时间"
                  />
                </label>
                <button className="primary wide" disabled={busy}>
                  {busy ? '提交中…' : '提交申请'}
                </button>
                <small className="hint">申请仅对物品发布者可见。请在确认后再协商联系方式。</small>
              </form>
            )}
          </section>
        </div>
      )}
    </section>
  )
}
