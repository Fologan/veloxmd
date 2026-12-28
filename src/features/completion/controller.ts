// =============================================================================
// CompletionController — menú flotante de autocompletado.
//
// - El editor avisa tras cada tecleo (`onTextInput`) y le pasa las teclas antes
//   de manejarlas (`handleKey`): con el menú abierto, ↑ ↓ Enter Tab Esc son suyas.
// - Lo que sale del propio documento (encabezados, etiquetas, notas al pie,
//   comandos `/`) se calcula al momento; lo de la app (`CompletionSource`) llega
//   después y solo se pinta si sigue siendo la última petición.
// - Se cierra al perder el foco, al salir el cursor del contexto o con Esc.
// =============================================================================

import { listenOutside, raiseMenu, winOf } from '../../dom-env.js'
import { COLOR_SYMBOLS } from '../../inline-engine.js'
import type { HighlightColor } from '../../types.js'
import {
  detectCompletion,
  documentAliases,
  documentBlocks,
  documentHeadings,
  documentTags,
  footnoteDefinitions,
  fuzzyFilter,
  inCodeBlock,
  newBlockId,
  nextFootnoteId,
  type BlockContext,
  type CompletionContext,
  type SlashContext,
} from './context.js'

export interface CompletionItem {
  label: string
  detail?: string
  /** Lo que se escribe; si hay que preguntarlo a la app, se pide al elegirlo. */
  apply: string | (() => string | Promise<string>)
  /** Sustituye todo el enlace, también `[[` y `]]` (el `!` de un incrustado se queda). */
  whole?: boolean
  /** Cursor tras aplicar, relativo al inicio de `apply`; por defecto al final. */
  cursor?: number
  /**
   * Se llama justo después de sustituir el texto. Lo usan los bloques sin id:
   * escribe ` ^id` al final del bloque (en el documento abierto vía el host;
   * en otra nota, vía `CompletionSource.addBlockId`).
   */
  onApply?: () => void
}

/** Una nota que ofrece la app tras `[[`. */
export interface CompletionNote {
  title: string
  /** Su ruta, para distinguir notas con el mismo nombre. */
  path?: string
  /** Lo que va dentro de `[[…]]`; por defecto, el título. Puede pedirse al elegirla. */
  link?: string | (() => string | Promise<string>)
  /** `title` es un alias: queda `[[enlace|alias]]`. */
  alias?: boolean
  /** Un enlace Markdown completo (`[nota](ruta.md)`) en vez de `[[…]]`. */
  markdown?: string | (() => string | Promise<string>)
}

/** Un encabezado de cualquier nota, tras `[[##`. */
export interface CompletionHeading {
  heading: string
  level?: number
  /** Dónde está, para enseñarlo. */
  path?: string
  /** El enlace a su nota (sin `#encabezado`). */
  link: string | (() => string | Promise<string>)
}

/** Un comando de la app para el menú `/`. */
export interface CompletionCommand {
  title: string
  detail?: string
  run(): void
}

/** Un bloque de una nota que ofrece la app. */
export interface CompletionBlock {
  /** Id existente (`^id`); si falta, al elegirlo se genera uno. */
  id?: string
  /** Texto que se muestra (y por el que se filtra). */
  text: string
  /**
   * Si el bloque es del documento abierto: su última línea (0-based). Con ella
   * el id nuevo se escribe aquí mismo; sin ella se pide a `addBlockId`.
   */
  line?: number
  /** Su id va en una línea propia, tras una en blanco (citas, tablas, código, encabezados). */
  separate?: boolean
  /** Con `[[^^`: el enlace a su nota y dónde está. */
  link?: string | (() => string | Promise<string>)
  path?: string
}

/** Lo que aporta la app (en Zafiro, la bóveda). Todo opcional. */
export interface CompletionSource {
  notes?(query: string): Promise<CompletionNote[]>
  headings?(note: string, query: string): Promise<string[]>
  /** Además, el controlador añade las #etiquetas del propio documento. */
  tags?(query: string): Promise<string[]>
  /** Alias de una nota (tras `[[nota|`). El título de la nota lo pone el controlador. */
  aliases?(note: string): Promise<string[]>
  /** Bloques de una nota (`[[nota^` / `[[nota#^`). Los del documento abierto (`[[^`) los saca el controlador. */
  blocks?(note: string, query: string): Promise<CompletionBlock[]>
  /** Encabezados de todas las notas (`[[##`), ya filtrados. */
  allHeadings?(query: string): Promise<CompletionHeading[]>
  /** Bloques de todas las notas (`[[^^`), ya filtrados. */
  allBlocks?(query: string): Promise<CompletionBlock[]>
  /** Comandos de la app para `/`, además de los del editor. `null` apaga el menú `/`. */
  commands?(): CompletionCommand[] | null
  /** Escribir ` ^id` al final de `block` en la nota `note` (otra nota, sin `line`). Con `[[^^`, `note` es su ruta. */
  addBlockId?(note: string, block: CompletionBlock, id: string): void | Promise<void>
}

export interface CompletionHost {
  root: HTMLElement
  wrapper: HTMLElement
  getLines(): string[]
  /** `null` si hay selección. */
  getCaret(): { line: number; offset: number } | null
  /** Rect en viewport del cursor, para colocar el menú. */
  caretRect(): DOMRect | null
  /** ¿Cabe un bloque donde está el cursor? En la celda de una tabla, no. */
  takesBlocks?(): boolean
  /** Sustituye `[from, to)` de la línea por `text` y deja el cursor en `from + cursor`. */
  replaceInLine(line: number, from: number, to: number, text: string, cursor: number): void
  /**
   * Inserta `text` en `(line, offset)` SIN mover el cursor (ideal: en el mismo
   * paso de deshacer que la última sustitución). Opcional: sin él, el id de un
   * bloque se escribe con `replaceInLine` y luego se devuelve el cursor.
   */
  insertText?(line: number, offset: number, text: string): void
}

export interface CompletionLabels {
  heading1: string
  heading2: string
  heading3: string
  bulletList: string
  numberedList: string
  task: string
  quote: string
  codeBlock: string
  table: string
  separator: string
  callout: string
  footnote: string
  formula: string
  /** Colores del resaltado (tras `==`). */
  colorNone: string
  red: string
  orange: string
  yellow: string
  green: string
  blue: string
  purple: string
}

export const DEFAULT_COMPLETION_LABELS: CompletionLabels = {
  heading1: 'Heading 1',
  heading2: 'Heading 2',
  heading3: 'Heading 3',
  bulletList: 'Bulleted list',
  numberedList: 'Numbered list',
  task: 'Task',
  quote: 'Quote',
  codeBlock: 'Code block',
  table: 'Table',
  separator: 'Divider',
  callout: 'Callout',
  footnote: 'Footnote',
  formula: 'Formula',
  colorNone: 'No color',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
}

const MAX_ITEMS = 30
const MAX_COMMANDS = 50
const MAX_BLOCK_LABEL = 120
const MENU_GAP = 4

interface SlashCommand {
  label: keyof CompletionLabels
  keywords: string[]
  detail: string
  block: boolean
  build(lines: string[]): { text: string; cursor?: number }
}

const SLASH_COMMANDS: SlashCommand[] = [
  { label: 'heading1', keywords: ['h1', 'heading', 'titulo', 'encabezado'], detail: '#', block: true, build: () => ({ text: '# ' }) },
  { label: 'heading2', keywords: ['h2', 'heading', 'titulo', 'encabezado'], detail: '##', block: true, build: () => ({ text: '## ' }) },
  { label: 'heading3', keywords: ['h3', 'heading', 'titulo', 'encabezado'], detail: '###', block: true, build: () => ({ text: '### ' }) },
  { label: 'bulletList', keywords: ['ul', 'list', 'lista', 'bullet', 'vinetas'], detail: '-', block: true, build: () => ({ text: '- ' }) },
  { label: 'numberedList', keywords: ['ol', 'list', 'lista', 'numbered', 'numerada'], detail: '1.', block: true, build: () => ({ text: '1. ' }) },
  { label: 'task', keywords: ['todo', 'checkbox', 'tarea', 'check'], detail: '- [ ]', block: true, build: () => ({ text: '- [ ] ' }) },
  { label: 'quote', keywords: ['blockquote', 'cita', 'quote'], detail: '>', block: true, build: () => ({ text: '> ' }) },
  { label: 'codeBlock', keywords: ['code', 'codigo', 'fence', 'pre'], detail: '```', block: true, build: () => ({ text: '```\n\n```', cursor: 3 }) },
  {
    label: 'table',
    keywords: ['table', 'tabla', 'grid'],
    detail: '| |',
    block: true,
    build: () => ({ text: '|   |   |\n| --- | --- |\n|   |   |', cursor: 2 }),
  },
  { label: 'separator', keywords: ['hr', 'divider', 'separador', 'linea', 'rule'], detail: '---', block: true, build: () => ({ text: '---\n' }) },
  { label: 'callout', keywords: ['admonition', 'note', 'nota', 'aviso', 'callout'], detail: '> [!note]', block: true, build: () => ({ text: '> [!note] ' }) },
  {
    label: 'footnote',
    keywords: ['footnote', 'nota al pie', 'referencia', 'cita'],
    detail: '[^1]',
    block: false,
    build: (lines) => ({ text: `[^${nextFootnoteId(lines)}]` }),
  },
  { label: 'formula', keywords: ['math', 'latex', 'formula', 'ecuacion', 'katex'], detail: '$$', block: true, build: () => ({ text: '$$\n\n$$', cursor: 3 }) },
]

/**
 * Comandos del menú `/` que encajan con la consulta. Los de bloque, si la barra
 * no está al inicio de la línea, empiezan en una línea nueva; el separador deja
 * una línea en blanco delante si la anterior tiene texto (si no, sería un
 * encabezado setext).
 */
export function slashItems(
  context: SlashContext,
  lines: string[],
  lineIndex: number,
  labels: CompletionLabels = DEFAULT_COMPLETION_LABELS,
): CompletionItem[] {
  const matches = fuzzyFilter(SLASH_COMMANDS, context.query, (command) => [labels[command.label], ...command.keywords], MAX_ITEMS)
  return matches.map((command) => {
    const { text, cursor } = command.build(lines)
    let prefix = ''
    if (command.block && !context.atLineStart) prefix = '\n'
    const previousHasText = context.atLineStart ? (lines[lineIndex - 1] ?? '').trim() !== '' : true
    if (command.label === 'separator' && previousHasText) prefix += '\n'
    return {
      label: labels[command.label],
      detail: command.detail,
      apply: prefix + text,
      cursor: cursor === undefined ? undefined : prefix.length + cursor,
    }
  })
}

interface Active {
  line: number
  context: CompletionContext
}

export class CompletionController {
  private readonly labels: CompletionLabels
  private menu: HTMLElement | null = null
  private items: CompletionItem[] = []
  private activeIndex = 0
  private current: Active | null = null
  private request = 0
  private destroyed = false
  private readonly offOutside: Array<() => void>

  private readonly onFocusOut = (event: FocusEvent) => {
    const next = event.relatedTarget as Node | null
    if (next && this.menu?.contains(next)) return
    this.close()
  }
  private readonly onSelectionChange = () => {
    if (!this.current) return
    const now = this.detect(true)
    const same = now && now.line === this.current.line && now.context.kind === this.current.context.kind && now.context.from === this.current.context.from
    if (!same) this.close()
  }
  private readonly onDocumentPointer = (event: Event) => {
    const target = event.target as Node
    if (this.menu && !this.menu.contains(target) && !this.host.root.contains(target)) this.close()
  }

  constructor(
    private readonly host: CompletionHost,
    private readonly source: CompletionSource = {},
    labels: Partial<CompletionLabels> = {},
  ) {
    this.labels = { ...DEFAULT_COMPLETION_LABELS, ...labels }
    host.root.addEventListener('focusout', this.onFocusOut)
    this.offOutside = [
      listenOutside(host.root, 'document', 'selectionchange', this.onSelectionChange),
      listenOutside(host.root, 'document', 'mousedown', this.onDocumentPointer, true),
      listenOutside(host.root, 'document', 'scroll', this.onScroll, true),
    ]
  }

  destroy(): void {
    this.destroyed = true
    this.close()
    this.host.root.removeEventListener('focusout', this.onFocusOut)
    for (const off of this.offOutside) off()
  }

  isOpen(): boolean {
    return this.menu !== null
  }

  /** Los ítems que muestra el menú (para pruebas e integración). */
  getItems(): CompletionItem[] {
    return [...this.items]
  }

  getActiveIndex(): number {
    return this.activeIndex
  }

  close(): void {
    this.request++
    this.current = null
    this.items = []
    this.activeIndex = 0
    this.menu?.remove()
    this.menu = null
  }

  /** Tras cada tecleo de texto: detecta el contexto y (re)abre el menú. */
  onTextInput(): void {
    this.open(false)
  }

  /** Busca qué sugerir donde está el cursor. `explicit`: se pidió a mano. */
  open(explicit = true): void {
    if (this.destroyed) return
    const active = this.detect(explicit)
    if (!active) {
      this.close()
      return
    }
    this.current = active
    void this.fill(active)
  }

  /** `true` = tecla consumida (el editor no debe hacer nada más con ella). */
  handleKey(e: KeyboardEvent): boolean {
    if (!this.menu || e.isComposing) return false
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey
    switch (e.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        if (!plain) return false
        this.setActive(this.activeIndex + (e.key === 'ArrowDown' ? 1 : -1))
        break
      case 'Enter':
      case 'Tab':
        if (!plain || e.shiftKey) return false
        this.apply(this.activeIndex)
        break
      case 'Escape':
        this.close()
        break
      default:
        return false
    }
    e.preventDefault()
    return true
  }

  private detect(explicit = false): Active | null {
    const caret = this.host.getCaret()
    if (!caret) return null
    const lines = this.host.getLines()
    const text = lines[caret.line]
    if (text === undefined) return null
    const context = detectCompletion(text, caret.offset, { inCode: inCodeBlock(lines, caret.line), explicit })
    // El menú `/` ofrece bloques: donde no caben, la barra es texto.
    if (!context || (context.kind === 'slash' && this.host.takesBlocks?.() === false)) return null
    return { line: caret.line, context }
  }

  private async fill(active: Active): Promise<void> {
    const token = ++this.request
    const { context, line } = active
    const lines = this.host.getLines()
    const local = this.localItems(context, lines, line)
    const pending = this.remoteItems(context)
    if (!pending) {
      this.show(local)
      return
    }
    if (local.length) this.show(local)
    let remote: CompletionItem[] = []
    try {
      remote = await pending
    } catch {
      remote = []
    }
    if (token !== this.request || this.destroyed) return
    this.show(this.merge(local, remote, context.query))
  }

  private localItems(context: CompletionContext, lines: string[], line: number): CompletionItem[] {
    switch (context.kind) {
      case 'slash': {
        const commands = this.source.commands?.()
        if (commands === null) return []
        const own = slashItems(context, lines, line, this.labels)
        const extra = fuzzyFilter(commands ?? [], context.query, (command) => command.title, MAX_COMMANDS)
        return [...own, ...extra.map(({ title, detail, run }) => ({ label: title, detail, apply: '', onApply: run }))]
      }
      case 'color':
        return [
          { label: this.labels.colorNone, apply: '' },
          ...(Object.keys(COLOR_SYMBOLS) as HighlightColor[]).map((color) => ({ label: `${COLOR_SYMBOLS[color]} ${this.labels[color]}`, apply: COLOR_SYMBOLS[color] })),
        ]
      case 'footnote':
        return fuzzyFilter(footnoteDefinitions(lines), context.query, (item) => item.id, MAX_ITEMS).map((item) => ({
          label: item.id,
          detail: item.text.length > 60 ? `${item.text.slice(0, 60)}…` : item.text || undefined,
          apply: `${item.id}${context.suffix}`,
        }))
      case 'heading':
        if (context.note || context.everywhere) return []
        return fuzzyFilter(documentHeadings(lines), context.query, (item) => item.text, MAX_ITEMS).map((item) => ({
          label: item.text,
          detail: `H${item.level}`,
          apply: `${item.text}${context.suffix}`,
        }))
      case 'tag': {
        // Sin la etiqueta que se está escribiendo, que si no se sugiere a sí misma.
        const scan = lines.slice()
        scan[line] = scan[line].slice(0, context.from - 1) + scan[line].slice(context.to)
        return fuzzyFilter(documentTags(scan), context.query, (tag) => tag, MAX_ITEMS).map((tag) => ({ label: `#${tag}`, apply: tag }))
      }
      case 'alias':
        return fuzzyFilter(aliasCandidates(context.note, context.target, lines), context.query, (alias) => alias, MAX_ITEMS).map((alias) => ({
          label: alias,
          apply: `${alias}${context.suffix}`,
        }))
      case 'block':
        if (context.note || context.everywhere) return []
        return fuzzyFilter(documentBlocks(lines, line), context.query, (block) => (block.id ? [block.text, block.id] : block.text), MAX_ITEMS).map(
          (block) => this.blockItem(context, block, lines),
        )
      case 'note':
        return []
    }
  }

  /**
   * Ítem de un bloque. Sin id, se genera uno: el enlace queda `nota#^id` y
   * `onApply` escribe ` ^id` al final del bloque (si sigue igual que al sugerirlo).
   */
  private blockItem(context: BlockContext, block: CompletionBlock, lines: string[]): CompletionItem {
    const label = block.text.length > MAX_BLOCK_LABEL ? `${block.text.slice(0, MAX_BLOCK_LABEL)}…` : block.text
    const id = block.id ?? newBlockId(existingBlockIds(lines))
    const detail = [block.path, block.id && `^${block.id}`].filter(Boolean).join(' · ') || undefined
    const tail = `#^${id}${context.suffix}`
    const item: CompletionItem = {
      label,
      detail,
      apply: block.link === undefined ? `${context.note}${tail}` : resolved(block.link, (link) => `${link}${tail}`),
    }
    if (block.id) return item
    const { line } = block
    const note = context.everywhere ? block.path : context.note
    if (line !== undefined && lines[line] !== undefined) {
      const expected = lines[line]
      item.onApply = () => this.appendBlockId(line, expected, id, block.separate)
    } else if (note && this.source.addBlockId) {
      item.onApply = () => void Promise.resolve(this.source.addBlockId!(note, block, id)).catch(() => undefined)
    }
    return item
  }

  private appendBlockId(line: number, expected: string, id: string, separate = false): void {
    const lines = this.host.getLines()
    const current = lines[line]
    if (current !== expected) return
    const offset = separate ? current.length : current.trimEnd().length
    const text = separate ? `\n\n^${id}${(lines[line + 1] ?? '').trim() ? '\n' : ''}` : ` ^${id}`
    if (this.host.insertText) {
      this.host.insertText(line, offset, text)
      return
    }
    const caret = this.host.getCaret()
    this.host.replaceInLine(line, offset, current.length, text, text.length)
    if (caret) this.host.replaceInLine(caret.line, caret.offset, caret.offset, '', 0)
  }

  private remoteItems(context: CompletionContext): Promise<CompletionItem[]> | null {
    const { source } = this
    if (context.kind === 'note' && source.notes) {
      return source.notes(context.query).then((notes) =>
        notes.map((note): CompletionItem => {
          const { title, path, link = title, alias, markdown } = note
          if (markdown !== undefined) return { label: title, detail: path, apply: markdown, whole: true }
          return { label: title, detail: path, apply: resolved(link, (target) => `${target}${alias && context.suffix ? `|${title}` : ''}${context.suffix}`) }
        }),
      )
    }
    if (context.kind === 'heading' && context.everywhere) {
      return source.allHeadings?.(context.query).then((headings) =>
        headings.map(({ heading, level, path, link }) => ({
          label: heading,
          detail: [path, level && `H${level}`].filter(Boolean).join(' · ') || undefined,
          apply: resolved(link, (target) => `${target}#${heading}${context.suffix}`),
        })),
      ) ?? null
    }
    if (context.kind === 'block' && context.everywhere) {
      const lines = this.host.getLines()
      return source.allBlocks?.(context.query).then((blocks) => blocks.map((block) => this.blockItem(context, block, lines))) ?? null
    }
    if (context.kind === 'heading' && context.note && source.headings) {
      return source.headings(context.note, context.query).then((headings) =>
        headings.map((heading) => ({ label: heading, apply: `${heading}${context.suffix}` })),
      )
    }
    if (context.kind === 'alias' && context.note && source.aliases) {
      return source.aliases(context.note).then((aliases) => aliases.map((alias) => ({ label: alias, apply: `${alias}${context.suffix}` })))
    }
    if (context.kind === 'block' && context.note && source.blocks) {
      const lines = this.host.getLines()
      return source.blocks(context.note, context.query).then((blocks) => blocks.map((block) => this.blockItem(context, block, lines)))
    }
    if (context.kind === 'tag' && source.tags) {
      return source.tags(context.query).then((tags) =>
        tags.map((tag) => tag.replace(/^#/, '')).map((tag) => ({ label: `#${tag}`, apply: tag })),
      )
    }
    return null
  }

  /**
   * Junta lo local con lo de la app sin repetir. La app ya filtra a su manera:
   * lo suyo que no encaja con el filtro difuso se conserva, pero detrás.
   */
  private merge(local: CompletionItem[], remote: CompletionItem[], query: string): CompletionItem[] {
    // Solo hay de la app: ya viene en su orden.
    if (!local.length) return remote.slice(0, MAX_ITEMS)
    const seen = new Set(local.map((item) => item.apply))
    const fresh = remote.filter((item) => !seen.has(item.apply) && (seen.add(item.apply), true))
    const ranked = fuzzyFilter([...local, ...fresh], query, (item) => item.label, Infinity)
    const kept = new Set(ranked)
    return [...ranked, ...fresh.filter((item) => !kept.has(item))].slice(0, MAX_ITEMS)
  }

  // ---------------------------------------------------------------------------
  // Menú
  // ---------------------------------------------------------------------------

  private show(items: CompletionItem[]): void {
    if (!items.length) {
      this.menu?.remove()
      this.menu = null
      this.items = []
      return
    }
    this.items = items
    this.activeIndex = 0
    const menu = this.menu ?? this.createMenu()
    menu.replaceChildren(...this.items.map((item, index) => this.renderItem(item, index)))
    this.position(menu)
    this.setActive(0)
  }

  private createMenu(): HTMLElement {
    const menu = document.createElement('div')
    menu.className = 'veloxmd-completion'
    menu.setAttribute('role', 'listbox')
    // Que el clic no robe el foco al editor (si no, se cerraría antes de aplicar).
    menu.addEventListener('mousedown', (event) => event.preventDefault())
    this.host.wrapper.appendChild(menu)
    raiseMenu(menu)
    this.menu = menu
    return menu
  }

  private renderItem(item: CompletionItem, index: number): HTMLElement {
    const el = document.createElement('div')
    el.className = 'veloxmd-completion-item'
    el.setAttribute('role', 'option')
    const label = document.createElement('span')
    label.className = 'veloxmd-completion-label'
    label.textContent = item.label
    el.appendChild(label)
    if (item.detail) {
      const detail = document.createElement('span')
      detail.className = 'veloxmd-completion-detail'
      detail.textContent = item.detail
      el.appendChild(detail)
    }
    el.addEventListener('mousemove', () => {
      if (this.activeIndex !== index) this.setActive(index)
    })
    el.addEventListener('click', () => this.apply(index))
    return el
  }

  /** El menú va con el cursor, no con la página. */
  private onScroll = (event: Event): void => {
    if (this.menu && event.target !== this.menu) this.position(this.menu)
  }

  private position(menu: HTMLElement): void {
    const caret = this.host.caretRect()
    if (!caret) return
    menu.style.left = `${caret.left}px`
    menu.style.top = `${caret.bottom + MENU_GAP}px`
    // Si no cabe debajo del cursor, encima.
    const height = menu.offsetHeight
    if (height && caret.bottom + MENU_GAP + height > winOf(this.host.root).innerHeight && caret.top - MENU_GAP - height >= 0) {
      menu.style.top = `${caret.top - MENU_GAP - height}px`
    }
  }

  private setActive(index: number): void {
    if (!this.menu || !this.items.length) return
    const count = this.items.length
    this.activeIndex = ((index % count) + count) % count
    const children = this.menu.children
    for (let i = 0; i < children.length; i++) {
      const selected = i === this.activeIndex
      children[i].classList.toggle('is-active', selected)
      children[i].setAttribute('aria-selected', String(selected))
    }
    ;(children[this.activeIndex] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' })
  }

  private apply(index: number): void {
    const item = this.items[index]
    const active = this.current
    if (!item || !active) return
    this.close()
    const { line, context } = active
    const before = this.host.getLines()[line]
    const text = typeof item.apply === 'string' ? item.apply : item.apply()
    if (typeof text === 'string') {
      this.write(item, line, context, text)
      return
    }
    // La app aún lo está averiguando: si mientras tanto la línea cambió, no se toca.
    void text.then((value) => {
      if (!this.destroyed && this.host.getLines()[line] === before) this.write(item, line, context, value)
    }).catch(() => undefined)
  }

  private write(item: CompletionItem, line: number, context: CompletionContext, text: string): void {
    let { from, to } = context
    if (item.whole) {
      const current = this.host.getLines()[line]
      from = Math.max(0, current.lastIndexOf('[[', from))
      // Con `|texto]]` detrás, el resto del enlace también se va.
      const rest = /^[^[\]\n]*\]\]/.exec(current.slice(to))
      if (context.kind === 'note' && context.suffix === '' && rest) to += rest[0].length
    }
    this.host.replaceInLine(line, from, to, text, item.cursor ?? text.length)
    item.onApply?.()
  }
}

type Pending = string | (() => string | Promise<string>)

/** `make(valor)`, ahora o cuando la app dé el valor. */
function resolved(value: Pending, make: (value: string) => string): CompletionItem['apply'] {
  if (typeof value === 'string') return make(value)
  return () => {
    const result = value()
    return typeof result === 'string' ? make(result) : result.then(make)
  }
}

/** Título de una nota a partir de su enlace: sin carpetas ni extensión. */
function noteTitle(note: string): string {
  return (note.split('/').pop() ?? note).replace(/\.md$/i, '')
}

/** Lo que se puede poner tras `|` sin preguntar a la app. */
function aliasCandidates(note: string, target: string, lines: string[]): string[] {
  const out = new Set<string>()
  if (note) out.add(noteTitle(note))
  else documentAliases(lines).forEach((alias) => out.add(alias))
  const hash = target.indexOf('#')
  const heading = hash === -1 ? '' : target.slice(hash + 1).trim()
  if (heading && !heading.startsWith('^')) out.add(heading)
  return [...out].filter(Boolean)
}

function existingBlockIds(lines: string[]): string[] {
  const ids: string[] = []
  for (const line of lines) {
    const match = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(line)
    if (match) ids.push(match[1])
  }
  return ids
}
