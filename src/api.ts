export async function api<T>(url: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(url, {
    ...init,
    headers: { 'content-type': 'application/json', ...init.headers }
  })
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || '请求失败')
  return r.status === 204 ? (undefined as T) : r.json()
}
