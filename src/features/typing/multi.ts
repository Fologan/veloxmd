// =============================================================================
// Varios cursores — función pura, sin DOM.
//
// El editor guarda el cursor principal (la selección del navegador) y una
// lista de cursores extra (offsets planos). Al teclear, borrar o pulsar Enter
// el mismo cambio se aplica en todos, en un único paso de deshacer.
// =============================================================================

import type { TextChange } from './types.js'

export interface Caret {
  anchor: number
  head: number
}

export type MultiOp =
  | { kind: 'insert'; text: string }
  | { kind: 'deleteBackward' }
  | { kind: 'deleteForward' }

export interface MultiResult {
  changes: TextChange[]
  /** Los cursores tras el cambio, en el mismo orden que la entrada. */
  carets: number[]
}

function previousBoundary(doc: string, pos: number): number {
  if (pos <= 0) return 0
  const code = doc.charCodeAt(pos - 1)
  // Par sustituto (emoji y otros fuera del plano básico).
  if (code >= 0xdc00 && code <= 0xdfff && pos >= 2) return pos - 2
  return pos - 1
}

function nextBoundary(doc: string, pos: number): number {
  if (pos >= doc.length) return doc.length
  const code = doc.charCodeAt(pos)
  if (code >= 0xd800 && code <= 0xdbff && pos + 2 <= doc.length) return pos + 2
  return pos + 1
}

/** Aplica `op` en todos los cursores. Los que caen en el mismo sitio se funden. */
export function multiCursorEdit(doc: string, carets: Caret[], op: MultiOp): MultiResult {
  const ranges = carets.map((caret, owner) => {
    let from = Math.min(caret.anchor, caret.head)
    let to = Math.max(caret.anchor, caret.head)
    let insert = ''
    if (op.kind === 'insert') insert = op.text
    else if (from === to) {
      if (op.kind === 'deleteBackward') from = previousBoundary(doc, from)
      else to = nextBoundary(doc, to)
    }
    return { owner, from, to, insert }
  })
  ranges.sort((a, b) => a.from - b.from || a.to - b.to)

  // Quita los solapes: el segundo se recorta o se funde con el primero.
  const kept: typeof ranges = []
  const mergedInto = new Map<number, number>()
  for (const range of ranges) {
    const last = kept[kept.length - 1]
    if (last && range.from < last.to) {
      mergedInto.set(range.owner, last.owner)
      continue
    }
    if (last && range.from === last.from && range.to === last.to) {
      mergedInto.set(range.owner, last.owner)
      continue
    }
    kept.push(range)
  }

  const positions = new Map<number, number>()
  let delta = 0
  const changes: TextChange[] = []
  for (const range of kept) {
    if (range.from !== range.to || range.insert) changes.push({ from: range.from, to: range.to, insert: range.insert })
    positions.set(range.owner, range.from + delta + range.insert.length)
    delta += range.insert.length - (range.to - range.from)
  }
  const result = carets.map((_, owner) => positions.get(owner) ?? positions.get(mergedInto.get(owner) ?? -1) ?? 0)
  return { changes, carets: result }
}

/** Mueve un offset plano por los `changes` aplicados (sesgo a la derecha). */
export function mapThrough(changes: TextChange[], pos: number): number {
  let delta = 0
  for (const change of [...changes].sort((a, b) => a.from - b.from)) {
    if (change.to <= pos) delta += change.insert.length - (change.to - change.from)
    else if (change.from < pos) return change.from + delta + change.insert.length
    else break
  }
  return pos + delta
}

// -----------------------------------------------------------------------------
// Seleccionar la siguiente aparición (Ctrl+Mayús+D) y todas (Ctrl+Mayús+L)
// -----------------------------------------------------------------------------

const WORD_CHAR = /[\p{L}\p{N}_]/u

/** Palabra bajo `pos` (o pegada a él), o `null`. */
export function wordRangeAt(doc: string, pos: number): { from: number; to: number } | null {
  let from = pos
  let to = pos
  while (from > 0 && WORD_CHAR.test(doc[from - 1])) from--
  while (to < doc.length && WORD_CHAR.test(doc[to])) to++
  return from < to ? { from, to } : null
}

/**
 * Siguiente aparición de `text` tras `after` (dando la vuelta al final), que no
 * esté ya en `taken`. Con `wholeWord`, solo palabras completas (como hace
 * CodeMirror cuando la primera selección salió de una palabra).
 */
export function nextOccurrence(
  doc: string,
  text: string,
  after: number,
  taken: Array<{ from: number; to: number }>,
  wholeWord = false,
): { from: number; to: number } | null {
  if (!text) return null
  const isTaken = (from: number) => taken.some((range) => range.from === from)
  const isWhole = (from: number) => !wholeWord
    || ((from === 0 || !WORD_CHAR.test(doc[from - 1])) && (from + text.length >= doc.length || !WORD_CHAR.test(doc[from + text.length])))
  const scan = (start: number, end: number) => {
    for (let at = doc.indexOf(text, start); at !== -1 && at <= end; at = doc.indexOf(text, at + 1)) {
      if (!isTaken(at) && isWhole(at)) return { from: at, to: at + text.length }
    }
    return null
  }
  return scan(after, doc.length) ?? scan(0, after)
}

/** Todas las apariciones de `text`. */
export function allOccurrences(doc: string, text: string, wholeWord = false): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = []
  let next = nextOccurrence(doc, text, 0, out, wholeWord)
  while (next && !out.some((range) => range.from === next!.from)) {
    out.push(next)
    next = nextOccurrence(doc, text, next.to, out, wholeWord)
  }
  return out.sort((a, b) => a.from - b.from)
}
