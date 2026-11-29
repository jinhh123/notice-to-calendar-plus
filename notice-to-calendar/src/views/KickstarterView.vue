<script setup>
/**
 * 破冰助手（Kickstarter）
 *
 * 独立功能：只用自己的 localStorage，不读写日历的 notice_schedules。
 * 目标：面对长周期任务（高数复习 / ACM 刷题 / 雅思备考）没有动力时，
 * 让 AI 给出一个「2 分钟内能完成的物理动作」+ 一句鼓励。
 */
import { computed, onMounted, ref } from 'vue'

const STORAGE_KEY = 'kickstarter_tasks_v1'
const MAX_TASKS = 50
const AI_TIMEOUT_MS = 8000

const tasks = ref([])
const input = ref('')
const loading = ref(false)
const result = ref(null) // { task, action, cheer, fallback }
const error = ref('')

const canStart = computed(() => tasks.value.length > 0 && !loading.value)

// ------------------------------------------------------------------ 任务池
function loadTasks() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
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
    localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks.value))
  } catch {
    // 隐私模式/存储满时忽略
  }
}

function addTask() {
  const value = input.value.trim()
  if (!value) return
  if (tasks.value.includes(value)) {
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

// ------------------------------------------------------------------ AI 破冰
const SYSTEM_PROMPT = `你是一个"破冰教练"。用户面对一个长周期大任务（例如高数复习、ACM 刷题、雅思备考），现在完全没有动力。

请给出一个【2 分钟内就能完成的、具体的物理动作】来帮用户启动。要求：
1. 必须是物理动作，绝对不要说"看书""复习""练习""制定计划"这种宽泛建议；
2. 必须具体到可以立刻执行（例如："把高数书翻到第 40 页，用红笔圈出例题 1"）；
3. 不需要购买任何东西，不需要打开电脑软件，不需要别人配合；
4. 再配一句不超过 20 字的鼓励，语气轻松，不要说教。

只返回 JSON，格式固定：
{"action": "具体动作", "cheer": "鼓励语"}`

const FALLBACK_ACTIONS = [
  t => `把和「${t}」相关的资料打开，翻到昨天停下的那一页。`,
  t => `在纸上写一句「${t}」今天最小的目标，只写一句。`,
  t => `把手机调成静音，放到伸手够不到的地方，计时 2 分钟。`,
  t => `拿出笔，在「${t}」的资料上圈出一个你最先要解决的点。`,
  t => `站起来喝口水，回来把桌面只留下「${t}」要用的东西。`
]

function fallbackResult(task) {
  const action = FALLBACK_ACTIONS[Math.floor(Math.random() * FALLBACK_ACTIONS.length)](task)
  return { task, action, cheer: '先动两分钟，剩下的交给惯性。', fallback: true }
}

async function startIcebreaker() {
  if (!tasks.value.length) {
    error.value = '任务池是空的，先添加一个任务吧'
    return
  }
  if (loading.value) return

  loading.value = true
  error.value = ''
  result.value = null

  const task = tasks.value[Math.floor(Math.random() * tasks.value.length)]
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

    const parsed = JSON.parse(content)
    if (!parsed.action) throw new Error('AI 未返回 action')

    result.value = {
      task,
      action: String(parsed.action),
      cheer: String(parsed.cheer || '先动起来，就已经赢了一半。'),
      fallback: false
    }
  } catch (err) {
    // 网络/超时/格式错误一律本地兜底，保证按钮永远有反馈
    console.warn('破冰 AI 调用失败，已降级本地动作:', err)
    result.value = fallbackResult(task)
  } finally {
    clearTimeout(timer)
    loading.value = false
  }
}

onMounted(() => {
  tasks.value = loadTasks()
})
</script>

<template>
  <section class="kickstarter">
    <div class="pagebar">
      <RouterLink to="/" class="back-link">← 返回日程</RouterLink>
      <span class="page-name">破冰助手 · Kickstarter</span>
    </div>

    <header class="hero">
      <h1>不想开始？先动两分钟。</h1>
      <p class="hero-sub">把最近的大任务丢进池子，让 AI 给你一个「2 分钟就能做完」的物理动作。</p>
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

    <!-- AI 结果 -->
    <transition name="fade">
      <div v-if="result" class="card result-card">
        <div class="result-task">🎯 {{ result.task }}</div>
        <div class="result-action">{{ result.action }}</div>
        <div class="result-cheer">{{ result.cheer }}</div>
        <div v-if="result.fallback" class="result-tip">（网络不给力，先用一个本地小动作顶上）</div>
      </div>
    </transition>

    <!-- 巨大启动按钮 -->
    <div class="action-wrap">
      <button class="start-btn" :disabled="!canStart" @click="startIcebreaker">
        {{ loading ? '正在想一个动作…' : '我今天没动力，帮我启动' }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.kickstarter {
  min-height: 100vh;
  padding: 20px 24px 40px;
  background: #f5f7fb;
  color: #1f2328;
  font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.pagebar { display: flex; align-items: center; gap: 10px; max-width: 820px; margin: 0 auto; width: 100%; }
.back-link {
  padding: 7px 14px; font-size: 13px; color: #57606a; background: #fff;
  border: 1px solid #e6eaf0; border-radius: 9px; text-decoration: none;
}
.back-link:hover { color: #1677ff; background: #f2f7ff; }
.page-name { font-size: 13px; color: #8f959e; }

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

.result-card { border-color: #cfe3ff; background: linear-gradient(180deg, #f7fbff, #ffffff); }
.result-task { font-size: 12px; color: #1677ff; font-weight: 600; }
.result-action { margin-top: 8px; font-size: 20px; line-height: 1.5; font-weight: 700; color: #1f2328; }
.result-cheer { margin-top: 10px; font-size: 13px; color: #6b7684; }
.result-tip { margin-top: 8px; font-size: 11px; color: #9aa4af; }

.action-wrap { max-width: 820px; margin: 4px auto 0; width: 100%; }
.start-btn {
  width: 100%; padding: 26px 20px;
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
  .kickstarter { padding: 14px 12px 28px; }
  .hero h1 { font-size: 21px; }
  .start-btn { padding: 22px 16px; font-size: 18px; }
  .result-action { font-size: 17px; }
}
</style>
