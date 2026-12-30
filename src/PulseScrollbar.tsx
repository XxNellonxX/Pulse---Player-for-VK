import { useEffect, useRef } from 'react'
import './PulseScrollbar.css'

type Props = { targetId?: string; label?: string }

/** Slim Pulse scrollbar for the main page. It mirrors the native scroll offset,
 * supports wheel, track clicks, dragging and keyboard navigation. */
export function PulseScrollbar({ targetId = 'pulse-content-scroll', label = 'Прокрутка страницы' }: Props) {
  const rail = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const thumb = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const target = document.getElementById(targetId)
    const railEl = rail.current
    const trackEl = track.current
    const thumbEl = thumb.current
    if (!target || !railEl || !trackEl || !thumbEl) return

    let frame = 0
    let idleTimer = 0
    let drag: { pointerId: number; startY: number; startTop: number } | null = null
    let metrics = { thumb: 0, travel: 0, maxScroll: 0 }

    const measureRail = () => {
      const rect = target.getBoundingClientRect()
      const player = document.querySelector<HTMLElement>('.player-wrap')?.getBoundingClientRect()
      const top = Math.max(0, rect.top + 12)
      const playerTop = player && player.height > 0 ? player.top : window.innerHeight
      const bottom = Math.min(window.innerHeight, rect.bottom, playerTop) - 12
      railEl.style.top = top + 'px'
      railEl.style.height = Math.max(0, bottom - top) + 'px'
    }

    const sync = () => {
      frame = 0
      const trackHeight = trackEl.clientHeight
      const maxScroll = Math.max(0, target.scrollHeight - target.clientHeight)
      const overflow = maxScroll > 1 && trackHeight > 0
      railEl.classList.toggle('is-visible', overflow)
      railEl.setAttribute('aria-hidden', overflow ? 'false' : 'true')
      railEl.tabIndex = overflow ? 0 : -1
      if (!overflow) { metrics = { thumb: 0, travel: 0, maxScroll: 0 }; return }
      const thumbHeight = Math.min(trackHeight, Math.max(38, trackHeight * target.clientHeight / target.scrollHeight))
      const travel = Math.max(0, trackHeight - thumbHeight)
      const progress = maxScroll > 0 ? Math.min(1, Math.max(0, target.scrollTop / maxScroll)) : 0
      const thumbTop = travel * progress
      metrics = { thumb: thumbHeight, travel, maxScroll }
      thumbEl.style.height = thumbHeight + 'px'
      thumbEl.style.transform = 'translate3d(0,' + thumbTop + 'px,0)'
      const percent = Math.round(progress * 100)
      railEl.setAttribute('aria-valuenow', String(percent))
      railEl.setAttribute('aria-valuetext', percent + ' процентов')
    }

    const refresh = () => { measureRail(); sync() }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(refresh) }

    const flashScrolling = () => {
      railEl.classList.add('is-scrolling')
      if (idleTimer) window.clearTimeout(idleTimer)
      idleTimer = window.setTimeout(() => railEl.classList.remove('is-scrolling'), 700)
    }

    const onScroll = () => { schedule(); flashScrolling() }

    const scrollToPointer = (clientY: number) => {
      if (metrics.maxScroll <= 0 || metrics.travel <= 0) return
      const rect = trackEl.getBoundingClientRect()
      const thumbTop = Math.min(metrics.travel, Math.max(0, clientY - rect.top - metrics.thumb / 2))
      target.scrollTop = thumbTop / metrics.travel * metrics.maxScroll
    }

    const onRailPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !railEl.classList.contains('is-visible')) return
      if ((event.target as HTMLElement).closest('.pulse-scrollbar-thumb')) return
      event.preventDefault()
      scrollToPointer(event.clientY)
      railEl.focus({ preventScroll: true })
    }

    const onThumbPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      drag = { pointerId: event.pointerId, startY: event.clientY, startTop: target.scrollTop }
      railEl.classList.add('is-dragging')
      thumbEl.setPointerCapture(event.pointerId)
      railEl.focus({ preventScroll: true })
    }

    const onThumbPointerMove = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId || metrics.travel <= 0) return
      event.preventDefault()
      const delta = event.clientY - drag.startY
      target.scrollTop = drag.startTop + delta * metrics.maxScroll / metrics.travel
    }

    const endDrag = (event: PointerEvent) => {
      if (!drag || drag.pointerId !== event.pointerId) return
      if (thumbEl.hasPointerCapture(event.pointerId)) thumbEl.releasePointerCapture(event.pointerId)
      drag = null
      railEl.classList.remove('is-dragging')
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const page = Math.max(120, target.clientHeight * 0.85)
      const key = event.key
      let next: number | null = null
      if (key === 'ArrowDown' || key === 'ArrowRight') next = target.scrollTop + 52
      else if (key === 'ArrowUp' || key === 'ArrowLeft') next = target.scrollTop - 52
      else if (key === 'PageDown') next = target.scrollTop + page
      else if (key === 'PageUp') next = target.scrollTop - page
      else if (key === 'Home') next = 0
      else if (key === 'End') next = metrics.maxScroll
      if (next === null) return
      event.preventDefault()
      target.scrollTop = Math.min(metrics.maxScroll, Math.max(0, next))
      flashScrolling()
    }

    const onWheel = (event: WheelEvent) => {
      if (!railEl.classList.contains('is-visible')) return
      event.preventDefault()
      target.scrollTop += event.deltaY
    }

    const onContextMenu = (event: MouseEvent) => event.stopPropagation()

    target.addEventListener('scroll', onScroll, { passive: true })
    railEl.addEventListener('pointerdown', onRailPointerDown)
    thumbEl.addEventListener('pointerdown', onThumbPointerDown)
    thumbEl.addEventListener('pointermove', onThumbPointerMove)
    thumbEl.addEventListener('pointerup', endDrag)
    thumbEl.addEventListener('pointercancel', endDrag)
    railEl.addEventListener('keydown', onKeyDown)
    railEl.addEventListener('wheel', onWheel, { passive: false })
    railEl.addEventListener('contextmenu', onContextMenu)
    window.addEventListener('resize', schedule)

    const resizeObserver = new ResizeObserver(schedule)
    resizeObserver.observe(target)
    if (target.firstElementChild) resizeObserver.observe(target.firstElementChild)
    const playerWrap = document.querySelector<HTMLElement>('.player-wrap')
    if (playerWrap) resizeObserver.observe(playerWrap)

    const mutationObserver = new MutationObserver(schedule)
    mutationObserver.observe(target, { childList: true, subtree: true })

    refresh()

    return () => {
      if (frame) cancelAnimationFrame(frame)
      if (idleTimer) window.clearTimeout(idleTimer)
      resizeObserver.disconnect()
      mutationObserver.disconnect()
      target.removeEventListener('scroll', onScroll)
      railEl.removeEventListener('pointerdown', onRailPointerDown)
      thumbEl.removeEventListener('pointerdown', onThumbPointerDown)
      thumbEl.removeEventListener('pointermove', onThumbPointerMove)
      thumbEl.removeEventListener('pointerup', endDrag)
      thumbEl.removeEventListener('pointercancel', endDrag)
      railEl.removeEventListener('keydown', onKeyDown)
      railEl.removeEventListener('wheel', onWheel)
      railEl.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('resize', schedule)
    }
  }, [targetId])

  return <div ref={rail} className="pulse-scrollbar" role="scrollbar" aria-label={label} aria-orientation="vertical" aria-controls={targetId} aria-valuemin={0} aria-valuemax={100} aria-valuenow={0} tabIndex={-1}>
    <div ref={track} className="pulse-scrollbar-track" aria-hidden="true"><div ref={thumb} className="pulse-scrollbar-thumb" /></div>
  </div>
}
