// =============================================================================
// Comandos de edición — funciones puras, sin DOM.
//
// Los comandos de Obsidian y el teclado básico de CodeMirror, sin dependencias:
// - líneas: borrar, duplicar, seleccionar, línea en blanco debajo, Inicio
//   inteligente;
// - formato en línea que se quita si ya está puesto y que, sin selección,
//   actúa sobre la palabra del cursor;
// - párrafo: encabezados, citas, viñetas, números (renumerados), tareas;
// - insertar: enlace, callout, tabla, nota al pie, regla, comentario;
// - listas: mover un elemento con sus hijos y renumerar.
// Cada comando recibe `TextState` y devuelve `TextEdit | null`.
// =============================================================================

import { applyEdit, inFencedCode, LINE_PREFIX, quoteDepth, splitQuote } from './rules.js'
import { COLOR_SYMBOLS, HIGHLIGHT_COLORS } from '../../inline-engine.js'
import { cellsOf } from '../tables/text/index.js'
import type { HighlightColor } from '../../types.js'
import type { TextChange, TextEdit, TextState } from './types.js'

// -----------------------------------------------------------------------------
// Utilidades
// -----------------------------------------------------------------------------

interface Line {
  index: number
  from: number
  to: number
  text: string
}

/** Todas las líneas con sus offsets. */
function linesOf(doc: string): Line[] {
  const out: Line[] = []
  let from = 0
  const parts = doc.split('\n')
  parts.forEach((text, index) => {
    out.push({ index, from, to: from + text.length, text })
    from += text.length + 1
  })
  return out
}

function lineIndexAt(lines: Line[], pos: number): number {
  let lo = 0
  let hi = lines.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (lines[mid].from <= pos) lo = mid
    else hi = mid - 1
  }
  return lo
}

function selFrom(state: TextState): number {
  return Math.min(state.anchor, state.head)
}
function selTo(state: TextState): number {
  return Math.max(state.anchor, state.head)
}
function isEmpty(state: TextState): boolean {
  return state.anchor === state.head
}

/** Líneas que toca la selección (una selección que acaba en el inicio de una línea no la incluye). */
function selectedLineRange(state: TextState, lines: Line[]): [number, number] {
  const first = lineIndexAt(lines, selFrom(state))
  let last = lineIndexAt(lines, selTo(state))
  if (!isEmpty(state) && last > first && lines[last].from === selTo(state)) last--
  return [first, last]
}

/** Posición `pos` del texto original tras `changes` (ordenados, sin solaparse). */
function mapPos(changes: TextChange[], pos: number, assoc: -1 | 1 = 1): number {
  const sorted = [...changes].sort((a, b) => a.from - b.from)
  let delta = 0
  for (const change of sorted) {
    if (change.to < pos || (change.to === pos && (change.from < pos || assoc > 0))) {
      delta += change.insert.length - (change.to - change.from)
    } else if (change.from < pos) {
      return change.from + delta + (assoc > 0 ? change.insert.length : 0)
    } else break
  }
  return pos + delta
}

function edit(changes: TextChange[], anchor: number, head = anchor): TextEdit {
  return { changes, anchor, head }
}

/** Cambio por líneas manteniendo la selección. */
function lineChanges(state: TextState, lines: Line[], changes: TextChange[]): TextEdit | null {
  if (!changes.length) return null
  let anchor = mapPos(changes, state.anchor)
  let head = mapPos(changes, state.head)
  if (isEmpty(state)) {
    // Cursor al inicio de una línea cambiada: queda detrás de lo insertado.
    const line = lines[lineIndexAt(lines, state.head)]
    const first = changes.find((change) => change.from === line.from)
    if (state.head === line.from && first) {
      const delta = first.insert.length - (first.to - first.from)
      anchor = head = mapPos(changes, line.from, -1) + Math.max(0, delta)
    }
  }
  return edit(changes, anchor, head)
}

/** Une dos ediciones sucesivas en una sola (un paso de deshacer). */
export function composeEdits(doc: string, first: TextEdit, second: TextEdit | null): TextEdit {
  if (!second || !second.changes.length) return first
  const middle = applyEdit(doc, first)
  return { changes: [changeBetween(doc, applyEdit(middle, second))], anchor: second.anchor, head: second.head }
}

/** El único cambio que lleva de `before` a `after`. */
export function changeBetween(before: string, after: string): TextChange {
  let from = 0
  while (from < before.length && from < after.length && before[from] === after[from]) from++
  let to = before.length
  let end = after.length
  while (to > from && end > from && before[to - 1] === after[end - 1]) {
    to--
    end--
  }
  return { from, to, insert: after.slice(from, end) }
}

type Prefix = [string, string, string | undefined, string | undefined, string | undefined, string | undefined, string | undefined]
function prefixOf(text: string): Prefix {
  return LINE_PREFIX.exec(text) as unknown as Prefix
}

const HEADING_PREFIX = /^([>\s]*)(#{1,6} )?/

// -----------------------------------------------------------------------------
// Bloque 1 — líneas (lo básico de un bloc de notas)
// -----------------------------------------------------------------------------

/** Borra las líneas de la selección (Ctrl+D). */
export function deleteLines(state: TextState): TextEdit | null {
  const lines = linesOf(state.doc)
  const [first, last] = selectedLineRange(state, lines)
  const column = isEmpty(state) ? state.head - lines[lineIndexAt(lines, state.head)].from : 0
  let from = lines[first].from
  let to = lines[last].to
  if (last < lines.length - 1) to += 1
  else if (first > 0) from -= 1
  if (from === to) return null
  const changes = [{ from, to, insert: '' }]
  const after = applyEdit(state.doc, edit(changes, 0))
  const rest = linesOf(after)
  const target = rest[Math.min(first, rest.length - 1)]
  const at = target.from + Math.min(column, target.text.length)
  return edit(changes, at)
}

/** Duplica las líneas de la selección hacia arriba (-1) o abajo (1) (Mayús+Alt+↑/↓). */
export function duplicateLines(state: TextState, direction: -1 | 1): TextEdit | null {
  const lines = linesOf(state.doc)
  const [first, last] = selectedLineRange(state, lines)
  const block = state.doc.slice(lines[first].from, lines[last].to)
  if (direction === 1) {
    const at = lines[last].to
    const shift = block.length + 1
    return edit([{ from: at, to: at, insert: `\n${block}` }], state.anchor + shift, state.head + shift)
  }
  const at = lines[first].from
  return edit([{ from: at, to: at, insert: `${block}\n` }], state.anchor, state.head)
}

/** Selecciona la línea entera (y la siguiente si ya lo estaba). */
export function selectLine(state: TextState): TextEdit | null {
  const lines = linesOf(state.doc)
  const [first, last] = selectedLineRange(state, lines)
  const from = lines[first].from
  const end = last < lines.length - 1 ? lines[last + 1].from : lines[last].to
  if (selFrom(state) === from && selTo(state) === end && last < lines.length - 1) {
    const next = last + 1 < lines.length - 1 ? lines[last + 2].from : lines[last + 1].to
    return edit([], from, next)
  }
  return edit([], from, end)
}

/** Línea en blanco debajo sin partir la actual (Ctrl+Enter). Arriba con `above`. */
export function insertBlankLine(state: TextState, above = false): TextEdit | null {
  const lines = linesOf(state.doc)
  const line = lines[lineIndexAt(lines, state.head)]
  const indent = /^[ \t]*/.exec(line.text)![0]
  if (above) {
    return edit([{ from: line.from, to: line.from, insert: `${indent}\n` }], line.from + indent.length)
  }
  return edit([{ from: line.to, to: line.to, insert: `\n${indent}` }], line.to + 1 + indent.length)
}

/**
 * Inicio inteligente: primero al principio del texto (tras sangría, `>` y el
 * marcador de lista o `#`); si ya está ahí, a la columna 0.
 */
export function smartHome(state: TextState, extend: boolean): TextEdit | null {
  const lines = linesOf(state.doc)
  const line = lines[lineIndexAt(lines, state.head)]
  const heading = HEADING_PREFIX.exec(line.text)!
  const skip = heading[2] ? heading[0].length : prefixOf(line.text)[0].length
  const textStart = line.from + skip
  const target = state.head === textStart ? line.from : textStart
  return edit([], extend ? state.anchor : target, target)
}

// -----------------------------------------------------------------------------
// Bloque 2 — formato en línea
// -----------------------------------------------------------------------------

export type InlineKind = 'bold' | 'italic' | 'strikethrough' | 'highlight' | 'code' | 'math' | 'comment' | 'underline'

const KINDS: Record<InlineKind, { open: string; close: string }> = {
  bold: { open: '**', close: '**' },
  italic: { open: '*', close: '*' },
  strikethrough: { open: '~~', close: '~~' },
  highlight: { open: '==', close: '==' },
  code: { open: '`', close: '`' },
  math: { open: '$', close: '$' },
  comment: { open: '%%', close: '%%' },
  underline: { open: '<u>', close: '</u>' },
}

interface Span {
  /** Color de un resaltado (`''` = sin color). */
  color?: HighlightColor | ''
  /** Inicio de la marca de apertura. */
  from: number
  /** Inicio del contenido. */
  open: number
  /** Fin del contenido. */
  close: number
  /** Fin de la marca de cierre. */
  to: number
}

/** ¿Hay una marca `mark` en `text[i]` (para `*` y `_`, sin otra igual pegada)? */
function markAt(text: string, i: number, mark: string, kind: InlineKind): boolean {
  if (!text.startsWith(mark, i)) return false
  if (kind === 'italic') {
    // `*` suelto: no forma parte de `**` (salvo el `***` de negrita+cursiva).
    const before = text[i - 1]
    const after = text[i + 1]
    if (after === '*' && text[i + 2] !== '*') return false
    if (before === '*' && text[i - 2] !== '*') return false
  }
  if (kind === 'bold' && text[i + 2] === '*' && text[i - 1] === '*') return false
  return true
}

/** Tramos de este formato en una línea (offsets de la línea). */
function spansIn(text: string, kind: InlineKind): Span[] {
  const { open, close } = KINDS[kind]
  const colorAt = (at: number): HighlightColor | '' => (kind === 'highlight' && HIGHLIGHT_COLORS[text.slice(at, at + 2)]) || ''
  const spans: Span[] = []
  let i = 0
  while (i < text.length) {
    // El código en línea no se mira por dentro (salvo que se busque código).
    if (kind !== 'code' && text[i] === '`') {
      const end = text.indexOf('`', i + 1)
      if (end !== -1) {
        i = end + 1
        continue
      }
    }
    if (markAt(text, i, open, kind)) {
      let j = i + open.length
      let found = -1
      while (j <= text.length - close.length) {
        if (markAt(text, j, close, kind)) {
          found = j
          break
        }
        j++
      }
      if (found !== -1) {
        const color = colorAt(i + open.length)
        const inner = i + open.length + (color ? 2 : 0)
        spans.push({ from: i, open: Math.min(inner, found), close: found, to: found + close.length, color })
        i = found + close.length
        continue
      }
    }
    i++
  }
  return spans
}

/** Tramo del formato que contiene `[from, to]` dentro de la línea. */
function enclosingSpan(text: string, kind: InlineKind, from: number, to: number): Span | null {
  for (const span of spansIn(text, kind)) {
    if (span.open <= from && to <= span.close) return span
    if (span.from <= from && to <= span.to && from !== to) return span
    if (from === to && span.from < from && from < span.to) return span
  }
  return null
}

/** Inicio del contenido de una línea: tras sangría, `>`, marcador o `#`. */
function contentStart(text: string): number {
  const heading = HEADING_PREFIX.exec(text)!
  return heading[2] ? heading[0].length : prefixOf(text)[0].length
}

const WORD = /[\p{L}\p{N}_'’-]/u

/** Palabra bajo `pos` en la línea (offsets de la línea), o `null`. */
function wordAt(text: string, pos: number): { from: number; to: number } | null {
  let from = pos
  let to = pos
  while (from > 0 && WORD.test(text[from - 1])) from--
  while (to < text.length && WORD.test(text[to])) to++
  while (from < to && /['’-]/.test(text[from])) from++
  while (to > from && /['’-]/.test(text[to - 1])) to--
  return from < to ? { from, to } : null
}

/**
 * Pone o quita un formato en línea (negrita, cursiva…). Sin selección actúa
 * sobre la palabra del cursor o deja las marcas con el cursor dentro; con
 * varias líneas, línea a línea sin tocar los prefijos; si ya lo tiene, lo quita.
 *
 * `color` solo vale para el resaltado: lo pone de ese color (`''` = sin color),
 * lo cambia si ya había otro y lo quita si ya era ese.
 */
export function toggleFormat(state: TextState, kind: InlineKind, color?: HighlightColor | ''): TextEdit | null {
  const { close } = KINDS[kind]
  const symbol = color ? COLOR_SYMBOLS[color] : ''
  const open = KINDS[kind].open + symbol
  const matches = (span: Span | null): boolean => span !== null && (color === undefined || span.color === color)
  const lines = linesOf(state.doc)

  if (isEmpty(state)) {
    const line = lines[lineIndexAt(lines, state.head)]
    const col = state.head - line.from
    const span = enclosingSpan(line.text, kind, col, col)
    if (span && !matches(span)) {
      const changes = [{ from: line.from + span.from + KINDS[kind].open.length, to: line.from + span.open, insert: symbol }]
      return edit(changes, mapPos(changes, state.head, 1))
    }
    if (span) {
      // Justo antes del cierre: el cursor sale del formato.
      if (col === span.close && kind !== 'comment') return edit([], line.from + span.to)
      const changes = [
        { from: line.from + span.from, to: line.from + span.open, insert: '' },
        { from: line.from + span.close, to: line.from + span.to, insert: '' },
      ]
      return edit(changes, mapPos(changes, state.head, 1))
    }
    const word = wordAt(line.text, col)
    if (word) {
      const changes = [
        { from: line.from + word.from, to: line.from + word.from, insert: open },
        { from: line.from + word.to, to: line.from + word.to, insert: close },
      ]
      return edit(changes, line.from + word.from + open.length, line.from + word.to + open.length)
    }
    return edit([{ from: state.head, to: state.head, insert: open + close }], state.head + open.length)
  }

  // Con selección: un tramo por línea, sin prefijos ni bloques de código.
  const from = selFrom(state)
  const to = selTo(state)
  const [first, last] = [lineIndexAt(lines, from), lineIndexAt(lines, to)]
  const texts = lines.map((l) => l.text)
  const parts: Array<{ line: Line; from: number; to: number }> = []
  for (let n = first; n <= last; n++) {
    const line = lines[n]
    if (first !== last && inFencedCode(texts, n)) continue
    let a = Math.max(line.from + contentStart(line.text), from) - line.from
    let b = Math.min(line.to, to) - line.from
    while (a < b && /\s/.test(line.text[a])) a++
    while (b > a && /\s/.test(line.text[b - 1])) b--
    if (a < b) parts.push({ line, from: a, to: b })
  }
  if (!parts.length) return null

  const active = parts.every((part) => matches(enclosingSpan(part.line.text, kind, part.from, part.to)))
  const changes: TextChange[] = []
  for (const part of parts) {
    const base = part.line.from
    if (active) {
      const span = enclosingSpan(part.line.text, kind, part.from, part.to)!
      changes.push({ from: base + span.from, to: base + span.open, insert: '' })
      changes.push({ from: base + span.close, to: base + span.to, insert: '' })
    } else {
      // Absorbe los tramos del mismo formato que toca.
      let a = part.from
      let b = part.to
      for (const span of spansIn(part.line.text, kind)) {
        if (span.to <= a || span.from >= b) continue
        changes.push({ from: base + span.from, to: base + span.open, insert: '' })
        changes.push({ from: base + span.close, to: base + span.to, insert: '' })
        a = Math.min(a, span.from)
        b = Math.max(b, span.to)
      }
      changes.push({ from: base + a, to: base + a, insert: open })
      changes.push({ from: base + b, to: base + b, insert: close })
    }
  }
  const innerFrom = parts[0].line.from + parts[0].from
  const lastPart = parts[parts.length - 1]
  const innerTo = lastPart.line.from + lastPart.to
  const a = mapPos(changes, innerFrom, 1)
  const b = Math.max(a, mapPos(changes, innerTo, -1))
  return state.head < state.anchor ? edit(changes, b, a) : edit(changes, a, b)
}

const INLINE_MARKS = /(\*\*|__|~~|==|%%|<\/?u>|<\/?mark>|(?<![\\\w])[*_](?=\S)|(?<=\S)[*_](?!\w)|`)/g

/** Quita todo el formato de lo seleccionado: marcas en línea y de línea (`#`, `>`, listas). */
export function clearFormatting(state: TextState): TextEdit | null {
  if (isEmpty(state)) return null
  const lines = linesOf(state.doc)
  const from = selFrom(state)
  const to = selTo(state)
  const [first, last] = [lineIndexAt(lines, from), lineIndexAt(lines, to)]
  const changes: TextChange[] = []
  for (let n = first; n <= last; n++) {
    const line = lines[n]
    const a = Math.max(line.from, from) - line.from
    const b = Math.min(line.to, to) - line.from
    // Marca de línea (si la selección empieza antes del texto).
    const start = contentStart(line.text)
    const lead = /^[ \t]*/.exec(line.text)![0].length
    if (a <= start && start > lead) changes.push({ from: line.from + lead, to: line.from + start, insert: '' })
    const segment = line.text.slice(Math.max(a, start), b)
    const offset = line.from + Math.max(a, start)
    INLINE_MARKS.lastIndex = 0
    for (let m = INLINE_MARKS.exec(segment); m; m = INLINE_MARKS.exec(segment)) {
      changes.push({ from: offset + m.index, to: offset + m.index + m[0].length, insert: '' })
    }
  }
  if (!changes.length) return null
  return edit(changes, mapPos(changes, state.anchor), mapPos(changes, state.head))
}

// -----------------------------------------------------------------------------
// Bloque 2 — párrafo
// -----------------------------------------------------------------------------

/** Líneas destino; con varias, las vacías se saltan (salvo `keepBlank`). */
function targetLines(state: TextState, lines: Line[], keepBlank = false): Line[] {
  const [first, last] = selectedLineRange(state, lines)
  const picked = lines.slice(first, last + 1)
  if (keepBlank || picked.length === 1) return picked
  return picked.filter((line) => line.text.trim() !== '')
}

/** Pone el nivel de encabezado (0 lo quita). Si ya es ese nivel, lo quita. */
export function setHeading(state: TextState, level: number): TextEdit | null {
  const lines = linesOf(state.doc)
  const targets = targetLines(state, lines)
  const prefix = level === 0 ? '' : `${'#'.repeat(level)} `
  const all = targets.every((line) => (HEADING_PREFIX.exec(line.text)![2] ?? '') === prefix)
  const wanted = all ? '' : prefix
  const changes: TextChange[] = []
  for (const line of targets) {
    const match = HEADING_PREFIX.exec(line.text)!
    const from = line.from + match[1].length
    const current = match[2] ?? ''
    if (current !== wanted) changes.push({ from, to: from + current.length, insert: wanted })
  }
  return lineChanges(state, lines, changes)
}

function quoteLength(text: string): number {
  const match = /^\s{0,3}>(\s*)/.exec(text)
  if (!match) return 0
  const base = match[0].length - match[1].length
  let rest = match[1]
  while (rest.startsWith('    ')) rest = rest.slice(4)
  return rest.startsWith(' ') ? base + 1 : base
}

/** Cita: si alguna línea no lo es, se citan esas; si todas lo son, se quita. */
export function toggleBlockquote(state: TextState): TextEdit | null {
  const lines = linesOf(state.doc)
  const targets = targetLines(state, lines, true)
  const lengths = targets.map((line) => quoteLength(line.text))
  const add = lengths.some((length) => length === 0)
  const changes: TextChange[] = []
  targets.forEach((line, i) => {
    if (add && lengths[i] === 0) changes.push({ from: line.from, to: line.from, insert: '> ' })
    else if (!add) changes.push({ from: line.from, to: line.from + lengths[i], insert: '' })
  })
  return lineChanges(state, lines, changes)
}

/** Viñetas: se ponen si alguna línea no es una viñeta simple; si no, se quitan. */
export function toggleBulletList(state: TextState): TextEdit | null {
  const lines = linesOf(state.doc)
  const targets = targetLines(state, lines).map((line) => ({ line, match: prefixOf(line.text) }))
  const add = targets.some(({ match }) => !match[3] || match[4] || match[6])
  const changes: TextChange[] = []
  for (const { line, match } of targets) {
    const insert = match[1] + (add ? '- ' : '')
    if (insert !== match[0]) changes.push({ from: line.from, to: line.from + match[0].length, insert })
  }
  return lineChanges(state, lines, changes)
}

/** Lista numerada: se pone (numerando en orden por nivel) si alguna línea no tiene número; si no, se quita. */
export function toggleNumberList(state: TextState): TextEdit | null {
  const lines = linesOf(state.doc)
  const targets = targetLines(state, lines).map((line) => ({ line, match: prefixOf(line.text) }))
  const add = targets.some(({ match }) => !match[4])
  const counters = new Map<string, number>()
  const changes: TextChange[] = []
  for (const { line, match } of targets) {
    const indent = match[1]
    let insert = indent
    if (add) {
      for (const key of [...counters.keys()]) if (key.length > indent.length) counters.delete(key)
      const number = (counters.get(indent) ?? 0) + 1
      counters.set(indent, number)
      insert += `${number}. `
    }
    if (insert !== match[0]) changes.push({ from: line.from, to: line.from + match[0].length, insert })
  }
  return lineChanges(state, lines, changes)
}

/**
 * Tareas. Estado común: 0 = alguna sin lista (solo con `cycle`), 1 = alguna
 * sin casilla, 2 = alguna sin marcar, 3 = todas marcadas.
 * - Sin `cycle`: 1 → `[ ]`, 2 → `[x]`, 3 → `[ ]`.
 * - Con `cycle` (Ctrl+L): 0 → viñeta, 1 → `[ ]`, 2 → `[x]`, 3 → viñeta sin casilla.
 */
export function toggleCheckList(state: TextState, cycle = false): TextEdit | null {
  const lines = linesOf(state.doc)
  const targets = targetLines(state, lines).map((line) => ({ line, match: prefixOf(line.text) }))
  let status = 3
  for (const { match } of targets) {
    if (status > 2 && match[6] === ' ') status = 2
    if (status > 1 && !match[6]) status = 1
    if (cycle && status > 0 && !match[3]) status = 0
  }
  const changes: TextChange[] = []
  for (const { line, match } of targets) {
    const marker = match[1] + (match[3] || '- ')
    let insert = marker
    if (status === 1) insert = marker + (match[6] ? `[${match[6]}] ` : '[ ] ')
    else if (status === 2) insert = `${marker}[x] `
    else if (status === 3 && !cycle) insert = `${marker}[ ] `
    if (insert !== match[0]) changes.push({ from: line.from, to: line.from + match[0].length, insert })
  }
  return lineChanges(state, lines, changes)
}

// -----------------------------------------------------------------------------
// Bloque 2 — insertar
// -----------------------------------------------------------------------------

/** `[selección]()`: sin selección el cursor va al texto; con ella, a la URL. */
export function insertMarkdownLink(state: TextState): TextEdit {
  const from = selFrom(state)
  const to = selTo(state)
  const text = state.doc.slice(from, to)
  const at = from + (text ? text.length + 3 : 1)
  return edit([{ from, to, insert: `[${text}]()` }], at)
}

/** `![selección]()`: sin selección el cursor va a la dirección, que es lo que hace falta. */
export function insertImage(state: TextState): TextEdit {
  const from = selFrom(state)
  const to = selTo(state)
  const text = state.doc.slice(from, to)
  return edit([{ from, to, insert: `![${text}]()` }], from + text.length + 4)
}

/** Bloque desplegable con lo seleccionado dentro; deja seleccionado el título. */
export function insertDetails(state: TextState, title = 'Title'): TextEdit {
  const lines = linesOf(state.doc)
  const [first, last] = selectedLineRange(state, lines)
  const open = '<details>\n<summary>'
  const from = lines[first].from
  const at = from + open.length
  return edit([
    { from, to: from, insert: `${open}${title}</summary>\n` },
    { from: lines[last].to, to: lines[last].to, insert: '\n</details>' },
  ], at, at + title.length)
}

/** Etiqueta: `#` con un espacio delante si hace falta. */
export function insertTag(state: TextState): TextEdit {
  const from = selFrom(state)
  const before = state.doc.charAt(from - 1)
  const insert = `${before && !/\s/.test(before) ? ' ' : ''}#`
  return edit([{ from, to: from, insert }], from + insert.length)
}

/** Pega líneas enteras por encima de la del cursor, que no se mueve de su letra. */
export function pasteLinesAbove(state: TextState, text: string): TextEdit | null {
  if (!isEmpty(state) || !text.endsWith('\n')) return null
  const lines = linesOf(state.doc)
  const from = lines[lineIndexAt(lines, state.head)].from
  return edit([{ from, to: from, insert: text }], state.head + text.length)
}

/** Cambia de sitio las dos letras que rodean el cursor. */
export function transposeChars(state: TextState): TextEdit | null {
  if (!isEmpty(state)) return null
  const lines = linesOf(state.doc)
  const line = lines[lineIndexAt(lines, state.head)]
  const at = Math.min(state.head, line.to - 1)
  if (at <= line.from) return null
  return edit([{ from: at - 1, to: at + 1, insert: state.doc[at] + state.doc[at - 1] }], at + 1)
}

/** `[[selección]]` con el cursor antes de `]]`. */
export function insertWikilink(state: TextState, embed = false): TextEdit {
  const open = embed ? '![[' : '[['
  const from = selFrom(state)
  const to = selTo(state)
  const text = state.doc.slice(from, to)
  return edit([{ from, to, insert: `${open}${text}]]` }], from + open.length + text.length)
}

/** Regla horizontal; si la línea ya tiene texto, deja una línea en blanco antes. */
export function insertHorizontalRule(state: TextState): TextEdit {
  const lines = linesOf(state.doc)
  const from = selFrom(state)
  const column = from - lines[lineIndexAt(lines, from)].from
  const insert = `${column > 0 ? '\n\n' : ''}---\n`
  return edit([{ from, to: selTo(state), insert }], from + insert.length)
}

/** Envuelve las líneas de la selección entre `open` y `close` (código, math). */
export function insertBlock(state: TextState, open: string, close: string): TextEdit {
  const lines = linesOf(state.doc)
  const [first, last] = selectedLineRange(state, lines)
  const changes = [
    { from: lines[first].from, to: lines[first].from, insert: `${open}\n` },
    { from: lines[last].to, to: lines[last].to, insert: `\n${close}` },
  ]
  const shift = open.length + 1
  return edit(changes, state.anchor + shift, state.head + shift)
}

/**
 * Callout. En una línea vacía inserta uno nuevo; con selección o texto
 * convierte esas líneas. Deja seleccionado el tipo (`NOTE`).
 */
export function insertCallout(state: TextState, title = 'Title', content = 'Contents'): TextEdit {
  const lines = linesOf(state.doc)
  const [firstIdx, lastIdx] = selectedLineRange(state, lines)
  const first = lines[firstIdx]
  const from = selFrom(state)
  const before = state.doc.slice(first.from, from)
  if (isEmpty(state) && !before.trim() && !first.text.trim()) {
    const insert = `> [!NOTE] ${title}\n> ${content}`
    const type = from + 4
    return edit([{ from, to: first.to, insert }], type, type + 4)
  }
  const changes: TextChange[] = []
  let head = '> [!NOTE]\n> '
  let type = first.from + 4
  if (firstIdx > 0 && lines[firstIdx - 1].text) {
    head = `\n${head}`
    type += 1
  }
  changes.push({ from: first.from, to: first.from, insert: head })
  for (let n = firstIdx + 1; n <= lastIdx; n++) changes.push({ from: lines[n].from, to: lines[n].from, insert: '> ' })
  if (lastIdx < lines.length - 1 && lines[lastIdx + 1].text) {
    changes.push({ from: lines[lastIdx + 1].from, to: lines[lastIdx + 1].from, insert: '\n' })
  }
  return edit(changes, type, type + 4)
}

const EMPTY_TABLE = '|     |     |\n| --- | --- |\n|     |     |'

/** Tabla de 2 × 2 bajo la línea del cursor, con el cursor en la primera celda. */
export function insertTable(state: TextState, table = EMPTY_TABLE): TextEdit {
  // Con bordes dibujados la primera fila es el marco: la celda está en la siguiente.
  const cell = Math.max(0, table.search(/[|│║]/)) + 2
  const lines = linesOf(state.doc)
  const index = lineIndexAt(lines, state.head)
  const line = lines[index]
  // Pegada a otra tabla, las dos serían una.
  const gap = (beside?: { text: string }) => (beside && cellsOf(beside.text).length ? '\n' : '')
  const after = gap(lines[index + 1])
  if (!line.text.trim()) {
    const before = gap(lines[index - 1])
    return edit([{ from: line.from, to: line.to, insert: before + table + after }], line.from + before.length + cell)
  }
  const at = line.to
  return edit([{ from: at, to: at, insert: `\n\n${table}${after}` }], at + 2 + cell)
}

/** Siguiente número de nota al pie libre. */
export function nextFootnoteId(doc: string): string {
  let max = 0
  for (const match of doc.matchAll(/\[\^(\d+)\]/g)) max = Math.max(max, Number(match[1]))
  return String(max + 1)
}

/** Nota al pie: `[^n]` en el cursor y `[^n]: ` al final, con el cursor en la definición. */
export function insertFootnote(state: TextState): TextEdit {
  const to = selTo(state)
  const ref = `[^${nextFootnoteId(state.doc)}]`
  const trailing = /\n*$/.exec(state.doc)![0].length
  const gap = '\n'.repeat(Math.max(0, 2 - trailing))
  const definition = `${gap}${ref}: `
  const changes = [
    { from: to, to, insert: ref },
    { from: state.doc.length, to: state.doc.length, insert: definition },
  ]
  const end = state.doc.length + ref.length + definition.length
  return edit(changes, end)
}

// -----------------------------------------------------------------------------
// Bloque 3 — listas: mover con hijos y renumerar
// -----------------------------------------------------------------------------

/** Columnas de la sangría de `text`; dentro de una cita, las que hay tras el `>`. */
function indentWidth(text: string): number {
  let width = 0
  for (const char of /^[ \t]*/.exec(splitQuote(text)[1])![0]) width += char === '\t' ? 4 - (width % 4) : 1
  return width
}

function isItem(text: string): boolean {
  return Boolean(prefixOf(text)[2])
}

/** Primera y última línea del elemento `index` con todo lo que cuelga de él. */
function listBlock(texts: string[], index: number): { from: number; to: number } | null {
  if (index < 0 || index >= texts.length || !isItem(texts[index])) return null
  if (inFencedCode(texts, index)) return null
  const indent = indentWidth(texts[index])
  let to = index
  for (let n = index + 1; n < texts.length; n++) {
    const text = texts[n]
    if (!text.trim()) {
      // Una línea en blanco sigue dentro si lo que viene después cuelga del elemento.
      let next = n + 1
      while (next < texts.length && !texts[next].trim()) next++
      if (next < texts.length && indentWidth(texts[next]) > indent) continue
      break
    }
    if (indentWidth(text) <= indent) break
    to = n
  }
  return { from: index, to }
}

interface ListItem {
  /** Su sangría, sin la cita. */
  lead: string
  /** `- `, `10. `… */
  marker: string
  number?: string
  /** Columna de su marcador. */
  width: number
  /** Columna de su texto: desde ahí, lo de debajo cuelga de él. */
  column: number
}

function listItem(text: string): ListItem | null {
  const [, lead, marked, marker, number] = prefixOf(splitQuote(text)[1])
  if (!marked || lead.includes('>')) return null
  const width = indentWidth(text)
  return { lead, marker: marker!, number, width, column: width + marker!.length }
}

/** `lead` con `width` columnas, conservando de él lo que se pueda. */
function resizeLead(lead: string, width: number): string {
  let kept = lead
  while (indentWidth(kept) > width) kept = kept.slice(0, -1)
  return kept + ' '.repeat(width - indentWidth(kept))
}

/**
 * Los elementos de encima de la línea `index` que siguen abiertos en ella, del
 * más cercano al más de fuera: cada uno está menos sangrado que el anterior.
 */
function openItems(texts: string[], index: number): ListItem[] {
  const depth = quoteDepth(texts[index])
  const open: ListItem[] = []
  for (let n = index - 1; n >= 0 && quoteDepth(texts[n]) === depth; n--) {
    const item = listItem(texts[n])
    if (item && item.width < (open[open.length - 1]?.width ?? Infinity)) open.push(item)
    if (!item && splitQuote(texts[n])[1].trim() && indentWidth(texts[n]) === 0) break
  }
  return open
}

/**
 * `Tab` / `Mayús+Tab` en un elemento de lista (o en varios seleccionados): lo
 * cuelga del que tiene encima, con la sangría justa para ello, o lo saca al
 * nivel de aquel del que cuelga. El cursor no se mueve de su letra. Con
 * `renumber`, su número pasa a ser el que toca en el nuevo sitio (los de
 * después los pone `withRenumber`). `null` si no aplica.
 */
export function indentListItem(state: TextState, reverse: boolean, renumber = true): TextEdit | null {
  const lines = linesOf(state.doc)
  const texts = lines.map((line) => line.text)
  const [first, last] = selectedLineRange(state, lines)
  if (!listItem(texts[first]) || inFencedCode(texts, first)) return null
  let index = first
  // De lo seleccionado, manda el primero que se pueda sacar.
  if (reverse) while (index <= last && !listItem(texts[index])?.width) index++
  const own = index <= last ? listItem(texts[index]) : null
  if (!own) return null

  const open = openItems(texts, index)
  const at = open.findIndex((item) => item.column <= own.width)
  let lead: string
  /** El que queda justo delante en su nuevo nivel; `null` si es el primero, y sin definir si su número no cambia. */
  let before: ListItem | null | undefined
  if (reverse) {
    const parent = open[at] ?? open.find((item) => item.width < own.width)
    if (!parent) lead = own.lead.startsWith('\t') ? own.lead.slice(1) : own.lead.slice(Math.min(own.marker.length, own.width))
    else if (own.width - parent.width > Math.max(4, parent.marker.length)) lead = resizeLead(parent.lead, parent.column)
    else {
      lead = parent.lead
      before = parent
    }
  } else {
    const siblings = at === -1 ? open : open.slice(0, at)
    const parent = siblings.pop()
    const child = siblings.pop()
    if (!parent) lead = own.lead + ' '.repeat(own.marker.length)
    else {
      before = child && child.width >= parent.column ? child : null
      lead = before?.lead ?? parent.lead + ' '.repeat(parent.marker.length)
    }
  }

  const changes: TextChange[] = []
  const setLead = (n: number, from: string, to: string) => {
    const [quote] = splitQuote(texts[n])
    const start = lines[n].from + quote.length
    // El primer espacio tras `>` es de la cita: sin él, la sangría se quedaría corta.
    const gap = quote.endsWith('>') && to ? ' ' : ''
    const same = !gap && to.startsWith(from) ? from.length : !gap && from.startsWith(to) ? to.length : 0
    changes.push({ from: start + same, to: start + from.length, insert: gap + to.slice(same) })
  }
  const setNumber = (n: number, item: ListItem, number: number) => {
    const from = lines[n].from + splitQuote(texts[n])[0].length + item.lead.length
    if (item.number !== String(number)) changes.push({ from, to: from + item.number!.length, insert: String(number) })
  }

  setLead(index, own.lead, lead)
  if (renumber && own.number && before !== undefined) setNumber(index, own, before?.number ? Number(before.number) + 1 : 1)
  const shift = indentWidth(lead) - own.width
  const depth = quoteDepth(texts[index])
  for (let n = index + 1; n <= last; n++) {
    const [quote, rest] = splitQuote(texts[n])
    if (!rest.trim() || quoteDepth(quote) !== depth) continue
    const from = /^[ \t]*/.exec(rest)![0]
    setLead(n, from, resizeLead(from, Math.max(0, indentWidth(from) + shift)))
  }
  if (reverse && renumber) {
    // Los hermanos que quedan detrás pasan a colgar de él: otra cuenta.
    for (let n = last + 1; n < texts.length; n++) {
      const item = listItem(texts[n])
      if (!splitQuote(texts[n])[1].trim() || quoteDepth(texts[n]) !== depth || indentWidth(texts[n]) < own.width) break
      if (item?.width !== own.width) continue
      if (item.number) setNumber(n, item, 1)
      break
    }
  }
  return edit(changes, mapPos(changes, state.anchor), mapPos(changes, state.head))
}

/** Marcador del elemento siguiente al de `text`: número + 1 y casilla vacía si es tarea. */
function nextMarker(text: string): string {
  const [, lead, , bullet, number, delimiter, task] = prefixOf(text)
  return lead + (number !== undefined ? `${Number(number) + 1}${delimiter}` : bullet ?? '') + (task !== undefined ? '[ ] ' : '')
}

/** `Enter` al final de un elemento plegado: el hermano va detrás de lo plegado. `null` si no aplica. */
export function enterAfterFold(state: TextState, fold: { from: number; to: number }): TextEdit | null {
  if (!isEmpty(state)) return null
  const lines = linesOf(state.doc)
  const header = lines[fold.from]
  const last = lines[fold.to]
  const [whole, , marker] = prefixOf(header.text)
  if (!last || state.head !== header.to || !marker || !header.text.slice(whole.length).trim()) return null
  const insert = `\n${nextMarker(header.text)}`
  return edit([{ from: last.to, to: last.to, insert }], last.to + insert.length)
}

/** `Enter` al final de un elemento con hijos a la vista: crea su primer hijo. `null` si no aplica. */
export function enterOnParent(state: TextState): TextEdit | null {
  if (!isEmpty(state)) return null
  const lines = linesOf(state.doc)
  const index = lineIndexAt(lines, state.head)
  const line = lines[index]
  const [whole, , marker] = prefixOf(line.text)
  if (state.head !== line.to || !marker || !line.text.slice(whole.length).trim()) return null
  const child = lines[index + 1]
  if (!child || !isItem(child.text) || indentWidth(child.text) <= indentWidth(line.text)) return null
  if (inFencedCode(lines.map((entry) => entry.text), index)) return null
  const [, lead, , bullet, , , task] = prefixOf(child.text)
  const insert = `\n${lead}${bullet}${task !== undefined ? '[ ] ' : ''}`
  return edit([{ from: line.to, to: line.to, insert }], line.to + insert.length)
}

/** Cambia el número del marcador de `text` por el de `other` (si los dos tienen). */
function withNumberOf(text: string, other: string): string {
  const number = prefixOf(other)[4]
  const own = prefixOf(text)
  if (!number || !own[4]) return text
  const at = own[1].length
  return text.slice(0, at) + number + text.slice(at + own[4].length)
}

/**
 * Sube (-1) o baja (1) el elemento de lista del cursor con sus hijos,
 * cambiándolo por el hermano (cada sitio conserva su número) o por la línea
 * de al lado. `null` si no es una lista (entonces, mover líneas de siempre).
 */
export function moveListBlock(state: TextState, direction: -1 | 1): TextEdit | null {
  const lines = linesOf(state.doc)
  const texts = lines.map((line) => line.text)
  const [firstLine, lastLine] = selectedLineRange(state, lines)
  let block = listBlock(texts, firstLine)
  if (!block) return null
  const indent = indentWidth(texts[firstLine])
  // Varios hermanos seleccionados se mueven juntos.
  while (block.to < lastLine) {
    const next = listBlock(texts, block.to + 1)
    if (!next || indentWidth(texts[block.to + 1]) !== indent) return null
    block = { from: block.from, to: next.to }
  }

  let other: { from: number; to: number } | null = null
  if (direction === -1) {
    if (block.from === 0) return edit([], state.anchor, state.head)
    // Busca el hermano anterior (mismo nivel) sin saltar por encima del padre.
    for (let n = block.from - 1; n >= 0; n--) {
      const text = texts[n]
      if (!text.trim()) continue
      const width = indentWidth(text)
      if (width < indent) break
      if (width === indent) {
        const candidate = listBlock(texts, n)
        if (candidate && candidate.to === block.from - 1) other = candidate
        else if (!isItem(text)) other = { from: block.from - 1, to: block.from - 1 }
        break
      }
    }
    if (!other) {
      const above = texts[block.from - 1]
      if (above.trim() && indentWidth(above) < indent) return edit([], state.anchor, state.head)
      other = { from: block.from - 1, to: block.from - 1 }
    }
  } else {
    if (block.to >= texts.length - 1) return edit([], state.anchor, state.head)
    const next = texts[block.to + 1]
    if (next.trim() && indentWidth(next) < indent) return edit([], state.anchor, state.head)
    other = (next.trim() && indentWidth(next) === indent && listBlock(texts, block.to + 1)) || { from: block.to + 1, to: block.to + 1 }
  }

  const [upper, lower] = direction === -1 ? [other, block] : [block, other]
  const upperText = texts.slice(upper.from, upper.to + 1).join('\n')
  const lowerText = texts.slice(lower.from, lower.to + 1).join('\n')
  const newUpper = withNumberOf(lowerText, upperText)
  const newLower = withNumberOf(upperText, lowerText)
  const from = lines[upper.from].from
  const to = lines[lower.to].to
  const replaced = `${newUpper}\n${newLower}`
  const changes = [{ from, to, insert: replaced }]

  // El cursor viaja con el bloque movido (ajustando si cambió el número).
  const movedOld = direction === -1 ? lowerText : upperText
  const movedNew = direction === -1 ? newUpper : newLower
  const oldStart = lines[direction === -1 ? lower.from : upper.from].from
  const newStart = direction === -1 ? from : from + newUpper.length + 1
  const prefixLen = prefixOf(movedOld)[0].length
  const delta = movedNew.length - movedOld.length
  const map = (pos: number) => {
    const offset = Math.min(Math.max(pos - oldStart, 0), movedOld.length)
    return newStart + (offset >= prefixLen ? offset + delta : Math.min(offset, prefixLen + delta))
  }
  return edit(changes, map(state.anchor), map(state.head))
}

/**
 * Renumera la lista numerada en la que está `pos` (en `doc`): cada nivel
 * cuenta desde el número de su primer elemento. `null` si no hay nada que cambiar.
 */
export function renumberList(doc: string, pos: number, anchor = pos, head = pos): TextEdit | null {
  const lines = linesOf(doc)
  const texts = lines.map((line) => line.text)
  const at = lineIndexAt(lines, pos)
  const own = prefixOf(texts[at])
  if (!own[4] && !(at > 0 && prefixOf(texts[at - 1])[4]) && !(at + 1 < texts.length && prefixOf(texts[at + 1])[4])) return null
  if (inFencedCode(texts, at)) return null

  // Sube hasta el inicio de la lista (línea vacía, otra cita o texto sin sangría que no sea elemento).
  const depth = quoteDepth(texts[at])
  let start = at
  while (start > 0) {
    const text = texts[start - 1]
    if (!text.trim() || quoteDepth(text) !== depth) break
    if (!isItem(text) && indentWidth(text) === 0) break
    start--
  }
  const changes: TextChange[] = []
  const counters: Array<{ width: number; next: number }> = []
  for (let n = start; n < texts.length; n++) {
    const text = texts[n]
    if (!text.trim() || quoteDepth(text) !== depth) break
    const match = prefixOf(text)
    if (!match[2]) {
      if (indentWidth(text) === 0) break
      continue
    }
    const width = indentWidth(text)
    while (counters.length && counters[counters.length - 1].width > width) counters.pop()
    const top = counters[counters.length - 1]
    if (!match[4]) {
      // Una viñeta del mismo nivel corta la numeración de ese nivel.
      if (top && top.width === width) counters.pop()
      continue
    }
    if (!top || top.width < width) {
      counters.push({ width, next: Number(match[4]) + 1 })
      continue
    }
    const wanted = String(top.next)
    top.next++
    if (wanted !== match[4]) {
      const from = lines[n].from + match[1].length
      changes.push({ from, to: from + match[4].length, insert: wanted })
    }
  }
  if (!changes.length) return null
  return edit(changes, mapPos(changes, anchor), mapPos(changes, head))
}

/** Ejecuta una regla y, si toca una lista numerada, la renumera en el mismo paso. */
export function withRenumber(rule: (state: TextState) => TextEdit | null): (state: TextState) => TextEdit | null {
  return (state) => {
    const result = rule(state)
    if (!result) return null
    const doc = applyEdit(state.doc, result)
    const renumber = renumberList(doc, result.head, result.anchor, result.head)
    return composeEdits(state.doc, result, renumber)
  }
}
