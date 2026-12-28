// =============================================================================
// Varios cursores — función pura, sin DOM.
//
// El editor guarda el cursor principal (la selección del navegador) y una
// lista de cursores extra (offsets planos). Al teclear, borrar, pulsar Enter o
// dar formato, el cambio se aplica en todos, en un único paso de deshacer.
// =============================================================================

import { composeEdits, renumberList } from './commands.js'
import { applyEdit } from './rules.js'
import type { TextChange, TextEdit, TextState } from './types.js'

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

type Rule = (state: TextState) => TextEdit | null

export interface MultiEdit {
  changes: TextChange[]
  /** Los cursores tras el cambio, en el mismo orden que la entrada. */
  carets: Caret[]
}

/** Lo que una regla hace en un cursor, y el tramo del texto que toca. */
interface OwnEdit extends TextEdit {
  from: number
  to: number
  /** Letras de más tras sus cambios. */
  grown: number
}

const grownBy = (changes: TextChange[]) => changes.reduce((sum, { from, to, insert }) => sum + insert.length - (to - from), 0)
const sameChanges = (a: TextChange[], b: TextChange[]) =>
  a.length === b.length && a.every(({ from, to, insert }, i) => from === b[i].from && to === b[i].to && insert === b[i].insert)

/**
 * Junta lo que una regla hace en cada cursor, calculado todo sobre el mismo
 * texto (`null`: nada). Dos cambios iguales se hacen una vez; si dos se pisan,
 * vale el del cursor que va antes en la lista y el otro solo se mueve.
 */
function mergeEdits(carets: Caret[], edits: Array<TextEdit | null>): MultiEdit {
  const kept: OwnEdit[] = []
  const owners = carets.map((caret, index) => {
    const own = edits[index]
    if (!own) return null
    const from = Math.min(...own.changes.map((change) => change.from), own.changes.length ? Infinity : caret.head)
    const to = Math.max(...own.changes.map((change) => change.to), own.changes.length ? 0 : caret.head)
    if (own.changes.length) {
      const same = kept.find((other) => sameChanges(other.changes, own.changes))
      if (same) return { ...own, from, to, grown: same.grown, as: same }
      if (kept.some((other) => from < other.to && other.from < to)) return null
    }
    const entry = { ...own, from, to, grown: grownBy(own.changes) }
    if (own.changes.length) kept.push(entry)
    return { ...entry, as: entry }
  })
  kept.sort((a, b) => a.from - b.from || a.to - b.to)
  const all = kept.flatMap((entry) => entry.changes)

  const place = (index: number, pos: number): number => {
    const own = owners[index]
    if (!own) return mapThrough(all, pos)
    const order = kept.indexOf(own.as)
    const end = own.to + own.grown
    // Dentro de lo suyo, cuentan los cambios de delante; fuera, los que caen antes de ese punto del texto original.
    const inside = order >= 0 && pos >= own.from && pos <= end
    const original = pos > end ? pos - own.grown : pos
    return pos + kept.reduce((sum, other, at) => {
      if (at === order) return sum
      return sum + (inside ? (at < order ? other.grown : 0) : grownBy(other.changes.filter((change) => change.to <= original)))
    }, 0)
  }
  return {
    changes: all,
    carets: carets.map((caret, index) => {
      const { anchor, head } = owners[index] ?? caret
      return { anchor: place(index, anchor), head: place(index, head) }
    }),
  }
}

/**
 * Aplica una regla en cada cursor. `listRule` va por delante y, donde se
 * aplica, la lista se renumera. `null` si no hay nada que hacer en ninguno.
 */
export function editAtCarets(doc: string, carets: Caret[], rule: Rule, listRule: Rule = () => null): MultiEdit | null {
  const listed = carets.map((caret) => listRule({ doc, ...caret }))
  const edits = carets.map((caret, index) => listed[index] ?? rule({ doc, ...caret }))
  if (edits.every((entry) => !entry)) return null
  let { changes, carets: placed } = mergeEdits(carets, edits)
  listed.forEach((entry, index) => {
    if (!entry) return
    const { anchor, head } = placed[index]
    const done = { changes, anchor, head }
    const renumber = renumberList(applyEdit(doc, done), head, anchor, head)
    if (!renumber) return
    changes = composeEdits(doc, done, renumber).changes
    const moved = (pos: number) => mapThrough(renumber.changes, pos)
    placed = placed.map((caret) => ({ anchor: moved(caret.anchor), head: moved(caret.head) }))
  })
  return { changes, carets: placed }
}

/** Da formato en cada cursor. Si a alguno le falta, se pone donde falta; si todos lo tienen, se quita. */
export function formatAtCarets(doc: string, carets: Caret[], format: Rule): MultiEdit | null {
  const edits = carets.map((caret) => format({ doc, ...caret }))
  if (edits.every((entry) => !entry)) return null
  const adds = (entry: TextEdit | null) => entry?.changes.some((change) => change.insert) ?? false
  return mergeEdits(carets, edits.some(adds) ? edits.map((entry) => (adds(entry) ? entry : null)) : edits)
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
