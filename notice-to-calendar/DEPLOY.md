# 部署与本地开发指南

> 适用项目：`notice-to-calendar`（PWA 前端）+ 可选的 `wechat`（Windows 本地采集端）。
> 最后更新：v0.4-stable

---

## 一、项目组成

| 部分 | 路径 | 是否必需 | 技术栈 |
|---|---|---|---|
| PWA 前端 | `C:\dev\notice-to-calendar` | ✅ 必需 | Vue 3 + Vite + Cloudflare Pages |
| 云同步 Functions | `functions/api/sync.js` | ✅ 必需（否则不同步） | Cloudflare Pages Functions + KV |
| AI 解析代理 | `functions/api/deepseek.js` | ✅ 必需（否则只能手动录入） | Pages Functions |
| 本地采集端 | `D:\CodeBuddyWorkSpace\wechat` | ❌ 可选 | Python 3.10+ / Tkinter / pystray |

> 前端可以**独立运行**：不启动采集端也能用日历、课表、破冰、云同步。采集端只负责「从微信自动采集通知」。

---

## 二、前置条件

- Node.js **18+**（推荐 20 LTS）
- npm 9+
- （可选）Python 3.10+，仅本地采集端需要
- Cloudflare 账号（部署需要）

---

## 三、本地开发

```powershell
cd C:\dev\notice-to-calendar
npm install
npm run dev
# → http://localhost:5173
```

### 3.1 本地能力对照

| 能力 | 本地 dev | 说明 |
|---|---|---|
| 日历 / 课表 / 破冰 | ✅ 完全可用 | 纯 LocalStorage |
| AI 解析 `/api/deepseek` | ✅ 可用 | Vite proxy 在服务端注入 Key |
| 云同步 `/api/sync` | ⚠️ 代理到线上 | 本地没有 KV，转发到线上 Pages |
| PWA / Service Worker | ❌ 不启用 | `devOptions.enabled: false`，避免 HMR 被缓存干扰 |

### 3.2 本地 `.env`（已在 `.gitignore`）

```ini
# 仅 vite dev 的 proxy 使用，不会打进构建产物
DEEPSEEK_API_KEY=sk-你的Key

# 可选：云同步代理目标（默认线上 pages.dev）
# 指向本地 wrangler 时：http://127.0.0.1:8788
SYNC_TARGET=https://notice-to-calendar-plus.pages.dev
```

> `SYNC_TARGET` 是 **Vite 服务端变量**（不带 `VITE_` 前缀，不会被注入浏览器）。
> 只有 `VITE_` 前缀的变量才会进入前端代码。

### 3.3 前端构建期环境变量（可选）

| 变量 | 作用 | 默认值 |
|---|---|---|
| `VITE_SYNC_BASE_URL` | 云同步接口的跨域前缀 | 同源 `/api/sync` |
| `VITE_API_BASE_URL` | 本地采集端地址（控制台页用） | `http://127.0.0.1:8000` |
| `VITE_LOCAL_API_TOKEN` | 本地采集端校验 token | 空 |

正常情况下**都不需要设置**，线上同源部署会自动走 `/api/sync`。

---

## 四、Cloudflare Pages 部署

### 4.1 构建配置

| 项 | 值 |
|---|---|
| Framework preset | Vite |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Node version | 18 或 20 |

### 4.2 必需的环境变量 / 绑定

| 名称 | 类型 | 说明 |
|---|---|---|
| `DEEPSEEK_API_KEY` | Secret 环境变量 | AI 解析用，只在 Functions 中读取，**绝不能暴露到前端** |
| `MY_KV` | **KV namespace 绑定** | 云同步存储，变量名必须完全一致（大小写敏感） |

### 4.3 绑定 `MY_KV` 的步骤

1. Cloudflare Dashboard → **Workers & Pages** → 顶部 **KV**
2. **Create a namespace**，名称随意（例如 `notice-sync`）
3. 回到 **Workers & Pages** → 选中 Pages 项目 → **Settings** → **Functions**
4. **KV namespace bindings** → **Add binding**
   - **Variable name**：`MY_KV` ← 必须一字不差
   - **KV namespace**：选择第 2 步创建的空间
5. 保存 → **必须重新部署**（Deployments → 最新部署 → Retry deployment，或 push 新 commit）

### 4.4 两种部署方式（**只选一种，不要混用**）

#### 方式 A：Git 自动部署（推荐）

- Pages 项目连接 GitHub 仓库，push 到 `main` 自动构建
- 优点：`index.html` 与 `assets/*` 永远同批次，不会出现「旧 chunk 404」
- 本项目已内置兜底：`router.onError` 捕获 chunk 加载失败 → 清 SW 缓存 → 自动重载

#### 方式 B：手动部署

```powershell
cd C:\dev\notice-to-calendar
npm run build
npx wrangler pages deploy dist --project-name=notice-to-calendar
```

> ⚠️ 混用两种方式最容易导致白屏：Git 构建了新版 `index.html`，但手动只上传了部分 `assets`，旧 chunk 被删 → 懒加载 404。

### 4.5 部署后验证（3 条命令）

```powershell
# 1. 首页可访问
curl -I https://你的域名/

# 2. 主 JS 存在（把文件名换成 dist/index.html 里实际引用的）
curl -I https://你的域名/assets/index-xxxx.js
# 期望：200，content-type: text/javascript

# 3. 云同步接口可用
curl "https://你的域名/api/sync?userId=test"
# 期望：{"userId":"test","data":null,"updatedAt":0}
```

若第 3 条返回 `{"error":"服务端未绑定 MY_KV..."}`，说明 KV 绑定或重新部署没生效。

---

## 五、可选：Windows 本地采集端

| 项 | 值 |
|---|---|
| 目录 | `D:\CodeBuddyWorkSpace\wechat` |
| 启动入口 | 双击 `start_control_center.vbs`（唯一推荐，无黑框） |
| 依赖 | `.venv\Scripts\python.exe` + `requirements.txt` |
| 本地 API | `http://127.0.0.1:8000` |
| 数据目录 | `D:\KnowledgeBase` |

```powershell
cd D:\CodeBuddyWorkSpace\wechat
.\venv\Scripts\python.exe -m pip install -r requirements.txt
# 之后双击 start_control_center.vbs
```

前端「控制台」页会检测 `127.0.0.1:8000`：未启动时显示「📡 未检测到本地采集端」，**不影响日历使用**。

---

## 六、常见问题

### 6.1 白屏：顶部用户信息在，主体空白

**典型 Console**：
```
Failed to fetch dynamically imported module: .../assets/HomeView-xxxx.js
```

**原因**：浏览器 Service Worker 缓存了旧 `index.html`，它引用的旧 chunk 已被新部署删除。

**处理**：
1. 重新部署一次（Git push 或 `wrangler pages deploy dist`）
2. 用户端强刷：`Ctrl + Shift + R`，或 DevTools → Application → Storage → **Clear site data**
3. 手机：清除站点数据 / 删掉主屏幕图标重新添加

> 当前版本已把首页改为同步导入，**不再有 HomeView chunk**，此类白屏不会再出现。

### 6.2 `/api/sync` 返回 500

```
{"error":"服务端未绑定 MY_KV（请在 Pages 设置中配置 KV namespace）"}
```

- 检查绑定变量名是否为 `MY_KV`
- 检查绑定后有没有重新部署

### 6.3 录入后刷新 / 换设备拉不到

1. Console 看 `[cloudSync] pull 请求 / 响应状态 / 返回数据`
2. 若 `updatedAt` 一直是 `0`：老数据没有时间戳，GET 会自动补并回写，再刷新一次即可
3. 若是同一昵称但**密码不同**：userId 不同（`昵称_密码哈希前8位`），云端是两份数据——这是设计行为

### 6.4 本地 dev 的 `/api/sync` 404

Vite 只代理了 `/api/sync` 与 `/api/deepseek`。若代理目标域名不对：

```powershell
$env:SYNC_TARGET="https://你的真实域名"
npm run dev
```

### 6.5 非 HTTPS 环境登录异常

`crypto.subtle` 只在 **HTTPS 或 localhost** 可用。用 `http://192.168.x.x` 访问会退化为 FNV-1a 哈希，**与其他设备算出的 userId 不一致**。线上 `pages.dev` 是 HTTPS，不受影响。

---

## 七、回滚

### 代码回滚

```powershell
cd C:\dev
git fetch --tags
git checkout v0.4-stable
cd notice-to-calendar
npm install
npm run build
```

### Cloudflare Pages 回滚

Deployments → 选择上一个正常版本 → **Rollback to this deployment**（秒级生效，不用重新构建）。

---

## 八、发版流程（标准动作）

```powershell
cd C:\dev\notice-to-calendar
npm run build                          # 1. 构建通过
# 2. 对照 CHECKLIST.md 手测一遍
cd C:\dev
git add .
git commit -m "feat: xxx"
git push origin main                   # 3. 触发 Pages 自动部署
# 4. 等 1-2 分钟，跑 4.5 的三条验证命令
```
