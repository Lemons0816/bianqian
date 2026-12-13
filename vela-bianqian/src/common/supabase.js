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

const API = cfg.url
const KEY = cfg.anonKey
const TOKEN_KEY = 'bianqian_device_token_v1'
const REQ_GAP = 500

function delay(ms) { return new Promise((r) => setTimeout(r, ms)) }

let queue = Promise.resolve()

function req(url, data) {
  const run = () => new Promise((resolve, reject) => {
    console.log('[便签] rpc ' + url.split('/').pop())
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
      if (code >= 200 && code < 300) { console.log('[便签] rpc ok ' + code); resolve(body) }
      else { console.log('[便签] rpc fail ' + code); reject({ status: code, body: body }) }
    }).catch((err) => { console.log('[便签] rpc catch'); reject(err) })
  })
  const p = queue.then(() => delay(REQ_GAP)).then(run, run)
  queue = p.then(() => {}, () => {})
  return p
}

function rpc(name, params) {
  return req(`${API}/rest/v1/rpc/${name}`, params)
}

/* ---------------- 本地存储（补齐 complete 回调，避免 Vela 报 finish_callback 失败） ---------------- */
export function storageGet(key) {
  return new Promise((resolve) => {
    try {
      storage.get({
        key: key,
        default: '',
        success: (d) => resolve(d && d.value !== undefined ? d.value : null),
        fail: () => resolve(null),
        complete: () => {}
      })
    } catch (e) { resolve(null) }
  })
}
export function storageSet(key, value) {
  return new Promise((resolve) => {
    try {
      storage.set({
        key: key,
        value: String(value),
        success: () => resolve(true),
        fail: () => resolve(false),
        complete: () => {}
      })
    } catch (e) { resolve(false) }
  })
}

/* ---------------- 绑定 ---------------- */
export async function getToken() {
  const t = await storageGet(TOKEN_KEY)
  return t || ''
}
export async function hasToken() {
  return !!(await getToken())
}
export async function bind(code) {
  const t = await rpc('bind_device', { p_code: String(code) })
  if (!t) throw new Error('BIND_EMPTY')
  await storageSet(TOKEN_KEY, String(t))
  return String(t)
}
export async function unbind() {
  await storageSet(TOKEN_KEY, '')
}

/* ---------------- 清单读写 ---------------- */
export async function pull() {
  const t = await getToken()
  if (!t) throw new Error('NO_TOKEN')
  const rows = await rpc('device_todos', { p_token: t })
  return (rows || []).map((r) => ({
    id: r.id,
    text: r.text,
    done: !!r.done,
    position: typeof r.position === 'number' ? r.position : 0
  }))
}

export async function setDone(id, done) {
  const t = await getToken()
  if (!t) throw new Error('NO_TOKEN')
  await rpc('device_set_done', { p_token: t, p_id: id, p_done: !!done })
}

export async function add(text, position) {
  const t = await getToken()
  if (!t) throw new Error('NO_TOKEN')
  const id = uuid()
  await rpc('device_add', { p_token: t, p_id: id, p_text: text, p_position: position || 0 })
  return { id: id, text: text, done: false, position: position || 0 }
}

export async function remove(id) {
  const t = await getToken()
  if (!t) throw new Error('NO_TOKEN')
  await rpc('device_delete', { p_token: t, p_id: id })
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
  getToken, hasToken, bind, unbind, pull, setDone, add, remove,
  storageGet, storageSet, uuid
}
