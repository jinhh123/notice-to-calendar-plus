// 用户身份：昵称（界面展示）+ userId（云端 KV key）
//
// userId = 拼音昵称 + '_' + SHA-256(昵称_密码) 前 12 位 hex
//   例：昵称「User1」+ 密码「123456」 → user1_7a3b2c1d5e6f
//   （12 位 = 48 bit 熵，比 8 位更难被枚举；密码至少 6 位）
//
// 特性：
//   1. 纯前端计算，密码绝不发往云端（fetch 只带 userId 和日程数据）；
//   2. 同一昵称 + 同一密码，在任何设备上得到同一个 userId，可跨设备同步；
//   3. 换设备只要输入相同昵称和密码即可找回云端数据。
//
// localStorage：
//   current_user_nickname = 'User1'          ← 界面展示
//   current_user_id       = 'user1_7a3b2c1d5e6f' ← 云端 key
//   user_${nickname}_${key}                  ← 业务数据按昵称隔离

export const NICKNAME_KEY = 'current_user_nickname'
export const USER_ID_KEY = 'current_user_id'

function safeGet(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function safeSet(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // 隐私模式/存储满时忽略
  }
}

export function getNickname() {
  return String(safeGet(NICKNAME_KEY) || '').trim()
}

export function setNickname(name) {
  const value = String(name || '').trim().slice(0, 20)
  if (value) {
    safeSet(NICKNAME_KEY, value)
  } else {
    try {
      localStorage.removeItem(NICKNAME_KEY)
    } catch {
      // 忽略
    }
  }
  return value
}

/** 读取已登录的 userId（同步，不重新计算） */
export function loadUserId() {
  return String(safeGet(USER_ID_KEY) || '').trim()
}

export function setUserId(id) {
  if (id) {
    safeSet(USER_ID_KEY, String(id))
  } else {
    try {
      localStorage.removeItem(USER_ID_KEY)
    } catch {
      // 忽略
    }
  }
}

/**
 * 业务 key 加用户前缀，隔离不同用户。
 *
 * 前缀用 userId（昵称+密码哈希），而不是昵称：
 *   同一昵称、不同密码 = 不同身份，绝不能共享本地数据。
 *   例：user1_a1b2c3d4_notice_schedules
 */
export function scopedKey(key) {
  const userId = loadUserId()
  return userId ? `${userId}_${key}` : String(key)
}

/** 昵称转拼音（User1 → user1，洪哥 → hongge）；tiny-pinyin 动态加载 */
export async function slugifyNickname(nickname) {
  const raw = String(nickname || '').trim()
  if (!raw) return ''

  let base = ''
  try {
    const mod = await import('tiny-pinyin')
    const Pinyin = mod.default || mod
    base = Pinyin.convertToPinyin(raw, '', true)
  } catch {
    base = raw
  }

  base = base
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 20)
  if (base) return base

  // 兜底：无法转写时用稳定 hash，保证同一昵称永远同一个前缀
  let hash = 0
  for (const ch of raw) hash = (hash * 31 + ch.codePointAt(0)) >>> 0
  return 'u' + hash.toString(36)
}

/**
 * SHA-256 → 十六进制字符串。
 * 非 HTTPS 安全上下文（如局域网 http）没有 crypto.subtle，退化为 FNV-1a；
 * 线上/本地 localhost 都是安全上下文，走标准 SHA-256。
 */
async function hashToHex(text) {
  const bytes = new TextEncoder().encode(text)

  if (globalThis.crypto?.subtle) {
    const buffer = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    return [...new Uint8Array(buffer)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  }

  console.warn('[user] 当前非 HTTPS 安全上下文，crypto.subtle 不可用，改用兼容哈希')
  let hash = 0x811c9dc5
  for (const byte of bytes) {
    hash ^= byte
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** 密码最短长度（低于此长度直接拒绝，避免 1-2 位密码被穷举） */
export const MIN_PASSWORD_LENGTH = 6

/**
 * 计算确定性 userId：user1_7a3b2c1d5e6f
 * 同一昵称 + 同一密码 → 任何设备都是同一个 id，可跨设备同步。
 *
 * @param {string} nickname
 * @param {string} password
 * @returns {Promise<string>} 失败返回空串
 */
export async function getUserId(nickname, password) {
  const name = String(nickname || '').trim()
  const pwd = String(password || '')
  if (!name || pwd.length < MIN_PASSWORD_LENGTH) return ''

  const slug = await slugifyNickname(name)
  const digest = await hashToHex(`${name}_${pwd}`)
  return `${slug}_${digest.slice(0, 12)}`
}

/**
 * 旧版 userId（8 位哈希）：仅用于把 v0.4 的本地数据迁移到 v0.5。
 * ⚠️ 不要在新代码里使用。
 */
export async function getLegacyUserId(nickname, password) {
  const name = String(nickname || '').trim()
  const pwd = String(password || '')
  if (!name || pwd.length < MIN_PASSWORD_LENGTH) return ''

  const slug = await slugifyNickname(name)
  const digest = await hashToHex(`${name}_${pwd}`)
  return `${slug}_${digest.slice(0, 8)}`
}

/** 切换/退出用户：清当前身份，业务数据按昵称保留，可随时切回 */
export function clearUser() {
  setNickname('')
  setUserId('')
}
