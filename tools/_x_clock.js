
    const api = window.api || {};
    const $ = (s) => document.querySelector(s);
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    const WEEK = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];

    function tick() {
      const d = new Date();
      $('#hm').textContent = pad(d.getHours()) + ':' + pad(d.getMinutes());
      $('#sec').textContent = ':' + pad(d.getSeconds());
      $('#date').innerHTML = d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日'
        + '<span class="week">' + WEEK[d.getDay()] + '</span>';
    }
    tick();
    // 对齐到整秒刷新，秒数跳变更准
    setTimeout(() => { tick(); setInterval(tick, 1000); }, 1000 - (Date.now() % 1000));

    $('#min').onclick = () => api.clockWin && api.clockWin('min');
    $('#close').onclick = () => api.clockWin && api.clockWin('close');
    $('#top').onclick = () => api.clockWin && api.clockWin('top');
    if (api.onClockTop) api.onClockTop((on) => $('#top').classList.toggle('on', !!on));
    // 初始状态：桌面时钟默认置顶
    $('#top').classList.add('on');
  