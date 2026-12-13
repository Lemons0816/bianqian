// 便签同步 · 手环设备模式（不保存账号密码）
//
// 手环用网页端生成的 8 位短码换取 device token，token 存本地。
// 之后所有读写都走云端 SECURITY DEFINER 函数，函数内部按 token 对应的
// user_id 过滤，因此手环只会看到/修改"生成短码时登录的那个账号"的清单。
// 网页端切换账号后重新生成短码，手环重新绑定即可跟随，无需重打包 rpk。
//
// 全部请求都是 POST RPC（data 必传），避免 Vela 把 undefined 转 native 时报错，
// 也避开 PATCH / PUT / 连续 POST 触发的原生网络层崩溃。
import fetch from '@system.fetch'
import storage from '@system.storage'
import cfg from './config.js'

// 模拟器直连 https；真机翻 useProxy=true 走 http 中转（手环 http-only，Supabase 只收 https）
const API = cfg.useProxy ? cfg.proxyUrl : cfg.url
const KEY = cfg.anonKey
const TOKEN_KEY = 'bianqian_device_token_v1'
const REQ_GAP = 500

function delay(ms) { return new Promise((r) => setTimeout(r, ms)) }

let queue = Promise.resolve()

// 网络错误回调：各页面设置后，任何请求失败都会收到 (error, url)，便于真机诊断
let netErrHandler = null
export function setNetErrorHandler(fn) { netErrHandler = fn }

function req(url, data, silent) {
  const run = () => new Promise((resolve, reject) => {
    console.log('[便签] rpc ' + url.split('/').pop())
    let done = false
    const ok = (v) => { if (!done) { done = true; resolve(v) } }
    const bad = (e) => { if (!done) { done = true; if (!silent && netErrHandler) { try { netErrHandler(e, url) } catch (_) {} } reject(e) } }
    // fetch 回调偶尔不触发，10s 后强制失败，避免页面永远停在「同步中…」
    setTimeout(() => bad({ status: 0, message: 'TIMEOUT' }), 10000)
    fetch.fetch({
      url: url,
      method: 'POST',
      header: { apikey: KEY, 'Content-Type': 'application/json' },
      data: data
    }).then((res) => {
      const r = res.data || {}
      const code = r.code != null ? r.code : r.statusCode
      let body = r.data
      try { body = JSON.parse(body) } catch (e) { /* void 函数返回空串，忽略 */ }
      if (code >= 200 && code < 300) { console.log('[便签] rpc ok ' + code); ok(body) }
      else { console.log('[便签] rpc fail ' + code); bad({ status: code, body: body }) }
    }).catch((err) => { console.log('[便签] rpc catch'); bad(err) })
  })
  const p = queue.then(() => delay(REQ_GAP)).then(run, run)
  queue = p.then(() => {}, () => {})
  return p
}

function rpc(name, params, silent) {
  return req(`${API}/rest/v1/rpc/${name}`, params, silent)
}

/* ---------------- 本地存储 ----------------
   Vela 的 @system.storage 在并发 get/set 时回调会互相覆盖，导致 Promise 永远
   pending（表现为「一直显示未绑定」「按钮点了没反应」）。这里统一串行化，
   并给每个操作加超时兜底；complete 回调必须补齐，否则会报 finish_callback 失败。 */
let storeQueue = Promise.resolve()
function storeRun(fn, fallback) {
  const task = storeQueue.then(fn, fn)
  // 单个操作卡住时 2.2s 强制放行，避免整条队列被拖死（首页曾因此一直停在「加载中…」）
  const guarded = Promise.race([
    task,
    new Promise((r) => setTimeout(() => r(fallback), 2200))
  ])
  storeQueue = guarded.then(() => {}, () => {})
  return guarded
}
function storageOp(fn, fallback, ms) {
  return new Promise((resolve) => {
    let done = false
    const finish = (v) => { if (!done) { done = true; resolve(v) } }
    setTimeout(() => finish(fallback), ms || 1500)
    try { fn(finish) } catch (e) { finish(fallback) }
  })
}
export function storageGet(key) {
  return storeRun(() => storageOp((finish) => {
    storage.get({
      key: key,
      default: '',
      success: (d) => {
        // Vela 不同版本 storage.get 的成功回调格式不一致：
        // 有的返回 { value: '...' }，有的直接返回字符串。两种都兼容。
        let v = null
        if (d == null) v = ''
        else if (typeof d === 'string') v = d
        else if (typeof d === 'object' && d.value !== undefined) v = d.value
        else v = String(d)
        finish(v ? String(v) : null)
      },
      fail: () => finish(null),
      complete: () => {}
    })
  }, null, 1500), null)
}
export function storageSet(key, value) {
  return storeRun(() => storageOp((finish) => {
    storage.set({
      key: key,
      value: String(value),
      success: () => finish(true),
      fail: () => finish(false),
      complete: () => {}
    })
  }, false, 1500), false)
}

/* ---------------- 绑定 ----------------
   token 加内存缓存：绑定成功后立刻置位，返回设置页无需再等 storage 读回。 */
let tokenCache = null
let tokenLoading = null
export async function getToken() {
  if (tokenCache) return tokenCache
  // 多个调用(refreshFlags / syncFromCloud)共用同一个读取，避免并发又打爆 storage
  if (tokenLoading) return tokenLoading
  tokenLoading = (async () => {
    // 应用刚启动时 storage 服务可能尚未就绪，首次读取会返回空；
    // 连续重试 3 次，避免首页误判 NO_TOKEN 而永远同步不上。
    for (let i = 0; i < 3; i++) {
      const t = await storageGet(TOKEN_KEY)
      if (t) { tokenCache = t; break }
      await new Promise((r) => setTimeout(r, 250))
    }
    if (!tokenCache) tokenCache = ''
    tokenLoading = null
    return tokenCache
  })()
  return tokenLoading
}
export async function hasToken() {
  return !!(await getToken())
}
export async function bind(code) {
  const t = await rpc('bind_device', { p_code: String(code) })
  if (!t) throw new Error('BIND_EMPTY')
  tokenCache = String(t)              // 先置缓存，页面立即显示「已绑定」
  await storageSet(TOKEN_KEY, tokenCache)
  return tokenCache
}
export async function unbind() {
  tokenCache = ''
  await storageSet(TOKEN_KEY, '')
}


/* 设备状态自查：网页端解绑后本机能感知并退回绑定页。
   RPC 未部署 / 网络异常时返回 'ok'，绝不误判为解绑。 */
export async function deviceStatus() {
  const t = await getToken()
  if (!t) return 'missing'
  try {
    const r = await rpc('device_status', { p_token: t }, true)
    const st = String(r || 'ok')
    return (st === 'revoked' || st === 'missing') ? st : 'ok'
  } catch (e) { return 'ok' }
}

/* ---------------- 清单读写 ---------------- */
export async function pull() {
  const t = await getToken()
  if (!t) throw new Error('NO_TOKEN')
  const rows = await rpc('device_todos', { p_token: t })
  return (rows || []).map((r) => ({
    id: r.id,
    text: r.text || '',
    title: r.title || r.text || '',
    priority: typeof r.priority === 'number' ? r.priority : 0,
    due: r.due_date || '',
    done: !!r.done,
    position: typeof r.position === 'number' ? r.position : 0
  }))
}

export async function setDone(id, done) {
  const t = await getToken()
  if (!t) throw new Error('NO_TOKEN')
  await rpc('device_set_done', { p_token: t, p_id: id, p_done: !!done })
}

export async function add(text, position, id, title, priority, due) {
  const t = await getToken()
  if (!t) throw new Error('NO_TOKEN')
  const newId = id || uuid()
  await rpc('device_add_full', {
    p_token: t,
    p_id: newId,
    p_text: text || '',
    p_position: position || 0,
    p_title: title || text || '',
    p_priority: priority || 0,
    p_due: due || ''
  })
  return {
    id: newId, text: text || '', title: title || text || '',
    priority: priority || 0, due: due || '', done: false, position: position || 0
  }
}

export async function remove(id) {
  const t = await getToken()
  if (!t) throw new Error('NO_TOKEN')
  await rpc('device_delete', { p_token: t, p_id: id })
}

/* ---------------- 便签笔记（public.notes，三端共用） ---------------- */
export async function notesPull() {
  const t = await getToken()
  if (!t) throw new Error('NO_TOKEN')
  const rows = await rpc('device_notes', { p_token: t })
  return (rows || []).map((r) => ({
    id: r.id,
    title: r.title || '',
    text: r.content || '',
    updated: r.updated_at || '',
    position: typeof r.position === 'number' ? r.position : 0
  }))
}
export async function notesUpsert(n) {
  const t = await getToken()
  if (!t) throw new Error('NO_TOKEN')
  await rpc('device_note_upsert', {
    p_token: t, p_id: n.id, p_title: n.title || '',
    p_content: n.text || '', p_position: n.position || 0
  })
}
export async function notesDelete(id) {
  const t = await getToken()
  if (!t) throw new Error('NO_TOKEN')
  await rpc('device_note_delete', { p_token: t, p_id: id })
}

function uuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

export default {
  getToken, hasToken, bind, unbind, deviceStatus, pull, setDone, add, remove,
  notesPull, notesUpsert, notesDelete, setNetErrorHandler,
  storageGet, storageSet, uuid
}
