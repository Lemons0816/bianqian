(function () {
  const { SUPABASE_URL, SUPABASE_ANON_KEY, DEFAULT_EMAIL, DEVICE_SOURCE } = window.APP_CONFIG;

  const client = supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true }
  });
  // 供 modules.js 的便签/日历模块复用同一个登录会话
  window.__APP_CLIENT__ = client;

  const $ = (s) => document.querySelector(s);
  const loginView = $('#login'), appView = $('#app');
  const emailEl = $('#email'), pwdEl = $('#password'), loginBtn = $('#loginBtn'), loginErr = $('#loginErr');
  const listEl = $('#list'), newTextEl = $('#newText'), addBtn = $('#addBtn');
  const statusEl = $('#status'), logoutBtn = $('#logoutBtn'), barEl = $('#bar');

  let items = [];
  let group = 'today';
  let uid = null;
  let channel = null;
  let pullTimer = null;
  let pollTimer = null;

  /* ---------------- 手环绑定（8 位短码） ---------------- */
  const bindView = $('#bindView'), bindCodeEl = $('#bindCode');
  const bindTimerEl = $('#bindTimer'), bindErrEl = $('#bindErr');
  const deviceView = $('#deviceView'), deviceListEl = $('#deviceList'), deviceErrEl = $('#deviceErr');
  const deviceFilterEl = $('#deviceFilter'), deviceUnbindAllEl = $('#deviceUnbindAll');
  const DEVICE_FILTERS = [
    { key: 'all', label: '全部' },
    { key: '手环', label: '手环' },
    { key: '网页端', label: '网页端' },
    { key: '桌面端', label: '桌面端' }
  ];
  let deviceFilter = 'all';
  let deviceRows = [];
  const bindDevicesBtn = $('#bindDevices');
  let bindTicker = null;
  let bindExpire = 0;

  function showBind(on) {
    bindView.classList.toggle('hidden', !on);
    if (on) { genBindCode(); refreshDeviceCount(); }
    else if (bindTicker) { clearInterval(bindTicker); bindTicker = null; }
  }

  async function genBindCode() {
    bindErrEl.textContent = '';
    bindCodeEl.textContent = '···· ····';
    try {
      const { data, error } = await client.rpc('create_bind_code');
      if (error) throw error;
      const c = String(data || '');
      bindCodeEl.textContent = c.slice(0, 4) + ' ' + c.slice(4);
      bindExpire = Date.now() + 5 * 60 * 1000;
      if (bindTicker) clearInterval(bindTicker);
      bindTicker = setInterval(() => {
        const left = Math.max(0, Math.floor((bindExpire - Date.now()) / 1000));
        bindTimerEl.textContent = left
          ? `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')} 内有效 · 绑定后自动跟随当前账号`
          : '已过期，请重新生成';
        if (!left) { clearInterval(bindTicker); bindTicker = null; }
      }, 1000);
    } catch (e) {
      bindErrEl.textContent = '生成失败：' + ((e && e.message) || e);
      bindCodeEl.textContent = '---- ----';
    }
  }

  /* ---------------- 已绑定设备管理 ---------------- */
  function deviceKind(d) {
    const t = d.token || '';
    if (t.indexOf('client-web-') === 0) return { type: '网页端', icon: '网' };
    if (t.indexOf('client-desktop-') === 0) return { type: '桌面端', icon: '桌' };
    return { type: '手环', icon: '环' };
  }
  // 网页端登录后把自己登记为一台设备（固定 token，重复登录不会新增记录）
  async function registerClientDevice() {
    if (!uid || !client) return;
    try {
      const token = 'client-web-' + String(uid).replace(/-/g, '').slice(0, 12);
      await client.from('devices').upsert(
        { user_id: uid, token: token, label: '网页端', revoked_at: null },
        { onConflict: 'token' }
      );
      refreshDeviceCount();
    } catch (e) { /* 登记失败不影响登录主流程 */ }
  }
  async function renameDevice(id, oldLabel) {
    const v = window.prompt('给这台设备起个名（可填手环蓝牙地址后 4 位，方便辨认）', oldLabel || '');
    if (v === null) return;
    const label = String(v).trim().slice(0, 24);
    if (!label) return;
    const { error } = await client.from('devices')
      .update({ label: label }).eq('id', id).eq('user_id', uid);
    if (error) { deviceErrEl.textContent = '重命名失败：' + (error.message || error); return; }
    await loadDevices();
  }

  function fmtTime(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  function fmtShortTime(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function deviceNote(d, k) {
    if (k.type !== '桌面端') return '';
    // token = client-desktop-<uid前12>-<主机名>，主机名不受重命名影响
    const m = /^client-desktop-[0-9a-z]{12}-(.+)$/i.exec(d.token || '');
    if (m && m[1]) return '电脑名称：' + m[1];
    // 兼容早期写法：label = 桌面端 · 主机名
    const label = d.label || '';
    const rest = label.replace(/^桌面端\s*·\s*/, '');
    if (rest && rest !== label) return '电脑名称：' + rest;
    return '';
  }
  function displayLabel(d, k) {
    const label = d.label || k.type;
    // 桌面端自动登记名含主机名，显示时收短；重命名的自定义名完整保留
    if ((d.token || '').indexOf('client-desktop-') === 0 && label.indexOf('桌面端 ·') === 0) {
      return '桌面端';
    }
    return label;
  }
  function shortId(id) {
    const s = (id || '').replace(/-/g, '');
    return s.slice(-4).toUpperCase();
  }
  async function refreshDeviceCount() {
    try {
      const { count } = await client
        .from('devices')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', uid)
        .is('revoked_at', null);
      const bc = $('#bindCount'); if (bc) bc.textContent = String(count || 0);
    } catch (e) { /* 不阻塞绑定流程 */ }
  }
  function openDeviceView() {
    deviceView.classList.remove('hidden');
    loadDevices();
  }
  function closeDeviceView() {
    deviceView.classList.add('hidden');
    deviceErrEl.textContent = '';
  }
  function countByType(key) {
    return key === 'all'
      ? deviceRows.length
      : deviceRows.filter((d) => deviceKind(d).type === key).length;
  }
  function renderDeviceFilter() {
    if (!deviceFilterEl) return;
    deviceFilterEl.innerHTML = '';
    DEVICE_FILTERS.forEach((f) => {
      const n = countByType(f.key);
      const b = document.createElement('button');
      b.className = 'device-chip' + (deviceFilter === f.key ? ' on' : '') + (n === 0 ? ' zero' : '');
      b.type = 'button';
      b.textContent = f.label + ' ' + n;
      b.onclick = () => { deviceFilter = f.key; renderDeviceFilter(); renderDeviceList(); };
      deviceFilterEl.appendChild(b);
    });
    if (deviceUnbindAllEl) {
      deviceUnbindAllEl.textContent = deviceFilter === 'all'
        ? '解绑全部设备'
        : '解绑全部' + deviceFilter;
    }
  }
  function renderDeviceList() {
    const list = deviceFilter === 'all'
      ? deviceRows
      : deviceRows.filter((d) => deviceKind(d).type === deviceFilter);
    deviceListEl.innerHTML = '';
    if (!list.length) {
      deviceListEl.innerHTML = '<div class="device-empty">'
        + (deviceRows.length ? '该类型暂无设备' : '还没有设备') + '</div>';
      return;
    }
    list.forEach((d) => {
      const k = deviceKind(d);
      const item = document.createElement('div');
      item.className = 'device-item';

      const icon = document.createElement('div');
      icon.className = 'device-icon';
      icon.textContent = k.icon;

      const info = document.createElement('div');
      info.className = 'device-info';
      const name = document.createElement('div');
      name.className = 'device-name';
      const fullLabel = d.label || k.type;
      name.textContent = displayLabel(d, k);
      name.title = fullLabel;
      const meta = document.createElement('div');
      meta.className = 'device-time';
      meta.textContent = 'ID #' + shortId(d.id) + ' · ' + fmtShortTime(d.created_at);
      meta.title = k.type + ' · ID #' + shortId(d.id) + ' · ' + fmtTime(d.created_at);
      info.append(name);
      const note = deviceNote(d, k);
      if (note) {
        const noteEl = document.createElement('div');
        noteEl.className = 'device-note';
        noteEl.textContent = note;
        noteEl.title = note;
        info.append(noteEl);
      }
      info.append(meta);

      const acts = document.createElement('div');
      acts.className = 'device-actions';
      const ren = document.createElement('button');
      ren.className = 'device-rename';
      ren.textContent = '重命名';
      ren.onclick = () => renameDevice(d.id, fullLabel);
      const btn = document.createElement('button');
      btn.className = 'device-unbind';
      btn.textContent = '解绑';
      btn.onclick = () => unbindOne(d.id);
      acts.append(ren, btn);

      item.append(icon, info, acts);
      deviceListEl.appendChild(item);
    });
  }
  async function loadDevices() {
    deviceErrEl.textContent = '';
    deviceListEl.innerHTML = '<div class="device-empty">加载中…</div>';
    const { data, error } = await client
      .from('devices')
      .select('id, label, token, created_at')
      .eq('user_id', uid)
      .is('revoked_at', null)
      .order('created_at', { ascending: false });
    if (error) {
      deviceListEl.innerHTML = '';
      deviceErrEl.textContent = '读取失败：' + (error.message || error);
      return;
    }
    deviceRows = data || [];
    const bc = $('#bindCount'); if (bc) bc.textContent = String(deviceRows.length);
    renderDeviceFilter();
    renderDeviceList();
  }
  async function unbindOne(id) {
    if (!window.confirm('解绑该设备？手环需要重新输入绑定码。')) return;
    const { error } = await client
      .from('devices')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', uid);
    if (error) { deviceErrEl.textContent = '解绑失败：' + (error.message || error); return; }
    deviceErrEl.textContent = '已解绑该设备 · 对应设备将在 15 秒内自动退出';
    await loadDevices();
  }
  async function unbindAllDevices() {
    const scope = deviceFilter === 'all' ? '全部设备' : ('全部' + deviceFilter);
    if (!window.confirm('解绑' + scope + '？所有手环需要重新输入绑定码。')) return;
    let error = null;
    if (deviceFilter === 'all') {
      const r = await client.rpc('revoke_devices');
      error = r.error;
    } else {
      const ids = deviceRows
        .filter((d) => deviceKind(d).type === deviceFilter)
        .map((d) => d.id);
      if (!ids.length) { deviceErrEl.textContent = '该类型暂无设备'; return; }
      const r = await client.from('devices')
        .update({ revoked_at: new Date().toISOString() })
        .in('id', ids).eq('user_id', uid);
      error = r.error;
    }
    deviceErrEl.textContent = error
      ? ('解绑失败：' + (error.message || error))
      : ('已解绑' + scope + ' · 各端将在 15 秒内自动退出');
    await loadDevices();
  }

  function show(view) {
    loginView.classList.toggle('hidden', view !== 'login');
    appView.classList.toggle('hidden', view !== 'app');
  }

  function niceDue(s) {
    if (!s) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m) return (+m[2]) + '.' + (+m[3]);
    return s;
  }
  function setStatus(s) { // on / off / err
    statusEl.className = 'status ' + s;
    statusEl.title = s === 'on' ? '已同步' : s === 'err' ? '同步异常' : '未连接';
  }

  // 从服务端拉全量，作为权威覆盖本地（幂等，天然防乒乓）。
  async function pull() {
    if (!uid) return;
    const { data, error } = await client
      .from('todos')
      .select('*')
      .eq('user_id', uid)
      .order('position', { ascending: true })
      .order('id', { ascending: true });
    if (error) { console.error(error); setStatus('err'); return; }
    items = (data || []).map((r) => ({
      id: r.id,
      text: r.text,
      title: r.title || r.text,
      priority: typeof r.priority === 'number' ? r.priority : 0,
      due: r.due_date || '',
      done: !!r.done,
      position: r.position,
      updatedAt: r.updated_at || ''
    }));
    render();
  }

  // Realtime 事件防抖后整表重拉，避免高频抖动。
  function schedulePull() { clearTimeout(pullTimer); pullTimer = setTimeout(pull, 400); }

  // 兜底轮询：即使 Supabase 没给 todos 表开启 Realtime（未加入 supabase_realtime
  // publication），网页端也能自动更新，不必再手动点刷新。页面隐藏时暂停省流量。
  function startPoll() {
    stopPoll();
    pollTimer = setInterval(() => {
      if (uid && document.visibilityState === 'visible') pull();
    }, 8000);
  }
  function stopPoll() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  const EMPTY_TEXT = {
    today: '今天还没有待办',
    week: '最近 7 天没有待办',
    done: '还没有已完成的任务',
    all: '还没有待办，在下面添加一条吧'
  };
  function dayKey(d) { return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function itemDate(it) {
    const src = it.due || it.updatedAt;
    if (!src) return null;
    const d = new Date(src);
    return isNaN(d.getTime()) ? null : d;
  }
  function filteredItems(g) {
    if (g === 'done') return items.filter((i) => i.done);
    if (g === 'all') return items;
    const now = new Date();
    if (g === 'today') {
      const tk = dayKey(now);
      return items.filter((i) => {
        if (i.done) return false;
        const d = itemDate(i);
        return !d || dayKey(d) === tk;
      });
    }
    if (g === 'week') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
      const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
      return items.filter((i) => {
        const d = itemDate(i);
        return d && d >= start && d <= end;
      });
    }
    return items;
  }
  function updateGroupCounts() {
    const set = (s, v) => { const el = $(s); if (el) el.textContent = String(v); };
    set('#gpToday', filteredItems('today').length);
    set('#gpWeek', filteredItems('week').length);
    set('#gpDone', filteredItems('done').length);
    set('#gpAll', items.length);
  }

  function render() {
    const isWide = window.matchMedia('(min-width: 900px)').matches;
    const g = isWide ? group : 'all';
    const view = filteredItems(g);
    listEl.innerHTML = '';
    if (view.length === 0) {
      const e = document.createElement('div');
      e.className = 'empty';
      e.textContent = EMPTY_TEXT[g] || '还没有待办，在下面添加一条吧';
      listEl.appendChild(e);
    }
    let seq = 0;
    view.forEach((it) => {
      const li = document.createElement('li');
      li.className = 'item p' + (typeof it.priority === 'number' ? it.priority : 0) + (it.done ? ' done' : '');
      const seqEl = document.createElement('div');
      seqEl.className = 'seq';
      seqEl.textContent = it.done ? '' : String(++seq);
      const chk = document.createElement('div');
      chk.className = 'check';
      chk.textContent = it.done ? '✓' : '';
      chk.onclick = () => toggle(it.id);
      const txt = document.createElement('div');
      txt.className = 'txt';
      const nameEl = document.createElement('div');
      nameEl.className = 'name';
      nameEl.textContent = it.title || it.text;
      txt.appendChild(nameEl);
      // 每条都显示「日期 · 优先级」，保证名称 / 优先级 / 截止日期三要素可见
      const pv = typeof it.priority === 'number' ? it.priority : 0;
      const subEl = document.createElement('div');
      subEl.className = 'sub p' + pv;
      const pl = ['低', '中', '高'][pv] || '低';
      subEl.textContent = (it.due ? niceDue(it.due) + ' · ' : '') + pl + '优先级';
      txt.appendChild(subEl);
      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '×';
      del.onclick = () => remove(it.id);
      li.append(seqEl, chk, txt, del);
      listEl.appendChild(li);
    });
    const done = items.filter((i) => i.done).length;
    const total = items.length;
    barEl.style.width = total ? Math.round((done / total) * 100) + '%' : '0%';
    updateGroupCounts();
    document.querySelectorAll('.gp-item').forEach((b) => b.classList.toggle('on', b.dataset.group === g));
  }

  /* ---------- 新建待办弹窗（名称 / 优先级 / 截止日期） ---------- */
  let ntPrio = 0, ntDueIdx = 0;
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function openNewTodo() {
    const v = $('#newTodoView'); if (!v) return;
    ntPrio = 0; ntDueIdx = 0;
    const t = $('#ntTitle'); if (t) t.value = '';
    document.querySelectorAll('#ntPrio button').forEach((b) => b.classList.toggle('on', b.dataset.p === '0'));
    document.querySelectorAll('#ntDue button').forEach((b) => b.classList.toggle('on', b.dataset.d === '0'));
    v.classList.remove('hidden');
    if (t) setTimeout(() => t.focus(), 50);
  }
  function closeNewTodo() { const v = $('#newTodoView'); if (v) v.classList.add('hidden'); }
  async function saveNewTodo() {
    const t = $('#ntTitle');
    const title = t ? t.value.trim() : '';
    if (!title) { if (t) t.focus(); return; }
    const id = crypto.randomUUID();
    const position = items.length;
    let due = '';
    if (ntDueIdx) {
      const addDays = { 1: 0, 2: 1, 3: 3, 4: 7 }[ntDueIdx] || 0;
      const d = new Date(); d.setDate(d.getDate() + addDays);
      due = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }
    items.push({ id, text: title, title, priority: ntPrio, due, done: false, position });
    render();
    closeNewTodo();
    const { error } = await client.from('todos').insert({
      id, user_id: uid, text: title, title, priority: ntPrio, due_date: due || null,
      done: false, position, device_source: DEVICE_SOURCE
    });
    if (error) { items = items.filter((x) => x.id !== id); render(); setStatus('err'); console.error(error); }
    else schedulePull();
  }
  const ntSaveBtn = $('#ntSave'); if (ntSaveBtn) ntSaveBtn.onclick = saveNewTodo;
  const ntCancelBtn = $('#ntCancel'); if (ntCancelBtn) ntCancelBtn.onclick = closeNewTodo;
  document.querySelectorAll('#ntPrio button').forEach((b) => {
    b.onclick = () => {
      ntPrio = parseInt(b.dataset.p, 10) || 0;
      document.querySelectorAll('#ntPrio button').forEach((x) => x.classList.toggle('on', x === b));
    };
  });
  document.querySelectorAll('#ntDue button').forEach((b) => {
    b.onclick = () => {
      ntDueIdx = parseInt(b.dataset.d, 10) || 0;
      document.querySelectorAll('#ntDue button').forEach((x) => x.classList.toggle('on', x === b));
    };
  });

  async function add() {
    const text = newTextEl.value.trim();
    if (!text) return;
    const id = crypto.randomUUID();
    const position = items.length;
    newTextEl.value = '';
    items.push({ id, text, title: text, priority: 0, due: '', done: false, position });
    render();
    const { error } = await client.from('todos').insert({
      id, user_id: uid, text, title: text, priority: 0, done: false, position, device_source: DEVICE_SOURCE
    });
    if (error) { items = items.filter((i) => i.id !== id); render(); setStatus('err'); console.error(error); }
    else schedulePull();
  }

  async function toggle(id) {
    const it = items.find((i) => i.id === id);
    if (!it) return;
    it.done = !it.done;
    render();
    const { error } = await client.from('todos').update({ done: it.done }).eq('id', id);
    if (error) { it.done = !it.done; render(); setStatus('err'); console.error(error); }
    else schedulePull();
  }

  async function remove(id) {
    const backup = items;
    items = items.filter((i) => i.id !== id);
    render();
    const { error } = await client.from('todos').delete().eq('id', id);
    if (error) { items = backup; render(); setStatus('err'); console.error(error); }
    else schedulePull();
  }

  function subscribe() {
    if (channel) return;
    channel = client
      .channel('todos-sync-' + uid)
      .on('postgres_changes', {
        // 不带 user_id 过滤器：DELETE 事件默认只有主键，带列过滤会漏收删除事件。
        // 数据隔离由 Supabase RLS + 当前会话 JWT 保证，pull() 也只返回自己的行。
        event: '*', schema: 'public', table: 'todos'
      }, () => schedulePull())
      .subscribe((status) => { setStatus(status === 'SUBSCRIBED' ? 'on' : 'off'); });
  }

  async function init() {
    const u = (await client.auth.getUser()).data.user;
    if (!u) { show('login'); return; }
    uid = u.id;
    registerClientDevice();
    emailEl.value = DEFAULT_EMAIL;
    show('app');
    setStatus('off');
    await pull();
    subscribe();
    startPoll(); // 不依赖 Realtime 的定时兜底
    renderAccount();
    loadCloudAvatar();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  async function login() {
    loginErr.textContent = '';
    loginBtn.disabled = true; loginBtn.textContent = '登录中…';
    const { error } = await client.auth.signInWithPassword({
      email: emailEl.value.trim(), password: pwdEl.value
    });
    loginBtn.disabled = false; loginBtn.textContent = '登录';
    if (error) { loginErr.textContent = error.message || '登录失败'; return; }
    await init();
  }

  async function logout() {
    if (channel) { client.removeChannel(channel); channel = null; }
    stopPoll();
    await client.auth.signOut();
    items = []; render(); show('login');
    try { setAvatarVisual(''); } catch (e) {}
  }

  loginBtn.onclick = login;
  pwdEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
  addBtn.onclick = openNewTodo;
  newTextEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  if (logoutBtn) logoutBtn.onclick = logout;

  const oldBindBtn = $('#bindBtn');
  if (oldBindBtn) oldBindBtn.onclick = () => showBind(true);
  $('#bindClose').onclick = () => showBind(false);
  $('#bindRefresh').onclick = genBindCode;
  $('#bindDevices').onclick = openDeviceView;
  $('#deviceClose').onclick = closeDeviceView;
  $('#deviceUnbindAll').onclick = unbindAllDevices;
  $('#refreshBtn').onclick = () => { if (uid) pull(); };

  /* 分组栏 */
  document.querySelectorAll('.gp-item').forEach((b) => {
    b.onclick = () => { group = b.dataset.group; render(); };
  });
  window.addEventListener('resize', () => { if (uid) render(); });

  /* ---------------- 账号中心 ---------------- */
  const accView = $('#accountView');
  const accNav = $('#accNav');
  // 让账号中心浮在悬浮卡片内部，而不是盖满整个浏览器
  if (accView && appView) appView.appendChild(accView);

  function accInitials(email) {
    const e = (email || 'L').trim();
    return (e[0] || 'L').toUpperCase();
  }
  function accJoin(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  }
  function switchAccPanel(name) {
    if (!accView) return;
    accNav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.panel === name));
    accView.querySelectorAll('.acc-panel').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== name));
  }
  async function renderAccount() {
    const u = (await client.auth.getUser()).data.user;
    const email = (u && u.email) || '';
    const ini = accInitials(email);
    const name = email ? email.split('@')[0] : '用户';
    const setT = (s, v) => { const el = $(s); if (el) el.textContent = v; };
    ['#accAvatarSide', '#accHeroAvatar', '#accProfileAvatar', '#accountBtn'].forEach((s) => setT(s, ini));
    setAvatarVisual('');
    setT('#accNameSide', name); setT('#accMailSide', email || '—');
    setT('#accHeroName', name); setT('#accHeroMail', email || '—');
    setT('#accHeroJoin', '加入于 ' + accJoin(u && u.created_at));
    setT('#pfName', name); setT('#pfMail', email || '—');
    setT('#pfId', shortId(u && u.id)); setT('#pfJoin', accJoin(u && u.created_at));
    const done = items.filter((i) => i.done).length;
    const total = items.length;
    setT('#stTodo', String(total - done));
    setT('#stDone', String(done));
    setT('#stRate', total ? Math.round((done / total) * 100) + '%' : '0%');
    setT('#devTotal', total + ' 条');
    setT('#devStatus', statusEl.className.indexOf('on') >= 0 ? '已连接' : '未连接');
    setT('#pvTotal', total + ' 条');
    setT('#pvDone', String(done));
    setT('#pvTodo', String(total - done));
    applySavedAvatar();
    renderTrend();
  }
  function openAccount() {
    if (!accView) return;
    accView.classList.remove('hidden');
    switchAccPanel('home');
    renderAccount();
  }
  function closeAccount() {
    if (accView) accView.classList.add('hidden');
    document.querySelectorAll('.rail-item').forEach((x) => x.classList.toggle('on', x.dataset.rail === 'list'));
  }

  /* 头像（本地保存，最多 256×256） */
  function setAvatarVisual(url) {
    document.querySelectorAll('.acc-avatar, .acc-hero-avatar, .topbtn.avatar').forEach((el) => {
      if (url) {
        el.textContent = '';
        el.style.backgroundImage = 'url(' + url + ')';
        el.style.backgroundSize = 'cover';
        el.style.backgroundPosition = 'center';
      } else {
        el.style.backgroundImage = '';
      }
    });
  }
  function setAvatarText(ini) {
    ['#accAvatarSide', '#accHeroAvatar', '#accProfileAvatar', '#accountBtn'].forEach((s) => {
      const el = $(s); if (el) el.textContent = ini;
    });
  }
  function trySetAvatarRemote(url) {
    const img = new Image();
    img.onload = () => setAvatarVisual(url);
    img.onerror = () => { /* 加载失败保持首字母，避免空白 */ };
    img.src = url;
  }
  function applySavedAvatar() {
    const k = ':' + (uid || '');
    let local = '', remote = '';
    try {
      local = localStorage.getItem('acc-avatar' + k) || '';
      remote = localStorage.getItem('acc-avatar-url' + k) || '';
    } catch (e) {}
    if (local) { setAvatarVisual(local); return; }
    if (remote) { trySetAvatarRemote(remote); }
  }
  async function loadCloudAvatar() {
    try {
      // 清掉旧版本写入的全局 key，避免旧头像串到别的账号
      try { localStorage.removeItem('acc-avatar'); localStorage.removeItem('acc-avatar-url'); } catch (e) {}
      const u = (await client.auth.getUser()).data.user;
      const url = u && u.user_metadata && u.user_metadata.avatar_url;
      const k = ':' + (uid || '');
      const email = (u && u.email) || '';
      const ini = (email[0] || 'L').toUpperCase();
      let local = '';
      try { local = localStorage.getItem('acc-avatar' + k) || ''; } catch (e) {}
      if (url) {
        try { localStorage.setItem('acc-avatar-url' + k, url); } catch (e) {}
        // 本机有原图就先用原图（一定可显示），否则用云端地址
        if (local) setAvatarVisual(local);
        else trySetAvatarRemote(url);
        return;
      }
      // 云端没有头像：保留本机缓存，别覆盖成首字母
      if (local) { setAvatarVisual(local); return; }
      let remote = '';
      try { remote = localStorage.getItem('acc-avatar-url' + k) || ''; } catch (e) {}
      if (remote) { trySetAvatarRemote(remote); return; }
      setAvatarVisual('');
      setAvatarText(ini);
    } catch (e) {}
  }
  async function uploadAvatarBlob(blob) {
    const path = uid + '/avatar.jpg';
    const { error } = await client.storage.from('avatars').upload(path, blob, { upsert: true, contentType: 'image/jpeg' });
    if (error) throw error;
    const { data } = client.storage.from('avatars').getPublicUrl(path);
    const url = (data && data.publicUrl ? data.publicUrl : '') + '?v=' + Date.now();
    try { await client.auth.updateUser({ data: { avatar_url: url } }); } catch (e) {}
    return url;
  }
  function handleAvatarFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const size = 256;
        const canvas = document.createElement('canvas');
        canvas.width = size; canvas.height = size;
        const ctx = canvas.getContext('2d');
        const s = Math.min(img.width, img.height);
        const sx = (img.width - s) / 2, sy = (img.height - s) / 2;
        ctx.drawImage(img, sx, sy, s, s, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        try { localStorage.setItem('acc-avatar:' + uid, dataUrl); } catch (e) {}
        setAvatarVisual(dataUrl);
        // 已登录则上传到云端，实现跨设备同步
        if (!uid) return;
        const m0 = $('#avatarMsg'); if (m0) m0.textContent = '正在上传到云端…';
        canvas.toBlob(async (blob) => {
          if (!blob) return;
          try {
            const url = await uploadAvatarBlob(blob);
            try { localStorage.setItem('acc-avatar-url:' + uid, url); } catch (e) {}
            setAvatarVisual(url);
            const m = $('#avatarMsg'); if (m) m.textContent = '已同步到云端';
          } catch (e) {
            console.warn('[便签] 头像上传失败', e);
            const m = $('#avatarMsg');
            if (m) m.textContent = '已存本机，但云端上传失败（存储桶未创建，请先运行头像存储 SQL）';
          }
        }, 'image/jpeg', 0.85);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }
  function renderTrend() {
    const box = $('#trend');
    if (!box) return;
    const days = [];
    const now = new Date();
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      days.push({
        key: d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(),
        label: (d.getMonth() + 1) + '/' + d.getDate(),
        count: 0
      });
    }
    items.filter((it) => it.done && it.updatedAt).forEach((it) => {
      const d = new Date(it.updatedAt);
      if (isNaN(d.getTime())) return;
      const key = d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
      const day = days.find((x) => x.key === key);
      if (day) day.count++;
    });
    const max = Math.max(1, ...days.map((d) => d.count));
    box.innerHTML = '';
    days.forEach((d) => {
      const col = document.createElement('div');
      col.className = 'trend-col';
      const wrap = document.createElement('div');
      wrap.className = 'trend-bar-wrap';
      const bar = document.createElement('div');
      bar.className = 'trend-bar';
      bar.style.height = Math.max(4, Math.round((d.count / max) * 100)) + '%';
      bar.title = d.count + ' 条';
      wrap.appendChild(bar);
      const lab = document.createElement('div');
      lab.className = 'trend-label';
      lab.textContent = d.label;
      col.append(wrap, lab);
      box.appendChild(col);
    });
  }

  /* 外观：主题色 + 深色 */
  const ACC_COLORS = ['#4a90d9', '#7c5cfc', '#f07272', '#f5a623', '#34c759', '#00b8a9', '#ff6b9d', '#3d3d3d'];
  function applyAccent(c) {
    document.documentElement.style.setProperty('--accent', c);
    try { localStorage.setItem('acc-accent', c); } catch (e) {}
  }
  function applyDark(on) {
    document.body.classList.toggle('dark', on);
    try { localStorage.setItem('acc-dark', on ? '1' : '0'); } catch (e) {}
  }
  function syncColorSel() {
    const cur = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    document.querySelectorAll('.acc-color').forEach((x) => x.classList.toggle('on', x.dataset.c === cur));
  }
  (function initAppearance() {
    try {
      const c = localStorage.getItem('acc-accent'); if (c) applyAccent(c);
      if (localStorage.getItem('acc-dark') === '1') applyDark(true);
    } catch (e) {}
    const box = $('#themeColors');
    if (box) {
      ACC_COLORS.forEach((c) => {
        const b = document.createElement('button');
        b.className = 'acc-color'; b.dataset.c = c; b.style.background = c;
        b.onclick = () => { applyAccent(c); syncColorSel(); };
        box.appendChild(b);
      });
      syncColorSel();
    }
    const tg = $('#themeToggle');
    if (tg) {
      const syncToggle = () => {
        const on = document.body.classList.contains('dark');
        tg.textContent = on ? '已开启' : '关闭';
        tg.classList.toggle('on', on);
      };
      tg.onclick = () => { applyDark(!document.body.classList.contains('dark')); syncToggle(); };
      syncToggle();
    }
  })();

  if (accView) {
    const accountBtn = $('#accountBtn');
    if (accountBtn) accountBtn.onclick = openAccount;
    const accClose = $('#accClose');
    if (accClose) accClose.onclick = closeAccount;
    const accLogout = $('#accLogout');
    if (accLogout) accLogout.onclick = () => { closeAccount(); logout(); };
    if (accNav) accNav.querySelectorAll('button').forEach((b) => { b.onclick = () => switchAccPanel(b.dataset.panel); });
    accView.querySelectorAll('[data-goto]').forEach((b) => { b.onclick = () => switchAccPanel(b.dataset.goto); });
    const accBindBtn = $('#accBindBtn');
    if (accBindBtn) accBindBtn.onclick = () => showBind(true);
    const accDevicesBtn = $('#accDevicesBtn');
    if (accDevicesBtn) accDevicesBtn.onclick = () => openDeviceView();

    /* 头像上传 */
    const avatarPick = $('#avatarPick'), avatarInput = $('#avatarInput');
    if (avatarPick && avatarInput) {
      avatarPick.onclick = () => avatarInput.click();
      avatarInput.onchange = (e) => {
        const f = e.target.files && e.target.files[0];
        handleAvatarFile(f);
        avatarInput.value = '';
      };
    }
    const avatarClear = $('#avatarClear');
    if (avatarClear) avatarClear.onclick = async () => {
      try {
        localStorage.removeItem('acc-avatar:' + uid);
        localStorage.removeItem('acc-avatar-url:' + uid);
      } catch (e) {}
      try { await client.auth.updateUser({ data: { avatar_url: null } }); } catch (e) {}
      if (uid) { try { await client.storage.from('avatars').remove([uid + '/avatar.jpg']); } catch (e) {} }
      renderAccount();
    };

    /* 数据与隐私 */
    const clearLocal = $('#clearLocal');
    if (clearLocal) clearLocal.onclick = () => {
      try {
        localStorage.removeItem('acc-accent');
        localStorage.removeItem('acc-dark');
        localStorage.removeItem('acc-avatar');
      } catch (e) {}
      applyAccent('#4a90d9');
      applyDark(false);
      syncColorSel();
      const m = $('#privacyMsg'); if (m) m.textContent = '已清除本机缓存与外观偏好';
    };
    const dangerUnbind = $('#dangerUnbind');
    if (dangerUnbind) dangerUnbind.onclick = async () => {
      if (!window.confirm('解绑全部设备？所有手环需要重新输入绑定码。')) return;
      const { error } = await client.rpc('revoke_devices');
      const m = $('#privacyMsg');
      if (m) m.textContent = error ? ('解绑失败：' + (error.message || error)) : '已解绑全部设备';
    };

    /* 安全性 */
    const pwSave = $('#pwSave');
    if (pwSave) pwSave.onclick = async () => {
      const a = $('#pwNew'), b = $('#pwNew2'), msg = $('#secMsg');
      const p1 = a ? a.value : '', p2 = b ? b.value : '';
      if (p1.length < 6) { if (msg) msg.textContent = '新密码至少 6 位'; return; }
      if (p1 !== p2) { if (msg) msg.textContent = '两次输入不一致'; return; }
      if (msg) msg.textContent = '保存中…';
      const { error } = await client.auth.updateUser({ password: p1 });
      if (msg) msg.textContent = error ? ('修改失败：' + (error.message || error)) : '密码已更新';
      if (!error) { if (a) a.value = ''; if (b) b.value = ''; }
    };
    const secDevices = $('#secDevices');
    if (secDevices) secDevices.onclick = () => openDeviceView();

    /* 左侧图标栏 */
    document.querySelectorAll('.rail-item[data-rail]').forEach((b) => {
      b.onclick = () => {
        const rail = b.dataset.rail;
        document.querySelectorAll('.rail-item[data-rail]').forEach((x) => x.classList.toggle('on', x === b));
        if (rail === 'list') { closeAccount(); }
        else { openAccount(); switchAccPanel(rail === 'account' ? 'home' : rail); }
      };
    });
    const railDark = $('#railDark');
    if (railDark) railDark.onclick = () => {
      applyDark(!document.body.classList.contains('dark'));
      const tg = $('#themeToggle');
      if (tg) {
        const on = document.body.classList.contains('dark');
        tg.textContent = on ? '已开启' : '关闭';
        tg.classList.toggle('on', on);
      }
    };
  }

  // 从后台切回页面时立刻拉一次，体感接近"实时"
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && uid) pull();
  });

  (async () => {
    const { data } = await client.auth.getSession();
    if (data.session) await init();
    else { emailEl.value = DEFAULT_EMAIL; show('login'); }
  })();
})();
