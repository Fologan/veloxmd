// =============================================================================
// Reglas de tecleo — funciones puras, sin DOM.
//
// Las reglas de Obsidian 1.15, escritas a mano y sin
// dependencias. Cada regla recibe el texto y la selección (offsets planos) y
// devuelve un `TextEdit` o `null` si no aplica; el editor decide qué hacer
// con `null` (normalmente, el comportamiento de siempre).
// =============================================================================

import type { TextChange, TextEdit, TextState } from './types.js'

/**
 * Prefijo de una línea: 1 = sangría y `>`, 2 = marcador completo (con
 * casilla), 3 = marcador de lista, 4 = número, 5 = `.` o `)`, 6 = estado de la
 * tarea.
 */
export const LINE_PREFIX = /^([>\s]*)(([*+-] |(\d+)([.)] ))(?:\[(.)\] )?)?/

type PrefixMatch = [string, string, string | undefined, string | undefined, string | undefined, string | undefined, string | undefined]

function prefixOf(text: string): PrefixMatch {
  return LINE_PREFIX.exec(text) as unknown as PrefixMatch
}

interface LineInfo {
  /** Número de línea, desde 0. */
  index: number
  /** Offset plano del primer carácter. */
  from: number
  /** Offset plano tras el último carácter (antes del `\n`). */
  to: number
  text: string
}

function lineAt(doc: string, pos: number): LineInfo {
  const from = doc.lastIndexOf('\n', pos - 1) + 1
  let to = doc.indexOf('\n', pos)
  if (to === -1) to = doc.length
  let index = 0
  for (let i = doc.indexOf('\n'); i !== -1 && i < from; i = doc.indexOf('\n', i + 1)) index++
  return { index, from, to, text: doc.slice(from, to) }
}

function allLines(doc: string): string[] {
  return doc.split('\n')
}

/** Parte una línea en su marca de cita (`> > `, o nada) y lo que hay detrás; con `depth`, como mucho esas citas. */
export function splitQuote(text: string, depth = Infinity): [quote: string, rest: string] {
  let quote = ''
  for (let n = 0; n < depth; n++) {
    const mark = (n ? /^>[ \t]?/ : /^\s{0,3}>[ \t]?/).exec(text.slice(quote.length))
    if (!mark) break
    quote += mark[0]
  }
  return [quote, text.slice(quote.length)]
}

/** Cuántas citas hay unas dentro de otras en esta línea. */
export function quoteDepth(text: string): number {
  return splitQuote(text)[0].split('>').length - 1
}

interface FencedCode {
  /** La línea que lo abre. */
  from: number
  /** La que lo cierra o, si no la hay, la primera de fuera. */
  to: number
  /** Dentro de cuántas citas está: cada línea lleva esos `>`, y lo demás es código. */
  depth: number
}

/** Solo una línea así, dentro o fuera de una cita, abre o cierra un bloque de código. */
const FENCE_LINE = /^[\s>]*(?:`{3}|~{3})/

/** El bloque de código con vallas en el que está la línea `index` (la que lo cierra también cuenta), o `null`. */
function fencedCode(lines: string[], index: number): FencedCode | null {
  let open: { from: number; mark: string; depth: number } | null = null
  for (let i = 0; i < lines.length && (open || i < index); i++) {
    // Dentro de una cita hay que mirarlas todas: el código se acaba con ella.
    if (!open?.depth && !FENCE_LINE.test(lines[i])) continue
    const depth = quoteDepth(lines[i])
    if (open && depth < open.depth) {
      // Se acabó la cita, y con ella su código.
      if (i > index) return { from: open.from, to: i, depth: open.depth }
      open = null
      if (i === index) return null
    }
    const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(splitQuote(lines[i], open?.depth)[1])
    if (!fence) continue
    const [, mark, info] = fence
    if (!open) {
      if (mark[0] !== '`' || !info.includes('`')) open = { from: i, mark, depth }
    } else if (mark.startsWith(open.mark) && !info.trim()) {
      if (i >= index) return { from: open.from, to: i, depth: open.depth }
      open = null
    }
  }
  return open && { from: open.from, to: lines.length, depth: open.depth }
}

/** ¿La línea `index` está dentro de un bloque de código con vallas? */
export function inFencedCode(lines: string[], index: number): boolean {
  return fencedCode(lines, index) !== null
}

/** Aplica un `TextEdit` a un texto. Los cambios no se solapan. */
export function applyEdit(doc: string, edit: TextEdit): string {
  // Dos cambios en el mismo sitio quedan en el orden en que vienen.
  const sorted = [...edit.changes].reverse().sort((a, b) => b.from - a.from || b.to - a.to)
  let out = doc
  for (const change of sorted) out = out.slice(0, change.from) + change.insert + out.slice(change.to)
  return out
}

/** Posición `pos` del texto original tras aplicar `changes` (sesgo a la derecha). */
function mapPos(changes: TextChange[], pos: number): number {
  let delta = 0
  for (const change of changes) {
    if (change.to <= pos) delta += change.insert.length - (change.to - change.from)
    else if (change.from < pos) return change.from + change.insert.length + delta
  }
  return pos + delta
}

function cursorAfter(changes: TextChange[], pos: number): TextEdit {
  const at = mapPos(changes, pos)
  return { changes, anchor: at, head: at }
}

// -----------------------------------------------------------------------------
// Enter en listas, tareas y citas
// -----------------------------------------------------------------------------

/**
 * `Enter` en una lista o cita: continúa el elemento, o sale de él si está
 * vacío. En un bloque de código solo conserva la sangría. `null` si no aplica.
 */
export function continueList(state: TextState): TextEdit | null {
  if (state.anchor !== state.head) return null
  const pos = state.head
  const { doc } = state
  const line = lineAt(doc, pos)
  const lines = allLines(doc)
  const code = fencedCode(lines, line.index)
  if (code) return newlineKeepIndent(state, code.depth)

  const column = pos - line.from
  let [whole, lead, marker, bullet, number, delimiter, task] = prefixOf(line.text)
  const width = whole.length
  if (!whole || column < width || (!marker && !lead)) return null
  if (!marker) {
    // Línea de continuación de un elemento: hereda el marcador del que cuelga.
    for (let n = line.index - 1; n >= 0; n--) {
      const above = prefixOf(lines[n])
      if (above[2] && above[0].length === width) {
        ;[whole, lead, marker, bullet, number, delimiter, task] = above
        break
      }
      if (above[0].length < width) break
    }
  }
  const at = (col: number) => line.from + col
  const done = (changes: TextChange[]) => cursorAfter(changes, pos)

  if (line.text.slice(width).trim() === '') {
    // Elemento vacío: sale un nivel.
    if (!lead) return done([{ from: line.from, to: pos, insert: '' }])
    if (lead.endsWith('>') || lead.endsWith('> ')) {
      if (marker) return done([{ from: at(lead.length), to: pos, insert: '' }])
      const level = lead.endsWith('>') ? 1 : 2
      if (line.index > 0 && lines[line.index - 1] === lead) {
        // Dos líneas de cita vacías seguidas: las dos bajan un nivel.
        const previousFrom = line.from - 1 - lines[line.index - 1].length
        return done([
          { from: previousFrom + lead.length - level, to: previousFrom + lead.length, insert: '' },
          { from: at(lead.length - level), to: at(lead.length), insert: '' },
        ])
      }
      return done([{ from: at(lead.length - level), to: at(lead.length), insert: `\n${lead.slice(0, lead.length - level)}` }])
    }
    if (lead.endsWith('\t')) return done([{ from: at(lead.length - 1), to: at(lead.length), insert: '' }])
    let spaces = 0
    while (spaces < 4 && lead.charAt(lead.length - spaces - 1) === ' ') spaces++
    if (spaces > 0) return done([{ from: at(lead.length - spaces), to: at(lead.length), insert: '' }])
    return done([{ from: line.from, to: at(lead.length), insert: '' }])
  }

  if (!marker) return done([{ from: pos, to: pos, insert: `\n${lead}` }])
  let next = bullet ?? ''
  if (number) next = `${Number.parseInt(number, 10) + 1}${delimiter}`
  if (task !== undefined) next += '[ ] '
  // Si lo que queda a la derecha ya trae su marcador, no se pone otro.
  const rest = prefixOf(line.text.slice(column))
  if (rest[3]) next = ''
  // La sangría que quedara a la derecha del cursor se sustituye por la nueva.
  const to = pos + (rest[1]?.length ?? 0)
  const after = pos + 1 + lead.length + next.length
  return { changes: [{ from: pos, to, insert: `\n${lead}${next}` }], anchor: after, head: after }
}

/** Salto de línea que conserva la sangría de la línea (bloques de código) y, dentro de `depth` citas, sus marcas. */
export function newlineKeepIndent(state: TextState, depth = 0): TextEdit | null {
  if (state.anchor !== state.head) return null
  const line = lineAt(state.doc, state.head)
  const [quote, rest] = splitQuote(line.text, depth)
  const indent = /^[ \t]*/.exec(rest)![0]
  const insert = `\n${(quote + indent).slice(0, state.head - line.from)}`
  return cursorAfter([{ from: state.head, to: state.head, insert }], state.head)
}

/**
 * `Mayús+Enter` en una lista o cita: línea nueva alineada con el texto del
 * elemento, sin marcador. `null` fuera de listas y citas.
 */
export function newlineIndentOnly(state: TextState): TextEdit | null {
  if (state.anchor !== state.head) return null
  const line = lineAt(state.doc, state.head)
  const [whole, lead, marker] = prefixOf(line.text)
  if (!whole || state.head - line.from < whole.length) return null
  const pad = marker ? marker.replace(/\t/g, '    ').replace(/./g, ' ') : ''
  return cursorAfter([{ from: state.head, to: state.head, insert: `\n${lead}${pad}` }], state.head)
}

// -----------------------------------------------------------------------------
// Mover líneas
// -----------------------------------------------------------------------------

/** `Alt+↑` (`-1`) o `Alt+↓` (`1`): mueve las líneas seleccionadas. */
export function moveLines(state: TextState, direction: -1 | 1): TextEdit | null {
  const { doc } = state
  const from = Math.min(state.anchor, state.head)
  const to = Math.max(state.anchor, state.head)
  const first = lineAt(doc, from)
  let last = lineAt(doc, to)
  // Una selección que acaba al principio de una línea no la incluye.
  if (to > from && to === last.from && last.index > first.index) last = lineAt(doc, to - 1)

  if (direction === -1) {
    if (first.from === 0) return null
    const above = lineAt(doc, first.from - 1)
    const block = doc.slice(first.from, last.to)
    const insert = `${block}\n${above.text}`
    const shift = -(above.text.length + 1)
    return {
      changes: [{ from: above.from, to: last.to, insert }],
      anchor: state.anchor + shift,
      head: state.head + shift,
    }
  }
  if (last.to >= doc.length) return null
  const below = lineAt(doc, last.to + 1)
  const block = doc.slice(first.from, last.to)
  const insert = `${below.text}\n${block}`
  const shift = below.text.length + 1
  return {
    changes: [{ from: first.from, to: below.to, insert }],
    anchor: state.anchor + shift,
    head: state.head + shift,
  }
}

// -----------------------------------------------------------------------------
// Pares automáticos y envolver la selección
// -----------------------------------------------------------------------------

const BRACKETS: Record<string, string> = { '(': ')', '[': ']', '{': '}', '"': '"' }
const CLOSERS = new Set([')', ']', '}', '"'])
/** Con selección, estos envuelven en vez de sustituir. */
const WRAPPERS: Record<string, string> = {
  '(': ')', '[': ']', '{': '}', '"': '"',
  '*': '*', '_': '_', '`': '`', '=': '=', '~': '~', '$': '$', '%': '%',
}
const WORD = /[\p{L}\p{N}_]/u

/** ¿Abre un par de corchetes o comillas? */
export function isBracket(typed: string): boolean {
  return BRACKETS[typed] !== undefined
}

/** ¿Es una marca de Markdown que se cierra sola? */
export function isMark(typed: string): boolean {
  return MARKS.has(typed)
}

/** Con texto seleccionado, `*`, `_`, `` ` ``, `=`, `~`, `$`, `%` y los corchetes lo envuelven. */
export function wrapSelection(state: TextState, typed: string): TextEdit | null {
  const close = WRAPPERS[typed]
  if (close === undefined || state.anchor === state.head) return null
  const from = Math.min(state.anchor, state.head)
  const to = Math.max(state.anchor, state.head)
  const shift = typed.length
  return {
    changes: [
      { from, to: from, insert: typed },
      { from: to, to, insert: close },
    ],
    anchor: state.anchor + shift,
    head: state.head + shift,
  }
}

/**
 * Cierra `(`, `[`, `{` y `"` al escribirlos, solo si detrás no hay texto
 * pegado (como CodeMirror). Las comillas tampoco se cierran tras una letra,
 * para no estorbar en `"hola"` ya escrito. El apóstrofo nunca se cierra
 * (`don't`, `l'eau`).
 */
export function autoPair(state: TextState, typed: string): TextEdit | null {
  const close = BRACKETS[typed]
  if (close === undefined || state.anchor !== state.head) return null
  const pos = state.head
  const after = state.doc.charAt(pos)
  if (after && !/\s/.test(after) && !CLOSERS.has(after)) return null
  if (typed === '"') {
    const before = state.doc.charAt(pos - 1)
    if (before && WORD.test(before)) return null
  }
  return {
    changes: [{ from: pos, to: pos, insert: typed + close }],
    anchor: pos + typed.length,
    head: pos + typed.length,
  }
}

/** Escribir el cierre que ya está justo detrás del cursor solo lo salta. */
export function skipClosing(state: TextState, typed: string): TextEdit | null {
  if (!CLOSERS.has(typed) || state.anchor !== state.head) return null
  if (state.doc.charAt(state.head) !== typed) return null
  const skip = { changes: [], anchor: state.head + 1, head: state.head + 1 }
  // Solo si hay una apertura sin cerrar en la línea (si no, se escribe normal).
  const line = lineAt(state.doc, state.head)
  const before = state.doc.slice(line.from, state.head)
  const open = Object.keys(BRACKETS).find((key) => BRACKETS[key] === typed) ?? typed
  if (open === typed) return (before.split(open).length - 1) % 2 ? skip : null
  /** Aperturas de más en `text`. */
  const unclosed = (text: string) => text.split(open).length - text.split(typed).length
  if (unclosed(before) > 0) return skip
  // En código, la apertura puede estar líneas más arriba. Si al bloque le falta un cierre, este es otro y se escribe.
  const lines = allLines(state.doc)
  const code = fencedCode(lines, line.index)
  if (!code) return null
  const above = `${lines.slice(code.from + 1, line.index).join('\n')}\n${before}`
  const below = `${state.doc.slice(state.head, line.to)}\n${lines.slice(line.index + 1, code.to).join('\n')}`
  return unclosed(above) > 0 && unclosed(above + below) <= 0 ? skip : null
}

const MARKS = new Set(['*', '_', '`'])

/** Cuántas veces seguidas aparece `char` justo antes (`-1`) o después (`1`) de `pos`. */
function runLength(doc: string, pos: number, char: string, direction: -1 | 1): number {
  let count = 0
  while (doc.charAt(direction < 0 ? pos - 1 - count : pos + count) === char) count++
  return count
}

/** ¿El cursor está entre dos marcas iguales y vacías (`*¦*`, `**¦**`)? Devuelve cuántas por lado. */
function emptyMarkPair(doc: string, pos: number, char: string): number {
  const before = runLength(doc, pos, char, -1)
  if (!before || before !== runLength(doc, pos, char, 1)) return 0
  if (WORD.test(doc.charAt(pos - before - 1)) || WORD.test(doc.charAt(pos + before))) return 0
  return before
}

/**
 * Cierra `*`, `_` y `` ` `` al escribirlos, crece a `**¦**` con el segundo y
 * salta los que ya están puestos. Al principio de la línea manda el Markdown:
 * `* ` es una lista, `***` una regla y `` ``` `` un bloque de código, así que
 * ahí el par se deshace solo.
 */
export function autoPairMarkdown(state: TextState, typed: string): TextEdit | null {
  if (state.anchor !== state.head || !(MARKS.has(typed) || typed === ' ')) return null
  const { doc, head: pos } = state
  const line = lineAt(doc, pos)
  const before = doc.slice(line.from, pos)
  const lead = /^[>\s]*/.exec(before)![0]

  if (typed === ' ') {
    // Un énfasis no empieza por espacio: `*¦*` era una lista o una multiplicación.
    const mark = doc.charAt(pos)
    if (!(mark === '*' || mark === '_') || emptyMarkPair(doc, pos, mark) !== 1) return null
    return { changes: [{ from: pos, to: pos + 1, insert: ' ' }], anchor: pos + 1, head: pos + 1 }
  }
  if (inFencedCode(allLines(doc), line.index)) return null

  const pair = emptyMarkPair(doc, pos, typed)
  const alone = pair > 0 && lead.length + pair === before.length && pos + pair === line.to
  if (pair) {
    if (alone && pair === 2) {
      // Tercera marca seguida en una línea vacía: regla horizontal.
      return { changes: [{ from: pos, to: pos + 2, insert: typed }], anchor: pos + 1, head: pos + 1 }
    }
    if (typed !== '`' && pair < 3) {
      return { changes: [{ from: pos, to: pos, insert: typed + typed }], anchor: pos + 1, head: pos + 1 }
    }
  }
  const next = doc.charAt(pos)
  if (next === typed) {
    // El cierre que ya está puesto se salta.
    const opens = before.split(typed).length - 1
    if (!opens || /\s$/.test(before)) return null
    return { changes: [], anchor: pos + 1, head: pos + 1 }
  }
  if (next && !/\s/.test(next) && !CLOSERS.has(next) && !/[.,;:!?…]/.test(next)) return null
  const previous = doc.charAt(pos - 1)
  if (pos > line.from && (WORD.test(previous) || previous === '\\' || previous === typed || /[.,;:!?)\]}]/.test(previous))) return null
  // Un código al principio de la línea suele ser una valla: no se cierra.
  if (typed === '`' && before === lead) return null
  // Si en la línea ya hay una apertura suelta, esto la cierra.
  const unpaired = (before.split(typed).length - 1) % 2 === 1 && !/\s$/.test(before)
  if (unpaired) return null
  return { changes: [{ from: pos, to: pos, insert: typed + typed }], anchor: pos + 1, head: pos + 1 }
}

/** `Retroceso` entre un par vacío (`(¦)`, `*¦*`) borra los dos. */
export function deletePair(state: TextState): TextEdit | null {
  if (state.anchor !== state.head || state.head === 0) return null
  const before = state.doc.charAt(state.head - 1)
  const after = state.doc.charAt(state.head)
  const marks = MARKS.has(before) && emptyMarkPair(state.doc, state.head, before) > 0
  if (!marks && (BRACKETS[before] === undefined || BRACKETS[before] !== after)) return null
  const at = state.head - 1
  return { changes: [{ from: at, to: state.head + 1, insert: '' }], anchor: at, head: at }
}

// -----------------------------------------------------------------------------
// Pegar
// -----------------------------------------------------------------------------

const URL_PROTOCOLS = new Set(['http:', 'https:', 'ftp:', 'mailto:', 'file:'])

/** ¿Es una URL que se pueda enlazar? (sin espacios y con esquema). */
export function isUrl(text: string): boolean {
  if (!text || /\s/.test(text)) return false
  try {
    return URL_PROTOCOLS.has(new URL(text).protocol)
  } catch {
    return false
  }
}

/** Pegar una URL sobre texto seleccionado (de una línea) crea `[texto](url)`. */
export function pasteUrl(state: TextState, text: string): TextEdit | null {
  if (state.anchor === state.head) return null
  const url = text.trim()
  if (!isUrl(url)) return null
  const from = Math.min(state.anchor, state.head)
  const to = Math.max(state.anchor, state.head)
  const label = state.doc.slice(from, to)
  if (label.includes('\n')) return null
  const insert = `[${label}](${url})`
  const at = from + insert.length
  return { changes: [{ from, to, insert }], anchor: at, head: at }
}

/**
 * `text` para pegarlo tal cual en una línea de código (o de HTML) que está
 * dentro de una cita: cada línea nueva lleva las marcas de la cita, salvo que
 * ya venga con ellas (lo copiado de la misma cita).
 */
export function quoteLines(lines: string[], index: number, text: string): string {
  const [quote] = splitQuote(lines[index], fencedCode(lines, index)?.depth)
  const [first, ...rest] = text.split('\n')
  const depth = quoteDepth(quote)
  if (!depth || (rest.length && rest.every((row) => quoteDepth(row) >= depth))) return text
  return [first, ...rest.map((row) => quote + row)].join('\n')
}

/**
 * Pegar una lista justo detrás de un marcador vacío: se queda el marcador de la
 * línea en vez de duplicarse. Las demás líneas pegadas toman la sangría (y la
 * cita) de esta, para que la lista entera quede en su nivel.
 */
export function collapseListMarker(state: TextState, text: string): TextEdit | null {
  const from = Math.min(state.anchor, state.head)
  const to = Math.max(state.anchor, state.head)
  const line = lineAt(state.doc, from)
  const before = state.doc.slice(line.from, from)
  const here = prefixOf(before)
  const [firstRow, ...rows] = text.split('\n')
  const pasted = prefixOf(firstRow)
  if (!here[0] || here[0] !== before || !pasted[2]) return null
  const [, lead, , marker = pasted[3]!] = here
  const task = pasted[6] ?? here[6]
  const quote = splitQuote(firstRow)[0]
  const margin = new RegExp(`^[ \\t]{0,${pasted[1].length - quote.length}}`)
  // Lo que cuelga del primer elemento sigue colgando de él, aunque su marcador sea ahora más ancho.
  let hang = ' '.repeat(Math.max(0, marker.length - pasted[3]!.length))
  const settled = rows.map((row, index) => {
    const own = (quote ? splitQuote(row)[1] : row).replace(margin, '')
    if (!own.trim()) return index === rows.length - 1 ? '' : lead.trimEnd()
    if (/^\S/.test(own)) hang = ''
    return lead + hang + own
  })
  const first = marker + (task !== undefined ? `[${task}] ` : '') + firstRow.slice(pasted[0].length)
  const insert = [first, ...settled].join('\n')
  const start = line.from + lead.length
  const at = start + insert.length
  return { changes: [{ from: start, to, insert }], anchor: at, head: at }
}

// -----------------------------------------------------------------------------
// Texto que llega del navegador
// -----------------------------------------------------------------------------

/**
 * El navegador mete espacios duros (U+00A0) al teclear espacios seguidos en
 * un `contenteditable`. En el Markdown son siempre espacios normales.
 */
export function normalizeTypedText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/ /g, ' ')
}
