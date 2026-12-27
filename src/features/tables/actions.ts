// Acciones de tabla por posición (menú de clic derecho, paleta, atajos). Leen
// el documento con el parser canónico, localizan la celda bajo el cursor y
// devuelven el bloque reescrito con el cursor ya puesto en la celda destino.
// Funcionan igual en `source` y en `hybrid`, con la tabla enfocada o no.

import { parseLiveDocumentPlus } from '../../parse-block-plus.js'
import type { LiveLine } from '../../types.js'
import { findTableBlockRange } from './line.js'
import {
  cellCaretInLayout,
  clampTableCell,
  deleteColumn,
  deleteRow,
  duplicateColumn,
  duplicateRow,
  insertColumnAfter,
  insertColumnBefore,
  insertRowAfter,
  insertRowBefore,
  lastTableCol,
  lastTableRow,
  layoutTable,
  moveColumn,
  moveRow,
  setColumnAlign,
  sortByColumn,
  type TableCell,
} from './ops.js'
import { extractTableData } from './parse.js'
import type { TableModel } from './types.js'
import type { UnicodeWidthMeasurer } from './unicode-width.js'

export const TABLE_ACTION_IDS = [
  'row-before', 'row-after', 'row-up', 'row-down', 'row-copy', 'row-delete',
  'col-before', 'col-after', 'col-left', 'col-right', 'col-copy', 'col-delete',
  'col-align-left', 'col-align-center', 'col-align-right',
  'sort-asc', 'sort-desc',
] as const

export type TableActionId = typeof TABLE_ACTION_IDS[number]

export interface TableActionResult {
  /** Líneas que sustituyen al bloque `[startLine, endLine)` del documento original. */
  lines: string[]
  startLine: number
  /** Exclusivo. */
  endLine: number
  /** Posición absoluta en el documento resultante. */
  caret: { line: number; offset: number }
}

export interface TableContext {
  readonly startLine: number
  readonly endLine: number
  readonly cell: TableCell
  readonly table: TableModel
  can(action: TableActionId): boolean
  apply(action: TableActionId): TableActionResult
}

export interface TableActionOptions {
  /** Medidor de la fuente del editor; sin él se usan anchos Unicode enteros. */
  measurer?: UnicodeWidthMeasurer
}

export interface TableActionPlan { table: TableModel | null; target: TableCell }

/** Calcula el resultado puro de una acción sobre la celda `cell`; `null` si no procede. */
export function planTableAction(table: TableModel, action: TableActionId, cell: TableCell): TableActionPlan | null {
  const { row, col } = clampTableCell(table, cell)
  const lastRow = lastTableRow(table)
  const lastCol = lastTableCol(table)
  switch (action) {
    case 'row-before': return { table: insertRowBefore(table, row), target: { row, col } }
    case 'row-after': return { table: insertRowAfter(table, row), target: { row: row + 1, col } }
    case 'row-up': return row > -1 ? { table: moveRow(table, row, row - 1), target: { row: row - 1, col } } : null
    case 'row-down': return row < lastRow ? { table: moveRow(table, row, row + 1), target: { row: row + 1, col } } : null
    case 'row-copy': return { table: duplicateRow(table, row), target: { row: row + 1, col } }
    case 'row-delete': return lastRow >= 0 ? { table: deleteRow(table, row), target: { row: Math.min(row, lastRow - 1), col } } : null
    case 'col-before': return { table: insertColumnBefore(table, col), target: { row, col } }
    case 'col-after': return { table: insertColumnAfter(table, col), target: { row, col: col + 1 } }
    case 'col-left': return col > 0 ? { table: moveColumn(table, col, col - 1), target: { row, col: col - 1 } } : null
    case 'col-right': return col < lastCol ? { table: moveColumn(table, col, col + 1), target: { row, col: col + 1 } } : null
    case 'col-copy': return { table: duplicateColumn(table, col), target: { row, col: col + 1 } }
    case 'col-delete': return { table: deleteColumn(table, col), target: { row, col: Math.max(0, Math.min(col, lastCol - 1)) } }
    case 'col-align-left': return { table: setColumnAlign(table, col, 'left'), target: { row, col } }
    case 'col-align-center': return { table: setColumnAlign(table, col, 'center'), target: { row, col } }
    case 'col-align-right': return { table: setColumnAlign(table, col, 'right'), target: { row, col } }
    case 'sort-asc': return table.rows.length > 1 ? { table: sortByColumn(table, col, false), target: { row, col } } : null
    case 'sort-desc': return table.rows.length > 1 ? { table: sortByColumn(table, col, true), target: { row, col } } : null
  }
  return null
}

function isPost(text: string, index: number): boolean {
  const char = text[index]
  if (char === '│' || char === '║') return true
  if (char !== '|') return false
  let slashes = 0
  for (let at = index - 1; at >= 0 && text[at] === '\\'; at--) slashes++
  return slashes % 2 === 0
}

/** Columna de la celda bajo `offset` en una línea de contenido de tabla. */
export function tableColumnAtOffset(text: string, offset: number): number {
  const leading = text.search(/\S/)
  const startsWithPost = leading >= 0 && isPost(text, leading)
  let posts = 0
  for (let index = 0; index < Math.min(offset, text.length); index++) if (isPost(text, index)) posts++
  return startsWithPost ? posts - 1 : posts
}

function contentLineIndexes(parsed: LiveLine[], start: number, end: number): number[] {
  const out: number[] = []
  for (let line = start; line < end; line++) {
    const type = parsed[line]?.blockType
    if (type === 'table-header' || type === 'table-row') out.push(line)
  }
  return out
}

interface LocatedTable { parsed: LiveLine[]; start: number; end: number; table: TableModel; contentLines: number[] }

function locateTable(lines: string[], line: number): LocatedTable | null {
  const parsed = parseLiveDocumentPlus(lines)
  const range = findTableBlockRange(parsed, line)
  if (!range) return null
  const [start, end] = range
  const table = extractTableData(parsed.slice(start, end))
  if (table.headers.length === 0) return null
  return { parsed, start, end, table, contentLines: contentLineIndexes(parsed, start, end) }
}

/** Celda bajo una posición del documento, o `null` si no cae en una tabla. */
export function tableCellAt(lines: string[], line: number, offset: number): (TableCell & { startLine: number; endLine: number }) | null {
  const located = locateTable(lines, line)
  if (!located) return null
  return { ...cellOfLine(located, line, offset), startLine: located.start, endLine: located.end }
}

function cellOfLine(located: LocatedTable, line: number, offset: number): TableCell {
  const { contentLines, table } = located
  let contentLine = line
  if (!contentLines.includes(line)) {
    contentLine = [...contentLines].reverse().find(index => index < line) ?? contentLines[0] ?? line
    offset = Math.min(offset, (located.parsed[contentLine]?.raw.length ?? 0))
  }
  const row = contentLines.indexOf(contentLine) - 1
  const raw = located.parsed[contentLine]?.raw ?? ''
  return clampTableCell(table, { row, col: tableColumnAtOffset(raw, offset) })
}

/** Posición al final del texto de la celda `cell` en las líneas fuente de la tabla. */
export function tableCellTextPosition(lines: string[], startLine: number, cell: TableCell): { line: number; offset: number } | null {
  const located = locateTable(lines, startLine)
  if (!located) return null
  const lineIndex = located.contentLines[cell.row + 1]
  if (lineIndex === undefined) return null
  const raw = lines[lineIndex] ?? ''
  const leading = raw.search(/\S/)
  let col = leading >= 0 && isPost(raw, leading) ? -1 : 0
  let cellStart = col === 0 ? 0 : -1
  for (let index = 0; index <= raw.length; index++) {
    const boundary = index === raw.length || isPost(raw, index)
    if (!boundary) continue
    if (col === cell.col && cellStart >= 0) {
      const segment = raw.slice(cellStart, index)
      const trimmedEnd = segment.trimEnd().length
      const contentStart = segment.search(/\S/)
      return { line: lineIndex, offset: cellStart + (contentStart < 0 ? Math.min(1, segment.length) : trimmedEnd) }
    }
    col++
    cellStart = index + 1
  }
  return null
}

function buildContext(lines: string[], located: LocatedTable, cell: TableCell, options: TableActionOptions): TableContext {
  const { start, end, table } = located
  return {
    startLine: start,
    endLine: end,
    cell,
    table,
    can: action => planTableAction(table, action, cell) !== null,
    apply: (action) => {
      const plan = planTableAction(table, action, cell)
      if (!plan) {
        const caret = tableCellTextPosition(lines, start, cell) ?? { line: start, offset: 0 }
        return { lines: lines.slice(start, end), startLine: start, endLine: end, caret }
      }
      return tableEditResult(plan, start, end, options.measurer)
    },
  }
}

/** Reescribe un bloque de tabla con el plan dado y sitúa el cursor en su celda destino. */
export function tableEditResult(
  plan: TableActionPlan,
  startLine: number,
  endLine: number,
  measurer?: UnicodeWidthMeasurer,
): TableActionResult {
  if (!plan.table) return { lines: [''], startLine, endLine, caret: { line: startLine, offset: 0 } }
  const layout = layoutTable(plan.table, measurer)
  const target = clampTableCell(plan.table, plan.target)
  const caret = cellCaretInLayout(layout, target) ?? { line: 0, offset: 0 }
  return {
    lines: layout.text.split('\n'),
    startLine,
    endLine,
    caret: { line: startLine + caret.line, offset: caret.offset },
  }
}

/** Acciones de tabla para la posición `(line, offset)`; `null` si no hay tabla allí. */
export function tableActionsAt(
  lines: string[],
  line: number,
  offset: number,
  options: TableActionOptions = {},
): TableContext | null {
  const located = locateTable(lines, line)
  if (!located) return null
  return buildContext(lines, located, cellOfLine(located, line, offset), options)
}

/** Igual que `tableActionsAt`, pero con la celda ya conocida (p. ej. la `<td>` del overlay). */
export function tableActionsAtCell(
  lines: string[],
  anyTableLine: number,
  cell: TableCell,
  options: TableActionOptions = {},
): TableContext | null {
  const located = locateTable(lines, anyTableLine)
  if (!located) return null
  return buildContext(lines, located, clampTableCell(located.table, cell), options)
}
