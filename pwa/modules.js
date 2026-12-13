/* 便签 · 扩展模块：视图切换 / 番茄钟 / 日历 / 便签
 * 番茄钟/日历为本地数据；便签走 Supabase notes 表三端云同步。
 */
(function () {
  const $ = (s) => document.querySelector(s);
  const pad = (n) => (n < 10 ? '0' + n : '' + n);
  function dateKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  let currentView = 'todo';
  // todo = 待办清单（主界面）；note = 便签（独立笔记模块，保留原名）
  const VIEW_TITLE = { todo: '待办清单', pomo: '番茄钟', cal: '日历', note: '便签' };
  const PANES = { todo: '#groupPane', pomo: '#pomoPane', cal: '#calPane', note: '#notePane' };

  function setView(v) {
    currentView = v;
    document.querySelectorAll('.rail-item[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    ['todo', 'pomo', 'cal', 'note'].forEach((k) => {
      const el = $('#view' + k.charAt(0).toUpperCase() + k.slice(1));
      if (el) el.classList.toggle('hidden', k !== v);
    });
    const title = $('#appTitle');
    if (title) title.textContent = VIEW_TITLE[v] || '待办清单';
    Object.keys(PANES).forEach((k) => {
      const p = $(PANES[k]);
      if (p) p.classList.toggle('hidden', k !== v);
    });
    if (v === 'cal') renderCalendar();
    if (v === 'note') { renderNotes(); pullNotes(); }
    if (v === 'pomo') { pomoRender(); updatePomoStats(); }
  }

  /* ---------------- 番茄钟 ---------------- */
  const POMO_KEY = 'bianqian_pomo_v1';
  const POMO_MODE_KEY = 'bianqian_pomo_mode_v1';
  let pomoMode = 25;          // 当前时长（分钟），自定义可改
  let pomoKind = 'focus';     // focus=专注（计入统计）/ break=休息
  let pomoLeft = 25 * 60;
  let pomoTimer = null;
  let pomoRunning = false;
  let pomoFullOpen = false;
  let pomoStartedAt = 0;      // 本次专注开始的时间戳（毫秒）
  let pomoAccumSec = 0;       // 本次暂停前已累计的专注秒数
  let pomoLastMin = 0;        // 最近一次结算出的分钟，用于界面提示

  function fmtMMSS(s) { return pad(Math.floor(s / 60)) + ':' + pad(s % 60); }
  // —— 云同步 ——
  function pomoState() {
    const s = pomoStat();
    return {
      min: pomoMode, kind: pomoKind, left_sec: pomoLeft,
      running: pomoRunning, started_at: pomoRunning ? pomoStartedAt : null,
      day: s.day, today_min: s.today, history_min: s.history, last_min: pomoLastMin
    };
  }
  function cloudPush() { try { if (window.PomoSync) PomoSync.push(pomoState()); } catch (e) {} }
  function applyRemoteState(r) {
    if (!r) return;
    pomoMode = numSafe(r.min, 25);
    pomoKind = (r.kind === 'break') ? 'break' : 'focus';
    pomoLeft = numSafe(r.left_sec, pomoMode * 60);
    pomoLastMin = numSafe(r.last_min, 0);
    // 统计写回本地
    try {
      localStorage.setItem(POMO_KEY, JSON.stringify({ day: r.day || '', today: numSafe(r.today_min, 0), history: numSafe(r.history_min, 0) }));
    } catch (e) {}
    // 计时状态：远端在运行则按 started_at 重新算剩余秒，本机对齐
    if (r.running && r.started_at) {
      const elapsed = Math.max(0, Math.round((Date.now() - Number(r.started_at)) / 1000));
      pomoLeft = Math.max(0, numSafe(r.left_sec, pomoMode * 60) - elapsed);
      if (pomoTimer) clearInterval(pomoTimer);
      pomoRunning = true;
      pomoStartedAt = Number(r.started_at);
      pomoTimer = setInterval(pomoTick, 1000);
    } else {
      if (pomoTimer) { clearInterval(pomoTimer); pomoTimer = null; }
      pomoRunning = false;
      pomoStartedAt = 0;
    }
    const ci = $('#pomoCustomMin'); if (ci) ci.value = pomoMode;
    savePomoMode();
    pomoRender(); updatePomoStats(); showLastFocus();
  }
  function numSafe(v, d) { const n = parseInt(v, 10); return isNaN(n) ? d : n; }
  function pomoStat() {
    try {
      const j = JSON.parse(localStorage.getItem(POMO_KEY) || '{}');
      return { day: j.day || '', today: j.today || 0, history: j.history || 0 };
    } catch (e) { return { day: '', today: 0, history: 0 }; }
  }
  function savePomoMode() {
    try { localStorage.setItem(POMO_MODE_KEY, JSON.stringify({ min: pomoMode, kind: pomoKind })); } catch (e) {}
  }
  function loadPomoMode() {
    try {
      const j = JSON.parse(localStorage.getItem(POMO_MODE_KEY) || '{}');
      const m = parseInt(j.min, 10);
      if (m >= 1 && m <= 180) pomoMode = m;
      if (j.kind === 'break' || j.kind === 'focus') pomoKind = j.kind;
    } catch (e) {}
    pomoLeft = pomoMode * 60;
  }
  function pomoLabelText() {
    return (pomoKind === 'break' ? '休息 ' : '专注 ') + pomoMode + ' 分钟';
  }
  function pomoRender() {
    const timeText = fmtMMSS(pomoLeft);
    const labelText = pomoLabelText();
    ['#pomoTime', '#pomoFullTime'].forEach((sel) => { const t = $(sel); if (t) t.textContent = timeText; });
    ['#pomoLabel', '#pomoFullLabel'].forEach((sel) => { const l = $(sel); if (l) l.textContent = labelText; });
    const total = pomoMode * 60;
    const passed = total ? (total - pomoLeft) / total : 0;
    const deg = Math.round(passed * 360);
    const grad = 'conic-gradient(var(--accent) ' + deg + 'deg, var(--sep) ' + deg + 'deg)';
    ['#pomoRing', '#pomoFullRing'].forEach((sel) => { const r = $(sel); if (r) r.style.background = grad; });
    const btnText = pomoRunning ? '暂停' : '开始';
    ['#pomoStart', '#pomoFullStart'].forEach((sel) => { const b = $(sel); if (b) b.textContent = btnText; });
  }
  function addFocus(min) {
    if (!min || min <= 0) return;
    const s = pomoStat(); const tk = dateKey(new Date());
    if (s.day !== tk) { s.day = tk; s.today = 0; }
    s.today += min; s.history += min;
    try { localStorage.setItem(POMO_KEY, JSON.stringify(s)); } catch (e) {}
    updatePomoStats();
  }
  // 结算本次专注：暂停 / 重置 / 倒计时归零都会调用，按实际经过的时间算分钟
  function settleFocus() {
    if (pomoKind !== 'focus') { pomoStartedAt = 0; pomoAccumSec = 0; return; }
    let sec = pomoAccumSec;
    if (pomoStartedAt) sec += Math.max(0, Math.round((Date.now() - pomoStartedAt) / 1000));
    pomoStartedAt = 0;
    pomoAccumSec = 0;
    if (sec < 1) return;
    const min = Math.max(1, Math.round(sec / 60));
    pomoLastMin = min;
    addFocus(min);
    showLastFocus();
    cloudPush();
  }
  function showLastFocus() {
    const txt = pomoLastMin > 0 ? '上次专注 ' + pomoLastMin + ' 分钟' : '';
    ['#pomoLast', '#pomoFullLast'].forEach((sel) => { const el = $(sel); if (el) el.textContent = txt; });
  }
  function updatePomoStats() {
    const s = pomoStat(); const tk = dateKey(new Date());
    const today = s.day === tk ? s.today : 0;
    const a = $('#pomoToday'), b = $('#pomoHist');
    if (a) a.textContent = today + ' min';
    if (b) b.textContent = s.history + ' min';
  }
  let pomoTickPush = 0;
  function pomoTick() {
    if (pomoLeft > 0) { pomoLeft--; pomoRender(); }
    if (pomoRunning && pomoLeft % 5 === 0) cloudPush(); // 每 5 秒同步剩余时间
    if (pomoLeft <= 0) {
      // 归零：先按实际时间结算，再重置表盘
      settleFocus();
      pomoRunning = false;
      if (pomoTimer) { clearInterval(pomoTimer); pomoTimer = null; }
      pomoLeft = pomoMode * 60;
      pomoRender();
    }
  }
  function startPomo() {
    if (pomoRunning) return;
    pomoRunning = true;
    pomoStartedAt = Date.now();
    if (pomoTimer) clearInterval(pomoTimer);
    pomoTimer = setInterval(pomoTick, 1000);
    pomoRender();
    cloudPush();
  }
  function stopPomo() {
    if (pomoRunning) settleFocus();
    pomoRunning = false;
    if (pomoTimer) { clearInterval(pomoTimer); pomoTimer = null; }
    pomoRender();
    cloudPush();
  }
  function resetPomo() {
    if (pomoRunning) settleFocus();
    else { pomoStartedAt = 0; pomoAccumSec = 0; }
    pomoRunning = false;
    if (pomoTimer) { clearInterval(pomoTimer); pomoTimer = null; }
    pomoLeft = pomoMode * 60;
    pomoRender();
    cloudPush();
  }
  function setPomoMode(min, kind, activeBtn) {
    if (pomoRunning) settleFocus();
    pomoRunning = false;
    if (pomoTimer) { clearInterval(pomoTimer); pomoTimer = null; }
    pomoMode = min;
    pomoKind = kind;
    document.querySelectorAll('[data-pomo]').forEach((x) => x.classList.toggle('on', x === activeBtn));
    savePomoMode();
    pomoLeft = pomoMode * 60;
    pomoRender();
    cloudPush();
  }

  // 加载上次的时长设定
  loadPomoMode();
  const customInput = $('#pomoCustomMin');
  if (customInput) customInput.value = pomoMode;

  ['#pomoStart', '#pomoFullStart'].forEach((sel) => {
    const b = $(sel);
    if (b) b.onclick = () => { if (pomoRunning) stopPomo(); else startPomo(); };
  });
  ['#pomoReset', '#pomoFullReset'].forEach((sel) => { const b = $(sel); if (b) b.onclick = resetPomo; });

  document.querySelectorAll('[data-pomo]').forEach((b) => {
    b.onclick = () => {
      const min = parseInt(b.dataset.pomo, 10) || 25;
      const kind = min <= 5 ? 'break' : 'focus';
      setPomoMode(min, kind, b);
      if (customInput) customInput.value = min;
    };
  });

  // 自定义时长应用
  const customApply = $('#pomoCustomApply');
  function applyCustom() {
    let min = parseInt(customInput && customInput.value, 10);
    if (!min || min < 1) min = 1;
    if (min > 180) min = 180;
    if (customInput) customInput.value = min;
    setPomoMode(min, 'focus', null);
  }
  if (customApply) customApply.onclick = applyCustom;
  if (customInput) customInput.onkeydown = (e) => { if (e.key === 'Enter') applyCustom(); };

  // 全屏专注
  function openFull() {
    pomoFullOpen = true;
    const v = $('#pomoFullView');
    if (v) v.classList.remove('hidden');
    pomoRender();
    const v2 = $('#pomoFullView');
    if (v2 && v2.requestFullscreen && !document.fullscreenElement) {
      try { v2.requestFullscreen().catch(() => {}); } catch (e) {}
    }
  }
  function closeFull() {
    pomoFullOpen = false;
    const v = $('#pomoFullView');
    if (v) v.classList.add('hidden');
    if (document.fullscreenElement) { try { document.exitFullscreen().catch(() => {}); } catch (e) {} }
    pomoRender();
  }
  const fullBtn = $('#pomoFull');
  if (fullBtn) fullBtn.onclick = openFull;
  const fullExit = $('#pomoFullExit');
  if (fullExit) fullExit.onclick = closeFull;
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pomoFullOpen) closeFull();
  });
  document.addEventListener('fullscreenchange', () => {
    // 用户按浏览器自带 Esc 退出全屏时，同步收起覆盖层
    if (!document.fullscreenElement && pomoFullOpen) closeFull();
  });

  /* ---------------- 日历 ---------------- */
  const CAL_KEY = 'bianqian_events_v1';
  let calCursor = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  let calSelected = new Date();

  function loadEvents() {
    try { return JSON.parse(localStorage.getItem(CAL_KEY) || '[]') || []; } catch (e) { return []; }
  }
  function saveEvents(a) { try { localStorage.setItem(CAL_KEY, JSON.stringify(a)); } catch (e) {} }

  function renderCalendar() {
    const y = calCursor.getFullYear(), m = calCursor.getMonth();
    const title = $('#calTitle'); if (title) title.textContent = y + ' 年 ' + (m + 1) + ' 月';
    const grid = $('#calGrid'); if (!grid) return;
    grid.innerHTML = '';
    const lead = (new Date(y, m, 1).getDay() + 6) % 7;
    const days = new Date(y, m + 1, 0).getDate();
    const evs = loadEvents();
    const todayK = dateKey(new Date());
    const selK = dateKey(calSelected);
    for (let i = 0; i < lead; i++) {
      const c = document.createElement('div'); c.className = 'cal-cell blank'; grid.appendChild(c);
    }
    for (let d = 1; d <= days; d++) {
      const dt = new Date(y, m, d), k = dateKey(dt);
      const c = document.createElement('div');
      c.className = 'cal-cell' + (k === selK ? ' on' : '') + (k === todayK ? ' today' : '');
      c.textContent = String(d);
      if (evs.some((e) => e.date === k)) {
        const dot = document.createElement('span'); dot.className = 'dot'; c.appendChild(dot);
      }
      c.onclick = () => { calSelected = dt; renderCalendar(); };
      grid.appendChild(c);
    }
    const dayTitle = $('#calDayTitle');
    if (dayTitle) {
      dayTitle.textContent = (calSelected.getMonth() + 1) + ' 月 ' + calSelected.getDate() + ' 日 · ' +
        ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][calSelected.getDay()];
    }
    renderCalList(evs);
    const set = (id, v) => { const el = $(id); if (el) el.textContent = String(v); };
    set('#calgToday', evs.filter((e) => e.date === todayK).length);
    set('#calgUp', evs.filter((e) => e.date >= todayK).length);
    set('#calgAll', evs.length);
  }
  function renderCalList(evs) {
    const box = $('#calList'); if (!box) return;
    const k = dateKey(calSelected);
    const list = (evs || loadEvents()).filter((e) => e.date === k);
    box.innerHTML = '';
    if (!list.length) {
      const e = document.createElement('div'); e.className = 'cal-empty'; e.textContent = '当天没有事件';
      box.appendChild(e); return;
    }
    list.forEach((ev) => {
      const row = document.createElement('div'); row.className = 'cal-item';
      const t = document.createElement('span'); t.textContent = ev.title;
      const del = document.createElement('button'); del.textContent = '×';
      del.onclick = () => { saveEvents(loadEvents().filter((x) => x.id !== ev.id)); renderCalendar(); };
      row.append(t, del); box.appendChild(row);
    });
  }
  function calAdd() {
    const inp = $('#calInput'); if (!inp) return;
    const v = inp.value.trim(); if (!v) return;
    const arr = loadEvents();
    arr.push({ id: 'e' + Date.now().toString(36) + Math.random().toString(16).slice(2, 6), date: dateKey(calSelected), title: v });
    saveEvents(arr); inp.value = ''; renderCalendar();
  }

  const calPrev = $('#calPrev'), calNext = $('#calNext'), calTodayBtn = $('#calToday'), calAddBtn = $('#calAdd');
  if (calPrev) calPrev.onclick = () => { calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() - 1, 1); renderCalendar(); };
  if (calNext) calNext.onclick = () => { calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() + 1, 1); renderCalendar(); };
  if (calTodayBtn) calTodayBtn.onclick = () => { const n = new Date(); calCursor = new Date(n.getFullYear(), n.getMonth(), 1); calSelected = n; renderCalendar(); };
  if (calAddBtn) calAddBtn.onclick = calAdd;
  const calInput = $('#calInput');
  if (calInput) calInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') calAdd(); });
  document.querySelectorAll('[data-calg]').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('[data-calg]').forEach((x) => x.classList.toggle('on', x === b));
      const g = b.dataset.calg;
      if (g === 'today') { const n = new Date(); calCursor = new Date(n.getFullYear(), n.getMonth(), 1); calSelected = n; }
      else if (g === 'upcoming') {
        const evs = loadEvents().filter((e) => e.date >= dateKey(new Date())).sort((a, b2) => a.date < b2.date ? -1 : 1);
        if (evs.length) { const d = new Date(evs[0].date + 'T00:00:00'); if (!isNaN(d.getTime())) { calCursor = new Date(d.getFullYear(), d.getMonth(), 1); calSelected = d; } }
      }
      renderCalendar();
    };
  });

  /* ---------------- 便签（三端云同步） ---------------- */
  const NOTE_KEY = 'bianqian_notes_v1';
  let noteEditing = null;
  let notes = [];              // 内存数据：云端为准，本地兜底
  let notesBusy = false;

  function loadLocalNotes() {
    try { return JSON.parse(localStorage.getItem(NOTE_KEY) || '[]') || []; } catch (e) { return []; }
  }
  function saveLocalNotes(a) { try { localStorage.setItem(NOTE_KEY, JSON.stringify(a)); } catch (e) {} }
  function nc() { return window.__APP_CLIENT__ || null; }
  async function noteUid() {
    const c = nc(); if (!c) return null;
    try { const u = (await c.auth.getUser()).data.user; return u ? u.id : null; } catch (e) { return null; }
  }
  function newUuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0, v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  async function pullNotes() {
    // 正在编辑时不覆盖，避免把用户没保存的输入冲掉
    if (notesBusy || noteEditing) return false;
    const c = nc(); if (!c) return false;
    const uid = await noteUid(); if (!uid) return false;
    notesBusy = true;
    try {
      const { data, error } = await c.from('notes')
        .select('id,title,content,position,updated_at')
        .order('position', { ascending: true }).order('updated_at', { ascending: false });
      if (error) return false;
      notes = (data || []).map((r) => ({
        id: r.id, title: r.title || '', body: r.content || '',
        position: typeof r.position === 'number' ? r.position : 0,
        updatedAt: r.updated_at || ''
      }));
      saveLocalNotes(notes);
      renderNotes();
      return true;
    } catch (e) { return false; }
    finally { notesBusy = false; }
  }
  async function pushNote(n) {
    const c = nc(); if (!c) return;
    const uid = await noteUid(); if (!uid) return;
    try {
      await c.from('notes').upsert({
        id: n.id, user_id: uid, title: n.title || '', content: n.body || '',
        position: n.position || 0, device_source: 'pwa',
        updated_at: new Date().toISOString()
      });
    } catch (e) {}
  }
  async function deleteNoteCloud(id) {
    const c = nc(); if (!c) return;
    try { await c.from('notes').delete().eq('id', id); } catch (e) {}
  }
  function subscribeNotes() {
    const c = nc(); if (!c) return;
    try {
      c.channel('notes-sync').on('postgres_changes',
        { event: '*', schema: 'public', table: 'notes' },
        () => { pullNotes(); }).subscribe();
    } catch (e) {}
  }

  function buildNoteEditor(id) {
    const n = notes.find((x) => x.id === id) || { id: id, title: '', body: '', position: 0 };
    const wrap = document.createElement('div'); wrap.className = 'note-editor';
    const ti = document.createElement('input'); ti.value = n.title || ''; ti.placeholder = '标题';
    const ta = document.createElement('textarea'); ta.value = n.body || ''; ta.placeholder = '内容…';
    const row = document.createElement('div'); row.className = 'row';
    const save = document.createElement('button'); save.className = 'primary'; save.textContent = '保存';
    const del = document.createElement('button'); del.textContent = '删除';
    const close = document.createElement('button'); close.textContent = '关闭';
    save.onclick = () => {
      const obj = {
        id: id, title: ti.value.trim() || '无标题', body: ta.value,
        position: n.position || 0, updatedAt: new Date().toISOString()
      };
      const i = notes.findIndex((x) => x.id === id);
      if (i >= 0) notes[i] = obj; else notes.unshift(obj);
      saveLocalNotes(notes); pushNote(obj);
      noteEditing = null; renderNotes();
    };
    del.onclick = () => {
      if (!window.confirm('删除这条便签？')) return;
      notes = notes.filter((x) => x.id !== id);
      saveLocalNotes(notes); deleteNoteCloud(id);
      noteEditing = null; renderNotes();
    };
    close.onclick = () => { noteEditing = null; renderNotes(); };
    row.append(save, del, close);
    wrap.append(ti, ta, row);
    return wrap;
  }

  function renderNotes() {
    const list = notes;
    const box = $('#noteList'), side = $('#noteSideList');
    if (box) {
      box.innerHTML = '';
      if (noteEditing) box.appendChild(buildNoteEditor(noteEditing));
      if (!list.length && !noteEditing) {
        const e = document.createElement('div'); e.className = 'cal-empty'; e.textContent = '暂无便签，点「新建便签」';
        box.appendChild(e);
      }
      list.forEach((n) => {
        const card = document.createElement('div');
        card.className = 'note-card' + (noteEditing === n.id ? ' on' : '');
        const h = document.createElement('h4'); h.textContent = n.title || '无标题';
        const p = document.createElement('p'); p.textContent = (n.body || '').slice(0, 80);
        card.append(h, p);
        card.onclick = () => { noteEditing = n.id; renderNotes(); };
        box.appendChild(card);
      });
    }
    if (side) {
      side.innerHTML = '';
      if (!list.length) {
        const e = document.createElement('div'); e.className = 'cal-empty'; e.textContent = '暂无便签';
        side.appendChild(e);
      }
      list.forEach((n) => {
        const b = document.createElement('button');
        b.className = 'note-side-item' + (noteEditing === n.id ? ' on' : '');
        b.textContent = n.title || '无标题';
        b.onclick = () => { noteEditing = n.id; renderNotes(); };
        side.appendChild(b);
      });
    }
  }

  const noteNewBtn = $('#noteNew');
  if (noteNewBtn) noteNewBtn.onclick = () => {
    const id = newUuid();   // 云端 notes.id 是 uuid，不能用时间戳字符串
    const obj = { id: id, title: '无标题', body: '', position: notes.length, updatedAt: new Date().toISOString() };
    notes.unshift(obj);
    saveLocalNotes(notes); pushNote(obj);
    noteEditing = id; renderNotes();
  };

  // 初始：先用本地兜底渲染，再拉云端（登录态可能稍后才恢复，故定时重试）
  notes = loadLocalNotes();
  renderNotes();
  pullNotes();
  subscribeNotes();
  setInterval(() => { pullNotes(); }, 10000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pullNotes(); });

  /* ---------------- 导航绑定 + 初始化 ---------------- */
  document.querySelectorAll('.rail-item[data-view]').forEach((b) => {
    b.onclick = () => setView(b.dataset.view);
  });

  setView('todo');
  pomoRender();
  updatePomoStats();
  showLastFocus();

  // 番茄钟云同步：登录后自动接上（app.js 登录不刷新页面，故轮询等待登录态）
  let pomoSyncStarted = false;
  async function tryStartPomoSync() {
    if (pomoSyncStarted || !window.PomoSync) return;
    const on = await PomoSync.enabled();
    if (!on) return;
    pomoSyncStarted = true;
    const row = await PomoSync.start(applyRemoteState);
    if (row) applyRemoteState(row);
  }
  tryStartPomoSync();
  const pomoSyncWait = setInterval(() => {
    if (pomoSyncStarted) { clearInterval(pomoSyncWait); return; }
    tryStartPomoSync();
  }, 3000);

  // 切到后台 / 关闭页面时也结算，避免直接关网页丢掉本次专注
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && pomoRunning) {
      settleFocus();          // 结算已专注的部分
      pomoStartedAt = Date.now();  // 回来后从当前时刻继续计时
    }
  });
  window.addEventListener('pagehide', () => { if (pomoRunning) settleFocus(); });
})();
