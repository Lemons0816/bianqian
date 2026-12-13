# -*- coding: utf-8 -*-
"""便签 App 横屏宣传动画 v4：真实照片合成 + 电影转场 + 高码率"""
import os, math, sys, shutil, subprocess
from PIL import Image, ImageDraw, ImageFont, ImageFilter

OUT = r'C:/Users/Lemons0816/AppData/Local/Temp/bq_promo_v4_frames'
FINAL = r'D:/编程/WorkBuddy/便签/交付物/便签-宣传动画-横屏.mp4'
FFMPEG = r'C:/Users/Lemons0816/.workbuddy/binaries/python/versions/3.13.12/Lib/site-packages/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v9.0.2.exe'
BAND_PHOTO = r'C:/Users/Lemons0816/.vela/sdk/screenshot/Xiaomi-Smart-band-9Pro-2026-11-17-21-05-12.png'
WEB_SHOT = r'C:/Users/Lemons0816/.workbuddy/clipboard-images/clipboard-2026-11-17T13-51-18-530Z-a5d73e02.png'

W,H=1920,1080; FPS=24; DUR=24; TOTAL=FPS*DUR
FB='C:/Windows/Fonts/msyhbd.ttc'; FR='C:/Windows/Fonts/msyh.ttc'
_f={}
def F(s,b=False):
    k=(s,b)
    if k not in _f: _f[k]=ImageFont.truetype(FB if b else FR,s)
    return _f[k]
def cl(x,a=0.,b=1.): return max(a,min(b,x))
def sm(t): t=cl(t); return t*t*(3-2*t)
def sg(t,a,b): return cl((t-a)/(b-a))

WHITE=(248,250,255); MUTED=(134,146,170); GREEN=(64,190,135); BLUE=(56,126,228); TXT=(26,36,54)
TODOS=[('买牛奶','高优先级 · 今天',False),('写周报','中优先级 · 今天',True),
       ('回复邮件','已完成',True),('取快递','低优先级 · 明天',False)]

def make_bg():
    bg=Image.new('RGBA',(W,H),(3,5,10,255))
    g=Image.new('RGBA',(W,H),(0,0,0,0)); d=ImageDraw.Draw(g)
    d.ellipse([180,40,1740,960],fill=(20,48,112,50))
    return Image.alpha_composite(bg,g.filter(ImageFilter.GaussianBlur(200)))
BG=make_bg()

def rr(d,b,r,fill=None,outline=None,width=1): d.rounded_rectangle(b,radius=r,fill=fill,outline=outline,width=width)
def tx(d,x,y,s,sz,c=WHITE,b=False,anchor=None): d.text((x,y),s,font=F(sz,b),fill=c,anchor=anchor)
def ck(d,cx,cy,r,c=WHITE,w=4):
    d.line([(cx-r*.45,cy),(cx-r*.08,cy+r*.38)],fill=c,width=w)
    d.line([(cx-r*.08,cy+r*.38),(cx+r*.5,cy-r*.42)],fill=c,width=w)

# ---------- 真实手环照片 ----------
BAND=Image.open(BAND_PHOTO).convert('RGBA')
# 照片中屏幕区域（量得）
SX1,SY1,SX2,SY2 = 16,188,408,664

def make_band_surface(empty=False):
    """在真实照片的屏幕区域合成 App 界面，保留表壳/表带"""
    im=BAND.copy()
    w,h=SX2-SX1,SY2-SY1
    scr=Image.new('RGBA',(w,h),(0,0,0,0)); d=ImageDraw.Draw(scr)
    d.rounded_rectangle((0,0,w-1,h-1),radius=58,fill=(228,234,244,255))
    pad=14; x1,x2=pad,w-pad
    r=26; hy=52; hx=x1+r+16
    d.ellipse([hx-r,hy-r,hx+r,hy+r],fill=(255,255,255,255))
    for k in range(3): d.line([(hx-9,hy-5+k*8),(hx+9,hy-5+k*8)],fill=(74,82,96,255),width=3)
    tx(d,w//2,hy,'20:26',19,(112,118,130,255),anchor='mm')
    pxx=x2-r-16
    d.ellipse([pxx-r,hy-r,pxx+r,hy+r],fill=(*BLUE,255))
    tx(d,pxx,hy-2,'+',32,WHITE,True,anchor='mm')
    y0=104
    tx(d,x1,y0,'0/0 已完成' if empty else '3/5 已完成',17,(112,120,134,255))
    tx(d,x2,y0,'已同步 · 云端 0 条' if empty else '已同步 · 云端 3 条',15,(*GREEN,255),anchor='ra')
    if empty:
        tx(d,w//2,250,'还没有待办',38,(*TXT,255),True,anchor='mm')
        tx(d,w//2,310,'点右上角 + 添加一条',22,(136,144,158,255),anchor='mm')
    else:
        for i,(n,s,done) in enumerate(TODOS):
            cy=128+i*74
            rr(d,(x1,cy,x2,cy+62),18,fill=(255,255,255,240) if not done else (213,224,238,240))
            r2=13; dcx=x1+r2+14
            d.ellipse([dcx-r2,cy+31-r2,dcx+r2,cy+31+r2],fill=(*GREEN,255) if done else None,
                      outline=(146,154,168,255) if not done else None,width=2)
            if done: ck(d,dcx,cy+31,8,WHITE,2)
            tx(d,dcx+r2+14,cy+12,n,22,(136,144,158,255) if done else (*TXT,255),True)
            tx(d,dcx+r2+14,cy+40,s,15,(126,134,148,255))
    # 圆角遮罩贴回照片
    mask=Image.new('L',(w,h),0); md=ImageDraw.Draw(mask)
    md.rounded_rectangle((0,0,w-1,h-1),radius=58,fill=255)
    im.paste(scr,(SX1,SY1),mask)
    return im

BAND_FULL=make_band_surface(False)
BAND_EMPTY=make_band_surface(True)

def draw_band(c,cx,cy,target_h,empty=False,a=255,sync=True):
    bw,bh=BAND_FULL.size
    nw=int(bw*target_h/bh); nh=target_h
    im=(BAND_EMPTY if empty else BAND_FULL).resize((nw,nh),Image.LANCZOS)
    if a<255:
        im.putalpha(im.getchannel('A').point(lambda v:int(v*a/255)))
    c.alpha_composite(im,(cx-nw//2,cy-nh//2))
    if sync:
        d=ImageDraw.Draw(c); r=11; ox=cx+nw//2-30; oy=cy-nh//2+52
        d.ellipse([ox-r,oy-r,ox+r,oy+r],fill=(*GREEN,255),outline=(255,255,255,255),width=2)
        ck(d,ox,oy,6,WHITE,3)

# ---------- 真实网页截图 ----------
WEB=Image.open(WEB_SHOT).convert('RGBA')
def make_web_filled():
    """在真实网页截图的空白主区合成待办卡片，表现同步后的内容"""
    im=WEB.copy(); d=ImageDraw.Draw(im)
    w,h=im.size
    # 主区：截图里左侧栏约 0-265，主区从 265 起；标题栏约 0-55
    x1,x2=285,w-40
    y0=92
    # 清掉原来"今天还没有待办"提示所在区域（浅色）
    d.rectangle([x1,y0-18,x2,y0+330],fill=(241,243,250,255))
    for i,(n,s,done) in enumerate(TODOS):
        cy=y0+i*76
        rr(d,(x1,cy,x2,cy+62),12,fill=(255,255,255,255),outline=(222,228,240,255),width=2)
        r2=12; dcx=x1+r2+18
        d.ellipse([dcx-r2,cy+31-r2,dcx+r2,cy+31+r2],fill=(*GREEN,255) if done else None,
                  outline=(150,160,176,255) if not done else None,width=2)
        if done: ck(d,dcx,cy+31,7,WHITE,3)
        tx(d,dcx+r2+16,cy+12,n,20,(130,140,156,255) if done else (*TXT,255),True)
        tx(d,dcx+r2+16,cy+38,s,15,(126,136,152,255))
    # 顶部"今天"计数改成 4
    tx(d,150,52,'4',16,(90,110,150,255),True,anchor='mm')
    return im
WEB_FILLED=make_web_filled()

def draw_web(c,box,a=255,filled=True):
    x,y,w,h=box
    src=WEB_FILLED if filled else WEB
    iw,ih=src.size; scale=min(w/iw,h/ih)
    nw,nh=int(iw*scale),int(ih*scale)
    im=src.resize((nw,nh),Image.LANCZOS)
    if a<255: im.putalpha(im.getchannel('A').point(lambda v:int(v*a/255)))
    d=ImageDraw.Draw(c)
    d.rounded_rectangle((x-6,y-6,x+nw+6,y+nh+6),radius=14,fill=(22,26,36,int(210*a/255)))
    c.alpha_composite(im,(x,y))
    d=ImageDraw.Draw(c)
    d.rounded_rectangle((x-1,y-1,x+nw+1,y+nh+1),radius=8,outline=(110,126,156,int(200*a/255)),width=2)

# ---------- 桌面窗口（手绘，高质量） ----------
def draw_desktop(c,box,sync=True,a=255):
    x,y,w,h=box
    L=Image.new('RGBA',(w,h),(0,0,0,0)); d=ImageDraw.Draw(L)
    rr(d,(0,0,w-1,h-1),16,fill=(23,27,38,a),outline=(70,80,102,a),width=2)
    rr(d,(0,0,w-1,54),16,fill=(31,36,49,a)); d.rectangle([0,36,w-1,54],fill=(31,36,49,a))
    for i,col in enumerate([(228,96,92),(234,182,82),(92,192,118)]):
        d.ellipse([18+i*24,18,30+i*24,30],fill=col)
    tx(d,w//2,27,'待办清单',20,WHITE,True,anchor='mm')
    for i,n in enumerate(['清单','便签']):
        bx=16+i*72; rr(d,(bx,62,bx+64,92),8,fill=(50,58,78,a) if i==0 else None)
        tx(d,bx+32,77,n,15,WHITE if i==0 else MUTED,i==0,anchor='mm')
    tx(d,w-130,77,'3/5',15,MUTED,anchor='mm')
    d.ellipse([w-100,66,w-86,80],fill=GREEN if sync else (90,96,110))
    tx(d,w-54,77,'⚙',18,MUTED,anchor='mm')
    rr(d,(16,104,w-16,109),3,fill=(46,52,66,a)); rr(d,(16,104,16+int((w-32)*.6),109),3,fill=GREEN)
    for i,(n,s,done) in enumerate(TODOS):
        cy=122+i*72
        if cy+58>h-56: break
        rr(d,(16,cy,w-16,cy+56),11,fill=(36,41,54,a))
        d.line([(21,cy+11),(21,cy+45)],fill=(88,158,242) if i%2==0 else (240,164,32),width=4)
        d.ellipse([40,cy+16,62,cy+38],fill=GREEN if done else None,outline=GREEN if done else (88,96,114),width=2)
        if done: ck(d,51,cy+27,7,WHITE,3)
        tx(d,76,cy+11,n,17,(126,134,150) if done else WHITE,True)
        tx(d,76,cy+34,s,13,MUTED)
    rr(d,(16,h-54,w-16,h-14),10,fill=(30,35,47,a),outline=(54,62,82,a))
    tx(d,30,h-38,'添加一项，回车确认',15,(104,112,130))
    c.alpha_composite(L,(x,y))

# ---------- 同步 ----------
def draw_sync(c,nodes,t,done=False):
    d=ImageDraw.Draw(c); ox,oy=W//2,828
    for px,py in nodes:
        for k in range(72):
            a,b=k/72,(k+.5)/72
            d.line([(px+(ox-px)*a,py+(oy-py)*a),(px+(ox-px)*b,py+(oy-py)*b)],fill=(56,86,136),width=2)
        q=(t*.5)%1; a,b=max(0,q-.13),min(1,q+.02)
        d.line([(px+(ox-px)*a,py+(oy-py)*a),(px+(ox-px)*b,py+(oy-py)*b)],fill=(126,200,255,255),width=8)
        d.line([(px+(ox-px)*a,py+(oy-py)*a),(px+(ox-px)*b,py+(oy-py)*b)],fill=(242,250,255,255),width=2)
    for i in range(3):
        q=(t*.45+i/3)%1; r=50+q*76; d.ellipse([ox-r,oy-r,ox+r,oy+r],outline=(96,198,150,int(92*(1-q))),width=3)
    col=(28,98,72) if done else (24,70,128)
    d.ellipse([ox-54,oy-54,ox+54,oy+54],fill=(*col,255),outline=(152,222,192,255),width=3)
    if done: ck(d,ox,oy,26,WHITE,7)
    else:
        d.ellipse([ox-22,oy-12,ox+2,oy+12],fill=(240,248,255,255))
        d.ellipse([ox-8,oy-22,ox+20,oy+6],fill=(240,248,255,255))
        d.ellipse([ox+8,oy-10,ox+28,oy+10],fill=(240,248,255,255))
        d.rounded_rectangle([ox-22,oy-4,ox+28,oy+12],radius=8,fill=(240,248,255,255))

SCENES=[(0,5,'intro','便签 · 待办清单','一个账号，三端同步'),
        (5,11,'desktop','电脑端','清单 / 便签，完整的待办管理'),
        (11,17,'web','网页端','打开浏览器，与手环、电脑共用同一份清单'),
        (17,24,'sync','三端实时同步','手环记下的每一条，立刻出现在电脑和网页')]
_cur=[0]

def head(c,t1,t2,a=255):
    d=ImageDraw.Draw(c)
    d.text((W//2,58),t1,font=F(68,True),fill=(255,255,255,a),anchor='mm')
    d.text((W//2,132),t2,font=F(27),fill=(160,182,222,a),anchor='mm')
    d.line([(W//2-76,174),(W//2+76,174)],fill=(82,144,234,a),width=4)
def foot(c,t,a=255):
    d=ImageDraw.Draw(c)
    d.rounded_rectangle([580,976,1340,1038],radius=30,fill=(18,23,34,int(228*a/255)))
    d.text((W//2,1007),t,font=F(27),fill=(216,228,246,a),anchor='mm')

_last=[None]
def render(idx):
    t=idx/FPS; si=0
    for i,(a,b,*_) in enumerate(SCENES):
        if a<=t<b: si=i; break
    else: si=len(SCENES)-1
    _cur[0]=si
    a,b,kind,t1,t2=SCENES[si]; p=cl((t-a)/(b-a)); c=BG.copy()

    # ---- 滑动+缩放转场（前 0.7s） ----
    if si>0 and t<a+0.7:
        k=sm(sg(t,a,a+0.7))
        prev=_last[0]
        if prev is not None:
            # 上一镜头向左滑出并缩小，新镜头从右滑入
            c=Image.blend(prev,c,k)
            dx=int((1-k)*160)
            if dx:
                shifted=Image.new('RGBA',(W,H),(3,5,10,255))
                shifted.alpha_composite(c.convert('RGBA'),(dx,0))
                c=shifted.convert('RGB')

    if kind=='intro':
        ap=sm(sg(p,0,.4))
        draw_desktop(c,(105,315,650,430),sync=True,a=int(255*ap))
        draw_web(c,(1165,315,650,430),a=int(255*ap))
        draw_band(c,960,545,470,a=int(255*sm(sg(p,.15,.5))))
        if p>.45: draw_sync(c,[(440,545),(1480,545)],t,done=p>.86)
        head(c,t1,t2,int(255*sm(sg(p,.1,.45))))
        foot(c,'手环 · 电脑 · 网页',int(255*sm(sg(p,.35,.65))))

    elif kind=='desktop':
        draw_band(c,195,545,470)
        draw_desktop(c,(510,260,890,600),sync=True)
        draw_web(c,(1510,330,330,450),a=200)
        draw_sync(c,[(195,545),(1510,560)],t,done=p>.72)
        head(c,t1,t2); foot(c,'清单 / 便签 / 优先级 / 截止日期')

    elif kind=='web':
        draw_band(c,195,545,470)
        draw_web(c,(500,265,920,600))
        draw_desktop(c,(1520,330,320,450),sync=True,a=200)
        draw_sync(c,[(195,545),(1520,560)],t,done=p>.72)
        head(c,t1,t2); foot(c,'左侧导航 / 智能清单 / 番茄钟 / 日历 / 便签')

    else:
        draw_band(c,210,535,450)
        draw_desktop(c,(600,280,700,560),sync=True)
        draw_web(c,(1430,280,470,560))
        draw_sync(c,[(210,535),(950,560),(1665,560)],t,done=p>.42)
        head(c,t1,t2); foot(c,'同一份数据 · 实时同步 · 离线也能记')

    _last[0]=c.copy()
    return c

def main():
    if os.path.exists(OUT): shutil.rmtree(OUT)
    os.makedirs(OUT)
    if '--preview' in sys.argv:
        for i in [70,160,350,520]: render(i).save(os.path.join(OUT,'p%04d.png'%i))
        import glob
        fs=sorted(glob.glob(os.path.join(OUT,'p*.png')))
        sh=Image.new('RGB',(1920,1080))
        for i,f in enumerate(fs): sh.paste(Image.open(f).resize((960,540)),((i%2)*960,(i//2)*540))
        sh.save(r'C:/Users/Lemons0816/AppData/Local/Temp/promo_v4_preview.png')
        print('preview ready'); return
    print('generating v4...',flush=True)
    for i in range(TOTAL):
        render(i).save(os.path.join(OUT,'f%04d.png'%i))
        if i%120==0: print(i,'/',TOTAL,flush=True)
    print('encoding...',flush=True)
    subprocess.run([FFMPEG,'-y','-hide_banner','-loglevel','error','-framerate',str(FPS),
        '-i',os.path.join(OUT,'f%04d.png'),'-c:v','libx264','-preset','slow','-crf','16',
        '-pix_fmt','yuv420p','-movflags','+faststart',FINAL],check=True)
    print('DONE',os.path.getsize(FINAL),flush=True)

if __name__=='__main__': main()
