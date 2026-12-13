# 便签 · Supabase 云同步 · 搭建步骤

目标：Windows 电脑 + 手机/手环**共用同一份待办清单**，任意一端改动，其他端几秒内自动更新。

> 当前进度：底座已就绪 —— 数据表脚本（`sql/supabase-schema.sql`）+ 同步引擎（`sync.js`）+ 配置模板（`cloud-config.json.example`）。
> 你按下面 **第一步～第五步** 把云端建好、把密钥给我，我再执行 **第六步** 把引擎接进 `main.js`。

---

## 第一步：建 Supabase 项目
1. 打开 https://supabase.com ，用 **GitHub 登录**。
2. 点右上角 **New project**（新建项目）。
3. 填名称（如 `bianqian`），设一个数据库密码（记好）。
   - 地区下拉：没有 Singapore 也没关系——**直接留 `Auto`**（Supabase 自动选离你最近的节点）；
   - 想手动选就挑离中国近的：**Tokyo（东京 ap-northeast-1）** 或 **Seoul（首尔 ap-northeast-2）**。
   - ⚠️ Supabase 架在 AWS 上，从中国大陆访问无论选哪个区都可能偏慢/偶发不稳（网络环境因素），同步延迟属正常。
4. 点 **Create new project**，等 1～2 分钟初始化完成。

## 第二步：建数据表（跑一次 SQL）
1. 左侧菜单 **SQL Editor → New query**。
2. 把本项目里的 `sql/supabase-schema.sql` **整段复制粘贴**进去。
3. 点右上角 **Run**（或 Ctrl/Cmd+Enter）。
4. 验证：左侧 **Table Editor** 里能看到 `todos` 表（字段 id / user_id / text / done / position / device_source / updated_at）。

## 第三步：开启 Realtime（实时同步的关键）
> 第二步的 SQL 末尾已执行 `alter publication supabase_realtime add table public.todos`，通常已自动开启。
1. 左侧 **Database → Replication**（或 Database → Publications）。
2. 确认 `supabase_realtime` 这个 publication 里**包含 `public.todos`**。若提示已存在可忽略。

## 第四步：建一个"共享账号"（多设备共用一份清单）
因为要"电脑/手机/手环共用同一清单"，最简单的方式是**所有设备登录同一个 Supabase 账号**：
1. 左侧 **Authentication → Users → Add user**（右上角）。
2. 选 **Create new user (password)**。
3. 填一个邮箱 + 强密码，例如：
   - 邮箱：`mynote@local.dev`
   - 密码：你自己记牢的强密码
4. 记下这俩——电脑、安卓、iPhone **都用它登录**，就能共享同一份清单。

## 第五步：拿密钥，填配置
1. 左侧 **Project Settings → API**，复制两项：
   - **Project URL**（形如 `https://xxxx.supabase.co`）→ 填进 `url`
   - **Project API keys → anon public**（长串 `eyJ...`）→ 填进 `anonKey`
2. 复制 `cloud-config.json.example` 改名为 `cloud-config.json`，填入：
   ```json
   {
     "url": "https://你的项目.supabase.co",
     "anonKey": "你的 anon public 密钥",
     "email": "mynote@local.dev",
     "password": "第四步设的密码",
     "deviceId": "windows-pc"
   }
   ```
   - `deviceId` 每台设备取不同名字（`windows-pc` / `android-phone` / `iphone`），仅用于显示"最后谁改的"。
3. 把填好的 `cloud-config.json` 连同上面的 anonKey 发给我（或贴给我看）。

---

## 第六步：接入 `main.js`（✅ 已完成）
代码已接入并**实测通过**（登录/拉取/写入/回读/删除全链路 OK）。改动清单：
- `package.json`：加依赖 `@supabase/supabase-js`，`sync.js` 纳入打包，版本升到 **1.1.3**。
- `main.js`：
  - 启动时若设置开启云同步 → `cloud.login()` → `cloud.pull()` 合并到本地 → 重渲染。
  - 本地任意改动（加/删/勾选/改）经统一的 `mutate()` 入口 → 防抖后 `cloud.pushItems()`。
  - `cloud.subscribe()`：远端有更新自动拉取合并（带防乒乓回环）。
  - `uid()` 改为 `crypto.randomUUID()`，旧版非 UUID 的 id 在 `loadState` 里自动升级，兼容 Supabase 主键。
  - 右键菜单 / 托盘菜单新增 **「云同步」** 开关（默认开，前提是存在配置文件）。
  - 右上角标题栏新增**小云朵指示器**：灰色=关闭，绿色=已连接，红色=连接失败（悬停看详情）。
- `renderer.js` / `index.html` / `style.css`：接收并显示云同步状态。
- 安全性：含密码的 `cloud-config.json` **不进安装包**（避免发 GitHub 泄露），只放本机。

### 配置文件放在哪
`main.js` 按此顺序找配置（**优先用户数据目录**）：
1. `%APPDATA%\便签\cloud-config.json`（**推荐**，不随安装包发布）
2. 项目目录 `cloud-config.json`（方便开发调试，已被 `.gitignore` 排除）

> 我已将你的配置写入了 `%APPDATA%\便签\cloud-config.json` 和项目目录各一份。若想改账号/密码，改这两个文件即可（改完后重启便签）。

### 行为说明
- 云同步是**后台异步**的：连不上也不影响便签正常使用，只是小云朵变红。
- 首次连接会把本地现有待办**种子化**上传到云端；之后多端共用同一份。
- 中国大陆访问 Supabase 可能偏慢（AWS 网络环境），属正常，同步可能偶发延迟。

### ⚠️ 已知限制（个人单清单场景基本无影响）
合并策略是"远端覆盖同 id + 保留本地独有项"。**跨设备同时删除**同一项时，保留方可能把它重新上传（即删除未完全传播）。你的主要场景是"手环勾选完成 → 电脑同步完成"（都是 toggle done，不涉及删除），不受影响。完美删除同步需引入墓碑机制，后续可按需加入。

---

## 第二阶段：手机 / 手环端（你选了"尽量在手环上点完成"）
- **安卓**：做一个轻量桥接 App（或基于开源 Gadgetbridge），登录同一 Supabase 账号，把待办推成**手机通知**；手环镜像该通知，你在手环上点击 → 手机唤醒 → 桥接 App 标记完成 → 回写云端 → 电脑更新。Gadgetbridge 能直连手环捕获点击，属"尽力而为"，换固件可能需适配。
- **iPhone**：iOS 上的小米手环只能走官方"小米运动健康"，**无法捕获手环点击做回写**。iPhone 端只能"收到待办通知 → 手环显示（只读）"；要回写完成，需在 iPhone 上点通知进入 App 里点完成。这是平台限制，无法绕过。

---

## 数据模型速查（`todos` 表）
| 字段 | 含义 |
|---|---|
| `id` | UUID，主键 |
| `user_id` | 登录账号，决定归属哪份清单 |
| `text` | 待办文字 |
| `done` | 是否完成 |
| `position` | 排序（越小越靠前） |
| `device_source` | 最后编辑设备（展示用） |
| `updated_at` | 更新时间（冲突/防环用） |

---

## 常见问题
- **匿名 API 限额**：GitHub/Supabase 免费额度够用；不要把 anon key 暴露到公开前端以外的场景。
- **建表报错**：多半是 SQL 已跑过（表已存在），`create table if not exists` 不会重复建，可忽略。
- **改完不实时更新**：检查第三步 Realtime 是否含 `todos`，以及 `anonKey` 是否填的是 `anon public`（不是 service_role）。
