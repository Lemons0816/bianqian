'use strict';
/* 桌面便签 · 渲染进程：负责画面与交互，数据一律由主进程下发 */

const rpc = window.api;
const $ = (s) => document.querySelector(s);

let note = null;
let settings = null;
let maxH = 420;
let lastHoverSent = 0;
let cloudState = { state: 'off', msg: '' };
let currentTab = 'todo';

boot();

async function boot() {
  const data = await rpc.init();
  if (!data) return;
  note = data.note;
  settings = data.settings;
  cloudState = data.cloud || cloudState;
  maxH = data.maxHeight || 420;
  document.body.classList.toggle('hidden', !!data.hidden);

  rpc.onNote((d) => {
    note = d.note;
    settings = d.settings;
    cloudState = d.cloud || cloudState;
    document.body.classList.toggle('hidden', !!d.hidden);
    render();
  });
  rpc.onRename(() => startTitleEdit());
  rpc.askInterval((cur) => {
    const r = window.prompt('提醒间隔（分钟，1–240）：', String(cur));
    if (r === null) return; // 用户取消
    const m = parseInt(r, 10);
    if (!isNaN(m)) rpc.setInterval(m);
  });

  bind();
  setupTabs();
  setupNewTodo();
  render();
  setupCloudLogin(data);
}

/* ------------------------------------------------------------------ *
 * 云端多账号登录覆盖层
 * ------------------------------------------------------------------ */
function setupCloudLogin(initial) {
  const overlay = $('#loginOverlay');
  const emailEl = $('#loginEmail');
  const passEl = $('#loginPass');
  const errEl = $('#loginErr');
  if (!overlay) return;

  let pendingTimer = null;
  const showNow = () => {
    clearTimeout(pendingTimer);
    overlay.hidden = false;
    // 登录框显示期间禁止便签自动收起：否则点了别的窗口再回来只剩一条把手，
    // 覆盖层被裁掉，看起来就是「点不到邮箱框、没法输入」。
    try { rpc.editing(true); } catch {}
    try { rpc.loginShown(true); } catch {}
    setTimeout(() => emailEl.focus(), 60);
  };
  // delay 用于首次启动：给「持久化会话自动登录」留一点时间，避免登录框闪一下
  const show = (delay) => {
    clearTimeout(pendingTimer);
    if (delay) pendingTimer = setTimeout(showNow, delay);
    else showNow();
  };
  const hide = () => {
    clearTimeout(pendingTimer);
    overlay.hidden = true;
    errEl.textContent = '';
    try { rpc.editing(false); } catch {}
    try { rpc.loginShown(false); reportHeight(); } catch {}
  };
  // 点覆盖层空白处把焦点还给邮箱框，避免失焦后无处可点
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) { e.preventDefault(); emailEl.focus(); }
  });

  // 登录框文案按场景切换：首次引导 / 普通登录 / 切换账号
  const setLoginCopy = (first, mode, email) => {
    if (mode === 'switch') {
      $('#loginTitle').textContent = '切换账号';
      $('#loginSub').textContent = email
        ? `当前账号：${email}；登录新账号后会切换到那份清单`
        : '输入新账号登录，清单会切换到该账号';
    } else {
      $('#loginTitle').textContent = first ? '欢迎使用便签 · 注册或登录' : '便签 · 云端账号';
      $('#loginSub').textContent = first
        ? '用自己的账号登录，桌面 / 网页 / 手环同步；各账号数据相互独立、互不干扰'
        : '登录后多设备同步；每个账号数据相互独立、互不干扰';
    }
  };

  const doAuth = async (mode) => {
    const email = emailEl.value.trim();
    const password = passEl.value;
    errEl.textContent = '';
    if (!email || !password) { errEl.textContent = '请输入邮箱和密码'; return; }
    const btn = mode === 'signup' ? $('#btnSignup') : $('#btnLogin');
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = (mode === 'signup' ? '注册中…' : '登录中…');
    try {
      if (mode === 'signup') await rpc.cloudSignup(email, password);
      else await rpc.cloudLogin(email, password);
      setLoginCopy(false);
      hide();
    } catch (e) {
      let msg = (e && e.message) || '操作失败，请重试';
      if (msg === 'REGISTER_NEEDS_CONFIRM') msg = '注册成功，请先到邮箱点击验证链接，再回来登录';
      else if (/invalid login|invalid/i.test(msg)) msg = '邮箱或密码不正确';
      else if (/already registered|already exists/i.test(msg)) msg = '该邮箱已注册，请直接登录';
      else if (/confirm/i.test(msg)) msg = '账号尚未验证，请先到邮箱验证再登录';
      errEl.textContent = msg;
    } finally {
      btn.disabled = false; btn.textContent = label;
    }
  };

  $('#btnLogin').addEventListener('click', () => doAuth('login'));
  $('#btnSignup').addEventListener('click', () => doAuth('signup'));
  passEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') doAuth('login'); });
  emailEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') passEl.focus(); });

  // 「暂不登录」：记住选择，之后不再自动弹；设置页里可随时登录/切换账号
  $('#btnSkip').addEventListener('click', async () => {
    try { await rpc.settingsSet('skipLogin', true); } catch {}
    hide();
  });

  // 主进程推送的登录状态变化（退出登录 / 设置页点「登录」/ 自动登录成功）
  rpc.onCloudEvent((d) => {
    if (d.type === 'needLogin') {
      setLoginCopy(false, d.mode, d.email);
      // 切换账号时清空输入，避免沿用上一个账号的邮箱/密码
      if (d.mode === 'switch') { emailEl.value = ''; passEl.value = ''; errEl.textContent = ''; }
      show(0);
    } else if (d.type === 'loggedIn') hide();
  });

  // 首次打开（或退出登录后、且没选过「仅本地」）弹出注册/登录引导。
  // needLogin 由 sticky:init 直接返回，不依赖事件时序，避免广播早于监听器注册而丢失。
  setLoginCopy(!!(initial && initial.firstRun));
  if (initial && initial.needLogin) show(1200);
  else hide();
}

/* ------------------------------------------------------------------ *
 * 渲染
 * ------------------------------------------------------------------ */
function render() {
  document.body.dataset.theme = note.theme;
  document.body.dataset.dock = note.dock || 'none';
  document.body.classList.toggle('collapsed', !!note.collapsed);
  document.body.classList.toggle('empty-state', note.items.length === 0);
  document.body.classList.toggle('no-glass', !(settings && settings.glass));

  $('#title').textContent = currentTab === 'note' ? '便签' : (note.title || '待办清单');

  const total = note.items.length;
  const done = note.items.filter((i) => i.done).length;
  // 空清单也显示明确的 0/0，不用短横线
  $('#count').textContent = `${done}/${total}`;
  $('#bar').style.width = total > 0 ? Math.round((done / total) * 100) + '%' : '0%';

  const cEl = $('#cloud');
  if (cEl) {
    cEl.className = 'cloud c-' + (cloudState.state || 'off');
    cEl.title = '云同步：' + (cloudState.msg || cloudState.state || '关闭');
    cEl.textContent = (cloudState.state === 'connected') ? '☁' : (cloudState.state === 'error' ? '☁̶' : '☁');
  }

  $('#list').style.maxHeight = maxH + 'px';
  renderList();
  refreshMemos();   // 主进程推来的便签变更（云端/其它端）同步到便签视图
  requestAnimationFrame(reportHeight);
}

function niceDue(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (m) return (+m[2]) + '.' + (+m[3]);
  return s || '';
}

function renderList() {
  let seq = 0; // 仅给"未完成"的事项顺序编号
  $('#list').innerHTML = note.items
    .map(
      (it) => {
        const num = it.done ? '' : (++seq);
        const p = typeof it.priority === 'number' ? it.priority : 0;
        const name = it.title || it.text || '';
        let sub;
        if (it.done) sub = '已完成';
        else {
          const parts = [];
          if (it.due) parts.push(niceDue(it.due));
          parts.push((['低', '中', '高'][p] || '低') + '优先级');
          sub = parts.join(' · ');
        }
        // 注意：.text 内不能留换行/缩进，否则 white-space 会把空白渲染成空行撑高卡片
        return `<div class="item p${p} ${it.done ? 'done' : ''}" data-id="${it.id}">`
          + `<span class="stripe"></span><span class="num">${num}</span>`
          + `<button class="chk" data-act="toggle" title="标记完成 / 取消完成">`
          + `<svg viewBox="0 0 20 20"><circle class="ring" cx="10" cy="10" r="8.2"></circle>`
          + `<path class="tick" d="M5.8 10.3 L8.7 13.1 L14.2 7.2"></path></svg></button>`
          + `<div class="text" data-act="text"><div class="name">${escapeHtml(name)}</div>`
          + `<div class="sub">${escapeHtml(sub)}</div></div>`
          + `<button class="del" data-act="del" title="删除">✕</button></div>`;
      }
    )
    .join('');
}

function reportHeight() {
  const h = Math.ceil($('.card').getBoundingClientRect().height);
  if (h > 0) rpc.resize(h);
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );

/* ------------------------------------------------------------------ *
 * 交互
 * ------------------------------------------------------------------ */
function bind() {
  const list = $('#list');

  list.addEventListener('click', (e) => {
    const item = e.target.closest('.item');
    if (!item) return;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'toggle') rpc.toggle(item.dataset.id);
    else if (act === 'del') rpc.remove(item.dataset.id);
  });

  list.addEventListener('dblclick', (e) => {
    const text = e.target.closest('.text');
    if (!text) return;
    startItemEdit(text.closest('.item').dataset.id, text);
  });

  const add = $('#add');
  add.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const v = add.value.trim();
      if (v) { rpc.add(v); add.value = ''; }
    } else if (e.key === 'Escape') {
      add.blur();
    }
  });
  add.addEventListener('focus', () => rpc.editing(true));
  add.addEventListener('blur', () => rpc.editing(false));

  $('#title').addEventListener('dblclick', startTitleEdit);
  $('#btnMenu').addEventListener('click', () => rpc.showMenu());
  $('#btnSettings').addEventListener('click', () => rpc.settingsOpen());

  document.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input')) return; // 输入框保留系统右键菜单
    e.preventDefault();
    rpc.showMenu();
  });

  // 指针在便签上移动时通知主进程，实现"滑到边缘就出来"
  document.addEventListener('pointermove', () => {
    const now = Date.now();
    if (now - lastHoverSent > 150) { lastHoverSent = now; rpc.hover(true); }
  });
  document.addEventListener('pointerleave', () => rpc.hover(false));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.activeElement?.classList.contains('edit')) {
      document.activeElement.blur();
    }
  });
}

/* ------------------------------------------------------------------ *
 * 标题栏切换：清单 / 便签（便签为多条笔记，三端云同步，不参与提醒）
 * ------------------------------------------------------------------ */
let currentMemoId = null;
let memoSaveTimer = null;

function memoList() { return Array.isArray(note.memos) ? note.memos : []; }

function refreshMemos() {
  const pick = $('#memoPick'); if (!pick) return;
  // 正在输入时不重建，避免云端推送把没保存的内容冲掉
  const act = document.activeElement;
  if (act === $('#noteText') || act === $('#memoTitle')) return;
  const list = memoList();
  pick.innerHTML = '';
  if (!list.length) {
    const o = document.createElement('option'); o.value = ''; o.textContent = '（暂无便签）';
    pick.appendChild(o);
  } else {
    list.forEach((m) => {
      const o = document.createElement('option');
      o.value = m.id; o.textContent = m.title || '无标题';
      pick.appendChild(o);
    });
  }
  if (!list.some((m) => m.id === currentMemoId)) currentMemoId = list.length ? list[0].id : null;
  pick.value = currentMemoId || '';
  const cur = list.find((m) => m.id === currentMemoId);
  const ti = $('#memoTitle'), ta = $('#noteText');
  if (ti) ti.value = cur ? (cur.title || '') : '';
  if (ta) ta.value = cur ? (cur.content || '') : '';
}

function saveMemoNow() {
  const id = currentMemoId; if (!id) return;
  if (memoSaveTimer) { clearTimeout(memoSaveTimer); memoSaveTimer = null; }
  const list = memoList();
  const i = list.findIndex((m) => m.id === id);
  const row = {
    id: id,
    title: ($('#memoTitle')?.value || '').trim() || '无标题',
    content: $('#noteText')?.value || '',
    position: i >= 0 ? i : list.length
  };
  if (i >= 0) list[i] = row; else list.push(row);
  note.memos = list;
  try { rpc.memosSave(row); } catch (e) {}
  const opt = $('#memoPick')?.querySelector('option[value="' + id + '"]');
  if (opt) opt.textContent = row.title;
}

function setupTabs() {
  const bodyEl = document.querySelector('.body');
  const notePane = $('#notePane');
  const apply = (t) => {
    currentTab = t;
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    if (bodyEl) bodyEl.style.display = t === 'todo' ? '' : 'none';
    if (notePane) notePane.hidden = t !== 'note';
    const titleEl = $('#title');
    if (titleEl && !titleEl.querySelector('input')) {
      titleEl.textContent = t === 'note' ? '便签' : (note.title || '待办清单');
    }
    if (t === 'note') refreshMemos();
    requestAnimationFrame(reportHeight);
  };
  document.querySelectorAll('.tab').forEach((b) => {
    const go = () => apply(b.dataset.tab);
    b.addEventListener('click', go);
    b.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
  });

  const ti = $('#memoTitle'), ta = $('#noteText'), pick = $('#memoPick');
  const queueSave = () => {
    if (memoSaveTimer) clearTimeout(memoSaveTimer);
    memoSaveTimer = setTimeout(saveMemoNow, 500);
  };
  [ti, ta].forEach((el) => {
    if (!el) return;
    el.addEventListener('input', queueSave);
    el.addEventListener('focus', () => { try { rpc.editing(true); } catch (e) {} });
    el.addEventListener('blur', () => { try { rpc.editing(false); } catch (e) {} });
  });
  if (pick) pick.addEventListener('change', () => {
    saveMemoNow();
    currentMemoId = pick.value || null;
    const cur = memoList().find((m) => m.id === currentMemoId);
    if (ti) ti.value = cur ? (cur.title || '') : '';
    if (ta) ta.value = cur ? (cur.content || '') : '';
  });
  const nb = $('#memoNew');
  if (nb) nb.onclick = () => {
    saveMemoNow();
    const id = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : ('m-' + Date.now());
    const row = { id: id, title: '无标题', content: '', position: memoList().length };
    note.memos = memoList().concat([row]);
    currentMemoId = id;
    try { rpc.memosSave(row); } catch (e) {}
    refreshMemos();
    if (ti) { ti.value = '无标题'; ti.focus(); ti.select(); }
  };
  const db = $('#memoDel');
  if (db) db.onclick = () => {
    if (!currentMemoId) return;
    if (!window.confirm('删除这条便签？三端会同步删除。')) return;
    const id = currentMemoId;
    note.memos = memoList().filter((m) => m.id !== id);
    currentMemoId = null;
    try { rpc.memosDelete(id); } catch (e) {}
    refreshMemos();
  };
  apply('todo');
}

/* ------------------------------------------------------------------ *
 * 新建待办弹窗：名称 / 优先级 / 截止日期
 * ------------------------------------------------------------------ */
let ntPrio = 0;
let ntDue = 0;

function dueFromIdx(i) {
  if (!i) return '';
  const d = new Date();
  if (i === 2) d.setDate(d.getDate() + 1);
  else if (i === 3) d.setDate(d.getDate() + 3);
  else if (i === 4) d.setDate(d.getDate() + 7);
  const p = (n) => (n < 10 ? '0' + n : '' + n);
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function setupNewTodo() {
  const view = $('#newTodoView');
  const nameEl = $('#ntName');
  if (!view || !nameEl) return;

  const syncBtns = () => {
    document.querySelectorAll('#ntPrio button').forEach((b) => {
      b.classList.toggle('on', Number(b.dataset.p) === ntPrio);
    });
    document.querySelectorAll('#ntDue button').forEach((b) => {
      b.classList.toggle('on', Number(b.dataset.d) === ntDue);
    });
  };
  const close = () => {
    view.hidden = true;
    document.body.classList.remove('modal-open');
    nameEl.value = '';
    ntPrio = 0; ntDue = 0;
    syncBtns();
    try { rpc.editing(false); } catch (e) {}
    requestAnimationFrame(reportHeight);
  };
  const open = () => {
    view.hidden = false;
    document.body.classList.add('modal-open');
    ntPrio = 0; ntDue = 0;
    syncBtns();
    try { rpc.editing(true); } catch (e) {}
    requestAnimationFrame(reportHeight);
    setTimeout(() => nameEl.focus(), 40);
  };
  const save = () => {
    const v = nameEl.value.trim();
    if (!v) { nameEl.focus(); return; }
    rpc.add(v, { title: v, priority: ntPrio, due: dueFromIdx(ntDue) });
    close();
  };

  const trigger = $('#addDetailBtn');
  if (trigger) trigger.addEventListener('click', open);
  $('#ntCancel').addEventListener('click', close);
  $('#ntSave').addEventListener('click', save);
  view.addEventListener('mousedown', (e) => { if (e.target === view) close(); });

  document.querySelectorAll('#ntPrio button').forEach((b) => {
    b.addEventListener('click', () => { ntPrio = Number(b.dataset.p); syncBtns(); });
  });
  document.querySelectorAll('#ntDue button').forEach((b) => {
    b.addEventListener('click', () => { ntDue = Number(b.dataset.d); syncBtns(); });
  });
  nameEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); save(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !view.hidden) close();
  });
}

/* 行内编辑：事项文字 */
function startItemEdit(id, textEl) {
  if (textEl.querySelector('input')) return;
  const _old = note.items.find((i) => i.id === id);
  const old = (_old && (_old.title || _old.text)) || '';
  textEl.innerHTML = '';
  const inp = document.createElement('input');
  inp.className = 'edit';
  inp.value = old;
  textEl.appendChild(inp);
  inp.focus();
  inp.select();
  rpc.editing(true);

  let closed = false;
  const finish = (commit) => {
    if (closed) return;
    closed = true;
    rpc.editing(false);
    const v = inp.value.trim();
    if (!commit) return render();
    if (!v) rpc.remove(id);
    else if (v !== old) rpc.edit(id, v);
    else render();
  };
  inp.addEventListener('blur', () => finish(true));
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); closed = true; rpc.editing(false); render(); }
  });
}

/* 行内编辑：便签标题 */
function startTitleEdit() {
  const el = $('#title');
  if (el.querySelector('input')) return;
  const old = note.title;
  el.innerHTML = '';
  const inp = document.createElement('input');
  inp.className = 'edit';
  inp.value = old;
  inp.style.maxWidth = '148px';
  el.appendChild(inp);
  inp.focus();
  inp.select();
  rpc.editing(true);

  let closed = false;
  const finish = (commit) => {
    if (closed) return;
    closed = true;
    rpc.editing(false);
    const v = inp.value.trim();
    if (commit && v && v !== old) rpc.setTitle(v);
    else render();
  };
  inp.addEventListener('blur', () => finish(true));
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); closed = true; rpc.editing(false); render(); }
  });
}
