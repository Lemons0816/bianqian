'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  init: () => ipcRenderer.invoke('sticky:init'),
  onNote: (cb) => ipcRenderer.on('sticky:note', (_e, d) => cb(d)),
  onRename: (cb) => ipcRenderer.on('sticky:rename', () => cb()),

  resize: (h) => ipcRenderer.send('sticky:resize', h),
  hover: (inside) => ipcRenderer.send('sticky:hover', inside),
  editing: (on) => ipcRenderer.send('sticky:editing', on),

  add: (text, opts) => ipcRenderer.invoke('sticky:add', text, opts || {}),
  memosSave: (obj) => ipcRenderer.invoke('sticky:memos:save', obj),
  memosDelete: (id) => ipcRenderer.invoke('sticky:memos:delete', id),
  toggle: (id) => ipcRenderer.invoke('sticky:toggle', id),
  edit: (id, text) => ipcRenderer.invoke('sticky:edit', { id, text }),
  remove: (id) => ipcRenderer.invoke('sticky:remove', id),
  clearDone: () => ipcRenderer.invoke('sticky:clearDone'),
  setTitle: (t) => ipcRenderer.invoke('sticky:setTitle', t),
  collapse: (v) => ipcRenderer.invoke('sticky:collapse', v),

  showMenu: () => ipcRenderer.send('sticky:showMenu'),
  quit: () => ipcRenderer.send('sticky:quit'),

  askInterval: (cb) => ipcRenderer.on('sticky:askInterval', (_e, cur) => cb(cur)),
  setInterval: (m) => ipcRenderer.invoke('sticky:setInterval', m),

  // 云端多账号登录
  cloudGetInfo: () => ipcRenderer.invoke('sticky:cloud:getInfo'),
  cloudLogin: (email, password) => ipcRenderer.invoke('sticky:cloud:login', { email, password }),
  cloudSignup: (email, password) => ipcRenderer.invoke('sticky:cloud:signup', { email, password }),
  cloudLogout: () => ipcRenderer.invoke('sticky:cloud:logout'),
  onCloudEvent: (cb) => ipcRenderer.on('sticky:cloud:event', (_e, d) => cb(d)),
  loginShown: (on) => ipcRenderer.send('sticky:login:shown', !!on),

  // 多账号：本机账号列表 / 一键切换 / 移除
  accountsList: () => ipcRenderer.invoke('sticky:accounts:list'),
  accountsSwitch: (email) => ipcRenderer.invoke('sticky:accounts:switch', { email }),
  accountsRemove: (email) => ipcRenderer.invoke('sticky:accounts:remove', { email }),

  // 设置窗口（独立窗口，与便签窗口共用同一份 preload）
  settingsOpen: () => ipcRenderer.send('sticky:settings:open'),
  settingsClose: () => ipcRenderer.send('sticky:settings:close'),
  settingsGet: () => ipcRenderer.invoke('sticky:settings:get'),
  settingsSet: (key, value) => ipcRenderer.invoke('sticky:settings:set', { key, value }),
  settingsAction: (action, payload) => ipcRenderer.invoke('sticky:settings:action', { action, payload }),
  onSettingsChanged: (cb) => ipcRenderer.on('sticky:settings:changed', (_e, d) => cb(d)),

  // 番茄钟（独立窗口，走主进程已登录的 Supabase 会话）
  pomoGet: () => ipcRenderer.invoke('pomo:get'),
  pomoSave: (state) => ipcRenderer.invoke('pomo:save', state),
  pomoSubscribe: () => ipcRenderer.send('pomo:subscribe'),
  onPomoChanged: (cb) => ipcRenderer.on('pomo:changed', (_e, d) => cb(d)),
  mediaControl: (action) => ipcRenderer.send('pomo:media', action),
  mediaInfo: () => ipcRenderer.invoke('pomo:media:info'),
  lyricGet: (track) => ipcRenderer.invoke('pomo:lyric', track),
  pomoWin: (action) => ipcRenderer.send('pomo:win', action),
  onPomoRestore: (cb) => ipcRenderer.on('pomo:restore', () => cb())
});
