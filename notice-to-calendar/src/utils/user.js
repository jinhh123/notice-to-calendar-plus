// 用户身份：昵称（界面展示）+ userId（云端 KV key）
//
// 存储约定：
//   localStorage['current_user_nickname'] = '洪哥'         ← 界面展示
//   localStorage['current_user_id']       = 'hongge_3921'  ← 云端 key（拼音 + 4 位随机数）
//   localStorage['user_id_map']           = {"洪哥":"hongge_3921"} ← 昵称→userId 映射，切回不丢数据
//   localStorage[`user_${userId}_${key}`] = ...             ← 业务数据按用户隔离

export const NICKNAME_KEY = 'current_user_nickname'
export const USER_ID_KEY = 'current_user_id'
const USER_MAP_KEY = 'user_id_map'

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
  if (value) safeSet(NICKNAME_KEY, value)
  else {
    try {
      localStorage.removeItem(NICKNAME_KEY)
    } catch {
      // 忽略
    }
  }
  return value
}

export function getUserId() {
  return String(safeGet(USER_ID_KEY) || '').trim()
}

export function setUserId(id) {
  if (id) safeSet(USER_ID_KEY, String(id))
  else {
    try {
      localStorage.removeItem(USER_ID_KEY)
    } catch {
      // 忽略
    }
  }
}

/**
 * 业务 key 加用户前缀，隔离不同用户。
 *   user_洪哥_notice_schedules
 * 说明：按昵称隔离（改昵称 = 切换身份），切回同一昵称数据仍在。
 */
export function scopedKey(key) {
  const nickname = getNickname()
  return nickname ? `user_${nickname}_${key}` : String(key)
}

/** 昵称转拼音（洪哥 → hongge）；pinyin-pro 动态加载，失败时用稳定 hash 兜底 */
export async function slugifyNickname(nickname) {
  const raw = String(nickname || '').trim()
  if (!raw) return ''

  let base = ''
  try {
    // tiny-pinyin 体积小（gzip 约 10KB），动态加载，只在首次登录时下载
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

  // 兜底：无法转写时用稳定 hash，保证同一个昵称永远得到同一个前缀
  let hash = 0
  for (const ch of raw) hash = (hash * 31 + ch.codePointAt(0)) >>> 0
  return 'u' + hash.toString(36)
}

function loadUserMap() {
  try {
    const raw = localStorage.getItem(USER_MAP_KEY)
    const data = raw ? JSON.parse(raw) : null
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

function saveUserMap(map) {
  safeSet(USER_MAP_KEY, JSON.stringify(map))
}

/**
 * 生成/复用 userId：hongge_3921
 * - 同一昵称切走再切回，复用映射里的旧 id，不丢本地数据；
 * - 新昵称生成「拼音 + 4 位随机数」，避免撞车。
 */
export async function ensureUserId(nickname) {
  const name = String(nickname || '').trim()
  if (!name) return ''

  const map = loadUserMap()
  const mapped = String(map[name] || '').trim()
  if (mapped) {
    setUserId(mapped)
    return mapped
  }

  const slug = await slugifyNickname(name)
  const used = new Set(Object.values(map).map(String))
  let id = ''
  for (let i = 0; i < 5; i++) {
    const candidate = `${slug}_${Math.floor(1000 + Math.random() * 9000)}`
    if (!used.has(candidate)) {
      id = candidate
      break
    }
  }
  if (!id) id = `${slug}_${Date.now().toString().slice(-4)}`

  map[name] = id
  saveUserMap(map)
  setUserId(id)
  return id
}

/** 切换/退出用户：只清当前昵称与 userId，数据与映射保留，切回不丢 */
export function clearUser() {
  setNickname('')
  setUserId('')
}
