import { createRouter, createWebHistory } from 'vue-router'

const routes = [
  {
    path: '/',
    name: 'Home',
    // 主页面懒加载：首屏只加载路由表，点进来才下载页面代码
    component: () => import('../views/HomeView.vue')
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

export default router
