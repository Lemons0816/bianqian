'use strict';
/* 桌面便签 · 设置窗口渲染进程
   状态一律以主进程快照为准。任何一端（设置页 / 右键菜单 / 托盘）改动设置后，
   主进程都会广播 sticky:settings:changed，这里立即重新拉取，保证两边显示一致。 */

// 不能声明全局 `const api`：preload 已用 contextBridge 在 window 上暴露了不可配置的 api，
// 全局词法声明与之冲突会抛 "Identifier 'api' has already been declared"，整个脚本直接不执行。
// 与主窗口 renderer.js 保持一致，用 rpc 这个不冲突的名字。
const rpc = window.api;
const $ = (s) => document.querySelector(s);
const NOTE_KEYS = ['theme', 'width', 'dock', 'pinned', 'collapsed']; // 存在 note 上
const NUM_KEYS = ['width', 'opacity', 'remindInterval'];

let snap = null;
let toastTimer = null;

function toast(msg) {
  const t = $('#toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
}

function currentValue(key) {
  const S = (snap && snap.settings) || {};
  const N = (snap && snap.note) || {};
  return NOTE_KEYS.includes(key) ? N[key] : S[key];
}

/** 把 DOM 值转成主进程需要的类型 */
function coerce(el) {
  const key = el.dataset.key;
  if (el.type === 'checkbox') return el.checked;
  if (NUM_KEYS.includes(key)) return parseInt(el.value, 10);
  if (key === 'dock' && el.value === '') return null;
  return el.value;
}

/** 把主进程快照填进 DOM。逐控件容错：某个控件出错不会让后面的开关全部留空。 */
function fill(data) {
  if (!data) return;
  snap = data;
  const S = snap.settings || {};
  const N = snap.note || {};

  document.body.dataset.theme = N.theme || 'lemon';

  // 自定义提醒间隔不在预设里时补一个临时选项，避免下拉框显示空白
  const freqSel = document.querySelector('[data-key="remindInterval"]');
  const curMin = Number(S.remindInterval);
  if (freqSel && ![5, 10, 15, 30, 60].includes(curMin)) {
    let opt = freqSel.querySelector('option[data-custom]');
    if (!opt) {
      opt = document.createElement('option');
      opt.dataset.custom = '1';
      freqSel.appendChild(opt);
    }
    opt.value = String(curMin);
    opt.textContent = `自定义 (${curMin} 分钟)`;
  }

  document.querySelectorAll('[data-key]').forEach((el) => {
    try {
      const v = currentValue(el.dataset.key);
      if (el.type === 'checkbox') el.checked = !!v;
      else el.value = (v === null || v === undefined) ? '' : String(v);
    } catch (err) {
      console.error('[设置] 填充控件失败', el.dataset.key, err);
    }
  });

  $('#titleInput').value = N.title || '';
  $('#customMin').value = S.remindInterval || 10;
  $('#version').textContent = 'v' + (snap.version || '—');
  $('#verBadge').textContent = 'v' + (snap.version || '—');
  const vb2 = $('#verBadge2');
  if (vb2) vb2.textContent = 'v' + (snap.version || '—');
  const legacyAcctEl = $('#accountEmail');
  if (legacyAcctEl) legacyAcctEl.textContent = (snap.account && snap.account.email) || '未登录';

  const cs = snap.cloud || { state: 'off' };
  const cb = $('#cloudBadge');
  cb.textContent = cs.state === 'connected' ? '已连接' : (cs.state === 'error' ? '连接失败' : '未连接');
  cb.className = 'badge ' + (cs.state === 'connected' ? 'on' : 'off');

  const rtOn = !!snap.realtime;
  const rb = $('#rtBadge');
  rb.textContent = rtOn ? '已连接（秒级）' : '未连接（轮询中）';
  rb.className = 'badge ' + (rtOn ? 'on' : 'off');
  // 已连接时不再展示排障 SQL / 复制按钮，只留一句简短说明
  const rtHint = $('#rtHint');
  if (rtHint) rtHint.textContent = rtOn
    ? '两端登录同一个邮箱即可实时同步同一份清单。'
    : '两端登录同一个邮箱才会同步同一份清单。若实时推送显示「未连接」，需在 Supabase 后台执行一次下面的 SQL，然后重启便签、刷新网页：';
  const sqlBox = $('#sqlBox'), copyBtn = $('#btnCopySql');
  if (sqlBox) sqlBox.style.display = rtOn ? 'none' : '';
  if (copyBtn) copyBtn.style.display = rtOn ? 'none' : '';
}

/** 主进程万一又有链路卡住，3 秒后给个可见提示，不要让用户面对一个静默的默认值页面 */
function withSlowHint(p, msg) {
  const t = setTimeout(() => toast(msg), 3000);
  return Promise.resolve(p).finally(() => clearTimeout(t));
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 账户面板：列出本机保存的账号，当前账号高亮，其它账号点「切换」即可免密登录 */
async function refreshAccounts() {
  const box = $('#accountList');
  if (!box || !rpc.accountsList) return;
  try {
    const data = await rpc.accountsList();
    const cur = data.current || '';
    const curEl = $('#currentAccount');
    if (curEl) curEl.textContent = cur || '未登录';
    const stEl = $('#currentState');
    if (stEl) stEl.textContent = cur ? '已登录 · 清单按账号隔离' : '未登录 · 清单仅保存在本机';
    if (!data.items || !data.items.length) {
      box.innerHTML = '<div class="acct-empty">还没有保存的账号，在下面登录或注册一个</div>';
      return;
    }
    box.innerHTML = data.items.map((it) => {
      const isCur = it.email === cur;
      const mail = esc(it.email);
      return `<div class="acct-item">
        <span class="acct-mail" title="${mail}">${mail}</span>
        ${isCur ? '<span class="acct-tag">当前</span>' : ''}
        <button class="btn tiny" data-action="accountSwitch" data-email="${mail}" ${isCur ? 'disabled' : ''}>${isCur ? '正在使用' : '切换'}</button>
        <button class="btn tiny" data-action="accountRemove" data-email="${mail}">移除</button>
      </div>`;
    }).join('');
  } catch (err) {
    box.innerHTML = '<div class="acct-empty">读取账号列表失败</div>';
  }
}

async function refresh() {
  try {
    fill(await withSlowHint(rpc.settingsGet(), '读取设置较慢，请稍候…'));
  } catch (err) {
    toast('读取设置失败：' + ((err && err.message) || err));
  }
  refreshAccounts();
}

document.addEventListener('change', async (e) => {
  const el = e.target.closest('[data-key]');
  if (!el) return;
  const key = el.dataset.key;
  const v = coerce(el);
  if (NUM_KEYS.includes(key) && !Number.isFinite(v)) { toast('请输入有效数字'); return refresh(); }
  try {
    // 主进程返回的就是改完之后的快照，直接回填，少一次 IPC 也避免竞态
    fill(await withSlowHint(rpc.settingsSet(key, v), '保存设置较慢，请稍候…'));
    toast('已保存');
    if (key === 'cloudSync') setTimeout(refresh, 1500);
  } catch (err) {
    toast('保存失败：' + ((err && err.message) || err));
    await refresh();
  }
});

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;

  if (action === 'close') { rpc.settingsClose(); return; }
  if (action === 'quit' && !window.confirm('确定退出便签吗？')) return;
  if (action === 'clearDone' && !window.confirm('确定清除所有已完成事项？云端也会一起删除。')) return;
  if (action === 'clearAll' && !window.confirm('确定清空全部事项？此操作不可撤销，且会同步删除云端数据。')) return;

  try {
    if (action === 'rename') {
      const v = $('#titleInput').value.trim();
      if (!v) { toast('标题不能为空'); return; }
      await rpc.settingsSet('title', v);
      toast('标题已保存');
    } else if (action === 'customInterval') {
      const m = parseInt($('#customMin').value, 10);
      if (!Number.isFinite(m) || m < 1 || m > 240) { toast('请输入 1–240 之间的分钟数'); return; }
      await rpc.settingsSet('remindInterval', m);
      toast('提醒间隔已设为 ' + m + ' 分钟');
    } else if (action === 'accountLogin' || action === 'accountSignup') {
      const email = ($('#acctEmail').value || '').trim();
      const password = $('#acctPass').value || '';
      if (!email || !password) { toast('请输入邮箱和密码'); return; }
      btn.disabled = true;
      try {
        if (action === 'accountSignup') await rpc.cloudSignup(email, password);
        else await rpc.cloudLogin(email, password);
        $('#acctPass').value = '';
        toast('登录成功，账号已保存到本机');
      } finally { btn.disabled = false; }
      await refreshAccounts();
    } else if (action === 'accountSwitch') {
      const email = btn.dataset.email;
      toast('正在切换账号…');
      btn.disabled = true;
      try { await rpc.accountsSwitch(email); toast('已切换到 ' + email); }
      finally { btn.disabled = false; }
      await refreshAccounts();
    } else if (action === 'accountRemove') {
      const email = btn.dataset.email;
      if (!window.confirm('从本机移除 ' + email + ' 的登录凭据？\n云端数据不会被删除。')) return;
      await rpc.accountsRemove(email);
      toast('已移除');
      await refreshAccounts();
    } else {
      await rpc.settingsAction(action);
      if (action === 'copySql') toast('SQL 已复制到剪贴板');
      if (action === 'clearDone' || action === 'clearAll') toast('已清除并同步到云端');
      if (action === 'resetLoginGuide') toast('下次启动会重新显示登录引导');
      if (action === 'refresh') toast('状态已刷新');
    }
  } catch (err) {
    toast('操作失败：' + ((err && err.message) || err));
  }

  if (action !== 'login' && action !== 'logout' && action !== 'quit') await refresh();
});

/* ---------------- 左侧导航：切换右侧面板 ---------------- */
const PANE_TITLES = {
  appearance: '外观', behavior: '行为', reminder: '提醒',
  account: '账户', cloud: '云同步', data: '数据', about: '关于'
};
function switchPane(name) {
  document.querySelectorAll('.nav-item').forEach((el) =>
    el.classList.toggle('active', el.dataset.pane === name));
  document.querySelectorAll('.panel').forEach((el) =>
    el.classList.toggle('active', el.dataset.pane === name));
  const title = $('#paneTitle');
  if (title) title.textContent = PANE_TITLES[name] || '设置';
  const pane = document.querySelector('.pane');
  if (pane) pane.scrollTop = 0;
}
document.addEventListener('click', (e) => {
  const nav = e.target.closest('.nav-item');
  if (nav) switchPane(nav.dataset.pane);
});

// 主进程里任何一处改了设置（含右键菜单 / 托盘），设置窗口立刻跟着变
if (rpc.onSettingsChanged) rpc.onSettingsChanged(() => refresh());
// 切回设置窗口时再兜底刷一次，避免窗口被遮挡期间漏掉广播
window.addEventListener('focus', () => refresh());
window.addEventListener('error', (e) => { console.error(e.error || e.message); toast('页面错误：' + (e.message || '')); });

refresh();
