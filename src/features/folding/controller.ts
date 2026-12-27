// =============================================================================
// FoldingController — pliega líneas del LiveEditor sin tocar su texto.
//
// - El estado son las cabeceras plegadas; lo oculto se recalcula con las reglas
//   puras de `ranges.ts` sobre las líneas actuales.
// - Ocultar es solo una clase en cada `.live-line`: el texto
//   del DOM sigue siendo el del modelo. La flecha y el "…" son pseudo-elementos,
//   así que el clic en la flecha se detecta por coordenada.
// - Tras cada render el editor llama a `afterRender` con las líneas previas:
//   los pliegues se trasladan con `mapFolds` y se vuelven a pintar las clases.
// =============================================================================

import { winOf } from '../../dom-env.js'
import { isChunk, paintedAt, paintedNodes } from '../../chunks.js'
import { lineElement, lineIndexOf, registeredLines } from '../../line-index.js'
import { foldableRanges, mapFolds, validFolds, type FoldOptions, type FoldRange } from './ranges.js'

export interface FoldingHost {
  root: HTMLElement
  getLines(): string[]
  getCaretLine(): number | null
  onFoldsChange?(folds: number[]): void
}

const HIDDEN = 'veloxmd-folded-hidden'
const HEADER = 'veloxmd-fold-header'
const FOLDED = 'veloxmd-folded'
/** Ancho (px) de la zona de la flecha a la izquierda de cada línea. */
const GUTTER_PX = 28

export class FoldingController {
  private folds = new Set<number>()
  private ranges: FoldRange[] = []
  private rangeOf = new Map<number, FoldRange>()
  private hidden = new Set<number>()
  private options: FoldOptions = {}
  /** Lo último que se pintó en cada línea, para no tocar el DOM si no cambia. */
  private painted = new WeakMap<Element, number>()
  private readonly onMouseDown = (event: MouseEvent) => this.handleMouseDown(event)

  constructor(private readonly host: FoldingHost) {
    host.root.addEventListener('mousedown', this.onMouseDown, true)
    this.refresh()
  }

  afterRender(prevLines: string[]): void {
    const before = this.getFolds()
    const mapped = mapFolds(prevLines, this.host.getLines(), before)
    this.folds = new Set(mapped)
    this.refresh()
    if (!sameList(before, mapped)) this.emit()
  }

  /** Cambia qué se puede plegar; lo que deja de poderse se despliega. */
  setOptions(options: FoldOptions): void {
    if (options.headings === this.options.headings && options.indent === this.options.indent) return
    this.options = options
    const before = this.getFolds()
    this.refresh()
    if (!sameList(before, this.getFolds())) this.emit()
  }

  toggle(line: number | null = this.host.getCaretLine()): boolean {
    if (line === null) return false
    if (this.folds.has(line)) {
      this.folds.delete(line)
    } else if (this.rangeOf.has(line)) {
      this.folds.add(line)
    } else {
      return false
    }
    this.commit()
    return true
  }

  /** Pliega los tramos de primer nivel (lo de dentro queda oculto con ellos). */
  foldAll(): void {
    let covered = -1
    for (const range of this.ranges) {
      if (range.from <= covered) continue
      covered = range.to
      this.folds.add(range.from)
    }
    this.commit()
  }

  unfoldAll(): void {
    if (this.folds.size === 0) return
    this.folds.clear()
    this.commit()
  }

  /**
   * Pliega un nivel más: con cursor, el tramo sin plegar más interior que lo
   * contiene; sin cursor, todos los tramos sin plegar de la profundidad mayor.
   */
  foldMore(): void {
    const open = this.touching(this.ranges.filter((range) => !this.folds.has(range.from)))
    if (open.length === 0) return
    const caret = this.host.getCaretLine()
    if (caret !== null) {
      this.folds.add(open[open.length - 1].from)
    } else {
      const deepest = Math.max(...open.map((range) => this.depth(range)))
      for (const range of open) if (this.depth(range) === deepest) this.folds.add(range.from)
    }
    this.commit()
  }

  /**
   * Despliega un nivel: con cursor, el tramo plegado más exterior que lo
   * contiene; sin cursor, todos los plegados de la profundidad menor.
   */
  foldLess(): void {
    const closed = this.touching(this.ranges.filter((range) => this.folds.has(range.from)))
    if (closed.length === 0) return
    const caret = this.host.getCaretLine()
    if (caret !== null) {
      this.folds.delete(closed[0].from)
    } else {
      const shallowest = Math.min(...closed.map((range) => this.depth(range)))
      for (const range of closed) if (this.depth(range) === shallowest) this.folds.delete(range.from)
    }
    this.commit()
  }

  /** El tramo plegado cuya cabecera es `line`, o `null`. */
  foldedRange(line: number): FoldRange | null {
    return this.folds.has(line) ? this.rangeOf.get(line) ?? null : null
  }

  isHidden(line: number): boolean {
    return this.hidden.has(line)
  }

  revealLine(line: number): void {
    if (!this.hidden.has(line)) return
    for (const header of this.folds) {
      const range = this.rangeOf.get(header)
      if (range && range.from < line && line <= range.to) this.folds.delete(header)
    }
    this.commit(false)
  }

  getFolds(): number[] {
    return [...this.folds].sort((a, b) => a - b)
  }

  /** Reaplica unos pliegues (p. ej. guardados); no avisa por `onFoldsChange`. */
  setFolds(headerLines: number[]): void {
    this.folds = new Set(validFolds(this.host.getLines(), headerLines))
    this.refresh()
    this.moveCaretOutOfHidden()
  }

  destroy(): void {
    this.host.root.removeEventListener('mousedown', this.onMouseDown, true)
    for (const child of paintedNodes(this.host.root)) if (child instanceof Element) child.classList.remove(HIDDEN, HEADER, FOLDED)
    this.folds.clear()
    this.hidden.clear()
  }

  // ---------------------------------------------------------------------------

  private commit(moveCaret = true): void {
    this.refresh()
    if (moveCaret) this.moveCaretOutOfHidden()
    this.emit()
  }

  private emit(): void {
    this.host.onFoldsChange?.(this.getFolds())
  }

  /** Recalcula los tramos y lo oculto, y lo pinta en las líneas. */
  private refresh(): void {
    const lines = this.host.getLines()
    this.ranges = foldableRanges(lines, this.options)
    this.rangeOf = new Map(this.ranges.map((range) => [range.from, range]))
    for (const header of this.folds) if (!this.rangeOf.has(header)) this.folds.delete(header)

    this.hidden = new Set()
    for (const header of this.folds) {
      const range = this.rangeOf.get(header)!
      for (let line = range.from + 1; line <= range.to; line++) this.hidden.add(line)
    }

    const elements = registeredLines(this.host.root)
    for (let i = 0; i < lines.length; i++) {
      const element = elements ? elements[i] : lineElement(this.host.root, i)
      if (!element) continue
      const state = (this.hidden.has(i) ? 1 : 0) | (this.rangeOf.has(i) ? 2 : 0) | (this.folds.has(i) ? 4 : 0)
      if ((this.painted.get(element) ?? 0) === state) continue
      this.painted.set(element, state)
      element.classList.toggle(HIDDEN, (state & 1) !== 0)
      element.classList.toggle(HEADER, (state & 2) !== 0)
      element.classList.toggle(FOLDED, (state & 4) !== 0)
    }
  }

  /** Tramos de `candidates` con cabecera visible que contienen el cursor (todos si no hay cursor), de fuera adentro. */
  private touching(candidates: FoldRange[]): FoldRange[] {
    const caret = this.host.getCaretLine()
    const visible = candidates.filter((range) => !this.hidden.has(range.from))
    if (caret === null) return visible
    return visible.filter((range) => range.from <= caret && caret <= range.to)
  }

  /** Cuántos tramos plegables contienen a `range`. */
  private depth(range: FoldRange): number {
    let depth = 0
    for (const other of this.ranges) {
      if (other.from >= range.from) break
      if (other.to >= range.to) depth++
    }
    return depth
  }

  /** Si un pliegue tapó el cursor, lo lleva al final de la cabecera visible. */
  private moveCaretOutOfHidden(): void {
    const caret = this.host.getCaretLine()
    if (caret === null || !this.hidden.has(caret)) return
    let header = -1
    for (const candidate of this.folds) {
      const range = this.rangeOf.get(candidate)!
      if (range.from < caret && caret <= range.to && !this.hidden.has(range.from)) header = candidate
    }
    const element = header >= 0 ? lineElement(this.host.root, header) : null
    const selection = element ? this.host.root.ownerDocument.getSelection() : null
    if (!element || !selection) return
    const range = this.host.root.ownerDocument.createRange()
    range.selectNodeContents(element)
    range.collapse(false)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  private handleMouseDown(event: MouseEvent): void {
    if (event.button !== 0) return
    const line = this.lineAtPoint(event)
    if (line < 0 || !this.rangeOf.has(line)) return
    const rect = lineElement(this.host.root, line)?.getBoundingClientRect()
    // La flecha va delante del texto: a su izquierda o, de derecha a izquierda, a su derecha.
    const rtl = winOf(this.host.root).getComputedStyle(this.host.root).direction === 'rtl'
    const before = rect ? (rtl ? event.clientX - rect.right : rect.left - event.clientX) : 0
    if (before <= 0 || before > GUTTER_PX) return
    event.preventDefault()
    event.stopPropagation()
    this.toggle(line)
  }

  /** Índice de la línea bajo el puntero, o -1. */
  private lineAtPoint(event: MouseEvent): number {
    const root = this.host.root
    const target = event.target instanceof Element ? event.target : null
    if (target !== root && !isChunk(target)) return lineIndexOf(root, target)
    return lineIndexOf(root, paintedAt(root, event.clientY))
  }
}

function sameList(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i])
}
