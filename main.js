'use strict';
/**
 * 桌面便签 · 主进程
 * 负责：窗口创建、边缘吸附、自动隐藏/悬浮唤出、托盘、数据持久化、菜单
 */

const { app, BrowserWindow, Notification, screen, ipcMain, Menu, Tray, nativeImage, shell, dialog, clipboard, safeStorage } = require('electron');
const https = require('https');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { randomUUID } = require('crypto');
const CloudSync = require('./sync.js');

console.log('[便签] main.js 开始加载', new Date().toLocaleTimeString(), 'isPackaged =', app.isPackaged);
process.on('uncaughtException', (e) => { console.error('[便签] 未捕获异常:', e); });

/* ------------------------------------------------------------------ *
 * 常量
 * ------------------------------------------------------------------ */
const APP_DIR = __dirname;
const PAD = 14;        // 窗口内边距：给阴影留白，隐藏后露出的是这块区域里的"把手"
const STRIP = 8;       // 收起后留在屏幕上的高度/宽度（px）
const EDGE_GAP = 12;   // 收起后把手离屏幕边缘的间隙（px），避免把手直接贴死边缘
const HOT = 26;        // 热区：鼠标进入屏幕边缘这个范围即滑出
const HIDE_DELAY = 700;   // 鼠标离开后多久收起
const SNAP_DIST = 74;     // 松手后与边缘的距离小于此值就吸附
const ANIM_MS = 190;      // 展开/收起动画时长
const TICK_MS = 90;       // 光标轮询间隔
const MAX_RATIO = 0.62;   // 便签最高占工作区高度的比例
const REMIND_MIN = 1;     // 提醒间隔下限（分钟）
const REMIND_MAX = 240;   // 提醒间隔上限（分钟）

// 开机自启与正常启动一致：直接弹出便签界面（不再后台隐藏）

// 应用更新（GitHub 原生）：填入 "用户名/仓库名"（例如 "Lemons0816/bianqian"）即可启用。
// 之后只要在 GitHub 仓库发布一个 tag 形如 v1.1.0 的 Release 并附上两个 exe，便签就会自动检测到新版本并提示下载。
// 留空则完全禁用更新检查（不打扰、不报错）。
const GITHUB_REPO = 'Lemons0816/bianqian'; // GitHub 更新源：格式 "用户名/仓库名"。填入后启用自动更新检查（基于 GitHub Releases）。

const THEMES = ['lemon', 'mint', 'sky', 'rose', 'slate', 'paper'];
const THEME_NAMES = {
  lemon: '柠檬黄', mint: '薄荷绿', sky: '晴空蓝',
  rose: '樱花粉', slate: '暗夜灰', paper: '素雅白'
};

/* ------------------------------------------------------------------ *
 * 单实例
 * ------------------------------------------------------------------ */
const locked = app.requestSingleInstanceLock();
if (!locked) { app.quit(); return; }
// 开发模式与打包版共用同一份数据（%APPDATA%\便签）
app.setName('便签');
// 数据目录优先级：① 环境变量  ② 便携单文件 exe 旁边「数据」文件夹（自动创建）
//   ③ 绿色版 exe 同目录「数据」文件夹  ④ 默认 %APPDATA%\便签（安装版行为不变）
// 便携单文件 exe 会自解压到临时目录，process.execPath 临时路径；真实 exe 目录在
// electron-builder 提供的 PORTABLE_EXECUTABLE_DIR，用它才能在 exe 旁边存数据。
let __dataDir = process.env.BIANQIAN_USER_DATA;
if (!__dataDir) {
  try {
    // 单文件 portable：PORTABLE_EXECUTABLE_DIR = 用户双击的 exe 所在目录
    const __exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
    const __isPortable = !!process.env.PORTABLE_EXECUTABLE_DIR;
    const __data = path.join(__exeDir, '数据');
    if (__isPortable) {
      // 单文件便携版：自动在 exe 旁建「数据」文件夹，数据跟着 exe 走，拷 U 盘换电脑照用
      fs.mkdirSync(__data, { recursive: true });
      __dataDir = __data;
    } else if (fs.existsSync(__data)) {
      // 绿色版：exe 旁已有「数据」文件夹则用便携模式
      __dataDir = __data;
    }
  } catch (e) {}
}
app.setPath('userData', __dataDir || path.join(app.getPath('appData'), '便签'));
// 让 Windows 通知中心（Action Center）显示正确的应用名"便签"，而非原始 ID 或 "Electron"。
// 用可执行文件自身路径作为 AppUserModelID：Windows 会读取 exe 内嵌版本信息里的产品名（便签），
// 安装版和便携版都能正确归属，无需依赖开始菜单快捷方式。
app.setAppUserModelId(process.execPath);
// Win10 透明窗口需要 GPU 合成：禁用 GPU 会让 transparent:true 的窗口完全不显示
// （进程在、能响应点击、但画面全透明）。Win11 DWM 能兜住所以正常。
app.commandLine.appendSwitch('no-sandbox');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

/* ------------------------------------------------------------------ *
 * 状态
 * ------------------------------------------------------------------ */
const DATA_FILE = path.join(app.getPath('userData'), 'notes.json');

/** @type {Map<string, {note:object, win:BrowserWindow, hidden:boolean, lastOver:number, dragging:boolean, anim:any, moveTimer:any, destroyed:boolean}>} */
const entries = new Map();
const byWinId = new Map();
let state = null;
let tray = null;
let menuOpen = false;
let saveTimer = null;
let cloudStatus = { state: 'off', msg: '' };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const inRect = (r, x, y) => r && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
const uid = () => randomUUID();

function defaultNote(over = {}) {
  return Object.assign({
    id: uid(),
    title: '待办',
    theme: 'lemon',
    dock: 'top',          // top | bottom | left | right | null(自由悬浮)
    display: null,
    x: 0, y: 0,
    width: 300,
    height: 220,
    collapsed: false,
    pinned: false,        // 固定显示（不自动隐藏）
    items: [],
    memos: []             // 便签笔记（与云端 public.notes 同步；和待办 items 相互独立）
  }, over);
}

function firstRunNote() {
  const area = screen.getPrimaryDisplay().workArea;
  return defaultNote({
    title: '待办清单',
    items: [
      { id: uid(), text: '点击圆圈，完成一项 ✓', done: false },
      { id: uid(), text: '双击文字可以修改内容', done: true },
      { id: uid(), text: '拖住标题栏移动，松手自动吸附边缘', done: false },
      { id: uid(), text: '移开鼠标会自动收起，滑到边缘又出来', done: false },
      { id: uid(), text: '右键或点 ⋯ ：换颜色 / 退出便签', done: false }
    ],
    x: Math.round(area.x + (area.width - 300) / 2),
    y: area.y
  });
}

function loadState() {
  let data = null;
  try {
    if (fs.existsSync(DATA_FILE)) data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) { console.error('[便签] 读取配置失败', e); }
  if (!data || !Array.isArray(data.notes)) data = null;
  if (!data) {
    data = {
      version: 1,
      settings: {
        autohide: false,       // 默认常驻显示（Win10 自动隐藏会缩到边缘看不见）
        alwaysOnTop: true,
        opacity: 100,
        autostart: true,        // 默认开机自启：登录即就绪，手动"打开"变瞬间
        remindUnfinished: true, // 未完成任务提醒（Windows 通知中心）
        remindInterval: 10,     // 提醒间隔（分钟），可调
        sinkDone: false        // 完成后下沉到底部
      },
      notes: [firstRunNote()]
    };
  }
  data.settings = Object.assign(
    { autohide: false, alwaysOnTop: true, opacity: 100, autostart: true, remindUnfinished: true, remindInterval: 10, sinkDone: false, glass: true, cloudSync: !!loadCloudConfig(), skipLogin: false, hasLoggedIn: false, loggedOut: false },
    data.settings || {}
  );
  // 若磁盘上没有云端配置文件，强制关闭云同步开关（避免出现"勾了却连不上"）
  if (!loadCloudConfig()) data.settings.cloudSync = false;
  data.notes = (Array.isArray(data.notes) ? data.notes : []).map(n => Object.assign(defaultNote(), n));
  // 事项 id 规整为 UUID（Supabase 主键要求），旧版本的非 UUID id 在此统一升级
  let idFixed = false;
  data.notes.forEach(n => {
    if (!Array.isArray(n.items)) return;
    n.items.forEach(it => {
      if (it && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(it.id || '')) {
        it.id = randomUUID(); idFixed = true;
      }
    });
  });
  if (idFixed) {
    try { fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true }); fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8'); } catch (_) {}
  }
  // 单窗口模式：旧版本可能存了多张便签，这里合并成一张，避免丢数据
  if (data.notes.length === 0) {
    data.notes = [firstRunNote()];
  } else if (data.notes.length > 1) {
    const keep = data.notes[0];
    keep.items = data.notes.flatMap(n => n.items || []);
    if (!keep.title) keep.title = '待办清单';
    data.notes = [keep];
  }
  // 应用名称升级：旧的默认标题「便签」改为「待办清单」（用户自定义的标题不覆盖）
  data.notes.forEach(n => { if (n.title === '便签') n.title = '待办清单'; });
  // Win10 兼容性迁移（仅一次）：旧配置 autohide:true 会让便签缩到屏幕边缘看不见，
  // 强制改为常驻显示。用标记保证只迁移一次，用户之后可自行在设置里重新开启。
  if (!data.autohideMigrated) {
    data.settings.autohide = false;
    data.autohideMigrated = true;
    try { fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true }); fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8'); } catch (_) {}
  }
  return data;
}

function saveNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try {
    // 把云端同步状态一并持久化：下次启动可识别远端删除 / 未推送完的本地删除
    state.cloudKnownIds = Array.from(cloudKnownIds);
    state.pendingDeleteIds = Array.from(pendingDeleteIds);
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch (e) { console.error('[便签] 保存失败', e); }
}
function save() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}

/* ------------------------------------------------------------------ *
 * 几何计算
 * ------------------------------------------------------------------ */
function displayOf(note) {
  const list = screen.getAllDisplays();
  return list.find(d => d.id === note.display)
    || screen.getDisplayNearestPoint({ x: (note.x || 0) + 50, y: (note.y || 0) + 50 })
    || screen.getPrimaryDisplay();
}
const areaOf = note => displayOf(note).workArea;

/** 便签卡片（不含窗口留白）展开时的位置 */
function shownRect(note) {
  const area = areaOf(note);
  const w = note.width, h = Math.min(note.height, Math.max(120, area.height - 16));
  let x = clamp(note.x, area.x + 4, Math.max(area.x + 4, area.x + area.width - w - 4));
  let y = clamp(note.y, area.y + 4, Math.max(area.y + 4, area.y + area.height - h - 4));
  switch (note.dock) {
    case 'top': y = area.y; break;
    case 'bottom': y = area.y + area.height - h; break;
    case 'left': x = area.x; break;
    case 'right': x = area.x + area.width - w; break;
  }
  return { x: Math.round(x), y: Math.round(y), width: w, height: h };
}

/** 收起时的卡片位置：整体移出屏幕，只留 STRIP 在屏幕内 */
function hiddenRect(note) {
  const s = shownRect(note);
  const area = areaOf(note);
  switch (note.dock) {
    case 'top': return { ...s, y: Math.round(area.y + STRIP + EDGE_GAP - s.height - PAD) };
    case 'bottom': return { ...s, y: Math.round(area.y + area.height - STRIP - EDGE_GAP - PAD) };
    case 'left': return { ...s, x: Math.round(area.x + STRIP + EDGE_GAP - s.width - PAD) };
    case 'right': return { ...s, x: Math.round(area.x + area.width - STRIP - EDGE_GAP - PAD) };
    default: return s;
  }
}

const toWindow = c => ({
  x: Math.round(c.x - PAD), y: Math.round(c.y - PAD),
  width: Math.round(c.width + PAD * 2), height: Math.round(c.height + PAD * 2)
});

/** 收起状态下的"唤出热区"（可以超出窗口本身） */
function hotRect(note) {
  const s = shownRect(note), area = areaOf(note);
  switch (note.dock) {
    case 'top': return { x: s.x - 8, y: area.y, width: s.width + 16, height: HOT };
    case 'bottom': return { x: s.x - 8, y: area.y + area.height - HOT, width: s.width + 16, height: HOT };
    case 'left': return { x: area.x, y: s.y - 8, width: HOT, height: s.height + 16 };
    case 'right': return { x: area.x + area.width - HOT, y: s.y - 8, width: HOT, height: s.height + 16 };
    default: return null;
  }
}

/* ------------------------------------------------------------------ *
 * 窗口动画
 * ------------------------------------------------------------------ */
function animateTo(entry, target, ms = ANIM_MS) {
  if (entry.destroyed) return;
  if (entry.anim) { clearInterval(entry.anim); entry.anim = null; }
  const from = entry.win.getBounds();
  if (Math.abs(from.x - target.x) < 1 && Math.abs(from.y - target.y) < 1
    && Math.abs(from.width - target.width) < 1 && Math.abs(from.height - target.height) < 1) {
    setB(entry, target);
    return;
  }
  const t0 = Date.now();
  entry.anim = setInterval(() => {
    if (entry.destroyed) { clearInterval(entry.anim); return; }
    const p = Math.min(1, (Date.now() - t0) / ms);
    const e = 1 - Math.pow(1 - p, 3);
    setB(entry, {
      x: Math.round(from.x + (target.x - from.x) * e),
      y: Math.round(from.y + (target.y - from.y) * e),
      width: Math.round(from.width + (target.width - from.width) * e),
      height: Math.round(from.height + (target.height - from.height) * e)
    });
    if (p >= 1) { clearInterval(entry.anim); entry.anim = null; setB(entry, target); }
  }, 16);
}

/** 程序性移动窗口：记录时间戳，避免被误判为用户拖拽而触发吸附 */
function setB(entry, b) {
  entry.lastProgrammatic = Date.now();
  try { entry.win.setBounds(b); } catch (e) { /* 窗口可能正在销毁 */ }
}

function place(entry, animate = false) {
  if (entry.destroyed) return;
  const note = entry.note;
  const target = toWindow(entry.hidden ? hiddenRect(note) : shownRect(note));
  if (animate) animateTo(entry, target);
  else {
    if (entry.anim) { clearInterval(entry.anim); entry.anim = null; }
    setB(entry, target);
  }
}

function reveal(entry) {
  if (!entry.hidden) { entry.lastOver = Date.now(); return; }
  entry.hidden = false;
  place(entry, true);
  if (!entry.win.isVisible()) { try { entry.win.show(); } catch (e) { /* 窗口可能正在销毁 */ } }
  push(entry);
}
function hide(entry) {
  if (entry.hidden) return;
  if (!entry.note.dock || !state.settings.autohide || entry.note.pinned) return;
  entry.hidden = true;
  place(entry, true);
  push(entry);
}

/** 托盘一键唤出：强制归位+不透明+显示+聚焦（Win10 找不到主界面的兜底） */
function showAllNotes() {
  entries.forEach(e => {
    if (!e.note.dock) return;
    e.hidden = false;
    try {
      place(e, false);                       // 归位到 shownRect
      e.win.setOpacity(1);                   // 强制不透明（排除 opacity=0 导致看不见）
      if (!e.win.isVisible()) e.win.show();
      e.win.focus();
    } catch (err) { console.error('[showAllNotes]', err); }
    e.lastOver = Date.now() + 8000;
  });
  writeDiag('showAllNotes 已执行');
}

/** 诊断日志：写到用户目录，方便 Win10 现场排查（不影响功能） */
function writeDiag(msg) {
  try {
    const line = `[${new Date().toISOString()}] ${msg}\n`;
    fs.appendFileSync(path.join(app.getPath('userData'), 'win10-diag.log'), line);
  } catch (_) {}
}

/** 启动自检：若窗口不可见/在屏幕外，自动修复（Win10 兼容兜底） */
function selfHealWindows() {
  const pri = screen.getPrimaryDisplay().workArea;
  const lines = [`autohide=${state.settings.autohide} opacity=${state.settings.opacity} entries=${entries.size}`];
  entries.forEach((e, i) => {
    const b = e.win.getBounds();
    const visible = e.win.isVisible();
    const onScreen = b.x + b.width > pri.x && b.x < pri.x + pri.width && b.y + b.height > pri.y && b.y < pri.y + pri.height;
    lines.push(`win${i} hidden=${e.hidden} visible=${visible} onScreen=${onScreen} bounds=(${b.x},${b.y} ${b.width}x${b.height})`);
    if (!visible || !onScreen) {
      // 强制归位到主屏工作区中央
      const w = Math.min(e.note.width + PAD*2, pri.width - 40);
      const h = Math.min(e.note.height + PAD*2, pri.height - 40);
      const x = pri.x + Math.round((pri.width - w) / 2);
      const y = pri.y + Math.round((pri.height - h) / 2);
      try {
        e.hidden = false;
        e.win.setBounds({ x, y, width: w, height: h });
        e.win.setOpacity(1);
        e.win.show(); e.win.focus();
        e.lastOver = Date.now() + 8000;
        lines.push(`win${i} -> 自愈归位 (${x},${y} ${w}x${h})`);
      } catch (err) { lines.push(`win${i} 自愈失败: ${err}`); }
    }
  });
  writeDiag('selfHeal:\n' + lines.join('\n'));
}

function push(entry) {
  if (entry.destroyed) return;
  entry.win.webContents.send('sticky:note', {
    note: entry.note, settings: state.settings, hidden: entry.hidden, cloud: cloudStatus
  });
}
const pushAll = () => entries.forEach(push);

/** 任何一处改了设置都通知所有窗口：便签窗口刷新画面，设置窗口刷新开关状态。
    右键菜单、托盘、设置页三处共用它，避免"这边改了那边还显示旧值"。 */
function broadcastSettings() {
  BrowserWindow.getAllWindows().forEach((w) => {
    if (!w.isDestroyed()) {
      try { w.webContents.send('sticky:settings:changed', {}); } catch (_) {}
    }
  });
}

/* ------------------------------------------------------------------ *
 * 创建窗口
 * ------------------------------------------------------------------ */
function createNote(note, { isNew = false } = {}) {
  // Win10 修复：透明无边框窗口若在屏幕外(-9999)创建，ready-to-show 可能不触发，
  // 导致窗口永远不显示。直接按目标位置创建。
  const initial = toWindow(shownRect(note));
  const win = new BrowserWindow({
    width: initial.width,
    height: initial.height,
    x: initial.x, y: initial.y,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    backgroundColor: '#00000000',
    title: '待办清单',
    icon: path.join(APP_DIR, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(APP_DIR, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      devTools: false,
      backgroundThrottling: false
    }
  });

  const entry = {
    note, win,
    hidden: false,
    lastOver: Date.now() + (isNew ? 2600 : 1100), // 刚出现时先展示一会儿
    dragging: false,
    anim: null, moveTimer: null, destroyed: false
  };
  entries.set(note.id, entry);
  byWinId.set(win.id, entry);

  win.loadFile(path.join(APP_DIR, 'index.html'));

  let shown = false;
  const showNow = () => {
    if (shown || app.isQuitting || win.isDestroyed()) return;
    shown = true;
    try { entry.hidden = false; place(entry, false); win.show(); push(entry); } catch (e) { console.error('[diag] showNow 失败', e); }
  };
  win.webContents.on('did-finish-load', () => {
    showNow();   // Win10 兜底：内容加载完就显示，不等 ready-to-show
    if (process.env.STICKY_SHOT) console.log(`[diag] note=${note.id} loaded, bounds=`, win.getBounds(), 'dock=', note.dock, 'x=', note.x, 'y=', note.y);
  });
  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[diag] 加载失败 code=${code} ${desc} ${url}`);
  });
  win.webContents.on('did-start-loading', () => {
    if (process.env.STICKY_SHOT) console.log('[diag] 开始加载', note.id);
  });
  win.webContents.on('preload-error', (_e, p, err) => {
    console.error('[diag] preload 错误', p, err);
  });
  win.webContents.on('render-process-gone', (_e, d) => {
    console.error('[diag] renderer gone:', d.reason, d.exitCode);
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (process.env.STICKY_SHOT) console.log('[renderer]', message);
  });

  win.once('ready-to-show', showNow);
  // 最后的兜底：3 秒后仍未显示，强制显示（Win10 某些环境两个事件都不来）
  setTimeout(() => { if (!shown) { console.warn('[diag] ready-to-show 未触发，强制显示', note.id); showNow(); } }, 3000);

  win.on('moved', () => {
    // 程序性移动（吸附/动画/收起）不算用户拖拽
    if (entry.anim || entry.lastProgrammatic && Date.now() - entry.lastProgrammatic < 350) return;
    entry.dragging = true;
    entry.lastOver = Date.now();
    if (entry.moveTimer) clearTimeout(entry.moveTimer);
    entry.moveTimer = setTimeout(() => {
      entry.dragging = false;
      snap(entry);
      entry.lastOver = Date.now();
    }, 220);
  });

  win.on('focus', () => { entry.lastOver = Date.now(); });
  win.on('closed', () => {
    entry.destroyed = true;
    if (entry.anim) clearInterval(entry.anim);
    if (entry.moveTimer) clearTimeout(entry.moveTimer);
    byWinId.delete(win.id);
    entries.delete(note.id);
  });

  return entry;
}

/** 拖动结束：靠近边缘就吸附 */
function snap(entry) {
  const note = entry.note;
  const cur = entry.win.getBounds();
  const card = { x: cur.x + PAD, y: cur.y + PAD, width: note.width, height: note.height };
  const disp = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const area = disp.workArea;
  const d = {
    top: Math.abs(card.y - area.y),
    bottom: Math.abs((card.y + card.height) - (area.y + area.height)),
    left: Math.abs(card.x - area.x),
    right: Math.abs((card.x + card.width) - (area.x + area.width))
  };
  const best = Object.keys(d).reduce((a, b) => d[a] <= d[b] ? a : b);
  if (d[best] <= SNAP_DIST) note.dock = best; else note.dock = null;
  note.display = disp.id;
  note.x = Math.round(clamp(card.x, area.x - 40, area.x + area.width - 40));
  note.y = Math.round(clamp(card.y, area.y - 40, area.y + area.height - 40));
  place(entry, true);
  save();
  push(entry);
}

/* ------------------------------------------------------------------ *
 * 自动隐藏轮询
 * ------------------------------------------------------------------ */
function tick() {
  const p = screen.getCursorScreenPoint();
  const now = Date.now();
  entries.forEach(entry => {
    if (entry.destroyed || entry.dragging || menuOpen) return;
    const note = entry.note;
    if (!note.dock || !state.settings.autohide || note.pinned) {
      if (entry.hidden) reveal(entry);
      return;
    }
    if (entry.hidden) {
      if (inRect(hotRect(note), p.x, p.y)) reveal(entry);
      return;
    }
    const b = entry.win.getBounds();
    const over = inRect({ x: b.x - 2, y: b.y - 2, width: b.width + 4, height: b.height + 4 }, p.x, p.y);
    if (over || entry.win.isFocused() || entry.editing) entry.lastOver = now;
    else if (now - entry.lastOver > HIDE_DELAY) hide(entry);
  });
}

/* ------------------------------------------------------------------ *
 * 菜单
 * ------------------------------------------------------------------ */
function noteMenu(entry) {
  const note = entry.note;
  const S = state.settings;
  const radio = (v, cur) => v === cur ? '● ' : '   ';
  // 颜色 / 吸附位置是高频项，仍留在右键菜单；其余全部收进「设置」窗口。
  // 两边统一走 applySetting，避免出现两份行为不一致的实现。
  const themeMenu = Menu.buildFromTemplate(THEMES.map(t => ({
    label: `${radio(t, note.theme)}${THEME_NAMES[t]}`,
    type: 'normal',
    click: () => applySetting(entry, 'theme', t)
  })));
  const dockMenu = Menu.buildFromTemplate([
    ['top', '吸附到顶部'], ['bottom', '吸附到底部'],
    ['left', '吸附到左侧'], ['right', '吸附到右侧'], [null, '不吸附（自由悬浮）']
  ].map(([v, label]) => ({
    label: `${radio(v, note.dock)}${label}`,
    click: () => applySetting(entry, 'dock', v || null)
  })));

  // 完整选项在「设置」窗口里；右键菜单只留高频快捷项，避免长长一串难找。
  const tpl = [
    { label: '时钟…', click: () => openPomo() },
    { label: '设置…', click: () => openSettings() },
    { label: '重命名便签…', click: () => entry.win.webContents.send('sticky:rename') },
    { type: 'separator' },
    { label: '便签颜色', submenu: themeMenu },
    { label: '吸附位置', submenu: dockMenu },
    { label: '液态玻璃', type: 'checkbox', checked: !!S.glass,
      click: (it) => applySetting(entry, 'glass', it.checked) },
    { label: '云同步', type: 'checkbox', checked: !!S.cloudSync,
      click: (it) => applySetting(entry, 'cloudSync', it.checked) },
    { type: 'separator' },
    { label: '清除已完成', click: () => runAction(entry, 'clearDone') },
    { label: '清空全部事项', click: () => runAction(entry, 'clearAll') },
    { type: 'separator' },
    { label: '检查更新…', click: () => checkForUpdates(false) },
    { label: '关于便签…', click: () => showAbout() },
    { label: `便签 v${app.getVersion()}`, enabled: false },
    { type: 'separator' },
    { label: '退出便签', click: () => app.quit() }
  ];
  return Menu.buildFromTemplate(tpl);
}

function showNoteMenu(entry) {
  const m = noteMenu(entry);
  menuOpen = true;
  m.popup({
    window: entry.win,
    callback: () => { menuOpen = false; entry.lastOver = Date.now(); }
  });
}

function setAutostart(on) {
  state.settings.autostart = on;
  save();
  try {
    const baseArgs = app.isPackaged ? [] : [`"${APP_DIR}"`];
    app.setLoginItemSettings({
      openAtLogin: on,
      path: process.execPath,
      // 开机自启与正常启动一致：弹出便签界面（不再后台隐藏）
      args: baseArgs
    });
  } catch (e) { console.error('[便签] 开机自启设置失败', e); }
}

/* 确保开始菜单存在指向当前 exe 的"便签.lnk"。
   Windows 通知中心靠 AUMI(=exe 路径) 匹配开始菜单快捷方式来取显示名；
   有"便签.lnk"才会显示"便签"而非一长串 exe 路径。便携版(路径不固定/常在 Temp)尤其需要。 */
function ensureStartMenuShortcut() {
  try {
    const exe = process.execPath;
    const lnk = path.join(app.getPath('appData'), 'Microsoft\\Windows\\Start Menu\\Programs', '便签.lnk');
    const ps = [
      '$ErrorActionPreference="Stop"',
      '$lnk=$env:STICKY_LNK',
      '$exe=$env:STICKY_EXE',
      '$ws=New-Object -ComObject WScript.Shell',
      'if(Test-Path $lnk){$s=$ws.CreateShortcut($lnk);if($s.TargetPath -eq $exe){exit 0}}',
      '$s=$ws.CreateShortcut($lnk)',
      '$s.TargetPath=$exe',
      '$s.WorkingDirectory=Split-Path $exe',
      '$s.Description="便签"',
      '$s.Save()'
    ].join('\n');
    require('child_process').execFileSync('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', ps],
      { env: { ...process.env, STICKY_LNK: lnk, STICKY_EXE: exe }, windowsHide: true });
  } catch (e) {
    console.error('[便签] 创建开始菜单快捷方式失败（不影响主功能）', e);
  }
}

/* ------------------------------------------------------------------ *
 * 未完成任务提醒（Windows 通知中心）
 * ------------------------------------------------------------------ */
let remindTimer = null;

/** 取任意一个便签窗口，用于向渲染层请求"自定义间隔"输入 */
function anyNoteWin() {
  const e = [...entries.values()][0];
  return e ? e.win : null;
}

/** 按当前设置（开关 + 间隔）重置提醒定时器；间隔变化即时生效 */
function scheduleReminder() {
  if (remindTimer) { clearInterval(remindTimer); remindTimer = null; }
  if (!state || !state.settings.remindUnfinished) return;
  const ms = Math.max(REMIND_MIN, Math.min(REMIND_MAX, state.settings.remindInterval || 10)) * 60 * 1000;
  remindTimer = setInterval(showUnfinishedReminder, ms);
}

/** 提醒频率子菜单：固定预设 + 自定义分钟数 */
function remindIntervalMenu() {
  const presets = [5, 10, 15, 30, 60];
  const cur = state.settings.remindInterval || 10;
  const on = !!state.settings.remindUnfinished;
  const items = presets.map(m => ({
    label: m < 60 ? `${m} 分钟` : `${m / 60} 小时`,
    type: 'radio',
    checked: on && cur === m,
    click: () => applySetting(primaryEntry(), 'remindInterval', m)
  }));
  const isCustom = on && !presets.includes(cur);
  items.push({
    label: isCustom ? `自定义…（当前 ${cur} 分钟）` : '自定义…',
    click: () => { const w = anyNoteWin(); if (w) w.webContents.send('sticky:askInterval', cur); }
  });
  return Menu.buildFromTemplate(items);
}

function showUnfinishedReminder() {
  if (!state || !state.settings.remindUnfinished) return;
  const unfinished = [];
  entries.forEach(e => {
    if (e.note && Array.isArray(e.note.items)) {
      e.note.items.forEach(i => { if (i && !i.done) unfinished.push(i.text); });
    }
  });
  if (unfinished.length === 0) return; // 全部做完就不打扰

  const head = unfinished.slice(0, 3).map((t, i) => `${i + 1}. ${t}`).join('\n');
  const more = unfinished.length > 3 ? `\n…还有 ${unfinished.length - 3} 件` : '';
  try {
    const n = new Notification({
      title: `还有 ${unfinished.length} 件待办没完成`,
      body: head + more,
      icon: path.join(APP_DIR, 'assets', 'icon.png')
    });
    n.on('click', () => {
      // 点通知直接把便签唤出，方便立即处理
      entries.forEach(e => { reveal(e); e.lastOver = Date.now() + 60000; });
    });
    n.show(); // 必须显式 show()，否则通知不会真正显示
    if (process.env.STICKY_DEBUG) {
      // 诊断用（默认关闭）：记录每次提醒真正被提交显示的时刻，便于排查"没弹通知"问题
      try {
        require('fs').appendFileSync(path.join(app.getPath('userData'), 'remind-debug.log'),
          `[${new Date().toISOString()}] n.show() 已调用，未完成=${unfinished.length}\n`);
      } catch (_) { /* 诊断日志失败不影响主功能 */ }
    }
  } catch (e) { console.error('[便签] 提醒通知发送失败:', e); }
}

/* ------------------------------------------------------------------ *
 * 应用更新（通用 HTTP 检查，零额外依赖）
 * ------------------------------------------------------------------ */
function compareVersion(a, b) {
  const pa = String(a).split('.').map(x => parseInt(x, 10) || 0);
  const pb = String(b).split('.').map(x => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/**
 * 检查更新（GitHub Releases 原生）。
 * 只需在 GitHub 发布一个 Release（tag 形如 v1.1.0，并附上安装版/便携版 exe），
 * 便签便会自动检测到新版本并提示下载；无需自行维护 latest.json。
 * 未配置 GITHUB_REPO 时不打扰。
 * @param {boolean} silent 静默模式（启动时自动检查）：无更新/失败都不打扰；有更新才弹通知
 */
function showAbout() {
  const ver = app.getVersion();
  dialog.showMessageBox({
    type: 'info',
    title: '关于 便签',
    message: `便签（桌面悬浮便签 · 待办清单）  v${ver}`,
    detail:
      '贴在屏幕边缘的悬浮便签，做完一项打一个勾。\n' +
      '桌面 / 网页 / 手环通过 Supabase 共用同一份清单；多账号独立，偏好设置仅保存在本机。\n' +
      '\n' +
      `v${ver} 更新内容：\n` +
      '· 新增独立「账户」面板：登录 / 注册、本机账号列表、一键免密切换\n' +
      '· 设置页改为侧边栏布局，菜单 / 托盘 / 设置页改动实时一致\n' +
      '· 修复设置项不生效、显示与实际不符（脚本冲突 + 云同步网络阻塞）\n' +
      '· 修复登录框点别处无法输入、退出登录后重启不弹登录框\n' +
      '· 实时同步：Realtime 推送 + 轮询兜底；修复删除不同步与事项复活\n' +
      '\n' +
      '作者：Lemons0816'
  });
}

function checkForUpdates(silent) {
  if (!GITHUB_REPO) {
    if (!silent) dialog.showMessageBox({
      type: 'info', title: '检查更新', message: '尚未配置更新源',
      detail: '请在 main.js 顶部常量 GITHUB_REPO 填入 "用户名/仓库名"（例如 "Lemons0816/bianqian"）后，即可启用 GitHub 自动更新检查。'
    });
    return;
  }
  const api = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  fetch(api, {
    headers: { 'User-Agent': 'bianqian', 'Accept': 'application/vnd.github+json' },
    signal: ctrl.signal
  })
    .then((res) => {
      if (res.status === 404) throw new Error('仓库不存在或未发布 Release');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    })
    .then((info) => {
      if (info.draft || info.prerelease) {
        if (!silent) dialog.showMessageBox({ type: 'info', title: '检查更新', message: '暂无正式版更新' });
        return;
      }
      const cur = app.getVersion();
      const latest = String(info.tag_name || '').replace(/^v/i, '');
      if (!latest) throw new Error('未获取到版本号');
      if (compareVersion(latest, cur) > 0) {
        // 按当前运行形态选对应的包：便携版下便携包，安装版 / 开发运行下安装包。
        // 便携版单文件运行时会注入 PORTABLE_EXECUTABLE_DIR；以此区分，避免便携版用户
        // 被引导下载安装版（反之亦然）。
        const isPortableRun = !!process.env.PORTABLE_EXECUTABLE_DIR;
        const assets = info.assets || [];
        const isPortableAsset = (a) => /便携|portable/i.test(a.name);
        const isSetupAsset = (a) => /安装|setup/i.test(a.name) && !isPortableAsset(a);

        let asset = assets.find(isPortableRun ? isPortableAsset : isSetupAsset);
        // 找不到对应形态时，回退到另一种形态，再回退到第一个 asset
        if (!asset) asset = assets.find(isPortableRun ? isSetupAsset : isPortableAsset);
        if (!asset) asset = assets[0];
        const dl = asset ? asset.browser_download_url : info.html_url;
        const firstLine = (info.body || '').trim().split('\n')[0] || '';
        try {
          const n = new Notification({
            title: `便签有新版本 v${latest}`,
            body: (firstLine ? firstLine + '\n' : '') + '点击此通知前往下载',
            icon: path.join(APP_DIR, 'assets', 'icon.png')
          });
          if (dl) n.on('click', () => shell.openExternal(dl));
          n.show();
        } catch (e) { console.error('[便签] 更新通知失败:', e); }
        if (!silent && dl) shell.openExternal(dl); // 手动检查：直接打开下载直链
      } else if (!silent) {
        dialog.showMessageBox({ type: 'info', title: '检查更新', message: '已是最新版本', detail: `当前版本 v${cur}` });
      }
    })
    .catch((e) => {
      if (String(e && e.name) === 'AbortError') {
        if (!silent) dialog.showMessageBox({
          type: 'error', title: '检查更新', message: '检查更新超时',
          detail: '连接 api.github.com 超时。若正在使用 Steam++ / Watt Toolkit 等 GitHub 加速，请先关闭加速再试。'
        });
        return;
      }
      const msg = String(e && e.message || e);
      // 本地加速器/代理常用自签证书做 HTTPS 中间人，会导致证书校验失败或响应不是合法 JSON
      const proxied = /certificate|self.?signed|CERT_|unable to verify|TLS|SSL|Unexpected token|JSON|fetch failed/i.test(msg);
      const detail = proxied
        ? msg + '\n\n本机可能有网络加速器/代理拦截了 HTTPS（如 Steam++ / Watt Toolkit 的 GitHub 加速）。\n它会用自签证书代理 api.github.com，导致证书校验或响应解析失败。\n请关闭加速后重试，或把 api.github.com 加入其加速列表并信任其根证书。'
        : msg;
      if (!silent) dialog.showMessageBox({ type: 'error', title: '检查更新', message: '检查更新失败', detail });
      else console.error('[便签] 静默检查更新失败:', e);
    })
    .finally(() => clearTimeout(timer));
}

/* ------------------------------------------------------------------ *
 * 托盘
 * ------------------------------------------------------------------ */
function buildTray() {
  const iconPath = path.join(APP_DIR, 'assets', 'tray.png');
  tray = new Tray(nativeImage.createFromPath(iconPath));
  tray.setToolTip('待办清单');
  const S = state.settings;
  const menu = Menu.buildFromTemplate([
    {
      label: '显示主界面', click: () => showAllNotes()
    },
    { label: '时钟…', click: () => openPomo() },
    { label: '设置…', click: () => openSettings() },
    { type: 'separator' },
    // 托盘与右键菜单、设置页共用同一个 applySetting，改完会广播给所有窗口
    { label: '自动隐藏', type: 'checkbox', checked: !!S.autohide,
      click: (it) => applySetting(primaryEntry(), 'autohide', it.checked) },
    { label: '液态玻璃', type: 'checkbox', checked: !!S.glass,
      click: (it) => applySetting(primaryEntry(), 'glass', it.checked) },
    { label: '云同步', type: 'checkbox', checked: !!S.cloudSync,
      click: (it) => applySetting(primaryEntry(), 'cloudSync', it.checked) },
    { label: '置顶显示', type: 'checkbox', checked: !!S.alwaysOnTop,
      click: (it) => applySetting(primaryEntry(), 'alwaysOnTop', it.checked) },
    { label: '开机自动启动', type: 'checkbox', checked: !!S.autostart,
      click: (it) => applySetting(primaryEntry(), 'autostart', it.checked) },
    { label: '未完成任务提醒', type: 'checkbox', checked: !!S.remindUnfinished,
      click: (it) => applySetting(primaryEntry(), 'remindUnfinished', it.checked) },
    { label: '提醒频率', submenu: remindIntervalMenu() },
    { type: 'separator' },
    { label: '检查更新…', click: () => checkForUpdates(false) },
    { label: '关于便签…', click: () => showAbout() },
    { label: `便签 v${app.getVersion()}`, enabled: false },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() }
  ]);
  tray.setContextMenu(menu);
  tray.on('click', () => showAllNotes());
}

/* ------------------------------------------------------------------ *
 * IPC
 * ------------------------------------------------------------------ */
const entryOf = e => byWinId.get(BrowserWindow.fromWebContents(e.sender)?.id);

ipcMain.handle('sticky:init', (e) => {
  const entry = entryOf(e);
  if (!entry) return null;
  const disp = displayOf(entry.note);
    const cfg = loadCloudConfig();
    return {
      note: entry.note,
      settings: state.settings,
      work: disp.workArea,
      maxHeight: Math.round(disp.workArea.height * MAX_RATIO),
      hidden: entry.hidden,
      cloud: cloudStatus,
      cloudConfigured: !!(cfg && cfg.url && cfg.anonKey),
      // 首次打开（或退出登录后）需要弹注册/登录框。放在 init 返回值里可避免
      // 主进程 broadcast 事件早于渲染层注册监听器而丢失的时序问题。
      needLogin: !!(cfg && cfg.url && cfg.anonKey) && !!state.settings.cloudSync
        && !cloudReady && (!state.settings.skipLogin || !!state.settings.loggedOut),
      firstRun: !state.settings.hasLoggedIn
    };
});

const LOGIN_MIN_H = 340; // 登录框完整显示所需的最小窗口高度
ipcMain.on('sticky:resize', (e, h) => {
  const entry = entryOf(e);
  if (!entry) return;
  const max = Math.round(areaOf(entry.note).height * MAX_RATIO) + 90;
  // 登录覆盖层比便签卡片高，显示期间把窗口撑高，避免输入框/按钮被裁掉
  const wanted = entry.loginShown ? Math.max(h, LOGIN_MIN_H) : h;
  const nh = Math.round(clamp(wanted, 60, max));
  if (Math.abs(nh - entry.note.height) < 2) return;
  entry.note.height = nh;
  place(entry, false);
  save();
});
ipcMain.on('sticky:login:shown', (e, on) => {
  const entry = entryOf(e);
  if (!entry) return;
  entry.loginShown = !!on;
  const max = Math.round(areaOf(entry.note).height * MAX_RATIO) + 90;
  const nh = Math.round(clamp(on ? Math.max(entry.note.height, LOGIN_MIN_H) : entry.note.height, 60, max));
  entry.note.height = nh;
  place(entry, false);
  // 隐藏后渲染层会 reportHeight() 把窗口恢复到卡片真实高度
});

ipcMain.on('sticky:hover', (e, inside) => {
  const entry = entryOf(e);
  if (!entry || entry.dragging) return;
  entry.lastOver = Date.now();
  if (inside && entry.hidden) reveal(entry);
});
ipcMain.on('sticky:editing', (e, on) => {
  const entry = entryOf(e);
  if (entry) entry.editing = !!on;
});

const mutate = (entry, fn, skipPush = false) => {
  const before = entry.note.items.map((i) => i.id);
  fn();
  const after = new Set(entry.note.items.map((i) => i.id));
  let removed = false;
  // 记下这次被删掉的 id：在删除真正落到云端之前，拉取必须跳过它们，否则会被拉回来"复活"
  for (const id of before) {
    if (!after.has(id)) { pendingDeleteIds.add(id); removed = true; }
  }
  save();
  push(entry);
  // 点完成走单条 RPC，不整表回写：否则会用本地旧的 done 盖掉别端刚点的完成
  if (!skipPush) {
    // 有删除时把防抖缩到 250ms，尽快落到云端，缩小竞态窗口
    scheduleCloudPush(removed);
  }
};

ipcMain.handle('sticky:add', (e, text, opts) => {
  const entry = entryOf(e); if (!entry) return;
  const t = String(text || '').trim();
  if (!t) return;
  const o = (opts && typeof opts === 'object') ? opts : {};
  const pn = Number(o.priority);
  const p = (pn === 1 || pn === 2) ? pn : 0;
  const due = typeof o.due === 'string' ? o.due : '';
  mutate(entry, () => entry.note.items.push({
    id: uid(), text: t, title: String(o.title || t),
    priority: p, due: due, done: false
  }));
});
ipcMain.handle('sticky:toggle', (e, id) => {
  const entry = entryOf(e); if (!entry) return;
  let next = null;
  mutate(entry, () => {
    const it = entry.note.items.find(i => i.id === id);
    if (!it) return;
    it.done = !it.done;
    next = it.done;
    if (state.settings.sinkDone) {
      const rest = entry.note.items.filter(i => i.id !== id);
      entry.note.items = [...rest.filter(i => !i.done), it, ...rest.filter(i => i.done)];
    }
  }, true); // 不整表回写
  if (next === null) return;
  if (cloudReady && cloud) {
    cloud.setDone(id, next).catch((err) => {
      console.error('[云同步] 完成状态单条更新失败', err);
      scheduleCloudPush(true); // 兜底：单条失败时才回退到整表推送
    });
  }
});
ipcMain.handle('sticky:edit', (e, { id, text }) => {
  const entry = entryOf(e); if (!entry) return;
  const t = String(text || '').trim();
  mutate(entry, () => {
    const it = entry.note.items.find(i => i.id === id);
    if (it) { if (t) { it.text = t; it.title = t; } else entry.note.items = entry.note.items.filter(i => i.id !== id); }
  });
});
ipcMain.handle('sticky:remove', (e, id) => {
  const entry = entryOf(e); if (!entry) return;
  mutate(entry, () => { entry.note.items = entry.note.items.filter(i => i.id !== id); });
});
ipcMain.handle('sticky:clearDone', (e) => {
  const entry = entryOf(e); if (!entry) return;
  mutate(entry, () => { entry.note.items = entry.note.items.filter(i => !i.done); });
});

/* ---------------- 便签笔记（三端云同步，独立于待办 items） ---------------- */
function memosOf(entry) {
  if (!Array.isArray(entry.note.memos)) entry.note.memos = [];
  return entry.note.memos;
}
async function pullMemosFromCloud() {
  if (!cloudReady || !cloud) return;
  try {
    const rows = await cloud.pullNotes();
    entries.forEach((en) => {
      if (!en || en.destroyed) return;
      en.note.memos = rows.map((r) => ({
        id: r.id, title: r.title, content: r.content,
        position: r.position, updatedAt: r.updatedAt
      }));
      save(); push(en);
    });
  } catch (e) { console.error('[云同步] 便签拉取失败', e); }
}
function pushMemosToCloud() {
  if (!cloudReady || !cloud) return;
  const en = entries.find((x) => x && !x.destroyed);
  if (!en) return;
  cloud.pushNotes(memosOf(en)).catch((e) => console.error('[云同步] 便签推送失败', e));
}
ipcMain.handle('sticky:memos:save', (e, obj) => {
  const entry = entryOf(e); if (!entry || !obj || !obj.id) return;
  const list = memosOf(entry);
  const row = {
    id: String(obj.id),
    title: String(obj.title || ''),
    content: String(obj.content || ''),
    position: typeof obj.position === 'number' ? obj.position : list.length,
    updatedAt: new Date().toISOString()
  };
  const i = list.findIndex((x) => x.id === row.id);
  if (i >= 0) list[i] = row; else list.push(row);
  save(); push(entry);
  pushMemosToCloud();
});
ipcMain.handle('sticky:memos:delete', (e, id) => {
  const entry = entryOf(e); if (!entry) return;
  entry.note.memos = memosOf(entry).filter((x) => x.id !== id);
  save(); push(entry);
  pushMemosToCloud();
});
ipcMain.handle('sticky:setTitle', (e, title) => {
  const entry = entryOf(e); if (!entry) return;
  const t = String(title || '').trim() || '便签';
  mutate(entry, () => { entry.note.title = t.slice(0, 24); });
});
ipcMain.handle('sticky:collapse', (e, v) => {
  const entry = entryOf(e); if (!entry) return;
  mutate(entry, () => { entry.note.collapsed = !!v; });
});
ipcMain.handle('sticky:setInterval', (e, minutes) => {
  let m = parseInt(minutes, 10);
  if (isNaN(m)) return false;
  m = clamp(m, REMIND_MIN, REMIND_MAX);
  state.settings.remindUnfinished = true;
  state.settings.remindInterval = m;
  save();
  scheduleReminder();
  return m;
});
ipcMain.on('sticky:showMenu', (e) => {
  const entry = entryOf(e);
  if (entry) showNoteMenu(entry);
});
ipcMain.on('sticky:quit', () => app.quit());

/* ------------------------------------------------------------------ *
 * 设置窗口：菜单里的全部选项集中到这里，独立窗口不受便签小尺寸限制
 * ------------------------------------------------------------------ */
let settingsWin = null;

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 780, height: 620, minWidth: 600, minHeight: 420,
    title: '便签设置', resizable: true, autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(APP_DIR, 'preload.js'),
      contextIsolation: true, nodeIntegration: false
    }
  });
  settingsWin.loadFile(path.join(APP_DIR, 'settings.html'));
  settingsWin.on('closed', () => { settingsWin = null; });
}

/* ---------------- 番茄钟窗口 ---------------- */
let pomoWin = null;
let pomoUnsub = null;
function openPomo() {
  if (pomoWin && !pomoWin.isDestroyed()) { pomoWin.focus(); return; }
  pomoWin = new BrowserWindow({
    width: 720, height: 780,
    title: '时钟 · 专注',
    frame: false,                 // 无系统标题栏，自绘
    transparent: true,            // 透明背景，露出 CSS 圆角
    hasShadow: true,
    resizable: false,             // 透明窗口下禁缩放最稳，用「全屏」放大
    maximizable: false,
    fullscreenable: true,         // 允许 setFullScreen（全屏按钮依赖它）
    autoHideMenuBar: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(APP_DIR, 'preload.js'),
      contextIsolation: true, nodeIntegration: false
    }
  });
  pomoWin.loadFile(path.join(APP_DIR, 'pomo.html'));
  // 任务栏还原：通知渲染层反向播放放大动画
  pomoWin.on('restore', () => {
    setTimeout(() => {
      if (pomoWin && !pomoWin.isDestroyed()) pomoWin.webContents.send('pomo:restore');
    }, 80);
  });
  pomoWin.on('closed', () => {
    pomoWin = null;
    if (pomoUnsub) { try { pomoUnsub(); } catch (e) {} pomoUnsub = null; }
  });
}

// 番茄钟窗口控制（无边框自绘标题栏用）
ipcMain.on('pomo:win', (_e, action) => {
  if (!pomoWin || pomoWin.isDestroyed()) return;
  if (action === 'min') pomoWin.minimize();
  else if (action === 'close') pomoWin.close();
  else if (action === 'fullOn') { pomoWin.setFullScreen(true); pomoWin.focus(); }
  else if (action === 'fullOff') pomoWin.setFullScreen(false);
});

// 番茄钟云同步 IPC（复用已登录的 cloud 客户端）
ipcMain.handle('pomo:get', async () => {
  if (!cloudReady || !cloud) return null;
  try { return await cloud.getPomo(); } catch (e) { console.warn('[pomo] get', e); return null; }
});
ipcMain.handle('pomo:save', async (_e, state) => {
  if (!cloudReady || !cloud) return { ok: false, reason: 'not-logged-in' };
  try { await cloud.setPomo(state); return { ok: true }; }
  catch (e) { console.warn('[pomo] save', e); return { ok: false, reason: String(e && e.message || e) }; }
});
ipcMain.on('pomo:subscribe', (e) => {
  if (!cloudReady || !cloud) return;
  if (pomoUnsub) { try { pomoUnsub(); } catch (err) {} }
  pomoUnsub = cloud.subscribePomo((row) => {
    if (pomoWin && !pomoWin.isDestroyed()) pomoWin.webContents.send('pomo:changed', row);
  });
});

// 媒体播控：发送系统全局媒体键（上一曲 / 播放暂停 / 下一曲）
// Windows 用 keybd_event，macOS 用 osascript，Linux 用 playerctl（若安装）。
ipcMain.on('pomo:media', (_e, action) => {
  try {
    if (process.platform === 'win32') {
      const VK = { prev: 0xB1, playpause: 0xB3, next: 0xB0 };
      const code = VK[action];
      if (!code) return;
      // 用 PowerShell 调 user32.keybd_event 发一次按键（按下+抬起）
      const ps = "Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class K{[DllImport(\"user32.dll\")]public static extern void keybd_event(byte v,byte s,uint f,UIntPtr e);}' -ErrorAction SilentlyContinue; [K]::keybd_event(" + code + ",0,0,[UIntPtr]::Zero); [K]::keybd_event(" + code + ",0,2,[UIntPtr]::Zero)";
      require('child_process').exec('powershell -NoProfile -Command "' + ps + '"', () => {});
    } else if (process.platform === 'darwin') {
      const key = { prev: 'previous track', playpause: 'play', next: 'next track' }[action];
      if (key) require('child_process').exec('osascript -e \'tell application "System Events" to key code ' + (action === 'next' ? 124 : action === 'prev' ? 123 : 125) + '\'', () => {});
    } else {
      const arg = { prev: 'previous', playpause: 'play-pause', next: 'next' }[action];
      if (arg) require('child_process').exec('playerctl ' + arg, () => {});
    }
  } catch (e) { console.warn('[pomo:media]', e); }
});

// 读取系统当前播放媒体（歌名/歌手），Windows 用 PowerShell 查 GSMTC
ipcMain.handle('pomo:media:info', async () => {
  try {
    if (process.platform !== 'win32') return null;
    let script = path.join(APP_DIR, 'tools', 'read-media.ps1');
    // asar 内的文件外部 PowerShell 读不到：优先用 asar 外的 unpacked 副本（Electron 标准约定）
    const unpacked = script.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
    if (unpacked !== script && fs.existsSync(unpacked)) script = unpacked;
    const out = await new Promise((resolve) => {
      require('child_process').execFile('powershell',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script],
        { timeout: 8000, windowsHide: true, encoding: 'utf8' },
        (err, stdout) => resolve((stdout || '').trim()));
    });
    if (!out || out === 'null') return null;
    // 新格式：单行 JSON；兼容旧格式 TITLE:x|ARTIST:y|APP:z
    if (out.charAt(0) === '{') {
      const o = JSON.parse(out);
      if (!o || !o.title) return null;
      return {
        title: String(o.title || ''), artist: String(o.artist || ''), app: String(o.app || ''),
        pos: Number(o.pos) || 0, dur: Number(o.dur) || 0, state: String(o.state || '')
      };
    }
    const m = /^TITLE:(.*?)\|ARTIST:(.*?)(?:\|APP:(.*))?$/s.exec(out);
    if (!m) return null;
    return { title: m[1] || '', artist: m[2] || '', app: m[3] || '', pos: 0, dur: 0, state: '' };
  } catch (e) { return null; }
});

// ---------- 歌词：网易云公开接口取 LRC，按「歌名|歌手」缓存 ----------
const lyricMem = new Map();
let lyricDiskLoaded = false;

function lyricCachePath() {
  try { return path.join(app.getPath('userData'), 'lyric-cache.json'); } catch (e) { return null; }
}

function loadLyricDisk() {
  if (lyricDiskLoaded) return;
  lyricDiskLoaded = true;
  const p = lyricCachePath();
  if (!p) return;
  try {
    const o = JSON.parse(fs.readFileSync(p, 'utf8'));
    Object.keys(o).forEach((k) => { if (typeof o[k] === 'string') lyricMem.set(k, o[k]); });
  } catch (e) {}
}

function saveLyricDisk() {
  const p = lyricCachePath();
  if (!p) return;
  try {
    const obj = {};
    let n = 0;
    for (const [k, v] of lyricMem) { if (n++ > 150) break; obj[k] = v; }
    fs.writeFileSync(p, JSON.stringify(obj), 'utf8');
  } catch (e) {}
}

function httpGetJson(url, timeout = 8000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const u = new URL(url);
      const req = require('https').request({
        hostname: u.hostname,
        path: u.pathname + u.search,
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://music.163.com/' }
      }, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { data += c; });
        res.on('end', () => { try { finish(JSON.parse(data)); } catch (e) { finish(null); } });
      });
      req.on('error', () => finish(null));
      req.setTimeout(timeout, () => { try { req.destroy(); } catch (e) {} finish(null); });
      req.end();
    } catch (e) { finish(null); }
  });
}

function normStr(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[（(【\[].*?[）)】\]]/g, '')
    .replace(/[\s·、,，.\-'"_/]/g, '');
}

ipcMain.handle('pomo:lyric', async (_e, payload) => {
  try {
    const title = String((payload && payload.title) || '').trim();
    const artist = String((payload && payload.artist) || '').trim();
    if (!title) return null;
    loadLyricDisk();

    const key = (normStr(title) + '|' + normStr(artist)) || title;
    if (lyricMem.has(key)) return { lrc: lyricMem.get(key) };

    const q = encodeURIComponent((title + ' ' + artist).trim());
    const search = await httpGetJson('https://music.163.com/api/search/get/web?csrf_token=&s=' + q + '&type=1&offset=0&total=true&limit=10');
    const songs = (search && search.result && search.result.songs) || [];
    if (!songs.length) return null;

    const nt = normStr(title), na = normStr(artist);
    let best = null, bestScore = -1;
    for (const s of songs) {
      const st = normStr(s.name);
      const sa = normStr((s.artists || []).map((a) => a.name).join(''));
      let score = 0;
      if (st === nt) score += 100; else if (st.indexOf(nt) >= 0 || nt.indexOf(st) >= 0) score += 45;
      if (na && sa && (sa.indexOf(na) >= 0 || na.indexOf(sa) >= 0)) score += 40;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    if (!best || bestScore < 40) return null;

    const lyr = await httpGetJson('https://music.163.com/api/song/lyric?id=' + best.id + '&lv=-1&kv=-1&tv=-1');
    const lrc = String((lyr && lyr.lrc && lyr.lrc.lyric) || '');
    if (!lrc.trim()) return null;

    lyricMem.set(key, lrc);
    saveLyricDisk();
    return { lrc, name: best.name, artist: (best.artists || []).map((a) => a.name).join('/') };
  } catch (e) { return null; }
});

function primaryEntry() {
  return [...entries.values()][0] || null;
}

async function settingsSnapshot() {
  const entry = primaryEntry();
  const note = entry ? entry.note : (state.notes[0] || defaultNote());
  const N = note || defaultNote();
  const cfg = loadCloudConfig();
  // 邮箱直接读登录时缓存的本地值。这里绝不能 await 任何网络请求：
  // 一旦挂起，settingsGet / settingsSet 都永远不返回，设置页会停在 HTML 默认值，
  // 表现为"开关全空、改了没反应、显示与实际不符"。
  const email = (cloudReady && cloud && cloud.email) || null;
  return {
    // 显式补齐默认值：即使磁盘上的旧配置缺了某些键，设置页也不会显示成"全部关闭"
    settings: Object.assign({
      autohide: false, alwaysOnTop: true, opacity: 100, autostart: true,
      remindUnfinished: true, remindInterval: 10, sinkDone: false,
      glass: true, cloudSync: false, skipLogin: false, hasLoggedIn: false, loggedOut: false
    }, state.settings || {}),
    note: {
      title: N.title, theme: N.theme, dock: N.dock,
      width: N.width, pinned: !!N.pinned, collapsed: !!N.collapsed
    },
    account: { configured: !!(cfg && cfg.url && cfg.anonKey), ready: cloudReady, email },
    cloud: cloudStatus,
    realtime: !!(cloud && cloud.realtimeSubscribed),
    version: app.getVersion(),
    themes: THEMES.map(t => ({ id: t, name: THEME_NAMES[t] }))
  };
}

/** 所有设置项的唯一入口：右键菜单与设置窗口共用，副作用集中在这里 */
function applySetting(entry, key, value) {
  if (!entry) return;
  const S = state.settings;
  const note = entry.note;
  switch (key) {
    case 'theme':
      if (THEMES.includes(value)) { note.theme = value; save(); pushAll(); }
      break;
    case 'width': {
      const w = parseInt(value, 10);
      if ([260, 300, 360].includes(w)) { note.width = w; place(entry, true); save(); push(entry); }
      break;
    }
    case 'opacity': {
      const v = clamp(parseInt(value, 10) || 100, 50, 100);
      S.opacity = v; entries.forEach(e => { e.win.setOpacity(v / 100); push(e); }); save();
      break;
    }
    case 'dock': {
      const v = (value === '' || value === null || value === undefined) ? null : value;
      if (v !== null && !['top', 'bottom', 'left', 'right'].includes(v)) break;
      note.dock = v;
      const disp = displayOf(note);
      note.display = disp.id;
      const area = disp.workArea;
      if (v === 'top') note.y = area.y;
      if (v === 'bottom') note.y = area.y + area.height - note.height;
      if (v === 'left') note.x = area.x;
      if (v === 'right') note.x = area.x + area.width - note.width;
      if (!v) note.x = clamp(note.x, area.x, area.x + area.width - note.width);
      entry.hidden = false;
      place(entry, true);
      entry.lastOver = Date.now();
      save(); push(entry);
      break;
    }
    case 'pinned':
      note.pinned = !!value; entry.hidden = false; place(entry, true);
      entry.lastOver = Date.now(); save(); push(entry);
      break;
    case 'collapsed': note.collapsed = !!value; save(); push(entry); break;
    case 'title': {
      const t = String(value || '').trim().slice(0, 24);
      if (t) { note.title = t; save(); push(entry); }
      break;
    }
    case 'glass': S.glass = !!value; save(); pushAll(); break;
    case 'autohide': S.autohide = !!value; save(); pushAll(); break;
    case 'alwaysOnTop':
      S.alwaysOnTop = !!value;
      entries.forEach(e => e.win.setAlwaysOnTop(!!value, 'normal')); save();
      break;
    case 'sinkDone':
      S.sinkDone = !!value;
      // 打开时立刻把已完成项沉到底部，不用等下一次勾选才生效
      if (S.sinkDone) {
        entries.forEach(e => {
          e.note.items = [
            ...e.note.items.filter(i => !i.done),
            ...e.note.items.filter(i => i.done)
          ];
        });
      }
      save(); pushAll();
      break;
    case 'autostart': setAutostart(!!value); break;
    case 'remindUnfinished': S.remindUnfinished = !!value; save(); scheduleReminder(); break;
    case 'remindInterval': {
      const m = clamp(parseInt(value, 10) || 10, REMIND_MIN, REMIND_MAX);
      S.remindUnfinished = true; S.remindInterval = m; save(); scheduleReminder();
      break;
    }
    case 'cloudSync':
      S.cloudSync = !!value; save(); pushAll();
      if (S.cloudSync) startCloudSync(); else stopCloudSync();
      break;
    case 'skipLogin': S.skipLogin = !!value; save(); break;
    case 'hasLoggedIn': S.hasLoggedIn = !!value; save(); break;
    default: break;
  }
  // 统一收口：无论改哪一项，都把最新状态推给便签窗口并通知设置窗口刷新
  pushAll();
  broadcastSettings();
}

/** 动作类操作。清除必须走 mutate，否则云端残留会被拉回来「复活」。 */
async function runAction(entry, action) {
  switch (action) {
    case 'clearDone':
      if (entry) mutate(entry, () => { entry.note.items = entry.note.items.filter(i => !i.done); });
      break;
    case 'clearAll':
      if (entry) mutate(entry, () => { entry.note.items = []; });
      break;
    case 'checkUpdate': checkForUpdates(false); break;
    case 'about': showAbout(); break;
    case 'openDataDir': shell.openPath(path.dirname(DATA_FILE)); break;
    case 'copySql':
      clipboard.writeText([
        'do $$',
        'begin',
        '  if not exists (',
        '    select 1 from pg_publication_tables',
        "    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'todos'",
        '  ) then',
        "    execute 'alter publication supabase_realtime add table public.todos';",
        '  end if;',
        'end $$;',
        '',
        'alter table public.todos replica identity full;'
      ].join('\n'));
      break;
    case 'login': {
      // 关掉设置窗口，否则会挡住便签窗口上的登录覆盖层
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
      const e = primaryEntry();
      if (e) { try { reveal(e); e.win.focus(); } catch {} }
      // 「切换账号」要名副其实：先把当前账号干净退出（推送未保存改动 + 清会话），
      // 再弹登录框，避免新旧会话混在一起，登进去还是旧的清单。
      const currentEmail = (cloudReady && cloud && cloud.email) || null;
      if (cloudReady) {
        try { await doLogout({ silent: true }); }
        catch (err) { console.error('[云同步] 切换账号时退出失败', err); }
      }
      // 还没登录过时按普通登录文案显示，别对着空账号说「切换」
      broadcastCloudEvent('needLogin', { mode: currentEmail ? 'switch' : 'login', email: currentEmail });
      break;
    }
    case 'logout':
      await doLogout();
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
      break;
    case 'close':
      if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
      break;
    case 'resetLoginGuide':
      state.settings.skipLogin = false;
      state.settings.hasLoggedIn = false;
      save(); broadcastSettings();
      break;
    case 'quit':
      app.quit();
      break;
    case 'refresh':
    default: break;
  }
}

ipcMain.on('sticky:settings:open', () => openSettings());
ipcMain.on('sticky:settings:close', () => {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.close();
});
ipcMain.handle('sticky:settings:get', async () => settingsSnapshot());
ipcMain.handle('sticky:settings:set', async (_e, { key, value }) => {
  applySetting(primaryEntry(), key, value);
  return settingsSnapshot();
});
ipcMain.handle('sticky:settings:action', async (_e, { action, payload }) => {
  await runAction(primaryEntry(), action, payload);
  return settingsSnapshot();
});

/* ------------------------------------------------------------------ *
 * 云同步（Supabase）：让电脑 / 手机 / 手环共用同一份待办清单
 * ------------------------------------------------------------------ */
let cloud = null;          // CloudSync 实例
let cloudReady = false;    // 是否已成功登录并可用
let cloudUnsub = null;     // 取消 todos 实时订阅的函数
let cloudNotesUnsub = null;// 取消便签(notes)实时订阅的函数
let cloudPushTimer = null; // 推送防抖定时器
let cloudPollTimer = null; // 定时拉取兜底定时器（Realtime 失效时仍能同步）
let cloudBusy = false;     // 正在拉取/合并中，防止并发重入
let cloudNotified = false; // 是否已弹过"连接成功/失败"通知（只弹一次）
let cloudKnownIds = new Set();   // 已知"曾在云端存在过"的 id 集合，用于区分「新建未同步」与「被远端删除」
let pendingDeleteIds = new Set(); // 本地已删除、但还没成功推送到云端的 id；拉取时必须跳过，防止复活

function setCloudStatus(state, msg) {
  cloudStatus = { state, msg: msg || '' };
  pushAll(); // 把状态变化推给渲染层（更新右上角小云朵）
}

/** 读取云端配置：优先用户数据目录（不进安装包，避免泄露密码），其次项目目录（方便开发） */
function loadCloudConfig() {
  const candidates = [
    path.join(app.getPath('userData'), 'cloud-config.json'),
    path.join(APP_DIR, 'cloud-config.json')
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (e) { console.error('[云同步] 读取配置失败', e); }
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * 多账号：登录过的账号记在本机，设置页「账户」里点一下即可切换，无需重输密码。
 * 密码用 Windows 系统加密（DPAPI，绑定当前 Windows 用户）后存 accounts.json，
 * 不上传、不明文；账号列表只存邮箱。删账号即删本机凭据。
 * ------------------------------------------------------------------ */
const ACCOUNTS_FILE = path.join(app.getPath('userData'), 'accounts.json');

function loadAccounts() {
  try {
    if (fs.existsSync(ACCOUNTS_FILE)) {
      const j = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8'));
      if (j && Array.isArray(j.items)) return j;
    }
  } catch (e) { console.error('[账户] 读取账号列表失败', e); }
  return { current: null, items: [] };
}
function saveAccounts(a) {
  try {
    fs.mkdirSync(path.dirname(ACCOUNTS_FILE), { recursive: true });
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(a, null, 2), 'utf8');
  } catch (e) { console.error('[账户] 保存账号列表失败', e); }
}
function rememberAccount(email, password) {
  if (!email) return;
  try {
    const a = loadAccounts();
    let enc = '';
    if (password && safeStorage.isEncryptionAvailable()) {
      enc = safeStorage.encryptString(password).toString('base64');
    }
    const hit = a.items.find((x) => x.email === email);
    if (hit) { if (enc) hit.pwd = enc; }
    else a.items.push({ email, pwd: enc });
    a.current = email;
    saveAccounts(a);
  } catch (e) { console.error('[账户] 记住账号失败', e); }
}
function accountPassword(email) {
  const hit = loadAccounts().items.find((x) => x.email === email);
  if (!hit || !hit.pwd) return null;
  try { return safeStorage.decryptString(Buffer.from(hit.pwd, 'base64')); }
  catch { return null; }
}

// 向所有便签窗口广播云端登录状态变化（渲染层据此显示/隐藏登录界面）
function broadcastCloudEvent(type, payload) {
  entries.forEach(e => {
    if (!e.destroyed) e.win.webContents.send('sticky:cloud:event', { type, ...(payload || {}) });
  });
}

// 登录/注册/恢复会话成功后：建立实时订阅、首拉、通知渲染层
async function beginCloudSync() {
  cloudReady = true;
  // 记住「已成功登录过」：首次引导只弹一次；用户主动退出/切换账号后仍会重新弹
  state.settings.hasLoggedIn = true;
  state.settings.skipLogin = false;
  state.settings.loggedOut = false;
  saveNow(); // 立即落盘：避免用户马上关掉应用导致标记没保存
  // 自动恢复会话登录的账号也要出现在「账户」列表里（没有密码，切换时需重新输一次）
  if (cloud && cloud.email) {
    const a = loadAccounts();
    if (!a.items.some((x) => x.email === cloud.email)) {
      a.items.push({ email: cloud.email, pwd: '' });
      a.current = cloud.email;
      saveAccounts(a);
    }
  }
  setCloudStatus('connected', '已连接');
  // 实时订阅：任意一端改动都会触发 -> 自动重新拉取并合并
  // 订阅失败不能中断启动，后面还有定时轮询兜底
  try {
    cloudUnsub = cloud.subscribe(
      async () => {
        try { await pullAndMerge(); }
        catch (e) { console.error('[云同步] 实时更新失败', e); }
      },
      (status) => {
        // 让小云朵 / 设置页能看出到底是秒级实时还是只能靠 15s 轮询
        if (status === 'SUBSCRIBED') setCloudStatus('connected', '实时已连接');
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setCloudStatus('connected', '轮询同步（15s）');
        }
      }
    );
  } catch (e) {
    console.error('[云同步] 实时订阅建立失败（由定时轮询兜底）', e);
  }
  // 首拉失败也不能中断启动链路，否则兜底轮询永远起不来
  try { await pullAndMerge(); }
  catch (e) { console.error('[云同步] 首次拉取失败（由定时轮询重试）', e); }
  // 便签笔记：独立订阅 + 首拉
  try {
    cloudNotesUnsub = cloud.subscribeNotes(() => { pullMemosFromCloud(); });
  } catch (e) { console.error('[云同步] 便签实时订阅失败', e); }
  try { await pullMemosFromCloud(); }
  catch (e) { console.error('[云同步] 便签首次拉取失败', e); }
  startCloudPoll();     // 无论如何都启动 15s 兜底轮询：Realtime 未生效也能同步
  if (!cloudNotified) {
    cloudNotified = true;
    notifyCloud('云同步已连接', '待办清单已与云端同步');
  }
  broadcastCloudEvent('loggedIn', { email: cloud.email });
}

// 退出/切换账号：先 flush 本地改动，再断开并清会话
// 退出/切换时的网络操作都加超时：Supabase 在境外，请求挂住会让按钮点了没反应
const withTimeout = (p, ms, tag) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(tag + ' 超时')), ms))
]);

async function doLogout(opts = {}) {
  if (cloudReady && cloud) {
    const entry = [...entries.values()][0];
    if (entry) {
      try { await withTimeout(cloud.pushItems(entry.note.items), 3000, '退出前推送'); }
      catch (e) { console.error('[云同步] 退出前推送失败', e); }
    }
  }
  try { cloudUnsub && cloudUnsub(); } catch {}
  cloudUnsub = null;
  try { cloudNotesUnsub && cloudNotesUnsub(); } catch {}
  cloudNotesUnsub = null;
  stopCloudPoll();
  // signOut 是网络请求，超时也要继续往下走，后面有本地强制清会话兜底
  try { await withTimeout(cloud ? cloud.logout() : Promise.resolve(), 3000, '退出登录'); } catch {}
  // 强制删除本地会话文件：残留会话会让重启后自动登录，登录框就再也不弹
  try { fs.unlinkSync(path.join(app.getPath('userData'), 'auth-session.json')); } catch {}
  cloudReady = false;
  cloud = null;
  cloudKnownIds = new Set();
  pendingDeleteIds.clear();
  // 明确记住「用户主动退出过」：下次启动必须重新弹登录框，
  // 即使之前点过「暂不登录，仅本地使用」也要弹。
  state.settings.loggedOut = true;
  state.settings.skipLogin = false;
  state.settings.hasLoggedIn = false;
  saveNow(); // 立即落盘，退出后就算马上关机，下次启动也一定弹登录框
  setCloudStatus('off', '已退出');
  // 切换账号时由调用方紧接着广播带 mode 的 needLogin，这里不重复弹
  if (!opts.silent) broadcastCloudEvent('needLogin');
}

async function startCloudSync() {
  if (cloudReady) return;
  const cfg = loadCloudConfig();
  if (!cfg || !cfg.url || !cfg.anonKey) {
    console.warn('[云同步] 未找到 cloud-config.json 或缺少 url/anonKey，已跳过');
    setCloudStatus('off', '未配置');
    return; // 无云端配置：纯本地模式，不弹登录
  }
  cloud = new CloudSync();
  // 优先用持久化会话自动登录（重启免输密码）
  let info = null;
  try { info = await cloud.restore({ url: cfg.url, anonKey: cfg.anonKey }); }
  catch (e) { console.error('[云同步] 恢复会话失败', e); }
  if (info) { await beginCloudSync(); return; }
  // 无会话：首次打开（或退出登录后）弹出注册/登录界面；选过「仅本地」则不再打扰
  setCloudStatus('off', '需要登录');
  if (!state.settings.skipLogin || state.settings.loggedOut) broadcastCloudEvent('needLogin');
}

/* 云端登录相关 IPC：多账号，各登各的，数据库按 user_id 隔离、互不可见 */
ipcMain.handle('sticky:cloud:getInfo', async () => {
  const cfg = loadCloudConfig();
  const configured = !!(cfg && cfg.url && cfg.anonKey);
  return {
    configured,
    ready: cloudReady,
    email: cloudReady && cloud ? cloud.email : null,
    needLogin: configured && !!state.settings.cloudSync && !cloudReady
      && (!state.settings.skipLogin || !!state.settings.loggedOut),
    firstRun: !state.settings.hasLoggedIn
  };
});
ipcMain.handle('sticky:cloud:login', async (e, { email, password }) => {
  const cfg = loadCloudConfig();
  if (!cfg || !cfg.url || !cfg.anonKey) throw new Error('未配置云端');
  cloud = new CloudSync();
  await cloud.login({ url: cfg.url, anonKey: cfg.anonKey, email, password });
  await beginCloudSync();
  rememberAccount(email, password); // 记到本机账号列表，之后可一键切换
  return { ok: true, email: cloud.email };
});
ipcMain.handle('sticky:cloud:signup', async (e, { email, password }) => {
  const cfg = loadCloudConfig();
  if (!cfg || !cfg.url || !cfg.anonKey) throw new Error('未配置云端');
  cloud = new CloudSync();
  const r = await cloud.signUp({ url: cfg.url, anonKey: cfg.anonKey, email, password });
  await beginCloudSync();
  rememberAccount(email, password);
  return { ok: true, email: r.email };
});
ipcMain.handle('sticky:cloud:logout', async () => { await doLogout(); return { ok: true }; });

/* 设置页「账户」面板：列出本机保存的账号，点一下直接切换 */
ipcMain.handle('sticky:accounts:list', () => {
  const a = loadAccounts();
  return {
    current: (cloudReady && cloud && cloud.email) || a.current || null,
    items: a.items.map((x) => ({ email: x.email, saved: !!x.pwd }))
  };
});
ipcMain.handle('sticky:accounts:switch', async (_e, { email }) => {
  const pwd = accountPassword(email);
  if (!pwd) throw new Error('该账号没有可用的登录凭据，请用密码登录一次后再切换');
  const cfg = loadCloudConfig();
  if (!cfg || !cfg.url || !cfg.anonKey) throw new Error('未配置云端');
  // 先干净退出当前账号（不弹登录框），再用保存的凭据直接登录目标账号
  try { await doLogout({ silent: true }); } catch (e) { console.error('[账户] 切换前退出失败', e); }
  cloud = new CloudSync();
  await cloud.login({ url: cfg.url, anonKey: cfg.anonKey, email, password: pwd });
  await beginCloudSync();
  const a = loadAccounts(); a.current = email; saveAccounts(a);
  return { ok: true, email: cloud.email };
});
ipcMain.handle('sticky:accounts:remove', async (_e, { email }) => {
  const a = loadAccounts();
  a.items = a.items.filter((x) => x.email !== email);
  if (a.current === email) a.current = null;
  saveAccounts(a);
  return { ok: true };
});

/** 拉取云端并和本地合并：
 *  - 云端有、本地也有的项：云端覆盖（含 done 状态、position 顺序）。
 *  - 云端有、本地没有的项：新增到本地（其他设备加的）。
 *  - 本地有、云端没有的项：
 *      · 若该项"曾经在云端存在过"（cloudKnownIds 记录）→ 说明被别的设备删了 → 本地删除（关键：不再把删除复活）；
 *      · 若从未推上过云端（本机新建还没同步）→ 保留并回传。
 *  - 合并后把 cloudKnownIds 刷新成当前云端集合，供下次判断。
 *  - pushBack=true（默认，用于本地改动后/实时事件）：合并后把"本地新建项"回传云端；
 *    pushBack=false（用于定时兜底轮询）：只把云端变化拉下来，绝不回传，避免误删别人刚加的项。
 *  - 注意：参数绝对不能叫 push！全局有 push(entry) 负责把便签推给渲染层，
 *    同名参数会把它遮蔽成布尔值 -> "push is not a function"，整个同步链路中断。
 */
async function pullAndMerge(pushBack = true) {
  if (!cloudReady || !cloud || cloudBusy) return;
  cloudBusy = true;
  try {
    const entry = [...entries.values()][0];
    if (!entry) return;
    const remote = await cloud.pull();
    const remoteMap = new Map(remote.map(r => [r.id, r]));
    const remoteIds = new Set(remoteMap.keys());

    const result = [];
    const seen = new Set();
    // 1) 云端项：直接采用（顺序以云端 position 为准）
    remote.forEach(r => {
      // 本地刚删除、删除请求还没落到云端的项必须跳过：
      // 否则云端残留行会被当成"云端项"重新写回本地（表现为删掉过一会又回来）
      if (pendingDeleteIds.has(r.id)) return;
      result.push({
        id: r.id, text: r.text, done: !!r.done,
        title: r.title || r.text,
        priority: typeof r.priority === 'number' ? r.priority : 0,
        due: r.due || ''
      });
      seen.add(r.id);
    });
    // 2) 本地独有项：区分「新建未同步」与「被远端删除」
    for (const it of entry.note.items) {
      if (seen.has(it.id)) continue; // 已被云端项覆盖
      if (cloudKnownIds.has(it.id)) {
        // 曾经在云端、现在没了 → 被别的设备删了 → 丢弃，绝不复活
        console.log('[云同步] 云端已删除，本地移除: ' + it.id);
      } else {
        // 从未推上云端 → 视为本机新建，保留稍后上传
        result.push({
          id: it.id, text: it.text, done: !!it.done,
          title: it.title || it.text,
          priority: typeof it.priority === 'number' ? it.priority : 0,
          due: it.due || ''
        });
      }
    }
    // 3) 排序：云端项按云端 position；本机新建项排末尾
    result.sort((a, b) => {
      const pa = remoteMap.has(a.id) ? (remoteMap.get(a.id).position ?? 1e9) : 1e9;
      const pb = remoteMap.has(b.id) ? (remoteMap.get(b.id).position ?? 1e9) : 1e9;
      return pa - pb;
    });

    entry.note.items = result;
    cloudKnownIds = remoteIds; // 刷新"已知云端集合"
    save();
    push(entry); // 无条件刷新界面（这里调的是全局函数）

    if (pushBack) {
      // 仅当确有"本地新建未同步"项时才回传，避免回环
      const hasNewLocal = result.some(it => !remoteIds.has(it.id));
      if (hasNewLocal) scheduleCloudPush(true);
    }
  } finally {
    cloudBusy = false;
  }
}

/** 定时拉取兜底：Realtime 未开启或偶发掉线时，仍能同步其他端的增删改（只拉不推） */
function startCloudPoll() {
  stopCloudPoll();
  cloudPollTimer = setInterval(async () => {
    // 被网页端解绑：自动退出登录并弹回登录框（15s 内生效）
    try {
      if (cloud && typeof cloud.checkRevoked === 'function' && await cloud.checkRevoked()) {
        stopCloudPoll();
        await doLogout({ silent: true });
        broadcastCloudEvent('needLogin', { mode: 'login', email: null });
        return;
      }
    } catch (e) { /* 探针异常不打断正常同步 */ }
    // 上次删除若推送失败，借轮询重试，避免云端残留一直把条目拉回来
    if (pendingDeleteIds.size) scheduleCloudPush(true);
    pullAndMerge(false);
    pullMemosFromCloud();   // 便签也跟着 15s 兜底轮询
  }, 15000);
}
function stopCloudPoll() {
  if (cloudPollTimer) { clearInterval(cloudPollTimer); cloudPollTimer = null; }
}

/** 本地改动后，防抖地把当前列表推回云端 */
function scheduleCloudPush(immediate) {
  if (!cloudReady || !cloud) return;
  if (cloudPushTimer) clearTimeout(cloudPushTimer);
  cloudPushTimer = setTimeout(async () => {
    cloudPushTimer = null;
    const entry = [...entries.values()][0];
    if (!entry) return;
    try {
      await cloud.pushItems(entry.note.items);
      // 推送成功后云端==本地，刷新"已知云端集合"，否则刚删掉的项会被误判为「新建」而复活
      cloudKnownIds = new Set(entry.note.items.map(i => i.id));
      if (pendingDeleteIds.size) {
        console.log('[云同步] 本地删除已同步到云端: ' + Array.from(pendingDeleteIds).join(','));
        pendingDeleteIds.clear();
        save(); // 把"保护已解除"落盘，避免重启后又拉回云端残留
      }
    } catch (e) { console.error('[云同步] 推送失败（本地删除保留待重试）', e); }
  }, immediate ? 250 : 600);
}

function stopCloudSync() {
  if (cloudUnsub) { try { cloudUnsub(); } catch (_) {} cloudUnsub = null; }
  if (cloudNotesUnsub) { try { cloudNotesUnsub(); } catch (_) {} cloudNotesUnsub = null; }
  stopCloudPoll();
  cloudReady = false;
  cloud = null;
  setCloudStatus('off', '已关闭');
}

function notifyCloud(title, body) {
  try {
    const n = new Notification({ title, body, icon: path.join(APP_DIR, 'assets', 'icon.png') });
    n.show();
  } catch (e) { console.error('[云同步] 通知失败', e); }
}

/* ------------------------------------------------------------------ *
 * 启动
 * ------------------------------------------------------------------ */
app.whenReady().then(() => {
  // 启动即写日志：只要新包运行，日志必然出现，便于确认版本（旧包不会写）
  writeDiag(`===== 便签启动 v${app.getVersion()} | ${app.isPackaged ? '打包版' : '开发版'} =====`);
  ensureStartMenuShortcut();
  state = loadState();
  // 还原"已知云端 id 集合"，使 App 关闭期间被远端删除的项在下次启动时仍能正确移除（而非复活）
  cloudKnownIds = new Set(Array.isArray(state.cloudKnownIds) ? state.cloudKnownIds.filter(id => typeof id === 'string') : []);
  pendingDeleteIds = new Set(Array.isArray(state.pendingDeleteIds) ? state.pendingDeleteIds.filter(id => typeof id === 'string') : []);

  state.notes.forEach(note => {
    const entry = createNote(note);
    entry.win.setAlwaysOnTop(!!state.settings.alwaysOnTop, 'normal');
    entry.win.setOpacity((state.settings.opacity || 100) / 100);
  });

  buildTray();
  // 云同步：若设置开启且有配置文件，则自动连接（失败不影响主功能，仅右上角小云朵变红）
  if (state.settings.cloudSync) startCloudSync();
  // 若开启了开机自启，确保登录项已注册（首次运行 / 设置被改后都能对齐）
  if (state.settings.autostart) setAutostart(true);
  setInterval(tick, TICK_MS);
  setTimeout(selfHealWindows, 2500);   // Win10 兜底：启动后自检窗口是否真的可见
  // 未完成任务提醒：按用户设定间隔弹 Windows 通知（默认每 10 分钟）
  scheduleReminder();
  // 启动后静默检查更新（不打扰；有新版才弹通知，未配置 GITHUB_REPO 则跳过）
  if (GITHUB_REPO) setTimeout(() => checkForUpdates(true), 8000);

  app.on('second-instance', () => {
    entries.forEach(e => { reveal(e); e.lastOver = Date.now() + 3500; });
  });

  if (process.env.STICKY_SHOT) runShotMode();
});

app.on('before-quit', () => { app.isQuitting = true; saveNow(); });
app.on('will-quit', () => saveNow());
// 全部便签被删掉后保留托盘，方便再新建
app.on('window-all-closed', () => { if (app.isQuitting) app.quit(); });

/* ------------------------------------------------------------------ *
 * 自检模式：STICKY_SHOT=1 时自动截图，用于开发验证
 * ------------------------------------------------------------------ */
async function runShotMode() {
  const { desktopCapturer } = require('electron');
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const shot = async (name) => {
    const srcs = await desktopCapturer.getSources({
      types: ['screen'], thumbnailSize: { width: 1920, height: 1080 }
    });
    if (!srcs.length) return console.error('[shot] 没有捕获到屏幕');
    const dir = path.join(APP_DIR, 'tools');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), srcs[0].thumbnail.toPNG());
    console.log('[shot] 已保存 ' + name);
  };
  const entry = [...entries.values()][0];
  if (!entry) return app.quit();

  // STICKY_DOCK=top|bottom|left|right：模拟把便签拖到该边附近，触发真实 snap() 判定
  if (process.env.STICKY_DOCK) {
    const dock = process.env.STICKY_DOCK;
    entry.note.dock = null;
    const disp = screen.getDisplayNearestPoint({ x: 0, y: 0 });
    const area = disp.workArea;
    const w = entry.note.width;
    const h = Math.min(entry.note.height, area.height - 16);
    let bx = area.x + 120, by = area.y + 120;
    if (dock === 'left') bx = area.x - 20;
    else if (dock === 'right') bx = area.x + area.width - w + 20;
    else if (dock === 'top') { bx = area.x + 120; by = area.y - 20; }
    else if (dock === 'bottom') { bx = area.x + 120; by = area.y + area.height - h + 20; }
    entry.win.setBounds({ x: bx, y: by, width: w + PAD * 2, height: h + PAD * 2 });
    snap(entry); // 真实吸附判定
    console.log('[diag] 模拟拖到 ' + dock + ' 边缘 → snap 判定 dock =', entry.note.dock,
                '| bounds =', JSON.stringify(entry.win.getBounds()),
                '| area =', JSON.stringify(area));
    await wait(900);
  }

  const move = (x, y) => entry.win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
  const click = (x, y) => {
    move(x, y);
    entry.win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
    entry.win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
  };

  await wait(2200);
  await shot('shot-open.png');                       // 展开态

  entry.lastOver = 0; hide(entry);                   // 强制收起
  await wait(600);
  await shot('shot-hidden.png');                     // 收起态（只有把手）

  move(164, entry.win.getBounds().height - 4);       // 模拟鼠标滑到把手 → 应唤出
  await wait(600);
  console.log('[diag] 悬停后 hidden =', entry.hidden, 'bounds =', JSON.stringify(entry.win.getBounds()));
  await shot('shot-reveal.png');

  click(40, 77);                                     // 点击第 1 项的圆圈 → 应打勾
  await wait(500);
  console.log('[diag] items =', entry.note.items.map(i => i.done).join(','));
  await shot('shot-toggled.png');

  click(291, 77);                                    // 点击 ✕ 删除第 1 项
  await wait(500);
  console.log('[diag] 删除后 items 数 =', entry.note.items.length);

  app.quit();
}
