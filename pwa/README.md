# 便签 · 网页 / PWA（iPhone / 安卓通用）

一个纯前端的待办网页，与 **电脑便签（1.1.3+）** 和 **小米手环 9 Pro（Vela 应用）** 共用同一个 Supabase 账号，三端实时同步同一份清单。

- 在手机上添加 / 勾选 / 删除待办 → 电脑和手环秒级更新（Realtime）。
- 不依赖手机系统：安卓、iPhone 的 Safari 都能用，都能「添加到主屏幕」变成 App。
- 离线可用：Service Worker 缓存了界面，断网也能看、下次联网自动同步。

## 文件结构
```
pwa/
├─ index.html          主界面（含登录视图）
├─ styles.css          iOS 风格样式
├─ app.js              逻辑：登录 / 拉取 / 增删改 / Realtime 同步
├─ config.js           Supabase 连接（URL + 发布密钥 + 默认邮箱）
├─ manifest.webmanifest PWA 配置（可添加到主屏幕）
├─ sw.js               Service Worker（离线缓存）
├─ vendor/supabase.js  supabase-js 浏览器包（已本地化，离线可用）
├─ icon-192.png / icon-512.png  图标
└─ README.md
```

## 本地运行（调试）
PWA 必须在 http(s) 下运行（不能直接双击 html，`file://` 下 Service Worker 不工作）：

```powershell
cd D:\编程\WorkBuddy\便签\pwa
python -m http.server 8080
# 浏览器打开 http://localhost:8080
```

手机和电脑同一局域网时，手机访问 `http://<电脑局域网IP>:8080` 即可测试（iPhone 添加主屏幕需在 https 或 localhost，局域网 IP 添加主屏幕可能受限，详见下）。

## 在 iPhone 上「添加到主屏幕」
1. 把 `pwa/` 部署到一个 **https** 地址（见下方部署）。
2. iPhone 打开该地址 → Safari 底部「分享」→「添加到主屏幕」→ 取名「便签」。
3. 主屏出现图标，点开就是全屏 App，首次输入共享账号密码（与电脑/手环同一个），之后自动登录。
4. 之后在手机上勾选「已完成」，电脑便签（小云朵变绿时）和手环会同步更新。

> 注意：iOS 要求 PWA 必须部署在 https 才能正常「添加到主屏幕」并后台刷新。本地 `localhost` 可以，`http://局域网IP` 不行。

## 部署（任选其一）
- **GitHub Pages**：把 `pwa/` 内容推到仓库，Settings → Pages 选分支根目录，几分钟后得到 `https://<你>.github.io/<仓库>/`。
- **WorkBuddy 云 / Vercel / Netlify**：上传 `pwa/` 整个文件夹作为静态站点即可。
- **任意静态托管**：只要能访问 https 就行。

部署后记得把 `config.js` 里的 `SUPABASE_URL` / `SUPABASE_ANON_KEY`（已是公开安全的发布密钥）确认与你项目一致。

## 安全说明
- 前端只内置 **发布密钥（anon / publishable key）**，这是设计为可公开的，靠 Supabase 的 RLS（行级权限）保证「只能读写自己的数据」。
- **密码不写进前端**：首次打开由你输入一次，登录态缓存在浏览器 `localStorage`，刷新/重开不丢，不泄露给第三方。
- 想换共享账号？登出后重新输入即可。

## 已知限制
- Supabase 架在境外 AWS，中国大陆访问可能偏慢或偶发超时（表现为小圆点变红）。这是网络环境，非代码问题；数据最终会一致。
- 手环真机安装 Vela 应用目前需走小米商务对接（见 `vela-bianqian/README.md`）。

## 数据模型（与 PC / 手环一致）
表 `public.todos`：
| 字段 | 类型 | 说明 |
|---|---|---|
| id | uuid | 主键（三端都用 `crypto.randomUUID()`） |
| user_id | uuid | 登录用户 id，RLS 限制只能看自己的 |
| text | text | 待办内容 |
| done | boolean | 是否完成 |
| position | integer | 排序 |
| device_source | text | 来源标记（web-pwa / windows-pc / vela-band） |
| updated_at | timestamptz | 自动维护 |
