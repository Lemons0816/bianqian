
    const bridge = window.api || {};
    const $ = (s) => document.querySelector(s);
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    const KEY = 'pomo_local_v1';
    let mode = 25, kind = 'focus', left = 25 * 60, timer = null, running = false;
    let startedAt = 0, accumSec = 0, lastMin = 0, cloudOn = false, applyingRemote = false;
    let stat = { day:'', today:0, history:0 };

    function loadLocal() {
      try {
        const s = JSON.parse(localStorage.getItem(KEY) || '{}');
        stat = { day:s.day||'', today:s.today||0, history:s.history||0 };
        lastMin = s.lastMin||0;
        if (s.min>=1 && s.min<=180) mode=s.min;
        if (s.kind==='break'||s.kind==='focus') kind=s.kind;
      } catch(e){}
      left = mode*60;
      const ci=$('#customMin'); if(ci) ci.value=mode;
    }
    function saveLocal() {
      try { localStorage.setItem(KEY, JSON.stringify({day:stat.day,today:stat.today,history:stat.history,lastMin,min:mode,kind})); } catch(e){}
    }
    function fmt(s){ return pad(Math.floor(s/60))+':'+pad(s%60); }
    function labelText(){ return (kind==='break'?'休息 ':'专注 ')+mode+' 分钟'; }
    function render() {
      $('#time').textContent = fmt(left);
      $('#label').textContent = labelText();
      $('#last').textContent = lastMin>0 ? ('上次专注 '+lastMin+' 分钟') : '';
      const deg = Math.round(((mode*60-left)/(mode*60))*360);
      $('#ring').style.background = 'conic-gradient(var(--accent) '+deg+'deg, var(--sep) '+deg+'deg)';
      $('#start').textContent = running ? '暂停' : '开始';
      document.querySelectorAll('[data-pomo]').forEach(b=>b.classList.toggle('on', parseInt(b.dataset.pomo,10)===mode));
    }
    function pushCloud() {
      if (applyingRemote) return;
      saveLocal();
      if (bridge.pomoSave) bridge.pomoSave({ min:mode, kind, left_sec:left, running, started_at:running?startedAt:null,
        day:stat.day, today_min:stat.today, history_min:stat.history, last_min:lastMin });
    }
    function addFocus(min) {
      if (!min||min<=0) return;
      const tk = new Date().toISOString().slice(0,10);
      if (stat.day!==tk){ stat.day=tk; stat.today=0; }
      stat.today+=min; stat.history+=min;
    }
    function settle() {
      if (kind!=='focus'){ startedAt=0; accumSec=0; return; }
      let sec=accumSec;
      if (startedAt) sec += Math.max(0, Math.round((Date.now()-startedAt)/1000));
      startedAt=0; accumSec=0;
      if (sec<1) return;
      lastMin = Math.max(1, Math.round(sec/60));
      addFocus(lastMin);
      pushCloud();
    }
    function tick() {
      if (left>0){ left--; render(); }
      if (running && left%5===0) pushCloud();
      if (left<=0){
        settle(); running=false;
        if(timer){clearInterval(timer);timer=null;}
        left=mode*60; render(); pushCloud();
      }
    }
    function start(){ if(running)return; running=true; startedAt=Date.now(); if(timer)clearInterval(timer); timer=setInterval(tick,1000); render(); pushCloud(); }
    function stop(){ if(running)settle(); running=false; if(timer){clearInterval(timer);timer=null;} render(); pushCloud(); }
    function reset(){ if(running)settle(); running=false; if(timer){clearInterval(timer);timer=null;} left=mode*60; render(); pushCloud(); }
    function setMode(m,k,btn){
      if(running)settle(); running=false; if(timer){clearInterval(timer);timer=null;}
      mode=m; kind=k; left=mode*60;
      document.querySelectorAll('[data-pomo]').forEach(b=>b.classList.toggle('on', b===btn));
      $('#customMin').value=mode; render(); pushCloud();
    }
    function applyRemote(r){
      if(!r) return;
      applyingRemote=true;
      mode=parseInt(r.min,10)||25; kind=r.kind==='break'?'break':'focus';
      lastMin=parseInt(r.last_min,10)||0;
      stat={day:r.day||'',today:parseInt(r.today_min,10)||0,history:parseInt(r.history_min,10)||0};
      const base=parseInt(r.left_sec,10)||mode*60;
      if(r.running && r.started_at){
        const elapsed=Math.max(0,Math.round((Date.now()-Number(r.started_at))/1000));
        left=Math.max(0,base-elapsed);
        if(timer)clearInterval(timer);
        running=true; startedAt=Number(r.started_at); timer=setInterval(tick,1000);
      } else {
        if(timer){clearInterval(timer);timer=null;}
        running=false; startedAt=0; left=base;
      }
      $('#customMin').value=mode;
      render(); saveLocal();
      applyingRemote=false;
    }

    // 事件
    $('#start').onclick=()=>running?stop():start();
    $('#reset').onclick=reset;
    document.querySelectorAll('[data-pomo]').forEach(b=>b.onclick=()=>setMode(parseInt(b.dataset.pomo,10), parseInt(b.dataset.pomo,10)<=5?'break':'focus', b));
    $('#customApply').onclick=()=>{
      let m=parseInt($('#customMin').value,10); if(!m||m<1)m=1; if(m>180)m=180;
      $('#customMin').value=m; setMode(m,'focus',null);
    };
    $('#customMin').onkeydown=(e)=>{ if(e.key==='Enter') $('#customApply').click(); };

    // 浅色 / 深色主题
    function applyTheme(t){
      const light = t === 'light';
      document.documentElement.setAttribute('data-theme', light ? 'light' : 'dark');
      const b=$('#themeToggle');
      if(b){ b.textContent = light ? '🌙' : '☀'; b.title = light ? '切换到深色' : '切换到浅色'; }
      try{ localStorage.setItem('pomo_theme', light ? 'light' : 'dark'); }catch(e){}
    }
    applyTheme(document.documentElement.getAttribute('data-theme')==='light' ? 'light' : 'dark');
    $('#themeToggle').onclick=()=>applyTheme(document.documentElement.getAttribute('data-theme')==='light'?'dark':'light');

    // 顶部实时时钟
    function tickClock(){
      const d=new Date();
      const c=$('#clock'), cs=$('#clockSec');
      if(c) c.textContent=pad(d.getHours())+':'+pad(d.getMinutes());
      if(cs) cs.textContent=':'+pad(d.getSeconds());
    }
    tickClock();
    setInterval(tickClock,1000);

    function setFull(on){
      document.body.classList.toggle('full', on);
      const b=$('#fullToggle'); if(b) b.title = on ? '退出全屏' : '全屏';
      // 走 Electron 原生全屏，最可靠；浏览器环境回退到 Fullscreen API
      if(bridge.pomoWin){ bridge.pomoWin(on ? 'fullOn' : 'fullOff'); }
      else if(on && document.documentElement.requestFullscreen){ document.documentElement.requestFullscreen().catch(()=>{}); }
      else if(!on && document.fullscreenElement){ document.exitFullscreen().catch(()=>{}); }
    }
    $('#fullToggle').onclick=()=>setFull(!document.body.classList.contains('full'));
    $('#tbMin').onclick=()=>bridge.pomoWin&&bridge.pomoWin('min');
    $('#tbClose').onclick=()=>bridge.pomoWin&&bridge.pomoWin('close');
    $('#clockBtn').onclick=()=>bridge.clockOpen&&bridge.clockOpen();
    document.addEventListener('fullscreenchange',()=>{
      if(!document.fullscreenElement && document.body.classList.contains('full') && !bridge.pomoWin){
        setFull(false);
      }
    });
    document.addEventListener('keydown',(e)=>{ if(e.key==='Escape'&&document.body.classList.contains('full')) setFull(false); });

    // 媒体播控
    const APP_NAMES = [
      ['cloudmusic','网易云音乐'], ['qqmusic','QQ音乐'], ['kugou','酷狗音乐'], ['kuwo','酷我音乐'],
      ['spotify','Spotify'], ['applemusic','Apple Music'], ['itunes','iTunes'],
      ['wmplayer','Windows Media'], ['foobar2000','foobar2000'], ['potplayer','PotPlayer'],
      ['chrome','浏览器'], ['msedge','浏览器'], ['firefox','浏览器'], ['zunemusic','Zune']
    ];
    function appLabel(id){
      if(!id) return '系统媒体';
      const k = String(id).replace(/\.exe$/i,'').toLowerCase();
      for(const [key,name] of APP_NAMES){ if(k.indexOf(key)>=0) return name; }
      return String(id).replace(/\.exe$/i,'');
    }
    let mediaBusy = false, curTrackKey = '', curLyricKey = '', lastApplied = false;
    let lyricLines = [], curLyricIdx = -2, trackDur = 0, lastTrackText = '';
    // 播放进度：优先用系统给的位置；网易云不提供位置(pos=0)时用本地时钟推进
    let clock = { base: 0, ts: 0, playing: false };
    function posNow(){
      if (!clock.playing) return clock.base;
      return clock.base + (Date.now() - clock.ts) / 1000;
    }
    function anchor(pos, playing){
      clock.base = Math.max(0, pos || 0);
      clock.ts = Date.now();
      clock.playing = playing;
    }

    function parseLrc(lrc){
      const out = [];
      const skip = /^(作词|作曲|编曲|制作人|混音|母带|吉他|贝斯|鼓|和声|录音|监制|出品|发行|统筹|企划|OP|SP|词|曲|编)\s*[:：]/;
      String(lrc).split(/\r?\n/).forEach((line) => {
        const stamps = [...line.matchAll(/\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
        if (!stamps.length) return;
        const text = line.replace(/\[[^\]]*\]/g, '').trim();
        if (!text || skip.test(text)) return;
        stamps.forEach((m) => {
          const sec = parseInt(m[1], 10) * 60 + parseInt(m[2], 10)
            + (m[3] ? parseInt((m[3] + '00').slice(0, 3), 10) / 1000 : 0);
          out.push({ t: sec, text });
        });
      });
      out.sort((a, b) => a.t - b.t);
      return out;
    }

    function setLyricBox(cls, prev, cur, next){
      const box = $('#lyric');
      box.className = 'lyric' + (cls ? ' ' + cls : '');
      $('#lyPrev').textContent = prev || '';
      $('#lyCur').textContent = cur || '';
      $('#lyNext').textContent = next || '';
    }

    async function loadLyric(title, artist){
      const key = title + '|' + artist;
      curLyricKey = key;
      lyricLines = []; curLyricIdx = -2;
      if (!bridge.lyricGet) { setLyricBox('unfound', '', '歌词功能不可用', ''); return; }
      setLyricBox('empty', '', '正在获取歌词…', '');
      let r = null;
      try { r = await bridge.lyricGet({ title, artist }); } catch (e) { r = null; }
      if (curLyricKey !== key) return;   // 期间切歌了
      if (!r || !r.lrc) { setLyricBox('unfound', '', '未找到歌词，仅显示歌名', ''); return; }
      const lines = parseLrc(r.lrc);
      if (!lines.length) { setLyricBox('unfound', '', '纯音乐，请欣赏', ''); return; }
      lyricLines = lines;
      curLyricIdx = -2;
      lyricTick();
    }

    function renderLyricAt(idx){
      if (idx < 0) {
        setLyricBox('', '', '♪', lyricLines[0] ? lyricLines[0].text : '');
        return;
      }
      const cur = lyricLines[idx] ? lyricLines[idx].text : '';
      const prev = idx > 0 ? lyricLines[idx - 1].text : '';
      const next = lyricLines[idx + 1] ? lyricLines[idx + 1].text : '';
      setLyricBox('', prev, cur, next);
    }

    function lyricTick(){
      if (!lyricLines.length) return;
      const pos = posNow();
      let idx = -1;
      for (let i = 0; i < lyricLines.length; i++) {
        if (lyricLines[i].t <= pos + 0.2) idx = i; else break;
      }
      if (idx !== curLyricIdx) { curLyricIdx = idx; renderLyricAt(idx); }
      const fill = $('#barFill'), bar = $('.bar');
      if (trackDur > 0) {
        bar.classList.remove('hide');
        fill.style.width = Math.min(100, Math.max(0, pos / trackDur * 100)) + '%';
      } else {
        bar.classList.add('hide');
      }
    }

    async function refreshMedia(){
      if (!bridge.mediaInfo || mediaBusy) return;
      mediaBusy = true;
      let info = null;
      try { info = await bridge.mediaInfo(); } catch (e) { info = null; }
      mediaBusy = false;

      const el = $('#track');
      if (!info || !info.title) {
        el.innerHTML = '<div class="none">未检测到正在播放的音乐</div>';
        $('#musicApp').textContent = '系统媒体';
        $('#music').classList.remove('playing');
        curTrackKey = ''; lastTrackText = ''; lyricLines = []; curLyricIdx = -2;
        trackDur = 0;
        setLyricBox('empty', '', '—', '');
        $('.bar').classList.add('hide');
        return;
      }

      $('#music').classList.add('playing');
      $('#musicApp').textContent = appLabel(info.app);

      const shown = info.title + '|' + (info.artist || '');
      if (shown !== lastTrackText) {
        lastTrackText = shown;
        el.innerHTML = '<div class="t">' + esc(info.title) + '</div><div class="a">'
          + esc(info.artist || '未知歌手') + '</div>';
      }

      // 进度：有系统位置就校准，没有就靠本地时钟
      const playing = info.state !== 'paused' && info.state !== 'stopped';
      trackDur = Number(info.dur) || 0;
      if (Number(info.pos) > 0) {
        anchor(Number(info.pos), playing);
      } else if (!clock.ts) {
        anchor(0, playing);
      } else if (clock.playing && !playing) {
        anchor(posNow(), false);       // 刚暂停：冻结在当前句，别退回开头
      } else {
        clock.playing = playing;
        clock.ts = Date.now();
      }

      const tkey = info.title + '|' + (info.artist || '');
      if (tkey !== curTrackKey) {
        curTrackKey = tkey;
        loadLyric(info.title, info.artist || '');
      }
      lyricTick();
    }
    function esc(s){ return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
    function mediaCtl(a){
      if(bridge.mediaControl) bridge.mediaControl(a);
      setTimeout(refreshMedia, 700);
      setTimeout(refreshMedia, 1600);
    }
    $('#prev').onclick=()=>mediaCtl('prev');
    $('#playpause').onclick=()=>mediaCtl('playpause');
    $('#next').onclick=()=>mediaCtl('next');
    // 手动校准歌词：网易云不上报播放进度，只能靠人耳对一次
    document.querySelectorAll('[data-sync]').forEach((b)=>{
      b.onclick=()=>{
        const v=b.dataset.sync;
        const cur=posNow();
        if(v==='reset') anchor(0, clock.playing);
        else anchor(Math.max(0, cur+parseInt(v,10)), clock.playing);
        curLyricIdx=-2; lyricTick();
      };
    });
    $('#track').onclick=()=>{
      // 手动重新同步：时钟归零，歌词从头对齐（重播同一首歌时用）
      anchor(0, clock.playing);
      curLyricIdx = -2; lyricTick();
      lastTrackText=''; curTrackKey=''; refreshMedia();
    };
    setInterval(refreshMedia, 4000);
    setInterval(lyricTick, 300);
    refreshMedia();

    // 云同步
    async function init(){
      loadLocal(); render();
      if(bridge.pomoGet){
        const r=await bridge.pomoGet();
        if(r){ cloudOn=true; $('#syncTag').textContent='云同步已连接'; $('#syncTag').classList.add('on'); applyRemote(r); }
        else { $('#syncTag').textContent=(bridge.pomoSave?'待同步':'本地模式'); }
        if(bridge.pomoSubscribe) bridge.pomoSubscribe();
        if(bridge.onPomoChanged) bridge.onPomoChanged((row)=>{ if(row) applyRemote(row); });
      }
    }
    window.addEventListener('beforeunload',()=>{ if(running) settle(); });
    init();
  