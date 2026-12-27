// =============================================================================
// Contexto de autocompletado — puro, sin DOM.
//
// Dada una línea y la columna del cursor, decide qué se está escribiendo:
//   [[nota          → notas            (kind 'note')
//   [[nota#título   → encabezados      (kind 'heading'; `[[#` = el propio documento)
//   [[nota|texto    → alias / título   (kind 'alias')
//   [[nota^texto    → bloques          (kind 'block'; también `[[nota#^`, `[[^` = el propio documento)
//   [^id            → notas al pie     (kind 'footnote')
//   /comando        → menú de comandos (kind 'slash', al inicio o tras espacio)
//   #etiqueta       → etiquetas        (kind 'tag')
//   ==              → color del resaltado (kind 'color', recién abierto)
//   [[##texto       → encabezados de toda la bóveda (kind 'heading', `everywhere`)
//   [[^^texto       → bloques de toda la bóveda     (kind 'block', `everywhere`)
// Nunca dispara dentro de código en línea, bloques de código, `$$` ni frontmatter.
// También aquí: lo que se extrae del documento (encabezados, etiquetas, notas al
// pie) y el filtrado difuso.
// =============================================================================

interface ContextBase {
  /** Inicio y fin (exclusivo) de lo que sustituirá el ítem elegido. */
  from: number
  to: number
  /** Lo escrito entre el disparador y el cursor. */
  query: string
}

export interface NoteContext extends ContextBase {
  kind: 'note'
  embed: boolean
  /** Lo que hay que añadir tras el ítem para cerrar el enlace (`]]` o nada). */
  suffix: string
}

export interface HeadingContext extends ContextBase {
  kind: 'heading'
  embed: boolean
  /** Nota del enlace; `''` = el documento abierto. */
  note: string
  /** `[[##`: se busca en todas las notas. */
  everywhere?: boolean
  suffix: string
}

export interface AliasContext extends ContextBase {
  kind: 'alias'
  /** Nota del enlace (sin `#encabezado`); `''` = el documento abierto. */
  note: string
  /** El destino completo antes de `|` (con `#encabezado` si lo hay). */
  target: string
  suffix: string
}

export interface BlockContext extends ContextBase {
  kind: 'block'
  embed: boolean
  /** Nota del enlace; `''` = el documento abierto. */
  note: string
  /** `[[^^`: se busca en todas las notas. */
  everywhere?: boolean
  suffix: string
}

export interface FootnoteContext extends ContextBase {
  kind: 'footnote'
  suffix: string
}

export interface SlashContext extends ContextBase {
  kind: 'slash'
  /** Antes de la barra solo hay sangría: un comando de bloque cabe sin salto. */
  atLineStart: boolean
}

export interface TagContext extends ContextBase {
  kind: 'tag'
}

export interface ColorContext extends ContextBase {
  kind: 'color'
}

export type CompletionContext =
  | NoteContext
  | HeadingContext
  | AliasContext
  | BlockContext
  | FootnoteContext
  | SlashContext
  | TagContext
  | ColorContext

export interface DetectOptions {
  /** La línea está en un bloque de código (si no se pasa, solo se mira el código en línea). */
  inCode?: boolean
  /** Pedidas a mano (Ctrl+Espacio): también con solo `#`. */
  explicit?: boolean
}

const TAG_CHAR = /[^\s#!"$%&'()*+,.:;<=>?@^`{|}~[\]\\]/u
const TAG_BEFORE = new RegExp(`(^|[\\s(])#(${TAG_CHAR.source}*)$`, 'u')
const TAG_REST = new RegExp(`^${TAG_CHAR.source}*`, 'u')
const TAG_ANYWHERE = new RegExp(`(^|[\\s(])#(${TAG_CHAR.source}+)`, 'gu')

/** Contexto de autocompletado en `column` de `text`, o `null`. */
export function detectCompletion(text: string, column: number, options: DetectOptions = {}): CompletionContext | null {
  if (options.inCode || column < 0 || column > text.length) return null
  if (inInlineCode(text, column)) return null
  const before = text.slice(0, column)
  const after = text.slice(column)
  if (/\[\[[^[\]\n]*\|[^[\]\n]*$/.test(before)) return aliasContext(before, after, column)
  return wikilinkContext(before, after, column) ?? footnoteContext(before, after, column) ?? colorContext(before, after, column) ?? slashContext(before, column) ?? tagContext(before, after, column, options.explicit)
}

/** `[[Nota|texto`: el texto visible; se sugieren el título y los alias de la nota. */
function aliasContext(before: string, after: string, column: number): AliasContext | null {
  const match = /\[\[([^[\]|\n]*)\|([^[\]|\n]*)$/.exec(before)
  if (!match) return null
  const target = match[1]
  const hash = target.indexOf('#')
  const rest = /^[^[\]|\n]*/.exec(after)![0]
  const closed = after.slice(rest.length).startsWith(']]')
  return {
    kind: 'alias',
    from: column - match[2].length,
    to: closed ? column + rest.length + 2 : column,
    query: match[2],
    note: (hash === -1 ? target : target.slice(0, hash)).trim(),
    target,
    suffix: ']]',
  }
}

/**
 * Bloques: `[[Nota^texto`, `[[Nota#^texto` y, del documento abierto, `[[^texto`
 * y `[[#^texto`.
 */
function blockParts(query: string): { note: string; query: string } | null {
  const hash = query.indexOf('#')
  if (hash !== -1) {
    const sub = query.slice(hash + 1)
    return sub.startsWith('^') ? { note: query.slice(0, hash), query: sub.slice(1) } : null
  }
  const caret = query.lastIndexOf('^')
  return caret === -1 ? null : { note: query.slice(0, caret), query: query.slice(caret + 1) }
}

function wikilinkContext(before: string, after: string, column: number): NoteContext | HeadingContext | BlockContext | null {
  const match = /(!?)\[\[([^[\]|\n]*)$/.exec(before)
  if (!match) return null
  const embed = match[1] === '!'
  const query = match[2]
  const rest = /^[^[\]|\n]*/.exec(after)![0]
  const tail = after.slice(rest.length)
  let to = column
  let suffix = ']]'
  if (tail.startsWith(']]')) {
    to = column + rest.length + 2
  } else if (tail.startsWith('|')) {
    to = column + rest.length
    suffix = ''
  }
  const start = column - query.length
  if (query.startsWith('##')) return { kind: 'heading', from: start, to, query: query.slice(2), note: '', everywhere: true, embed, suffix }
  if (query.startsWith('^^')) return { kind: 'block', from: start, to, query: query.slice(2), note: '', everywhere: true, embed, suffix }
  if (query.includes('^')) {
    const parts = blockParts(query)
    if (!parts) return null
    return { kind: 'block', from: column - query.length, to, query: parts.query, note: parts.note.trim(), embed, suffix }
  }
  const hash = query.indexOf('#')
  if (hash === -1) return { kind: 'note', from: column - query.length, to, query, embed, suffix }
  return {
    kind: 'heading',
    from: column - query.length + hash + 1,
    to,
    query: query.slice(hash + 1),
    note: query.slice(0, hash).trim(),
    embed,
    suffix,
  }
}

function footnoteContext(before: string, after: string, column: number): FootnoteContext | null {
  const match = /(?:^|[^[\]])\[\^([^\]\s]*)$/.exec(before)
  if (!match) return null
  const rest = /^[^\]\s]*/.exec(after)![0]
  const closed = after.charAt(rest.length) === ']'
  return {
    kind: 'footnote',
    from: column - match[1].length,
    to: closed ? column + rest.length + 1 : column,
    query: match[1],
    suffix: ']',
  }
}

/** `==` recién escrito que abre un resaltado: se ofrece su color. */
function colorContext(before: string, after: string, column: number): ColorContext | null {
  if (!before.endsWith('==') || before.endsWith('===') || after.startsWith('===')) return null
  // Con los pares cerrados, estos `==` cierran en vez de abrir.
  if ((before.match(/==/g) ?? []).length % 2 === 0) return null
  // Ya tiene texto (o color) detrás: se está volviendo sobre un resaltado hecho.
  if (after !== '' && !after.startsWith('==') && !/^\s/.test(after)) return null
  return { kind: 'color', from: column, to: column, query: '' }
}

function slashContext(before: string, column: number): SlashContext | null {
  const match = /(^|\s)\/([^\s/]*)$/.exec(before)
  if (!match) return null
  const from = column - match[2].length - 1
  return { kind: 'slash', from, to: column, query: match[2], atLineStart: before.slice(0, from).trim() === '' }
}

function tagContext(before: string, after: string, column: number, explicit = false): TagContext | null {
  const match = TAG_BEFORE.exec(before)
  // `#` solo (o `# `) es un encabezado a medio escribir, no una etiqueta.
  if (!match || (!match[2] && !explicit)) return null
  const rest = TAG_REST.exec(after)![0]
  return { kind: 'tag', from: column - match[2].length, to: column + rest.length, query: match[2] }
}

// -----------------------------------------------------------------------------
// Código
// -----------------------------------------------------------------------------

/**
 * ¿Está `column` dentro de un tramo de código en línea? Un tramo abierto y sin
 * cerrar también cuenta (se está escribiendo código).
 */
export function inInlineCode(text: string, column: number): boolean {
  let i = 0
  while (i < text.length && i < column) {
    if (text[i] !== '`' || (i > 0 && text[i - 1] === '\\')) {
      i++
      continue
    }
    let n = 1
    while (text[i + n] === '`') n++
    const close = closingRun(text, i + n, n)
    if (close === -1) return column > i
    if (column > i && column < close + n) return true
    i = close + n
  }
  return false
}

function closingRun(text: string, start: number, length: number): number {
  for (let j = start; j < text.length; j++) {
    if (text[j] !== '`') continue
    let n = 1
    while (text[j + n] === '`') n++
    if (n === length) return j
    j += n - 1
  }
  return -1
}

/** Líneas que no son prosa: frontmatter, bloques de código con vallas y `$$`. */
export function codeLines(lines: string[], upTo = lines.length - 1): Set<number> {
  const skipped = new Set<number>()
  const last = Math.min(upTo, lines.length - 1)
  let start = 0
  if (lines[0]?.trimEnd() === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (/^(---|\.\.\.)\s*$/.test(lines[i])) {
        for (let j = 0; j <= i; j++) skipped.add(j)
        start = i + 1
        break
      }
    }
  }
  let fence: { char: string; length: number } | null = null
  for (let i = start; i <= last; i++) {
    const line = lines[i]
    if (fence === null) {
      const open = /^\s{0,3}(`{3,}|~{3,}|\$\$)/.exec(line)
      if (!open) continue
      skipped.add(i)
      const trimmed = line.trim()
      // `$$x$$` en una sola línea abre y cierra a la vez.
      if (open[1] === '$$' && trimmed.length > 2 && trimmed.endsWith('$$')) continue
      fence = { char: open[1][0], length: open[1].length }
      continue
    }
    skipped.add(i)
    const close = /^\s{0,3}(`{3,}|~{3,}|\$\$)\s*$/.exec(line)
    if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null
  }
  return skipped
}

/** ¿La línea `index` es frontmatter o está en un bloque de código / fórmula? */
export function inCodeBlock(lines: string[], index: number): boolean {
  return codeLines(lines, index).has(index)
}

function withoutInlineCode(text: string): string {
  return text.replace(/(`+)[^`]*?\1/g, (span) => ' '.repeat(span.length))
}

// -----------------------------------------------------------------------------
// Lo que se saca del documento
// -----------------------------------------------------------------------------

export interface DocumentHeading {
  text: string
  level: number
}

/** Encabezados ATX del documento, en orden. */
export function documentHeadings(lines: string[]): DocumentHeading[] {
  const skipped = codeLines(lines)
  const out: DocumentHeading[] = []
  lines.forEach((line, index) => {
    if (skipped.has(index)) return
    const match = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line)
    if (match && match[2]) out.push({ text: match[2], level: match[1].length })
  })
  return out
}

/** Etiquetas (`#etiqueta`, sin la almohadilla) del documento, sin repetir. */
export function documentTags(lines: string[]): string[] {
  const skipped = codeLines(lines)
  const seen = new Set<string>()
  lines.forEach((line, index) => {
    if (skipped.has(index)) return
    for (const match of withoutInlineCode(line).matchAll(TAG_ANYWHERE)) {
      // Como en Obsidian, `#123` no es una etiqueta.
      if (!/^\d+$/.test(match[2])) seen.add(match[2])
    }
  })
  return [...seen]
}

export interface FootnoteDefinition {
  id: string
  text: string
}

/** Notas al pie definidas (`[^id]: texto`), en orden y sin repetir. */
export function footnoteDefinitions(lines: string[]): FootnoteDefinition[] {
  const skipped = codeLines(lines)
  const seen = new Set<string>()
  const out: FootnoteDefinition[] = []
  lines.forEach((line, index) => {
    if (skipped.has(index)) return
    const match = /^\[\^([^\]\s]+)\]:[ \t]?(.*)$/.exec(line)
    if (!match || seen.has(match[1])) return
    seen.add(match[1])
    out.push({ id: match[1], text: match[2] })
  })
  return out
}

/** El siguiente id numérico libre para una nota al pie. */
export function nextFootnoteId(lines: string[]): string {
  let max = 0
  for (const line of lines) {
    for (const match of line.matchAll(/\[\^(\d+)\]/g)) max = Math.max(max, Number(match[1]))
  }
  return String(max + 1)
}

/**
 * Alias del frontmatter (`aliases:` o `alias:`, en línea `[a, b]` / `a` o
 * como lista `- a`), sin comillas ni repetir.
 */
export function documentAliases(lines: string[]): string[] {
  if (lines[0]?.trimEnd() !== '---') return []
  const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line))
  if (end === -1) return []
  const unquote = (value: string) => value.trim().replace(/^(['"])(.*)\1$/, '$2').trim()
  const out = new Set<string>()
  for (let i = 1; i < end; i++) {
    const key = /^alias(?:es)?:[ \t]*(.*)$/.exec(lines[i])
    if (!key) continue
    const inline = key[1].trim()
    if (inline) {
      const items = inline.startsWith('[') ? inline.replace(/^\[|\]$/g, '').split(',') : [inline]
      for (const item of items) if (unquote(item)) out.add(unquote(item))
      continue
    }
    for (let j = i + 1; j < end; j++) {
      const item = /^\s*-[ \t]+(.*)$/.exec(lines[j])
      if (!item) break
      if (unquote(item[1])) out.add(unquote(item[1]))
    }
  }
  return [...out]
}

export interface DocumentBlock {
  /** Texto del bloque, sin marcador de lista, `>` ni ` ^id`. */
  text: string
  /** Id existente (`^id` al final), si lo tiene. */
  id?: string
  /** Última línea del bloque: donde va (o está) su ` ^id`. */
  line: number
  /** El id va en una línea propia, tras una en blanco (citas, tablas, código, encabezados). */
  separate?: boolean
}

const BLOCK_ID = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/
const LIST_MARK = /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/

const ID_LINE = /^\s*\^([A-Za-z0-9-]+)\s*$/

type BlockKind = 'para' | 'item' | 'heading' | 'quote' | 'table' | 'code'

function blockKind(line: string, code: boolean): BlockKind {
  if (code) return 'code'
  if (/^ {0,3}#{1,6}(\s|$)/.test(line)) return 'heading'
  if (/^\s*\|/.test(line)) return 'table'
  if (LIST_MARK.test(line)) return 'item'
  return /^\s{0,3}>/.test(line) ? 'quote' : 'para'
}

/** Lo que se lee de una línea, sin su marca. */
function blockText(line: string, kind: BlockKind): string {
  switch (kind) {
    case 'code': return /^\s{0,3}(`{3,}|~{3,}|\$\$)/.test(line) ? '' : line.trim()
    case 'heading': return line.replace(/^\s*#{1,6}\s*/, '').replace(/\s+#+\s*$/, '')
    case 'table': return /^[\s|:-]+$/.test(line) ? '' : line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()).join(' ')
    case 'item': return line.replace(LIST_MARK, '')
    case 'quote': return line.replace(/^\s{0,3}>[ \t]?/, '')
    case 'para': return line.trim()
  }
}

/**
 * Bloques enlazables del documento, como Obsidian: cada párrafo (sus líneas
 * seguidas), elemento de lista, cita, tabla, bloque de código o encabezado.
 * Fuera quedan las propiedades y la línea `skip` (la que se está escribiendo).
 */
export function documentBlocks(lines: string[], skip = -1): DocumentBlock[] {
  const code = codeLines(lines)
  const start = frontmatterEnd(lines)
  const out: DocumentBlock[] = []
  let open: { kind: BlockKind; parts: string[]; line: number } | null = null
  const flush = () => {
    if (!open) return
    const { kind, parts, line } = open
    open = null
    const raw = parts.filter(Boolean).join(' ')
    const id = kind === 'code' ? null : BLOCK_ID.exec(raw)
    const text = (id ? raw.slice(0, id.index) : raw).trim()
    if (!text) return
    const separate = kind !== 'para' && kind !== 'item'
    out.push({ text, ...(id && { id: id[1] }), line, ...(separate && { separate }) })
  }
  for (let index = start; index < lines.length; index++) {
    const line = lines[index]
    const inCode = code.has(index)
    const id = inCode ? null : ID_LINE.exec(line)
    if (id || index === skip || (!inCode && line.trim() === '')) {
      flush()
      // Un `^id` solo en su línea es del bloque de encima.
      const last = out[out.length - 1]
      if (id && last && !last.id && lines.slice(last.line + 1, index).every((between) => between.trim() === '')) last.id = id[1]
      continue
    }
    const kind = blockKind(line, inCode)
    // Un elemento o un encabezado empieza siempre de nuevo; tras una valla cerrada, otra también.
    if (open && (open.kind !== kind || kind === 'item' || kind === 'heading' || (inCode && closesFence(lines, code, index - 1)))) flush()
    if (open) {
      open.parts.push(blockText(line, kind))
      open.line = index
    } else {
      open = { kind, parts: [blockText(line, kind)], line: index }
    }
  }
  flush()
  return out
}

/** Primera línea tras las propiedades. */
function frontmatterEnd(lines: string[]): number {
  if (lines[0]?.trimEnd() !== '---') return 0
  const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line))
  return end === -1 ? 0 : end + 1
}

/** ¿`index` cierra un bloque de código? (sus vallas, contadas desde que empezó, son pares). */
function closesFence(lines: string[], code: Set<number>, index: number): boolean {
  if (!/^\s{0,3}(`{3,}|~{3,}|\$\$)\s*$/.test(lines[index])) return false
  let fences = 0
  for (let i = index; i >= 0 && code.has(i); i--) if (/^\s{0,3}(`{3,}|~{3,}|\$\$)/.test(lines[i])) fences++
  return fences % 2 === 0
}

/** Seis cifras hexadecimales al azar (como Obsidian), sin chocar con `taken`. */
export function newBlockId(taken: Iterable<string> = [], random: () => number = Math.random): string {
  const used = new Set(taken)
  let id = ''
  for (let attempt = 0; attempt < 100; attempt++) {
    id = ''
    for (let i = 0; i < 6; i++) id += Math.floor(random() * 16).toString(16)
    if (!used.has(id)) return id
  }
  let n = 1
  while (used.has(`${id}-${n}`)) n++
  return `${id}-${n}`
}

// -----------------------------------------------------------------------------
// Filtrado difuso
// -----------------------------------------------------------------------------

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * Puntuación de `query` contra `label` (más alta = mejor), o `null` si no es
 * subsecuencia. Prefijo > inicio de palabra > subcadena > subsecuencia.
 */
export function fuzzyScore(label: string, query: string): number | null {
  const q = fold(query)
  if (!q) return 0
  const l = fold(label)
  if (l.startsWith(q)) return 1000 - l.length
  const at = l.indexOf(q)
  if (at !== -1) return (/[\s\-_/.]/.test(l[at - 1] ?? '') ? 800 : 600) - at - l.length / 100
  let score = 0
  let li = 0
  let previous = -2
  for (const char of q) {
    const found = l.indexOf(char, li)
    if (found === -1) return null
    score += found === previous + 1 ? 10 : 1
    if (found === 0 || /[\s\-_/.]/.test(l[found - 1])) score += 5
    previous = found
    li = found + 1
  }
  return score - l.length / 100
}

/** Filtra y ordena por coincidencia difusa; a igualdad, el orden original. */
export function fuzzyFilter<T>(items: T[], query: string, text: (item: T) => string | string[], limit = 20): T[] {
  const scored: Array<{ item: T; score: number; index: number }> = []
  items.forEach((item, index) => {
    const texts = text(item)
    let best: number | null = null
    for (const candidate of Array.isArray(texts) ? texts : [texts]) {
      const score = fuzzyScore(candidate, query)
      if (score !== null && (best === null || score > best)) best = score
    }
    if (best !== null) scored.push({ item, score: best, index })
  })
  scored.sort((a, b) => b.score - a.score || a.index - b.index)
  return scored.slice(0, limit).map((entry) => entry.item)
}
