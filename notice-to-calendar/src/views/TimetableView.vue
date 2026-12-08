<script setup>
/**
 * TimetableView —— 课表视图（嵌入 HomeView 主布局，带侧边栏）
 *
 * 独立功能：用自己的 localStorage（timetable_courses_v1）存课程，不碰日历数据。
 * 布局：横向滚动容器 + CSS Grid（左侧节次/时间列 + 7 天列），移动端左右滑动看全。
 */
import { computed, onMounted, ref } from 'vue'
import { withAlpha, darken } from '../modules/color'
import { loadSchedules, saveSchedules } from '../modules/storage'
import { getBeijingToday, dayNumberToString, weekdayOfDayNumber } from '../modules/parser'
import { showToast } from '../utils/toast'
import { scopedKey } from '../utils/user'

const STORAGE_KEY = 'timetable_courses_v1'
const SECTIONS = Array.from({ length: 13 }, (_, i) => i + 1)
const WEEKDAYS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日']
const PALETTE = ['#1677ff', '#12a150', '#d97706', '#eb2f96', '#722ed1', '#13c2c2']

// 1-13 节的时间映射（按本校作息改这里即可）
const SECTION_TIMES = [
  '08:00-08:45',
  '08:55-09:40',
  '10:00-10:45',
  '10:55-11:40',
  '14:00-14:45',
  '14:55-15:40',
  '16:00-16:45',
  '16:55-17:40',
  '19:00-19:45',
  '19:55-20:40',
  '20:50-21:35',
  '21:45-22:30',
  '22:40-23:25'
]

// AI 课表解析 Prompt（把 SECTION_TIMES 一起喂给模型，保证时间→节次映射一致）
const COURSE_PARSE_PROMPT = `你是课表解析器。用户会粘贴来自微信小程序、教务系统或 OCR 的课表文本，请提取所有课程。

只返回 JSON 数组，不要 markdown 代码块，不要解释：
[{"name":"高等数学","location":"C-5-409","weekday":1,"sections":[1,2]}]

规则：
1. weekday：1=周一 … 7=周日。"周一/星期一/Mon"都映射为 1；
2. sections：1-13 的整数数组。"1-2节"→[1,2]，"第3、4节"→[3,4]，"3-4"→[3,4]；
3. 如果原文只有时间，按下面作息表映射为节次：${SECTION_TIMES.map((t, i) => `${i + 1}:${t}`).join('  ')}；
4. location 缺失填空字符串；课程名里不要带教师、学分、周次；
5. 同一门课一周上多次，拆成多条；
6. 无法确定星期或节次的条目直接丢弃。

示例 1：
输入：
周一 1-2节 高等数学 C-5-409
周一 3-4节 大学英语 C-5-548
周三 5-6节 线性代数 教学楼A101
输出：
[{"name":"高等数学","location":"C-5-409","weekday":1,"sections":[1,2]},{"name":"大学英语","location":"C-5-548","weekday":1,"sections":[3,4]},{"name":"线性代数","location":"教学楼A101","weekday":3,"sections":[5,6]}]

示例 2（时间段格式）：
输入：
星期二 08:00-09:40 高数 张老师 A101
星期四 10:00-11:40 大学英语 李老师 B202
输出：
[{"name":"高数","location":"A101","weekday":2,"sections":[1,2]},{"name":"大学英语","location":"B202","weekday":4,"sections":[3,4]}]

示例 3（教师/学分噪声要忽略）：
输入：
星期一 第3-4节 线性代数 教师：王五 学分：3 教学楼B203
输出：
[{"name":"线性代数","location":"教学楼B203","weekday":1,"sections":[3,4]}]`

// 导入框占位文本（放这里，避免模板里嵌套引号导致解析失败）
const IMPORT_PLACEHOLDER_SMART = `例如：
周一 1-2节 高等数学 C-5-409
周一 3-4节 大学英语 C-5-548
周三 5-6节 线性代数 教学楼A101`

const IMPORT_PLACEHOLDER_JSON = `[
  {"name":"高等数学","location":"C-5-409","weekday":1,"sections":[1,2]}
]`

const courses = ref([])
const weekOffset = ref(0)
const importOpen = ref(false)
const importText = ref('')
const importError = ref('')
const importMode = ref('smart') // 'smart' 智能解析 | 'json' JSON 直贴
const parsing = ref(false)
const previewCourses = ref([]) // 可编辑的预览行
const showPreview = ref(false)
const editingCourse = ref(null) // 点击课表色块后的编辑态 { index, name, location, weekday, sectionsText }

// ------------------------------------------------------------------ 周切换（占位）
function mondayOf(offsetWeeks = 0) {
  const now = new Date()
  const day = now.getDay() || 7 // 周日当作 7
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - (day - 1) + offsetWeeks * 7
  )
}

const weekLabel = computed(() => {
  const start = mondayOf(weekOffset.value)
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6)
  const fmt = d => `${d.getMonth() + 1}月${d.getDate()}日`
  let prefix = '本周'
  if (weekOffset.value === -1) prefix = '上一周'
  else if (weekOffset.value === 1) prefix = '下一周'
  else if (weekOffset.value !== 0) prefix = `${weekOffset.value > 0 ? '+' : ''}${weekOffset.value} 周`
  return `${prefix} · ${fmt(start)} - ${fmt(end)}`
})

function shiftWeek(delta) {
  weekOffset.value += delta
}

// ------------------------------------------------------------------ 数据
function loadCourses() {
  try {
    const raw = localStorage.getItem(scopedKey(STORAGE_KEY))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    // 没有数据就是空课表，绝不注入任何示例课程
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveCourses(list) {
  try {
    localStorage.setItem(scopedKey(STORAGE_KEY), JSON.stringify(list))
  } catch {
    // 隐私模式/存储满时忽略
  }
}

function courseColor(name) {
  let hash = 0
  for (const ch of String(name || '')) {
    hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  }
  return PALETTE[hash % PALETTE.length]
}

function courseStyle(course) {
  const start = Math.min(...course.sections)
  const end = Math.max(...course.sections)
  const color = courseColor(course.name)
  return {
    gridColumn: course.weekday + 1,
    // 表头占第 1 行，第 1 节从第 2 行开始
    gridRow: `${start + 1} / span ${end - start + 1}`,
    background: withAlpha(color, 0.16),
    borderColor: withAlpha(color, 0.55),
    color: darken(color)
  }
}

// ------------------------------------------------------------------ 导入
function openImport() {
  importOpen.value = true
  resetImport()
}

function resetImport() {
  importMode.value = 'smart'
  importText.value = ''
  importError.value = ''
  previewCourses.value = []
  showPreview.value = false
}

function closeImport() {
  importOpen.value = false
  resetImport()
}

function parseCourses(raw) {
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error('不是合法的 JSON，请检查逗号和引号')
  }
  if (!Array.isArray(data)) throw new Error('顶层必须是数组 []')
  if (!data.length) throw new Error('数组是空的')

  return data.map((item, index) => {
    const label = `第 ${index + 1} 条`
    if (!item || typeof item !== 'object') throw new Error(`${label} 不是对象`)

    const name = String(item.name || '').trim()
    if (!name) throw new Error(`${label} 缺少 name`)

    const weekday = Number(item.weekday)
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
      throw new Error(`${label} 的 weekday 必须是 1-7`)
    }

    const sections = Array.isArray(item.sections)
      ? item.sections
          .map(Number)
          .filter(n => Number.isInteger(n) && n >= 1 && n <= 13)
      : []
    if (!sections.length) throw new Error(`${label} 的 sections 必须是 1-13 的数组`)

    return {
      name,
      location: String(item.location || '').trim(),
      weekday,
      sections: [...new Set(sections)].sort((a, b) => a - b)
    }
  })
}

/** 周几字符 → 1-7 */
function weekdayFromChar(ch) {
  const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 }
  if (map[ch]) return map[ch]
  const n = Number(ch)
  return Number.isInteger(n) && n >= 1 && n <= 7 ? n : 0
}

/** "1-2" / "第1-2节" / "1,2" → [1,2] */
function parseSections(text) {
  const nums = String(text || '')
    .split(/[-~—至、,，\s]+/)
    .map(Number)
    .filter(n => Number.isInteger(n) && n >= 1 && n <= 13)
  if (!nums.length) return []
  const start = Math.min(...nums)
  const end = Math.max(...nums)
  const list = []
  for (let i = start; i <= end; i++) list.push(i)
  return list
}

/** 内部结构 → 可编辑行（节次用文本，方便用户直接改） */
function toEditable(course) {
  const sections = Array.isArray(course.sections) ? course.sections : []
  const start = sections.length ? Math.min(...sections) : 1
  const end = sections.length ? Math.max(...sections) : start
  return {
    name: course.name || '',
    location: course.location || '',
    weekday: Number(course.weekday) || 1,
    sectionsText: start === end ? String(start) : `${start}-${end}`,
    warning: course.warning || '',
    severity: course.severity || ''
  }
}

// 课程名里的噪声片段（教师/学分/周次等），解析后统一剥离
const COURSE_NOISE_RE = /(教师|老师|授课|任课|学分|周次|学时|考试|备注|班级)[:：]?\s*[^\s，,；;、]*/g

/**
 * 二次清洗：去噪、连堂补齐、冲突检测，并给每行标出「需复核」的等级
 * - warn  (黄)：缺地点、连堂被自动补齐
 * - error (红)：缺课程名、同一天节次冲突
 */
function sanitizeCourses(list) {
  const cleaned = list.map((course) => {
    let name = String(course.name || '').replace(COURSE_NOISE_RE, '').replace(/\s+/g, ' ').trim()
    // 去掉「（1-16周）」这类尾巴
    name = name.replace(/[（(]\s*\d+\s*[-~至]\s*\d+\s*周\s*[)）]/g, '').trim()

    let sections = Array.isArray(course.sections) ? [...course.sections] : []
    let warning = ''
    let severity = ''

    // 连堂补齐：恰好两个端点且跨度 > 1，视为「1-3节」被拆成了 [1,3]
    if (sections.length === 2 && sections[1] - sections[0] > 1) {
      const start = sections[0]
      const end = sections[1]
      sections = []
      for (let i = start; i <= end; i++) sections.push(i)
      warning = `已自动补齐为 ${start}-${end} 节`
      severity = 'warn'
    }

    const location = String(course.location || '').trim()
    if (!location) {
      warning = warning || '缺少地点'
      severity = severity || 'warn'
    }

    if (!name) {
      warning = '缺少课程名'
      severity = 'error'
    }

    return {
      name,
      location,
      weekday: Number(course.weekday),
      sections,
      warning,
      severity
    }
  })

  // 同一天节次冲突（两门课都标红）
  for (let i = 0; i < cleaned.length; i++) {
    for (let j = i + 1; j < cleaned.length; j++) {
      const a = cleaned[i]
      const b = cleaned[j]
      if (a.weekday !== b.weekday) continue
      if (!a.sections.some(s => b.sections.includes(s))) continue
      a.severity = 'error'
      b.severity = 'error'
      a.warning = a.warning || '与另一门课节次冲突'
      b.warning = b.warning || '与另一门课节次冲突'
    }
  }

  return cleaned
}

/** 从 AI 返回内容里抠出 JSON 数组（防止 ```json 包裹） */
function extractJson(content) {
  const text = String(content || '').trim()
  const match = text.match(/\[[\s\S]*\]/)
  return match ? match[0] : text
}

/** 校验并收敛 AI 输出 */
function normalizeAiCourses(list) {
  if (!Array.isArray(list)) return []
  return list
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const name = String(item.name || '').trim()
      const weekday = Number(item.weekday)
      const sections = Array.isArray(item.sections)
        ? item.sections.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 13)
        : []
      if (!name || !Number.isInteger(weekday) || weekday < 1 || weekday > 7 || !sections.length) {
        return null
      }
      return {
        name,
        location: String(item.location || '').trim(),
        weekday,
        sections: [...new Set(sections)].sort((a, b) => a - b)
      }
    })
    .filter(Boolean)
}

/** 调 AI 解析（超时 15s） */
async function parseWithAi(text) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch('/api/deepseek', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: COURSE_PARSE_PROMPT },
          { role: 'user', content: text.slice(0, 6000) }
        ],
        temperature: 0
      }),
      signal: controller.signal
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = await response.json()
    const content = data?.choices?.[0]?.message?.content || ''
    return normalizeAiCourses(JSON.parse(extractJson(content)))
  } finally {
    clearTimeout(timer)
  }
}

/** 本地正则兜底：识别「周一 第1-2节 课程名 地点」这类行 */
function localParse(text) {
  const lines = String(text || '')
    .split(/\r?\n+/)
    .map(line => line.trim())
    .filter(Boolean)

  const courses = []
  for (const line of lines) {
    const wd = line.match(/(?:周|星期)\s*([一二三四五六日天1-7])/)
    if (!wd) continue
    const weekday = weekdayFromChar(wd[1])
    if (!weekday) continue

    const sec = line.match(/第?\s*(\d{1,2})\s*(?:[-~—至、,，]\s*(\d{1,2}))?\s*节/)
    if (!sec) continue
    const start = Number(sec[1])
    const end = sec[2] ? Number(sec[2]) : start
    if (start < 1 || start > 13 || end < start || end > 13) continue

    let rest = line
      .replace(/(?:周|星期)\s*[一二三四五六日天1-7]/, '')
      .replace(/第?\s*\d{1,2}\s*(?:[-~—至、,，]\s*\d{1,2})?\s*节/, '')
      .replace(/[：:]/g, ' ')
      .trim()

    const locMatch = rest.match(/([A-Za-z]-?\d{1,3}(?:-\d{1,4})?|教学楼\S*|[A-Za-z]\d{2,4})/)
    const location = locMatch ? locMatch[1] : ''
    if (locMatch) rest = rest.replace(locMatch[1], '')

    const name = rest.replace(/\s+/g, ' ').trim()
    if (!name) continue

    const sections = []
    for (let i = start; i <= end; i++) sections.push(i)
    courses.push({ name, location, weekday, sections })
  }
  return courses
}

/** 智能解析：AI 优先，失败/空结果走本地正则 */
async function handleSmartParse() {
  const text = importText.value.trim()
  if (!text) {
    importError.value = '请先粘贴课表文本'
    return
  }
  if (parsing.value) return

  parsing.value = true
  importError.value = ''
  try {
    let list = []
    try {
      list = await parseWithAi(text)
    } catch (err) {
      console.warn('[课表] AI 解析失败，改用本地正则：', err?.message || err)
    }
    if (!list.length) list = localParse(text)

    if (!list.length) {
      importError.value =
        '未能识别出课程。可切换到「JSON 直贴」手动填写，或检查文本里是否包含「周一/第1-2节」这类信息。'
      return
    }
    previewCourses.value = sanitizeCourses(list).map(toEditable)
    showPreview.value = true
  } finally {
    parsing.value = false
  }
}

/** JSON 直贴：校验后同样进预览 */
function handleJsonPreview() {
  importError.value = ''
  try {
    const parsed = parseCourses(importText.value)
    previewCourses.value = sanitizeCourses(parsed).map(toEditable)
    showPreview.value = true
  } catch (err) {
    importError.value = err?.message || String(err)
  }
}

/** 预览确认：写入 localStorage */
function confirmPreview() {
  const list = previewCourses.value
    .map((row) => ({
      name: String(row.name || '').trim(),
      location: String(row.location || '').trim(),
      weekday: Number(row.weekday),
      sections: parseSections(row.sectionsText)
    }))
    .filter(c => c.name && c.weekday >= 1 && c.weekday <= 7 && c.sections.length)

  if (!list.length) {
    importError.value = '没有有效课程：课程名、星期、节次都不能为空'
    return
  }

  courses.value = list
  saveCourses(list)
  importOpen.value = false
  resetImport()
  showToast(`已导入 ${list.length} 门课程`, 'success')
}

// ------------------------------------------------------------------ 色块点击编辑
function openCourseEditor(course, index) {
  const sections = Array.isArray(course.sections) ? course.sections : []
  const start = sections.length ? Math.min(...sections) : 1
  const end = sections.length ? Math.max(...sections) : start
  editingCourse.value = {
    index,
    name: course.name || '',
    location: course.location || '',
    weekday: Number(course.weekday) || 1,
    sectionsText: start === end ? String(start) : `${start}-${end}`
  }
}

function closeCourseEditor() {
  editingCourse.value = null
}

function saveCourseEdit() {
  const edit = editingCourse.value
  if (!edit) return

  const name = String(edit.name || '').trim()
  const sections = parseSections(edit.sectionsText)
  if (!name) {
    showToast('课程名不能为空', 'error')
    return
  }
  if (!sections.length) {
    showToast('节次不能为空，例如 1-2', 'error')
    return
  }

  const list = courses.value.slice()
  list[edit.index] = {
    name,
    location: String(edit.location || '').trim(),
    weekday: Number(edit.weekday),
    sections
  }
  courses.value = list
  saveCourses(list)
  editingCourse.value = null
  showToast('已保存', 'success')
}

function deleteCourse() {
  const edit = editingCourse.value
  if (!edit) return
  const list = courses.value.filter((_, i) => i !== edit.index)
  courses.value = list
  saveCourses(list)
  editingCourse.value = null
  showToast('已删除课程', 'success')
}

// ------------------------------------------------------------------ 课表 → 日历
/** 本周第 weekday 天（1-7）的 YYYY-MM-DD */
function dateOfThisWeek(weekday) {
  const today = getBeijingToday()
  const [y, m, d] = today.split('-').map(Number)
  const todayNum = Math.floor(Date.UTC(y, m - 1, d) / 86400000)
  const monday = todayNum - (weekdayOfDayNumber(todayNum) - 1)
  return dayNumberToString(monday + (weekday - 1))
}

/** 把当前课表批量写进日历（本周），标题带「每周重复」标识 */
function addWeekToCalendar() {
  if (!courses.value.length) {
    showToast('课表还是空的，先导入课程', 'error')
    return
  }

  const list = loadSchedules()
  const existing = new Set(list.map(s => `${s.title}|${s.startDate || ''}`))
  const next = [...list]
  let added = 0
  let skipped = 0

  for (const course of courses.value) {
    const dateStr = dateOfThisWeek(course.weekday)
    const title = `${course.name}（每周重复）`

    if (existing.has(`${title}|${dateStr}`)) {
      skipped += 1
      continue
    }

    const start = Math.min(...course.sections)
    const end = Math.max(...course.sections)
    const startTime = SECTION_TIMES[start - 1]?.split('-')[0] || ''
    const endTime = SECTION_TIMES[end - 1]?.split('-')[1] || ''

    next.push({
      id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      title,
      time: `${dateStr} ${startTime}-${endTime}`.trim(),
      location: course.location || '',
      items: [],
      unit: '',
      credit: '',
      isImportant: false,
      isDuration: false,
      startDate: dateStr,
      endDate: '',
      color: '#1677ff',
      source: `课表导入：${course.name} ${start}-${end} 节`,
      repeat: 'weekly',
      done: false
    })
    existing.add(`${title}|${dateStr}`)
    added += 1
  }

  if (!added) {
    showToast(`本周课表已在日历里（${skipped} 条已存在）`, 'info')
    return
  }

  saveSchedules(next)
  // 通知 HomeView 重新读取日程，日历立即刷新
  window.dispatchEvent(new CustomEvent('kb:data-replaced'))
  showToast(`已加入 ${added} 条${skipped ? `，跳过 ${skipped} 条重复` : ''}`, 'success')
}

onMounted(() => {
  courses.value = loadCourses()
})
</script>

<template>
  <div class="timetable">
    <!-- 工具栏：周切换 + 导入 -->
    <header class="toolbar">
      <div class="week-switch">
        <button class="week-btn" aria-label="上一周" @click="shiftWeek(-1)">‹</button>
        <span class="week-label">{{ weekLabel }}</span>
        <button class="week-btn" aria-label="下一周" @click="shiftWeek(1)">›</button>
        <button class="week-today" @click="weekOffset = 0">本周</button>
      </div>
      <div class="toolbar-actions">
        <button class="calendar-btn" type="button" @click="addWeekToCalendar">加入日历</button>
        <button class="import-btn" @click="openImport">导入课表</button>
      </div>
    </header>

    <!-- 空状态：还没有导入过课表 -->
    <div v-if="!courses.length" class="empty-state">
      <div class="empty-icon">🗓️</div>
      <h2>还没有课表</h2>
      <p>点击右上角「导入课表」，粘贴课表文字即可自动解析。</p>
      <button class="import-btn" type="button" @click="openImport">导入课表</button>
    </div>

    <!-- 课表：横向滚动 + CSS Grid -->
    <div v-else class="timetable-scroll">
      <div class="timetable-grid">
        <!-- 表头 -->
        <div class="corner" :style="{ gridColumn: 1, gridRow: 1 }">节次</div>
        <div
          v-for="(day, i) in WEEKDAYS"
          :key="day"
          class="head-cell"
          :style="{ gridColumn: i + 2, gridRow: 1 }"
        >
          {{ day }}
        </div>

        <!-- 节次 + 时间（sticky 左列） -->
        <div
          v-for="sec in SECTIONS"
          :key="'sec-' + sec"
          class="section-cell"
          :style="{ gridColumn: 1, gridRow: sec + 1 }"
        >
          <span class="section-no">{{ sec }}</span>
          <span class="section-time">{{ SECTION_TIMES[sec - 1] }}</span>
        </div>

        <!-- 空白格子（撑出网格） -->
        <template v-for="sec in SECTIONS" :key="'row-' + sec">
          <div
            v-for="day in 7"
            :key="'slot-' + sec + '-' + day"
            class="slot"
            :style="{ gridColumn: day + 1, gridRow: sec + 1 }"
          ></div>
        </template>

        <!-- 课程块（覆盖在格子上） -->
        <div
          v-for="(course, index) in courses"
          :key="course.name + course.weekday + index"
          class="course"
          :style="courseStyle(course)"
          :title="`${course.name}${course.location ? ' · ' + course.location : ''}（点击编辑）`"
          role="button"
          tabindex="0"
          @click="openCourseEditor(course, index)"
          @keyup.enter="openCourseEditor(course, index)"
        >
          <div class="course-name">{{ course.name }}</div>
          <div v-if="course.location" class="course-loc">{{ course.location }}</div>
        </div>
      </div>
    </div>

    <!-- 导入模态框 -->
    <div v-if="importOpen" class="modal-mask" @click.self="closeImport">
      <div class="modal">
        <header class="modal-head">
          <h2>{{ showPreview ? '确认导入' : '导入课表' }}</h2>
          <button class="modal-close" aria-label="关闭" @click="closeImport">✕</button>
        </header>

        <!-- 第一步：输入 -->
        <template v-if="!showPreview">
          <div class="import-tabs">
            <button
              type="button"
              :class="{ active: importMode === 'smart' }"
              @click="importMode = 'smart'"
            >✨ 智能解析</button>
            <button
              type="button"
              :class="{ active: importMode === 'json' }"
              @click="importMode = 'json'"
            >{ } JSON 直贴</button>
          </div>

          <p class="modal-tip">
            {{ importMode === 'smart'
              ? '把课表文字直接粘进来，格式乱一点没关系：'
              : '粘贴 JSON 数组（字段：name / location / weekday / sections）：' }}
          </p>

          <textarea
            v-model="importText"
            class="import-text"
            :class="{ mono: importMode === 'json' }"
            rows="8"
            :placeholder="importMode === 'smart' ? IMPORT_PLACEHOLDER_SMART : IMPORT_PLACEHOLDER_JSON"
          ></textarea>

          <details class="import-help">
            <summary>📷 使用说明：截图怎么导入？</summary>
            <ol>
              <li>在微信里打开课表截图，<b>长按图片 →「提取文字」</b> → 全选复制；</li>
              <li>或在小程序 / 教务系统里直接全选复制课表文字；</li>
              <li>粘贴到上面的输入框，点「解析并预览」；</li>
              <li>解析结果可以逐项修改，确认无误再点「确认导入」。</li>
            </ol>
          </details>

          <p v-if="importError" class="import-error">{{ importError }}</p>

          <footer class="modal-foot">
            <button class="cancel-btn" type="button" @click="closeImport">取消</button>
            <button
              class="confirm-btn"
              type="button"
              :disabled="parsing"
              @click="importMode === 'json' ? handleJsonPreview() : handleSmartParse()"
            >
              {{ parsing ? '解析中…' : '解析并预览' }}
            </button>
          </footer>
        </template>

        <!-- 第二步：可编辑预览 -->
        <template v-else>
          <p class="modal-tip">请核对并修改（节次填 1-2、3-4 这种格式），确认后写入课表：</p>

          <div class="preview-wrap">
            <table class="preview-table">
              <thead>
                <tr>
                  <th>课程</th>
                  <th>星期</th>
                  <th>节次</th>
                  <th>地点</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(row, index) in previewCourses"
                  :key="index"
                  :class="{ 'row-warn': row.severity === 'warn', 'row-error': row.severity === 'error' }"
                >
                  <td>
                    <input v-model="row.name" class="cell-input" placeholder="课程名" />
                    <span v-if="row.warning" class="row-tip" :class="row.severity">{{ row.warning }}</span>
                  </td>
                  <td>
                    <select v-model.number="row.weekday" class="cell-input">
                      <option v-for="(day, i) in WEEKDAYS" :key="day" :value="i + 1">{{ day }}</option>
                    </select>
                  </td>
                  <td><input v-model="row.sectionsText" class="cell-input" placeholder="1-2" /></td>
                  <td><input v-model="row.location" class="cell-input" placeholder="地点" /></td>
                  <td>
                    <button
                      class="row-del"
                      type="button"
                      aria-label="删除这一行"
                      @click="previewCourses.splice(index, 1)"
                    >✕</button>
                  </td>
                </tr>
              </tbody>
            </table>
            <p v-if="!previewCourses.length" class="preview-empty">没有可导入的课程，请返回重新解析。</p>
          </div>

          <p v-if="importError" class="import-error">{{ importError }}</p>

          <footer class="modal-foot">
            <button class="cancel-btn" type="button" @click="showPreview = false">返回修改</button>
            <button
              class="confirm-btn"
              type="button"
              :disabled="!previewCourses.length"
              @click="confirmPreview"
            >
              确认导入 {{ previewCourses.length }} 门
            </button>
          </footer>
        </template>
      </div>
    </div>

    <!-- 课程编辑弹窗（点击课表色块打开） -->
    <div v-if="editingCourse" class="modal-mask" @click.self="closeCourseEditor">
      <div class="modal editor">
        <header class="modal-head">
          <h2>编辑课程</h2>
          <button class="modal-close" aria-label="关闭" @click="closeCourseEditor">✕</button>
        </header>

        <label class="edit-field">
          <span>课程名</span>
          <input v-model="editingCourse.name" class="cell-input" placeholder="如 高等数学" />
        </label>
        <label class="edit-field">
          <span>地点</span>
          <input v-model="editingCourse.location" class="cell-input" placeholder="如 C-5-409" />
        </label>
        <div class="edit-row">
          <label class="edit-field">
            <span>星期</span>
            <select v-model.number="editingCourse.weekday" class="cell-input">
              <option v-for="(day, i) in WEEKDAYS" :key="day" :value="i + 1">{{ day }}</option>
            </select>
          </label>
          <label class="edit-field">
            <span>节次</span>
            <input v-model="editingCourse.sectionsText" class="cell-input" placeholder="如 1-2" />
          </label>
        </div>

        <footer class="modal-foot editor-foot">
          <button class="cancel-btn danger-text" type="button" @click="deleteCourse">删除课程</button>
          <div class="editor-actions">
            <button class="cancel-btn" type="button" @click="closeCourseEditor">取消</button>
            <button class="confirm-btn" type="button" @click="saveCourseEdit">保存</button>
          </div>
        </footer>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 嵌入 HomeView 的 content-body：填满高度，不再独立全屏 */
.timetable {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-sizing: border-box;
  color: #1f2328;
  font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
}

.toolbar {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  flex-wrap: wrap; flex-shrink: 0;
}

/* 空课表引导 */
.empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 40px 20px;
  text-align: center;
}
.empty-icon { font-size: 46px; line-height: 1; }
.empty-state h2 { margin: 12px 0 4px; font-size: 17px; font-weight: 700; color: #1f2328; }
.empty-state p { margin: 0 0 16px; font-size: 12.5px; line-height: 1.7; color: #8f959e; }
.week-switch { display: flex; align-items: center; gap: 6px; }
.week-btn {
  width: 30px; height: 30px; display: flex; align-items: center; justify-content: center;
  background: #fff; border: 1px solid #e6eaf0; border-radius: 8px;
  color: #57606a; font-size: 16px; cursor: pointer; font-family: inherit;
}
.week-btn:hover { background: #f2f7ff; color: #1677ff; border-color: #b3d4ff; }
.week-label {
  min-width: 190px;
  text-align: center;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}
.week-today {
  padding: 5px 10px; font-size: 12px; color: #57606a; background: #fff;
  border: 1px solid #e6eaf0; border-radius: 8px; cursor: pointer; font-family: inherit;
}
.week-today:hover { color: #1677ff; border-color: #b3d4ff; }

.toolbar-actions { display: flex; gap: 8px; }
.import-btn {
  padding: 8px 16px; font-size: 13px; color: #fff; background: #1677ff;
  border: none; border-radius: 9px; cursor: pointer; font-family: inherit;
  box-shadow: 0 4px 12px rgba(22, 119, 255, 0.24);
}
.import-btn:hover { background: #0f5fd6; }
.calendar-btn {
  padding: 8px 14px; font-size: 13px; color: #1677ff; background: #f2f7ff;
  border: 1px solid #d6e6ff; border-radius: 9px; cursor: pointer; font-family: inherit;
}
.calendar-btn:hover { background: #e8f2ff; border-color: #b3d4ff; }

/* 横向滚动容器 */
.timetable-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid #e9edf3;
  border-radius: 12px;
  background: #fff;
}

.timetable-grid {
  display: grid;
  grid-template-columns: 62px repeat(7, minmax(0, 1fr));
  grid-auto-rows: 56px;
  gap: 1px;
  background: #eef1f5;
  min-width: 740px;
}

/* 表头吸顶 */
.corner,
.head-cell {
  position: sticky;
  top: 0;
  z-index: 4;
  background: #fbfcfd;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  color: #57606a;
}

/* 左上角同时吸顶 + 吸左 */
.corner {
  left: 0;
  z-index: 6;
  font-size: 10px;
  color: #9aa4af;
}

/* 左侧节次 + 时间列：横向滑动时固定 */
.section-cell {
  position: sticky;
  left: 0;
  z-index: 3;
  background: #fbfcfd;
  border-right: 1px solid #e5eaf1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
  line-height: 1.1;
  padding: 2px 0;
}
.section-no {
  font-size: 13px;
  font-weight: 700;
  color: #57606a;
}
.section-time {
  font-size: 8px;
  color: #9aa4af;
  white-space: nowrap;
}

/* 空白格子 */
.slot { background: #fff; }

/* 课程块（点击可编辑） */
.course {
  z-index: 2;
  margin: 3px;
  padding: 6px 8px;
  border: 1px solid;
  border-radius: 8px;
  overflow: hidden;
  min-height: 44px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  box-sizing: border-box;
  cursor: pointer;
  transition: box-shadow 0.16s ease;
}
.course:hover { box-shadow: 0 4px 12px rgba(15, 35, 70, 0.12); }
.course-name {
  font-size: 12px;
  font-weight: 700;
  line-height: 1.3;
  word-break: break-word;
}
.course-loc {
  font-size: 10px;
  opacity: 0.75;
  word-break: break-word;
}

/* 导入模态框 */
.modal-mask {
  position: fixed; inset: 0; z-index: 100;
  display: flex; align-items: center; justify-content: center; padding: 20px;
  background: rgba(17, 24, 39, 0.45); backdrop-filter: blur(2px);
}
.modal {
  width: min(560px, 100%); max-height: 90vh; overflow-y: auto;
  background: #fff; border-radius: 16px; padding: 18px 20px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.22); box-sizing: border-box;
}
.modal-head { display: flex; align-items: center; justify-content: space-between; }
.modal-head h2 { margin: 0; font-size: 17px; font-weight: 700; }
.modal-close {
  width: 30px; height: 30px; border: none; border-radius: 50%;
  background: #f4f5f7; color: #8f959e; cursor: pointer; font-size: 13px;
}
.modal-close:hover { background: #e9ebef; color: #3f4650; }

.modal-tip { margin: 12px 0 6px; font-size: 12px; color: #6b7684; }
.modal-example {
  margin: 0; padding: 10px 12px; font-size: 11px; line-height: 1.6;
  background: #f7f8fa; border-radius: 8px; overflow-x: auto; color: #57606a;
}
.modal-hint { margin: 6px 0 10px; font-size: 11px; color: #9aa4af; }

.import-text {
  width: 100%; box-sizing: border-box; padding: 10px 12px;
  font-size: 12.5px; font-family: inherit; line-height: 1.6;
  color: #1f2328; background: #f7f9fc; border: 1px solid #e6eaf0;
  border-radius: 10px; outline: none; resize: vertical;
}
.import-text.mono { font-family: Consolas, monospace; font-size: 11px; }
.import-text:focus { background: #fff; border-color: #91caff; box-shadow: 0 0 0 3px rgba(22, 119, 255, 0.12); }

.import-error { margin: 8px 0 0; font-size: 12px; color: #dc2626; }

/* 智能解析 / JSON 直贴 切换 */
.import-tabs {
  display: flex; gap: 4px; margin: 12px 0 4px; padding: 3px;
  background: #f4f6fa; border-radius: 10px;
}
.import-tabs button {
  flex: 1; padding: 7px 10px; font-size: 12.5px; color: #6b7684;
  background: transparent; border: none; border-radius: 8px;
  cursor: pointer; font-family: inherit;
}
.import-tabs button.active {
  color: #1677ff; background: #fff; font-weight: 600;
  box-shadow: 0 1px 4px rgba(15, 35, 70, 0.08);
}

/* 使用说明折叠面板 */
.import-help {
  margin: 10px 0 0; padding: 8px 10px; font-size: 11.5px; color: #6b7684;
  background: #f7f9fc; border: 1px solid #e9edf3; border-radius: 9px;
}
.import-help summary { cursor: pointer; color: #1677ff; font-weight: 600; }
.import-help ol { margin: 8px 0 0; padding-left: 18px; line-height: 1.9; }

/* 可编辑预览表格 */
.preview-wrap {
  max-height: 46vh; overflow: auto; margin-top: 8px;
  border: 1px solid #e9edf3; border-radius: 10px;
}
.preview-table { width: 100%; border-collapse: collapse; font-size: 12px; }
.preview-table th {
  position: sticky; top: 0; z-index: 1; padding: 8px 6px;
  text-align: left; font-size: 11px; color: #8f959e;
  background: #fbfcfd; border-bottom: 1px solid #eef1f5; white-space: nowrap;
}
.preview-table td { padding: 4px 6px; border-bottom: 1px solid #f2f4f7; }
.cell-input {
  width: 100%; box-sizing: border-box; padding: 6px 8px;
  font-size: 12px; font-family: inherit; color: #1f2328;
  background: #fff; border: 1px solid #e6eaf0; border-radius: 7px; outline: none;
}
.cell-input:focus { border-color: #91caff; box-shadow: 0 0 0 2px rgba(22, 119, 255, 0.1); }
select.cell-input { cursor: pointer; }
.row-del {
  width: 24px; height: 24px; padding: 0; font-size: 10px; color: #8f959e;
  background: #f4f5f7; border: none; border-radius: 50%; cursor: pointer;
}
.row-del:hover { color: #fff; background: #dc2626; }
.preview-empty { margin: 0; padding: 20px; text-align: center; font-size: 12px; color: #9aa4af; }

/* 需复核的行：黄=提醒，红=错误/冲突 */
.preview-table tr.row-warn { background: #fffbe6; }
.preview-table tr.row-error { background: #fff1f0; }
.row-tip { display: block; margin-top: 3px; font-size: 10px; line-height: 1.4; }
.row-tip.warn { color: #d97706; }
.row-tip.error { color: #dc2626; }

.modal-foot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.cancel-btn {
  padding: 8px 16px; font-size: 13px; color: #57606a; background: #f5f7fa;
  border: 1px solid #e2e7ee; border-radius: 9px; cursor: pointer; font-family: inherit;
}
.confirm-btn {
  padding: 8px 18px; font-size: 13px; color: #fff; background: #1677ff;
  border: none; border-radius: 9px; cursor: pointer; font-family: inherit;
}
.confirm-btn:hover { background: #0f5fd6; }

/* 课程编辑弹窗 */
.editor { width: min(420px, 100%); }
.edit-field { display: flex; flex-direction: column; gap: 5px; margin: 12px 0; font-size: 12px; color: #6b7684; }
.edit-field .cell-input { width: 100%; }
.edit-row { display: flex; gap: 10px; }
.edit-row .edit-field { flex: 1; }
.editor-foot { justify-content: space-between; align-items: center; }
.editor-actions { display: flex; gap: 8px; }
.danger-text { color: #dc2626; background: #fff5f4; border-color: #ffd6d2; }

@media (max-width: 768px) {
  .timetable-grid { min-width: 700px; grid-auto-rows: 52px; grid-template-columns: 56px repeat(7, minmax(0, 1fr)); }
  .section-no { font-size: 12px; }
  .section-time { font-size: 7.5px; }
  .course { margin: 2px; padding: 5px 6px; min-height: 40px; }
  .course-name { font-size: 11px; }
  .course-loc { font-size: 9px; }
  /* 课表头部：周切换独占一行，文字禁止竖排，空间不够时横向滚动 */
  .toolbar { flex-wrap: wrap; gap: 8px; }
  .week-switch {
    flex: 1 1 100%;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .week-switch::-webkit-scrollbar { display: none; }
  .week-label {
    min-width: 0;
    flex: 1;
    font-size: 12px;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .week-btn { width: 28px; height: 28px; flex-shrink: 0; }
  .week-today { padding: 4px 8px; font-size: 11px; flex-shrink: 0; }
  .toolbar-actions { flex: 1 1 100%; justify-content: flex-end; }
  .import-btn { flex-shrink: 0; }
  /* 预览表格在窄屏横向滚动，避免四列挤成一条 */
  .preview-table { min-width: 520px; }
  .modal { padding: 14px; }
}
</style>
