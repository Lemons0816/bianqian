'use strict';
/* 独立截屏脚本：捕获当前屏幕到 tools/live.png */
const { app, desktopCapturer } = require('electron');
const fs = require('fs');
const path = require('path');

app.whenReady().then(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(Number(process.env.SHOT_DELAY || 3000));
  const srcs = await desktopCapturer.getSources({
    types: ['screen'], thumbnailSize: { width: 1920, height: 1080 }
  });
  if (!srcs.length) { console.error('no screen'); app.quit(); return; }
  const out = path.join(__dirname, process.env.SHOT_NAME || 'live.png');
  fs.writeFileSync(out, srcs[0].thumbnail.toPNG());
  console.log('[shot] saved ' + out);
  app.quit();
});
