// 手环「便签」：与待办清单独立，但和桌面 / 网页共用云端 public.notes
// 云端优先、本地兜底；没连手机时记的便签先落本地并标 pending，
// 联网后由 load() / flush() 自动补传，且不会被云端列表覆盖丢失。
// 用 storage 传编辑中的 id，避免 router params 在 Vela 上的兼容问题。
import sb from './supabase.js'

const KEY = 'bianqian_notes_v1'
const EDIT_KEY = 'bianqian_edit_id_v1'
const OFFLINE_KEY = 'bianqian_offline_v1'

// 云端 notes.id 是 uuid，必须生成合法 UUID（旧的时间戳字符串会被数据库拒绝）
export function uid() { return sb.uuid() }

async function loadLocal() {
  try {
    const raw = await sb.storageGet(KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list : []
  } catch (e) { return [] }
}

// 把本地 pending 的便签逐条补传；失败就保留 pending，下次再试
async function flushPending() {
  const local = await loadLocal()
  let changed = false
  for (let i = 0; i < local.length; i++) {
    const n = local[i]
    if (!n || !n.pending) continue
    try {
      await sb.notesUpsert(n)
      n.pending = false
      changed = true
    } catch (e) { break }
  }
  if (changed) {
    try { await sb.storageSet(KEY, JSON.stringify(local)) } catch (e) {}
  }
  return local
}

// 供首页轮询调用：网络恢复（连上手机）时补传离线便签
export async function flush() {
  try {
    const off = await sb.storageGet(OFFLINE_KEY)
    if (off === '1') return
  } catch (e) {}
  try { await flushPending() } catch (e) {}
}

export async function load() {
  let off = false
  try { off = (await sb.storageGet(OFFLINE_KEY)) === '1' } catch (e) {}
  if (off) return loadLocal()
  // 先补传，再拉云端；补传失败也没关系，pending 仍在本地
  await flushPending()
  try {
    const cloud = await sb.notesPull()
    if (Array.isArray(cloud)) {
      const local = await loadLocal()
      const ids = {}
      cloud.forEach((n) => { ids[n.id] = true })
      // 仍 pending 的本地项（离线新建）必须保留，不能被云端列表覆盖
      const merged = cloud.slice()
      local.forEach((n) => { if (n && n.pending && !ids[n.id]) merged.unshift(n) })
      await sb.storageSet(KEY, JSON.stringify(merged))
      return merged
    }
  } catch (e) { /* 未绑定 / 网络不通：退回本地 */ }
  return loadLocal()
}

// 新增或修改的条目先落本地并标 pending，再尝试推云端；失败留着等补传
export async function save(list) {
  const next = list || []
  const prev = await loadLocal()
  const prevMap = {}
  prev.forEach((x) => { prevMap[x.id] = x })
  const ids = {}
  next.forEach((n) => {
    ids[n.id] = true
    const p = prevMap[n.id]
    if (!p || p.pending || p.title !== n.title || p.text !== n.text || p.position !== n.position) {
      n.pending = true
    }
  })
  await sb.storageSet(KEY, JSON.stringify(next))
  for (let i = 0; i < next.length; i++) {
    const n = next[i]
    if (!n.pending) continue
    try { await sb.notesUpsert(n); n.pending = false } catch (e) { break }
  }
  await sb.storageSet(KEY, JSON.stringify(next))
  for (const p of prev) {
    if (!ids[p.id]) { try { await sb.notesDelete(p.id) } catch (e) {} }
  }
}

export async function remove(id) {
  const list = await loadLocal()
  await sb.storageSet(KEY, JSON.stringify(list.filter((n) => n.id !== id)))
  try { await sb.notesDelete(id) } catch (e) {}
}

export async function setEditId(id) {
  await sb.storageSet(EDIT_KEY, id || '')
}

export async function getEditId() {
  try { return (await sb.storageGet(EDIT_KEY)) || '' } catch (e) { return '' }
}

export function stamp() {
  const d = new Date()
  const p = (n) => n < 10 ? '0' + n : '' + n
  return (d.getMonth() + 1) + '.' + d.getDate() + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
}

export default { uid, load, save, remove, setEditId, getEditId, stamp, flush }
