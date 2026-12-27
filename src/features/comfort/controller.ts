// =============================================================================
// ComfortController — las comodidades de escritura sobre el LiveEditor.
//
// - Línea activa y guías de sangría: clases y variables CSS en cada `.live-line`.
// - Coincidencias de la selección y pareja de corchetes: `CSS.highlights`, sin
//   tocar el DOM del texto.
// - Números de línea: gutter aparte que se mide tras cada render y en resize.
// - Ajustes: ancho legible, `tab-size` y la sangría que inserta Tab.
// El editor llama a `afterRender()` tras pintar y a `onSelectionChange()` cuando
// se mueve el cursor; el controlador no escucha el teclado ni muta el texto.
// =============================================================================

import { winOf } from '../../dom-env.js'
import { activeLineOf, paintActiveLine } from './active-line.js'
import { BRACKET_MATCH_HIGHLIGHT, BRACKET_NOMATCH_HIGHLIGHT, matchBracket } from './brackets.js'
import { paintHighlight, rangeIn, type TextSpan } from './dom.js'
import { clearIndentGuides, INDENT_COLUMNS_VAR, indentStep, INDENT_STEP_VAR, paintIndentGuides } from './guides.js'
import { LineNumberGutter } from './line-numbers.js'
import { findSelectionMatches, SELECTION_MATCH_HIGHLIGHT } from './selection-matches.js'
import { applyReadableLineLength, applyTabSize, clearSettings, indentUnit, normalizeTabSize } from './settings.js'
import type { ComfortSelection } from './types.js'

export interface ComfortHost {
  /** El `.live-editor`, con un `.live-line` (con `data-line`) por línea. */
  root: HTMLElement
  /** `.veloxmd-wrapper` (posicionado): aquí va el gutter de números. */
  wrapper: HTMLElement
  getLines(): string[]
  /** Selección en (línea, columna) del modelo; `null` si el editor no la tiene. */
  getSelection(): ComfortSelection | null
}

export interface ComfortOptions {
  activeLine: boolean
  selectionMatches: boolean
  bracketMatching: boolean
  indentGuides: boolean
  lineNumbers: boolean
  /** `true` = ancho por defecto (700px); un número = ancho en px; `false` = sin límite. */
  readableLineLength: boolean | number
  tabSize: number
  useTab: boolean
}

/** Como Obsidian: guías y ancho legible sí, números de línea no, Tab con tabulador de 4. */
export const DEFAULT_COMFORT_OPTIONS: Readonly<ComfortOptions> = Object.freeze({
  activeLine: true,
  selectionMatches: true,
  bracketMatching: true,
  indentGuides: true,
  lineNumbers: false,
  readableLineLength: true,
  tabSize: 4,
  useTab: true,
})

export class ComfortController {
  private options: ComfortOptions
  private gutter: LineNumberGutter | null = null
  private stepKey = ''
  private resizeObserver: ResizeObserver | null = null
  private frame: number | null = null
  private stepTimer: ReturnType<typeof setTimeout> | null = null
  private destroyed = false
  private wrapperObserver: MutationObserver | null = null
  private readonly onMediaLoad = () => this.scheduleMeasure()

  constructor(
    private readonly host: ComfortHost,
    options: Partial<ComfortOptions> = {},
  ) {
    this.options = { ...DEFAULT_COMFORT_OPTIONS, ...options, tabSize: normalizeTabSize(options.tabSize ?? DEFAULT_COMFORT_OPTIONS.tabSize) }
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.scheduleMeasure())
      this.resizeObserver.observe(host.root)
      // Algo encima del texto (la barra de una tabla) lo desplaza sin cambiar su tamaño.
      this.resizeObserver.observe(host.wrapper)
    }
    // Una imagen que termina de cargar cambia la altura de su línea.
    host.root.addEventListener('load', this.onMediaLoad, true)
    // En una nota muy larga los trozos toman su tamaño real al acercarse a la vista.
    host.root.addEventListener('contentvisibilityautostatechange', this.onMediaLoad, true)
    // Barras que aparecen o desaparecen junto al texto también lo desplazan.
    if (typeof MutationObserver !== 'undefined') {
      this.wrapperObserver = new MutationObserver(() => this.scheduleMeasure())
      this.wrapperObserver.observe(host.wrapper, { childList: true })
    }
    this.applySettings()
    this.afterRender()
  }

  getOptions(): ComfortOptions {
    return { ...this.options }
  }

  /** La cadena que debe insertar Tab: `\t` o `tabSize` espacios. */
  getIndentUnit(): string {
    return indentUnit(this.options.useTab, this.options.tabSize)
  }

  setOptions(partial: Partial<ComfortOptions>): void {
    if (this.destroyed) return
    const next = { ...this.options, ...partial }
    next.tabSize = normalizeTabSize(next.tabSize)
    this.options = next
    this.applySettings()
    this.afterRender()
  }

  /** Tras cada render del editor; con `changed`, solo se pintaron las líneas `[desde, hasta)`. */
  afterRender(changed?: [number, number]): void {
    if (this.destroyed) return
    const lines = this.host.getLines()
    this.paintGuides(lines, changed)
    this.measure(lines)
    this.onSelectionChange()
  }

  /** Tras mover el cursor o cambiar la selección. */
  onSelectionChange(): void {
    if (this.destroyed) return
    const { root } = this.host
    const lines = this.host.getLines()
    const selection = this.host.getSelection()
    const active = activeLineOf(selection)
    paintActiveLine(root, this.options.activeLine ? active : null)
    this.gutter?.setActive(selection ? selection.head.line : null)
    this.paint(SELECTION_MATCH_HIGHLIGHT, this.options.selectionMatches ? findSelectionMatches(lines, selection) : [])
    this.paintBrackets(lines, this.options.bracketMatching ? active : null, selection)
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.resizeObserver?.disconnect()
    this.wrapperObserver?.disconnect()
    this.host.root.removeEventListener('load', this.onMediaLoad, true)
    this.host.root.removeEventListener('contentvisibilityautostatechange', this.onMediaLoad, true)
    if (this.frame !== null) winOf(this.host.root).cancelAnimationFrame(this.frame)
    if (this.stepTimer !== null) clearTimeout(this.stepTimer)
    const { root } = this.host
    paintActiveLine(root, null)
    clearIndentGuides(root)
    clearSettings(root)
    this.gutter?.destroy()
    this.gutter = null
    for (const name of [SELECTION_MATCH_HIGHLIGHT, BRACKET_MATCH_HIGHLIGHT, BRACKET_NOMATCH_HIGHLIGHT]) paintHighlight(name, this, [], root)
  }

  private applySettings(): void {
    const { root, wrapper } = this.host
    applyReadableLineLength(root, this.options.readableLineLength)
    applyTabSize(root, this.options.tabSize)
    if (this.options.lineNumbers && !this.gutter) this.gutter = new LineNumberGutter(root, wrapper)
    if (!this.options.lineNumbers && this.gutter) {
      this.gutter.destroy()
      this.gutter = null
    }
  }

  private paintGuides(lines: string[], changed?: [number, number]): void {
    const { root } = this.host
    if (!this.options.indentGuides) {
      clearIndentGuides(root)
      this.stepKey = ''
      return
    }
    // Leer la fuente obliga al navegador a recalcular estilos: al teclear se deja para después.
    if (!changed || !this.stepKey) this.updateStep()
    else this.queueStep()
    paintIndentGuides(root, lines, this.options.tabSize, changed?.[0], changed?.[1])
  }

  private updateStep(): void {
    const { root } = this.host
    const key = `${getComputedStyle(root).font}|${this.options.tabSize}`
    if (key === this.stepKey) return
    root.style.setProperty(INDENT_STEP_VAR, indentStep(root, this.options.tabSize))
    root.style.setProperty(INDENT_COLUMNS_VAR, String(this.options.tabSize))
    this.stepKey = key
  }

  private queueStep(): void {
    if (this.stepTimer !== null) return
    this.stepTimer = setTimeout(() => {
      this.stepTimer = null
      if (this.options.indentGuides) this.updateStep()
    }, 100)
  }

  private measure(lines = this.host.getLines()): void {
    if (!this.gutter) return
    this.gutter.refresh(lines.length, this.host.getSelection()?.head.line ?? null)
  }

  private scheduleMeasure(): void {
    if (this.frame !== null || !this.gutter || this.destroyed) return
    this.frame = winOf(this.host.root).requestAnimationFrame(() => {
      this.frame = null
      if (!this.destroyed) this.measure()
    })
  }

  private paintBrackets(lines: string[], line: number | null, selection: ComfortSelection | null): void {
    const match = line === null || !selection ? null : matchBracket(lines, line, selection.head.offset)
    const spans = match ? [match.start, ...(match.end ? [match.end] : [])] : []
    this.paint(BRACKET_MATCH_HIGHLIGHT, match?.matched ? spans : [])
    this.paint(BRACKET_NOMATCH_HIGHLIGHT, match && !match.matched ? spans : [])
  }

  private paint(name: string, spans: TextSpan[]): void {
    const ranges: Range[] = []
    for (const span of spans) {
      const range = rangeIn(this.host.root, span)
      if (range) ranges.push(range)
    }
    paintHighlight(name, this, ranges, this.host.root)
  }
}
