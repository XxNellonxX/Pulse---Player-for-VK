import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy, Scissors, TextSelect, ClipboardPaste, type LucideIcon } from 'lucide-react'
import './PulseMenu.css'

export type PulseMenuItem = {
  id: string; label: string; icon?: LucideIcon; hint?: string; disabled?: boolean; danger?: boolean
  checked?: boolean; separatorBefore?: boolean; onSelect: () => void
}
type Position = { left: number; top: number; origin: string }
const EDGE = 10

/** Focus returns to the opener. A menu in a portal never changes the row or seeks through sibling rows. */
export function PulseMenu({ items, position, label, onClose, restoreFocus }: { items: PulseMenuItem[]; position: {x: number; y: number} | {anchor: DOMRect, align?: 'start' | 'end'}; label: string; onClose: () => void; restoreFocus?: () => void }) {
  const menu = useRef<HTMLDivElement>(null), labelId = useId()
  const [place, setPlace] = useState<Position | null>(null)
  const close = () => { onClose(); restoreFocus?.() }
  useLayoutEffect(() => {
    const element = menu.current
    if (!element) return
    const { width, height } = element.getBoundingClientRect()
    const anchor = 'anchor' in position ? position.anchor : null
    const point = 'x' in position ? position : null
    const preferredX = anchor ? ('align' in position && position.align === 'end' ? anchor.right - width : anchor.left) : point!.x
    const preferredY = anchor ? anchor.bottom + 5 : point!.y
    const left = Math.max(EDGE, Math.min(window.innerWidth - width - EDGE, preferredX))
    const above = preferredY + height > window.innerHeight - EDGE
    const top = Math.max(EDGE, above ? Math.min(point?.y ?? window.innerHeight, anchor ? anchor.top - height - 5 : window.innerHeight) : preferredY)
    setPlace({ left, top, origin: `${above ? 'bottom' : 'top'} ${anchor && 'align' in position && position.align === 'end' ? 'right' : 'left'}` })
  }, [position, items.length])
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const enabled = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled)') || [])]
    const onPointer = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) close() }
    const onScroll = (event: Event) => { if (!menu.current?.contains(event.target as Node)) close() }
    const onResize = () => close()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return }
      if (!['ArrowDown','ArrowUp','Home','End','Tab'].includes(event.key)) return
      event.preventDefault(); event.stopPropagation()
      if (event.key === 'Tab') { close(); return }
      const all = enabled(), at = all.indexOf(document.activeElement as HTMLButtonElement)
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length
      all[next]?.focus()
    }
    document.addEventListener('pointerdown', onPointer, true)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize); window.addEventListener('blur', onResize)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onPointer, true)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize); window.removeEventListener('blur', onResize)
      document.removeEventListener('keydown', onKey, true)
      if (!previous?.isConnected) return
      // Only return focus if the pointer didn't choose another control.
      if (restoreFocus) restoreFocus()
    }
  }, [])
  useEffect(() => { if (place) enabledFocus(menu.current) }, [place, items.length])
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown','ArrowUp','Home','End','Tab'].includes(event.key)) return
    event.preventDefault(); event.stopPropagation()
    if (event.key === 'Tab') { close(); return }
    const all = enabledFocus(menu.current), at = all.indexOf(document.activeElement as HTMLButtonElement)
    all[event.key === 'Home' ? 0 : event.key === 'End' ? all.length - 1 : (at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  }
  if (!items.length) return null
  return createPortal(<div ref={menu} className="pulse-menu" hidden={!place} style={place ? { left: place.left, top: place.top, transformOrigin: place.origin } : undefined} role="menu" aria-label={label} onContextMenu={event => event.preventDefault()} onKeyDown={onKeyDown}>{items.map(item => { const Icon = item.icon; return <div key={item.id}>{item.separatorBefore && <div className="pulse-menu-divider" aria-hidden="true" />}<button type="button" role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.checked} aria-describedby={labelId} className={`${item.danger ? 'is-danger' : ''} ${item.checked ? 'is-checked' : ''}`} disabled={item.disabled} onClick={() => { close(); item.onSelect() }}>{Icon && <Icon size={15} aria-hidden="true" />}{Icon && item.checked && <Check size={12} className="pulse-menu-check" aria-hidden="true" />}<span className="pulse-menu-label">{item.label.slice(0, 1).toUpperCase() + item.label.slice(1).toLowerCase()}</span>{item.hint && <kbd>{item.hint}</kbd>}</button></div> })}</div>, document.body)
}
function enabledFocus(root: HTMLElement | null): HTMLButtonElement[] {
  const all = [...(root?.querySelectorAll<HTMLButtonElement>('[role=menuitem]:not(:disabled), [role=menuitemcheckbox]:not(:disabled)') || [])]
  all[0]?.focus({ preventScroll: true })
  return all
}

/** Text replacement goes through the native undo stack; clipboard APIs stay optional in the web preview. */
function edit(input: HTMLInputElement | HTMLTextAreaElement, mode: 'cut' | 'copy' | 'paste' | 'all') {
  if (mode === 'all') { input.select(); input.focus({ preventScroll: true }); return }
  // Execute from the still-active item click handler, before focus restoration.
  const exec = (command: string) => { try { return document.execCommand(command) } catch { /* The browser policy can decline clipboard access. */ return false } }
  if (mode === 'copy') {
    const exec = (command: string) => { try { return document.execCommand(command) } catch { return false } }
    const text = input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0)
    if (exec('copy')) return
    void navigator.clipboard.writeText(text).catch(() => {})
    return
  }
  if (mode === 'cut') {
    const text = input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0)
    if (!exec('cut')) void navigator.clipboard.writeText(text).catch(() => {})
    return
  }
  if (mode === 'paste') {
    void navigator.clipboard.readText().then(text => {
      if (!text || input.disabled || input.readOnly) return
      const start = input.selectionStart ?? input.value.length, end = input.selectionEnd ?? start
      input.focus({ preventScroll: true }); input.setSelectionRange(start, end)
      // Insert clipboard text through the controlled field's native setter + input event.
      const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(input, input.value.slice(0, start) + text + input.value.slice(end))
      input.setSelectionRange(start + text.length, start + text.length)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }).catch(() => {})
  }
}

export type TextMenuState = { x: number; y: number; input: HTMLInputElement | HTMLTextAreaElement; returnFocus: HTMLElement }

export function TextSelectionMenu({ menu, onClose }: { menu: TextMenuState; onClose: () => void }) {
  const { input } = menu
  const start = input.selectionStart ?? 0, end = input.selectionEnd ?? start
  const nothing = ['password','email','number'].includes(input.type) || start === end
  const copy = (command: 'cut' | 'copy' | 'paste' | 'all') => { input.focus({ preventScroll: true }); edit(input, command) }
  const items: PulseMenuItem[] = [
    { id: 'cut', label: 'Вырезать', icon: Scissors, hint: 'Ctrl+X', disabled: nothing || input.readOnly, onSelect: () => copy('cut') },
    { id: 'copy', label: 'Копировать', icon: Copy, hint: 'Ctrl+C', disabled: nothing, onSelect: () => copy('copy') },
    { id: 'paste', label: 'Вставить', icon: ClipboardPaste, hint: 'Ctrl+V', disabled: input.readOnly || input.disabled, onSelect: () => copy('paste') },
    { id: 'all', label: 'Выделить всё', icon: TextSelect, hint: 'Ctrl+A', disabled: !input.value, separatorBefore: true, onSelect: () => copy('all') },
  ]
  return <PulseMenu items={items} position={{ x: menu.x, y: menu.y }} label="Редактирование текста" onClose={onClose} restoreFocus={() => menu.returnFocus.focus({ preventScroll: true })}/>
}

/** Keep one document-level fallback for fields that do not opt into a custom menu. */
export function usePulseTextMenu() {
  const [menu, setMenu] = useState<TextMenuState | null>(null)
  useEffect(() => {
    const handler = (event: MouseEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && (target.closest('input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=color]), textarea, [contenteditable=true]') || target.isContentEditable)) {
        const input = target.closest('input, textarea') as HTMLInputElement | HTMLTextAreaElement | null
        if (input) { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, input, returnFocus: input }) }
        else {
          event.preventDefault(); const selection = window.getSelection(), text = selection?.toString() || ''
          const copy = () => { let ok = false; try { ok = document.execCommand('copy') } catch { /* clipboard permission */ } if (!ok) void navigator.clipboard.writeText(text).catch(() => {}) }
          const field = document.createElement('input'); field.value = text
          setMenu({ x: event.clientX, y: event.clientY, input: field, returnFocus: target } as TextMenuState)
          queueMicrotask(() => { document.querySelector('.pulse-menu button[role=menuitem]')?.addEventListener('click', copy, { once: true }) })
        }
      }
    }
    document.addEventListener('contextmenu', handler)
    return () => document.removeEventListener('contextmenu', handler)
  }, [])
  return { menu, close: () => setMenu(null) }
}
