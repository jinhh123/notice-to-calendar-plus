# notice-to-calendar

把群里的通知粘贴进来，自动解析成日历日程的 PWA（Vue 3 + Vite + Cloudflare Pages）。

## 目录

```text
.
├── .githooks/              Git 钩子（质量门禁）
└── notice-to-calendar/     前端项目
    ├── src/                源码
    ├── functions/          Cloudflare Pages Functions（云同步 / AI 代理）
    ├── scripts/gate.mjs    质量门禁脚本
    ├── test_contract.py    AI 返回字段契约测试
    ├── AGENTS.md           过程约束与门禁规则
    └── CHECKLIST.md        发版前手测清单
```

## 快速开始

```bash
cd notice-to-calendar
npm install
npm run dev        # 本地开发，默认 http://localhost:5173
```

## 质量门禁

```bash
cd notice-to-calendar
npm run gate
```

门禁依次执行四步，任一步失败即中断：

1. `secret-scan` —— 扫描 `src/`、`functions/`、`public/`、根目录 `*.md` 里是否有真实 `sk-` 密钥
2. 依赖白名单 —— `package.json` 不允许出现白名单之外的新依赖
3. `npm run build` —— 确认能正常构建
4. `python test_contract.py` —— 契约字段测试（Windows 下若 `python` 不可用，会自动尝试 `py`）

全部通过会输出 `[PASS] gate passed`。

## 安装 pre-commit 钩子

在**仓库根目录**（包含 `.git` 的那一层）执行一次即可：

```bash
git config core.hooksPath .githooks
```

之后每次 `git commit` 都会先跑 `npm run gate`，不通过会被拦下。

取消钩子：

```bash
git config --unset core.hooksPath
```

## 更多文档

- `notice-to-calendar/AGENTS.md` —— 允许/禁止改动范围、密钥与依赖禁令、通过标准
- `notice-to-calendar/CHECKLIST.md` —— 发版前手测清单
- `notice-to-calendar/DEPLOY.md` —— 部署与环境变量说明
