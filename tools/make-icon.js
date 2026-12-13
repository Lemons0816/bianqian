'use strict';
/* 生成 assets/icon.png (应用图标) 与 assets/tray.png (托盘图标)
 * 纯 Node 实现，无第三方依赖。
 * 设计：黄色便签纸 + 顶部红图钉（钉在桌面）+ 绿勾清单 —— 一眼是"便签"，不像安装程序。
 */

const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const SS = 4; // 超采样倍数

/* ---------------- PNG 编码 ---------------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodePNG(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  let o = 0;
  for (let y = 0; y < h; y++) {
    raw[o++] = 0;
    rgba.copy(raw, o, y * w * 4, (y + 1) * w * 4);
    o += w * 4;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/* ---------------- 画布 ---------------- */
function canvas(n) {
  return { n, d: new Float64Array(n * n * 4) };
}
function blend(c, x, y, col) {
  x = Math.floor(x); y = Math.floor(y);
  if (x < 0 || y < 0 || x >= c.n || y >= c.n) return;
  const i = (y * c.n + x) * 4;
  const sa = col[3];
  const da = c.d[i + 3];
  const oa = sa + da * (1 - sa);
  if (oa <= 0) { c.d[i] = c.d[i + 1] = c.d[i + 2] = c.d[i + 3] = 0; return; }
  c.d[i] = (col[0] * sa + c.d[i] * da * (1 - sa)) / oa;
  c.d[i + 1] = (col[1] * sa + c.d[i + 1] * da * (1 - sa)) / oa;
  c.d[i + 2] = (col[2] * sa + c.d[i + 2] * da * (1 - sa)) / oa;
  c.d[i + 3] = oa;
}
function rect(c, x0, y0, x1, y1, col) {
  for (let y = Math.round(y0); y < Math.round(y1); y++)
    for (let x = Math.round(x0); x < Math.round(x1); x++) blend(c, x, y, col);
}
function roundRect(c, x0, y0, x1, y1, r, col) {
  for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
    for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
      const cx = Math.min(Math.max(x + 0.5, x0 + r), x1 - r);
      const cy = Math.min(Math.max(y + 0.5, y0 + r), y1 - r);
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r * r) blend(c, x, y, col);
    }
  }
}
function circle(c, cx, cy, r, col) {
  for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++)
    for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r * r) blend(c, x, y, col);
    }
}
function line(c, x0, y0, x1, y1, w, col) {
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2) + 1;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    circle(c, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, w / 2, col);
  }
}
/** 空心圆角方框：外框 col，内部填回 fill */
function strokeBox(c, x0, y0, x1, y1, r, w, col, fill) {
  roundRect(c, x0, y0, x1, y1, r, col);
  roundRect(c, x0 + w, y0 + w, x1 - w, y1 - w, Math.max(0, r - w), fill);
}

/* ---------------- 配色 ---------------- */
const EDGE  = [0.85, 0.64, 0.05, 1];   // 便签描边 深黄
const BODY  = [1.00, 0.87, 0.30, 1];   // 便签纸   黄
const INK   = [0.33, 0.26, 0.06, 0.50];// 文字线
const GREEN = [0.16, 0.74, 0.37, 1];   // 绿勾
const PIN   = [0.92, 0.26, 0.26, 1];   // 图钉头 红
const PINHL = [1.00, 0.66, 0.66, 1];   // 图钉高光
const GREY  = [0.52, 0.52, 0.58, 1];   // 针

/* ---------------- 绘制 ---------------- */
function drawNote(c, N, simple) {
  const P = v => v * N;

  // 柔和落影，营造"浮在桌面"的便签感
  roundRect(c, P(0.115), P(0.135), P(0.895), P(0.925), P(0.10), [0, 0, 0, 0.20]);
  // 便签主体
  roundRect(c, P(0.10), P(0.10), P(0.88), P(0.90), P(0.10), EDGE);
  roundRect(c, P(0.13), P(0.13), P(0.85), P(0.87), P(0.08), BODY);

  if (simple) {
    // 托盘用简化版：一个大绿勾
    const cx = P(0.50), cy = P(0.52), s = P(0.21);
    line(c, cx - s * 0.5, cy, cx - s * 0.08, cy + s * 0.42, P(0.075), GREEN);
    line(c, cx - s * 0.08, cy + s * 0.42, cx + s * 0.55, cy - s * 0.52, P(0.075), GREEN);
    return;
  }

  // 顶部图钉（钉在桌面）
  line(c, P(0.49), P(0.205), P(0.49), P(0.30), P(0.028), GREY);
  circle(c, P(0.49), P(0.195), P(0.072), PIN);
  circle(c, P(0.475), P(0.18), P(0.026), PINHL);

  // 三行待办清单
  const rows = [0.47, 0.63, 0.79];
  for (let i = 0; i < 3; i++) {
    const y = rows[i];
    strokeBox(c, P(0.25), P(y - 0.032), P(0.37), P(y + 0.032), P(0.02), P(0.018), [0.30, 0.24, 0.05, 0.9], BODY);
    rect(c, P(0.43), P(y - 0.012), P(0.78), P(y + 0.012), INK);
  }
  // 前两行打勾
  for (const y of [0.47, 0.63]) {
    line(c, P(0.282), P(y - 0.002), P(0.31), P(y + 0.028), P(0.022), GREEN);
    line(c, P(0.31), P(y + 0.028), P(0.352), P(y - 0.04), P(0.022), GREEN);
  }
}

function draw(size, simple) {
  const N = size * SS;
  const c = canvas(N);
  drawNote(c, N, simple);
  return downsample(c, size);
}

function downsample(c, size) {
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < SS; j++)
        for (let i = 0; i < SS; i++) {
          const k = ((y * SS + j) * c.n + (x * SS + i)) * 4;
          const al = c.d[k + 3];
          r += c.d[k] * al; g += c.d[k + 1] * al; b += c.d[k + 2] * al; a += al;
        }
      const o = (y * size + x) * 4;
      if (a > 0) { r /= a; g /= a; b /= a; }
      out[o] = Math.round(Math.min(1, r) * 255);
      out[o + 1] = Math.round(Math.min(1, g) * 255);
      out[o + 2] = Math.round(Math.min(1, b) * 255);
      out[o + 3] = Math.round(Math.min(1, a / (SS * SS)) * 255);
    }
  }
  return out;
}

const dir = path.join(__dirname, '..', 'assets');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'icon.png'), encodePNG(256, 256, draw(256, false)));
fs.writeFileSync(path.join(dir, 'tray.png'), encodePNG(64, 64, draw(64, true)));
console.log('已生成 assets/icon.png (256x256, 便签+图钉+绿勾) 与 assets/tray.png (64x64, 便签+绿勾)');
