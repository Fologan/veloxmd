// =============================================================================
// Moverse y borrar — funciones puras, sin DOM (las reglas de CodeMirror).
//
// - Un «carácter» es lo que se ve como uno solo: emojis compuestos y letras
//   con acento combinado se cruzan y se borran de una vez.
// - Por palabras: se salta el espacio y luego letras o signos. Al borrar no se
//   pasa de línea: en el borde se quita solo el salto.
// =============================================================================

import type { TextChange, TextEdit, TextState } from './types.js'

type Category = 'space' | 'word' | 'other'

const WORD = /[\p{Alphabetic}\p{Number}_]/u

export function categoryOf(char: string): Category {
  if (!/\S/.test(char)) return 'space'
  return WORD.test(char) ? 'word' : 'other'
}

interface SegmenterLike { segment(text: string): Iterable<{ index: number }> }
let segmenter: SegmenterLike | null | undefined

function graphemes(): SegmenterLike | null {
  if (segmenter === undefined) {
    const Segmenter = (Intl as unknown as { Segmenter?: new (locale: undefined, options: { granularity: 'grapheme' }) => SegmenterLike }).Segmenter
    segmenter = Segmenter ? new Segmenter(undefined, { granularity: 'grapheme' }) : null
  }
  return segmenter
}

/** Solo letras latinas y signos corrientes: cada unidad es un carácter visible. */
const isPlain = (code: number) => code < 0x300 && code !== 0x0d

/** Fin del carácter visible que empieza en `index` de una línea. */
export function nextCluster(text: string, index: number): number {
  if (index >= text.length) return text.length
  if (isPlain(text.charCodeAt(index)) && (index + 1 >= text.length || isPlain(text.charCodeAt(index + 1)))) return index + 1
  const engine = graphemes()
  if (!engine) {
    const code = text.charCodeAt(index)
    return code >= 0xd800 && code <= 0xdbff && index + 2 <= text.length ? index + 2 : index + 1
  }
  for (const part of engine.segment(text)) if (part.index > index) return part.index
  return text.length
}

/** Principio del carácter visible que acaba en `index` de una línea. */
export function previousCluster(text: string, index: number): number {
  if (index <= 0) return 0
  if (isPlain(text.charCodeAt(index - 1)) && (index >= text.length || isPlain(text.charCodeAt(index)))) return index - 1
  const engine = graphemes()
  if (!engine) {
    const code = text.charCodeAt(index - 1)
    return code >= 0xdc00 && code <= 0xdfff && index >= 2 ? index - 2 : index - 1
  }
  let previous = 0
  for (const part of engine.segment(text)) {
    if (part.index >= index) break
    previous = part.index
  }
  return previous
}

function lineBounds(doc: string, pos: number): { from: number; to: number; text: string } {
  const from = pos === 0 ? 0 : doc.lastIndexOf('\n', pos - 1) + 1
  let to = doc.indexOf('\n', pos)
  if (to === -1) to = doc.length
  return { from, to, text: doc.slice(from, to) }
}

/** La posición de un carácter más allá (cruza el salto de línea). */
export function moveByChar(doc: string, pos: number, direction: -1 | 1): number {
  const line = lineBounds(doc, pos)
  if (direction > 0) return pos === line.to ? Math.min(doc.length, pos + 1) : line.from + nextCluster(line.text, pos - line.from)
  return pos === line.from ? Math.max(0, pos - 1) : line.from + previousCluster(line.text, pos - line.from)
}

/** La posición de una palabra más allá: salta espacios (y saltos de línea) y luego un grupo. */
export function moveByGroup(doc: string, start: number, direction: -1 | 1): number {
  let pos = start
  let category: Category | null = null
  for (;;) {
    const next = moveByChar(doc, pos, direction)
    if (next === pos) return pos
    const found = categoryOf(doc.slice(Math.min(pos, next), Math.max(pos, next)))
    if (category === null || category === 'space') category = found
    else if (found !== category) return pos
    pos = next
  }
}

function remove(from: number, to: number): TextEdit | null {
  if (from === to) return null
  return { changes: [{ from, to, insert: '' }], anchor: from, head: from }
}

function columnsOf(text: string, tabSize: number): number {
  let columns = 0
  for (const char of text) columns += char === '\t' ? tabSize - (columns % tabSize) : 1
  return columns
}

/** Dónde acaba un `Retroceso` desde `pos`: en la sangría, un nivel entero; si no, un carácter. */
export function charDeleteStart(doc: string, pos: number, unit: number, tabSize = unit): number {
  const line = lineBounds(doc, pos)
  if (pos === line.from) return Math.max(0, pos - 1)
  const before = line.text.slice(0, pos - line.from)
  if (/^[ \t]+$/.test(before)) {
    if (before.endsWith('\t')) return pos - 1
    const columns = columnsOf(before, tabSize)
    const drop = columns % unit || unit
    let at = pos
    for (let i = 0; i < drop && doc[at - 1] === ' ' && at > line.from; i++) at--
    return at
  }
  return line.from + previousCluster(line.text, pos - line.from)
}

/** `Ctrl+Retroceso` / `Ctrl+Supr`: hasta dónde se borra, sin cruzar la línea. */
export function groupDeleteEnd(doc: string, start: number, direction: -1 | 1): number {
  const line = lineBounds(doc, start)
  let pos = start
  let category: Category | null = null
  for (;;) {
    if (pos === (direction > 0 ? line.to : line.from)) {
      if (pos === start) return Math.max(0, Math.min(doc.length, pos + direction))
      return pos
    }
    const next = moveByChar(doc, pos, direction)
    const char = doc.slice(Math.min(pos, next), Math.max(pos, next))
    const found = categoryOf(char)
    if (category !== null && found !== category) return pos
    // Un espacio suelto junto al cursor se borra con la palabra.
    if (char !== ' ' || pos !== start) category = found
    pos = next
  }
}

export type DeleteUnit = 'character' | 'word' | 'line'

/** Borra la selección o, sin ella, un carácter, una palabra o hasta el borde de la línea. */
export function deleteText(state: TextState, direction: -1 | 1, unit: DeleteUnit, indentWidth = 2, tabSize = indentWidth): TextEdit | null {
  const from = Math.min(state.anchor, state.head)
  const to = Math.max(state.anchor, state.head)
  if (from !== to) return remove(from, to)
  const { doc, head } = state
  let target: number
  if (unit === 'word') target = groupDeleteEnd(doc, head, direction)
  else if (unit === 'line') {
    const line = lineBounds(doc, head)
    target = direction > 0 ? line.to : line.from
    // Ya en el borde: se une con la línea vecina.
    if (target === head) target = Math.max(0, Math.min(doc.length, head + direction))
  } else target = direction > 0 ? moveByChar(doc, head, 1) : charDeleteStart(doc, head, indentWidth, tabSize)
  return remove(Math.min(head, target), Math.max(head, target))
}

/**
 * El grupo (palabra, signos o espacios) que hay bajo `pos`, sin salir de la
 * línea: lo que selecciona un doble clic. `bias` es el lado del ratón.
 */
export function groupAt(doc: string, pos: number, bias: -1 | 1 = 1): { from: number; to: number } {
  const line = lineBounds(doc, pos)
  if (line.from === line.to) return { from: pos, to: pos }
  let side = bias
  if (pos === line.from) side = 1
  else if (pos === line.to) side = -1
  let from = pos
  let to = pos
  if (side < 0) from = moveByChar(doc, pos, -1)
  else to = moveByChar(doc, pos, 1)
  const category = categoryOf(doc.slice(from, to))
  while (from > line.from) {
    const previous = moveByChar(doc, from, -1)
    if (categoryOf(doc.slice(previous, from)) !== category) break
    from = previous
  }
  while (to < line.to) {
    const next = moveByChar(doc, to, 1)
    if (categoryOf(doc.slice(to, next)) !== category) break
    to = next
  }
  return { from, to }
}

/** La línea entera con su salto (triple clic). */
export function lineRangeAt(doc: string, pos: number): { from: number; to: number } {
  const line = lineBounds(doc, pos)
  return { from: line.from, to: Math.min(doc.length, line.to + 1) }
}

// -----------------------------------------------------------------------------
// Enter y sangría
// -----------------------------------------------------------------------------

const OPENERS: Record<string, string> = { '(': ')', '[': ']', '{': '}' }

/**
 * `Enter` en un párrafo: conserva la sangría, se come el espacio que quedaba a
 * la derecha del cursor y entre un par vacío (`{¦}`) abre una línea en medio.
 */
export function newlineAndIndent(state: TextState, indent: string): TextEdit {
  const { doc } = state
  let from = Math.min(state.anchor, state.head)
  let to = Math.max(state.anchor, state.head)
  const line = lineBounds(doc, from)
  const lead = /^[ \t]*/.exec(line.text)![0].slice(0, from - line.from)
  const opens = from === to && OPENERS[doc.charAt(from - 1)] === doc.charAt(from) && doc.charAt(from) !== ''
  const end = lineBounds(doc, to).to
  while (to < end && /\s/.test(doc[to])) to++
  if (opens) {
    const insert = `\n${lead}${indent}\n${lead}`
    const at = from + 1 + lead.length + indent.length
    return { changes: [{ from, to, insert }], anchor: at, head: at }
  }
  // Una línea que solo tenía sangría se queda vacía al dejarla atrás.
  if (from > line.from && !/\S/.test(doc.slice(line.from, from))) from = line.from
  const at = from + 1 + lead.length
  return { changes: [{ from, to, insert: `\n${lead}` }], anchor: at, head: at }
}

function selectedLines(state: TextState): Array<{ from: number; text: string }> {
  const start = Math.min(state.anchor, state.head)
  const end = Math.max(state.anchor, state.head)
  const out: Array<{ from: number; text: string }> = []
  let line = lineBounds(state.doc, start)
  for (;;) {
    // Una selección que acaba al principio de una línea no la incluye.
    if (out.length && line.from === end) break
    out.push({ from: line.from, text: line.text })
    if (line.to >= end || line.to >= state.doc.length) break
    line = lineBounds(state.doc, line.to + 1)
  }
  return out
}

/** `pos` tras `changes`; en el punto de una inserción se queda detrás de ella. */
function mapForward(changes: TextChange[], pos: number): number {
  let delta = 0
  for (const change of changes) {
    if (change.to <= pos) delta += change.insert.length - (change.to - change.from)
    else if (change.from < pos) return change.from + delta + change.insert.length
    else break
  }
  return pos + delta
}

/** `Tab` y `Mayús+Tab` con selección (o Mayús+Tab sin ella): sangra las líneas y mantiene lo seleccionado. */
export function indentLines(state: TextState, reverse: boolean, unit: string): TextEdit | null {
  const width = unit === '\t' ? 1 : unit.length
  const changes: TextChange[] = []
  for (const { from, text } of selectedLines(state)) {
    if (!reverse) {
      if (/\S/.test(text)) changes.push({ from, to: from, insert: unit })
      continue
    }
    const drop = text.startsWith('\t') ? 1 : /^ */.exec(text)![0].slice(0, unit === '\t' ? 4 : width).length
    if (drop) changes.push({ from, to: from + drop, insert: '' })
  }
  if (!changes.length) return null
  return { changes, anchor: mapForward(changes, state.anchor), head: mapForward(changes, state.head) }
}
