// 无依赖轻提示：原生 DOM + CSS transition，顶部居中，2 秒后自动移除 DOM 节点
// type 支持 info（默认灰黑）/ success（绿）/ error（红）

const TYPE_BG = {
  info: 'rgba(31, 35, 40, 0.92)',
  success: '#12a150',
  error: '#dc2626'
}

const BASE_STYLE =
  'position:fixed;top:20px;left:50%;z-index:9999;' +
  'max-width:80vw;padding:10px 18px;font-size:14px;color:#fff;' +
  'border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,0.18);' +
  'opacity:0;transform:translateX(-50%) translateY(-12px);' +
  'transition:opacity 0.25s ease, transform 0.25s ease;pointer-events:none;'

export function showToast(message, type = 'info', duration = 2000) {
  const el = document.createElement('div')
  el.setAttribute('role', 'status')
  el.style.cssText = BASE_STYLE + `background:${TYPE_BG[type] || TYPE_BG.info};`
  el.textContent = message
  document.body.appendChild(el)

  // 下一帧触发淡入（从 opacity:0 过渡到 1）
  requestAnimationFrame(() => {
    el.style.opacity = '1'
    el.style.transform = 'translateX(-50%) translateY(0)'
  })

  // duration 后淡出，transition 结束后移除节点
  setTimeout(() => {
    el.style.opacity = '0'
    el.style.transform = 'translateX(-50%) translateY(-12px)'
    el.addEventListener('transitionend', () => el.remove(), { once: true })
    setTimeout(() => el.remove(), 300) // 兜底：transitionend 未触发时也移除
  }, duration)
}
