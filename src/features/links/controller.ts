// =============================================================================
// LinkController — enlaces "vivos" en el LiveEditor, como Obsidian 1.15.
//
// - Los enlaces se buscan en el texto del modelo (`linkAt`) en la posición del
//   ratón o del cursor, así que valen igual pintados o en crudo, y también las
//   URLs sueltas que el render no envuelve.
// - Ctrl/Cmd+clic abre sin mover el cursor (Mayús: pestaña nueva; Alt: al
//   lado). Alt+Enter sigue el enlace del cursor; Ctrl+Enter, en pestaña nueva.
// - Con Ctrl pulsado el ratón es una mano sobre los enlaces y, sobre uno
//   interno, se pide la vista previa tras un retardo; se cierra al salir (salvo
//   si el ratón entra en un `.veloxmd-link-preview`).
// - Un enlace pintado se puede arrastrar (no en la línea del cursor, que es
//   para editar); soltar un enlace propio o archivos inserta texto donde marca
//   la raya del cursor de soltado.
// - Qué es abrir, previsualizar o adjuntar lo decide la app con los handlers.
// =============================================================================

import { listenOutside } from '../../dom-env.js'
import { lineElement } from '../../line-index.js'
import { LINK_MIME, droppedLinkText, linkAt, linkDragData, readLinkDrag, type LinkAt } from './parse.js'

export interface LinkPosition {
  line: number
  offset: number
}

export interface LinkHost {
  /** El contenteditable con un `.live-line` por línea. */
  root: HTMLElement
  /** Donde se cuelga la raya del cursor de soltado (va en `position: fixed`). */
  wrapper: HTMLElement
  getLines(): string[]
  getCaret(): LinkPosition | null
  setCaret?(at: LinkPosition): void
  positionFromPoint(x: number, y: number): LinkPosition | null
  insertText(at: LinkPosition, text: string): void
  /** Mete en la nota los archivos soltados en ese punto de la pantalla, cuando la app no da `dropFiles`. */
  insertFiles?(files: File[], point: { x: number; y: number }): Promise<void>
}

export interface LinkOpenOptions {
  newTab: boolean
  split: boolean
}

export interface LinkHandlers {
  open?(link: LinkAt, options: LinkOpenOptions): void
  openExternal?(url: string): void
  preview?(link: LinkAt, anchorRect: DOMRect): void | (() => void)
  dropFiles?(files: File[], at: LinkPosition): Promise<string | null>
  dropPaths?(paths: string[], at: LinkPosition): Promise<string | null>
  /**
   * Texto para un enlace propio soltado (p. ej. con la ruta relativa a esta nota). Por defecto, su Markdown.
   * `source` es la nota de la que salió, si aquel editor la dice.
   */
  dropLink?(link: LinkAt, at: LinkPosition, source: string | null): Promise<string | null>
  /** La nota abierta: viaja con los enlaces que se arrastran desde aquí. */
  source?(): string
  /** Tipos propios de la app que se pueden soltar (p. ej. un archivo de su explorador)… */
  dropTypes?: readonly string[]
  /** …y el texto que dejan. */
  dropData?(data: DataTransfer, at: LinkPosition): Promise<string | null>
}

export interface LinkHit {
  link: LinkAt
  line: number
}

const HAND = 'veloxmd-links-hand'
const DRAGGABLE = 'veloxmd-link-draggable'
const DROP_CURSOR = 'veloxmd-link-drop-cursor'
const PREVIEW = 'veloxmd-link-preview'
const RENDERED = '.live-reference, .live-autolink, .live-link-text, .live-link-url'
export const PREVIEW_DELAY_MS = 300

export class LinkController {
  private handlers: LinkHandlers
  private pointer: { x: number; y: number; target: EventTarget | null } | null = null
  private hovered: LinkHit | null = null
  private previewTimer: ReturnType<typeof setTimeout> | null = null
  private closeTimer: ReturnType<typeof setTimeout> | null = null
  private closePreview: (() => void) | null = null
  private previewed: LinkHit | null = null
  private pressed: LinkHit | null = null
  private dragging: LinkHit | null = null
  private armed: HTMLElement | null = null
  private dropCursor: HTMLElement | null = null
  private readonly listeners: Array<[EventTarget, string, EventListener, boolean]> = []
  private readonly outside: Array<() => void>

  constructor(private readonly host: LinkHost, handlers: LinkHandlers = {}) {
    this.handlers = handlers
    const root = host.root
    this.listen(root, 'mousedown', (e) => this.onMouseDown(e as MouseEvent), true)
    this.listen(root, 'click', (e) => this.onClick(e as MouseEvent), true)
    this.listen(root, 'mouseup', (e) => this.onMouseUp(e as MouseEvent), true)
    this.listen(root, 'mousemove', (e) => this.onMouseMove(e as MouseEvent))
    this.listen(root, 'mouseleave', () => this.onLeave())
    this.listen(root, 'dragstart', (e) => this.onDragStart(e as DragEvent))
    this.listen(root, 'dragend', () => this.onDragEnd())
    this.listen(root, 'dragover', (e) => this.onDragOver(e as DragEvent))
    this.listen(root, 'dragleave', (e) => this.onDragLeave(e as DragEvent))
    // En captura: antes que quien suelta texto, que si no lo pegaría también.
    this.listen(root, 'drop', (e) => this.onDrop(e as DragEvent), true)
    this.outside = [
      listenOutside<KeyboardEvent>(root, 'window', 'keydown', (e) => this.onModifier(e), true),
      listenOutside<KeyboardEvent>(root, 'window', 'keyup', (e) => this.onModifier(e), true),
      listenOutside(root, 'window', 'blur', () => this.setHover(null)),
      listenOutside<MouseEvent>(root, 'document', 'mousemove', (e) => this.onDocumentMove(e)),
    ]
  }

  setHandlers(handlers: LinkHandlers): void {
    this.handlers = handlers
  }

  /** El enlace en una posición del modelo, o `null`. */
  linkAtPosition(at: LinkPosition | null): LinkHit | null {
    if (!at) return null
    const text = this.host.getLines()[at.line]
    if (text === undefined) return null
    const link = linkAt(text, at.offset)
    return link ? { link, line: at.line } : null
  }

  /** El enlace bajo un punto de la pantalla, o `null`. */
  linkAtPoint(x: number, y: number): LinkHit | null {
    return this.linkAtPosition(this.host.positionFromPoint(x, y))
  }

  /** Abre un enlace: los externos con `openExternal`, los internos con `open`. */
  follow(link: LinkAt, options: LinkOpenOptions = { newTab: false, split: false }): void {
    this.cancelPreview()
    if (link.external && this.handlers.openExternal) this.handlers.openExternal(link.target)
    else this.handlers.open?.(link, options)
  }

  /** Alt+Enter sigue el enlace del cursor; Ctrl/Cmd+Enter lo abre en pestaña nueva (con Alt, al lado). */
  handleKey(e: KeyboardEvent): boolean {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return false
    const command = e.ctrlKey || e.metaKey
    if (!command && !e.altKey) return false
    const hit = this.linkAtPosition(this.host.getCaret())
    if (!hit) return false
    e.preventDefault()
    this.follow(hit.link, { newTab: command && !e.altKey, split: command && e.altKey })
    return true
  }

  /** Raya de soltado en un punto de la pantalla (para arrastres que no son del DOM, como los de Tauri). */
  showDropCursorAt(x: number, y: number): void {
    const rect = caretRect(this.host.root.ownerDocument, x, y) ?? this.lineRectAt(x, y)
    if (!rect) return this.hideDropCursor()
    if (!this.dropCursor) {
      this.dropCursor = this.host.root.ownerDocument.createElement('div')
      this.dropCursor.className = DROP_CURSOR
      this.dropCursor.setAttribute('aria-hidden', 'true')
      this.host.wrapper.appendChild(this.dropCursor)
    }
    this.dropCursor.style.left = `${rect.left}px`
    this.dropCursor.style.top = `${rect.top}px`
    this.dropCursor.style.height = `${Math.max(rect.height, 12)}px`
  }

  hideDropCursor(): void {
    this.dropCursor?.remove()
    this.dropCursor = null
  }

  /** Rutas soltadas en un punto (evento de arrastre de Tauri): pide el texto a `dropPaths` y lo inserta. */
  async dropPathsAt(paths: string[], x: number, y: number): Promise<boolean> {
    this.hideDropCursor()
    const handler = this.handlers.dropPaths
    if (!handler || paths.length === 0) return false
    const at = this.host.positionFromPoint(x, y) ?? this.host.getCaret()
    if (!at) return false
    return this.insert(at, handler(paths, at))
  }

  destroy(): void {
    for (const [target, type, listener, capture] of this.listeners) target.removeEventListener(type, listener, capture)
    this.listeners.length = 0
    for (const off of this.outside) off()
    this.cancelPreview()
    this.disarm()
    this.hideDropCursor()
    this.host.root.classList.remove(HAND)
  }

  // ---------------------------------------------------------------------------
  // Clic
  // ---------------------------------------------------------------------------

  private onMouseDown(e: MouseEvent): void {
    this.pressed = null
    this.disarm()
    if (e.button !== 0) return
    const hit = this.linkAtPoint(e.clientX, e.clientY)
    if (!hit) return
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault()
      e.stopPropagation()
      this.pressed = hit
      return
    }
    if (!e.shiftKey && !e.altKey && e.detail < 2) this.arm(e.target, hit)
  }

  /** Era un clic y no un arrastre: el cursor va a la letra que se pulsó. */
  private onMouseUp(e: MouseEvent): void {
    if (!this.armed) return
    this.disarm()
    const at = this.host.positionFromPoint(e.clientX, e.clientY)
    if (at) this.host.setCaret?.(at)
  }

  private onClick(e: MouseEvent): void {
    const pressed = this.pressed
    this.pressed = null
    if (!pressed || e.button !== 0 || !(e.ctrlKey || e.metaKey)) return
    e.preventDefault()
    e.stopPropagation()
    const hit = this.linkAtPoint(e.clientX, e.clientY) ?? pressed
    if (!sameHit(hit, pressed)) return
    this.follow(hit.link, { newTab: e.shiftKey && !e.altKey, split: e.altKey })
  }

  // ---------------------------------------------------------------------------
  // Mano y vista previa con Ctrl
  // ---------------------------------------------------------------------------

  private onMouseMove(e: MouseEvent): void {
    this.pointer = { x: e.clientX, y: e.clientY, target: e.target }
    this.setHover(e.ctrlKey || e.metaKey ? this.linkAtPoint(e.clientX, e.clientY) : null)
  }

  private onModifier(e: KeyboardEvent): void {
    if (e.key === 'Escape' && e.type === 'keydown') return this.cancelPreview()
    if (e.key !== 'Control' && e.key !== 'Meta') return
    const held = e.type === 'keydown'
    if (!held) {
      this.setHover(null, false)
      return
    }
    if (this.pointer) this.setHover(this.linkAtPoint(this.pointer.x, this.pointer.y))
  }

  private onLeave(): void {
    this.pointer = null
    this.setHover(null)
  }

  private onDocumentMove(e: MouseEvent): void {
    if (!this.closePreview) return
    const target = e.target instanceof Element ? e.target : null
    const overPreview = target?.closest(`.${PREVIEW}`) != null
    const overLink = target !== null && this.host.root.contains(target) && sameHit(this.linkAtPoint(e.clientX, e.clientY), this.previewed)
    if (overPreview || overLink) this.clearCloseTimer()
    else this.scheduleClose()
  }

  /** Cambia el enlace bajo el ratón con Ctrl; `closing` decide si salir cierra la vista previa. */
  private setHover(hit: LinkHit | null, closing = true): void {
    this.host.root.classList.toggle(HAND, hit !== null)
    if (sameHit(hit, this.hovered)) return
    this.hovered = hit
    this.clearPreviewTimer()
    if (hit && sameHit(hit, this.previewed)) return this.clearCloseTimer()
    if (closing && this.closePreview) this.scheduleClose()
    if (!hit || hit.link.external || !this.handlers.preview) return
    const pointer = this.pointer
    this.previewTimer = setTimeout(() => {
      this.previewTimer = null
      if (!sameHit(this.hovered, hit)) return
      this.closeNow()
      const rect = this.anchorRect(hit, pointer)
      const close = this.handlers.preview?.(hit.link, rect)
      this.previewed = hit
      this.closePreview = typeof close === 'function' ? close : () => {}
    }, PREVIEW_DELAY_MS)
  }

  private scheduleClose(): void {
    if (this.closeTimer) return
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null
      this.closeNow()
    }, PREVIEW_DELAY_MS)
  }

  private closeNow(): void {
    this.clearCloseTimer()
    const close = this.closePreview
    this.closePreview = null
    this.previewed = null
    close?.()
  }

  private cancelPreview(): void {
    this.clearPreviewTimer()
    this.closeNow()
  }

  private clearPreviewTimer(): void {
    if (this.previewTimer) clearTimeout(this.previewTimer)
    this.previewTimer = null
  }

  private clearCloseTimer(): void {
    if (this.closeTimer) clearTimeout(this.closeTimer)
    this.closeTimer = null
  }

  private anchorRect(hit: LinkHit, pointer: { x: number; y: number; target: EventTarget | null } | null): DOMRect {
    const rendered = pointer?.target instanceof Element ? pointer.target.closest<HTMLElement>(RENDERED) : null
    if (rendered && this.host.root.contains(rendered)) return rendered.getBoundingClientRect()
    const line = this.lineElement(hit.line)?.getBoundingClientRect()
    const x = pointer?.x ?? line?.left ?? 0
    return new DOMRect(x, line?.top ?? pointer?.y ?? 0, 1, line?.height ?? 16)
  }

  // ---------------------------------------------------------------------------
  // Arrastrar un enlace
  // ---------------------------------------------------------------------------

  /** Un enlace pintado fuera de la línea del cursor se vuelve arrastrable mientras se pulsa. */
  /**
   * Deja listo el enlace pulsado para arrastrarlo. Dentro de un texto editable el
   * navegador solo arrastra lo que no se edita; `data-raw` dice cuánto ocupa entre tanto.
   */
  private arm(target: EventTarget | null, hit: LinkHit): void {
    const element = target instanceof Element ? target.closest<HTMLElement>(RENDERED) : null
    if (!element || !this.host.root.contains(element)) return
    if (this.host.getCaret()?.line === hit.line) return
    element.draggable = true
    element.contentEditable = 'false'
    element.dataset.raw = element.textContent ?? ''
    element.classList.add(DRAGGABLE)
    this.armed = element
    this.pressed = hit
  }

  private disarm(): void {
    if (!this.armed) return
    this.armed.removeAttribute('draggable')
    this.armed.removeAttribute('contenteditable')
    delete this.armed.dataset.raw
    this.armed.classList.remove(DRAGGABLE)
    this.armed = null
  }

  private onDragStart(e: DragEvent): void {
    const hit = this.armed && e.target instanceof Node && this.armed.contains(e.target) ? this.pressed : null
    if (!hit || !e.dataTransfer) return
    this.cancelPreview()
    e.dataTransfer.clearData()
    for (const [type, value] of linkDragData(hit.link, this.handlers.source?.())) e.dataTransfer.setData(type, value)
    e.dataTransfer.effectAllowed = 'copyLink'
    this.dragging = hit
  }

  private onDragEnd(): void {
    this.dragging = null
    this.pressed = null
    this.disarm()
    this.hideDropCursor()
  }

  // ---------------------------------------------------------------------------
  // Soltar en el editor
  // ---------------------------------------------------------------------------

  private accepts(data: DataTransfer | null): 'link' | 'data' | 'files' | null {
    if (!data) return null
    const types = Array.from(data.types ?? [])
    if (types.includes(LINK_MIME)) return 'link'
    if (this.handlers.dropData && this.handlers.dropTypes?.some((type) => types.includes(type))) return 'data'
    if (types.includes('Files') && (this.handlers.dropFiles || this.host.insertFiles)) return 'files'
    return null
  }

  private onDragOver(e: DragEvent): void {
    const kind = this.accepts(e.dataTransfer)
    if (!kind) return this.hideDropCursor()
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = kind === 'link' && !this.dragging ? 'link' : 'copy'
    this.showDropCursorAt(e.clientX, e.clientY)
  }

  private onDragLeave(e: DragEvent): void {
    const next = e.relatedTarget
    if (next instanceof Node && this.host.root.contains(next)) return
    this.hideDropCursor()
  }

  private onDrop(e: DragEvent): void {
    const data = e.dataTransfer
    const kind = this.accepts(data)
    this.hideDropCursor()
    if (!kind || !data) return
    if (kind === 'files' && !this.handlers.dropFiles) {
      e.preventDefault()
      e.stopPropagation()
      void this.host.insertFiles?.(Array.from(data.files ?? []), { x: e.clientX, y: e.clientY })
      return
    }
    const at = this.host.positionFromPoint(e.clientX, e.clientY) ?? this.host.getCaret()
    if (!at) return
    e.preventDefault()
    e.stopPropagation()
    if (kind === 'link') {
      const link = readLinkDrag(data)
      if (!link) return
      const text = this.handlers.dropLink ? this.handlers.dropLink(link, at, link.source ?? null) : Promise.resolve(droppedLinkText(link))
      void this.insert(at, text)
      return
    }
    if (kind === 'data') {
      void this.insert(at, this.handlers.dropData!(data, at))
      return
    }
    const files = Array.from(data.files ?? [])
    if (!files.length) return
    void this.insert(at, this.handlers.dropFiles!(files, at))
  }

  private async insert(at: LinkPosition, pending: Promise<string | null>): Promise<boolean> {
    try {
      const text = await pending
      if (!text) return false
      this.host.insertText(at, text)
      return true
    } catch {
      return false
    }
  }

  // ---------------------------------------------------------------------------
  // Utilidades
  // ---------------------------------------------------------------------------

  private listen(target: EventTarget, type: string, listener: EventListener, capture = false): void {
    target.addEventListener(type, listener, capture)
    this.listeners.push([target, type, listener, capture])
  }

  private lineElement(line: number): HTMLElement | null {
    return lineElement(this.host.root, line)
  }

  private lineRectAt(x: number, y: number): DOMRect | null {
    const at = this.host.positionFromPoint(x, y)
    const line = at ? this.lineElement(at.line)?.getBoundingClientRect() : null
    return line ? new DOMRect(x, line.top, 0, line.height) : null
  }
}

function sameHit(a: LinkHit | null, b: LinkHit | null): boolean {
  if (!a || !b) return a === b
  return a.line === b.line && a.link.from === b.link.from && a.link.to === b.link.to && a.link.raw === b.link.raw
}

type CaretDocument = Document & {
  caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null
  caretRangeFromPoint?(x: number, y: number): Range | null
}

/** Rectángulo del cursor del navegador en un punto de la pantalla. */
function caretRect(doc: Document, x: number, y: number): DOMRect | null {
  const d = doc as CaretDocument
  let range: Range | null = null
  if (typeof d.caretPositionFromPoint === 'function') {
    const position = d.caretPositionFromPoint(x, y)
    if (position) {
      range = doc.createRange()
      range.setStart(position.offsetNode, position.offset)
    }
  } else if (typeof d.caretRangeFromPoint === 'function') {
    range = d.caretRangeFromPoint(x, y)
  }
  if (!range) return null
  range.collapse(true)
  const rect = range.getClientRects?.()[0] ?? range.getBoundingClientRect?.()
  return rect && (rect.height > 0 || rect.top !== 0) ? rect : null
}
