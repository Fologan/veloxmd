// =============================================================================
// Ediciones que conservan las celdas de una tabla.
//
// Para el editor una barra es una letra más: con varias celdas elegidas, una
// tecla se llevaría sus barras y dejaría el resto de la fila en otra columna.
// Aquí una edición que toca una tabla se rehace celda a celda. Todo es puro:
// una nota son sus líneas y qué es cada una dentro de una tabla.
// =============================================================================

import type { TextChange, TextEdit, TextState } from '../../typing/index.js'
import { areRows, barsIn, cellsOf, cutCells, fillRow, forCell, isDashes } from './cells.js'

/** Qué es una línea dentro de una tabla. Los guiones son la raya bajo el encabezado, y las demás de una dibujada. */
export type TableLineKind = 'header' | 'dashes' | 'body'

export interface TableNote {
  readonly lines: readonly string[]
  kindOf(line: number): TableLineKind | undefined
}

/** Una edición con los demás cursores, que van donde va su texto. */
export interface GuardedEdit extends TextEdit { others?: number[] }

export interface KeepOptions {
  /** Viene de fuera (pegado, soltado…): sus barras son texto. Tecleada, una barra es una barra. */
  pasted?: boolean
  /** La hace un comando que escribe en varios sitios: `fitting` ya vio dónde cabe. */
  command?: boolean
  /** El mismo cambio en muchos sitios, con varios cursores: nadie eligió escribir entre los guiones. */
  repeated?: boolean
  /** Es un reemplazo del panel de buscar. */
  replaced?: boolean
}

interface Place { line: number; offset: number }

function placeIn(lines: readonly string[], at: number): Place {
  let line = 0
  while (at > lines[line].length) at -= lines[line++].length + 1
  return { line, offset: at }
}

/** Primera y última línea de la tabla en la que está `line`. Una dibujada tiene también una raya sobre el encabezado. */
function tableAt({ kindOf }: TableNote, line: number): [number, number] {
  const isFirst = (line: number) => kindOf(kindOf(line) === 'dashes' ? line + 1 : line) === 'header'
    && !(kindOf(line) === 'header' && kindOf(line - 1) === 'dashes')
  let [first, last] = [line, line]
  while (kindOf(first - 1) && !isFirst(first)) first--
  while (kindOf(last + 1) && !isFirst(last + 1)) last++
  return [first, last]
}

/** Dónde queda un sitio del texto tras unos cambios: antes de lo que se escribe justo ahí, o detrás (`after`). */
const moved = (changes: readonly TextChange[], at: number, after = false) =>
  changes.reduce((to, { from, to: end, insert }) => (from < at || (after && from === at) ? to + insert.length - end + from : to), at)

// ── Comandos ────────────────────────────────────────────────────────────────

/**
 * Lo que escribe un comando, sin lo que no cabe: un encabezado o una lista van
 * junto a una tabla, pero dentro de una fila la romperían; una cita o un bloque
 * de código van alrededor de toda ella. `null` si no queda nada que hacer.
 */
export function fitting(note: TableNote, edit: TextEdit, selection: Pick<TextState, 'anchor' | 'head'>): TextEdit | null {
  const { lines, kindOf } = note
  const { changes } = edit
  const places = changes.map(({ from }) => placeIn(lines, from))
  const lastLine = placeIn(lines, changes[changes.length - 1].to).line
  const hasRoom = ({ from, to, insert }: TextChange, i: number) => {
    const { line, offset } = places[i]
    const end = placeIn(lines, to)
    const inTables = [line, end.line].filter((one) => kindOf(one))
    if (!insert || !inTables.length) return true
    const isAround = inTables.every((inside) => {
      const [first, last] = tableAt(note, inside)
      return places[0].line <= first && lastLine >= last
    })
    if (insert.includes('\n')) return isAround || areRows(insert)
    if (isAround && /^(>.*|\s+)$/.test(insert)) return true
    const cells = line !== end.line || kindOf(line) === 'dashes' ? [] : cellsOf(lines[line])
    // De una celda a otra, como un enlace, las dos serían una.
    if (from < to) return cells.some((cell) => cell.start <= offset && end.offset <= cell.end)
    return cells.length > 0 && cells[0].start <= offset && offset <= cells[cells.length - 1].end
  }
  const without = changes.flatMap((change, i) => (hasRoom(change, i) ? [] : [i]))
  if (!without.length) return edit
  // La mitad de lo que va en una fila no sirve de nada.
  const kept = changes.filter((_, i) => !without.some((other) => places[other].line === places[i].line))
  if (!kept.length || without.some((i) => changes[i].insert.includes('\n'))) return null
  return { changes: kept, anchor: moved(kept, selection.anchor), head: moved(kept, selection.head) }
}

/**
 * Lo que hace `rule` (negrita, por ejemplo) a lo elegido cuando son varias
 * celdas: cada una lleva sus marcas, que de una celda a otra no se verían.
 */
export function formatCells({ lines, kindOf }: TableNote, rule: (state: TextState) => TextEdit | null, state: TextState): TextEdit | null {
  const [first, last] = [Math.min(state.anchor, state.head), Math.max(state.anchor, state.head)]
  const pieces: Array<{ from: number; to: number; isText: boolean }> = []
  let start = 0
  lines.forEach((line, i) => {
    const isText = !kindOf(i)
    const rooms = isText ? [{ from: 0, to: line.length }] : kindOf(i) === 'dashes' ? [] : cellsOf(line)
    for (const room of rooms) {
      const [from, to] = [Math.max(first, start + room.from), Math.min(last, start + room.to)]
      const before = pieces[pieces.length - 1]
      if (isText && before?.isText && i && !kindOf(i - 1)) before.to = Math.max(before.to, to)
      else if (from < to) pieces.push({ from, to, isText })
    }
    start += line.length + 1
  })
  const edits = pieces.map(({ from, to }) => rule({ ...state, anchor: from, head: to })).filter((edit) => edit !== null)
  if (pieces.length === 1) return edits[0] ?? null
  // Si solo algunas la tienen, se pone en las que faltan. Si todas, se quita.
  const adding = edits.filter(({ changes }) => changes.some(({ insert }) => insert))
  const changes = (adding.length ? adding : edits).flatMap((edit) => edit.changes)
  if (!changes.length) return null
  // Con todas las marcas dentro: si no, lo siguiente que se haga quitaría unas y dejaría otras.
  const [anchor, head] = [state.anchor, state.head].map((at) => moved(changes, at, at === last))
  return { changes, anchor, head }
}

// ── Tablas pegadas en el texto ──────────────────────────────────────────────

/**
 * Una tabla que se pega en un texto va en líneas propias y deja el cursor en su
 * última celda: detrás de la última barra, lo que se escriba no se vería.
 */
export function placeTable(lines: readonly string[], edit: TextEdit): TextEdit {
  const [{ from, to, insert }] = edit.changes
  const rows = insert.trimEnd().split('\n')
  if (!cellsOf(rows[0]).length || !isDashes(rows[1] ?? '')) return edit
  const [start, end] = [placeIn(lines, from), placeIn(lines, to)]
  // Pegada a otra tabla, las dos serían una.
  const gap = (text: string, beside = '') => (text.trim() ? '\n\n' : cellsOf(beside).length ? '\n' : '')
  const before = gap(lines[start.line].slice(0, start.offset), lines[start.line - 1])
  const lastRow = rows[rows.length - 1]
  const last = cellsOf(lastRow).pop()
  if (!last) return { changes: [{ from, to, insert: before + insert }], anchor: edit.anchor + before.length, head: edit.head + before.length }
  const after = gap(lines[end.line].slice(end.offset), lines[end.line + 1])
  const head = from + before.length + insert.trimEnd().length - lastRow.length + last.to
  return { changes: [{ from, to, insert: before + (after ? insert.trimEnd() : insert) + after }], anchor: head, head }
}

// ── Escribir, borrar y pegar ────────────────────────────────────────────────

/** Unos cambios en orden. Lo que se borra línea tras línea es una sola pieza: por separado, el texto de debajo acabaría en una fila. */
function inOrder(changes: readonly TextChange[]): TextChange[] {
  const pieces: TextChange[] = []
  for (const change of [...changes].sort((a, b) => a.from - b.from)) {
    const last = pieces[pieces.length - 1]
    if (last && !last.insert && !change.insert && last.to === change.from) pieces[pieces.length - 1] = { ...last, to: change.to }
    else pieces.push(change)
  }
  return pieces
}

interface KeptChange { changes: TextChange[]; head: number }

/** Dos cambios de la misma fila pueden pedir la misma barra de fuera: se escribe una vez. De lo que no son barras no se quita nada. */
function shareBars(kept: KeptChange[]): void {
  const bars = new Map<string, TextChange>()
  for (const alone of kept) {
    alone.changes = alone.changes.map((change) => {
      if (/[^\s|]/.test(change.insert)) return change
      const key = `${change.from} ${change.to} ${change.insert}`
      const same = bars.get(key)
      if (!same) bars.set(key, change)
      return same ?? change
    })
  }
}

/**
 * Una edición sobre una tabla, sin llevarse sus barras ni escribir junto a
 * ellas. `null` si no queda nada que hacer. Sin nada que cambiar devuelve la
 * misma edición.
 */
export function keepCells(note: TableNote, edit: GuardedEdit, options: KeepOptions = {}): GuardedEdit | null {
  const { pasted = false, command = false, repeated = false, replaced = false } = options
  if (edit.changes.length === 1 && !repeated && !replaced) return keepChange(note, edit, pasted, !pasted)
  const changes = inOrder(edit.changes)
  const kept = changes.map((change): KeptChange => {
    const { from, to, insert } = change
    const alone = { changes: [change], anchor: from + insert.length, head: from + insert.length }
    const nothing = { changes: [], head: from }
    if (command && insert) return alone
    if (repeated || replaced) {
      const [start, end] = [placeIn(note.lines, from), placeIn(note.lines, to)]
      const chosen = start.line === end.line ? note.lines[start.line].slice(start.offset, end.offset) : null
      // Quien busca una barra quiere cambiar la tabla.
      if (replaced && barsIn(chosen ?? '')) return alone
      const kind = chosen === null ? undefined : note.kindOf(start.line)
      if (kind === 'dashes' || (kind && !insert && /^[|│║]$/.test(chosen!))) return nothing
    }
    return keepChange(note, alone, pasted) ?? nothing
  })
  if (kept.every((alone, i) => alone.changes.length === 1 && alone.changes[0] === changes[i])) return edit

  shareBars(kept)
  const all = [...new Set(kept.flatMap((alone) => alone.changes))].sort((a, b) => a.from - b.from || a.to - b.to)
  if (!all.length || all.some(({ from }, i) => i > 0 && from < all[i - 1].to)) return null
  const follow = placesAfter(changes, kept, all)
  return { ...edit, changes: all, anchor: follow(edit.anchor), head: follow(edit.head), others: edit.others?.map(follow) }
}

/**
 * Dónde queda un sitio de después de unos cambios cuando cada uno se conserva a
 * su manera (`kept`) y entre todos son `all`: al final de lo que escribe uno, o
 * en el texto que hay entre ellos. Con una letra en cada línea de un libro hay
 * miles, así que se busca por mitades.
 */
function placesAfter(changes: readonly TextChange[], kept: readonly KeptChange[], all: readonly TextChange[]): (place: number) => number {
  const growths = (some: readonly TextChange[]) => {
    let length = 0
    return [0, ...some.map(({ from, to, insert }) => (length += insert.length - to + from))]
  }
  const [before, after] = [growths(changes), growths(all)]
  const indexOf = new Map(all.map((change, i) => [change, i]))
  const firstIn = (some: readonly TextChange[], is: (change: TextChange, i: number) => boolean) => {
    let [low, high] = [0, some.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (is(some[middle], middle)) high = middle
      else low = middle + 1
    }
    return low
  }
  const inText = (at: number) => at + after[firstIn(all, ({ from }) => from >= at)]
  return (place) => {
    const i = firstIn(changes, ({ from, insert }, i) => place <= from + insert.length + before[i])
    const change = changes[i]
    if (!change || place - before[i] < change.from) return inText(place - before[i])
    // Lo escrito va en el primero de sus cambios.
    const { head, changes: [first] } = kept[i]
    return first ? head + after[indexOf.get(first)!] : inText(head)
  }
}

/** Lo que las reglas necesitan saber de una edición de un solo cambio. */
interface Reading {
  note: TableNote
  edit: GuardedEdit
  pasted: boolean
  byHand: boolean
  from: number
  to: number
  insert: string
  start: Place
  end: Place
  inLine: boolean
  /** Acaba más abajo de la tabla donde empieza. */
  beyond: boolean
  /** La tabla donde empieza y, si es otra, aquella donde acaba: primera y última línea. Una elegida entera es texto como cualquier otro. */
  head: [number, number] | null
  tail: [number, number] | null
  columns: number
  isRows: boolean
  /** Lo que queda de la última línea. */
  rest: string
}

function read(note: TableNote, edit: GuardedEdit, pasted: boolean, byHand: boolean): Reading {
  const { lines, kindOf } = note
  const [{ from, to, insert }] = edit.changes
  const start = placeIn(lines, from)
  const end = placeIn(lines, to)
  const inLine = start.line === end.line
  let head = kindOf(start.line) ? tableAt(note, start.line) : null
  let tail = kindOf(end.line) && !(head && end.line <= head[1]) ? tableAt(note, end.line) : null
  const first = (head ?? tail)?.[0]
  const columns = first === undefined ? 0 : cellsOf(lines[kindOf(first) === 'dashes' ? first + 1 : first]).length
  const beyond = head !== null && end.line > head[1]
  const atEnd = end.offset === lines[end.line].length
  if (head && head[0] === start.line && !start.offset && !inLine && (beyond || (end.line === head[1] && atEnd))) head = null
  if (tail && tail[1] === end.line && atEnd) tail = null
  return {
    note, edit, pasted, byHand, from, to, insert, start, end, inLine, beyond, head, tail, columns,
    isRows: areRows(insert),
    rest: lines[end.line].slice(end.offset),
  }
}

const startOf = ({ lines }: TableNote, line: number) => {
  let start = 0
  for (let i = 0; i < line; i++) start += lines[i].length + 1
  return start
}

const isAtEnd = ({ lines }: TableNote, { line, offset }: Place) => offset === lines[line].length

/** La misma edición, u otra, con el cursor en otro sitio. */
const withCaret = (edit: GuardedEdit, caret: number, changes = edit.changes): GuardedEdit => ({ ...edit, changes, anchor: caret, head: caret })

/** Dónde acaba una celda (la última, u otra) de una fila o de la que hay sobre los guiones. Sobre el encabezado no hay ninguna: la primera. */
function endOfRow(note: TableNote, line: number, index = -1): number {
  const { lines, kindOf } = note
  while (kindOf(line) === 'dashes') line--
  if (!kindOf(line)) return startOf(note, line + 2) + cellsOf(lines[line + 2])[0].from
  const cells = cellsOf(lines[line])
  return startOf(note, line) + ((cells.at(index) ?? cells.at(-1))?.to ?? 0)
}

/** Una regla da la edición como tiene que ser, `null` para no hacer nada o `undefined` para dejárselo a la siguiente. */
type Rule = (reading: Reading) => GuardedEdit | null | undefined

function keepChange(note: TableNote, edit: GuardedEdit, pasted: boolean, byHand = false): GuardedEdit | null {
  const reading = read(note, edit, pasted, byHand)
  if (!reading.head && !reading.tail) return edit
  for (const rule of RULES) {
    const kept = rule(reading)
    if (kept !== undefined) return kept
  }
  return cellByCell(reading)
}

/** Más filas para una tabla: sin los guiones que traigan bajo un encabezado y con una celda por columna. */
function moreRows({ edit, from, to, insert, columns }: Reading, before: string, after: string): GuardedEdit | null {
  const rows = insert.split('\n').filter((line) => line.trim() && !/^\s*[┌├└╔╠╚]/.test(line))
    .filter((line, i) => i !== 1 || !isDashes(line))
    .map((line) => (cellsOf(line).length < columns ? fillRow(line, columns) : line))
  if (!rows.length) return null
  const text = before + rows.join('\n') + after
  // Detrás de lo escrito, el cursor va en su última celda.
  const isAfter = edit.head === from + insert.length
  if (text === insert && !isAfter) return edit
  const lastRow = rows[rows.length - 1]
  const last = from + text.length - after.length - lastRow.length + cellsOf(lastRow).pop()!.to
  return { ...edit, changes: [{ from, to, insert: text }], anchor: isAfter ? last : edit.anchor, head: isAfter ? last : edit.head }
}

/** Al final de una fila se sigue escribiendo a mano. Antes o después caben otras filas y, en los bordes de la tabla, cualquier texto. */
const atTheEdge: Rule = (reading) => {
  const { note, edit, byHand, from, to, insert, start, head, columns, isRows } = reading
  if (from !== to || !head) return undefined
  const kind = note.kindOf(start.line)
  if (isAtEnd(note, start)) {
    if (!insert.includes('\n') && (byHand || cellsOf(note.lines[start.line]).length < columns)) return edit
    if (insert.startsWith('\n') && isRows && kind !== 'header') return moreRows(reading, '\n', '')
    if (insert.startsWith('\n') && start.line === head[1]) return edit
  }
  if (!start.offset && insert.endsWith('\n')) {
    if (isRows && kind === 'body') return moreRows(reading, '', '\n')
    if (!isRows && start.line === head[0]) return edit
  }
  return undefined
}

/** ¿Una línea de guiones lo sigue siendo? Sin barras fuera, tienen que ser tres. */
const areDashes = (row: string) =>
  isDashes(row) && (/^\s*\|.*\|\s*$/.test(row) || cellsOf(row).every(({ from, to }) => row.slice(from, to).includes('---')))

/**
 * Entre los guiones se elige cómo se alinea una columna, y nada más: las
 * palabras van a su encabezado. Sin guiones, o con un espacio en medio, no
 * habría tabla. Una raya dibujada se queda como está.
 */
const inTheDashes: Rule = ({ note: { lines, kindOf }, edit, from, to, insert, start, end, inLine }) => {
  if (!inLine || kindOf(start.line) !== 'dashes') return undefined
  const row = lines[start.line]
  if (!/^[-:| ]*$/.test(insert) || !row.includes('-')) return insert.trim() ? undefined : null
  if (barsIn(insert + row.slice(start.offset, end.offset)) || (from < to && insert.trim())) return edit
  return areDashes(row) && !areDashes(row.slice(0, start.offset) + insert + row.slice(end.offset)) ? null : edit
}

/** Se va una barra sola: es lo que se quiere. */
const aBar: Rule = ({ note: { lines }, edit, from, to, insert, start, end, inLine }) => {
  const isInCell = inLine && cellsOf(lines[start.line]).some((cell) => cell.start <= start.offset && end.offset <= cell.end)
  return inLine && to - from === 1 && !insert && !isInCell ? edit : undefined
}

/** Tantas barras como había: cada celda recibe la suya. */
const barsForBars: Rule = ({ note: { lines }, edit, from, to, insert, start, end, inLine }) => {
  if (!inLine || insert.includes('\n')) return undefined
  const row = lines[start.line]
  const bars = barsIn(row.slice(start.offset, end.offset))
  const isSame = cellsOf(row.slice(0, start.offset) + insert + row.slice(end.offset)).length === cellsOf(row).length
  return from < to && bars && bars === barsIn(insert) && isSame ? edit : undefined
}

/** Líneas enteras por otras: cambian de sitio, son más filas, o son las últimas de la tabla y queda una vacía. */
const linesForLines: Rule = (reading) => {
  const { note, edit, from, to, insert, start, end, inLine, beyond, head, isRows, rest } = reading
  if (from === to || !insert.includes('\n') || start.offset || (end.offset && !isAtEnd(note, end))) return undefined
  const sorted = (text: string) => text.split('\n').sort().join('\n')
  if (sorted(insert) === sorted(note.lines.join('\n').slice(from, to))) return edit
  if (note.kindOf(start.line) !== 'body') return undefined
  if (isRows) return moreRows(reading, '', end.offset || inLine ? '' : beyond && rest.trim() ? '\n\n' : '\n')
  return !insert.trim() && end.line === head?.[1] && isAtEnd(note, end) ? edit : undefined
}

/** Se van unas filas enteras, y con ellas lo que tienen debajo. */
const rowsAway: Rule = ({ note, edit, from, to, insert, start, end, inLine, beyond, head, tail, rest }) => {
  const { lines, kindOf } = note
  if (inLine || tail) return undefined
  if (!start.offset && kindOf(start.line) === 'body' && beyond) {
    // Justo debajo de la tabla, lo que queda sería una fila más.
    const isGlued = (insert.includes('\n') ? insert.split('\n')[0] : insert + rest).trim() !== ''
    return isGlued ? withCaret(edit, from + insert.length + 1, [{ from, to, insert: `\n${insert}` }]) : edit
  }
  if (insert) return undefined
  if (!start.offset && kindOf(start.line) === 'body' && !end.offset) {
    return withCaret(edit, kindOf(end.line) === 'body' ? from + cellsOf(lines[end.line])[0].from : endOfRow(note, start.line - 1))
  }
  const isFromEnd = isAtEnd(note, start) && (start.line === head?.[1] || kindOf(start.line + 1) === 'body')
  return isFromEnd && isAtEnd(note, end) ? withCaret(edit, endOfRow(note, start.line)) : undefined
}

const RULES: readonly Rule[] = [atTheEdge, inTheDashes, aBar, barsForBars, linesForLines, rowsAway]

/** Se va lo elegido de cada celda, y lo que se escribe va en la primera. */
function cellByCell({ note, edit, pasted, from, to, insert, start, end, inLine, beyond, head, tail, rest }: Reading): GuardedEdit | null {
  const { lines, kindOf } = note
  const cutRows = (first: number, last: number, insert: string) => {
    const rows: number[] = []
    for (let line = first; line <= last; line++) if (kindOf(line) !== 'dashes') rows.push(line)
    return rows.map((line, i) => {
      const at = startOf(note, line)
      const [from, to] = [line === start.line ? start.offset : 0, line === end.line ? end.offset : lines[line].length]
      const cut = cutCells(lines[line], from, to, i ? '' : insert, kindOf(line) === 'body')
      return { at: at + cut.at, changes: cut.changes.map((change) => ({ from: at + change.from, to: at + change.to, insert: change.insert })) }
    })
  }
  // Hasta el principio de una línea es toda la de antes.
  const lastRow = end.offset || inLine ? end.line : end.line - 1
  const isInCell = head !== null && cellsOf(lines[start.line]).some((cell) => cell.start <= start.offset && start.offset <= cell.end)
  const text = head && (pasted || !isInCell || insert.includes('\n')) ? forCell(insert) : insert
  const above = head ? cutRows(start.line, Math.min(lastRow, head[1]), text) : []
  if (head && !above.length && !beyond) {
    // Solo guiones: va a la celda de encima. La primera de sus barras, o de las esquinas de una dibujada, es el borde.
    const column = lines[start.line].slice(0, start.offset).replace(/^\s*[|┌├└╔╠╚+]/, '').match(/[|┬┼┴╦╬╩+]/g)?.length ?? 0
    const at = endOfRow(note, start.line, column)
    return text ? withCaret(edit, at + text.length, [{ from: at, to: at, insert: text }]) : null
  }
  const below = tail ? cutRows(tail[0], lastRow, '') : []

  // Lo que no es de una tabla se va como siempre, salvo el salto de línea que la separa.
  const between = { from: head ? startOf(note, head[1] + 1) : from, to: tail ? startOf(note, tail[0]) - 1 : to, insert: above.length ? '' : insert }
  // Juntas, las filas pegadas serían de la otra tabla, y lo que queda debajo de una sería una fila.
  if (tail && areRows(between.insert)) between.insert = `${between.insert.trimEnd()}\n`
  if (above.length && !tail && between.from < to && rest.trim()) between.insert = '\n'

  const changes = [
    ...above.flatMap((cut) => cut.changes),
    ...(between.from < between.to || between.insert ? [between] : []),
    ...below.flatMap((cut) => cut.changes),
  ]
  if (!changes.length) return null
  const [only] = changes
  const [asked] = edit.changes
  if (changes.length === 1 && only.from === asked.from && only.to === asked.to && only.insert === asked.insert) return edit
  return withCaret(edit, above.length ? above[0].at + text.length : between.from + insert.length, changes)
}
