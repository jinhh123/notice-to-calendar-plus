// 当前用 localStorage，后续可换 IndexedDB 或云端，调用方不用改。
// 数据 key 按用户隔离：user_${nickname}_notice_schedules

import { scopedKey } from '../utils/user'

const BASE_KEY = 'notice_schedules'

function storageKey() {
  return scopedKey(BASE_KEY)
}

export function loadSchedules() {
  try {
    const raw = localStorage.getItem(storageKey())
    if (!raw) return []
    const parsed = JSON.parse(raw)
    // 数据结构被手动改坏时同样不能崩，直接当作空列表
    // 数组元素也要校验：过滤掉 null/字符串等非对象，避免渲染层取属性时白屏
    return Array.isArray(parsed) ? parsed.filter(i => i && typeof i === 'object') : []
  } catch (err) {
    console.warn('本地日程数据读取失败，已降级为空列表:', err)
    return []
  }
}

export function saveSchedules(list) {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(list))
  } catch (err) {
    console.warn('本地日程数据写入失败:', err)
    return
  }

  // 通知上层（App.vue）：数据变了，防抖 2 秒后推送云端
  try {
    window.dispatchEvent(new CustomEvent('kb:data-changed'))
  } catch {
    // 非浏览器环境忽略
  }
}

export function addSchedule(item) {
  const list = loadSchedules()
  // 用 UUID 代替 Date.now()：同一毫秒并发写入也不会撞 id，避免误删两条
  item.id = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`
  list.unshift(item)
  saveSchedules(list)
  return list
}

export function removeSchedule(id) {
  const list = loadSchedules().filter(i => i.id !== id)
  saveSchedules(list)
  return list
}
export function updateSchedule(id, updates) {
  const list = loadSchedules()
  const index = list.findIndex(i => i.id === id)
  if (index !== -1) {
    list[index] = { ...list[index], ...updates }
    saveSchedules(list)
  }
  return list
}
