// 手环端主题：深色 / 浅色
// Vela 的坑：
// 1) 复合类选择器(.a.b)在部分固件被当成「或」匹配 → 一律用单类覆盖。
// 2) 根节点 classList 里取对象属性(_vm_.cls.tPage)会让渲染层求值失败 →
//    整页白屏，所以主题类必须是顶层字符串变量(_vm_.tPage)。
// 3) @system.storage 并发调用会丢回调 → 统一走 supabase.js 的串行队列。
// 4) Vela 每个页面各自打包一份本模块，模块级变量无法跨页共享；且 storage.get
//    是异步的，页面首帧会先按 CSS 默认(深色)渲染，再异步变浅色 → 「闪一下」。
//    解法：把最近一次主题同步写进全局对象，页面 onInit 先同步 paint 一次。
import sb from './supabase.js'

const KEY = 'bianqian_theme_v2'
let cached = 'dark'

function box() {
  try { if (typeof globalThis !== 'undefined') return globalThis } catch (e) {}
  return null
}
function stash(mode) {
  cached = mode
  const g = box()
  if (g) { try { g.__bqTheme = mode } catch (e) {} }
}
function peek() {
  const g = box()
  if (g && (g.__bqTheme === 'light' || g.__bqTheme === 'dark')) return g.__bqTheme
  return cached
}

export async function readTheme() {
  // 每次 onShow 都重新读 storage（设置页可能刚改过主题），cached 只作读取失败兜底
  let v = await sb.storageGet(KEY)
  if (!v) v = await sb.storageGet(KEY)
  const mode = v === 'light' ? 'light' : 'dark'
  stash(mode)
  console.log('[便签] theme ' + mode)
  return mode
}

export async function writeTheme(mode) {
  const m = mode === 'light' ? 'light' : 'dark'
  stash(m)
  await sb.storageSet(KEY, m)
  return m
}

// 立即（同步）把主题类写到页面，不等 storage
export function paint(vm, light) {
  vm.tPage = light ? 'ltPage' : ''
  vm.tLine = light ? 'ltLine' : ''
  vm.tCard = light ? 'ltCard' : ''
  vm.tText = light ? 'ltText' : ''
  vm.tSub = light ? 'ltSub' : ''
  vm.light = !!light
}

// 同步：用「已知的最近一次主题」先画一遍，避免首帧深色闪。
// 页面应在 onInit 里调用（onInit 早于首次渲染）。
export function paintCached(vm) {
  paint(vm, peek() === 'light')
}

export function applyTheme(vm) {
  paintCached(vm)                       // 先同步，首帧就是正确主题
  return readTheme().then((mode) => {   // 再异步校正（跨页/重启后）
    paint(vm, mode === 'light')
    return mode
  })
}

// 所有页面都用 `import theme from '../../common/theme.js'`（默认导入），
// 必须有默认导出，否则 theme === undefined，页面生命周期第一行就抛 TypeError。
export default { readTheme, writeTheme, paint, paintCached, applyTheme }
