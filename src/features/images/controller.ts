// =============================================================================
// ImageController — las imágenes del editor como en Obsidian 1.15.
//
// - Clic sobre una imagen: la selecciona; otro clic, la amplía.
// - El cursor la salta entera: → pegado delante (o ← detrás) la selecciona; con
//   ella seleccionada, → o ← sale por ese lado.
// - Seleccionada: Enter edita su ruta, Tab su texto alternativo, Escape la
//   suelta, Espacio la amplía, Supr/Retroceso la borra, `+`/`=` y `-` cambian
//   su ancho de 25 en 25 y `0` lo quita. Copiar/cortar llevan su Markdown.
// - Editando su ruta o su texto: Enter (con el cursor dentro) o Escape vuelven
//   a seleccionarla.
// No toca el texto del DOM: lee el modelo (`getLines`) y edita con `applyEdit`.
// =============================================================================

import { getFlatOffset } from '../../cursor.js'
import type { TextEdit } from '../typing/types.js'
import { deleteImage, resetImageWidth, selectImageAlt, selectImageSource, stepImageWidth } from './commands.js'
import { listenOutside } from '../../dom-env.js'
import { DEFAULT_IMAGE_LABELS, type ImageLabels } from './labels.js'
import { openLightbox, type LightboxHandle, type LightboxItem } from './lightbox.js'
import { imagesIn, skipImage, type ImageRef } from './size.js'

export interface ImagePosition {
  line: number
  offset: number
}

/** Imagen dentro de una línea: `[from, to)` en columnas. */
export interface ImageSpan {
  line: number
  from: number
  to: number
}

export interface ImageHost {
  /** El `.live-editor`. */
  root: HTMLElement
  /** `.veloxmd-wrapper`. */
  wrapper: HTMLElement
  getLines(): string[]
  /** Cursor si la selección está vacía; `null` si no. */
  getCaret(): ImagePosition | null
  getSelection(): { anchor: ImagePosition; head: ImagePosition } | null
  /** Selecciona `[from, to)` (o pone el cursor si son iguales). */
  select(from: ImagePosition, to: ImagePosition): void
  /** Aplica un `TextEdit` en offsets planos de `getLines().join('\n')`, en un paso de deshacer. */
  applyEdit(edit: TextEdit): void
  /** Imagen del texto que dibuja el elemento `el`, o `null`. */
  positionOfImageElement(el: HTMLElement): ImageSpan | null
  /** `false` desactiva el comportamiento (p. ej. en modo fuente). */
  isActive?(): boolean
}

export interface ImageControllerOptions {
  /** Elementos que dibujan una imagen dentro de `root`. */
  imageSelector?: string
  labels?: ImageLabels
}

export const IMAGE_SELECTED = 'veloxmd-image-selected'
export const IMAGE_SELECTING = 'veloxmd-image-selecting'
export const DEFAULT_IMAGE_SELECTOR = '.live-image-preview-wrap, [data-veloxmd-image]'
const SIZE_FLASH_MS = 900

const isElement = (value: unknown): value is HTMLElement => Boolean(value) && (value as Node).nodeType === 1

/** Nombre de archivo de una ruta o URL, para el título del visor. */
export function fileName(src: string): string {
  if (src.startsWith('data:')) return ''
  let path = src.split(/[?#]/)[0]
  try {
    path = decodeURIComponent(path)
  } catch {
    // Se deja tal cual.
  }
  return path.split(/[\\/]/).filter(Boolean).pop() ?? ''
}

/**
 * Posición por defecto de un elemento de imagen dentro de una `.live-line`
 * (`data-line`): la imagen de la línea cuya ruta o texto coincide con el `<img>`
 * (`src` o `alt`), o la primera.
 */
export function imageElementPosition(el: HTMLElement, lines: string[]): ImageSpan | null {
  const lineEl = el.closest<HTMLElement>('[data-line]')
  const line = Number(lineEl?.dataset.line)
  if (!Number.isInteger(line) || lines[line] === undefined) return null
  const images = imagesIn(lines[line])
  if (!images.length) return null
  // El dibujo va justo detrás de su texto.
  const end = getFlatOffset(lineEl!, el, 0)
  const own = images.find((image) => image.to === end)
  if (own) return { line, from: own.from, to: own.to }
  const img = el.tagName === 'IMG' ? (el as HTMLImageElement) : el.querySelector('img')
  const src = img?.getAttribute('src') ?? ''
  const alt = img?.getAttribute('alt') ?? ''
  const match =
    images.find((image) => image.src === src) ??
    images.find((image) => image.kind === 'wikilink' && (image.src === alt || image.alt === alt)) ??
    images[0]
  return { line, from: match.from, to: match.to }
}

const sameSpan = (a: ImageSpan | null, b: ImageSpan | null) => Boolean(a && b && a.line === b.line && a.from === b.from)

export class ImageController {
  private readonly host: ImageHost
  private readonly selector: string
  private readonly labels: ImageLabels
  private readonly offOutside: () => void
  private selected: ImageSpan | null = null
  private editing: { line: number; from: number } | null = null
  private lightbox: LightboxHandle | null = null
  private observer: MutationObserver | null = null
  private syncQueued = false
  private flash: { label: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null

  constructor(host: ImageHost, options: ImageControllerOptions = {}) {
    this.host = host
    this.selector = options.imageSelector ?? DEFAULT_IMAGE_SELECTOR
    this.labels = options.labels ?? DEFAULT_IMAGE_LABELS
    host.root.addEventListener('mousedown', this.onMouseDown, true)
    this.offOutside = listenOutside(host.root, 'document', 'selectionchange', this.onSelectionChange)
    if (typeof MutationObserver === 'function') {
      this.observer = new MutationObserver(() => this.queueSync())
      this.observer.observe(host.root, { childList: true, subtree: true })
    }
  }

  // ---------------------------------------------------------------------------
  // API pública
  // ---------------------------------------------------------------------------

  isSelected(): boolean {
    return this.current() !== null
  }

  /** La imagen seleccionada, si sigue en su sitio. */
  selectedImage(): ImageSpan | null {
    const current = this.current()
    return current ? { line: current.line, from: current.image.from, to: current.image.to } : null
  }

  /** ¿Se está editando la ruta o el texto de una imagen? (el cursor no la salta). */
  isEditing(): boolean {
    return this.editingImage() !== null
  }

  isLightboxOpen(): boolean {
    return this.lightbox !== null
  }

  /** Selecciona la imagen `span` y deja el cursor en su inicio. */
  select(span: ImageSpan): void {
    this.editing = null
    this.selected = { ...span }
    this.host.select({ line: span.line, offset: span.from }, { line: span.line, offset: span.from })
    this.sync()
  }

  clear(): void {
    this.editing = null
    this.setSelected(null)
  }

  /** Vuelve a pintar la clase de selección (tras redibujar líneas). */
  sync(): void {
    const selected = this.selected
    for (const el of this.host.root.querySelectorAll<HTMLElement>(this.selector)) {
      const position = selected ? this.host.positionOfImageElement(el) : null
      el.classList.toggle(IMAGE_SELECTED, sameSpan(position, selected))
    }
    this.host.root.classList.toggle(IMAGE_SELECTING, selected !== null)
  }

  /** Abre el visor en la imagen seleccionada (o en `span`). */
  open(span: ImageSpan | null = this.selectedImage()): boolean {
    if (!span || this.lightbox) return false
    const entries = this.lightboxEntries()
    let start = entries.findIndex((entry) => sameSpan(entry.span, span))
    if (start === -1) {
      const image = this.imageOf(span)
      if (!image || !/^(https?:|data:|blob:)/i.test(image.src)) return false
      entries.push({ span, item: { url: image.src, alt: image.alt, title: image.alt || fileName(image.src) }, origin: null })
      start = entries.length - 1
    }
    const keep = this.selected
    this.lightbox = openLightbox(
      entries.map((entry) => entry.item),
      start,
      {
        origin: entries[start].origin,
        doc: this.host.root.ownerDocument,
        closeLabel: this.labels.close,
        onClose: () => {
          this.lightbox = null
          this.host.root.focus({ preventScroll: true })
          if (keep && this.imageOf(keep)) this.select(keep)
        },
      },
    )
    return this.lightbox !== null
  }

  /**
   * Teclas de imagen. El editor la llama al principio de su `keydown`; si
   * devuelve `true`, la tecla ya está atendida (con `preventDefault`).
   */
  handleKey(e: KeyboardEvent): boolean {
    if (e.defaultPrevented || e.isComposing || this.lightbox) return false
    if (this.host.isActive?.() === false) return false
    const handled = this.editingKey(e) || this.selectedKey(e) || this.caretKey(e)
    if (handled) {
      e.preventDefault()
      e.stopPropagation()
    }
    return handled
  }

  /** Copiar/cortar con una imagen seleccionada: su Markdown. El editor la llama en `copy` y `cut`. */
  handleCopy(e: ClipboardEvent): boolean {
    const current = this.current()
    if (!current || !e.clipboardData) return false
    const line = this.host.getLines()[current.line]
    e.clipboardData.setData('text/plain', line.slice(current.image.from, current.image.to))
    e.preventDefault()
    if (e.type === 'cut') {
      this.selected = null
      this.run(deleteImage(this.state(), this.flat(current.line, current.image.from)))
      this.sync()
    }
    return true
  }

  destroy(): void {
    this.host.root.removeEventListener('mousedown', this.onMouseDown, true)
    this.offOutside()
    this.observer?.disconnect()
    this.observer = null
    this.lightbox?.close()
    this.lightbox = null
    this.clearFlash()
    this.selected = null
    this.editing = null
    this.sync()
  }

  // ---------------------------------------------------------------------------
  // Teclado
  // ---------------------------------------------------------------------------

  private editingKey(e: KeyboardEvent): boolean {
    if (e.key !== 'Enter' && e.key !== 'Escape') return false
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false
    const editing = this.editingImage()
    if (!editing) return false
    if (e.key === 'Enter') {
      const selection = this.host.getSelection()
      const collapsed = selection && selection.anchor.line === selection.head.line && selection.anchor.offset === selection.head.offset
      const offset = selection?.head.offset ?? 0
      if (collapsed && (offset <= editing.image.from || offset >= editing.image.to)) return false
    }
    this.select({ line: editing.line, from: editing.image.from, to: editing.image.to })
    return true
  }

  private selectedKey(e: KeyboardEvent): boolean {
    const current = this.current()
    if (!current) return false
    const { line, image } = current
    const at = this.flat(line, image.from)
    if (e.ctrlKey || e.metaKey || e.altKey) return false
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowLeft': {
        this.setSelected(null)
        if (e.shiftKey) return false
        const offset = e.key === 'ArrowRight' ? image.to : image.from
        this.host.select({ line, offset }, { line, offset })
        return true
      }
      case 'Enter':
        if (e.shiftKey) return false
        return this.startEditing(line, image.from, selectImageSource(this.state(), at))
      case 'Tab':
        if (e.shiftKey) return false
        return this.startEditing(line, image.from, selectImageAlt(this.state(), at))
      case 'Escape':
        this.setSelected(null)
        return true
      case ' ':
        if (!e.repeat) this.open()
        return true
      case 'Backspace':
      case 'Delete':
        this.selected = null
        this.run(deleteImage(this.state(), at))
        this.sync()
        return true
      case '+':
      case '=':
      case '-':
        this.resize(current, e.key === '-' ? -1 : 1)
        return true
      case '0':
        this.resize(current, null)
        return true
      case 'Shift':
      case 'Control':
      case 'Alt':
      case 'Meta':
        return false
      default:
        this.setSelected(null)
        return false
    }
  }

  private caretKey(e: KeyboardEvent): boolean {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return false
    if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return false
    const caret = this.host.getCaret()
    if (!caret) return false
    const text = this.host.getLines()[caret.line]
    if (text === undefined) return false
    const editing = this.editingImage()
    const images = imagesIn(text)
      .filter((image) => !(editing && editing.line === caret.line && editing.image.from === image.from))
      // Por referencia solo es imagen si su etiqueta está definida: entonces está dibujada.
      .filter((image) => image.kind !== 'reference' || this.elementOf({ line: caret.line, from: image.from, to: image.to }) !== null)
    const forward = e.key === 'ArrowRight'
    const adjacent = images.find((image) => (forward ? image.from === caret.offset : image.to === caret.offset))
    if (adjacent) {
      this.select({ line: caret.line, from: adjacent.from, to: adjacent.to })
      return true
    }
    const inside = images.find((image) => image.from < caret.offset && caret.offset < image.to)
    if (!inside) return false
    const target = skipImage(text, caret.offset, forward ? 'forward' : 'backward')
    if (target === null) return false
    this.host.select({ line: caret.line, offset: target }, { line: caret.line, offset: target })
    return true
  }

  private startEditing(line: number, from: number, edit: TextEdit | null): boolean {
    if (!edit) return false
    this.selected = null
    this.editing = { line, from }
    this.run(edit)
    this.sync()
    return true
  }

  private resize(current: { line: number; image: ImageRef }, direction: 1 | -1 | null): void {
    const { line, image } = current
    const at = this.flat(line, image.from)
    let edit: TextEdit | null
    if (direction === null) edit = resetImageWidth(this.state(), at)
    else {
      const max = this.host.root.clientWidth || Infinity
      edit = stepImageWidth(this.state(), at, direction, this.renderedWidth(current), max)
    }
    if (!edit) return
    this.run(edit)
    const next = imagesIn(this.host.getLines()[line] ?? '').find((candidate) => candidate.from === image.from)
    if (!next) {
      this.setSelected(null)
      return
    }
    this.select({ line, from: next.from, to: next.to })
    this.flashSize(next.width)
  }

  // ---------------------------------------------------------------------------
  // Ratón y selección
  // ---------------------------------------------------------------------------

  private onMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0 || this.host.isActive?.() === false) return
    const target = isElement(e.target) ? e.target : (e.target as Node | null)?.parentElement ?? null
    const el = target?.closest<HTMLElement>(this.selector) ?? null
    if (!el || !this.host.root.contains(el)) {
      if (this.selected) this.setSelected(null)
      return
    }
    const span = this.host.positionOfImageElement(el)
    if (!span) return
    e.preventDefault()
    e.stopPropagation()
    if (sameSpan(this.selectedImage(), span)) {
      this.open(span)
      return
    }
    this.host.root.focus({ preventScroll: true })
    this.select(span)
  }

  private onSelectionChange = (): void => {
    if (this.lightbox || (!this.selected && !this.editing)) return
    if (this.editing && !this.editingImage()) this.editing = null
    if (this.selected && !this.caretOnSelected()) this.setSelected(null)
  }

  private caretOnSelected(): boolean {
    const selected = this.selected
    const selection = this.host.getSelection()
    if (!selected || !selection) return false
    const { anchor, head } = selection
    if (anchor.line !== head.line || anchor.offset !== head.offset) return false
    return head.line === selected.line && (head.offset === selected.from || head.offset === selected.to)
  }

  // ---------------------------------------------------------------------------
  // Estado
  // ---------------------------------------------------------------------------

  private setSelected(span: ImageSpan | null): void {
    if (!span && !this.selected) return
    this.selected = span
    this.sync()
  }

  private imageOf(span: ImageSpan): ImageRef | null {
    const text = this.host.getLines()[span.line]
    if (text === undefined) return null
    return imagesIn(text).find((image) => image.from === span.from && image.to === span.to) ?? null
  }

  /** La imagen seleccionada si sigue igual y con el cursor en uno de sus bordes. */
  private current(): { line: number; image: ImageRef } | null {
    const selected = this.selected
    if (!selected) return null
    const image = this.imageOf(selected)
    if (!image || !this.caretOnSelected()) {
      this.setSelected(null)
      return null
    }
    return { line: selected.line, image }
  }

  /** La imagen en edición si la selección sigue dentro de ella. */
  private editingImage(): { line: number; image: ImageRef } | null {
    const editing = this.editing
    if (!editing) return null
    const text = this.host.getLines()[editing.line]
    const image = text === undefined ? undefined : imagesIn(text).find((candidate) => candidate.from === editing.from)
    const selection = this.host.getSelection()
    const inside =
      image &&
      selection &&
      [selection.anchor, selection.head].every((position) => position.line === editing.line && position.offset >= image.from && position.offset <= image.to)
    if (!image || !inside) {
      this.editing = null
      return null
    }
    return { line: editing.line, image }
  }

  private state() {
    const doc = this.host.getLines().join('\n')
    return { doc, anchor: 0, head: 0 }
  }

  private flat(line: number, offset: number): number {
    const lines = this.host.getLines()
    let flat = 0
    for (let i = 0; i < line; i++) flat += lines[i].length + 1
    return flat + offset
  }

  private position(flat: number): ImagePosition {
    const lines = this.host.getLines()
    let rest = flat
    for (let line = 0; line < lines.length; line++) {
      if (rest <= lines[line].length) return { line, offset: rest }
      rest -= lines[line].length + 1
    }
    const last = Math.max(0, lines.length - 1)
    return { line: last, offset: lines[last]?.length ?? 0 }
  }

  /** Sin cambios de texto es solo una selección: no ensucia el deshacer. */
  private run(edit: TextEdit | null): void {
    if (!edit) return
    if (edit.changes.length) this.host.applyEdit(edit)
    else this.host.select(this.position(edit.anchor), this.position(edit.head))
  }

  private queueSync(): void {
    if (this.syncQueued) return
    this.syncQueued = true
    queueMicrotask(() => {
      this.syncQueued = false
      if (this.selected || this.host.root.classList.contains(IMAGE_SELECTING)) this.sync()
    })
  }

  // ---------------------------------------------------------------------------
  // DOM de las imágenes
  // ---------------------------------------------------------------------------

  private elementOf(span: ImageSpan): HTMLElement | null {
    for (const el of this.host.root.querySelectorAll<HTMLElement>(this.selector)) {
      if (sameSpan(this.host.positionOfImageElement(el), span)) return el
    }
    return null
  }

  private imgOf(el: HTMLElement | null): HTMLImageElement | null {
    if (!el) return null
    return el.tagName === 'IMG' ? (el as HTMLImageElement) : el.querySelector('img')
  }

  private renderedWidth(current: { line: number; image: ImageRef }): number {
    const img = this.imgOf(this.elementOf({ line: current.line, from: current.image.from, to: current.image.to }))
    if (!img) return 0
    return img.clientWidth || img.getBoundingClientRect().width || img.naturalWidth || 0
  }

  private lightboxEntries(): Array<{ span: ImageSpan; item: LightboxItem; origin: HTMLElement | null }> {
    const entries: Array<{ span: ImageSpan; item: LightboxItem; origin: HTMLElement | null }> = []
    for (const el of this.host.root.querySelectorAll<HTMLElement>(this.selector)) {
      const img = this.imgOf(el)
      const url = img?.getAttribute('src')
      const span = this.host.positionOfImageElement(el)
      if (!img || !url || !span || el.style.display === 'none') continue
      const image = this.imageOf(span)
      const alt = image?.alt ?? img.alt
      entries.push({ span, item: { url: img.src || url, alt, title: alt || fileName(image?.src ?? url) }, origin: img })
    }
    return entries
  }

  /** Muestra un momento el ancho nuevo encima de la imagen. */
  private flashSize(width: number | null): void {
    this.clearFlash()
    const selected = this.selected
    const image = selected && this.elementOf(selected)
    const el = image?.tagName === 'IMG' ? image.parentElement : image
    if (!el) return
    const label = el.ownerDocument.createElement('span')
    label.className = 'veloxmd-image-size'
    label.textContent = width === null ? this.labels.originalSize : `${width}px`
    el.append(label)
    this.flash = { label, timer: setTimeout(() => this.clearFlash(), SIZE_FLASH_MS) }
  }

  private clearFlash(): void {
    if (!this.flash) return
    clearTimeout(this.flash.timer)
    this.flash.label.remove()
    this.flash = null
  }
}
