<script setup>
/**
 * 破冰助手（Kickstarter）
 *
 * 独立功能：只用自己的 localStorage / sessionStorage，不读写日历的 notice_schedules。
 * 目标：面对长周期任务（高数复习 / ACM 刷题 / 雅思备考）没有动力时，
 * 让 AI 给出一个「纯物理、2 分钟内能完成」的动作 + 一句鼓励。
 */
import { computed, onMounted, ref } from 'vue'
import { addSchedule } from '../modules/storage'

defineProps({
  // 嵌入主布局时隐藏返回栏，并去掉全屏高度
  embedded: { type: Boolean, default: false }
})
import { getBeijingToday } from '../modules/parser'
import { showToast } from '../utils/toast'
import { scopedKey } from '../utils/user'

const STORAGE_KEY = 'kickstarter_tasks_v1'
const STREAK_KEY = 'kickstarter_streak_v1'
const RESULT_KEY = 'kickstarter_last_result_v1'
const MAX_TASKS = 50
const AI_TIMEOUT_MS = 12000
const MAX_ACTION_LEN = 40

const tasks = ref([])
const input = ref('')
const loading = ref(false)
const result = ref(null) // { task, action, cheer, fallback }
const error = ref('')
const streak = ref({ lastDate: '', streak: 0 })

const canStart = computed(() => tasks.value.length > 0 && !loading.value)

// ------------------------------------------------------------------ 日期工具
/** 本地时间 YYYY-MM-DD（offsetDays=-1 即昨天） */
function dateStr(offsetDays = 0) {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

// ------------------------------------------------------------------ 任务池
function loadTasks() {
  try {
    const raw = localStorage.getItem(scopedKey(STORAGE_KEY))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    // 脏数据直接当作空列表，避免整个页面白屏
    return Array.isArray(parsed) ? parsed.filter(t => typeof t === 'string' && t.trim()) : []
  } catch {
    return []
  }
}

function saveTasks() {
  try {
    localStorage.setItem(scopedKey(STORAGE_KEY), JSON.stringify(tasks.value))
  } catch {
    // 隐私模式/存储满时忽略
  }
}

function addTask() {
  const value = input.value.trim()
  if (!value) return
  // trim + 忽略大小写去重
  if (tasks.value.some(t => t.toLowerCase() === value.toLowerCase())) {
    error.value = '这个任务已经在池子里了'
    return
  }
  if (tasks.value.length >= MAX_TASKS) {
    error.value = `任务池最多 ${MAX_TASKS} 个，先删几个吧`
    return
  }
  tasks.value = [value, ...tasks.value]
  input.value = ''
  error.value = ''
  saveTasks()
}

function removeTask(index) {
  tasks.value = tasks.value.filter((_, i) => i !== index)
  saveTasks()
}

// ------------------------------------------------------------------ 连续天数
function loadStreak() {
  try {
    const raw = localStorage.getItem(scopedKey(STREAK_KEY))
    const data = raw ? JSON.parse(raw) : null
    if (data && typeof data === 'object' && typeof data.streak === 'number') {
      return { lastDate: String(data.lastDate || ''), streak: data.streak }
    }
  } catch {
    // 损坏数据当作未开始
  }
  return { lastDate: '', streak: 0 }
}

function saveStreak() {
  try {
    localStorage.setItem(scopedKey(STREAK_KEY), JSON.stringify(streak.value))
  } catch {
    // 忽略
  }
}

function markDone() {
  const today = dateStr(0)
  if (streak.value.lastDate === today) {
    error.value = '今天已经打过卡啦，明天再来'
    return
  }
  // 昨天打过卡则 +1，否则从 1 重新开始
  const next = streak.value.lastDate === dateStr(-1) ? streak.value.streak + 1 : 1
  streak.value = { lastDate: today, streak: next }
  saveStreak()
  error.value = ''
}

// ------------------------------------------------------------------ 结果持久化
function saveResult() {
  try {
    if (result.value) {
      sessionStorage.setItem(scopedKey(RESULT_KEY), JSON.stringify(result.value))
    } else {
      sessionStorage.removeItem(scopedKey(RESULT_KEY))
    }
  } catch {
    // 忽略
  }
}

function loadResult() {
  try {
    const raw = sessionStorage.getItem(scopedKey(RESULT_KEY))
    if (!raw) return null
    const data = JSON.parse(raw)
    return data && data.action ? data : null
  } catch {
    return null
  }
}

// ------------------------------------------------------------------ AI 破冰
const SYSTEM_PROMPT = `你是一个"破冰教练"。用户面对一个长周期大任务（例如高数复习、ACM 刷题、雅思备考），现在完全没有动力，一坐下来就想逃避。

请给出一个【纯物理动作】来帮用户"先让身体动起来"。要求：
1. 必须是纯物理动作，完全不需要动脑：不写字、不思考、不做计划、不回忆、不做题、不制定目标；
2. 动作要在 2 分钟内完成，具体到可以立刻执行，不要说"看书""复习""练习"这种宽泛建议；
3. 不需要购买或安装任何东西，不需要别人配合；
4. 动作可以和大任务沾边，但门槛必须极低。参考示例：
   - 把手机倒扣在桌子上
   - 喝一口水
   - 把高数书翻到第 100 页
   - 打开 IDE 并新建一个文件
   - 站起来伸个懒腰
5. 再配一句不超过 20 字的鼓励，语气轻松，不要说教。

只返回 JSON，格式固定：
{"action": "具体动作", "cheer": "鼓励语"}`

const FALLBACK_ACTIONS = [
  () => `把手机倒扣在桌子上，屏幕朝下。`,
  () => `喝一口水，然后深呼吸三次。`,
  t => `把和「${t}」相关的书翻到第 100 页。`,
  () => `打开 IDE，新建一个空文件。`,
  () => `站起来伸个懒腰，再坐下。`
]

function fallbackResult(task) {
  const action = FALLBACK_ACTIONS[Math.floor(Math.random() * FALLBACK_ACTIONS.length)](task)
  return { task, action, cheer: '先动两分钟，剩下的交给惯性。', fallback: true }
}

/** 兼容 AI 返回 ```json ... ``` 包裹的情况 */
function parseAiJson(content) {
  try {
    return JSON.parse(content)
  } catch {
    const match = String(content).match(/\{[\s\S]*\}/)
    if (!match) throw new Error('AI 返回不是 JSON')
    return JSON.parse(match[0])
  }
}

/** 空值 / 过长（判定为宽泛建议）都视为无效，交给兜底 */
function normalizeAction(raw) {
  const text = String(raw || '').trim()
  if (!text) throw new Error('AI 未返回 action')
  if (text.length > MAX_ACTION_LEN) throw new Error('AI 动作过长，判定为宽泛建议')
  return text
}

async function requestAction(task) {
  if (loading.value) return
  loading.value = true
  error.value = ''

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS)

  try {
    const response = await fetch('/api/deepseek', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `我的大任务是：${task}` }
        ],
        response_format: { type: 'json_object' },
        temperature: 0.9
      })
    })

    if (!response.ok) throw new Error(`接口返回 ${response.status}`)

    const data = await response.json()
    const content = data?.choices?.[0]?.message?.content
    if (!content) throw new Error('AI 返回为空')

    const parsed = parseAiJson(content)
    const action = normalizeAction(parsed.action)

    result.value = {
      task,
      action,
      cheer: String(parsed.cheer || '先动起来，就已经赢了一半。').slice(0, 30),
      fallback: false
    }
  } catch (err) {
    // 网络/超时/格式/过长一律本地兜底，保证按钮永远有反馈
    console.warn('破冰 AI 调用失败，已降级本地动作:', err)
    result.value = fallbackResult(task)
  } finally {
    clearTimeout(timer)
    loading.value = false
    saveResult()
  }
}

/** 巨大按钮：随机抽任务 */
async function startIcebreaker() {
  if (!tasks.value.length) {
    error.value = '任务池是空的，先添加一个任务吧'
    return
  }
  const task = tasks.value[Math.floor(Math.random() * tasks.value.length)]
  await requestAction(task)
}

/** 换一个：锁定当前任务，只换动作 */
async function refreshAction() {
  const task = result.value?.task
  if (!task) return
  await requestAction(task)
}

/** 把当前任务 + 动作加入今天的日程，形成闭环 */
function addToToday() {
  const data = result.value
  if (!data) return

  const today = getBeijingToday()
  addSchedule({
    title: data.task,
    time: today,
    location: '',
    items: [data.action],
    unit: '',
    credit: '',
    isImportant: false,
    isDuration: false,
    startDate: today,
    endDate: '',
    color: '#12a150',
    source: `破冰动作：${data.action}\n鼓励：${data.cheer || ''}`,
    done: false
  })

  showToast(`已加入今日日程：${data.task}`, 'success', 3500)
}

onMounted(() => {
  tasks.value = loadTasks()
  streak.value = loadStreak()
  result.value = loadResult()
})
</script>

<template>
  <section class="kickstarter" :class="{ embedded }">
    <!-- 独立路由时显示返回栏；嵌入主布局时隐藏，避免侧边栏丢失 -->
    <div v-if="!embedded" class="pagebar">
      <RouterLink to="/" class="back-link">← 返回日程</RouterLink>
      <span class="page-name">破冰助手 · Kickstarter</span>
      <span v-if="streak.streak > 0" class="streak-badge">🔥 已连续启动 {{ streak.streak }} 天</span>
    </div>

    <header class="hero">
      <div v-if="embedded && streak.streak > 0" class="streak-badge inline">
        🔥 已连续启动 {{ streak.streak }} 天
      </div>
      <h1>不想开始？先动两分钟。</h1>
      <p class="hero-sub">把最近的大任务丢进池子，让 AI 给你一个「2 分钟就能做完」的纯物理动作。</p>
    </header>

    <!-- 输入区 -->
    <div class="card input-card">
      <textarea
        v-model="input"
        class="task-input"
        rows="3"
        placeholder="最近在啃什么？例如：高数复习 / ACM 刷题 / 雅思备考"
        @keydown.enter.exact.prevent="addTask"
      ></textarea>
      <div class="input-row">
        <span class="hint">{{ tasks.length }} / {{ MAX_TASKS }}</span>
        <button class="add-btn" @click="addTask">添加到任务池</button>
      </div>
    </div>

    <!-- 任务池 -->
    <div class="card list-card">
      <div class="card-head">
        <span class="card-title">任务池</span>
        <span v-if="error" class="error">{{ error }}</span>
      </div>

      <p v-if="!tasks.length" class="empty">还没有任务，先在上面加一个吧。</p>

      <ul v-else class="task-list">
        <li v-for="(task, index) in tasks" :key="task + index" class="task-item">
          <span class="task-text">{{ task }}</span>
          <button class="remove-btn" @click="removeTask(index)">删除</button>
        </li>
      </ul>
    </div>

    <!-- 吸底：结果卡片 + 巨大按钮 -->
    <div class="bottom-dock">
      <transition name="fade">
        <div v-if="result" class="card result-card">
          <div class="result-task">🎯 {{ result.task }}</div>
          <div class="result-action">{{ result.action }}</div>
          <div class="result-cheer">{{ result.cheer }}</div>
          <div v-if="result.fallback" class="result-tip">（网络不给力，先用一个本地小动作顶上）</div>

          <div class="result-actions">
            <button class="ghost-btn" :disabled="loading" @click="refreshAction">换一个</button>
            <button class="done-btn" @click="markDone">✅ 我做到了</button>
          </div>

          <button class="add-today-btn" type="button" @click="addToToday">📅 加入今日日程</button>
        </div>
      </transition>

      <button class="start-btn" :disabled="!canStart" @click="startIcebreaker">
        {{ loading ? '正在想一个动作…' : '我今天没动力，帮我启动' }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.kickstarter {
  min-height: 100vh;
  padding: 20px 24px 0;
  background: #f5f7fb;
  color: #1f2328;
  font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* 嵌入主布局：不再全屏，随右侧内容区滚动 */
.kickstarter.embedded {
  min-height: 100%;
  height: 100%;
  padding: 0;
  background: transparent;
  overflow-y: auto;
}
.streak-badge.inline {
  display: inline-block;
  margin: 0 0 10px;
}

.pagebar { display: flex; align-items: center; gap: 10px; max-width: 820px; margin: 0 auto; width: 100%; }
.back-link {
  padding: 7px 14px; font-size: 13px; color: #57606a; background: #fff;
  border: 1px solid #e6eaf0; border-radius: 9px; text-decoration: none;
}
.back-link:hover { color: #1677ff; background: #f2f7ff; }
.page-name { font-size: 13px; color: #8f959e; }
.streak-badge {
  margin-left: auto; padding: 4px 10px; font-size: 12px;
  color: #9a5b00; background: #fff8e8; border: 1px solid #ffe2ad; border-radius: 999px;
  white-space: nowrap;
}

.hero { max-width: 820px; margin: 0 auto; width: 100%; }
.hero h1 { margin: 0; font-size: 26px; font-weight: 750; letter-spacing: -0.02em; }
.hero-sub { margin: 6px 0 0; font-size: 13px; color: #6b7684; }

.card {
  max-width: 820px; margin: 0 auto; width: 100%;
  background: #fff; border: 1px solid #e9edf3; border-radius: 16px;
  box-shadow: 0 6px 20px rgba(15, 35, 70, 0.05);
  padding: 16px; box-sizing: border-box;
}

.task-input {
  width: 100%; box-sizing: border-box;
  padding: 14px 16px; font-size: 15px; font-family: inherit; color: #1f2328;
  background: #f7f9fc; border: 1px solid #e6eaf0; border-radius: 12px;
  outline: none; resize: none; transition: all 0.2s ease;
}
.task-input:focus { background: #fff; border-color: #91caff; box-shadow: 0 0 0 3px rgba(22, 119, 255, 0.12); }

.input-row { display: flex; align-items: center; justify-content: space-between; margin-top: 10px; }
.hint { font-size: 12px; color: #9aa4af; }
.add-btn {
  padding: 9px 18px; font-size: 13px; color: #fff; background: #1677ff;
  border: none; border-radius: 10px; cursor: pointer; font-family: inherit;
  box-shadow: 0 4px 12px rgba(22, 119, 255, 0.24);
}
.add-btn:hover { background: #0f5fd6; }

.card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.card-title { font-size: 14px; font-weight: 700; }
.error { font-size: 12px; color: #dc2626; }

.empty { margin: 12px 0 0; font-size: 13px; color: #9aa4af; }
.task-list { list-style: none; margin: 12px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.task-item {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 12px; background: #fbfcfd; border: 1px solid #eef1f5; border-radius: 10px;
}
.task-text { flex: 1; min-width: 0; font-size: 14px; word-break: break-word; }
.remove-btn {
  flex-shrink: 0; padding: 4px 10px; font-size: 12px; color: #b42318;
  background: #fff5f4; border: 1px solid #ffd6d2; border-radius: 8px; cursor: pointer; font-family: inherit;
}
.remove-btn:hover { background: #ffe9e6; }

/* 吸底容器：结果卡片 + 巨大按钮 */
.bottom-dock {
  position: sticky;
  bottom: 0;
  z-index: 10;
  max-width: 820px;
  margin: 0 auto;
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 0 calc(12px + env(safe-area-inset-bottom));
  background: linear-gradient(180deg, rgba(245, 247, 251, 0) 0%, #f5f7fb 20%, #f5f7fb 100%);
}

.result-card { border-color: #cfe3ff; background: linear-gradient(180deg, #f7fbff, #ffffff); }
.result-task { font-size: 12px; color: #1677ff; font-weight: 600; }
.result-action { margin-top: 8px; font-size: 20px; line-height: 1.5; font-weight: 700; color: #1f2328; word-break: break-word; }
.result-cheer { margin-top: 10px; font-size: 13px; color: #6b7684; }
.result-tip { margin-top: 8px; font-size: 11px; color: #9aa4af; }
.add-today-btn {
  width: 100%; margin-top: 10px; padding: 8px;
  font-size: 12.5px; color: #12a150; background: #eefaf2;
  border: 1px solid #c9efd7; border-radius: 9px;
  cursor: pointer; font-family: inherit;
}
.add-today-btn:hover { background: #e2f6ea; }

.result-actions { display: flex; gap: 8px; margin-top: 12px; }
.ghost-btn {
  padding: 8px 16px; font-size: 13px; color: #1677ff; background: #f2f7ff;
  border: 1px solid #d6e6ff; border-radius: 10px; cursor: pointer; font-family: inherit;
  transition: background 0.15s ease;
}
.ghost-btn:hover:not(:disabled) { background: #e8f2ff; }
.ghost-btn:disabled { opacity: 0.55; cursor: not-allowed; }

.done-btn {
  padding: 8px 16px; font-size: 13px; color: #fff; background: #12a150;
  border: none; border-radius: 10px; cursor: pointer; font-family: inherit;
  box-shadow: 0 4px 12px rgba(18, 161, 80, 0.24);
  transition: background 0.15s ease;
}
.done-btn:hover { background: #0f8a45; }

.start-btn {
  width: 100%; padding: 24px 20px;
  font-size: 22px; font-weight: 800; letter-spacing: 0.02em;
  color: #fff; border: none; border-radius: 18px; cursor: pointer; font-family: inherit;
  background: linear-gradient(135deg, #1677ff 0%, #12a150 100%);
  box-shadow: 0 14px 34px rgba(22, 119, 255, 0.32);
  transition: transform 0.16s ease, box-shadow 0.16s ease, opacity 0.16s ease;
}
.start-btn:hover:not(:disabled) { transform: translateY(-2px); box-shadow: 0 18px 40px rgba(22, 119, 255, 0.38); }
.start-btn:active:not(:disabled) { transform: translateY(0); }
.start-btn:disabled { opacity: 0.55; cursor: not-allowed; box-shadow: none; }

.fade-enter-active, .fade-leave-active { transition: opacity 0.25s ease, transform 0.25s ease; }
.fade-enter-from, .fade-leave-to { opacity: 0; transform: translateY(8px); }

@media (max-width: 640px) {
  .kickstarter { padding: 14px 12px 0; }
  .hero h1 { font-size: 21px; }
  .start-btn { padding: 20px 16px; font-size: 18px; }
  .result-action { font-size: 17px; }
  .streak-badge { font-size: 11px; padding: 3px 8px; }
}
</style>
