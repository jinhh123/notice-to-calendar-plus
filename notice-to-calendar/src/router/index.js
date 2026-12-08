import { createRouter, createWebHistory } from 'vue-router'
// 首页同步导入：避免「旧 index.html 缓存 + 旧 HomeView chunk 已删除」导致的白屏。
// 首页几乎必然要加载，懒加载收益很小，chunk 404 的风险却很大。
import HomeView from '../views/HomeView.vue'

const routes = [
  {
    path: '/',
    name: 'Home',
    component: HomeView
  },
  {
    path: '/console',
    name: 'Control',
    // 本地知识库控制台：状态 + 扫描/暂停/日志/目录
    component: () => import('../views/ControlView.vue')
  },
  {
    path: '/kickstarter',
    name: 'Kickstarter',
    // 破冰助手：独立任务池 + AI 两分钟启动动作，路由级懒加载
    component: () => import('../views/KickstarterView.vue')
  },
  {
    // 课表已并入 HomeView 主布局（带侧边栏）；旧直链重定向到首页并切到课表视图
    path: '/timetable',
    redirect: { path: '/', query: { view: 'timetable' } }
  },
  {
    // 兜底：未知路径回首页
    path: '/:pathMatch(.*)*',
    redirect: '/'
  }
]

const router = createRouter({
  // history 模式：地址栏是干净的路径；开发由 Vite 兜底，
  // 线上 PWA 已有 navigateFallback=/index.html，刷新深链不会 404
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior: () => ({ top: 0 })
})

// 线上发版后，旧 index.html 可能仍被 Service Worker 缓存，
// 它引用的 chunk 已被新部署删除 → 动态 import 失败 → 整页白屏。
// 这里捕获后清一次 SW/缓存并重载，拿最新的 index.html。
const CHUNK_RELOAD_KEY = 'chunk_reload_at'

router.onError(async (error) => {
  const message = String(error?.message || error || '')
  const isChunkError = /dynamically imported module|Importing a module script|Loading chunk .* failed/i.test(message)
  if (!isChunkError) return

  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0)
    // 10 秒内只重载一次，避免死循环
    if (Date.now() - last < 10000) return
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
  } catch {
    // 忽略
  }

  // 清掉旧 SW 与缓存，防止重载后仍拿到旧 index.html
  try {
    const registrations = (await navigator.serviceWorker?.getRegistrations?.()) || []
    await Promise.all(registrations.map((r) => r.unregister()))
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys()
      await Promise.all(keys.map((key) => caches.delete(key)))
    }
  } catch {
    // 清缓存失败也继续重载
  }

  window.location.reload()
})

export default router
