<script setup>
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ChatWindow from '../components/ChatWindow.vue'
import CalendarView from '../components/CalendarView.vue'
import TimelineView from '../components/TimelineView.vue'
import TimetableView from './TimetableView.vue'
import KickstarterView from './KickstarterView.vue'
import ControlView from './ControlView.vue'
import SettingsView from './SettingsView.vue'
import {
  parseText,
  normalizeDate,
  getBeijingToday,
  dayNumberToString,
  weekdayOfDayNumber
} from '../modules/parser'
import { loadSchedules, addSchedule, removeSchedule, updateSchedule, saveSchedules } from '../modules/storage'
import { scopedKey } from '../utils/user'
// 注意：这里假设你已经把 ics.js 改成了 exporter.js 并实现了图片导出。如果还没改，这行会报错，请告诉我。
import { exportToImage } from '../modules/exporter'
import { exportToICS } from '../modules/icsExporter'
import { showToast } from '../utils/toast'

const route = useRoute()
const schedules = ref(loadSchedules())
const selectedDay = ref(null)
const editingIds = ref(new Set()) // 详情弹窗里处于「编辑态」的日程 id
const guideDismissed = ref(false) // 首次引导是否已被关闭
// 支持 /?view=timetable 直链（旧 /timetable 路由会重定向到这里）
const initialView = String(route.query.view || '')
const VIEWS = ['calendar', 'timeline', 'list', 'timetable', 'kickstarter', 'console', 'settings']
const currentView = ref(VIEWS.includes(initialView) ? initialView : 'calendar')
const sidebarCollapsed = ref(false) // 新增：控制侧边栏折叠
const chatWindowRef = ref(null) // 新增：用于向聊天窗口回写提示消息
const isParsing = ref(false) // 解析中：防重复提交
const drawerOpen = ref(false) // 移动端抽屉是否展开
const quickAddOpen = ref(false) // 移动端「录入日程」底部抽屉
const quickText = ref('') // 底部抽屉的输入内容
const quickStartDate = ref('') // 从「空天新建」进入时预填的日期
const sheetTextareaRef = ref(null) // 用于聚焦时滚动，避开 iOS 键盘
const exporting = ref(false) // 导出图片中，防连点
const pendingDelete = ref(null) // 自定义删除确认条 { id, title }
const undoState = ref(null) // 删除后的撤销条 { item, index, title }
let undoTimer = null

// 日程的日期键：持续日程取 startDate，单日日程从 time 归一化
function dateKey(s) {
  return s.startDate || normalizeDate(s.time) || ''
}

// 去重：标题 + 日期完全一致视为同一条
function isDuplicate(item) {
  const key = dateKey(item)
  if (!key) return false
  return schedules.value.some(s => (s.title || '') === (item.title || '') && dateKey(s) === key)
}

/** 返回 true 表示成功写入，false 表示重复/失败（供移动端抽屉决定是否收起） */
async function handleSend(text, fallbackStartDate = '') {
  // ChatWindow 已禁用按钮，这里再挡一次，防止任何途径的重复触发
  if (isParsing.value) return false
  isParsing.value = true

  try {
    // 调用 AI 解析
    const parsed = await parseText(text)
    if (!parsed) throw new Error('未识别到有效的时间信息')

    // 从「空天新建」进入：解析结果没带日期时，用点击的那天兜底
    if (fallbackStartDate && !parsed.startDate && !parsed.time) {
      parsed.startDate = fallbackStartDate
      parsed.isDuration = false
    }

    // 失败拦截：既没有时间也没有起始日期，一律视为无效
    if (!parsed.time && !parsed.startDate) {
      throw new Error('未识别到有效的时间信息')
    }

    // 去重：已存在则不重复写入
    if (isDuplicate(parsed)) {
      chatWindowRef.value?.addAiMessage('⚠️ 该日程已存在：' + parsed.title)
      showToast('该日程已存在', 'info')
      return false
    }

    // 只有通过校验才写入存储
    schedules.value = addSchedule(parsed)

    // 走了本地降级时给出更友好的提示（AI 超时 / Key 额度 / 接口异常都会走到这里）
    if (parsed.isFallback) {
      chatWindowRef.value?.addAiMessage('⚡ AI 服务暂不可用，已用本地正则解析（结果可能不够精确）')
      showToast('AI 服务暂不可用，已用本地正则解析', 'info', 4000)
    }

    // 成功反馈
    chatWindowRef.value?.addAiMessage('✅ 已添加：' + parsed.title)
    showToast('已添加：' + parsed.title, 'success')
    return true
  } catch (err) {
    // 解析异常 / 文本无效，统一拦在这里：只提示，绝不落库
    console.error('解析失败:', err)
    chatWindowRef.value?.addAiMessage('❌ 未识别到有效的时间信息，请补充具体的日期或时间。')
    showToast('未识别到有效的时间信息，请补充日期', 'error')
    return false
  } finally {
    // 无论成功失败都要解锁，否则按钮会一直停在「解析中…」
    isParsing.value = false
    chatWindowRef.value?.setLoading(false)
  }
}

/** 生成一个「下周三」的完整示例（动态日期，不会过期） */
function buildSampleText() {
  const today = getBeijingToday()
  const [y, m, d] = today.split('-').map(Number)
  const todayNum = Math.floor(Date.UTC(y, m - 1, d) / 86400000)
  const weekday = weekdayOfDayNumber(todayNum)

  // 下一个周三（今天是周三时取 7 天后）
  let diff = (3 - weekday + 7) % 7
  if (diff === 0) diff = 7

  const dateStr = dayNumberToString(todayNum + diff)
  const [, mm, dd] = dateStr.split('-')

  return `通知：下周三（${Number(mm)}月${Number(dd)}日）下午 14:00-15:00，在图书馆一楼报告厅召开班会，请带好笔记本。`
}

/** 首次使用引导：只填入输入框，绝不自动发送（避免污染数据） */
function trySample() {
  const sample = buildSampleText()

  if (window.matchMedia('(max-width: 768px)').matches) {
    // 手机端：打开底部抽屉，填入示例
    openQuickAdd()
    quickText.value = sample
  } else {
    // 桌面端：展开侧边栏（如果折叠），填入聊天框
    if (sidebarCollapsed.value) sidebarCollapsed.value = false
    chatWindowRef.value?.setText(sample)
  }

  showToast('已填入示例，点「发送」试试', 'info', 3500)
}

/** 移动端抽屉：录入成功才收起 */
async function handleQuickSend() {
  const text = quickText.value.trim()
  if (!text || isParsing.value) return
  const ok = await handleSend(text, quickStartDate.value)
  if (ok) {
    quickText.value = ''
    quickStartDate.value = ''
    quickAddOpen.value = false
  }
}

/** 打开录入抽屉，可选预填某一天（空天新建） */
function openQuickAdd(dateStr = '') {
  quickStartDate.value = dateStr || ''
  quickText.value = ''
  quickAddOpen.value = true
}

/** 空天弹窗 → 关闭详情 → 用该天新建 */
function createFromDay() {
  const dateStr = selectedDay.value?.dateStr || ''
  closeModal()
  openQuickAdd(dateStr)
}

/** iOS 键盘弹起后滚动，避免发送按钮被遮挡 */
function onSheetFocus() {
  setTimeout(() => {
    sheetTextareaRef.value?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, 300)
}
function handleRemove(id, originId) {
  const targetId = originId || id
  const item = schedules.value.find(s => s.id === targetId)
  if (!item) return
  // 不直接用 confirm()：先弹自定义确认条，确认后再删并给 5 秒撤销
  pendingDelete.value = {
    id: targetId,
    title: item.title || '未命名日程',
    series: Boolean(originId)
  }
}

function cancelDelete() {
  pendingDelete.value = null
}

function confirmDelete() {
  const target = pendingDelete.value
  if (!target) return
  pendingDelete.value = null
  doRemove(target.id)
}

function doRemove(id) {
  const list = loadSchedules()
  const index = list.findIndex(s => s.id === id)
  if (index === -1) return
  const removed = list[index]

  schedules.value = removeSchedule(id)

  if (selectedDay.value) {
    selectedDay.value.schedules = selectedDay.value.schedules.filter(s => s.id !== id)
    if (selectedDay.value.schedules.length === 0) selectedDay.value = null
  }

  undoState.value = { item: removed, index, title: removed.title || '未命名日程' }
  if (undoTimer) clearTimeout(undoTimer)
  undoTimer = setTimeout(() => {
    undoState.value = null
    undoTimer = null
  }, 5000)
}

function undoRemove() {
  const state = undoState.value
  if (!state) return
  undoState.value = null
  if (undoTimer) {
    clearTimeout(undoTimer)
    undoTimer = null
  }

  const list = loadSchedules()
  list.splice(Math.min(state.index, list.length), 0, state.item)
  saveSchedules(list)
  schedules.value = loadSchedules()
  showToast('已恢复日程', 'success')
}

function handleSave(schedule) {
  // 每周重复的虚拟条目：写回原始日程，并剥离虚拟字段，避免污染 localStorage
  const targetId = schedule._originId || schedule.id
  const { _virtual, _originId, ...payload } = schedule

  schedules.value = updateSchedule(targetId, payload)
  if (selectedDay.value) {
    const updated = schedules.value.find(s => s.id === targetId)
    if (updated) Object.assign(schedule, { ...updated, _virtual, _originId })
  }
}

async function handleExport() {
  if (!schedules.value.length) return showToast('还没有日程可导出', 'error')
  if (currentView.value === 'list') return showToast('请切换到日历视图或时间线视图后再导出', 'error')
  if (exporting.value) return

  exporting.value = true
  try {
    if (currentView.value === 'timeline') {
      await exportTimelineImage()
    } else {
      await exportToImage('calendar-wrapper')
    }
  } finally {
    exporting.value = false
  }
}

// 时间线是横向滚动的，导出前临时把容器撑到 scrollWidth，
// 否则 html2canvas 只会截到可视区域那一段
async function exportTimelineImage() {
  const wrapper = document.getElementById('timeline-wrapper')
  const card = wrapper?.querySelector('.timeline')
  const scroller = wrapper?.querySelector('.timeline-scroll')
  if (!wrapper || !card || !scroller) {
    await exportToImage('timeline-wrapper', '排期时间线.png')
    return
  }

  const cardStyle = getComputedStyle(card)
  const padX = (parseFloat(cardStyle.paddingLeft) || 0) + (parseFloat(cardStyle.paddingRight) || 0)
  const fullWidth = Math.ceil(scroller.scrollWidth + padX)

  // 记录原始内联样式，导出后原样还原
  const snapshot = new Map([
    [wrapper, wrapper.getAttribute('style')],
    [card, card.getAttribute('style')],
    [scroller, scroller.getAttribute('style')]
  ])

  wrapper.style.width = fullWidth + 'px'
  wrapper.style.height = 'auto'
  card.style.width = '100%'
  card.style.height = 'auto'
  card.style.overflow = 'visible'
  scroller.style.width = '100%'
  scroller.style.height = 'auto'
  scroller.style.overflow = 'visible'

  try {
    // 等两帧，确保布局和 canvas 尺寸都已更新
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await exportToImage('timeline-wrapper', '排期时间线.png')
  } finally {
    snapshot.forEach((style, el) => {
      if (style === null) el.removeAttribute('style')
      else el.setAttribute('style', style)
    })
  }
}

// 导出 .ics：可导入系统日历 / Google Calendar / Outlook，与视图无关
function handleExportICS() {
  if (!schedules.value.length) return showToast('还没有日程可导出', 'error')
  exportToICS(schedules.value)
}

function handleDayClick(day) {
  selectedDay.value = day
  editingIds.value = new Set() // 每次打开新的一天，全部回到只读态
}

function toggleEdit(id) {
  const next = new Set(editingIds.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  editingIds.value = next
}

function toggleDone(schedule) {
  schedule.done = !schedule.done
  handleSave(schedule)
}

function repeatLabel(value) {
  if (value === 'weekly') return '每周重复'
  if (value === 'monthly') return '每月重复'
  return ''
}

function handleRepeatChange(schedule, event) {
  schedule.repeat = event.target.value
  handleSave(schedule)
}

function closeModal() {
  selectedDay.value = null
}

// 切换视图（移动端同时收起抽屉）
const router = useRouter()

function switchView(view) {
  currentView.value = view
  drawerOpen.value = false

  // 同步到 URL：刷新后保持当前视图，且不会重新挂载侧边栏
  const query = view === 'calendar' ? {} : { view }
  router.replace({ query }).catch(() => {})
}

/** 右上角 ⚙️ 在 App.vue 里，通过事件让这里切到内嵌设置视图 */
function openSettingsPanel() {
  switchView('settings')
}

// 弹窗打开期间锁定 body 滚动，避免背景日历跟着手指滑动
let bodyOverflowBackup = ''
watch(selectedDay, (open) => {
  if (open) {
    bodyOverflowBackup = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  } else {
    document.body.style.overflow = bodyOverflowBackup
  }
})

// 云端同步覆盖本地后，让界面重新读取最新数据
function reloadSchedules() {
  schedules.value = loadSchedules()
}

/** 关闭首次引导：记住状态，不再反复弹出 */
function dismissGuide() {
  guideDismissed.value = true
  try {
    localStorage.setItem(scopedKey('guide_dismissed'), '1')
  } catch {
    // 忽略
  }
}

onMounted(() => {
  window.addEventListener('kb:data-replaced', reloadSchedules)
  window.addEventListener('kb:open-settings', openSettingsPanel)
  try {
    guideDismissed.value = localStorage.getItem(scopedKey('guide_dismissed')) === '1'
  } catch {
    // 忽略
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('kb:data-replaced', reloadSchedules)
  window.removeEventListener('kb:open-settings', openSettingsPanel)
  document.body.style.overflow = bodyOverflowBackup
  if (undoTimer) {
    clearTimeout(undoTimer)
    undoTimer = null
  }
})

// 弹窗标题：优先用 dateStr 拼出「11月2日」，避免跨月歧义
function formatDayTitle(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day?.dateStr || '')
  if (!m) return `${day?.day ?? ''}日 日程详情`
  return `${Number(m[2])}月${Number(m[3])}日 日程详情`
}

// id 已改为 UUID，不能再做数字相减排序；addSchedule 用 unshift 保证新数据在前
const sortedSchedules = computed(() => {
  return [...schedules.value]
})

// 顶部标题随视图切换
const viewTitle = computed(() => {
  if (currentView.value === 'timeline') return '排期时间线'
  if (currentView.value === 'timetable') return '我的课表'
  if (currentView.value === 'kickstarter') return '破冰助手'
  if (currentView.value === 'console') return '知识库控制台'
  if (currentView.value === 'settings') return '设置'
  return currentView.value === 'calendar' ? '我的日程' : '所有日程清单'
})
</script>

<template>
  <div class="app-layout" :class="{ 'sidebar-collapsed': sidebarCollapsed }">
    <!-- 移动端抽屉遮罩：点击关闭 -->
    <div class="drawer-mask" v-if="drawerOpen" @click="drawerOpen = false"></div>

    <!-- 左侧边栏（桌面端折叠 / 移动端抽屉） -->
    <aside class="sidebar" :class="{ collapsed: sidebarCollapsed, 'drawer-open': drawerOpen }">
      <div class="sidebar-top">
        <div class="logo" v-if="!sidebarCollapsed">通知随手记</div>
        <button class="collapse-btn" @click="sidebarCollapsed = !sidebarCollapsed">
          {{ sidebarCollapsed ? '☰' : '◀' }}
        </button>
      </div>
      
      <nav class="nav" v-if="!sidebarCollapsed">
        <a class="nav-item" :class="{ active: currentView === 'calendar' }" @click="switchView('calendar')">📅 日历视图</a>
        <a class="nav-item" :class="{ active: currentView === 'timeline' }" @click="switchView('timeline')">📊 时间线视图</a>
        <a class="nav-item" :class="{ active: currentView === 'timetable' }" @click="switchView('timetable')">🗓️ 课表</a>
        <a class="nav-item" :class="{ active: currentView === 'list' }" @click="switchView('list')">📋 所有日程</a>

        <a class="nav-item" :class="{ active: currentView === 'console' }" @click="switchView('console')">🧭 控制台</a>
        <a class="nav-item" :class="{ active: currentView === 'kickstarter' }" @click="switchView('kickstarter')">🧊 破冰</a>

        <!-- 设置固定放在最下面，直接切到内嵌设置视图 -->
        <a
          class="nav-item settings-nav"
          :class="{ active: currentView === 'settings' }"
          @click="switchView('settings')"
        >⚙️ 设置</a>
      </nav>
      
      <div class="sidebar-bottom" v-show="!sidebarCollapsed">
        <ChatWindow ref="chatWindowRef" :parsing="isParsing" @send="handleSend" />
      </div>
    </aside>

    <!-- 右侧主内容区 -->
    <main class="main-content">
      <header class="main-header">
        <button class="menu-btn" @click="drawerOpen = true" aria-label="打开菜单">☰</button>
        <h1>{{ viewTitle }}</h1>
        <div v-if="['calendar', 'timeline', 'list'].includes(currentView)" class="actions">
          <button class="export ghost" @click="handleExportICS">导出日历(.ics)</button>
          <button class="export" :disabled="exporting" @click="handleExport">
            {{ exporting ? '导出中…' : '导出图片' }}
          </button>
        </div>
      </header>
      
      <div class="content-body">
        <div v-if="currentView === 'calendar'" id="calendar-wrapper">
          <CalendarView :schedules="schedules" @day-click="handleDayClick" />

          <!-- 空日历引导：可关闭，关闭后不再弹出 -->
          <div
            v-if="!schedules.length && !guideDismissed"
            class="first-guide"
            @click.self="dismissGuide"
          >
            <div class="first-guide-card">
              <button class="first-guide-close" type="button" aria-label="关闭引导" @click="dismissGuide">✕</button>
              <div class="first-guide-icon">👋</div>
              <h3>把群里的通知变成日程</h3>
              <p>把通知文本粘贴到输入框，点「发送」，就能自动变成日程。</p>
              <button class="first-guide-btn" type="button" @click="trySample">试试示例</button>
            </div>
          </div>
        </div>

        <div v-else-if="currentView === 'timeline'" id="timeline-wrapper">
          <TimelineView :schedules="schedules" />
        </div>

        <div v-else-if="currentView === 'timetable'" class="timetable-wrapper">
          <TimetableView />
        </div>

        <div v-else-if="currentView === 'kickstarter'" class="embed-wrapper">
          <KickstarterView embedded />
        </div>

        <div v-else-if="currentView === 'console'" class="embed-wrapper">
          <ControlView embedded />
        </div>

        <div v-else-if="currentView === 'settings'" class="embed-wrapper">
          <SettingsView />
        </div>

        <div v-else class="list-view">
          <div v-if="!sortedSchedules.length" class="empty-hint">暂无日程，去左侧粘贴一条通知试试吧～</div>
          <div
            v-for="s in sortedSchedules"
            :key="s.id"
            class="list-item"
            :style="{ '--accent': s.color || '#1677ff' }"
          >
            <div class="list-item-header">
              <label class="list-check" title="标记完成">
                <input type="checkbox" :checked="Boolean(s.done)" @change="toggleDone(s)" />
              </label>
              <span class="list-title" :class="{ done: s.done }">
                <span v-if="s.isImportant" class="important-badge">⚠️ 重要</span>
                {{ s.title || '未命名日程' }}
              </span>
              <button class="delete-btn" @click="handleRemove(s.id)">删除</button>
            </div>
            <div class="list-item-body">
              <p v-if="s.time">🕐 {{ s.time }}</p>
              <p v-if="s.location">📍 {{ s.location }}</p>
              <p v-if="s.items && s.items.length">🎒 {{ s.items.join('、') }}</p>
              <p v-if="s.unit">🏢 {{ s.unit }}</p>
              <p v-if="s.credit">📚 {{ s.credit }} 学分</p>
            </div>
          </div>
        </div>
      </div>
    </main>

    <!-- 移动端 FAB：录入日程（窄屏显示，桌面隐藏） -->
    <button class="fab" type="button" aria-label="录入日程" @click="openQuickAdd()">＋</button>

    <!-- 移动端底部抽屉：录入日程 -->
    <div v-if="quickAddOpen" class="sheet-mask" @click.self="quickAddOpen = false">
      <div class="sheet">
        <div class="sheet-handle"></div>
        <header class="sheet-head">
          <h3>录入日程</h3>
          <button class="sheet-close" type="button" aria-label="关闭" @click="quickAddOpen = false">✕</button>
        </header>
        <div v-if="quickStartDate" class="sheet-date">
          <span>📅 {{ quickStartDate }} 新建</span>
          <button type="button" aria-label="清除日期" @click="quickStartDate = ''">✕</button>
        </div>
        <textarea
          ref="sheetTextareaRef"
          v-model="quickText"
          class="sheet-textarea"
          rows="5"
          placeholder="粘贴通知文本，例如：11月30日下午3点在教学楼A101开班会"
          @focus="onSheetFocus"
        ></textarea>
        <button
          class="sheet-send"
          type="button"
          :disabled="isParsing || !quickText.trim()"
          @click="handleQuickSend"
        >
          <span v-if="isParsing" class="spinner"></span>
          {{ isParsing ? '解析中…' : '发送' }}
        </button>
      </div>
    </div>

    <!-- 日程详情弹窗 -->
    <div class="modal-overlay" v-if="selectedDay" @click.self="closeModal">
      <div class="modal-content">
        <header class="modal-head">
          <h3>{{ formatDayTitle(selectedDay) }}</h3>
          <span v-if="selectedDay.schedules.some(s => s.isDuration)" class="duration-tip">含持续日程</span>
          <button class="modal-close" aria-label="关闭" @click="closeModal">✕</button>
        </header>

        <div v-if="!selectedDay.schedules.length" class="empty-day">
          <span class="empty-day-icon">🗓️</span>
          <p>当天没有日程</p>
          <button class="empty-day-add" type="button" @click="createFromDay">＋ 在这天新建</button>
        </div>

        <div v-else class="detail-list">
          <section v-for="s in selectedDay.schedules" :key="s.id" class="detail-card">
            <!-- 默认只读摘要：避免误触，也减少视觉压力 -->
            <div v-if="!editingIds.has(s.id)" class="summary">
              <label class="summary-check" title="标记完成">
                <input type="checkbox" :checked="Boolean(s.done)" @change="toggleDone(s)" />
              </label>

              <div class="summary-main">
                <h4 class="summary-title" :class="{ done: s.done }">
                  <span v-if="s.isImportant" class="important-badge">⚠️ 重要</span>
                  {{ s.title || '未命名日程' }}
                </h4>
                <p v-if="s.time" class="summary-line">🕐 {{ s.time }}</p>
                <p v-if="s.location" class="summary-line">📍 {{ s.location }}</p>
                <p v-if="s.repeat" class="summary-line">🔁 {{ repeatLabel(s.repeat) }}</p>
              </div>

              <div class="summary-actions">
                <button class="summary-edit" type="button" @click="toggleEdit(s.id)">编辑</button>
              </div>
            </div>

            <!-- 编辑态：完整表单 -->
            <template v-else>
              <div class="form-container">
                <div class="field span-2">
                  <label>标题</label>
                  <input v-model="s.title" placeholder="未命名日程" @change="handleSave(s)" />
                </div>
                <div class="field span-2">
                  <label>时间</label>
                  <input v-model="s.time" placeholder="如 10月15日下午2点" @change="handleSave(s)" />
                </div>
                <div class="field span-2">
                  <label>地点</label>
                  <input v-model="s.location" placeholder="未填写" @change="handleSave(s)" />
                </div>
                <div class="field">
                  <label>单位</label>
                  <input v-model="s.unit" placeholder="未填写" @change="handleSave(s)" />
                </div>
                <div class="field">
                  <label>学分</label>
                  <input v-model="s.credit" placeholder="未填写" @change="handleSave(s)" />
                </div>
              </div>

              <div class="switch-row">
                <span class="switch-label">重要日程</span>
                <label class="switch">
                  <input type="checkbox" v-model="s.isImportant" @change="handleSave(s)" />
                  <span class="switch-track"></span>
                </label>
              </div>

              <div class="switch-row">
                <span class="switch-label">已完成</span>
                <label class="switch">
                  <input type="checkbox" v-model="s.done" @change="handleSave(s)" />
                  <span class="switch-track"></span>
                </label>
              </div>

              <div class="switch-row">
                <span class="switch-label">持续多天</span>
                <label class="switch">
                  <input type="checkbox" v-model="s.isDuration" @change="handleSave(s)" />
                  <span class="switch-track"></span>
                </label>
              </div>

              <div v-if="s.isDuration" class="range-row">
                <div class="field">
                  <label>开始</label>
                  <input type="date" v-model="s.startDate" @change="handleSave(s)" />
                </div>
                <div class="field">
                  <label>结束</label>
                  <input type="date" v-model="s.endDate" @change="handleSave(s)" />
                </div>
              </div>

              <div class="field repeat-field">
                <label>重复</label>
                <select :value="s.repeat || ''" @change="handleRepeatChange(s, $event)">
                  <option value="">不重复</option>
                  <option value="weekly">每周</option>
                  <option value="monthly">每月</option>
                </select>
              </div>

              <div class="field color-field">
                <label>颜色</label>
                <input type="color" v-model="s.color" @change="handleSave(s)" />
                <span class="color-preview" :style="{ background: s.color }"></span>
              </div>

              <details class="source">
                <summary>查看原文</summary>
                <pre>{{ s.source }}</pre>
              </details>

              <div class="edit-actions">
                <button class="edit-done" type="button" @click="toggleEdit(s.id)">完成编辑</button>
                <button class="delete-btn" type="button" @click="handleRemove(s.id, s._originId)">删除此项</button>
              </div>
            </template>
          </section>
        </div>

        <footer class="modal-footer">
          <button class="close-btn" @click="closeModal">关闭</button>
        </footer>
      </div>
    </div>

    <!-- 自定义删除确认条 -->
    <div v-if="pendingDelete" class="confirm-bar" role="alertdialog">
      <span class="confirm-text">
        {{ pendingDelete.series
          ? `删除整个「每周重复」系列「${pendingDelete.title}」？`
          : `确定删除「${pendingDelete.title}」？` }}
      </span>
      <div class="confirm-actions">
        <button class="confirm-cancel" type="button" @click="cancelDelete">取消</button>
        <button class="confirm-danger" type="button" @click="confirmDelete">删除</button>
      </div>
    </div>

    <!-- 删除后 5 秒撤销 -->
    <div v-if="undoState" class="undo-toast" role="status">
      <span>已删除「{{ undoState.title }}」</span>
      <button type="button" @click="undoRemove">撤销</button>
    </div>
  </div>
</template>

<style scoped>
.app-layout {
  display: flex; height: 100vh; background: #f9fafb;
  font-family: -apple-system, "PingFang SC", sans-serif; color: #1f2328;
  width: 100%; max-width: 100%; overflow-x: hidden; box-sizing: border-box;
}

/* 侧边栏样式（支持折叠） */
.sidebar {
  width: 300px; background: #fff; border-right: 1px solid #eceef1;
  display: flex; flex-direction: column; padding: 16px;
  box-shadow: 0 4px 12px rgba(0,0,0,0.03); z-index: 10;
  transition: width 0.3s ease; overflow: hidden;
}
.sidebar.collapsed { width: 48px; padding: 8px; }
.sidebar-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; }
.collapse-btn {
  background: #fff; border: 1px solid #eceef1; border-radius: 8px; cursor: pointer;
  font-size: 14px; padding: 3px 9px; color: #8b949e; flex-shrink: 0;
  transition: all 0.2s ease;
}
.collapse-btn:hover { background: #f2f4f7; border-color: #d8dde3; color: #57606a; }
.logo { font-size: 18px; font-weight: 700; color: #1677ff; white-space: nowrap; letter-spacing: 0.3px; }
.nav { display: flex; flex-direction: column; gap: 4px; margin-bottom: 20px; }
.nav-item {
  padding: 9px 12px; border-radius: 10px; color: #57606a; text-decoration: none;
  cursor: pointer; transition: all 0.2s ease; font-size: 14px;
}
.nav-item:hover { background: #f2f4f7; color: #1f2328; }
.nav-item.active { background: #e8f2ff; color: #1677ff; font-weight: 600; }
/* 设置独立成组，固定在导航最下方 */
.settings-nav { margin-top: 10px; border-top: 1px solid #f0f2f5; border-radius: 0 0 10px 10px; padding-top: 14px; }
.sidebar-bottom { margin-top: auto; }

/* 主内容区样式 */
.main-content {
  flex: 1; display: flex; flex-direction: column; padding: 24px;
  overflow: hidden; background: #f9fafb;
  width: 100%; max-width: 100%; min-width: 0;
  overflow-x: hidden; box-sizing: border-box;
}
.main-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 18px; }
.main-header h1 { font-size: 20px; font-weight: 650; color: #1f2328; margin: 0; }
.export {
  background: #52c41a; color: #fff; border: none; padding: 9px 18px; border-radius: 10px;
  cursor: pointer; font-size: 14px; box-shadow: 0 2px 6px rgba(82,196,26,0.25);
  transition: all 0.2s ease;
  white-space: nowrap; flex: 0 1 auto; min-width: 0; max-width: 100%;
}
.export:hover { background: #46a816; box-shadow: 0 4px 12px rgba(82,196,26,0.32); transform: translateY(-1px); }
.export:active { transform: translateY(0); }
.export:disabled { opacity: 0.6; cursor: wait; box-shadow: none; transform: none; }

.actions { display: flex; flex-wrap: wrap; gap: 8px; min-width: 0; }
.export.ghost {
  background: #fff; color: #1677ff; border: 1px solid #d6e6ff;
  box-shadow: 0 2px 6px rgba(22,119,255,0.12);
}
.export.ghost:hover {
  background: #f2f7ff; border-color: #b3d4ff;
  box-shadow: 0 4px 12px rgba(22,119,255,0.18); transform: translateY(-1px);
}
.content-body {
  flex: 1; overflow: hidden; background: #fff; border-radius: 12px; padding: 18px;
  border: 1px solid #f0f1f3; box-shadow: 0 2px 8px rgba(0,0,0,0.04);
}
#calendar-wrapper, #timeline-wrapper, .timetable-wrapper, .embed-wrapper { height: 100%; }
#calendar-wrapper { position: relative; }

/* 桌面端折叠侧边栏后，FAB 仍然可用（移动端由 @media 控制） */
.app-layout.sidebar-collapsed .fab { display: flex; }

/* 首次使用引导（覆盖在空日历上） */
.first-guide {
  position: absolute; inset: 0; z-index: 5;
  display: flex; align-items: center; justify-content: center;
  background: rgba(249, 250, 251, 0.72);
  backdrop-filter: blur(2px);
  pointer-events: auto;
  cursor: pointer;
}
.first-guide-card {
  position: relative; cursor: default;
  width: min(360px, 90%); padding: 28px 24px;
  text-align: center; background: #fff; border: 1px solid #e9edf3;
  border-radius: 16px; box-shadow: 0 12px 40px rgba(15, 35, 70, 0.1);
}
.first-guide-close {
  position: absolute; top: 10px; right: 10px;
  width: 26px; height: 26px; padding: 0;
  font-size: 11px; color: #8f959e;
  background: #f4f5f7; border: none;
  border-radius: 50%; cursor: pointer;
}
.first-guide-close:hover { background: #e9edf3; color: #57606a; }
.first-guide-icon { font-size: 38px; line-height: 1; }
.first-guide-card h3 { margin: 10px 0 8px; font-size: 17px; font-weight: 700; }
.first-guide-card p { margin: 0 0 16px; font-size: 12.5px; line-height: 1.7; color: #8f959e; }
.first-guide-btn {
  padding: 9px 20px; font-size: 13px; color: #fff; background: #1677ff;
  border: none; border-radius: 9px; cursor: pointer; font-family: inherit;
  box-shadow: 0 4px 12px rgba(22, 119, 255, 0.24);
}

/* 列表视图样式 */
.list-view { height: 100%; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; padding-right: 4px; }
.empty-hint { text-align: center; color: #9aa4af; margin-top: 40px; font-size: 14px; }
.list-item {
  position: relative; overflow: hidden;
  border: 1px solid #eceef1; border-radius: 12px; padding: 16px 16px 16px 20px;
  background: #fbfcfd;
  box-shadow: 0 4px 12px rgba(0,0,0,0.05); transition: all 0.2s ease;
}
/* 左侧颜色竖条：颜色取自该日程的 color */
.list-item::before {
  content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 4px;
  background: var(--accent, #1677ff);
}
.list-item:hover { box-shadow: 0 8px 20px rgba(0,0,0,0.08); border-color: #e3e7ec; transform: translateY(-1px); }
.list-item-header { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 8px; }
.list-title { font-size: 15px; font-weight: 600; color: #1f2328; }
.list-check input { width: 16px; height: 16px; accent-color: #12a150; cursor: pointer; }
.list-title.done { text-decoration: line-through; color: #9aa4af; }
.list-item-body p { margin: 4px 0; font-size: 13px; color: #6b7684; }

/* 弹窗样式 */
.modal-overlay {
  position: fixed; inset: 0; background: rgba(28,32,38,0.45);
  display: flex; justify-content: center; align-items: center; z-index: 100;
  backdrop-filter: blur(2px); padding: 16px;
}
.modal-content {
  background: #fff; border-radius: 18px; width: 100%; max-width: 520px;
  max-height: 86vh; display: flex; flex-direction: column;
  border: 1px solid #f0f1f3; box-shadow: 0 16px 48px rgba(0,0,0,0.18);
  overflow: hidden;
}

/* ================= 移动端 FAB + 底部抽屉 ================= */
.fab {
  position: fixed;
  right: 18px;
  bottom: calc(18px + env(safe-area-inset-bottom));
  z-index: 90;
  width: 56px;
  height: 56px;
  display: none; /* 桌面隐藏，窄屏显示 */
  align-items: center;
  justify-content: center;
  padding: 0;
  font-size: 28px;
  line-height: 1;
  color: #fff;
  background: linear-gradient(135deg, #1677ff 0%, #12a150 100%);
  border: none;
  border-radius: 50%;
  box-shadow: 0 10px 26px rgba(22, 119, 255, 0.35);
  cursor: pointer;
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}
.fab:active { transform: scale(0.94); }

.sheet-mask {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(17, 24, 39, 0.45);
  backdrop-filter: blur(2px);
}
.sheet {
  width: 100%;
  max-width: 560px;
  padding: 10px 18px calc(18px + env(safe-area-inset-bottom));
  background: #fff;
  border-radius: 20px 20px 0 0;
  box-shadow: 0 -12px 40px rgba(0, 0, 0, 0.18);
  box-sizing: border-box;
  animation: sheet-up 0.22s ease;
}
@keyframes sheet-up {
  from { transform: translateY(100%); }
  to { transform: translateY(0); }
}
.sheet-handle {
  width: 44px;
  height: 4px;
  margin: 0 auto 10px;
  background: #e2e7ee;
  border-radius: 999px;
}
.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}
.sheet-head h3 { margin: 0; font-size: 17px; font-weight: 700; }
.sheet-close {
  width: 30px;
  height: 30px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: #f4f5f7;
  color: #8f959e;
  cursor: pointer;
  font-size: 13px;
}
.sheet-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 12px 14px;
  font-size: 14px;
  font-family: inherit;
  color: #1f2328;
  background: #f7f9fc;
  border: 1px solid #e6eaf0;
  border-radius: 12px;
  outline: none;
  resize: none;
}
.sheet-textarea:focus {
  background: #fff;
  border-color: #91caff;
  box-shadow: 0 0 0 3px rgba(22, 119, 255, 0.12);
}
.sheet-send {
  width: 100%;
  margin-top: 12px;
  padding: 14px;
  font-size: 15px;
  font-weight: 700;
  color: #fff;
  background: #1677ff;
  border: none;
  border-radius: 12px;
  cursor: pointer;
  font-family: inherit;
  box-shadow: 0 6px 18px rgba(22, 119, 255, 0.28);
}
.sheet-send:disabled { opacity: 0.55; cursor: not-allowed; box-shadow: none; }
.sheet-send .spinner {
  display: inline-block;
  width: 12px;
  height: 12px;
  margin-right: 6px;
  border: 2px solid rgba(255, 255, 255, 0.35);
  border-top-color: #fff;
  border-radius: 50%;
  vertical-align: -1px;
  animation: sheet-spin 0.8s linear infinite;
}
@keyframes sheet-spin {
  to { transform: rotate(360deg); }
}

/* 当天无日程 */
.empty-day {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 48px 20px;
  color: #9aa4af;
}
.empty-day-icon { font-size: 36px; }
.empty-day p { margin: 0; font-size: 13px; }
.empty-day-add {
  margin-top: 8px;
  padding: 9px 18px;
  font-size: 13px;
  color: #fff;
  background: #1677ff;
  border: none;
  border-radius: 9px;
  cursor: pointer;
  font-family: inherit;
  box-shadow: 0 4px 12px rgba(22, 119, 255, 0.24);
}
.empty-day-add:active { transform: scale(0.97); }

/* 抽屉里预填的日期标签 */
.sheet-date {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
  padding: 8px 12px;
  font-size: 12.5px;
  color: #1677ff;
  background: #eef5ff;
  border: 1px solid #d6e6ff;
  border-radius: 9px;
}
.sheet-date button {
  width: 22px;
  height: 22px;
  padding: 0;
  font-size: 11px;
  color: #1677ff;
  background: #fff;
  border: 1px solid #d6e6ff;
  border-radius: 50%;
  cursor: pointer;
}

/* 自定义删除确认条 */
.confirm-bar {
  position: fixed;
  left: 50%;
  bottom: calc(20px + env(safe-area-inset-bottom));
  z-index: 130;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 14px;
  max-width: calc(100vw - 32px);
  padding: 12px 16px;
  background: #fff;
  border: 1px solid #e6eaf0;
  border-radius: 14px;
  box-shadow: 0 12px 36px rgba(15, 35, 70, 0.18);
}
.confirm-text {
  font-size: 13px;
  color: #1f2328;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.confirm-actions { display: flex; gap: 8px; flex-shrink: 0; }
.confirm-cancel,
.confirm-danger {
  padding: 7px 14px;
  font-size: 12.5px;
  border-radius: 8px;
  cursor: pointer;
  font-family: inherit;
  border: 1px solid transparent;
}
.confirm-cancel { color: #57606a; background: #f5f7fa; border-color: #e2e7ee; }
.confirm-danger { color: #fff; background: #dc2626; }
.confirm-danger:active { background: #b91c1c; }

/* 删除后 5 秒撤销 */
.undo-toast {
  position: fixed;
  left: 50%;
  bottom: calc(20px + env(safe-area-inset-bottom));
  z-index: 140;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 14px;
  max-width: calc(100vw - 32px);
  padding: 11px 16px;
  font-size: 13px;
  color: #fff;
  background: rgba(31, 35, 40, 0.94);
  border-radius: 999px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
  white-space: nowrap;
}
.undo-toast button {
  padding: 4px 12px;
  font-size: 12px;
  font-weight: 700;
  color: #1677ff;
  background: #fff;
  border: none;
  border-radius: 999px;
  cursor: pointer;
  font-family: inherit;
}

/* 头部 */
.modal-head {
  display: flex; align-items: center; gap: 8px;
  padding: 20px 20px 14px; flex-shrink: 0;
  border-bottom: 1px solid #f0f0f0;
}
.modal-head h3 { margin: 0; font-size: 16px; font-weight: 600; color: #1f2328; }
.duration-tip {
  font-size: 11px; color: #d48806; background: #fffbe6;
  padding: 2px 8px; border-radius: 999px;
}
.modal-close {
  margin-left: auto; width: 30px; height: 30px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  border: none; background: #f4f5f7; border-radius: 50%;
  color: #8f959e; font-size: 13px; cursor: pointer; transition: all 0.2s ease;
}
.modal-close:hover { background: #e9ebef; color: #3f4650; }

/* 内容区 */
.detail-list { padding: 16px 20px; overflow-y: auto; }
.detail-card {
  border: 1px solid #f0f1f3; border-radius: 12px; padding: 14px 14px 12px;
  margin-bottom: 12px; background: #fff;
}

/* 详情只读摘要 */
.summary { display: flex; align-items: flex-start; gap: 10px; }
.summary-check { padding-top: 3px; }
.summary-check input { width: 16px; height: 16px; accent-color: #12a150; cursor: pointer; }
.summary-main { flex: 1; min-width: 0; }
.summary-title { margin: 0 0 4px; font-size: 15px; font-weight: 600; color: #1f2328; word-break: break-word; }
.summary-title.done { text-decoration: line-through; color: #9aa4af; }
.summary-line { margin: 2px 0; font-size: 12.5px; color: #6b7684; }
.summary-actions { flex-shrink: 0; }
.summary-edit {
  padding: 5px 12px; font-size: 12px; color: #1677ff;
  background: #f2f7ff; border: 1px solid #d6e6ff; border-radius: 7px;
  cursor: pointer; font-family: inherit;
}
.edit-actions { display: flex; gap: 8px; align-items: center; margin-top: 10px; }
.edit-done {
  padding: 7px 16px; font-size: 12.5px; color: #fff; background: #1677ff;
  border: none; border-radius: 8px; cursor: pointer; font-family: inherit;
}
.repeat-field select {
  padding: 8px 10px; font-size: 13px; border: 1px solid #e6eaf0;
  border-radius: 8px; font-family: inherit; background: #fff;
}
.detail-card:last-child { margin-bottom: 0; }

/* 表单容器：两列网格，短字段并排、长字段整行 */
.form-container {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 10px;
  margin-bottom: 10px;
}
.form-container .field { margin-bottom: 0; }
.field.span-2 { grid-column: span 2; }

/* 表单行：label 左、输入右 */
.field { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
.field label {
  width: 44px; flex-shrink: 0;
  font-size: 12px; color: #8f959e; letter-spacing: 0.2px;
}
.field input {
  flex: 1; min-width: 0;
  padding: 9px 12px; font-size: 13px; color: #1f2328; font-family: inherit;
  background: #f4f5f7; border: 1px solid transparent; border-radius: 8px;
  outline: none; transition: all 0.2s ease;
}
.field input::placeholder { color: #b6bcc4; }
.field input:focus {
  background: #fff; border-color: #91caff;
  box-shadow: 0 0 0 3px rgba(22,119,255,0.12);
}

/* 颜色选择 */
.color-field input[type="color"] {
  flex: 0 0 auto; width: 52px; height: 34px; padding: 3px;
  cursor: pointer; background: #f4f5f7; border-radius: 8px;
}
.color-field input[type="color"]::-webkit-color-swatch-wrapper { padding: 0; }
.color-field input[type="color"]::-webkit-color-swatch { border: none; border-radius: 6px; }
.color-preview {
  width: 18px; height: 18px; border-radius: 50%;
  border: 1px solid #eceef1; flex-shrink: 0;
}

/* 日期区间 */
.range-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px; }
.range-row .field { display: block; margin-bottom: 0; }
.range-row .field label { display: block; width: auto; margin-bottom: 4px; }

/* 开关（替代原生 checkbox） */
.switch-row {
  display: flex; align-items: center; justify-content: space-between;
  padding: 6px 0;
}
.switch-label { font-size: 13px; color: #3f4650; }
.switch { position: relative; display: inline-flex; flex-shrink: 0; }
.switch input {
  position: absolute; inset: 0; width: 100%; height: 100%;
  opacity: 0; margin: 0; cursor: pointer; z-index: 1;
}
.switch-track {
  width: 42px; height: 24px; border-radius: 999px; background: #e3e6ea;
  display: block; position: relative; transition: background 0.22s ease;
}
.switch-track::after {
  content: ''; position: absolute; top: 2px; left: 2px;
  width: 20px; height: 20px; border-radius: 50%; background: #fff;
  box-shadow: 0 1px 3px rgba(0,0,0,0.2); transition: transform 0.22s ease;
}
.switch input:checked + .switch-track { background: #1677ff; }
.switch input:checked + .switch-track::after { transform: translateX(18px); }
.switch input:focus-visible + .switch-track { box-shadow: 0 0 0 3px rgba(22,119,255,0.18); }

/* 原文折叠 */
.source { margin-top: 4px; }
.source summary {
  font-size: 12px; color: #8f959e; cursor: pointer; list-style: none;
  padding: 4px 0; user-select: none;
}
.source summary::-webkit-details-marker { display: none; }
.source summary::before { content: '▸ '; }
.source[open] summary::before { content: '▾ '; }
pre {
  white-space: pre-wrap; font-size: 12px; line-height: 1.6; color: #6b7684;
  background: #f7f8fa; padding: 10px; border-radius: 8px; margin-top: 4px;
}

/* 按钮分层 */
.delete-btn {
  width: 100%; margin-top: 10px; padding: 9px;
  background: #fff1f0; color: #f5222d; border: none; border-radius: 8px;
  font-size: 12px; cursor: pointer; transition: all 0.2s ease;
}
.delete-btn:hover { background: #ffe4e2; }
/* 列表里的删除按钮保持小尺寸描边样式 */
.list-item .delete-btn {
  width: auto; margin-top: 0; padding: 6px 12px;
  background: #fff; border: 1px solid #ffd8d6;
}
.list-item .delete-btn:hover { background: #fff1f0; border-color: #ffa39e; }

.modal-footer {
  padding: 14px 20px 18px; border-top: 1px solid #f0f0f0; flex-shrink: 0;
}
.close-btn {
  width: 100%; padding: 12px; font-size: 14px;
  background: #fff; color: #57606a; border: 1px solid #e6e9ed; border-radius: 10px;
  cursor: pointer; transition: all 0.2s ease;
}
.close-btn:hover { background: #f7f8fa; border-color: #dfe3e8; color: #1f2328; }

.important-badge { color: #f5222d; font-size: 12px; margin-right: 4px; }

/* 移动端汉堡按钮：桌面端隐藏 */
.menu-btn {
  display: none;
  align-items: center; justify-content: center;
  width: 34px; height: 34px; flex-shrink: 0;
  border: 1px solid #eceef1; background: #fff; border-radius: 9px;
  color: #57606a; font-size: 16px; line-height: 1;
  cursor: pointer; transition: all 0.2s ease;
}
.menu-btn:hover { background: #f4f4f5; color: #1f2328; }

/* 抽屉遮罩：仅移动端渲染 */
.drawer-mask { display: none; }

/* ================= 移动端适配 ================= */
@media (max-width: 768px) {
  .app-layout {
    flex-direction: column; height: 100dvh;
    /* iOS 刘海屏：让内容避开状态栏 */
    padding-top: env(safe-area-inset-top);
  }

  /* 遮罩 */
  .drawer-mask {
    display: block; position: fixed; inset: 0; z-index: 150;
    background: rgba(0, 0, 0, 0.45);
  }

  /* 侧边栏改为抽屉：默认移出屏幕，展开时滑入 */
  .sidebar {
    position: fixed; top: 0; left: 0; bottom: 0; z-index: 200;
    width: 82vw; max-width: 320px;
    /* 抽屉是 fixed 定位，不吃 .app-layout 的 padding，需要自己让开刘海和 Home 条 */
    padding: calc(16px + env(safe-area-inset-top)) 16px calc(16px + env(safe-area-inset-bottom));
    transform: translateX(-100%);
    transition: transform 0.28s ease;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.18);
  }
  .sidebar.collapsed {
    width: 82vw;
    padding: calc(16px + env(safe-area-inset-top)) 16px calc(16px + env(safe-area-inset-bottom));
  }
  .sidebar.drawer-open { transform: translateX(0); }
  .collapse-btn { display: none; }

  /* 主内容区 */
  .main-content {
    padding: 12px;
    padding-bottom: calc(12px + env(safe-area-inset-bottom));
    min-width: 0; overflow-x: hidden;
  }
  .main-header { flex-wrap: wrap; row-gap: 8px; gap: 8px; margin-bottom: 12px; }
  .menu-btn { display: flex; }
  .main-header h1 {
    flex: 1; min-width: 0; font-size: 17px;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  /* 手机上隐藏 .ics，仅保留缩小的图片导出，把空间让给标题 */
  .actions { flex: 0 0 auto; justify-content: flex-end; gap: 6px; }
  .export.ghost { display: none; }
  .export { padding: 6px 10px; font-size: 11px; border-radius: 8px; }

  /* 录入日程 FAB */
  .fab { display: flex; }

  /* 详情弹窗在手机上变成底部抽屉 */
  .modal-overlay { align-items: flex-end; padding: 0; }
  .modal-content {
    max-width: 100%;
    max-height: 88dvh;
    border-radius: 20px 20px 0 0;
    border-bottom: none;
  }

  /* 底部留出 FAB 的高度，避免悬浮按钮压住最后一条日程 */
  .content-body { padding: 10px 10px 100px; border-radius: 10px; }
  .nav-item { padding: 11px 12px; } /* 放大触控区域 */

  /* 窄屏上并排会把文字挤成省略号，短字段退回单列 */
  .form-container { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .field.span-2 { grid-column: auto; }
}
</style>