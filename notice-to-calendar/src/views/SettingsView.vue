<script setup>
/**
 * 设置：内嵌在主布局右侧的内容区（不再用居中弹窗）。
 * 内容：账户（用户 ID）、数据（导出 CSV / 清空）、关于与反馈（版本 / 更新日志 / 反馈入口）。
 */
import { ref } from 'vue'
import { showToast } from '../utils/toast'
import { getNickname, loadUserId } from '../utils/user'
import { deleteRemote } from '../utils/cloudSync'
import { loadSchedules } from '../modules/storage'
import { getBeijingToday } from '../modules/parser'

const APP_VERSION = 'v0.5-release'
const FEEDBACK_URL = 'https://github.com/jinhh123/notice-to-calendar-plus/issues'

const clearArmed = ref(false) // 清空数据的二次确认态
const clearing = ref(false) // 清空中（等云端删除返回）
let clearTimer = null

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

/** 导出当前用户全部日程为 CSV（带 BOM，Excel 中文不乱码） */
function exportCsv() {
  const list = loadSchedules()
  if (!list.length) {
    showToast('还没有日程可导出', 'error')
    return
  }

  const header = [
    '标题', '时间', '地点', '单位', '学分',
    '重要', '持续', '开始', '结束', '已完成', '重复', '颜色', '原文'
  ]
  const rows = list.map(s => [
    s.title || '',
    s.time || '',
    s.location || '',
    s.unit || '',
    s.credit || '',
    s.isImportant ? '是' : '否',
    s.isDuration ? '是' : '否',
    s.startDate || '',
    s.endDate || '',
    s.done ? '是' : '否',
    s.repeat || '',
    s.color || '',
    s.source || ''
  ])

  const csv = [header, ...rows]
    .map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
    .join('\r\n')

  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `通知随手记_日程_${getBeijingToday()}.csv`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  showToast(`已导出 ${list.length} 条日程`, 'success')
}

/**
 * 彻底清空：先删云端 KV，再清本地。
 * 同时清掉历史遗留 key（无前缀 / 昵称前缀），否则刷新时 migrateLegacySchedules
 * 会把早期测试数据重新迁移回来 —— 这就是「幽灵数据」复活的来源。
 */
async function clearAllData() {
  if (!clearArmed.value) {
    clearArmed.value = true
    clearTimer = setTimeout(() => {
      clearArmed.value = false
    }, 4000)
    return
  }

  const userId = loadUserId()
  if (!userId) return

  clearing.value = true
  clearArmed.value = false
  if (clearTimer) {
    clearTimeout(clearTimer)
    clearTimer = null
  }

  // 1. 先删云端
  const cloudOk = await deleteRemote(userId)

  // 2. 清本地：当前 userId 前缀 + 历史遗留 key
  const keys = new Set(
    Object.keys(localStorage).filter(key => key.startsWith(`${userId}_`))
  )
  keys.add('notice_schedules') // 最早的无前缀数据

  const nickname = getNickname()
  if (nickname) keys.add(`user_${nickname}_notice_schedules`) // 上一版昵称前缀

  try {
    keys.forEach(key => localStorage.removeItem(key))
  } catch {
    // 忽略
  }

  clearing.value = false

  if (cloudOk) {
    showToast('已清空本地与云端数据', 'success', 4000)
    setTimeout(() => window.location.reload(), 900)
  } else {
    // 云端没删掉时不要自动刷新，否则 pull 会把旧数据拉回来
    showToast('本地已清空，但云端清空失败（网络或 KV 未绑定）；刷新前请先处理云端', 'error', 8000)
  }
}
</script>

<template>
  <section class="settings-view">
    <header class="page-head">
      <h1>设置</h1>
      <p>账户、数据与关于。所有数据默认存在本机，登录同一昵称 + 密码可在其他设备恢复。</p>
    </header>

    <div class="settings-grid">
      <!-- 账户 -->
      <article class="settings-card">
        <h2>账户</h2>
        <div class="row">
          <div class="info">
            <strong>我的用户 ID</strong>
            <p>{{ loadUserId() || '—' }}</p>
          </div>
          <button class="btn" type="button" @click="copyUserId">复制</button>
        </div>
        <p class="hint">换设备登录时可用它核对身份。忘记密码将无法找回云端数据。</p>
      </article>

      <!-- 数据 -->
      <article class="settings-card">
        <h2>数据</h2>
        <div class="row">
          <div class="info">
            <strong>导出全部日程</strong>
            <p>下载为 CSV，可用 Excel 打开</p>
          </div>
          <button class="btn" type="button" @click="exportCsv">导出</button>
        </div>
        <div class="row danger">
          <div class="info">
            <strong>清空所有数据</strong>
            <p>本地 + 云端一起清空；需点两次确认</p>
          </div>
          <button class="btn danger" type="button" :disabled="clearing" @click="clearAllData">
            {{ clearing ? '清空中…' : clearArmed ? '再点一次' : '清空' }}
          </button>
        </div>
      </article>

      <!-- 关于与反馈 -->
      <article class="settings-card">
        <h2>关于与反馈</h2>
        <div class="row">
          <div class="info">
            <strong>当前版本</strong>
            <p>{{ APP_VERSION }}</p>
          </div>
          <a class="btn" :href="FEEDBACK_URL" target="_blank" rel="noreferrer">反馈意见</a>
        </div>

        <div class="changelog">
          <strong>更新日志</strong>
          <ul>
            <li>v0.5 · 重复日程生效、通知提醒、CSV 导出、密码加固</li>
            <li>v0.4 · 课表智能解析、周视图、删除撤销、同步状态</li>
            <li>v0.3 · 移动端 FAB 录入、日历任意天查询</li>
          </ul>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped>
.settings-view {
  height: 100%;
  overflow-y: auto;
  padding: 0 0 20px;
}

.page-head { margin-bottom: 16px; }
.page-head h1 {
  margin: 0 0 6px;
  font-size: 20px;
  font-weight: 750;
  color: #1f2328;
}
.page-head p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.7;
  color: #8f959e;
}

.settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 14px;
  max-width: 980px;
}

.settings-card {
  padding: 18px;
  background: #fff;
  border: 1px solid #e9edf3;
  border-radius: 16px;
  box-shadow: 0 2px 10px rgba(15, 35, 70, 0.04);
  min-width: 0;
}
.settings-card h2 {
  margin: 0 0 6px;
  font-size: 14px;
  font-weight: 700;
  color: #1f2328;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 0;
  border-top: 1px solid #f4f6f9;
}
.row:first-of-type { border-top: none; padding-top: 4px; }

.info { min-width: 0; }
.info strong {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: #1f2328;
}
.info p {
  margin: 4px 0 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: #8f959e;
  word-break: break-all;
}

.btn {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 7px 15px;
  font-size: 12.5px;
  font-family: inherit;
  color: #1677ff;
  background: #f2f7ff;
  border: 1px solid #d6e6ff;
  border-radius: 8px;
  text-decoration: none;
  cursor: pointer;
  transition: background 0.16s ease;
}
.btn:hover { background: #e8f2ff; }
.btn.danger { color: #dc2626; background: #fff5f4; border-color: #ffd6d2; }
.btn.danger:hover { background: #ffeceb; }

.hint {
  margin: 10px 0 0;
  padding-top: 10px;
  border-top: 1px solid #f4f6f9;
  font-size: 11px;
  line-height: 1.6;
  color: #9aa4af;
}

.changelog {
  margin-top: 10px;
  padding-top: 12px;
  border-top: 1px solid #f4f6f9;
}
.changelog strong {
  display: block;
  font-size: 12px;
  color: #6b7684;
}
.changelog ul {
  margin: 8px 0 0;
  padding-left: 16px;
  font-size: 11.5px;
  line-height: 2;
  color: #8f959e;
}
.changelog li { margin: 0; }

@media (max-width: 768px) {
  .settings-view { padding: 0 0 100px; }
  .settings-grid { grid-template-columns: 1fr; gap: 10px; }
  .settings-card { padding: 15px; border-radius: 14px; }
  .page-head h1 { font-size: 18px; }
}
</style>
