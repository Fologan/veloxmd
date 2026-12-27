// =============================================================================
// Menú flotante con submenús.
//
// Ratón y teclado (↑ ↓ Inicio Fin → ← Enter Espacio Esc Tab). Los botones no
// roban el foco: el editor conserva su selección. Un submenú que no cabe a la
// derecha se abre a la izquierda de su padre. Solo hay un menú abierto a la vez.
// =============================================================================

import { tidyItems, type MenuEntry, type MenuItem } from './build.js'

export interface MenuHandle {
  close(): void
}

interface Panel {
  node: HTMLElement
  buttons: HTMLButtonElement[]
  items: MenuItem[]
  index: number
}

const MARGIN = 8
let closeCurrent: (() => void) | null = null

function element<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className: string, text?: string) {
  const node = doc.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/** El menú cuelga de la página, no del editor: estas variables de su tema se copian. */
const LOOK = ['popup-bg', 'text', 'text-muted', 'border', 'border-bright', 'accent', 'accent-soft', 'ui-font'].map((name) => `--veloxmd-${name}`)

/** Abre el menú en las coordenadas de ventana `x`, `y`, montado en `container` y con los colores de `editor`. */
export function openMenu(items: MenuEntry[], x: number, y: number, container: HTMLElement, editor?: HTMLElement): MenuHandle {
  closeCurrent?.()
  const doc = container.ownerDocument
  const win = doc.defaultView ?? window
  const previous = doc.activeElement
  const root = element(doc, 'div', 'veloxmd-context-menu-root')
  if (editor) {
    const look = win.getComputedStyle(editor)
    for (const name of LOOK) {
      const value = look.getPropertyValue(name)
      if (value) root.style.setProperty(name, value)
    }
  }
  container.appendChild(root)
  const panels: Panel[] = []
  let closed = false

  const close = (refocus = true) => {
    if (closed) return
    closed = true
    root.remove()
    doc.removeEventListener('mousedown', outside, true)
    doc.removeEventListener('keydown', onKey, true)
    win.removeEventListener('blur', onBlur)
    win.removeEventListener('resize', onBlur)
    if (closeCurrent === handle.close) closeCurrent = null
    if (refocus && previous instanceof win.HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
  }
  const handle: MenuHandle = { close: () => close() }
  closeCurrent = handle.close

  const outside = (event: Event) => {
    if (!root.contains(event.target as Node)) close(false)
  }
  const onBlur = () => close(false)

  const closeFrom = (depth: number) => {
    while (panels.length > depth) panels.pop()!.node.remove()
  }

  const place = (node: HTMLElement, left: number, top: number, parent: DOMRect | null) => {
    const rect = node.getBoundingClientRect()
    const width = win.innerWidth
    const height = win.innerHeight
    if (left + rect.width > width - MARGIN) left = parent ? parent.left - rect.width + 2 : width - rect.width - MARGIN
    node.style.left = `${Math.max(MARGIN, left)}px`
    node.style.top = `${Math.max(MARGIN, Math.min(top, height - rect.height - MARGIN))}px`
  }

  const activate = (panel: Panel, index: number) => {
    panel.buttons.forEach((button, i) => button.classList.toggle('active', i === index))
    panel.index = index
    panel.buttons[index]?.scrollIntoView?.({ block: 'nearest' })
  }

  const openSub = (panel: Panel, index: number): Panel => {
    const rect = panel.buttons[index].getBoundingClientRect()
    const depth = panels.indexOf(panel) + 1
    return openPanel(panel.items[index].submenu!, depth, rect.right - 2, rect.top - 5, rect)
  }

  const choose = (panel: Panel, index: number) => {
    const item = panel.items[index]
    if (!item || item.disabled) return
    if (item.submenu) {
      const sub = openSub(panel, index)
      activate(sub, firstEnabled(sub, 0, 1))
      return
    }
    close()
    item.run?.()
  }

  const firstEnabled = (panel: Panel, from: number, delta: 1 | -1): number => {
    const count = panel.items.length
    for (let i = 0, next = from; i < count; i++, next = (next + delta + count) % count) {
      if (!panel.items[next].disabled) return next
    }
    return -1
  }

  function openPanel(list: MenuEntry[], depth: number, left: number, top: number, parent: DOMRect | null): Panel {
    closeFrom(depth)
    const node = element(doc, 'div', depth === 0 ? 'veloxmd-context-menu' : 'veloxmd-context-menu veloxmd-context-submenu')
    node.setAttribute('role', 'menu')
    const panel: Panel = { node, buttons: [], items: [], index: -1 }
    for (const entry of tidyItems(list)) {
      if (entry === '-') {
        node.appendChild(element(doc, 'div', 'veloxmd-context-menu-separator'))
        continue
      }
      const button = element(doc, 'button', 'veloxmd-context-menu-item')
      button.type = 'button'
      button.setAttribute('role', 'menuitem')
      if (entry.disabled) {
        button.classList.add('disabled')
        button.setAttribute('aria-disabled', 'true')
      }
      if (entry.checked !== undefined) button.setAttribute('aria-checked', String(entry.checked))
      if (entry.submenu) button.setAttribute('aria-haspopup', 'menu')
      button.append(
        element(doc, 'span', 'veloxmd-context-menu-check', entry.checked ? '✓' : ''),
        element(doc, 'span', 'veloxmd-context-menu-title', entry.title),
        element(doc, 'span', 'veloxmd-context-menu-arrow', entry.submenu ? '›' : ''),
      )
      const index = panel.buttons.length
      panel.buttons.push(button)
      panel.items.push(entry)
      button.addEventListener('mousedown', (event) => event.preventDefault())
      button.addEventListener('mouseenter', () => {
        activate(panel, index)
        if (entry.submenu && !entry.disabled) openSub(panel, index)
        else closeFrom(panels.indexOf(panel) + 1)
      })
      button.addEventListener('click', () => choose(panel, index))
      node.appendChild(button)
    }
    root.appendChild(node)
    place(node, left, top, parent)
    panels.push(panel)
    return panel
  }

  const onKey = (event: KeyboardEvent) => {
    const panel = panels[panels.length - 1]
    if (!panel) return
    const count = panel.buttons.length
    const step = (delta: 1 | -1) => {
      if (!count) return
      const start = panel.index === -1 ? (delta === 1 ? 0 : count - 1) : (panel.index + delta + count) % count
      const next = firstEnabled(panel, start, delta)
      if (next !== -1) activate(panel, next)
    }
    switch (event.key) {
      case 'Escape':
        close()
        break
      case 'Tab':
        close()
        break
      case 'ArrowDown':
        step(1)
        break
      case 'ArrowUp':
        step(-1)
        break
      case 'Home':
        if (count) activate(panel, firstEnabled(panel, 0, 1))
        break
      case 'End':
        if (count) activate(panel, firstEnabled(panel, count - 1, -1))
        break
      case 'ArrowRight':
        if (panel.items[panel.index]?.submenu) choose(panel, panel.index)
        break
      case 'ArrowLeft':
        if (panels.length > 1) closeFrom(panels.length - 1)
        break
      case 'Enter':
      case ' ':
        if (panel.index !== -1) choose(panel, panel.index)
        break
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  openPanel(items, 0, x, y, null)
  // El clic derecho que abrió el menú no debe cerrarlo.
  setTimeout(() => {
    if (closed) return
    doc.addEventListener('mousedown', outside, true)
    doc.addEventListener('keydown', onKey, true)
    win.addEventListener('blur', onBlur)
    win.addEventListener('resize', onBlur)
  })
  return handle
}

/** Cierra el menú abierto, si lo hay. */
export function closeMenu(): void {
  closeCurrent?.()
}
