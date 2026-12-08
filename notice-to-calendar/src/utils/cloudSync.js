// 本地优先（Local-First）+ Cloudflare KV 云同步 —— 前端工具
//
// 约定：
//   云端 GET  /api/sync?userId=xxx  → { userId, data, updatedAt }
//   云端 POST /api/sync             → { ok, userId, updatedAt }
//
// 设计原则：
//   1. 任何网络/服务端错误都只 console.warn，返回 null/false，绝不 throw；
//   2. 页面永远先读本地 LocalStorage，云同步只是「后台补一刀」；
//   3. 未绑定 MY_KV 时接口返回 500，前端自动降级为纯本地模式，不崩。

const SYNC_PATH = '/api/sync'

/** 默认同源（Pages Functions）；跨域部署时可设 VITE_SYNC_BASE_URL */
function syncBase() {
  return String(import.meta.env.VITE_SYNC_BASE_URL || '').replace(/\/+$/, '')
}

function syncUrl(userId) {
  return `${syncBase()}${SYNC_PATH}?userId=${encodeURIComponent(userId)}`
}

function normalizeUserId(userId) {
  const id = String(userId || '').trim()
  return id || ''
}

/**
 * 拉取云端数据。
 * @param {string} userId
 * @returns {Promise<{ data: any, updatedAt: number } | null>}
 *          失败、无数据、KV 未绑定，一律返回 null（调用方按「无云端数据」处理）
 */
export async function pullRemote(userId) {
  const id = normalizeUserId(userId)
  if (!id) return null

  const url = syncUrl(id)
  console.log('[cloudSync] pull 请求：', url)

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    })
    console.log('[cloudSync] pull 响应状态：', response.status)

    if (!response.ok) {
      console.warn(`[cloudSync] 拉取失败：HTTP ${response.status}（KV 可能未绑定）`)
      return null
    }

    const payload = await response.json()
    console.log('[cloudSync] pull 返回数据：', payload)

    if (!payload || typeof payload !== 'object' || payload.data == null) {
      return null
    }

    return {
      data: payload.data,
      updatedAt: Number(payload.updatedAt || 0)
    }
  } catch (err) {
    console.warn('[cloudSync] 拉取异常（离线或接口不可用）：', err?.message || err)
    return null
  }
}

/**
 * 推送本地数据。
 * updatedAt 由服务端（Worker）生成，客户端不传，避免设备时钟偏差污染版本号。
 *
 * @param {string} userId
 * @param {any} data
 * @returns {Promise<number | null>} 成功返回服务端 updatedAt，失败返回 null
 */
export async function pushRemote(userId, data) {
  const id = normalizeUserId(userId)
  if (!id || data === undefined) return null

  const url = `${syncBase()}${SYNC_PATH}`
  const payload = { userId: id, data }
  console.log('[cloudSync] push 请求：', url)
  console.log('[cloudSync] push 发送数据：', payload)

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(payload)
    })
    console.log('[cloudSync] push 响应状态：', response.status)

    if (!response.ok) {
      console.warn(`[cloudSync] 推送失败：HTTP ${response.status}（KV 可能未绑定）`)
      return null
    }

    let result = null
    try {
      result = await response.json()
    } catch {
      result = null
    }
    console.log('[cloudSync] push 返回数据：', result)

    // 以服务端时间戳为准
    const serverUpdatedAt = Number(result?.updatedAt || 0)
    return serverUpdatedAt || null
  } catch (err) {
    console.warn('[cloudSync] 推送异常（离线或接口不可用）：', err?.message || err)
    return null
  }
}

/**
 * 彻底删除云端数据（设置页「清空所有数据」用）。
 * @param {string} userId
 * @returns {Promise<boolean>} 成功 true，失败 false（只 warn，不 throw）
 */
export async function deleteRemote(userId) {
  const id = normalizeUserId(userId)
  if (!id) return false

  const url = syncUrl(id)
  console.log('[cloudSync] delete 请求：', url)

  try {
    const response = await fetch(url, {
      method: 'DELETE',
      headers: { Accept: 'application/json' }
    })
    console.log('[cloudSync] delete 响应状态：', response.status)

    if (!response.ok) {
      console.warn(`[cloudSync] 删除失败：HTTP ${response.status}（KV 可能未绑定）`)
      return false
    }
    return true
  } catch (err) {
    console.warn('[cloudSync] 删除异常（离线或接口不可用）：', err?.message || err)
    return false
  }
}


