// =============================================================================
// Números de línea (lineNumbers de CodeMirror) en un gutter aparte.
//
// El gutter es un elemento hermano del `.live-editor` dentro del wrapper; cada
// número se coloca con la posición y altura reales de su `.live-line`, así que
// sigue a las líneas partidas, los encabezados y los widgets. Las líneas
// plegadas (`veloxmd-folded-hidden`) no llevan número. El editor deja hueco a
// la izquierda con la clase `veloxmd-with-line-numbers` en el wrapper.
// =============================================================================

import { winOf } from '../../dom-env.js'
import { isFarFromView } from '../../chunks.js'
import { lineElement } from './dom.js'

export const LINE_NUMBERS_CLASS = 'veloxmd-line-numbers'
export const WITH_LINE_NUMBERS_CLASS = 'veloxmd-with-line-numbers'
export const GUTTER_WIDTH_VAR = '--veloxmd-gutter-width'
const FOLDED_HIDDEN = 'veloxmd-folded-hidden'

export interface LineBox {
  line: number
  top: number
  height: number
}

/** Altura del número: la de la línea si es de una sola fila; si no, la de una fila. */
export function numberHeight(lineHeight: number, rowHeight: number): number {
  return lineHeight <= rowHeight * 1.5 ? lineHeight : rowHeight
}

export class LineNumberGutter {
  private readonly el: HTMLElement
  private readonly pool: HTMLElement[] = []
  private active: number | null = null

  constructor(
    private readonly root: HTMLElement,
    private readonly wrapper: HTMLElement,
  ) {
    this.el = document.createElement('div')
    this.el.className = LINE_NUMBERS_CLASS
    this.el.setAttribute('aria-hidden', 'true')
    wrapper.classList.add(WITH_LINE_NUMBERS_CLASS)
    wrapper.insertBefore(this.el, root)
  }

  /** Las cajas de las líneas visibles, relativas al wrapper. */
  measure(count: number): LineBox[] {
    const boxes: LineBox[] = []
    const deltas = new Map<Element | null, number>()
    const far = new Map<ParentNode | null, boolean>()
    const view = { top: -winOf(this.root).innerHeight, bottom: winOf(this.root).innerHeight * 2 }
    for (let line = 0; line < count; line++) {
      const el = lineElement(this.root, line)
      if (!el || el.hidden || el.classList.contains(FOLDED_HIDDEN)) continue
      // En una nota muy larga, lo que no se ve se numera cuando se acerque.
      if (!far.has(el.parentNode)) far.set(el.parentNode, isFarFromView(el, view))
      if (far.get(el.parentNode)) continue
      // Ocultas por el render (p. ej. una tabla dibujada como overlay): sin número.
      if (el.getClientRects().length === 0) continue
      const parent = el.offsetParent
      if (!deltas.has(parent)) deltas.set(parent, this.offsetDelta(el))
      boxes.push({ line, top: el.offsetTop + deltas.get(parent)!, height: el.offsetHeight })
    }
    return boxes
  }

  /** Recoloca los números según el DOM actual. */
  refresh(count: number, active: number | null): void {
    const digits = String(Math.max(count, 1)).length
    const width = `${Math.max(digits, 2) + 1.5}ch`
    if (this.wrapper.style.getPropertyValue(GUTTER_WIDTH_VAR) !== width) this.wrapper.style.setProperty(GUTTER_WIDTH_VAR, width)
    const boxes = this.measure(count)
    this.el.style.left = `${this.root.offsetLeft}px`
    this.el.style.height = `${this.root.offsetTop + this.root.offsetHeight}px`
    const row = this.rowHeight()
    boxes.forEach((box, index) => {
      const number = this.pool[index] ?? this.grow()
      const text = String(box.line + 1)
      if (number.textContent !== text) number.textContent = text
      number.dataset.line = String(box.line)
      number.style.top = `${box.top}px`
      number.style.height = `${numberHeight(box.height, row)}px`
      number.classList.toggle('is-active', box.line === active)
      if (!number.isConnected) this.el.appendChild(number)
    })
    for (const extra of this.pool.splice(boxes.length)) extra.remove()
    this.active = active
  }

  /** Solo cambia qué número está resaltado (sin medir). */
  setActive(active: number | null): void {
    if (active === this.active) return
    for (const number of this.pool) number.classList.toggle('is-active', number.dataset.line === String(active))
    this.active = active
  }

  /** Para pruebas e integración: los números pintados. */
  numbers(): Array<{ line: number; text: string }> {
    return this.pool.map((number) => ({ line: Number(number.dataset.line), text: number.textContent ?? '' }))
  }

  destroy(): void {
    this.el.remove()
    this.pool.length = 0
    this.wrapper.classList.remove(WITH_LINE_NUMBERS_CLASS)
    this.wrapper.style.removeProperty(GUTTER_WIDTH_VAR)
  }

  private grow(): HTMLElement {
    const number = document.createElement('div')
    number.className = 'veloxmd-line-number'
    this.pool.push(number)
    return number
  }

  /** `offsetTop` es relativo al `offsetParent`; si no es el wrapper, se corrige. */
  private offsetDelta(el: HTMLElement): number {
    const parent = el.offsetParent as HTMLElement | null
    if (!parent || parent === this.wrapper) return 0
    const a = parent.getBoundingClientRect()
    const b = this.wrapper.getBoundingClientRect()
    return a.top - b.top + parent.clientTop + this.wrapper.scrollTop
  }

  private rowHeight(): number {
    const style = getComputedStyle(this.root)
    const lineHeight = parseFloat(style.lineHeight)
    if (Number.isFinite(lineHeight) && lineHeight > 0) return lineHeight
    const fontSize = parseFloat(style.fontSize)
    return (Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 16) * 1.85
  }
}
