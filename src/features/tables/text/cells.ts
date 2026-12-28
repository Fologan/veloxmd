// =============================================================================
// Las celdas de una tabla, en su texto: una fila es una línea y cada celda va
// de una barra a la siguiente. Aquí no hay modelo ni columnas alineadas: solo
// dónde empieza y acaba cada cosa.
// =============================================================================

import type { TextChange } from '../../typing/index.js'

/** El hueco de una celda (`start`…`end`, entre sus barras) y su texto (`from`…`to`). */
export interface CellSpan { start: number; end: number; from: number; to: number }

/** Las barras de Markdown y las de una tabla dibujada con líneas. Con `\` delante son texto. */
const BAR = /\\[^│║]|[|│║]/g

/** Sangría y marcas de cita que van delante de una fila. */
const marginOf = (line: string) => /^[\s>]*/.exec(line)![0]

/** Las celdas de una fila; vacío si la línea no tiene ninguna barra. */
export function cellsOf(line: string): CellSpan[] {
  const edges = [...line.matchAll(BAR)].filter(([found]) => found.length === 1).map(({ index }) => index)
  if (!edges.length) return []
  // Las barras de fuera se pueden dejar sin escribir.
  const margin = marginOf(line).length
  if (margin < edges[0]) edges.unshift(margin - 1)
  if (line.slice(edges[edges.length - 1] + 1).trim()) edges.push(line.length)
  return edges.slice(1).map((end, i) => {
    const start = edges[i] + 1
    const room = line.slice(start, end)
    const text = room.trim()
    const from = start + (text ? room.indexOf(text) : Math.min(1, room.length))
    return { start, end, from, to: from + text.length }
  })
}

/** Cuántas barras hay, sin contar las que son texto. */
export const barsIn = (text: string): number => text.replace(/\\./g, '').replace(/[^|│║]/g, '').length

/** ¿Es la línea de guiones que va bajo un encabezado? */
export function isDashes(line: string): boolean {
  const cells = cellsOf(line)
  return cells.length > 0 && cells.every(({ from, to }) => /^:?-+:?$/.test(line.slice(from, to)))
}

/** ¿Son una o más filas, en líneas propias? */
export const areRows = (text: string): boolean =>
  text.includes('\n') && text.trim() !== '' && text.trim().split('\n').every((line) => cellsOf(line).length > 0)

/** Lo que se pega en una celda entra entero en ella: una barra haría otra y un salto partiría la fila. */
export function forCell(text: string): string {
  const safe = (words: string) => words.replace(BAR, (found) => (found.length > 1 ? found : '\\|'))
  const isRow = (line: string) => /^\s*([|│║]).*\1\s*$/.test(line)
  if (!text.includes('\n') && !isRow(text)) return safe(text)
  const says = (line: string, i: number) => {
    if (/^\s*[┌├└╔╠╚]/.test(line)) return ''
    if (!isRow(line)) return i ? line.trim() : line.trimEnd()
    const cells = cellsOf(line).map(({ from, to }) => line.slice(from, to))
    return cells.every((cell) => /^:?-+:?$/.test(cell)) ? '' : cells.join(' ')
  }
  return safe(text.trimEnd().split('\n').map(says).filter(Boolean).join(' '))
}

/** Cuántas columnas tiene una tabla, por la línea de guiones de debajo del encabezado. */
export const columnsOf = (dashes: string): number => cellsOf(dashes.replace(/[^\s>:=─═-]/g, '|')).length || 1

const barOf = (line: string) => /[│║]/.exec(line)?.[0] ?? '|'

/** Una fila como otra, sin nada escrito. Lleva siempre las barras de fuera: sin ellas una celda vacía no se ve. */
export function emptyRow(line: string, columns: number): string {
  const bar = barOf(line)
  const rooms = cellsOf(line).map(({ start, end }) => Math.max(1, end - start))
  const cells = Array.from({ length: columns }, (_, i) => ' '.repeat(rooms[i] ?? 5) + bar)
  return marginOf(line) + bar + cells.join('')
}

/** Una fila puede tener menos celdas que el encabezado: las que faltan van al final. */
export function fillRow(line: string, columns: number): string {
  const cells = cellsOf(line)
  const bar = barOf(line)
  const isClosed = cells.length > 0 && cells[cells.length - 1].end < line.length
  return `${line}${isClosed ? '' : ` ${bar}`}${`     ${bar}`.repeat(Math.max(0, columns - cells.length))}`
}

/**
 * Cambia una fila de `from` a `to` sin tocar sus barras: de cada celda se quita
 * lo que cae en medio, y `insert` va en la primera. Da los cambios y dónde
 * queda `insert`, todo en posiciones de la fila. `byHand`: la fila puede estar
 * escribiéndose a mano, así que su final se deja como está.
 */
export function cutCells(line: string, from: number, to: number, insert = '', byHand = false): { changes: TextChange[]; at: number } {
  const cells = cellsOf(line)
  const last = cells[cells.length - 1]
  // `\|` es una sola letra: media sería otra barra.
  for (const { index, 0: { length } } of line.matchAll(BAR)) {
    if (length < 2 || line[index + 1] !== '|') continue
    if (to === index + 1) to++
    if (from === index + 1) from += from < to ? -1 : 1
  }
  const isIn = (at: number, { start, end }: CellSpan) => start <= at && at <= end
  const first = cells.find(({ end }) => from <= end) ?? last
  let at = isIn(from, first) ? from : Math.min(Math.max(from, first.from), first.to)
  const changes: TextChange[] = cells
    .map((cell) => ({ from: isIn(from, cell) ? from : cell.from, to: isIn(to, cell) ? to : cell.to, insert: '' }))
    .filter((change, i) => from < cells[i].end && cells[i].start < to && change.from < change.to)
  if (changes[0]?.from === at) changes[0].insert = insert
  else if (insert) changes.unshift({ from: at, to: at, insert })
  // Tampoco queda un `\` justo delante de la barra de la celda.
  for (const change of changes) {
    const cell = cells.find(({ end }) => change.from <= end)!
    const [slashes] = /\\*$/.exec(line.slice(cell.start, change.from) + change.insert)!
    if (slashes.length % 2 && change.to === cell.end && cell.end < line.length) change.insert += ' '
  }

  // Sin las barras de fuera, una celda del borde que se queda vacía dejaría de contar.
  const after = changes.reduceRight((row, change) => row.slice(0, change.from) + change.insert + row.slice(change.to), line)
  const margin = marginOf(line).length
  const isBare = cells[0].start === margin && /^[\s>]*\|/.test(after)
  const isCut = !(byHand && first === last) && !after.slice(after.lastIndexOf('|') + 1).trim()
  if (last.end === line.length && (isBare || isCut)) changes.push({ from: line.length, to: line.length, insert: ' |' })
  if (isBare) {
    changes.unshift({ from: margin, to: margin, insert: '| ' })
    at += 2
  }
  return { changes, at }
}
