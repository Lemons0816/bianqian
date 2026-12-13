# 便签 · 小米手环 Vela 应用（Xiaomi Vela JS 应用）

把 PC 端「便签」的待办清单同步到 **小米手环 9 Pro**。
**在手环上点「已完成」→ 写入 Supabase → PC 端便签（已订阅 Realtime）秒级同步勾选。**

> 这是 Xiaomi **Vela JS 应用**，运行在穿戴设备的 Vela OS 上（不是标准「快应用联盟」平台）。
> 官方文档：https://iot.mi.com/vela/quickapp/zh/guide/

## 工作原理
- 手环应用通过 `@system.fetch` **直连 Supabase REST**，与 PC 端便签共用同一张 `todos` 表、同一共享账号（`src/common/config.js`）。
- 写入规则与 PC 端 `sync.js` 完全一致：`user_id = auth.uid()`（受 RLS 约束），改动后全量 upsert，并删除云端"本地已删"的行。
- 同步方向：
  - 手环点选 → 立即写回云端 → PC 秒级更新 ✅（核心需求）
  - PC 改动 → 手环在 `onShow` 或每 10s 轮询时拉取更新（手环端用轮询而非 WebSocket，省电且稳）

## 目录结构（⚠️ Vela 规范要求：所有源码必须放在 `src/` 下，且 `manifest.json` 也在 `src/` 内，不能放在项目根！）
```
vela-bianqian/
└── src/                     # 源码根目录（Vela 规定全部代码在此）
    ├── manifest.json        # Vela 应用配置（deviceTypeList=watch, designWidth=336, features, router）
    ├── app.ux               # 应用根（<router></router>）
    ├── pages/index/index.ux # 主界面（待办列表，点按切换完成；黑色表盘风格，适配 336×480）
    ├── common/
    │   ├── supabase.js      # Supabase REST 封装（登录/拉取/推送，对齐 PC 端 sync.js）
    │   └── config.js        # Supabase 连接配置（URL / 发布密钥 / 共享账号）
    └── assets/icon.png
```
> 项目根（src 的父目录）只放 IDE 生成的 `node_modules / .vscode / sign / build / dist` 等，**不要把 manifest 或源码放在根目录**，否则 IDE 会用它自带的示例 manifest，导致显示「你好，欢迎打开示例页面」而不是你的待办界面。

## 如何构建 / 预览 / 装到手环

> ⚠️ **关键前提**：Xiaomi Vela 没有公开的独立命令行打包工具，`rpk` **必须用小米官方的图形化 IDE「AIoT-IDE」来打**。我这边是无界面环境，没法替你生成 rpk——需要你在自己电脑上装 IDE 操作。

### 0. 下载安装 AIoT-IDE
- 官方文档（现已恢复）：https://iot.mi.com/vela/quickapp/zh/guide/start/use-ide.html
- 系统要求：**macOS 14（Sonoma）及以上 / Windows 10 或更高 / Ubuntu 20.04 LTS 或更高**。
- 历史版本地址在文档页底部「历史版本」，密码 `99E6`。
- macOS 若安装报错「已损坏」：`sudo xattr -r -d com.apple.quarantine `（末尾加空格后把 AIoT-IDE.app 拖进终端），回车输密码即可。
- **Windows 注意**：后面「发布（release 打包）」需 `openssl`。若没装，去装 OpenSSL 并配置到系统 PATH、重启电脑；在 IDE 终端输入 `openssl` 有反应即成功。

### 1. 把本项目导入 IDE（两种方法，任选）
- **方法 A（推荐，最简单）**：打开 AIoT-IDE → 文件 → 打开项目 → 选本 `vela-bianqian` 目录（里面已有 `manifest.json`，IDE 会识别为 Vela 项目）。
- **方法 B（最稳妥）**：文件 → 新建项目 → 点左侧 `watch` 卡片 → 选一个模板 → 下一步 → 填项目名和**保存路径**（建议就指向 `vela-bianqian` 或新目录）→ 创建（IDE 会生成 `sign/` 等）。然后用本目录的 `manifest.json`、`src/**`、`assets/icon.png` **覆盖**同名文件（保留 IDE 生成的 `sign/`）。

### 2. 安装依赖（首次）
- 打开项目后，IDE 右侧会弹出**开发向导**，按提示点「安装依赖」；底部/右侧也会弹 banner 操作栏。
- **Windows 报「无法加载 npm.ps1 / 禁止运行脚本」**：这是 PowerShell 执行策略限制（默认 Restricted），不是网络问题。以**管理员**身份打开 PowerShell，执行 `Set-ExecutionPolicy RemoteSigned -Scope CurrentUser`（输入 Y 确认），关闭后**重启 AIoT-IDE** 再点安装即可。若 IDE 仍调用奇怪命令（如 `npm 1`）失败，直接在 IDE 内置终端手动输入 `npm i` 回车更稳。
- 若 `npm i` 网络慢/下载失败：在项目根目录新建 `.npmrc`，写入 `registry=https://registry.npmmirror.com/`，再在 IDE 终端重跑 `npm i`。

### 3. 预览（模拟器）
- 点 banner 的「模拟器」→ 若没有环境，按向导「检查模拟器环境，创建模拟器实例」→「自动安装」；再「新建」一个模拟器实例。
- ⚠️ **模拟器列表里只有「小米手表」等参考设备，没有「小米手环 9 Pro」条目**——这是平台限制：Vela 模拟器只提供有限的参考机型镜像，不会为每一款手环单独出模拟器。手环和手表在 Vela 里同属 `watch` 设备类（你的 `manifest.json` 里 `deviceTypeList: ["watch"]`），所以**直接选「小米手表」模拟器就能预览**，代码不会因机型名不同而跑不起来。
- 创建实例的表单里**若能选/填「矩形 336×480」**（手环 9 Pro 的真实分辨率），就设成它；若只能选固定机型，就用小米手表默认预览——功能完全一致，只是屏幕比例可能与真机略有差异。你的 `designWidth: 336` 已按手环分辨率设好，装到真机（矩形屏）会正确显示。
- 选中模拟器 → 点 banner「运行 / 调试」→ 界面出现，可看到待办列表并测试联网同步（模拟器走你电脑的网络，能直连 Supabase）。

### 4. 打包出 `.rpk`
- **开发包（调试用，推荐先打这个）**：点 banner「打包」→ 自动生成 `dist/` 和 `build/` 两个目录，`dist/` 里就是 `xxx.debug.rpk`。
- **正式包（上架/装真机用）**：先点 banner「发布」→ 填信息 →「完成」（需系统装了 openssl，会自动在 `sign/` 生成 `private.pem` + `certificate.pem`）→ 再点 banner「发布」打包，产物为 `dist/xxx.release.rpk`。

### 5. 装到真机（小米手环 9 Pro）
⚠️ 目前 Vela 三方应用**上架 / 真机安装需走小米商务对接**（邮件 `changjian@xiaomi.com`）。
调试安装路径：手机装「小米运动健康」→ 我的 → 关于 → Debug → 第三方应用 → Install third app → 选本地 `.rpk`。
（普通消费者暂不能自助随意安装，需小米侧开通。）

## 关于 iOS / 网页
- 手环同步与手机系统**无关**：手环是独立 Vela 设备，经手机网络转发数据，无论手机是 Android 还是 iOS。
- 若想在 iPhone 上看 / 编辑同一份清单：再做一个**网页 / PWA**（iOS Safari 可直连 Supabase），与手环、PC 共用同一账号即可。网页方案对安卓 / iOS 都通用。

## 备注
- `config.js` 内嵌的是**发布密钥（anon/publishable）** + 你的共享账号密码，配合已开启的 RLS 使用，可安全放在客户端。
- 若运行时提示网络/域名被拦截，确认 `manifest.json` 的 `features` 已声明 `system.fetch`；个别 Vela 版本可能需在 `permissions` 增加网络相关项（按 IDE 提示补充）。
