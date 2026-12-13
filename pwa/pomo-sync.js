/* 便签 · 番茄钟云同步（网页端）
 * 依赖 window.__APP_CLIENT__（app.js 暴露的同一个 Supabase 客户端/会话）
 * 表 public.pomo_state：每用户一行，含统计 + 当前计时状态。
 * 设计：本地状态变化 -> 节流写云端；云端 Realtime/轮询变化 -> 回调给番茄钟采用。
 * 用 updated_at 比较新旧，避免两端互相覆盖。
 */
(function () {
  const TABLE = 'pomo_state';
  const SOURCE = (window.APP_CONFIG && window.APP_CONFIG.DEVICE_SOURCE) || 'web-pwa';
  let client = null;
  let sb = null;       // state 对象：{min,kind,left_sec,running,started_at,day,today_min,history_min,last_min,updated_at,device_source}
  let channel = null;
  let pollTimer = null;
  let onState = null;  // 云端状态回调
  let lastLocalWrite = 0;
  let lastAppliedAt = 0;
  let saveTimer = null;

  function getClient() {
    if (client) return client;
    client = window.__APP_CLIENT__ || null;
    return client;
  }
  async function uid() {
    const c = getClient(); if (!c) return null;
    try { const { data } = await c.auth.getUser(); return data && data.user ? data.user.id : null; }
    catch (e) { return null; }
  }
  function num(v, d) { const n = parseInt(v, 10); return isNaN(n) ? d : n; }

  // 拉取云端状态
  async function pull() {
    const c = getClient(); const u = await uid();
    if (!c || !u) return null;
    const { data, error } = await c.from(TABLE).select('*').eq('user_id', u).maybeSingle();
    if (error) { console.warn('[pomo-sync] pull err', error.message); return null; }
    return data || null;
  }

  // 推送本地状态（节流）
  function push(state) {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => pushNow(state), 400);
  }
  async function pushNow(state) {
    const c = getClient(); const u = await uid();
    if (!c || !u) return;
    lastLocalWrite = Date.now();
    const row = {
      user_id: u,
      min: num(state.min, 25),
      kind: state.kind || 'focus',
      left_sec: num(state.left_sec, 1500),
      running: !!state.running,
      started_at: state.started_at || null,
      day: state.day || null,
      today_min: num(state.today_min, 0),
      history_min: num(state.history_min, 0),
      last_min: num(state.last_min, 0),
      device_source: SOURCE,
      updated_at: new Date().toISOString()
    };
    const { error } = await c.from(TABLE).upsert(row, { onConflict: 'user_id' });
    if (error) console.warn('[pomo-sync] push err', error.message);
  }

  function applyRemote(row) {
    if (!row || !onState) return;
    const t = Date.parse(row.updated_at || 0) || 0;
    if (t <= lastAppliedAt) return;           // 旧消息，忽略
    if (Date.now() - lastLocalWrite < 1500) return; // 自己刚推的回弹，忽略
    lastAppliedAt = t;
    sb = row;
    onState(row, SOURCE);
  }

  // 订阅 Realtime + 兜底轮询
  function subscribe() {
    const c = getClient(); if (!c) return;
    uid().then((u) => {
      if (!u) return;
      if (!channel) {
        channel = c.channel('pomo-' + u)
          .on('postgres_changes', { event: '*', schema: 'public', table: TABLE, filter: 'user_id=eq.' + u },
            (payload) => applyRemote(payload.new))
          .subscribe();
      }
      if (!pollTimer) {
        pollTimer = setInterval(async () => {
          if (document.hidden) return;
          if (Date.now() - lastLocalWrite < 2000) return;
          const row = await pull();
          if (row) applyRemote(row);
        }, 6000);
      }
    });
  }

  // 对外接口
  window.PomoSync = {
    // 登录成功后由 app.js/modules.js 调用；onChange(remoteState, source) 收到云端变化
    start(onChange) {
      onState = onChange || null;
      subscribe();
      return pull().then((row) => { if (row) { lastAppliedAt = Date.parse(row.updated_at || 0) || 0; sb = row; } return row; });
    },
    push,
    pushNow,
    pull,
    stop() {
      const c = getClient();
      if (c && channel) { try { c.removeChannel(channel); } catch (e) {} channel = null; }
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    },
    // 当前是否已登录（决定用云同步还是纯本地）
    async enabled() { return !!(await uid()); }
  };
})();
