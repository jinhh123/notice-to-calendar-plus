<script setup>
/**
 * TimetableView —— 课表视图（嵌入 HomeView 主布局，带侧边栏）
 *
 * 独立功能：用自己的 localStorage（timetable_courses_v1）存课程，不碰日历数据。
 * 布局：横向滚动容器 + CSS Grid（左侧节次/时间列 + 7 天列），移动端左右滑动看全。
 */
import { computed, onMounted, ref } from 'vue'
import { withAlpha, darken } from '../modules/color'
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

// 首次进入的硬编码假数据
const DEFAULT_COURSES = [
  { name: '高等数学', location: 'C-5-409', weekday: 1, sections: [1, 2] },
  { name: '大学英语', location: 'C-5-548', weekday: 3, sections: [3, 4] }
]

const courses = ref([])
const weekOffset = ref(0)
const importOpen = ref(false)
const importText = ref('')
const importError = ref('')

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
    if (!raw) return DEFAULT_COURSES
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) && parsed.length ? parsed : DEFAULT_COURSES
  } catch {
    return DEFAULT_COURSES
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
  importText.value = ''
  importError.value = ''
}

function closeImport() {
  importOpen.value = false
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

function confirmImport() {
  importError.value = ''
  try {
    const parsed = parseCourses(importText.value)
    courses.value = parsed
    saveCourses(parsed)
    importOpen.value = false
    showToast(`已导入 ${parsed.length} 门课程`, 'success')
  } catch (err) {
    importError.value = err?.message || String(err)
  }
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
      <button class="import-btn" @click="openImport">导入课表</button>
    </header>

    <!-- 课表：横向滚动 + CSS Grid -->
    <div class="timetable-scroll">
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
          :title="`${course.name}${course.location ? ' · ' + course.location : ''}`"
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
          <h2>导入课表</h2>
          <button class="modal-close" aria-label="关闭" @click="closeImport">✕</button>
        </header>

        <p class="modal-tip">粘贴 JSON 数组，字段说明：</p>
        <pre class="modal-example">[
  {"name": "高等数学", "location": "C-5-409", "weekday": 1, "sections": [1, 2]},
  {"name": "大学英语", "location": "C-5-548", "weekday": 3, "sections": [3, 4]}
]</pre>
        <p class="modal-hint">weekday：1=周一 … 7=周日；sections：1-13 节</p>

        <textarea
          v-model="importText"
          class="import-text"
          rows="8"
          placeholder="在这里粘贴 JSON…"
        ></textarea>

        <p v-if="importError" class="import-error">{{ importError }}</p>

        <footer class="modal-foot">
          <button class="cancel-btn" @click="closeImport">取消</button>
          <button class="confirm-btn" @click="confirmImport">导入</button>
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
.week-switch { display: flex; align-items: center; gap: 6px; }
.week-btn {
  width: 30px; height: 30px; display: flex; align-items: center; justify-content: center;
  background: #fff; border: 1px solid #e6eaf0; border-radius: 8px;
  color: #57606a; font-size: 16px; cursor: pointer; font-family: inherit;
}
.week-btn:hover { background: #f2f7ff; color: #1677ff; border-color: #b3d4ff; }
.week-label { min-width: 190px; text-align: center; font-size: 13px; font-weight: 600; }
.week-today {
  padding: 5px 10px; font-size: 12px; color: #57606a; background: #fff;
  border: 1px solid #e6eaf0; border-radius: 8px; cursor: pointer; font-family: inherit;
}
.week-today:hover { color: #1677ff; border-color: #b3d4ff; }

.import-btn {
  padding: 8px 16px; font-size: 13px; color: #fff; background: #1677ff;
  border: none; border-radius: 9px; cursor: pointer; font-family: inherit;
  box-shadow: 0 4px 12px rgba(22, 119, 255, 0.24);
}
.import-btn:hover { background: #0f5fd6; }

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

/* 课程块 */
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
}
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
  font-size: 12px; font-family: Consolas, monospace; line-height: 1.6;
  color: #1f2328; background: #f7f9fc; border: 1px solid #e6eaf0;
  border-radius: 10px; outline: none; resize: vertical;
}
.import-text:focus { background: #fff; border-color: #91caff; box-shadow: 0 0 0 3px rgba(22, 119, 255, 0.12); }

.import-error { margin: 8px 0 0; font-size: 12px; color: #dc2626; }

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

@media (max-width: 768px) {
  .timetable-grid { min-width: 700px; grid-auto-rows: 52px; grid-template-columns: 56px repeat(7, minmax(0, 1fr)); }
  .section-no { font-size: 12px; }
  .section-time { font-size: 7.5px; }
  .course { margin: 2px; padding: 5px 6px; min-height: 40px; }
  .course-name { font-size: 11px; }
  .course-loc { font-size: 9px; }
  .week-switch { flex: 1; }
  .week-label { min-width: 0; flex: 1; font-size: 12px; }
  .import-btn { flex-shrink: 0; }
}
</style>
