// =============================================================================
// Extended Block Parser — CommonMark + GFM + Obsidian, línea a línea
//
// Cada línea de la nota da un `LiveLine` cuyos segmentos suman su texto exacto.
// El contexto que cruza líneas (vallas, propiedades, citas, listas, párrafos)
// se lleva en el recorrido.
// =============================================================================

import type { BlockTypePlus, CalloutMeta, LiveLine, LiveSegment } from './types.js'
import { parseCallout } from './features/callouts/model.js'
import { highlightLine, languageName, type CodeState } from './features/code/index.js'
import { createTableParseState, isTableBlockType, parseTableDocumentLine } from './features/tables/index.js'
import { lineDiff } from './history.js'
import { inlineSegments, paragraphSegments, useReferences } from './inline-cache.js'

const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/
const FRONTMATTER_END = /^(?:---|\.\.\.)\s*$/
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/
const SETEXT = /^\s{0,3}(=+|-{3,})\s*$/
const HEADING = /^(\s{0,3}(#{1,6})[ \t]+)(.*)$/
const QUOTE = /^(\s{0,3}(?:>[ \t]?)+)(.*)$/
const TASK = /^(\s*)((?:[-*+]|\d{1,9}[.)])[ \t]+)\[([^\]\s]| )\]([ \t]+|$)(.*)$/
const BULLET = /^(\s*)([-*+][ \t]+)(.*)$/
const ORDERED = /^(\s*)(\d{1,9}[.)][ \t]+)(.*)$/
const FOOTNOTE = /^(\[\^)([^\]\s]+)(\]:\s*)(.*)$/
const REFERENCE = /^(\s{0,3}\[)([^\]^][^\]]*)(\]:\s*)(\S.*)$/
const HTML_BLOCK = /^\s{0,3}<\/?(?:address|article|aside|audio|base|blockquote|body|canvas|center|col|colgroup|dd|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|nav|ol|optgroup|option|p|picture|pre|script|section|source|style|svg|table|tbody|td|textarea|tfoot|th|thead|title|tr|ul|video)(?:\s|\/?>|$)/i
/** Tras un párrafo, cuatro espacios son su continuación; tras esto, código. */
const BEFORE_INDENTED_CODE: ReadonlySet<LiveLine['blockType']> = new Set(['empty', 'code-indented', 'heading', 'alt-heading-marker', 'horizontal-rule', 'code-block-close', 'frontmatter-close'] as const)

/** Columnas que ocupa una sangría (un tabulador llega a la siguiente múltiplo de 4). */
export function indentColumns(whitespace: string): number {
  let columns = 0
  for (const ch of whitespace) columns += ch === '\t' ? 4 - (columns % 4) : 1
  return columns
}

/** Lo que se sabe de una línea de texto antes de analizar su contenido. */
interface TextLine {
  line: LiveLine
  /** Segmentos anteriores al contenido. */
  prefix: LiveSegment[]
  content: string
  /** Con qué se puede juntar: solo el mismo párrafo sigue en la línea siguiente. */
  joins: 'paragraph' | 'quote' | 'open' | 'none'
}

export function parseLiveDocumentPlus(rawLines: string[]): LiveLine[] {
  useReferences(definedReferences(rawLines))
  const parser = new BlockParser(rawLines)
  parser.run()
  return parser.result
}

/**
 * El análisis de una nota que se edita: en cada cambio solo rehace los bloques
 * que toca y aprovecha el resto. Da siempre lo mismo que `parseLiveDocumentPlus`.
 */
export class DocumentParser {
  private lines: string[] = []
  private result: LiveLine[] = []
  private checkpoints: Checkpoint[] = []
  private unclosed: number[] = []
  private references: ReadonlySet<string> = new Set()

  parse(lines: string[]): LiveLine[] {
    const diff = lineDiff(this.lines, lines)
    if (!diff && this.result.length === lines.length) return this.result
    const { at, removed, inserted } = diff ?? { at: 0, removed: this.lines, inserted: lines }
    const touchesReferences = removed.some(definesReference) || inserted.some(definesReference)
    const references = touchesReferences ? definedReferences(lines) : this.references
    const reusable = this.result.length > 0 && sameSet(references, this.references)
    this.references = reusable ? this.references : references
    useReferences(this.references)

    // Lo de antes de un punto limpio no depende de lo que venga detrás, salvo que quedara algo sin cerrar.
    let from = 0
    if (reusable) {
      from = Math.min(at, this.unclosed[0] ?? Infinity)
      while (from > 0 && this.checkpoints[from] === undefined) from--
    }
    const parser = new BlockParser(lines, from, this.result.slice(0, from), this.checkpoints.slice(0, from), this.checkpoints[from])
    const shift = lines.length - this.lines.length
    const changedEnd = at + inserted.length
    const end = parser.run(reusable ? (i, checkpoint) => i >= changedEnd && this.checkpoints[i - shift] === checkpoint : undefined)
    if (end < lines.length) {
      for (let i = end - shift; i < this.result.length; i++) {
        parser.result.push(this.result[i])
        parser.checkpoints.push(this.checkpoints[i])
      }
      for (const line of this.unclosed) if (line >= end - shift) parser.unclosed.push(line + shift)
    }
    this.lines = lines
    this.result = parser.result
    this.checkpoints = parser.checkpoints
    this.unclosed = parser.unclosed
    return this.result
  }
}

/** Estado de la lista abierta al empezar una línea tras otra en blanco; `undefined` si ahí no se puede retomar. */
type Checkpoint = number | undefined

const definesReference = (raw: string) => raw.includes(']:')

function definedReferences(lines: readonly string[]): Set<string> {
  const found = new Set<string>()
  for (const raw of lines) {
    if (!definesReference(raw)) continue
    const match = REFERENCE.exec(raw)
    if (match) found.add(match[2].trim().toLowerCase())
  }
  return found
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a === b) return true
  if (a.size !== b.size) return false
  for (const value of a) if (!b.has(value)) return false
  return true
}

class BlockParser {
  /** Dónde se abrió algo (`$$`, `%%`, `<!--`, `---`) que no se cierra: lo que se escriba detrás puede cerrarlo. */
  readonly unclosed: number[] = []
  private readonly pending: TextLine[] = []
  private tableState = createTableParseState()
  /** Columna del texto del elemento de lista abierto, o `-1` si no hay lista. */
  private listColumn = -1
  /** Sangría, en columnas, del último elemento de lista. */
  private listIndent = 0
  private quote: { callout: CalloutMeta | null; fence: { mark: string; lang?: string; state: CodeState | null } | null } | null = null

  constructor(
    private readonly lines: string[],
    private readonly from = 0,
    readonly result: LiveLine[] = [],
    readonly checkpoints: Checkpoint[] = [],
    checkpoint?: Checkpoint,
  ) {
    if (checkpoint !== undefined) {
      this.listColumn = Math.floor(checkpoint / 4096) - 1
      this.listIndent = checkpoint % 4096
    }
  }

  /** Analiza desde `from` hasta el final, o hasta el primer punto limpio en que `settled` diga que lo demás no cambia. */
  run(settled?: (line: number, checkpoint: Checkpoint) => boolean): number {
    const { lines } = this
    let i = this.from === 0 ? this.frontmatter() : this.from
    while (i < lines.length) {
      // Tras una línea en blanco no queda nada abierto más que la lista.
      const clean = i > 0 && this.pending.length === 0 && this.result[i - 1].blockType === 'empty'
      const checkpoint = clean ? (this.listColumn + 1) * 4096 + this.listIndent : undefined
      if (clean && i > this.from && settled?.(i, checkpoint)) {
        this.checkpoints.length = i
        return i
      }
      this.checkpoints[i] = checkpoint
      i = this.block(i)
    }
    this.flush()
    this.checkpoints.length = lines.length
    return lines.length
  }

  private push(line: LiveLine): void {
    this.flush()
    this.result.push(line)
  }

  private block(i: number): number {
    const { lines } = this
    const raw = lines[i]
    const trimmed = raw.trimStart()
    const first = trimmed[0]

    if (first === undefined) {
      this.push({ raw, blockType: 'empty', segments: [] })
      this.quote = null
      return i + 1
    }
    if (first === '>' && QUOTE.test(raw)) return this.quoteLine(i)
    this.quote = null

    if (first === '`' || first === '~') {
      const fence = FENCE.exec(raw)
      if (fence && !(first === '`' && fence[3].includes('`'))) return this.fence(i, fence[2], fence[3].trim())
    }
    if (first === '$' && trimmed.startsWith('$$')) {
      const next = this.mathBlock(i)
      if (next !== i) return next
    }
    if (first === '%' && trimmed.startsWith('%%') || raw.includes('%%')) {
      const next = this.comment(i)
      if (next !== i) return next
    }
    if (first === '<') {
      const next = this.html(i, trimmed)
      if (next !== i) return next
    }

    // Table syntax is owned by features/tables; this parser only preserves block order.
    // Una tabla son líneas seguidas: tras un bloque de código o un desplegable empieza otra.
    const previous = this.pending.length === 0 ? this.result[i - 1] : undefined
    if (this.tableState.inTable && !(previous && isTableBlockType(previous.blockType))) this.tableState = createTableParseState()
    const table = parseTableDocumentLine(raw, lines[i + 1], this.tableState)
    this.tableState = table.state
    if (table.line) {
      this.push(table.line)
      return i + 1
    }

    // Título subrayado (`===` o `---`): solo si la línea de antes es un párrafo de una línea.
    if ((first === '=' || first === '-') && this.setext(raw)) return i + 1

    if (RULE.test(raw)) {
      this.push({ raw, blockType: 'horizontal-rule', segments: [{ text: raw, kind: 'syntax' }] })
      this.endList(0)
      return i + 1
    }

    if (this.isIndentedCode(i, raw)) {
      this.push({ raw, blockType: 'code-indented', segments: [{ text: raw, kind: 'code' }] })
      return i + 1
    }

    this.text(raw)
    return i + 1
  }

  // ---------------------------------------------------------------------------
  // Texto: títulos, listas, tareas, notas al pie, párrafos
  // ---------------------------------------------------------------------------

  private text(raw: string): void {
    const heading = HEADING.exec(raw)
    if (heading) {
      this.endList(0)
      this.open({ raw, blockType: 'heading', blockLevel: heading[2].length, segments: [] }, [{ text: heading[1], kind: 'syntax' }], heading[3], 'none')
      return
    }
    const item = listItem(raw)
    if (item) {
      this.listColumn = item.column
      this.listIndent = item.indent
      this.open({ raw, blockType: item.blockType, blockLevel: item.level, indent: item.indent, segments: [] }, item.prefix, item.content, 'open')
      return
    }
    const footnote = FOOTNOTE.exec(raw)
    if (footnote) {
      this.endList(0)
      this.open({ raw, blockType: 'footnote-def', segments: [] }, [
        { text: footnote[1], kind: 'syntax' },
        { text: footnote[2], kind: 'footnote-label' },
        { text: footnote[3], kind: 'syntax' },
      ], footnote[4], 'open')
      return
    }
    const reference = REFERENCE.exec(raw)
    if (reference) {
      // Todo a la vista: sin sus corchetes no se sabría qué define.
      this.push({
        raw, blockType: 'paragraph',
        segments: [
          { text: reference[1], kind: 'text' },
          { text: reference[2], kind: 'ref-link-label' },
          { text: reference[3], kind: 'text' },
          { text: reference[4], kind: 'link-url' },
        ],
      })
      return
    }
    const indent = /^\s*/.exec(raw)![0]
    const columns = indentColumns(indent)
    if (this.pending.length === 0) this.endList(columns)
    if (indent && this.listColumn >= 0 && columns >= Math.min(this.listColumn, 2)) {
      // Sigue el texto de un elemento de lista: se alinea con él.
      this.open({ raw, blockType: 'paragraph', indent: this.listIndent, segments: [] }, [{ text: indent, kind: 'list-indent' }], raw.slice(indent.length), 'paragraph')
      return
    }
    this.open({ raw, blockType: 'paragraph', segments: [] }, [], raw, 'paragraph')
  }

  /** Un texto menos sangrado que la lista, tras una línea en blanco, la termina. */
  private endList(columns: number): void {
    if (this.listColumn >= 0 && columns < Math.min(this.listColumn, 2)) this.listColumn = -1
  }

  private isIndentedCode(i: number, raw: string): boolean {
    if (raw[0] !== ' ' && raw[0] !== '\t') return false
    const columns = indentColumns(/^\s*/.exec(raw)![0])
    if (columns < 4 || this.pending.length > 0) return false
    const previous = this.result[i - 1]
    if (previous && !BEFORE_INDENTED_CODE.has(previous.blockType)) return false
    return this.listColumn < 0 || columns >= this.listColumn + 4
  }

  private setext(raw: string): boolean {
    const match = SETEXT.exec(raw)
    const heading = this.pending[this.pending.length - 1]
    if (!match || !heading || heading.joins !== 'paragraph' || heading.line.blockType !== 'paragraph' || this.pending.length !== 1) return false
    if (match[1][0] === '=' && match[1].length < 3) return false
    heading.line.blockType = 'alt-heading'
    heading.line.blockLevel = match[1][0] === '=' ? 1 : 2
    this.push({ raw, blockType: 'alt-heading-marker', segments: [{ text: raw, kind: 'syntax' }] })
    return true
  }

  // ---------------------------------------------------------------------------
  // Párrafos: un formato puede cruzar de una línea a la siguiente
  // ---------------------------------------------------------------------------

  private open(line: LiveLine, prefix: LiveSegment[], content: string, joins: TextLine['joins']): void {
    const last = this.pending[this.pending.length - 1]
    const continues = last !== undefined && (joins === 'paragraph' ? last.joins === 'paragraph' || last.joins === 'open'
      : joins === 'quote' && last.joins === 'quote' && last.line.blockLevel === line.blockLevel)
    if (!continues) this.flush()
    this.pending.push({ line, prefix, content, joins })
  }

  private flush(): void {
    const { pending } = this
    if (pending.length === 0) return
    const contents = pending.length === 1
      ? paragraphSegments(pending[0].content)
      : paragraphSegments(pending.map((entry) => entry.content).join('\n'))
    pending.forEach((entry, index) => {
      entry.line.segments = entry.prefix.length > 0 ? [...entry.prefix, ...contents[index]] : contents[index]
      this.result.push(entry.line)
    })
    pending.length = 0
  }

  // ---------------------------------------------------------------------------
  // Citas y avisos
  // ---------------------------------------------------------------------------

  private quoteLine(i: number): number {
    const raw = this.lines[i]
    const [, prefix, content] = QUOTE.exec(raw)!
    const depth = prefix.split('>').length - 1
    const mark: LiveSegment = { text: prefix, kind: 'syntax' }
    const line: LiveLine = { raw, blockType: 'blockquote', blockLevel: depth, segments: [] }
    const quote = this.quote ?? { callout: null, fence: null }
    const opening = this.quote === null
    this.quote = quote

    const header = opening ? parseCallout(content) : null
    if (header) {
      const title = content.slice(header.length)
      quote.callout = { type: header.type, role: 'title', fold: header.fold, ...(title.trim() ? {} : { untitled: true }) }
      line.callout = quote.callout
      this.open(line, [mark, { text: content.slice(0, header.length), kind: 'callout-type' }], title, 'none')
      return i + 1
    }
    if (quote.callout) line.callout = { type: quote.callout.type, role: 'body', fold: quote.callout.fold }

    const fence = FENCE.exec(content)
    if (quote.fence) {
      if (fence && fence[2].startsWith(quote.fence.mark) && !fence[3].trim()) {
        quote.fence = null
        line.inner = { blockType: 'code-block-close' }
        line.segments = [mark, { text: content, kind: 'syntax' }]
      } else {
        const code = highlightLine(content, quote.fence.lang, quote.fence.state)
        quote.fence.state = code.state
        line.inner = { blockType: 'code-block-line', lang: quote.fence.lang }
        line.segments = [mark, ...code.segments]
      }
      this.push(line)
      return i + 1
    }
    if (fence && !(fence[2][0] === '`' && fence[3].includes('`'))) {
      const lang = fence[3].trim() || undefined
      quote.fence = { mark: fence[2], lang, state: null }
      line.inner = { blockType: 'code-block-open', lang }
      line.segments = [mark, ...fenceSegments(content, fence[2], fence[3])]
      this.push(line)
      return i + 1
    }
    if (!content.trim()) {
      line.segments = content ? [mark, { text: content, kind: 'text' }] : [mark]
      this.push(line)
      return i + 1
    }
    if (RULE.test(content)) {
      line.inner = { blockType: 'horizontal-rule' }
      line.segments = [mark, { text: content, kind: 'syntax' }]
      this.push(line)
      return i + 1
    }
    const heading = HEADING.exec(content)
    if (heading) {
      line.inner = { blockType: 'heading', blockLevel: heading[2].length }
      this.open(line, [mark, { text: heading[1], kind: 'syntax' }], heading[3], 'none')
      return i + 1
    }
    const item = listItem(content)
    if (item) {
      line.inner = { blockType: item.blockType, blockLevel: item.level }
      line.indent = item.indent
      this.open(line, [mark, ...item.prefix], item.content, 'quote')
      return i + 1
    }
    this.open(line, [mark], content, 'quote')
    return i + 1
  }

  // ---------------------------------------------------------------------------
  // Bloques de varias líneas
  // ---------------------------------------------------------------------------

  private fence(start: number, mark: string, info: string): number {
    const { lines } = this
    const lang = info || undefined
    this.push({ raw: lines[start], blockType: 'code-block-open', segments: fenceSegments(lines[start], mark, info), lang })
    let state: CodeState | null = null
    let i = start + 1
    for (; i < lines.length; i++) {
      const raw = lines[i]
      const close = FENCE.exec(raw)
      if (close && close[2].startsWith(mark) && !close[3].trim()) {
        this.push({ raw, blockType: 'code-block-close', segments: [{ text: raw, kind: 'syntax' }], ...(lang ? { lang } : {}) })
        return i + 1
      }
      const code = highlightLine(raw, lang, state)
      state = code.state
      this.push({ raw, blockType: 'code-block-line', segments: code.segments, ...(lang ? { lang } : {}) })
    }
    return i
  }

  /** `$$` … `$$` en varias líneas. En una sola (`$$x$$`) es texto con fórmula. */
  private mathBlock(start: number): number {
    const { lines } = this
    const opening = lines[start]
    const at = opening.indexOf('$$')
    if (opening.indexOf('$$', at + 2) !== -1) return start
    let end = start + 1
    while (end < lines.length && !lines[end].includes('$$')) end++
    // Sin cierre todavía no es un bloque: el resto de la nota no se vuelve fórmula mientras se escribe.
    if (end >= lines.length) {
      this.unclosed.push(start)
      return start
    }
    const code = (text: string): LiveSegment[] => text ? [{ text, kind: 'code' }] : []
    this.push({ raw: opening, blockType: 'code-block-open', segments: [{ text: opening.slice(0, at + 2), kind: 'syntax' }, ...code(opening.slice(at + 2))], lang: 'math' })
    for (let i = start + 1; i < end; i++) this.push({ raw: lines[i], blockType: 'code-block-line', segments: code(lines[i]), lang: 'math' })
    const closing = lines[end]
    const closeAt = closing.indexOf('$$')
    this.push({ raw: closing, blockType: 'code-block-close', segments: [...code(closing.slice(0, closeAt)), { text: closing.slice(closeAt), kind: 'syntax' }], lang: 'math' })
    return end + 1
  }

  /** `%%` que se abre en una línea y se cierra en otra. Los de una sola línea son texto. */
  private comment(start: number): number {
    const { lines } = this
    const raw = lines[start]
    const openAt = unclosedComment(raw)
    if (openAt === -1) return start
    let end = start + 1
    while (end < lines.length && !lines[end].includes('%%')) end++
    if (end >= lines.length) {
      this.unclosed.push(start)
      return start
    }
    const comment = (text: string): LiveSegment[] => text ? [{ text, kind: 'comment' }] : []
    this.push({ raw, blockType: 'comment-line', segments: [...(openAt > 0 ? inlineSegments(raw.slice(0, openAt)) : []), ...comment(raw.slice(openAt))] })
    for (let i = start + 1; i < end; i++) this.push({ raw: lines[i], blockType: 'comment-line', segments: comment(lines[i]) })
    const closeAt = lines[end].indexOf('%%') + 2
    const rest = lines[end].slice(closeAt)
    this.push({ raw: lines[end], blockType: 'comment-line', segments: [...comment(lines[end].slice(0, closeAt)), ...(rest ? inlineSegments(rest) : [])] })
    return end + 1
  }

  private html(start: number, trimmed: string): number {
    const { lines } = this
    const raw = lines[start]
    if (trimmed === '<details>' || trimmed.startsWith('<details ')) {
      this.push({ raw, blockType: 'details-open', segments: [{ text: raw, kind: 'html-tag' }] })
      return start + 1
    }
    if (trimmed.trimEnd() === '</details>') {
      this.push({ raw, blockType: 'details-close', segments: [{ text: raw, kind: 'html-tag' }] })
      return start + 1
    }
    if (trimmed.startsWith('<summary>')) {
      const match = /^(\s*<summary>)(.*?)(<\/summary>\s*)$/.exec(raw)
      this.push({
        raw, blockType: 'details-summary',
        segments: match
          ? [{ text: match[1], kind: 'html-tag' }, ...(match[2] ? inlineSegments(match[2]) : []), { text: match[3], kind: 'html-tag' }]
          : [{ text: raw, kind: 'html-tag' }],
      })
      return start + 1
    }
    if (trimmed.startsWith('<!--')) {
      let end = start
      while (end < lines.length && !lines[end].includes('-->', end === start ? raw.indexOf('<!--') + 4 : 0)) end++
      if (end >= lines.length) {
        this.unclosed.push(start)
        return start
      }
      if (end === start && raw.slice(raw.indexOf('-->') + 3).trim()) return start
      for (let i = start; i <= end; i++) this.push({ raw: lines[i], blockType: 'html-comment', segments: lines[i] ? [{ text: lines[i], kind: 'comment' }] : [] })
      return end + 1
    }
    if (HTML_BLOCK.test(raw)) {
      let end = start
      while (end + 1 < lines.length && lines[end + 1].trim() !== '' && !/^\s*<\/?details/.test(lines[end + 1])) end++
      for (let i = start; i <= end; i++) this.push({ raw: lines[i], blockType: 'html-block', segments: highlightLine(lines[i], 'html', null).segments })
      return end + 1
    }
    return start
  }

  // ---------------------------------------------------------------------------
  // Propiedades (frontmatter) y definiciones de enlaces
  // ---------------------------------------------------------------------------

  private frontmatter(): number {
    const { lines } = this
    if (lines.length < 2 || lines[0].trimEnd() !== '---') return 0
    let end = 1
    while (end < lines.length && !FRONTMATTER_END.test(lines[end])) end++
    if (end >= lines.length) {
      this.unclosed.push(0)
      return 0
    }
    this.push({ raw: lines[0], blockType: 'frontmatter-open', segments: [{ text: lines[0], kind: 'syntax' }] })
    for (let i = 1; i < end; i++) this.push({ raw: lines[i], blockType: 'frontmatter-line', segments: propertySegments(lines[i]) })
    this.push({ raw: lines[end], blockType: 'frontmatter-close', segments: [{ text: lines[end], kind: 'syntax' }] })
    return end + 1
  }
}

// -----------------------------------------------------------------------------
// Piezas
// -----------------------------------------------------------------------------

interface ListItem {
  blockType: BlockTypePlus
  level: number
  indent: number
  /** Columna donde empieza su texto. */
  column: number
  prefix: LiveSegment[]
  content: string
}

function listItem(raw: string): ListItem | null {
  const task = TASK.exec(raw)
  const match = task ?? BULLET.exec(raw) ?? ORDERED.exec(raw)
  if (!match) return null
  const indent = indentColumns(match[1])
  const ordered = /\d/.test(match[2])
  const prefix: LiveSegment[] = []
  if (match[1]) prefix.push({ text: match[1], kind: 'list-indent' })
  if (task && !ordered) {
    prefix.push({ text: `${task[2]}[`, kind: 'syntax' })
  } else {
    prefix.push({ text: match[2], kind: 'list-marker' })
    if (task) prefix.push({ text: '[', kind: 'syntax' })
  }
  if (task) prefix.push({ text: task[3], kind: 'task-checkbox' }, { text: `]${task[4]}`, kind: 'syntax' })
  return {
    blockType: task ? 'task-list' : ordered ? 'ordered-list' : 'unordered-list',
    level: Math.floor(indent / 2),
    indent,
    column: indent + match[2].length,
    prefix,
    content: task ? task[5] : match[3],
  }
}

/** La valla y, aparte, el nombre del lenguaje: es lo que se sigue viendo al dibujar el bloque. */
function fenceSegments(raw: string, mark: string, info: string): LiveSegment[] {
  const at = raw.indexOf(mark) + mark.length
  const name = languageName(info)
  const nameAt = name ? raw.toLowerCase().indexOf(name, at) : -1
  if (nameAt === -1) return [{ text: raw, kind: 'syntax' }]
  const segments: LiveSegment[] = [{ text: raw.slice(0, nameAt), kind: 'syntax' }, { text: raw.slice(nameAt, nameAt + name.length), kind: 'code-lang' }]
  if (nameAt + name.length < raw.length) segments.push({ text: raw.slice(nameAt + name.length), kind: 'syntax' })
  return segments
}

/** Columna de un `%%` sin cerrar en la línea (fuera de código), o `-1`. */
function unclosedComment(raw: string): number {
  let open = -1
  for (let i = 0; i < raw.length; i++) {
    if (open === -1 && raw[i] === '`') {
      const close = raw.indexOf('`', i + 1)
      if (close !== -1) i = close
    } else if (raw[i] === '%' && raw[i + 1] === '%') {
      open = open === -1 ? i : -1
      i++
    }
  }
  return open
}

const LINK_LIKE = /\[\[|https?:\/\/|\]\(/

function propertyValue(text: string): LiveSegment[] {
  if (!text) return []
  const quoted = /^(["'])(.*)\1(\s*)$/.exec(text)
  if (quoted) {
    return [
      { text: quoted[1], kind: 'syntax' },
      ...(quoted[2] ? (LINK_LIKE.test(quoted[2]) ? inlineSegments(quoted[2]) : [{ text: quoted[2], kind: 'property-value' } as LiveSegment]) : []),
      { text: quoted[1] + quoted[3], kind: 'syntax' },
    ]
  }
  return LINK_LIKE.test(text) ? inlineSegments(text) : [{ text, kind: 'property-value' }]
}

/** Una línea del YAML de las propiedades: `clave: valor`, `- elemento`, `[a, b]` o un comentario. */
function propertySegments(raw: string): LiveSegment[] {
  if (!raw) return []
  if (/^\s*#/.test(raw)) return [{ text: raw, kind: 'comment' }]
  const item = /^(\s*-\s+)(.*)$/.exec(raw)
  if (item) return [{ text: item[1], kind: 'syntax' }, ...propertyValue(item[2])]
  const pair = /^([^:#\s][^:]*)(:\s*)(.*)$/.exec(raw)
  if (!pair) return propertyValue(raw)
  const segments: LiveSegment[] = [{ text: pair[1], kind: 'property-key' }, { text: pair[2], kind: 'syntax' }]
  const list = /^(\[\s*)(.*?)(\s*\]\s*)$/.exec(pair[3])
  if (!list || pair[3].startsWith('[[')) return [...segments, ...propertyValue(pair[3])]
  segments.push({ text: list[1], kind: 'syntax' })
  const parts = list[2].split(/(\s*,\s*)/)
  parts.forEach((part, index) => {
    if (part) segments.push(...(index % 2 ? [{ text: part, kind: 'syntax' } as LiveSegment] : propertyValue(part)))
  })
  segments.push({ text: list[3], kind: 'syntax' })
  return segments
}
