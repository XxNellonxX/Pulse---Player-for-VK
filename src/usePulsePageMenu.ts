import { useEffect } from 'react'

/** Position the app menu at the cursor, keeping it inside the native window. */
export function usePulsePageMenu(refreshKey: string) {
  useEffect(() => {
    let lastOpener: HTMLElement | null = null
    const element = () => document.getElementById('pulse-page-menu')
    const open = (event: Event) => {
      const point = (event as CustomEvent<{ x: number; y: number }>).detail
      lastOpener = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const menu = element(); if (!menu || !point) return
      menu.hidden = false
      const x = Math.max(10, Math.min(point.x, window.innerWidth - menu.offsetWidth - 10))
      const y = Math.max(10, Math.min(point.y, window.innerHeight - menu.offsetHeight - 10))
      menu.style.cssText = `position:fixed;left:${x}px;top:${y}px;z-index:91`
      menu.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
    }
    const dismiss = (event: Event) => {
      const menu = element(); if (!menu || menu.hidden) return
      if (event instanceof KeyboardEvent && event.key === 'Escape' || event.type === 'pointerdown' && !menu.contains(event.target as Node) || event.type === 'resize' || event.type === 'scroll' && event.target === document) {
        menu.hidden = true
        if (document.activeElement === document.body || menu.contains(document.activeElement)) lastOpener?.focus({ preventScroll: true })
      }
    }
    window.addEventListener('pulse-menu-at', open); document.addEventListener('pointerdown', dismiss, true); document.addEventListener('keydown', dismiss); document.addEventListener('scroll', dismiss, true); window.addEventListener('resize', dismiss)
    return () => { window.removeEventListener('pulse-menu-at', open); document.removeEventListener('pointerdown', dismiss, true); document.removeEventListener('keydown', dismiss); document.removeEventListener('scroll', dismiss, true); window.removeEventListener('resize', dismiss); element()?.removeAttribute('style') }
  }, [refreshKey])
}
