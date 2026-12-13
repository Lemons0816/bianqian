# -*- coding: utf-8 -*-
"""便签 App 宣传动画：逐帧绘制手环界面 + ffmpeg 合成 MP4"""
import os, math, shutil, subprocess
from PIL import Image, ImageDraw, ImageFont, ImageFilter

# ---------- 配置 ----------
OUT = r'C:/Users/Lemons0816/AppData/Local/Temp/bq_promo_frames'
FINAL = r'D:/编程/WorkBuddy/便签/便签-宣传动画.mp4'
FFMPEG = r'C:/Users/Lemons0816/.workbuddy/binaries/python/versions/3.13.12/Lib/site-packages/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v9.0.2.exe'
ICON_PATH = r'D:/编程/WorkBuddy/便签/vela-bianqian/便签/src/assets/icon.png'

W, H = 1080, 1920
FPS = 20
DURATION = 24
TOTAL = FPS * DURATION

SW, SH = 336, 480
S = 2
DW, DH = SW * S, SH * S
WX = (W - DW) // 2
WY = 430

FB = 'C:/Windows/Fonts/msyhbd.ttc'
FR = 'C:/Windows/Fonts/msyh.ttc'
_fc = {}
def F(sz, bold=False):
    k = (sz, bold)
    if k not in _fc:
        _fc[k] = ImageFont.truetype(FB if bold else FR, sz)
    return _fc[k]

def sc(v): return int(round(v * S))
def clamp(x, a=0.0, b=1.0): return max(a, min(b, x))
def smooth(t):
    t = clamp(t)
    return t * t * (3 - 2 * t)
def seg(t, a, b): return clamp((t - a) / (b - a))

WHITE = (255, 255, 255)
GRAY = (140, 148, 162)
GREEN = (69, 201, 141)
BLUE = (47, 111, 208)
CARD = (28, 28, 28)

ICON = Image.open(ICON_PATH).convert('RGBA')

# ---------- 背景（预生成） ----------
def make_bg():
    bg = Image.new('RGBA', (W, H), (7, 9, 15, 255))
    d = ImageDraw.Draw(bg)
    for y in range(H):
        v = int(16 * (1 - y / H))
        d.line([(0, y), (W, y)], fill=(8 + v // 2, 10 + v, 17 + 2 * v, 255))
    glow = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([W // 2 - 420, 260, W // 2 + 420, 1180], fill=(36, 76, 150, 72))
    glow = glow.filter(ImageFilter.GaussianBlur(130))
    bg = Image.alpha_composite(bg, glow)
    # 底部渐暗
    fade = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    fd = ImageDraw.Draw(fade)
    for y in range(1300, H):
        a = int(200 * (y - 1300) / (H - 1300))
        fd.line([(0, y), (W, y)], fill=(5, 6, 10, a))
    return Image.alpha_composite(bg, fade)

BG = make_bg()

# ---------- 绘制工具 ----------
def rr(d, box, radius, fill=None, outline=None, width=1):
    d.rounded_rectangle([sc(box[0]), sc(box[1]), sc(box[2]), sc(box[3])],
                        radius=sc(radius), fill=fill, outline=outline, width=sc(width))

def txt(d, x, y, s, sz, color=WHITE, bold=False, anchor=None):
    d.text((sc(x), sc(y)), s, font=F(sc(sz), bold), fill=color, anchor=anchor)

def circle(d, cx, cy, r, fill=None, outline=None, width=1):
    d.ellipse([sc(cx - r), sc(cy - r), sc(cx + r), sc(cy + r)],
              fill=fill, outline=outline, width=sc(width))

def checkmark(d, cx, cy, r, color=WHITE, width=3):
    """用线条画勾，避免 ✓ 字符在字体里显示为方框"""
    w = sc(width)
    d.line([(sc(cx - r * 0.45), sc(cy)), (sc(cx - r * 0.1), sc(cy + r * 0.38))], fill=color, width=w)
    d.line([(sc(cx - r * 0.1), sc(cy + r * 0.38)), (sc(cx + r * 0.5), sc(cy - r * 0.4))], fill=color, width=w)

def new_screen():
    return Image.new('RGBA', (DW, DH), (0, 0, 0, 255))

def topbar(d, title, clock='20:08', mode='normal'):
    # mode: normal / plus / check
    circle(d, 42, 42, 27, fill=(28, 28, 28))
    txt(d, 42, 43, '‹', 31, WHITE, anchor='mm')
    txt(d, 168, 20, clock, 17, (138, 138, 138), anchor='mm')
    txt(d, 168, 48, title, 26, WHITE, True, anchor='mm')
    if mode == 'plus':
        circle(d, 294, 42, 27, fill=BLUE)
        txt(d, 294, 43, '+', 32, WHITE, True, anchor='mm')
    elif mode == 'check':
        circle(d, 294, 42, 27, fill=BLUE)
        checkmark(d, 294, 43, 16, WHITE, 4)
    else:
        circle(d, 294, 42, 27, fill=(28, 28, 28))

def paste_screen(canvas, screen):
    mask = Image.new('L', (DW, DH), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([0, 0, DW - 1, DH - 1], radius=sc(56), fill=255)
    canvas.paste(screen, (WX, WY), mask)

def draw_watch(canvas):
    d = ImageDraw.Draw(canvas)
    pad = 26
    box = [WX - pad, WY - pad, WX + DW + pad, WY + DH + pad]
    d.rounded_rectangle(box, radius=sc(88), fill=(40, 42, 48))
    box2 = [box[0] + 5, box[1] + 5, box[2] - 5, box[3] - 5]
    d.rounded_rectangle(box2, radius=sc(83), outline=(82, 85, 95), width=sc(3))
    d.rounded_rectangle([WX, WY, WX + DW, WY + DH], radius=sc(56), fill=(0, 0, 0))

# ---------- 各场景屏幕 ----------
def screen_appgrid(p):
    im = new_screen(); d = ImageDraw.Draw(im)
    txt(d, 168, 20, '20:08', 17, (138, 138, 138), anchor='mm')
    txt(d, 168, 48, '应用', 26, WHITE, True, anchor='mm')
    circle(d, 42, 42, 27, fill=(28, 28, 28))
    txt(d, 42, 43, '‹', 31, WHITE, anchor='mm')
    labels = ['时钟', '运动', '天气', '音乐', '便签', '闹钟', '计算', '设置', '心率', '钱包', '指南', '更多']
    colors = [(60, 90, 150), (210, 100, 80), (70, 150, 210), (150, 90, 200),
              BLUE, (80, 160, 120), (120, 120, 130), (90, 90, 100),
              (200, 90, 110), (80, 170, 170), (110, 140, 90), (100, 100, 110)]
    for i, lab in enumerate(labels):
        cx = 48 + (i % 4) * 80
        cy = 130 + (i // 4) * 92
        pulse = 0
        if i == 4:
            pulse = math.sin(clamp(p) * math.pi) * 5
        r = 27 + pulse
        if i == 4:
            # 图标放大显示
            size = sc(int(r * 2))
            ic = ICON.resize((size, size), Image.LANCZOS)
            im.alpha_composite(ic, (sc(cx - r), sc(cy - r)))
            if p > 0.3:
                circle(d, cx, cy, r + 6 + 8 * clamp((p - 0.3) / 0.7),
                       outline=(120, 170, 255, max(0, int(200 * (1 - (p - 0.3) / 0.7)))), width=2)
        else:
            circle(d, cx, cy, r, fill=colors[i])
        txt(d, cx, cy + 40, lab, 13, (170, 170, 180), anchor='mm')
    return im

def screen_todos(p):
    im = new_screen(); d = ImageDraw.Draw(im)
    im.paste((8, 9, 12, 255), (0, 0, DW, DH))
    topbar(d, '待办清单', mode='plus')
    txt(d, 20, 82, '3/5 已完成', 15, (154, 163, 178))
    txt(d, 316, 82, '已同步', 14, GREEN, anchor='ra')
    todos = [
        ('买牛奶', '高优先级', (240, 114, 114), False),
        ('写周报', '今天 · 中优先级', (245, 166, 35), False),
        ('回复邮件', '已完成', (90, 162, 245), True),
        ('取快递', '明天 · 低优先级', (90, 162, 245), False),
    ]
    for i, (name, sub, col, done) in enumerate(todos):
        y = 108 + i * 90
        rr(d, (14, y, 322, y + 80), 20, fill=CARD)
        d.rounded_rectangle([sc(14), sc(y + 14), sc(19), sc(y + 66)], radius=sc(3), fill=col)
        checked = done or (i == 0 and p > 0.55)
        circle(d, 52, y + 40, 17, fill=GREEN if checked else (27, 32, 41),
               outline=GREEN if checked else (74, 82, 98), width=2)
        if checked:
            checkmark(d, 52, y + 40, 11, WHITE, 3)
        txt(d, 84, y + 22, name, 20, (107, 114, 128) if checked else WHITE, True)
        txt(d, 84, y + 52, sub, 14, (125, 134, 149))
        txt(d, 300, y + 40, '×', 19, (195, 202, 214), anchor='mm')
    return im

def screen_bind(p):
    im = new_screen(); d = ImageDraw.Draw(im)
    im.paste((8, 9, 12, 255), (0, 0, DW, DH))
    topbar(d, '云端账号')
    txt(d, 18, 92, '1. 手机/电脑打开便签网页并登录', 15, (121, 131, 146))
    txt(d, 18, 116, '2. 点「绑定手环」，获取 8 位码', 15, (121, 131, 146))
    txt(d, 18, 140, '3. 在下方输入该码，点确定', 15, (121, 131, 146))
    rr(d, (14, 166, 322, 214), 12, fill=(14, 17, 23), outline=(35, 42, 54), width=1)
    code = '8 2 6 4 1 9 3 7'
    full = code if p > 0.75 else ' '.join(code.split()[:max(0, int(p / 0.75 * 8))] + ['_'] * max(0, 8 - int(p / 0.75 * 8)))
    txt(d, 168, 190, full, 24, (122, 165, 245), True, anchor='mm')
    keys = ['1','2','3','4','5','6','7','8','9','←','0','确定']
    for i, k in enumerate(keys):
        cx = 52 + (i % 3) * 116
        cy = 268 + (i // 3) * 56
        rr(d, (cx - 45, cy - 22, cx + 45, cy + 22), 13,
           fill=BLUE if k == '确定' else (22, 27, 36))
        txt(d, cx, cy, k, 18, WHITE, True, anchor='mm')
    if p > 0.78:
        a = int(235 * clamp((p - 0.78) / 0.22))
        ov = Image.new('RGBA', (DW, DH), (0, 0, 0, 0))
        od = ImageDraw.Draw(ov)
        od.rectangle([0, 0, DW, DH], fill=(0, 0, 0, a))
        circle(od, 168, 200, 46, fill=GREEN)
        checkmark(od, 168, 202, 26, WHITE, 6)
        od.text((sc(168), sc(285)), '绑定成功', font=F(sc(28), True), fill=WHITE, anchor='mm')
        od.text((sc(168), sc(325)), '已连接云端账号', font=F(sc(17)), fill=GRAY, anchor='mm')
        im = Image.alpha_composite(im, ov)
    return im

def screen_notes(p):
    im = new_screen(); d = ImageDraw.Draw(im)
    im.paste((8, 9, 12, 255), (0, 0, DW, DH))
    topbar(d, '新建便签', mode='check')
    txt(d, 18, 92, '内容', 16, GRAY)
    rr(d, (14, 116, 322, 200), 20, fill=(28, 28, 28), outline=(35, 42, 54), width=2)
    full = '明天下午三点开会，带上季度报告'
    shown = full[:max(0, int(p / 0.7 * len(full)))]
    txt(d, 28, 134, shown or '写点什么…', 21, WHITE if shown else (152, 162, 179))
    if int(p * 8) % 2 == 0 and p < 0.7:
        txt(d, 28 + sc(len(shown)) * 21 // sc(21), 134, '|', 21, BLUE)
    # 键盘
    rows = [list('QWERTYUIOP'), list('ASDFGHJKL'), list('ZXCVBNM')]
    for ri, row in enumerate(rows):
        for ci, ch in enumerate(row):
            cx = 30 + ci * 31
            cy = 262 + ri * 68
            circle(d, cx, cy, 15, fill=(28, 28, 28))
            txt(d, cx, cy, ch, 18, WHITE, True, anchor='mm')
    if p > 0.75:
        a = int(220 * clamp((p - 0.75) / 0.25))
        ov = Image.new('RGBA', (DW, DH), (0, 0, 0, 0))
        od = ImageDraw.Draw(ov)
        od.rectangle([0, 0, DW, DH], fill=(0, 0, 0, a))
        circle(od, 168, 190, 44, fill=GREEN)
        checkmark(od, 168, 192, 25, WHITE, 6)
        od.text((sc(168), sc(272)), '已保存到云端', font=F(sc(26), True), fill=WHITE, anchor='mm')
        od.text((sc(168), sc(312)), '手机和网页随时查看', font=F(sc(17)), fill=GRAY, anchor='mm')
        im = Image.alpha_composite(im, ov)
    return im

def screen_outro(p):
    im = new_screen(); d = ImageDraw.Draw(im)
    im.paste((6, 8, 14, 255), (0, 0, DW, DH))
    a = smooth(seg(p, 0, 0.3))
    size = sc(int(96 + 12 * smooth(seg(p, 0, 0.5))))
    ic = ICON.resize((size, size), Image.LANCZOS)
    im.alpha_composite(ic, (sc(168) - size // 2, sc(150) - size // 2))
    txt(d, 168, 250, '便签 · 待办清单', 30, WHITE, True, anchor='mm')
    txt(d, 168, 300, '手环上的三端同步便签', 18, (150, 170, 210), anchor='mm')
    lines = ['抬手即看的待办清单', '随时记录的便签', '网页 / 手机 / 手环同步']
    for i, line in enumerate(lines):
        yy = 370 + i * 42
        circle(d, 58, yy + 10, 5, fill=GREEN)
        txt(d, 78, yy, line, 18, (215, 222, 235))
    return im

SCENES = [
    (0.0, 4.5, screen_appgrid,  '应用图标与入口', '从手环应用列表，一键进入便签'),
    (4.5, 9.5, screen_todos,   '待办清单', '抬手即看，随时勾选，状态实时同步'),
    (9.5, 14.5, screen_bind,   '绑定与同步', '8 位码绑定云端账号，离线记录自动补传'),
    (14.5, 19.5, screen_notes, '便签记录', '手环上随手记，三端随时查看'),
    (19.5, 24.0, screen_outro, '便签 · 待办清单', '让待办与灵感，跟手而行'),
]
XF = 0.3

def caption(canvas, title, desc, alpha=1.0):
    if alpha <= 0.01: return
    layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle([100, 1490, 980, 1660], radius=32, fill=(20, 24, 34, int(215 * alpha)))
    d.text((W // 2, 1535), title, font=F(58, True), fill=(255, 255, 255, int(255 * alpha)), anchor='mm')
    d.text((W // 2, 1610), desc, font=F(30), fill=(160, 180, 215, int(255 * alpha)), anchor='mm')
    # 进度点
    for i in range(len(SCENES)):
        cx = W // 2 + (i - (len(SCENES) - 1) / 2) * 34
        col = (90, 160, 255, int(255 * alpha)) if i == _cur_scene[0] else (90, 95, 110, int(180 * alpha))
        d.ellipse([cx - 6, 1712, cx + 6, 1724], fill=col)
    canvas.alpha_composite(layer)

_cur_scene = [0]

def render_frame(idx):
    t = idx / FPS
    # 找场景
    si = 0
    for i, (a, b, _, _, _) in enumerate(SCENES):
        if a <= t < b:
            si = i
            break
    else:
        si = len(SCENES) - 1
    _cur_scene[0] = si
    a, b, fn, title, desc = SCENES[si]
    p = clamp((t - a) / (b - a))
    screen = fn(p)
    # 交叉淡化上一场景尾帧
    if t < a + XF and si > 0:
        pa, pb, pfn, _, _ = SCENES[si - 1]
        prev = pfn(1.0)
        k = smooth(seg(t, a, a + XF))
        screen = Image.blend(prev, screen, k)
    canvas = BG.copy()
    draw_watch(canvas)
    paste_screen(canvas, screen)
    # 标题区
    cap_a = smooth(seg(t, a, a + 0.5))
    if t > b - 0.5:
        cap_a = min(cap_a, smooth((b - t) / 0.5))
    caption(canvas, title, desc, cap_a)
    return canvas.convert('RGB')

def main():
    if os.path.exists(OUT): shutil.rmtree(OUT)
    os.makedirs(OUT)
    print('generating frames...', flush=True)
    for i in range(TOTAL):
        render_frame(i).save(os.path.join(OUT, 'f%04d.png' % i))
        if i % 100 == 0: print(' frame', i, '/', TOTAL, flush=True)
    print('encoding...', flush=True)
    cmd = [FFMPEG, '-y', '-hide_banner', '-loglevel', 'error',
           '-framerate', str(FPS), '-i', os.path.join(OUT, 'f%04d.png'),
           '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
           '-pix_fmt', 'yuv420p', '-movflags', '+faststart', FINAL]
    subprocess.run(cmd, check=True)
    print('DONE', FINAL, os.path.getsize(FINAL), flush=True)

if __name__ == '__main__':
    main()
