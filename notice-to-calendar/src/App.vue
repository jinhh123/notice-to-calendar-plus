<script setup>
/**
 * 应用根组件：昵称 + 密码登录 + 本地优先云同步 + 路由出口。
 *
 * 身份：userId = 拼音昵称 + SHA-256(昵称_密码) 前 8 位，纯前端计算，密码绝不上传。
 *
 * 同步策略：
 *   1. 页面永远先读本地 localStorage（毫秒级，不等待网络）；
 *   2. onMounted / 路由变化后台拉取云端，updatedAt 更新才覆盖本地并刷新；
 *   3. 业务写完本地后 dispatch 'kb:data-changed'，这里防抖 2 秒推送云端；
 *   4. 任何同步失败只提示「离线模式」，绝不影响页面使用。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { showToast } from './utils/toast'
import {
  getNickname,
  setNickname,
  loadUserId,
  setUserId,
  getUserId,
  clearUser,
  scopedKey
} from './utils/user'
import { pullRemote, pushRemote } from './utils/cloudSync'
import { loadSchedules, saveSchedules } from './modules/storage'

const route = useRoute()
const nickname = ref(getNickname())
const loginInput = ref('')
const passwordInput = ref('')
const loggingIn = ref(false)
const needLogin = ref(!nickname.value)

const META_BASE = 'sync_meta'
const PENDING_BASE = 'sync_pending_push'
const PUSH_DELAY = 2000
const PULL_THROTTLE = 5000
const RETRY_INTERVAL = 30000

let pushTimer = null
let retryTimer = null
let applyingRemote = false
let lastPullAt = 0

// ------------------------------------------------------------------ 同步状态指示
const syncState = ref('idle') // idle / syncing / online / offline
const syncIcon = computed(() => {
  if (syncState.value === 'syncing') return '🔄'
  if (syncState.value === 'offline') return '⚡'
  return '☁️'
})
const syncLabel = computed(() => {
  if (syncState.value === 'syncing') return '正在同步…'
  if (syncState.value === 'offline') return '离线模式，数据已存本地'
  return '已同步'
})

// ------------------------------------------------------------------ PWA 安装
const showInstallHint = ref(false)
let deferredPrompt = null

function onBeforeInstall(event) {
  // 延迟安装横幅：先存事件，用户点「添加」时再调用 prompt()。
  // Chrome 控制台的 "preventDefault() called..." 是预期提示，不是报错。
  event.preventDefault()
  deferredPrompt = event
  showInstallHint.value = true
}

async function installPwa() {
  if (!deferredPrompt) {
    showInstallHint.value = false
    return
  }
  deferredPrompt.prompt()
  try {
    await deferredPrompt.userChoice
  } catch {
    // 用户取消，忽略
  }
  deferredPrompt = null
  showInstallHint.value = false
}

// ------------------------------------------------------------------ 同步元数据
function metaKey() {
  return scopedKey(META_BASE)
}

function readMeta() {
  try {
    const raw = localStorage.getItem(metaKey())
    const data = raw ? JSON.parse(raw) : null
    return { updatedAt: Number(data?.updatedAt || 0) }
  } catch {
    return { updatedAt: 0 }
  }
}

function writeMeta(updatedAt) {
  try {
    localStorage.setItem(metaKey(), JSON.stringify({ updatedAt }))
  } catch {
    // 隐私模式/存储满时忽略
  }
}

// ------------------------------------------------------------------ 待推送标记（持久化）
function pendingKey() {
  return scopedKey(PENDING_BASE)
}

function setPending(flag) {
  try {
    if (flag) localStorage.setItem(pendingKey(), '1')
    else localStorage.removeItem(pendingKey())
  } catch {
    // 忽略
  }
}

function hasPending() {
  try {
    return localStorage.getItem(pendingKey()) === '1'
  } catch {
    return false
  }
}

/** 首次登录时，把历史数据迁移到当前 userId 名下 */
function migrateLegacySchedules() {
  try {
    const target = scopedKey('notice_schedules')
    if (localStorage.getItem(target)) return // 已有目标数据，不覆盖

    const nickname = getNickname()
    const candidates = [
      'notice_schedules',                                  // 最早的无前缀数据
      nickname ? `user_${nickname}_notice_schedules` : ''  // 上一版「昵称前缀」数据
    ].filter(Boolean)

    for (const key of candidates) {
      const legacy = localStorage.getItem(key)
      if (legacy) {
        localStorage.setItem(target, legacy)
        // P0-2：同步写入本地版本时间，避免随后 pull 判定「本地更旧」而覆盖刚迁移的数据
        writeMeta(Date.now())
        return
      }
    }
  } catch {
    // 忽略
  }
}

// ------------------------------------------------------------------ 拉取
async function pullAndApply() {
  const userId = loadUserId()
  if (!userId) return

  syncState.value = 'syncing'
  const remote = await pullRemote(userId)
  if (!remote) {
    // 离线 / KV 未绑定 / 无云端数据：按浏览器在线状态显示，不影响本地使用
    syncState.value = navigator.onLine ? 'online' : 'offline'
    return
  }

  const localMeta = readMeta()
  if (remote.updatedAt <= localMeta.updatedAt) {
    syncState.value = 'online'
    return // 本地更新，跳过
  }

  // 云端数据必须是数组；null/对象/字符串等脏数据一律保留本地，绝不覆盖清空
  if (!Array.isArray(remote.data)) {
    console.warn('[sync] 云端数据不是数组，已保留本地数据：', remote.data)
    syncState.value = 'online'
    return
  }

  applyingRemote = true
  try {
    saveSchedules(remote.data)
    writeMeta(remote.updatedAt)
  } finally {
    applyingRemote = false
  }

  syncState.value = 'online'
  window.dispatchEvent(new CustomEvent('kb:data-replaced'))
  showToast('已从云端同步最新日程', 'success')
}

/** 路由刷新/切换时按需拉取，5 秒内不重复请求 */
async function pullIfNeeded() {
  const now = Date.now()
  if (now - lastPullAt < PULL_THROTTLE) return
  lastPullAt = now
  await pullAndApply()
}

// 每次路由变化（含 F5 刷新后首次渲染）都尝试拉取云端
watch(() => route.fullPath, () => {
  pullIfNeeded()
})

// ------------------------------------------------------------------ 推送（防抖 2s）
function schedulePush() {
  const userId = loadUserId()
  if (!userId) return

  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = setTimeout(async () => {
    pushTimer = null
    const data = loadSchedules()
    const serverUpdatedAt = await pushRemote(userId, data)
    if (serverUpdatedAt) {
      setPending(false)
      writeMeta(serverUpdatedAt) // 以服务端时间戳为准
      syncState.value = 'online'
    } else {
      setPending(true)
      syncState.value = 'offline'
      showToast('当前处于离线模式，数据已存本地', 'info', 5000)
    }
  }, PUSH_DELAY)
}

function onDataChanged() {
  if (applyingRemote) return
  schedulePush()
}

function onOnline() {
  if (hasPending()) {
    schedulePush()
  }
}

/** 离线补推：每 30 秒检查一次持久化的 pending 标记 */
function startRetry() {
  if (retryTimer) return
  retryTimer = setInterval(() => {
    if (loadUserId() && hasPending()) {
      schedulePush()
    }
  }, RETRY_INTERVAL)
}

// ------------------------------------------------------------------ 登录
async function handleLogin() {
  const name = loginInput.value.trim()
  const password = passwordInput.value

  if (!name) {
    showToast('请输入昵称', 'error')
    return
  }
  if (!password) {
    showToast('请输入密码', 'error')
    return
  }
  if (loggingIn.value) return

  loggingIn.value = true
  try {
    // 纯本地计算 userId：密码只参与哈希，绝不发往云端
    const userId = await getUserId(name, password)
    if (!userId) throw new Error('生成用户标识失败')

    setNickname(name)
    setUserId(userId)
    migrateLegacySchedules()

    nickname.value = getNickname()
    needLogin.value = false

    // 新身份：各页面按新前缀重读本地，再拉云端
    window.dispatchEvent(new CustomEvent('kb:data-replaced'))
    await pullAndApply()
    // 该身份若有离线遗留的待推送数据，登录后补推
    if (hasPending()) schedulePush()
  } catch (err) {
    showToast(`登录失败：${err?.message || err}`, 'error')
  } finally {
    loggingIn.value = false
  }
}

async function copyUserId() {
  const id = loadUserId()
  if (!id) return
  try {
    await navigator.clipboard.writeText(id)
    showToast(`已复制用户 ID：${id}`, 'success', 4000)
  } catch {
    showToast('复制失败，请手动记录', 'error')
  }
}

function handleSwitchUser() {
  clearUser()
  nickname.value = ''
  loginInput.value = ''
  passwordInput.value = ''
  needLogin.value = true
  if (pushTimer) clearTimeout(pushTimer)
}

onMounted(async () => {
  window.addEventListener('kb:data-changed', onDataChanged)
  window.addEventListener('online', onOnline)
  window.addEventListener('beforeinstallprompt', onBeforeInstall)

  if (!needLogin.value) {
    if (!loadUserId()) {
      // 身份不完整（例如只残留昵称），回到登录页重新输入密码
      needLogin.value = true
    } else {
      migrateLegacySchedules()
      await pullIfNeeded()
      // 上次离线遗留的待推送数据，启动时补推
      if (hasPending()) schedulePush()
    }
  }

  startRetry()
})

onBeforeUnmount(() => {
  window.removeEventListener('kb:data-changed', onDataChanged)
  window.removeEventListener('online', onOnline)
  window.removeEventListener('beforeinstallprompt', onBeforeInstall)
  if (pushTimer) clearTimeout(pushTimer)
  if (retryTimer) {
    clearInterval(retryTimer)
    retryTimer = null
  }
})
</script>

<template>
  <!-- 首次使用：昵称 + 密码登录 -->
  <div v-if="needLogin" class="login-mask">
    <div class="login-card">
      <div class="login-logo">📅</div>
      <h1>通知随手记</h1>
      <p class="login-sub">昵称 + 密码 会生成一个固定身份，数据按身份隔离并同步到云端。</p>

      <input
        v-model="loginInput"
        class="login-input"
        maxlength="20"
        placeholder="例如：User1"
        @keyup.enter="handleLogin"
      />
      <input
        v-model="passwordInput"
        class="login-input"
        type="password"
        maxlength="32"
        placeholder="设置一个简单密码"
        @keyup.enter="handleLogin"
      />
      <p class="login-hint">请牢记此密码，换设备登录需输入相同密码才能同步数据。</p>
      <p class="login-warn">⚠️ 忘记密码将无法找回云端数据（本地数据仍保留）</p>

      <button class="login-btn" :disabled="loggingIn" @click="handleLogin">
        {{ loggingIn ? '正在准备…' : '开始使用' }}
      </button>
      <p class="login-tip">数据本地优先，断网也能正常用。</p>
    </div>
  </div>

  <!-- 已登录：页面 + 右上角用户标签 -->
  <template v-else>
    <div class="user-chip">
      <span class="sync-state" :class="syncState" :title="syncLabel">{{ syncIcon }}</span>
      <span class="user-name">👤 {{ nickname }}</span>
      <button class="user-copy" title="复制我的用户 ID（换设备登录时用来核对）" @click="copyUserId">📋</button>
      <button class="user-switch" @click="handleSwitchUser">切换</button>
    </div>

    <!-- PWA 安装提示（仅支持 beforeinstallprompt 的浏览器显示） -->
    <div v-if="showInstallHint" class="install-hint">
      <span class="install-text">📲 把「通知随手记」添加到主屏幕，随时查日程</span>
      <button type="button" class="install-add" @click="installPwa">添加</button>
      <button type="button" class="install-close" aria-label="关闭" @click="showInstallHint = false">✕</button>
    </div>

    <RouterView />
  </template>
</template>

<style scoped>
/* 登录遮罩 */
.login-mask {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: #f5f7fb;
  font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
  box-sizing: border-box;
}
.login-card {
  width: min(420px, 100%);
  padding: 40px 32px;
  text-align: center;
  background: #fff;
  border: 1px solid #e9edf3;
  border-radius: 20px;
  box-shadow: 0 12px 40px rgba(15, 35, 70, 0.08);
  box-sizing: border-box;
}
.login-logo { font-size: 44px; line-height: 1; }
.login-card h1 { margin: 14px 0 8px; font-size: 24px; font-weight: 800; color: #1f2328; }
.login-sub { margin: 0 0 22px; font-size: 13px; line-height: 1.7; color: #8f959e; }
.login-input {
  width: 100%;
  box-sizing: border-box;
  padding: 13px 16px;
  font-size: 15px;
  font-family: inherit;
  color: #1f2328;
  background: #f7f9fc;
  border: 1px solid #e6eaf0;
  border-radius: 12px;
  outline: none;
  transition: all 0.2s ease;
}
.login-input + .login-input { margin-top: 10px; }
.login-input:focus {
  background: #fff;
  border-color: #91caff;
  box-shadow: 0 0 0 3px rgba(22, 119, 255, 0.12);
}
.login-hint {
  margin: 10px 0 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: #9aa4af;
  text-align: left;
}
.login-btn {
  width: 100%;
  margin-top: 16px;
  padding: 14px;
  font-size: 15px;
  font-weight: 700;
  color: #fff;
  background: linear-gradient(135deg, #1677ff 0%, #12a150 100%);
  border: none;
  border-radius: 12px;
  cursor: pointer;
  font-family: inherit;
  box-shadow: 0 8px 22px rgba(22, 119, 255, 0.28);
}
.login-btn:disabled { opacity: 0.6; cursor: not-allowed; box-shadow: none; }
.login-tip { margin: 14px 0 0; font-size: 11px; color: #b0b7c0; }
.login-warn { margin: 6px 0 0; font-size: 11px; line-height: 1.5; color: #d97706; text-align: left; }

/* 右上角用户标签 */
.user-chip {
  position: fixed;
  top: 14px;
  right: 16px;
  z-index: 50;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px 5px 12px;
  font-size: 12px;
  color: #57606a;
  background: rgba(255, 255, 255, 0.92);
  border: 1px solid #e6eaf0;
  border-radius: 999px;
  box-shadow: 0 2px 10px rgba(15, 35, 70, 0.06);
  backdrop-filter: blur(6px);
}
.user-switch {
  padding: 3px 10px;
  font-size: 11px;
  color: #1677ff;
  background: #f2f7ff;
  border: 1px solid #d6e6ff;
  border-radius: 999px;
  cursor: pointer;
  font-family: inherit;
}
.user-switch:hover { background: #e8f2ff; }
.user-copy {
  width: 22px;
  height: 22px;
  padding: 0;
  font-size: 11px;
  background: #f4f5f7;
  border: none;
  border-radius: 50%;
  cursor: pointer;
  flex-shrink: 0;
}
.user-copy:hover { background: #e9edf3; }

/* 同步状态云朵 */
.sync-state {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  font-size: 12px;
  border-radius: 50%;
  flex-shrink: 0;
}
.sync-state.syncing { animation: sync-pulse 1s ease-in-out infinite; }
.sync-state.offline { background: #fff7e8; }
.sync-state.online { background: #eefaf2; }
@keyframes sync-pulse { 50% { opacity: 0.4; } }

/* PWA 安装提示 */
.install-hint {
  position: fixed;
  top: 56px;
  left: 16px;
  right: 16px;
  z-index: 49;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  font-size: 12.5px;
  color: #1f2328;
  background: #fff;
  border: 1px solid #e6eaf0;
  border-radius: 12px;
  box-shadow: 0 8px 24px rgba(15, 35, 70, 0.1);
}
.install-text { flex: 1; min-width: 0; }
.install-add {
  padding: 5px 12px;
  font-size: 12px;
  color: #fff;
  background: #1677ff;
  border: none;
  border-radius: 999px;
  cursor: pointer;
  font-family: inherit;
  flex-shrink: 0;
}
.install-close {
  width: 22px;
  height: 22px;
  padding: 0;
  font-size: 11px;
  color: #8f959e;
  background: #f4f5f7;
  border: none;
  border-radius: 50%;
  cursor: pointer;
  flex-shrink: 0;
}
</style>
