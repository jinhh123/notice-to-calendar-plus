# AGENTS.md

> 给 AI 协作者（以及未来的自己）的过程约束与质量门禁。
> 违反 R1–R4 的改动**不得提交**。

---

## R1 允许改动的范围

**允许**

- `src/`
- `functions/`
- `public/`
- 根目录 `*.md`（README / CHECKLIST / DEPLOY / CONTEXT / AGENTS 等）
- `scripts/`
- `test_contract.py`（只能增强，不能放松）

**禁止顺手改**

- `.env*`（任何形式的环境变量文件）
- `.vercel/`
- `dist/`（构建产物，由 `npm run build` 生成）
- `node_modules/`

PWA / 代理配置（`vite.config.js` 里的 proxy、`manifest`、`workbox`）**未经确认不得改**。

**来源问题**

- 白屏事故：首页懒加载 + Service Worker 缓存旧 `index.html`，旧 chunk 被新部署删除后 404；
- 串号事故：`scopedKey` 曾按昵称做前缀，同昵称不同密码会串数据；
- 数据迁移：`userId` 从 8 位哈希改成 12 位后，本地 key 前缀变化，老数据"看起来丢了"。

**把关方式**

- 自动：`gate` 不做目录检查（避免误伤），只做可判定的门禁；
- **人工**：提交前 `git status` / `git diff --stat` 确认没碰到禁止目录；存储/迁移改动必须对照 `CHECKLIST.md` 手测。

---

## R2 禁止改动与破坏性操作

- 不得删除或放松 `test_contract.py`（只能加字段、加校验）；
- 不得用 `--no-verify` 跳过 pre-commit；
- 不得擅自提交只用于本地学习的文档（如 `PROMPT_TEMPLATE.md`、`VIBECODING_GUIDE.md`）；
- 不得为了"绕过门禁"删除 `dist/` 或改动 `package.json` 的 `gate` 脚本。

**来源问题**

- 早期删除日程用的是原生 `confirm()`，误触后无法撤销；
- `test_contract.py` 是唯一的契约门禁，一旦删掉就没有兜底。

**把关方式**

- 自动：`gate` 强制运行 `test_contract.py`；
- **人工**：提交说明里写明是否动过契约。

---

## R3 密钥与依赖禁令

- **禁止**在源码、文档、注释里写入任何真实 `sk-` 密钥或 token；
- **不得新增 npm 依赖**。白名单固定为当前 `package.json` 的 dependencies + devDependencies：
  - `vue`
  - `vue-router`
  - `html2canvas`
  - `markdown-it`
  - `tiny-pinyin`
  - `@vitejs/plugin-vue`
  - `vite`
  - `vite-plugin-pwa`

**来源问题**

- API Key 泄露排查：`.env` 曾差点被提交，代理转发必须只在服务端；
- `pinyin-pro` 体积事故：装完发现它单独打了约 143 KB（gzip），换成 3.8 KB 的 `tiny-pinyin`。

**把关方式**

- 自动：`gate` 的 secret-scan（正则 `sk-[A-Za-z0-9]{20,}`）扫描 `src/`、`functions/`、`public/`、根目录 `*.md`；
- 自动：依赖白名单检查；
- **人工**：新增依赖前先查 bundlephobia 体积；密钥只配在 Cloudflare Pages 环境变量里。

---

## R4 通过标准（质量门禁）

一次改动必须运行：

```bash
npm run gate
```

全部通过才允许提交：

1. `secret-scan` 0 命中
2. 依赖白名单通过
3. `npm run build` 成功
4. `python test_contract.py` PASS

否则 `git commit` 会被 `.githooks/pre-commit` 拦下。

**来源问题**

- build 通过但功能未验证：白屏事故中 `npm run build` 是成功的；
- 所以门禁只保证「能构建 + 不泄密 + 契约不破」，**功能必须靠 `CHECKLIST.md` 手测**。

**把关方式**

- 自动：`scripts/gate.mjs` + `.githooks/pre-commit`；
- **人工**：发版前对照 `CHECKLIST.md` 点一遍。

---

## 自动 vs 人工分工

| 检查项 | 自动脚本 | 人工（CHECKLIST / 自觉） |
|---|---|---|
| 真实 `sk-` 密钥 | ✅ secret-scan | |
| 新增依赖 | ✅ 白名单 | 选型查体积 |
| 可构建 | ✅ `npm run build` | |
| 契约字段 | ✅ `test_contract.py` | |
| 允许目录改动 | | ✅ `git status` / `git diff --stat` |
| 存储迁移 / 数据兼容 | | ✅ `CHECKLIST.md` 手测 |
| 功能可用性 | | ✅ `CHECKLIST.md` 手测 |
| PWA / 代理配置确认 | | ✅ 提交前确认 |

---

## 使用方式

```bash
# 在仓库根（C:\dev）安装钩子，只需一次
git config core.hooksPath .githooks

# 手动跑门禁（不提交也可以跑）
cd notice-to-calendar
npm run gate
```

钩子生效后，每次 `git commit` 会先跑 `npm run gate`，任一步失败即阻止提交。
