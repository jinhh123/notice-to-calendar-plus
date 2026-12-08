// Cloudflare Pages Function
// 路由：GET /api/sync?userId=xxx   /   POST /api/sync
//
// ┌─ KV 绑定（必须，否则接口返回 500）─────────────────────────────┐
// │ 1. Cloudflare Dashboard → Workers & Pages → KV → Create namespace │
// │    名称随意（如 notice-sync），创建后无需记 ID，下面按名字选即可     │
// │ 2. 进入 Pages 项目 → Settings → Functions → KV namespace bindings │
// │ 3. Add binding：                                                  │
// │      Variable name: MY_KV        ← 必须与代码里的 env.MY_KV 一致   │
// │      KV namespace:  选择刚创建的 namespace                         │
// │ 4. 保存后重新部署（Deployments → Retry deployment，或 push 新提交） │
// └───────────────────────────────────────────────────────────────┘
//
// 数据结构（整体存成一个 JSON 字符串）：
//   { userId, data, updatedAt }
//
// 注意：
//   1. 本接口无鉴权，知道 userId 即可读写；个人工具可接受，敏感数据勿放这里。
//   2. Cloudflare KV 是最终一致性存储，写入后全球生效有秒级延迟，不适合强一致场景。

const MAX_USER_ID_LEN = 128
const MAX_BODY_CHARS = 512 * 1024 // 单次请求体上限约 512KB，防滥用

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  })
}

function normalizeUserId(value) {
  const id = String(value || '').trim()
  if (!id || id.length > MAX_USER_ID_LEN) return ''
  return id
}

// GET /api/sync?userId=xxx
export async function onRequestGet(context) {
  const { request, env } = context
  const userId = normalizeUserId(new URL(request.url).searchParams.get('userId'))
  if (!userId) {
    return json({ error: '缺少或非法的 userId' }, 400)
  }
  if (!env.MY_KV) {
    return json({ error: '服务端未绑定 MY_KV（请在 Pages 设置中配置 KV namespace）' }, 500)
  }

  try {
    const raw = await env.MY_KV.get(userId)
    if (!raw) {
      // 首次同步：云端还没有数据，返回空
      return json({ userId, data: null, updatedAt: 0 })
    }

    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch {
      // 旧数据/脏数据：当作没有，让前端保留本地版本
      return json({ userId, data: null, updatedAt: 0 })
    }

    // 兼容最老格式：KV 里直接存了数组
    if (Array.isArray(parsed)) {
      const updatedAt = Date.now()
      await env.MY_KV.put(userId, JSON.stringify({ userId, data: parsed, updatedAt }))
      return json({ userId, data: parsed, updatedAt })
    }

    const data = parsed?.data ?? null
    let updatedAt = Number(parsed?.updatedAt || 0)

    // 老数据没有 updatedAt：用服务端当前时间兜底并回写，
    // 避免每次读取都返回 0 导致「云端有数据却永远拉不下来」
    if (!updatedAt) {
      updatedAt = Date.now()
      if (data != null) {
        await env.MY_KV.put(userId, JSON.stringify({ ...parsed, userId, updatedAt }))
      }
    }

    return json({ userId, data, updatedAt })
  } catch (err) {
    return json({ error: '读取 KV 失败: ' + err.message }, 500)
  }
}

// DELETE /api/sync?userId=xxx   彻底删除该用户的云端数据
export async function onRequestDelete(context) {
  const { request, env } = context
  if (!env.MY_KV) {
    return json({ error: '服务端未绑定 MY_KV（请在 Pages 设置中配置 KV namespace）' }, 500)
  }

  const userId = normalizeUserId(new URL(request.url).searchParams.get('userId'))
  if (!userId) {
    return json({ error: '缺少或非法的 userId' }, 400)
  }

  try {
    await env.MY_KV.delete(userId)
    return json({ ok: true, userId })
  } catch (err) {
    return json({ error: '删除 KV 失败: ' + err.message }, 500)
  }
}

// POST /api/sync   body: { userId, data, updatedAt }
export async function onRequestPost(context) {
  const { request, env } = context
  if (!env.MY_KV) {
    return json({ error: '服务端未绑定 MY_KV（请在 Pages 设置中配置 KV namespace）' }, 500)
  }

  let body
  try {
    const text = await request.text()
    if (text.length > MAX_BODY_CHARS) {
      return json({ error: '请求体过大（上限约 512KB）' }, 413)
    }
    body = JSON.parse(text)
  } catch {
    return json({ error: '请求体不是合法的 JSON' }, 400)
  }

  const userId = normalizeUserId(body?.userId)
  if (!userId) {
    return json({ error: '缺少或非法的 userId' }, 400)
  }
  if (body?.data === undefined) {
    return json({ error: '缺少 data 字段' }, 400)
  }

  // 时间戳一律由服务端生成，客户端传入的 updatedAt 不采信（防设备时钟偏差）
  const updatedAt = Date.now()
  const record = { userId, data: body.data, updatedAt }

  try {
    await env.MY_KV.put(userId, JSON.stringify(record))
    return json({ ok: true, userId, updatedAt })
  } catch (err) {
    return json({ error: '写入 KV 失败: ' + err.message }, 500)
  }
}
