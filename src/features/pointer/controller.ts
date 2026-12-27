// =============================================================================
// PointerController — el ratón sobre el texto.
//
// En `hybrid` la línea del cursor enseña su Markdown y el texto se recoloca. Si
// eso pasa mientras el botón está pulsado, el clic cae en otra letra y no se
// puede arrastrar ni hacer doble clic. Por eso:
// - mientras el botón está pulsado el editor no revela nada (`isDown`);
// - el doble y el triple clic seleccionan palabra y línea contando desde donde
//   cayó el primer clic, no desde lo que haya ahora bajo el ratón;
// - arrastrar texto seleccionado lo mueve (con Ctrl, lo copia) en el modelo, en
//   un solo paso de deshacer.
// =============================================================================

import { listenOutside } from '../../dom-env.js'
import { groupAt, lineRangeAt } from '../typing/motion.js'

export interface PointerHost {
  root: HTMLElement
  getDoc(): string
  /** Offset plano bajo un punto de la pantalla. */
  offsetFromPoint(x: number, y: number): number | null
  /** Lado de `offset` en el que está el punto. */
  sideOf(offset: number, x: number, y: number): -1 | 1
  getSelection(): { anchor: number; head: number } | null
  select(anchor: number, head: number): void
  /** Se soltó el botón: ya se puede revelar la línea del cursor. */
  release(): void
  clipboard(from: number, to: number): { plain: string; html: string }
  /** Mueve o copia `[from, to)` a `at`. */
  moveText(from: number, to: number, at: number, copy: boolean): void
  /** Algo soltado desde fuera, en `at`. */
  dropped(event: DragEvent, at: number): void
}

type Span = { from: number; to: number }

const MULTI_CLICK_MS = 700
const MULTI_CLICK_PX = 6

export class PointerController {
  private down = false
  /** Dónde cayó el primer clic, y cuándo: de ahí parten el doble y el triple. */
  private origin: { at: number; side: -1 | 1; x: number; y: number; time: number } | null = null
  private dragged: Span | null = null
  private extend: ((at: number) => Span) | null = null
  private base: Span | null = null
  private readonly listeners: Array<[EventTarget, string, EventListener]> = []
  private readonly outside: Array<() => void>

  constructor(private readonly host: PointerHost) {
    this.outside = [
      listenOutside(host.root, 'window', 'mouseup', () => this.release()),
      listenOutside(host.root, 'window', 'dragend', () => { this.dragged = null; this.release() }),
      listenOutside(host.root, 'window', 'blur', () => this.release()),
      listenOutside<MouseEvent>(host.root, 'window', 'mousemove', (e) => this.onMove(e)),
    ]
    this.listen(host.root, 'dragstart', (e) => this.onDragStart(e as DragEvent))
    this.listen(host.root, 'drop', (e) => this.onDrop(e as DragEvent))
  }

  /** ¿Hay un botón pulsado sobre el texto? */
  isDown(): boolean {
    return this.down
  }

  /** Botón principal pulsado sobre el editor. */
  press(e: MouseEvent): void {
    this.down = true
    this.extend = null
    if (e.shiftKey) return
    if (e.detail < 2) {
      this.origin = this.originAt(e)
      return
    }
    // Si el primer clic lo atendió otro (una tabla), vale el cursor que dejó.
    if (!this.origin || e.timeStamp - this.origin.time > MULTI_CLICK_MS || Math.hypot(e.clientX - this.origin.x, e.clientY - this.origin.y) > MULTI_CLICK_PX) {
      const head = this.host.getSelection()?.head
      this.origin = head === undefined ? this.originAt(e) : { at: head, side: 1, x: e.clientX, y: e.clientY, time: e.timeStamp }
    }
    if (!this.origin) return
    this.origin.time = e.timeStamp
    e.preventDefault()
    const doc = this.host.getDoc()
    const at = Math.min(this.origin.at, doc.length)
    // Dos clics, la palabra; tres, la línea; cuatro vuelven a la palabra.
    const byLine = e.detail % 2 === 1
    this.extend = byLine ? (pos) => lineRangeAt(doc, pos) : (pos) => groupAt(doc, pos)
    this.base = byLine ? lineRangeAt(doc, at) : groupAt(doc, at, this.origin.side)
    this.host.select(this.base.from, this.base.to)
  }

  private originAt(e: MouseEvent): PointerController['origin'] {
    const at = this.host.offsetFromPoint(e.clientX, e.clientY)
    if (at === null) return null
    return { at, side: this.host.sideOf(at, e.clientX, e.clientY), x: e.clientX, y: e.clientY, time: e.timeStamp }
  }

  destroy(): void {
    for (const [target, type, listener] of this.listeners) target.removeEventListener(type, listener)
    this.listeners.length = 0
    for (const off of this.outside) off()
  }

  private listen(target: EventTarget, type: string, listener: EventListener): void {
    target.addEventListener(type, listener)
    this.listeners.push([target, type, listener])
  }

  private release(): void {
    if (!this.down) return
    this.down = false
    this.extend = null
    this.host.release()
  }

  /** Arrastrar tras un doble o triple clic amplía por palabras o por líneas. */
  private onMove(e: MouseEvent): void {
    if (!this.down) return
    if (e.buttons === 0) return this.release()
    if (!this.extend || !this.base) return
    const at = this.host.offsetFromPoint(e.clientX, e.clientY)
    if (at === null) return
    const here = this.extend(at)
    if (here.from < this.base.from) this.host.select(this.base.to, here.from)
    else this.host.select(this.base.from, Math.max(this.base.to, here.to))
  }

  private onDragStart(e: DragEvent): void {
    if (e.defaultPrevented || !e.dataTransfer) return
    // Un enlace o un adorno arrastrable se ocupa de sí mismo.
    if (e.target instanceof HTMLElement && e.target.draggable) return
    const selection = this.host.getSelection()
    if (!selection || selection.anchor === selection.head) return
    this.dragged = { from: Math.min(selection.anchor, selection.head), to: Math.max(selection.anchor, selection.head) }
    const { plain, html } = this.host.clipboard(this.dragged.from, this.dragged.to)
    e.dataTransfer.setData('text/plain', plain)
    e.dataTransfer.setData('text/html', html)
    e.dataTransfer.effectAllowed = 'copyMove'
  }

  private onDrop(e: DragEvent): void {
    const dragged = this.dragged
    this.dragged = null
    // Los enlaces y los archivos ya los atendió su controlador.
    if (e.defaultPrevented || !e.dataTransfer) return
    const at = this.host.offsetFromPoint(e.clientX, e.clientY)
    if (at === null) return
    if (dragged) {
      e.preventDefault()
      const copy = e.ctrlKey || e.altKey
      if (copy || at < dragged.from || at > dragged.to) this.host.moveText(dragged.from, dragged.to, at, copy)
      return
    }
    this.host.dropped(e, at)
    e.preventDefault()
  }
}
