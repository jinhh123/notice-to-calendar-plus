# CONTEXT —— 微信通知 → 日历日程

## 目标

做一个**极简**的「微信通知 → 日程」提取工具：粘贴一段通知文本，自动提取
标题 / 时间 / 地点等字段，生成可编辑的日程，并支持日历、时间线、清单三种视图。

## 现状

- **AI 提取**：已打通。`src/modules/parser.js` → `POST /api/deepseek` → DeepSeek；
  超时/失败自动降级为本地正则解析，并用 `isFallback` 标记提示用户。
- **本地存储**：已打通。`src/modules/storage.js` 使用 `localStorage`，
  key = `notice_schedules`，读取时对脏数据做过滤兜底。
- **云端部署**：已支持。Cloudflare Pages 托管 `dist/`，`functions/api/deepseek.js`
  作为服务端代理，API Key 只存在于 Pages 环境变量 `DEEPSEEK_API_KEY`。

## 约定

- 日期统一 `YYYY-MM-DD`。`time` 字段允许自然语言（如「11月30日下午3点」），
  但入库的 `startDate` / `endDate` 必须是 `YYYY-MM-DD`。
- 所有「今天」判定按北京时间（UTC+8），**禁止**用 `new Date().toISOString()` 取日期。
- 导出 `.ics` 使用全天事件（`VALUE=DATE`，`DTEND` 为开区间，即不含结束当天）。

## 不做

- 不接微信 SQL / 数据库，不 Hook、不解密聊天记录。
- 不做后端数据库：日程只存浏览器 `localStorage`。
- 不做账号体系、多端同步、服务端日程接口。

## 关键文件

| 文件 | 职责 |
|---|---|
| `src/modules/parser.js` | AI 调用 + 本地降级 + 日期归一化 |
| `src/modules/storage.js` | localStorage 读写（脏数据过滤） |
| `src/views/HomeView.vue` | 主界面，日历 / 时间线 / 清单三视图 |
| `src/modules/icsExporter.js` | `.ics` 导出 |
| `functions/api/deepseek.js` | Cloudflare Pages Function，服务端注入 API Key |
| `vite.config.js` | PWA 配置 + 本地 dev 代理 |

## 验证

```bash
python test_contract.py      # AI 字段契约测试（PASS = 0，FAIL = 1）
npm run build               # 构建 + PWA 预缓存
```
