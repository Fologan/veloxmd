// =============================================================================
// Visor de imágenes ampliadas, como el de Obsidian 1.15: fondo oscuro, la
// imagen centrada y su nombre arriba. ← y → pasan a la anterior o la
// siguiente (dando la vuelta); la rueda acerca y aleja hacia el puntero
// (×1 a ×10), `+`/`=` y `-` también; con zoom, arrastrar la mueve; doble clic
// acerca ×2,5 o vuelve. Escape, Espacio, la X o un clic fuera lo cierran.
// =============================================================================

import { DEFAULT_IMAGE_LABELS } from './labels.js'

export interface LightboxItem {
  url: string
  alt?: string
  title?: string
}

export interface LightboxOptions {
  closeLabel?: string
  /** Imagen del editor desde la que crece al abrirse. */
  origin?: HTMLElement | null
  onClose?: () => void
  /** Documento donde se monta (por defecto, el de `origin` o `document`). */
  doc?: Document
}

export interface LightboxHandle {
  close(): void
  readonly element: HTMLElement
}

export const MIN_ZOOM = 1
export const MAX_ZOOM = 10
const ZOOM_STEP = 1.2
const DOUBLE_CLICK_ZOOM = 2.5

/** Siguiente nivel de zoom con `+` (`direction` > 0) o `-`, redondeado a décimas. */
export function nextZoom(zoom: number, direction: number): number {
  const scaled = Number((zoom * (direction > 0 ? ZOOM_STEP : 1 / ZOOM_STEP)).toFixed(2)) * 10
  const rounded = (direction > 0 ? Math.ceil(scaled) : Math.floor(scaled)) / 10
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, rounded))
}

/** Zoom tras una vuelta de rueda `deltaY` (en píxeles). */
export function wheelZoom(zoom: number, deltaY: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * Math.exp(-deltaY / 300)))
}

/** Índice anterior o siguiente, dando la vuelta. */
export function wrapIndex(index: number, step: number, length: number): number {
  return (((index + step) % length) + length) % length
}

const element = <K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className: string): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag)
  node.className = className
  return node
}

export function openLightbox(items: LightboxItem[], start: number, options: LightboxOptions = {}): LightboxHandle | null {
  if (!items.length) return null
  const doc = options.doc ?? options.origin?.ownerDocument ?? document
  const view = doc.defaultView ?? window
  let index = Math.min(Math.max(start, 0), items.length - 1)
  let zoom = 1
  let panX = 0
  let panY = 0
  let spaceHeld = false
  let drag: { x: number; y: number; panX: number; panY: number } | null = null
  let moved = false

  const container = element(doc, 'div', 'veloxmd-lightbox')
  container.tabIndex = -1
  container.setAttribute('role', 'dialog')
  container.setAttribute('aria-modal', 'true')
  const media = element(doc, 'div', 'veloxmd-lightbox-media')
  const titlebar = element(doc, 'div', 'veloxmd-lightbox-title')
  const close = element(doc, 'button', 'veloxmd-lightbox-close')
  close.type = 'button'
  close.title = options.closeLabel ?? DEFAULT_IMAGE_LABELS.close
  close.setAttribute('aria-label', close.title)
  close.textContent = '×'
  container.append(media, titlebar, close)

  const images = items.map((item) => {
    const img = element(doc, 'img', 'veloxmd-lightbox-image')
    img.src = item.url
    img.alt = item.alt ?? ''
    img.draggable = false
    img.decoding = 'async'
    return img
  })
  const current = () => images[index]

  const clampPan = () => {
    const img = current()
    const maxX = Math.max(0, (img.offsetWidth * zoom - media.offsetWidth) / 2)
    const maxY = Math.max(0, (img.offsetHeight * zoom - media.offsetHeight) / 2)
    panX = Math.min(maxX, Math.max(-maxX, panX))
    panY = Math.min(maxY, Math.max(-maxY, panY))
  }
  const apply = () => {
    if (zoom <= 1) {
      panX = 0
      panY = 0
    } else clampPan()
    container.classList.toggle('is-zoomed', zoom > 1)
    container.dataset.zoom = zoom.toFixed(2)
    current().style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`
  }
  /** Cambia el zoom dejando quieto el punto de pantalla `(x, y)`. */
  const zoomAt = (next: number, x: number, y: number) => {
    const rect = media.getBoundingClientRect()
    const dx = x - rect.left - rect.width / 2
    const dy = y - rect.top - rect.height / 2
    const ratio = next / zoom
    panX = (panX - dx) * ratio + dx
    panY = (panY - dy) * ratio + dy
    zoom = next
    apply()
  }
  const zoomCenter = (next: number) => {
    const rect = media.getBoundingClientRect()
    zoomAt(next, rect.left + rect.width / 2, rect.top + rect.height / 2)
  }
  const show = () => {
    const item = items[index]
    titlebar.textContent = item.title ?? item.alt ?? ''
    media.replaceChildren(current())
    zoom = 1
    apply()
  }
  const navigate = (step: number) => {
    if (images.length < 2) return
    current().style.transform = ''
    index = wrapIndex(index, step, images.length)
    show()
  }

  const finish = () => {
    if (!container.isConnected) return
    container.remove()
    doc.removeEventListener('keydown', onKey, true)
    doc.removeEventListener('keyup', onKeyUp, true)
    options.onClose?.()
  }
  const onKey = (event: KeyboardEvent) => {
    let handled = true
    if (event.key === 'Escape') finish()
    else if (event.key === ' ') {
      if (!event.repeat) spaceHeld = true
    } else if (event.key === '+' || event.key === '=') zoomCenter(nextZoom(zoom, 1))
    else if (event.key === '-') zoomCenter(nextZoom(zoom, -1))
    else if (event.key === '0') {
      zoom = 1
      apply()
    } else if (event.key === 'ArrowRight') navigate(1)
    else if (event.key === 'ArrowLeft') navigate(-1)
    else handled = false
    if (handled) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  // Espacio abre el visor desde el editor: se cierra al soltar otra pulsación hecha aquí.
  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key !== ' ' || !spaceHeld) return
    spaceHeld = false
    event.preventDefault()
    event.stopPropagation()
    finish()
  }

  close.addEventListener('click', finish)
  media.addEventListener('click', (event) => {
    if (event.target !== current() && !moved) finish()
  })
  media.addEventListener('dblclick', (event) => {
    if (event.target !== current()) return
    if (zoom > 1) {
      zoom = 1
      apply()
    } else zoomAt(DOUBLE_CLICK_ZOOM, event.clientX, event.clientY)
  })
  container.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      const scale = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 800 : 1
      zoomAt(wheelZoom(zoom, event.deltaY * scale), event.clientX, event.clientY)
    },
    { passive: false },
  )
  media.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    moved = false
    if (zoom <= 1 || event.target !== current()) return
    event.preventDefault()
    drag = { x: event.clientX, y: event.clientY, panX, panY }
    media.setPointerCapture?.(event.pointerId)
    container.classList.add('is-dragging')
  })
  media.addEventListener('pointermove', (event) => {
    if (!drag) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (Math.abs(dx) + Math.abs(dy) > 3) moved = true
    panX = drag.panX + dx
    panY = drag.panY + dy
    apply()
  })
  const endDrag = () => {
    drag = null
    container.classList.remove('is-dragging')
  }
  media.addEventListener('pointerup', endDrag)
  media.addEventListener('pointercancel', endDrag)

  doc.body.append(container)
  doc.addEventListener('keydown', onKey, true)
  doc.addEventListener('keyup', onKeyUp, true)
  show()
  container.focus({ preventScroll: true })
  growFrom(options.origin ?? null, current(), view)
  return { close: finish, element: container }
}

/** Entrada: la imagen crece desde donde estaba en el editor. */
function growFrom(origin: HTMLElement | null, img: HTMLImageElement, view: Window) {
  if (!origin || typeof img.animate !== 'function') return
  const from = origin.getBoundingClientRect()
  const grow = () => {
    const to = img.getBoundingClientRect()
    if (!to.width || !to.height || !from.width) return
    const scale = Math.max(from.width / to.width, from.height / to.height)
    const dx = from.left + from.width / 2 - (to.left + to.width / 2)
    const dy = from.top + from.height / 2 - (to.top + to.height / 2)
    img.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: 'translate(0, 0) scale(1)' }], {
      duration: 200,
      easing: 'cubic-bezier(0.4, 0, 0.22, 1)',
    })
  }
  if (img.complete) view.requestAnimationFrame(grow)
  else img.addEventListener('load', grow, { once: true })
}
