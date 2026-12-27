// =============================================================================
// SpellingController — subraya las faltas y ofrece sugerencias.
//
// - Quién decide si una palabra está bien es el `SpellChecker` que pasa la app
//   (en Zafiro, el motor de Rust). Aquí se guarda la respuesta de cada palabra
//   para no preguntar dos veces.
// - El subrayado usa la API nativa `CSS.highlights`: no toca el DOM, así que no
//   interfiere con el cursor ni con el texto (Chromium, WebKit y Android).
// - La palabra que se está escribiendo no se marca hasta que el cursor sale.
// =============================================================================

import { canHighlight, caretFromPoint, listenOutside, paintHighlight, raiseMenu, rangeBetween } from '../../dom-env.js'
import { lineElement } from '../../line-index.js'
import { getFlatOffset, setFlatOffset } from '../../cursor.js'
import { documentWords, lineWords, skippedLines, type SpellWord } from './words.js'

export interface SpellChecker {
  /** Las palabras mal escritas de `words`; `null` si aún no está listo. */
  check(words: string[]): Promise<string[] | null>
  suggest(word: string): Promise<string[]>
  addWord(word: string): Promise<void>
}

export interface SpellingLabels {
  addToDictionary: string
  noSuggestions: string
}

export const DEFAULT_SPELLING_LABELS: SpellingLabels = {
  addToDictionary: 'Add to dictionary',
  noSuggestions: 'No suggestions',
}

export interface SpellingHost {
  root: HTMLElement
  wrapper: HTMLElement
  getLines(): string[]
  /** Posición del cursor (línea y columna) si la selección está vacía. */
  getCaret(): { line: number; offset: number } | null
  /** Sustituye `[from, to)` de una línea por `text`. */
  replaceInLine(line: number, from: number, to: number, text: string): void
}

export interface SpellingOptions {
  /** `false`: sin menú propio (lo da otro, p. ej. el menú contextual del editor vía `spellingAt`). */
  contextMenu?: boolean
}

/** Falta bajo una posición, con sus sugerencias. */
export interface SpellingHit {
  word: string
  from: number
  to: number
  suggestions: string[]
}

const HIGHLIGHT_NAME = 'veloxmd-spell'
const CHECK_DELAY_MS = 150
const RETRY_DELAY_MS = 600

/** Respuestas compartidas por todos los editores: `true` = falta. */
const known = new Map<string, boolean>()
const controllers = new Set<SpellingController>()

/** Olvida lo aprendido (cambió el diccionario) y vuelve a revisar. */
export function resetSpelling(): void {
  known.clear()
  for (const controller of controllers) controller.schedule()
}

export class SpellingController {
  private timer: ReturnType<typeof setTimeout> | null = null
  private misspelled: SpellWord[] = []
  private menu: HTMLElement | null = null
  private destroyed = false
  private readonly offOutside: Array<() => void>
  private readonly onContextMenu = (event: MouseEvent) => this.openMenu(event)
  private readonly onDocumentPointer = (event: Event) => {
    if (this.menu && !this.menu.contains(event.target as Node)) this.closeMenu()
  }

  constructor(
    private readonly host: SpellingHost,
    private readonly checker: SpellChecker,
    private readonly labels: SpellingLabels = DEFAULT_SPELLING_LABELS,
    private readonly options: SpellingOptions = {},
  ) {
    controllers.add(this)
    if (options.contextMenu !== false) host.root.addEventListener('contextmenu', this.onContextMenu)
    this.offOutside = [
      listenOutside(host.root, 'document', 'mousedown', this.onDocumentPointer, true),
      listenOutside(host.root, 'document', 'scroll', () => this.closeMenu(), true),
    ]
    this.schedule()
  }

  destroy(): void {
    this.destroyed = true
    if (this.timer) clearTimeout(this.timer)
    controllers.delete(this)
    this.host.root.removeEventListener('contextmenu', this.onContextMenu)
    for (const off of this.offOutside) off()
    this.closeMenu()
    paintHighlight(HIGHLIGHT_NAME, this, [], this.host.root)
  }

  /** Pide revisar de nuevo en breve (tras teclear, repintar o mover el cursor). */
  schedule(delay = CHECK_DELAY_MS): void {
    if (this.destroyed) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.run()
    }, delay)
  }

  /**
   * La falta en `offset` de la línea `line` con sus sugerencias, o `null` si
   * ahí no hay palabra revisable o está bien escrita.
   */
  async spellingAt(line: number, offset: number): Promise<SpellingHit | null> {
    const lines = this.host.getLines()
    const text = lines[line]
    if (text === undefined || skippedLines(lines).has(line)) return null
    const item = lineWords(text, line).find((word) => word.from <= offset && offset <= word.to)
    if (!item) return null
    if (!known.has(item.word)) {
      const wrong = await this.checker.check([item.word])
      if (wrong === null) return null
      known.set(item.word, wrong.includes(item.word))
    }
    if (known.get(item.word) !== true) return null
    let suggestions: string[] = []
    try {
      suggestions = await this.checker.suggest(item.word)
    } catch {
      suggestions = []
    }
    return { word: item.word, from: item.from, to: item.to, suggestions }
  }

  /** Da la palabra por buena y la añade al diccionario del corrector. */
  addWord(word: string): void {
    known.set(word, false)
    this.paint()
    void this.checker.addWord(word).catch(() => {
      known.delete(word)
      this.schedule()
    })
  }

  /** Las palabras que se marcan ahora mismo (para pruebas y el menú). */
  getMisspelled(): SpellWord[] {
    return [...this.misspelled]
  }

  private async run(): Promise<void> {
    const words = documentWords(this.host.getLines())
    const unknown = [...new Set(words.map((item) => item.word).filter((word) => !known.has(word)))]
    if (unknown.length) {
      let wrong: string[] | null
      try {
        wrong = await this.checker.check(unknown)
      } catch {
        return
      }
      if (this.destroyed) return
      if (wrong === null) {
        // El corrector aún carga: volver a intentarlo.
        this.schedule(RETRY_DELAY_MS)
        return
      }
      const set = new Set(wrong)
      for (const word of unknown) known.set(word, set.has(word))
    }
    this.paint(words)
  }

  private paint(words: SpellWord[] = documentWords(this.host.getLines())): void {
    const caret = this.host.getCaret()
    const typing = (item: SpellWord) =>
      caret !== null && caret.line === item.line && item.from <= caret.offset && caret.offset <= item.to
    this.misspelled = words.filter((item) => known.get(item.word) === true && !typing(item))

    if (!canHighlight(this.host.root)) return
    const ranges: Range[] = []
    for (const item of this.misspelled) {
      const range = this.rangeFor(item)
      if (range) ranges.push(range)
    }
    paintHighlight(HIGHLIGHT_NAME, this, ranges, this.host.root)
  }

  private rangeFor(item: SpellWord): Range | null {
    const line = lineElement(this.host.root, item.line)
    if (!line) return null
    const start = setFlatOffset(line, item.from)
    const end = setFlatOffset(line, item.to)
    if (!start || !end) return null
    return rangeBetween(start, end)
  }

  // ---------------------------------------------------------------------------
  // Menú de sugerencias
  // ---------------------------------------------------------------------------

  private wordAtPoint(event: MouseEvent): SpellWord | null {
    const point = caretFromPoint(this.host.root, event.clientX, event.clientY)
    if (!point) return null
    const { node, offset } = point
    let lineEl: HTMLElement | null = node instanceof HTMLElement ? node : node.parentElement
    while (lineEl && lineEl !== this.host.root && lineEl.dataset.line === undefined) lineEl = lineEl.parentElement
    if (!lineEl || lineEl === this.host.root) return null
    const line = Number(lineEl.dataset.line)
    const column = getFlatOffset(lineEl, node, offset)
    return this.misspelled.find((item) => item.line === line && item.from <= column && column <= item.to) ?? null
  }

  private async openMenu(event: MouseEvent): Promise<void> {
    const item = this.wordAtPoint(event)
    if (!item) return
    event.preventDefault()
    this.closeMenu()

    const menu = document.createElement('div')
    menu.className = 'veloxmd-spell-menu'
    menu.setAttribute('role', 'menu')
    menu.style.left = `${event.clientX}px`
    menu.style.top = `${event.clientY}px`
    this.host.wrapper.appendChild(menu)
    raiseMenu(menu)
    this.menu = menu

    let suggestions: string[] = []
    try {
      suggestions = await this.checker.suggest(item.word)
    } catch {
      suggestions = []
    }
    if (this.menu !== menu) return

    const button = (label: string, className: string, action: () => void) => {
      const el = document.createElement('button')
      el.type = 'button'
      el.className = className
      el.setAttribute('role', 'menuitem')
      el.textContent = label
      el.addEventListener('mousedown', (e) => e.preventDefault())
      el.addEventListener('click', () => {
        this.closeMenu()
        action()
      })
      menu.appendChild(el)
    }

    if (suggestions.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'veloxmd-spell-menu-empty'
      empty.textContent = this.labels.noSuggestions
      menu.appendChild(empty)
    }
    for (const suggestion of suggestions) {
      button(suggestion, 'veloxmd-spell-menu-suggestion', () => {
        this.host.replaceInLine(item.line, item.from, item.to, suggestion)
      })
    }
    const separator = document.createElement('div')
    separator.className = 'veloxmd-spell-menu-separator'
    menu.appendChild(separator)
    button(this.labels.addToDictionary, 'veloxmd-spell-menu-add', () => this.addWord(item.word))
  }

  private closeMenu(): void {
    this.menu?.remove()
    this.menu = null
  }
}

/** Para pruebas: fija lo que se sabe de unas palabras. */
export function learnSpelling(words: string[], wrong: boolean): void {
  for (const word of words) known.set(word, wrong)
}
