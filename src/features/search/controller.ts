// =============================================================================
// SearchController — panel de buscar y reemplazar dentro del editor.
//
// - Busca sobre el modelo (`host.getLines()`), nunca sobre el DOM.
// - Las coincidencias se pintan con la API nativa `CSS.highlights`: no toca el
//   DOM del editor, así que no interfiere con el cursor ni con el deshacer.
//   Sin esa API el panel funciona igual, solo que sin resaltar.
// - "Reemplazar todas" es un único `host.replaceRanges`: un solo paso de deshacer.
// - Enter = siguiente, Mayús+Enter = anterior, Esc cierra y devuelve el foco.
// - Tras reemplazar se sigue en el panel, y ahí Ctrl+Z deshace lo reemplazado.
// =============================================================================

import { visibleTop } from '../../caret-scroll.js'
import { ornamentLength } from '../../cursor.js'
import { canHighlight, docOf, paintHighlight, rangeBetween, winOf } from '../../dom-env.js'
import { lineElement } from '../../line-index.js'
import {
  compileQuery,
  escapeRegExp,
  findMatches,
  replacementFor,
  type SearchMatch,
  type SearchOptions,
} from './matches.js'

export interface SearchPosition {
  line: number
  offset: number
}

const PANEL_GAP_PX = 8

export interface SearchHost {
  /** El `.live-editor`: su hijo i es la línea i. */
  root: HTMLElement
  /** `.veloxmd-wrapper` (posicionado); el panel se monta aquí arriba a la derecha. */
  wrapper: HTMLElement
  getLines(): string[]
  /** Selección actual en (línea, columna); `null` si no hay. */
  getSelection(): { anchor: SearchPosition; head: SearchPosition } | null
  /** Selecciona `[from, to)` y lo hace visible. */
  select(from: SearchPosition, to: SearchPosition): void
  /** Reemplaza varios rangos en UNA operación de deshacer; sin solaparse, en coordenadas del texto actual. */
  replaceRanges(ranges: Array<{ from: SearchPosition; to: SearchPosition; text: string }>): void
  /** Deshace el último paso. */
  undo(): void
  focusEditor(): void
}

export interface SearchLabels {
  find: string
  replace: string
  previous: string
  next: string
  close: string
  caseSensitive: string
  wholeWord: string
  regex: string
  toggleReplace: string
  replaceOne: string
  replaceAll: string
  replaceOneTitle: string
  replaceAllTitle: string
  noResults: string
  invalidRegex: string
  /** `{current}` y `{total}` se sustituyen; `{current}` es «–» si no hay actual. */
  count: string
}

export const DEFAULT_SEARCH_LABELS: SearchLabels = {
  find: 'Find…',
  replace: 'Replace with…',
  previous: 'Previous (Shift+Enter)',
  next: 'Next (Enter)',
  close: 'Close (Escape)',
  caseSensitive: 'Match case (Alt+C)',
  wholeWord: 'Whole words only (Alt+W)',
  regex: 'Use regular expression (Alt+R)',
  toggleReplace: 'Show or hide replace',
  replaceOne: 'Replace',
  replaceAll: 'Replace all',
  replaceOneTitle: 'Replace this match (Enter)',
  replaceAllTitle: 'Replace every match (Ctrl+Enter)',
  noResults: 'No results',
  invalidRegex: 'Invalid expression',
  count: '{current} of {total}',
}

export const SEARCH_HIGHLIGHT = 'veloxmd-search'
export const SEARCH_HIGHLIGHT_CURRENT = 'veloxmd-search-current'
/** Como mucho se cuentan y pintan estas coincidencias; reemplazar todas no tiene tope. */
export const SEARCH_MATCH_LIMIT = 10000
const REFRESH_DELAY_MS = 40

const comparePositions = (a: SearchPosition, b: SearchPosition) => a.line - b.line || a.offset - b.offset

/** Un trozo de una línea pintada: un nodo de texto, o un adorno que ocupa `length` letras del modelo sin tenerlas. */
interface LinePiece {
  node: Text | null
  length: number
}

/** Los trozos de una línea, en orden: sus nodos de texto y los adornos que sustituyen texto (los demás widgets `contenteditable="false"` no cuentan). */
function linePieces(lineEl: Element): LinePiece[] {
  const pieces: LinePiece[] = []
  const walk = (node: Node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) pieces.push({ node: child as Text, length: (child as Text).data.length })
      else if (!(child instanceof Element)) continue
      else if (child.getAttribute('contenteditable') !== 'false') walk(child)
      else if (ornamentLength(child)) pieces.push({ node: null, length: ornamentLength(child) ?? 0 })
    }
  }
  walk(lineEl)
  return pieces
}

function pointIn(pieces: LinePiece[], target: number): { node: Text; offset: number } | null {
  let remaining = target
  for (const { node, length } of pieces) {
    if (node && remaining <= length) return { node, offset: remaining }
    remaining -= length
    // Dentro de un adorno no hay dónde poner un punto.
    if (remaining < 0) return null
  }
  return null
}

function rangeIn(nodes: LinePiece[], match: SearchMatch): Range | null {
  const start = pointIn(nodes, match.from)
  const end = pointIn(nodes, match.to)
  if (!start || !end) return null
  return rangeBetween(start, end)
}

export class SearchController {
  private readonly labels: SearchLabels
  private readonly panel: HTMLElement
  private readonly findInput: HTMLInputElement
  private readonly replaceInput: HTMLInputElement
  private readonly countEl: HTMLElement
  private readonly replaceRow: HTMLElement
  private readonly toggleReplaceButton: HTMLButtonElement
  private readonly optionButtons = new Map<keyof SearchOptions, HTMLButtonElement>()
  private readonly options: SearchOptions = { caseSensitive: false, wholeWord: false, regex: false }
  private matches: SearchMatch[] = []
  private current = -1
  private revealed = false
  private invalid = false
  private opened = false
  /** Reemplazos hechos desde que se escribió por última vez en el panel: los que Ctrl+Z deshace ahí. */
  private replaced = 0
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly host: SearchHost,
    labels: Partial<SearchLabels> = {},
  ) {
    this.labels = { ...DEFAULT_SEARCH_LABELS, ...labels }
    const node = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string) => {
      const el = document.createElement(tag)
      el.className = className
      return el
    }
    const button = (text: string, title: string, className: string, run: () => void) => {
      const el = node('button', `veloxmd-search-button ${className}`)
      el.type = 'button'
      el.textContent = text
      el.title = title
      el.setAttribute('aria-label', title)
      el.addEventListener('mousedown', (event) => event.preventDefault())
      el.addEventListener('click', run)
      return el
    }
    const input = (placeholder: string) => {
      const el = node('input', 'veloxmd-search-input')
      el.type = 'text'
      el.placeholder = placeholder
      el.spellcheck = false
      el.autocomplete = 'off'
      el.setAttribute('aria-label', placeholder)
      return el
    }
    const toggle = (key: keyof SearchOptions, text: string, title: string) => {
      const el = button(text, title, 'veloxmd-search-toggle', () => this.toggleOption(key))
      el.setAttribute('aria-pressed', 'false')
      this.optionButtons.set(key, el)
      return el
    }

    this.findInput = input(this.labels.find)
    this.replaceInput = input(this.labels.replace)
    this.countEl = node('span', 'veloxmd-search-count')
    this.countEl.setAttribute('aria-live', 'polite')
    this.toggleReplaceButton = button('›', this.labels.toggleReplace, 'veloxmd-search-expand', () =>
      this.setReplaceVisible(this.replaceRow.hidden),
    )

    const findRow = node('div', 'veloxmd-search-row')
    findRow.append(
      this.findInput,
      this.countEl,
      toggle('caseSensitive', 'Aa', this.labels.caseSensitive),
      toggle('wholeWord', 'ab', this.labels.wholeWord),
      toggle('regex', '.*', this.labels.regex),
      button('↑', this.labels.previous, 'veloxmd-search-prev', () => this.previous()),
      button('↓', this.labels.next, 'veloxmd-search-next', () => this.next()),
      button('×', this.labels.close, 'veloxmd-search-close', () => this.close()),
    )
    this.replaceRow = node('div', 'veloxmd-search-row veloxmd-search-replace-row')
    this.replaceRow.append(
      this.replaceInput,
      button(this.labels.replaceOne, this.labels.replaceOneTitle, 'veloxmd-search-replace-one', () => this.replaceCurrent()),
      button(this.labels.replaceAll, this.labels.replaceAllTitle, 'veloxmd-search-replace-all', () => this.replaceAll()),
    )
    const fields = node('div', 'veloxmd-search-fields')
    fields.append(findRow, this.replaceRow)
    this.panel = node('div', 'veloxmd-search')
    this.panel.setAttribute('role', 'search')
    this.panel.append(this.toggleReplaceButton, fields)
    this.setReplaceVisible(false)

    this.findInput.addEventListener('input', () => this.recompute({ fromSelection: true }))
    this.panel.addEventListener('input', () => {
      this.replaced = 0
    })
    this.panel.addEventListener('keydown', (event) => this.onKeyDown(event))
  }

  open(options: { replace?: boolean; query?: string } = {}): void {
    const query = options.query ?? this.selectedText()
    if (query !== null) this.findInput.value = this.options.regex && options.query === undefined ? escapeRegExp(query) : query
    if (options.replace !== undefined || !this.opened) this.setReplaceVisible(options.replace ?? false)
    if (!this.opened) {
      this.host.wrapper.appendChild(this.panel)
      this.opened = true
      this.replaced = 0
      const view = winOf(this.host.wrapper)
      view.addEventListener('scroll', this.place, { capture: true, passive: true })
      view.addEventListener('resize', this.place)
    }
    this.place()
    this.recompute({ fromSelection: true })
    const field = options.replace && query !== null && query !== '' ? this.replaceInput : this.findInput
    field.focus({ preventScroll: true })
    field.select()
  }

  /** Arriba a la derecha de lo que se ve de la nota, y sin tapar la barra de herramientas. */
  private readonly place = (): void => {
    const { root, wrapper } = this.host
    const box = wrapper.getBoundingClientRect()
    const start = Math.max(visibleTop(root), root.offsetTop + box.top) - box.top
    const last = wrapper.offsetHeight - this.panel.offsetHeight - PANEL_GAP_PX
    this.panel.style.top = `${Math.max(root.offsetTop, Math.min(start, last)) + PANEL_GAP_PX}px`
  }

  private detach(): void {
    const view = winOf(this.host.wrapper)
    view.removeEventListener('scroll', this.place, { capture: true })
    view.removeEventListener('resize', this.place)
    this.panel.remove()
  }

  close(): void {
    if (!this.opened) return
    this.opened = false
    this.cancelTimer()
    this.detach()
    this.clearHighlights()
    this.host.focusEditor()
  }

  isOpen(): boolean {
    return this.opened
  }

  refresh(): void {
    if (!this.opened) return
    this.cancelTimer()
    this.timer = setTimeout(() => {
      this.timer = null
      this.recompute({ fromSelection: false })
    }, REFRESH_DELAY_MS)
  }

  destroy(): void {
    this.cancelTimer()
    this.opened = false
    this.detach()
    this.clearHighlights()
  }

  /** Estado para pruebas y para la app. */
  getState(): { query: string; options: SearchOptions; matches: SearchMatch[]; current: number; invalid: boolean } {
    return {
      query: this.findInput.value,
      options: { ...this.options },
      matches: [...this.matches],
      current: this.current,
      invalid: this.invalid,
    }
  }

  setOptions(options: Partial<SearchOptions>): void {
    Object.assign(this.options, options)
    this.syncOptionButtons()
    if (this.opened) this.recompute({ fromSelection: false })
  }

  next(): void {
    this.step(1)
  }

  previous(): void {
    this.step(-1)
  }

  replaceCurrent(): void {
    this.recompute({ fromSelection: false })
    const match = this.matches[this.current]
    if (!match) return
    const lines = this.host.getLines()
    const text = replacementFor(lines, match, this.findInput.value, this.options, this.replaceInput.value)
    this.replace([{ from: { line: match.line, offset: match.from }, to: { line: match.line, offset: match.to }, text }])
    this.recompute({ anchor: { line: match.line, offset: match.from + text.length } })
    if (this.current >= 0) this.reveal()
  }

  replaceAll(): void {
    const lines = this.host.getLines()
    const query = this.findInput.value
    const all = findMatches(lines, query, this.options)
    if (!all.length) return
    this.replace(
      all.map((match) => ({
        from: { line: match.line, offset: match.from },
        to: { line: match.line, offset: match.to },
        text: replacementFor(lines, match, query, this.options, this.replaceInput.value),
      })),
    )
    this.recompute({ fromSelection: false })
  }

  // ---------------------------------------------------------------------------

  private replace(ranges: Parameters<SearchHost['replaceRanges']>[0]): void {
    this.keepingFocus(() => this.host.replaceRanges(ranges))
    this.replaced++
  }

  /** El editor se queda el foco al escribir o seleccionar en él: si estaba en el panel, vuelve. */
  private keepingFocus(run: () => void): void {
    const doc = docOf(this.host.root)
    const focused = doc.activeElement
    run()
    if (focused instanceof HTMLElement && this.panel.contains(focused) && doc.activeElement !== focused) focused.focus({ preventScroll: true })
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      this.close()
      return
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey) {
      const key = ({ c: 'caseSensitive', w: 'wholeWord', r: 'regex' } as const)[event.key.toLowerCase() as 'c' | 'w' | 'r']
      if (key) {
        event.preventDefault()
        this.toggleOption(key)
      }
      return
    }
    const command = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (command && (key === 'f' || key === 'h')) {
      event.preventDefault()
      event.stopPropagation()
      this.open({ replace: key === 'h' })
      return
    }
    if (command && key === 'z' && !event.shiftKey && this.replaced) {
      event.preventDefault()
      this.replaced--
      this.keepingFocus(() => this.host.undo())
      this.recompute({ fromSelection: true })
      return
    }
    if (key === 'f3' || (command && key === 'g')) {
      event.preventDefault()
      this.step(event.shiftKey ? -1 : 1)
      return
    }
    if (event.key !== 'Enter' || (event.target !== this.findInput && event.target !== this.replaceInput)) return
    event.preventDefault()
    if (event.target === this.findInput) this.step(event.shiftKey ? -1 : 1)
    else if (command) this.replaceAll()
    else this.replaceCurrent()
  }

  private toggleOption(key: keyof SearchOptions): void {
    this.setOptions({ [key]: !this.options[key] })
  }

  private syncOptionButtons(): void {
    for (const [key, el] of this.optionButtons) {
      el.setAttribute('aria-pressed', String(this.options[key]))
      el.classList.toggle('is-active', this.options[key])
    }
  }

  private setReplaceVisible(visible: boolean): void {
    this.replaceRow.hidden = !visible
    this.panel.classList.toggle('is-replacing', visible)
    this.toggleReplaceButton.setAttribute('aria-expanded', String(visible))
    this.toggleReplaceButton.textContent = visible ? '⌄' : '›'
  }

  private selectedText(): string | null {
    const selection = this.host.getSelection()
    if (!selection || selection.anchor.line !== selection.head.line) return null
    const from = Math.min(selection.anchor.offset, selection.head.offset)
    const to = Math.max(selection.anchor.offset, selection.head.offset)
    if (from === to) return null
    return this.host.getLines()[selection.anchor.line]?.slice(from, to) ?? null
  }

  private selectionRange(): { from: SearchPosition; to: SearchPosition } | null {
    const selection = this.host.getSelection()
    if (!selection) return null
    const ordered = comparePositions(selection.anchor, selection.head) <= 0
    return ordered ? { from: selection.anchor, to: selection.head } : { from: selection.head, to: selection.anchor }
  }

  private isSelected(match: SearchMatch | undefined): boolean {
    if (!match) return false
    const range = this.selectionRange()
    if (!range) return this.revealed
    return (
      range.from.line === match.line && range.to.line === match.line && range.from.offset === match.from && range.to.offset === match.to
    )
  }

  /** Índice de la primera coincidencia que empieza en `position` o después (con vuelta al principio). */
  private indexAtOrAfter(position: SearchPosition): number {
    if (!this.matches.length) return -1
    const index = this.matches.findIndex((match) => comparePositions({ line: match.line, offset: match.from }, position) >= 0)
    return index < 0 ? 0 : index
  }

  private recompute(how: { fromSelection: boolean } | { anchor: SearchPosition }): void {
    const query = this.findInput.value
    const previous = this.matches[this.current]
    const wasRevealed = this.isSelected(previous)
    this.invalid = query !== '' && compileQuery(query, this.options) === null
    this.matches = findMatches(this.host.getLines(), query, this.options, SEARCH_MATCH_LIMIT)

    let anchor: SearchPosition | null = null
    if ('anchor' in how) anchor = how.anchor
    else if (how.fromSelection || !previous) anchor = this.selectionRange()?.from ?? null
    else anchor = { line: previous.line, offset: previous.from }
    this.current = this.matches.length ? this.indexAtOrAfter(anchor ?? { line: 0, offset: 0 }) : -1

    const kept = this.matches[this.current]
    this.revealed =
      'anchor' in how || how.fromSelection
        ? false
        : wasRevealed && kept !== undefined && kept.line === previous?.line && kept.from === previous.from && kept.to === previous.to
    this.render()
  }

  private step(direction: 1 | -1): void {
    if (!this.matches.length) this.recompute({ fromSelection: false })
    const total = this.matches.length
    if (!total) return
    if (this.current < 0) this.current = 0
    else if (this.isSelected(this.matches[this.current])) this.current = (this.current + direction + total) % total
    else {
      const range = this.selectionRange()
      const base = range ? this.indexAtOrAfter(range.from) : this.current
      this.current = direction === 1 ? base : (base - 1 + total) % total
    }
    this.reveal()
    this.render()
  }

  private reveal(): void {
    const match = this.matches[this.current]
    if (!match) return
    this.keepingFocus(() => this.host.select({ line: match.line, offset: match.from }, { line: match.line, offset: match.to }))
    this.revealed = true
  }

  private render(): void {
    const total = this.matches.length
    const capped = total >= SEARCH_MATCH_LIMIT ? '+' : ''
    this.panel.classList.toggle('is-invalid', this.invalid)
    this.panel.classList.toggle('is-empty', this.findInput.value !== '' && total === 0)
    this.findInput.setAttribute('aria-invalid', String(this.invalid))
    if (this.invalid) this.countEl.textContent = this.labels.invalidRegex
    else if (!this.findInput.value) this.countEl.textContent = ''
    else if (!total) this.countEl.textContent = this.labels.noResults
    else
      this.countEl.textContent = this.labels.count
        .replace('{current}', this.current >= 0 ? String(this.current + 1) : '–')
        .replace('{total}', `${total}${capped}`)
    this.paint()
  }

  private paint(): void {
    if (!canHighlight(this.host.root)) return
    const lines = this.host.getLines()
    const lineNodes = new Map<number, LinePiece[] | null>()
    const all: Range[] = []
    let current: Range | null = null
    this.matches.forEach((match, index) => {
      if (!lineNodes.has(match.line)) lineNodes.set(match.line, this.lineTextNodes(match.line, lines[match.line] ?? ''))
      const nodes = lineNodes.get(match.line)
      const range = nodes ? rangeIn(nodes, match) : null
      if (!range) return
      if (index === this.current) current = range
      else all.push(range)
    })
    paintHighlight(SEARCH_HIGHLIGHT, this, all, this.host.root)
    paintHighlight(SEARCH_HIGHLIGHT_CURRENT, this, current ? [current] : [], this.host.root)
  }

  /** Los nodos de texto de la línea, solo si su texto coincide con el modelo (modo source). */
  private lineTextNodes(line: number, lineText: string): LinePiece[] | null {
    const lineEl = lineElement(this.host.root, line)
    if (!lineEl) return null
    const pieces = linePieces(lineEl)
    let at = 0
    for (const { node, length } of pieces) {
      if (node && lineText.slice(at, at + length) !== node.data) return null
      at += length
    }
    return at === lineText.length ? pieces : null
  }

  private clearHighlights(): void {
    paintHighlight(SEARCH_HIGHLIGHT, this, [], this.host.root)
    paintHighlight(SEARCH_HIGHLIGHT_CURRENT, this, [], this.host.root)
  }

  private cancelTimer(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }
}
