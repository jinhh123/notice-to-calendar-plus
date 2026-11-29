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
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service Worker 注册失败:', err)
    })
  })
}
