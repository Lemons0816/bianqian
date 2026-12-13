'use strict';
/*
 * 便签 · 云同步引擎（在主进程 node 侧运行）
 * 依赖：npm install @supabase/supabase-js
 *
 * 设计要点：
 *  - 全平台共用同一张 Supabase 表，靠"同一个登录账号"把多台设备绑到同一份清单。
 *  - 本地每次改动后调用 pushItems() 全量 upsert（列表很小，全量最简单、最稳）。
 *  - 订阅 Realtime，任意一端改动都会触发 -> 自动重新拉取 -> 交给上层回写本地。
 *  - 用 lastPushAt 防"自己刚推的又拉回来"造成的乒乓循环。
 */
const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');
const os = require('os');
// Electron 主进程没有浏览器 localStorage，所以用文件持久化 Supabase 会话，
// 这样登录状态能在重启后保留，也支持"退出/切换账号"。
const { app } = require('electron');

const ECHO_GUARD_MS = 1500; // 本地推送后这段时间内的远端回弹直接忽略

// 把 Supabase 的 auth 会话存到用户数据目录下的 auth-session.json
function sessionFilePath() {
  try { return path.join(app.getPath('userData'), 'auth-session.json'); }
  catch { return path.join(__dirname, 'auth-session.json'); }
}
const authStorage = {
  getItem: (key) => {
    try {
      const f = sessionFilePath();
      if (!fs.existsSync(f)) return null;
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      return key in j ? j[key] : null;
    } catch { return null; }
  },
  setItem: (key, value) => {
    try {
      const f = sessionFilePath();
      let j = {};
      if (fs.existsSync(f)) { try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {} }
      j[key] = value;
      fs.writeFileSync(f, JSON.stringify(j), 'utf8');
    } catch {}
  },
  removeItem: (key) => {
    try {
      const f = sessionFilePath();
      if (!fs.existsSync(f)) return;
      let j = {};
      try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
      delete j[key];
      fs.writeFileSync(f, JSON.stringify(j), 'utf8');
    } catch {}
  }
};

// 统一的客户端构造参数：启用文件会话持久化
function clientOptions() {
  return {
    auth: {
      storage: authStorage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false
    }
  };
}


class CloudSync {
  constructor() {
    this.sb = null;
    this.userId = null;
    // 邮箱在登录/恢复会话时就缓存下来，界面展示直接读它。
    // 绝不能在「读取设置」这类同步链路里再发 auth.getUser() 网络请求：
    // Supabase 在境外，请求一挂起，整个设置快照就永远不返回，
    // 设置页会一直显示 HTML 默认值（复选框全空、下拉停在第一项），看起来像"设置不生效"。
    this.email = null;
    this.deviceId = 'unknown';
    this.lastPushAt = 0;
    this._channel = null;
    this.realtimeSubscribed = false; // 设置页据此显示「实时已连接 / 轮询兜底」
  }

  /** 登录（用各自账号登录，数据库按 user_id 隔离，互不干扰） */
  async login({ url, anonKey, email, password, deviceId }) {
    if (!url || !anonKey) throw new Error('缺少 Supabase URL / anonKey');
    if (!email || !password) throw new Error('请输入邮箱和密码');
    this.deviceId = deviceId || os.hostname();
    this.sb = createClient(url, anonKey, clientOptions());
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    this.userId = data.user?.id || (await this.sb.auth.getUser())?.data?.user?.id;
    this.email = data.user?.email || email || null;
    this.registerDevice();
    return data;
  }

  /** 注册新账号（邮箱验证关闭时注册完即可直接用；开启时需先验证邮箱再登录） */
  async signUp({ url, anonKey, email, password, deviceId }) {
    if (!url || !anonKey) throw new Error('缺少 Supabase URL / anonKey');
    if (!email || !password) throw new Error('请输入邮箱和密码');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('邮箱格式不正确');
    if (String(password).length < 6) throw new Error('密码至少 6 位');
    this.deviceId = deviceId || os.hostname();
    this.sb = createClient(url, anonKey, clientOptions());
    const { data, error } = await this.sb.auth.signUp({ email, password });
    if (error) throw error;
    if (!data.session) {
      // 多半是 Supabase 仍要求邮箱验证：注册成功但暂无会话，提示先去验证
      throw new Error('REGISTER_NEEDS_CONFIRM');
    }
    this.userId = data.user?.id;
    this.email = data.user?.email || email || null;
    this.registerDevice();
    return { user: data.user, email: this.email };
  }

  /** 启动时尝试用持久化的会话自动登录（无需重新输入密码） */
  async restore({ url, anonKey, deviceId }) {
    if (!url || !anonKey) return null;
    this.deviceId = deviceId || os.hostname();
    this.sb = createClient(url, anonKey, clientOptions());
    const { data, error } = await this.sb.auth.getSession();
    if (error || !data.session) return null;
    const u = data.session.user;
    this.userId = u?.id;
    this.email = u?.email || null;
    this.registerDevice();
    return { user: u, email: this.email };
  }


  /** 把本机登记为「桌面端」设备，网页端设备列表里可区分 */
  async registerDevice() {
    if (!this.sb || !this.userId) return;
    try {
      const host = (os.hostname() || 'PC').replace(/[^a-zA-Z0-9-]/g, '').slice(0, 20) || 'PC';
      const token = 'client-desktop-' + String(this.userId).replace(/-/g, '').slice(0, 12) + '-' + host;
      this._deviceToken = token;
      await this.sb.from('devices').upsert(
        { user_id: this.userId, token: token, label: '桌面端 · ' + host, revoked_at: null },
        { onConflict: 'token' }
      );
    } catch (e) { /* 登记失败不影响同步 */ }
  }


  /** 网页端解绑本机后返回 true；记录不存在则重新登记（不误判为解绑） */
  async checkRevoked() {
    if (!this.sb || !this.userId || !this._deviceToken) return false;
    try {
      const { data, error } = await this.sb.from('devices')
        .select('revoked_at').eq('token', this._deviceToken).maybeSingle();
      if (error) return false;
      if (data && data.revoked_at) return true;
      if (!data) this.registerDevice();
      return false;
    } catch (e) { return false; }
  }

  /** 当前登录邮箱（用于界面展示）：只读本地缓存，零网络请求，保证设置快照即时返回 */
  async getEmail() {
    return this.email || null;
  }

  /** 登出：断开并清除本地持久化会话 */
  async logout() {
    try { await this.sb?.auth.signOut(); } catch {}
    try { fs.unlinkSync(sessionFilePath()); } catch {}
    this.sb = null;
    this.userId = null;
    this.email = null;
    this._channel = null;
  }


  /** 首次/手动全量拉取，返回 [{id,text,done,position}] */
  async pull() {
    const { data, error } = await this.sb
      .from('todos')
      .select('id,text,title,priority,due_date,done,position')
      .order('position', { ascending: true });
    if (error) throw error;
    return (data || []).map((r) => ({
      id: r.id,
      text: r.text,
      title: r.title || r.text,
      priority: typeof r.priority === 'number' ? r.priority : 0,
      due: r.due_date || '',
      done: !!r.done,
      position: r.position
    }));
  }

  /** 本地改动后调用：把当前列表全量写回云端 */
  async pushItems(items) {
    if (!this.sb || !this.userId) throw new Error('未登录');
    const rows = items.map((it, idx) => ({
      id: it.id,
      user_id: this.userId,
      text: it.text,
      title: it.title || it.text,
      priority: typeof it.priority === 'number' ? it.priority : 0,
      due_date: it.due || null,
      done: !!it.done,
      position: idx,
      device_source: this.deviceId,
      updated_at: new Date().toISOString(),
    }));
    // 列表被删空时不要发空 upsert（部分 PostgREST 版本会报错，导致后面的删除根本不执行）
    if (rows.length) {
      const { error: upErr } = await this.sb.from('todos').upsert(rows);
      if (upErr) throw upErr;
    }

    // 明确按 id 删除云端中"本地已不存在"的行。
    // 旧写法 .not('id','in','(uuid,...)') + if (ids.length) 有两个致命坑：
    //   ① 列表被删空时 ids.length=0，云端残留行一条都不删；
    //   ② 手工拼接 in 列表对 uuid 值容易解析失败，删除静默失败（而调用方只 console.error）。
    // 改为先查云端 id、再用标准 .in() 明确删除；空列表同样生效。
    const { data: remoteRows, error: selErr } = await this.sb
      .from('todos')
      .select('id')
      .eq('user_id', this.userId);
    if (selErr) throw selErr;
    const keep = new Set(items.map((i) => i.id));
    const toDelete = (remoteRows || []).map((r) => r.id).filter((id) => !keep.has(id));
    if (toDelete.length) {
      const { error: delErr } = await this.sb
        .from('todos')
        .delete()
        .in('id', toDelete);
      if (delErr) throw delErr;
    }
    this.lastPushAt = Date.now();
    return toDelete;
  }

  /** 只更新一条的 done：三端「点完成」统一走单条，不整表 upsert，避免覆盖别端刚改的状态 */
  async setDone(id, done) {
    if (!this.sb) throw new Error('未登录');
    const { error } = await this.sb
      .from('todos')
      .update({ done: !!done, device_source: this.deviceId, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw error;
    this.lastPushAt = Date.now();
  }

  /** 便签：拉取全部（三端共用 public.notes） */
  async pullNotes() {
    const { data, error } = await this.sb
      .from('notes')
      .select('id,title,content,position,updated_at')
      .order('position', { ascending: true });
    if (error) throw error;
    return (data || []).map((r) => ({
      id: r.id,
      title: r.title || '',
      content: r.content || '',
      position: typeof r.position === 'number' ? r.position : 0,
      updatedAt: r.updated_at || ''
    }));
  }

  /** 便签：全量写回云端，并删除云端中本地已不存在的行 */
  async pushNotes(list) {
    if (!this.sb || !this.userId) throw new Error('未登录');
    const rows = list.map((n, idx) => ({
      id: n.id,
      user_id: this.userId,
      title: n.title || '',
      content: n.content || '',
      position: idx,
      device_source: this.deviceId,
      updated_at: new Date().toISOString()
    }));
    if (rows.length) {
      const { error } = await this.sb.from('notes').upsert(rows);
      if (error) throw error;
    }
    const { data: remote, error: selErr } = await this.sb
      .from('notes').select('id').eq('user_id', this.userId);
    if (selErr) throw selErr;
    const keep = new Set(list.map((n) => n.id));
    const toDelete = (remote || []).map((r) => r.id).filter((id) => !keep.has(id));
    if (toDelete.length) {
      const { error: delErr } = await this.sb.from('notes').delete().in('id', toDelete);
      if (delErr) throw delErr;
    }
    this.lastPushAt = Date.now();
    return toDelete;
  }

  /** 番茄钟：读取云端状态（每用户一行） */
  async getPomo() {
    if (!this.sb || !this.userId) return null;
    const { data, error } = await this.sb
      .from('pomo_state').select('*').eq('user_id', this.userId).maybeSingle();
    if (error) { console.warn('[pomo] get err', error.message); return null; }
    return data || null;
  }

  /** 番茄钟：写入云端状态（upsert，按 user_id 冲突） */
  async setPomo(state) {
    if (!this.sb || !this.userId) throw new Error('未登录');
    const n = (v, d) => { const x = parseInt(v, 10); return isNaN(x) ? d : x; };
    const row = {
      user_id: this.userId,
      min: n(state.min, 25),
      kind: state.kind === 'break' ? 'break' : 'focus',
      left_sec: n(state.left_sec, 1500),
      running: !!state.running,
      started_at: state.started_at || null,
      day: state.day || null,
      today_min: n(state.today_min, 0),
      history_min: n(state.history_min, 0),
      last_min: n(state.last_min, 0),
      device_source: this.deviceId || 'desktop',
      updated_at: new Date().toISOString()
    };
    const { error } = await this.sb.from('pomo_state').upsert(row, { onConflict: 'user_id' });
    if (error) throw error;
    return row;
  }

  /** 番茄钟：订阅云端变更 */
  subscribePomo(callback) {
    if (!this.sb || !this.userId) return () => {};
    const ch = this.sb
      .channel('pomo-' + this.userId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pomo_state', filter: 'user_id=eq.' + this.userId },
        (payload) => { if (callback) callback(payload.new); });
    ch.subscribe();
    this._pomoChannel = ch;
    return () => { try { this.sb?.removeChannel(ch); } catch (e) {} this._pomoChannel = null; };
  }

  /** 便签：订阅云端变更（与 todos 分开的 channel） */
  subscribeNotes(callback) {
    if (!this.sb || !this.userId) throw new Error('未登录');
    const ch = this.sb
      .channel('notes-sync-' + this.userId)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notes' }, (payload) => {
        const src = (payload.new && payload.new.device_source) ||
          (payload.old && payload.old.device_source);
        if (src === this.deviceId && Date.now() - this.lastPushAt < ECHO_GUARD_MS) return;
        callback();
      })
      .subscribe();
    this._notesChannel = ch;
    return () => {
      this.sb?.removeChannel(ch);
      this._notesChannel = null;
    };
  }

  /**
   * 订阅云端变更。callback 在"远端确有新数据"时被调用，
   * 上层应在 callback 里 await pull() 并合并到本地、再重渲染。
   * 返回取消订阅的函数。
   */
  subscribe(callback, onStatus) {
    if (!this.sb || !this.userId) throw new Error('未登录');
    this.realtimeSubscribed = false;
    const ch = this.sb
      .channel('todos-sync-' + this.userId)
      .on(
        'postgres_changes',
        // 关键：不要带 user_id 过滤器。DELETE 事件默认只有主键（REPLICA IDENTITY DEFAULT），
        // 带列过滤会把删除事件全部漏掉 —— 这是「网页删了桌面不实时」的根因之一。
        // 数据隔离由 RLS 保证：Realtime 用当前会话 JWT 做行级过滤，pull() 也只返回自己的行。
        { event: '*', schema: 'public', table: 'todos' },
        (payload) => {
          // 只忽略「自己这台设备刚推送」造成的回弹；别的设备的事件要立即生效。
          // 依赖 pushItems 写入的 device_source 字段（旧行可能没有该字段，此时不忽略，无害）。
          const src = (payload.new && payload.new.device_source) ||
            (payload.old && payload.old.device_source);
          const ownEcho = src === this.deviceId && Date.now() - this.lastPushAt < ECHO_GUARD_MS;
          if (ownEcho) return;
          callback();
        }
      )
      .subscribe((status) => {
        this.realtimeSubscribed = status === 'SUBSCRIBED';
        if (onStatus) onStatus(status);
      });
    this._channel = ch;
    return () => {
      this.sb?.removeChannel(ch);
      this._channel = null;
      this.realtimeSubscribed = false;
    };
  }
}

module.exports = CloudSync;
