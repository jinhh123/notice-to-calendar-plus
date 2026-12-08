import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import './style.css'
import { showToast } from './utils/toast'

createApp(App).use(router).mount('#app')

// Service Worker：新版本接管（controllerchange）时提示刷新，
// 避免用户一直看到旧缓存里的 CSS/JS。
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  // 首次安装时 clientsClaim 也会触发 controllerchange，那次不提示
  const hadController = Boolean(navigator.serviceWorker.controller)

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return
    showToast('应用已更新，请刷新页面', 'success', 8000)
  })

  window.addEventListener('load', () => {
    navigator.serviceWorker
      // updateViaCache: 'none' —— sw.js 本身不走 HTTP 缓存，发版后能立刻发现新版本
      .register('/sw.js', { updateViaCache: 'none' })
      .then((registration) => {
        // 主动检查一次更新，避免用户长期挂着页面一直用旧 chunk
        registration.update().catch(() => {})
      })
      .catch((err) => {
        console.warn('Service Worker 注册失败:', err)
      })
  })
}
