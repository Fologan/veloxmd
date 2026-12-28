// Operaciones puras sobre el modelo de tabla. Cada operación devuelve una tabla
// nueva (o la misma referencia si no hay nada que hacer, o `null` si la tabla
// desaparece). Coordenadas de Zafiro: `row === -1` es la cabecera y las filas
// del cuerpo van de 0 a `rows.length - 1`.

import { visibleText } from '../../inline-cache.js'
import { splitDefinitions } from '../images/embedded.js'
import { htmlTableGrid, type HtmlGridSlot } from './html-grid.js'
import { renderTableText } from './live-render.js'
import { getTableBorderKey } from './model.js'
import { extractRawTableCells, isTableSeparator, parseTableAlignments } from './parse.js'
import type { TableAlign, TableModel, TableRenderResult } from './types.js'
import { UnicodeWidthMeasurer } from './unicode-width.js'

export interface TableCell { row: number; col: number }
export interface TableCellBounds { minRow: number; maxRow: number; minCol: number; maxCol: number }
/** Bloque rectangular de celdas listo para pegar (texto Markdown de celda ya escapado). */
export interface TableBlock { cells: string[][]; aligns?: Array<TableAlign | null> }

type Grid = { cells: string[][]; rowAligns: Array<TableAlign | undefined> }

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
const standardMeasurer = new UnicodeWidthMeasurer()
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function moveItem<T>(list: T[], from: number, to: number): T[] {
  const copy = list.slice()
  copy.splice(to, 0, ...copy.splice(from, 1))
  return copy
}

/** Todas las filas llegan al menos hasta la última columna; las celdas que pasan de ella se conservan. */
function toGrid(table: TableModel): Grid {
  const width = table.headers.length
  const fit = (cells: string[]) => Array.from({ length: Math.max(width, cells.length) }, (_, col) => cells[col] ?? '')
  return {
    cells: [fit(table.headers), ...table.rows.map(fit)],
    rowAligns: [table.rowAligns[-1], ...table.rows.map((_, row) => table.rowAligns[row])],
  }
}

function fromGrid(table: TableModel, grid: Grid, colAligns: TableAlign[] = table.colAligns): TableModel {
  const rowAligns: Record<number, TableAlign> = {}
  grid.rowAligns.forEach((align, index) => { if (align) rowAligns[index - 1] = align })
  return {
    headers: grid.cells[0]?.slice() ?? [],
    rows: grid.cells.slice(1).map(row => row.slice()),
    colAligns: colAligns.slice(),
    rowAligns,
    borderKey: table.borderKey,
    ...(table.margin && { margin: table.margin }),
  }
}

export function cloneTable(table: TableModel): TableModel {
  return fromGrid(table, toGrid(table))
}

export const lastTableRow = (table: TableModel) => table.rows.length - 1
export const lastTableCol = (table: TableModel) => table.headers.length - 1

export function clampTableCell(table: TableModel, cell: TableCell): TableCell {
  return { row: clamp(cell.row, -1, lastTableRow(table)), col: clamp(cell.col, 0, Math.max(0, lastTableCol(table))) }
}

// ── Filas ───────────────────────────────────────────────────────────────────

/** Fila nueva que ocupará la posición `row` (vacía, o copia de `duplicateOf`). */
export function insertRow(table: TableModel, row: number, duplicateOf?: number): TableModel {
  const grid = toGrid(table)
  const at = clamp(row + 1, 0, grid.cells.length)
  const source = duplicateOf === undefined ? undefined : duplicateOf + 1
  const cells = source !== undefined && grid.cells[source]
    ? grid.cells[source].slice()
    : table.headers.map(() => '')
  grid.cells.splice(at, 0, cells)
  grid.rowAligns.splice(at, 0, source !== undefined ? grid.rowAligns[source] : undefined)
  return fromGrid(table, grid)
}

export const insertRowBefore = (table: TableModel, row: number) => insertRow(table, row)
export const insertRowAfter = (table: TableModel, row: number) => insertRow(table, row + 1)
export const duplicateRow = (table: TableModel, row: number) => insertRow(table, row + 1, row)

/** Mueve una fila (la cabecera también: la fila que ocupe su sitio pasa a serlo). */
export function moveRow(table: TableModel, from: number, to: number): TableModel {
  const last = lastTableRow(table)
  if (from === to || from < -1 || from > last || to < -1 || to > last) return table
  const grid = toGrid(table)
  return fromGrid(table, {
    cells: moveItem(grid.cells, from + 1, to + 1),
    rowAligns: moveItem(grid.rowAligns, from + 1, to + 1),
  })
}

/** Quita una fila; al quitar la cabecera la siguiente pasa a serlo. La única fila no se quita. */
export function deleteRow(table: TableModel, row: number): TableModel {
  return deleteRows(table, row, row) ?? table
}

/** Quita las filas `from..to` (inclusive); `null` si no queda ninguna. */
export function deleteRows(table: TableModel, from: number, to: number): TableModel | null {
  const last = lastTableRow(table)
  const min = clamp(Math.min(from, to), -1, last)
  const max = clamp(Math.max(from, to), -1, last)
  const grid = toGrid(table)
  const keep = (_: unknown, index: number) => index < min + 1 || index > max + 1
  const cells = grid.cells.filter(keep)
  if (cells.length === 0) return null
  return fromGrid(table, { cells, rowAligns: grid.rowAligns.filter(keep) })
}

// ── Columnas ────────────────────────────────────────────────────────────────

/** Columna nueva que ocupará la posición `col` (vacía, o copia de `duplicateOf`). */
export function insertColumn(
  table: TableModel,
  col: number,
  options: { align?: TableAlign; duplicateOf?: number } = {},
): TableModel {
  const at = clamp(col, 0, table.headers.length)
  const grid = toGrid(table)
  const source = options.duplicateOf
  for (const cells of grid.cells) cells.splice(at, 0, source === undefined ? '' : (cells[source] ?? ''))
  const colAligns = table.colAligns.slice()
  colAligns.splice(at, 0, options.align ?? (source === undefined ? 'left' : table.colAligns[source] ?? 'left'))
  return fromGrid(table, grid, colAligns)
}

export const insertColumnBefore = (table: TableModel, col: number) =>
  insertColumn(table, col, { align: table.colAligns[col] })
export const insertColumnAfter = (table: TableModel, col: number) =>
  insertColumn(table, col + 1, { align: table.colAligns[col] })
export const duplicateColumn = (table: TableModel, col: number) =>
  insertColumn(table, col + 1, { duplicateOf: col })

export function moveColumn(table: TableModel, from: number, to: number): TableModel {
  const last = lastTableCol(table)
  if (from === to || from < 0 || from > last || to < 0 || to > last) return table
  const grid = toGrid(table)
  grid.cells = grid.cells.map(cells => moveItem(cells, from, to))
  return fromGrid(table, grid, moveItem(table.colAligns, from, to))
}

/** Quita una columna; `null` si era la única (la tabla desaparece). */
export function deleteColumn(table: TableModel, col: number): TableModel | null {
  if (col < 0 || col > lastTableCol(table)) return table
  return deleteColumns(table, col, col)
}

/** Quita las columnas `from..to` (inclusive); `null` si no queda ninguna. */
export function deleteColumns(table: TableModel, from: number, to: number): TableModel | null {
  const last = lastTableCol(table)
  const min = clamp(Math.min(from, to), 0, last)
  const max = clamp(Math.max(from, to), 0, last)
  if (min === 0 && max === last) return null
  const keep = (_: unknown, index: number) => index < min || index > max
  const grid = toGrid(table)
  grid.cells = grid.cells.map(cells => cells.filter(keep))
  return fromGrid(table, grid, table.colAligns.filter(keep))
}

export function setColumnAlign(table: TableModel, col: number, align: TableAlign): TableModel {
  if (col < 0 || col > lastTableCol(table)) return table
  const colAligns = table.colAligns.slice()
  colAligns[col] = align
  return fromGrid(table, toGrid(table), colAligns)
}

export function setColumnsAlign(table: TableModel, from: number, to: number, align: TableAlign): TableModel {
  let next = table
  for (let col = Math.min(from, to); col <= Math.max(from, to); col++) next = setColumnAlign(next, col, align)
  return next
}

// ── Ordenar ─────────────────────────────────────────────────────────────────

/** Texto visible de una celda (sin la sintaxis Markdown), para comparar. */
export function plainCellText(markdown: string): string {
  return visibleText(markdown).trim()
}

/** Ordena el cuerpo por una columna con comparación natural; la cabecera no se mueve. Estable. */
export function sortByColumn(
  table: TableModel,
  col: number,
  descending = false,
  textOf: (cell: string) => string = plainCellText,
): TableModel {
  if (col < 0 || col > lastTableCol(table)) return table
  const grid = toGrid(table)
  const body = grid.cells.slice(1).map((cells, index) => ({
    cells,
    align: grid.rowAligns[index + 1],
    index,
    key: textOf(cells[col] ?? ''),
  }))
  body.sort((a, b) => (descending ? collator.compare(b.key, a.key) : collator.compare(a.key, b.key)) || a.index - b.index)
  return fromGrid(table, {
    cells: [grid.cells[0], ...body.map(item => item.cells)],
    rowAligns: [grid.rowAligns[0], ...body.map(item => item.align)],
  })
}

// ── Rangos de celdas ────────────────────────────────────────────────────────

/** Rectángulo entre dos celdas, recortado a la tabla. */
export function rangeBounds(table: TableModel, anchor: TableCell, head: TableCell): TableCellBounds {
  const a = clampTableCell(table, anchor)
  const h = clampTableCell(table, head)
  return {
    minRow: Math.min(a.row, h.row),
    maxRow: Math.max(a.row, h.row),
    minCol: Math.min(a.col, h.col),
    maxCol: Math.max(a.col, h.col),
  }
}

export function boundsContain(bounds: TableCellBounds, cell: TableCell): boolean {
  return cell.row >= bounds.minRow && cell.row <= bounds.maxRow && cell.col >= bounds.minCol && cell.col <= bounds.maxCol
}

export function isFullWidthRange(table: TableModel, bounds: TableCellBounds): boolean {
  return bounds.minCol === 0 && bounds.maxCol === lastTableCol(table)
}

export function isFullHeightRange(table: TableModel, bounds: TableCellBounds): boolean {
  return bounds.minRow === -1 && bounds.maxRow === lastTableRow(table)
}

/** Las celdas del rango como matriz de texto Markdown. */
export function rangeCells(table: TableModel, bounds: TableCellBounds): string[][] {
  return toGrid(table).cells
    .slice(bounds.minRow + 1, bounds.maxRow + 2)
    .map(cells => cells.slice(bounds.minCol, bounds.maxCol + 1))
}

/** La parte de la tabla dentro del rango como tabla propia (su primera fila hace de cabecera). */
export function sliceRange(table: TableModel, bounds: TableCellBounds): TableModel {
  const [headers = [], ...rows] = rangeCells(table, bounds)
  return {
    headers,
    rows,
    colAligns: table.colAligns.slice(bounds.minCol, bounds.maxCol + 1),
    rowAligns: {},
    borderKey: table.borderKey,
  }
}

const unescapeCell = (text: string) => text.replace(/\\\|/g, '|')

/** Texto TSV del rango (las `\|` vuelven a ser `|`). */
export function copyRangeTsv(table: TableModel, bounds: TableCellBounds): string {
  return rangeCells(table, bounds)
    .map(cells => cells.map(cell => unescapeCell(cell).replace(/[\t\r\n]+/g, ' ')).join('\t'))
    .join('\n')
}

/** Tabla Markdown del rango, con columnas alineadas. */
export function copyRangeMarkdown(table: TableModel, bounds: TableCellBounds): string {
  return formatTableLines({ ...sliceRange(table, bounds), borderKey: 'markdown' }).join('\n')
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** `<table>` HTML del rango (para hojas de cálculo y procesadores de texto). */
export function copyRangeHtml(table: TableModel, bounds: TableCellBounds): string {
  const aligns = table.colAligns.slice(bounds.minCol, bounds.maxCol + 1)
  const rows = rangeCells(table, bounds).map((cells, index) => {
    const tag = index === 0 && bounds.minRow === -1 ? 'th' : 'td'
    const inner = cells.map((cell, col) => {
      const align = aligns[col] && aligns[col] !== 'left' ? ` style="text-align:${aligns[col] === 'justify' ? 'justify' : aligns[col]}"` : ''
      return `<${tag}${align}>${escapeHtml(plainCellText(cell))}</${tag}>`
    }).join('')
    return `<tr>${inner}</tr>`
  })
  return `<table>${rows.join('')}</table>`
}

/** Vacía las celdas del rango. */
export function clearRange(table: TableModel, bounds: TableCellBounds): TableModel {
  const grid = toGrid(table)
  grid.cells = grid.cells.map((cells, index) => {
    const row = index - 1
    if (row < bounds.minRow || row > bounds.maxRow) return cells
    return cells.map((cell, col) => (col < bounds.minCol || col > bounds.maxCol ? cell : ''))
  })
  return fromGrid(table, grid)
}

export const deleteRangeRows = (table: TableModel, bounds: TableCellBounds) =>
  deleteRows(table, bounds.minRow, bounds.maxRow)
export const deleteRangeColumns = (table: TableModel, bounds: TableCellBounds) =>
  deleteColumns(table, bounds.minCol, bounds.maxCol)

/**
 * Borra un rango como Obsidian: filas completas se quitan, columnas completas
 * se quitan, la tabla entera desaparece (`null`); si no, se vacían las celdas.
 */
export function deleteRange(table: TableModel, bounds: TableCellBounds): TableModel | null {
  const fullWidth = isFullWidthRange(table, bounds)
  const fullHeight = isFullHeightRange(table, bounds)
  if (fullWidth && fullHeight) return null
  if (fullWidth) return deleteRangeRows(table, bounds)
  if (fullHeight) return deleteRangeColumns(table, bounds)
  return clearRange(table, bounds)
}

/**
 * Pega un bloque desde la celda `at`, ampliando filas y columnas si no cabe.
 * Pegado en la cabecera (o en columnas nuevas) se adoptan las alineaciones del bloque.
 */
export function pasteBlock(table: TableModel, at: TableCell, block: TableBlock): TableModel {
  const height = block.cells.length
  const width = Math.max(0, ...block.cells.map(cells => cells.length))
  if (!height || !width) return table
  const start = clampTableCell(table, at)
  const oldCols = table.headers.length
  const grid = toGrid(table)
  const gridRows = Math.max(grid.cells.length, start.row + 1 + height)
  const cols = Math.max(oldCols, start.col + width)
  const colAligns = Array.from({ length: cols }, (_, col): TableAlign => {
    const inside = col >= start.col && col < start.col + width
    const own = table.colAligns[col] ?? 'left'
    if (inside && (start.row === -1 || col >= oldCols)) return block.aligns?.[col - start.col] ?? own
    return own
  })
  const cells = Array.from({ length: gridRows }, (_, gridRow) =>
    Array.from({ length: Math.max(cols, grid.cells[gridRow]?.length ?? 0) }, (_, col) => {
      const r = gridRow - (start.row + 1)
      const c = col - start.col
      const inside = r >= 0 && r < height && c >= 0 && c < width
      return inside ? (block.cells[r][c] ?? '') : (grid.cells[gridRow]?.[col] ?? '')
    }),
  )
  const rowAligns = Array.from({ length: gridRows }, (_, index) => grid.rowAligns[index])
  return fromGrid(table, { cells, rowAligns }, colAligns)
}

// ── Leer bloques del portapapeles ───────────────────────────────────────────

/** Texto apto para una celda: sin saltos ni tabuladores y con las `|` escapadas. */
export function escapeTableCell(text: string): string {
  return text.replace(/\s*[\t\r\n]+\s*/g, ' ').replace(/(^|[^\\])\|/g, '$1\\|').replace(/(^|[^\\])\|/g, '$1\\|').trim()
}

const POST_CHARS = /[|│║]/
const LOOSE_SEPARATOR = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/
const RULE_LINE = /^[\s┌┬┐├┼┤└┴┘─╔╦╗╠╬╣╚╩╝═+\-:]+$/

/** Tabla Markdown (o de bordes box/double/ascii) copiada como texto. */
export function parseMarkdownTableBlock(text: string): TableBlock | null {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(line => line.trim()).filter(Boolean)
  if (lines.length < 2) return null
  let aligns: Array<TableAlign | null> | undefined
  let hasRule = false
  const cells: string[][] = []
  for (const line of lines) {
    if (isTableSeparator(line) || LOOSE_SEPARATOR.test(line)) {
      hasRule = true
      if (!aligns && line.includes('-') && !/[┌├└╔╠╚]/.test(line)) {
        aligns = parseTableAlignments(line).map(align => (align === 'default' ? null : align))
      }
      continue
    }
    if (RULE_LINE.test(line) && /[-─═]/.test(line)) { hasRule = true; continue }
    if (!POST_CHARS.test(line)) return null
    cells.push(extractRawTableCells(line))
  }
  if (!hasRule || cells.length === 0) return null
  const width = Math.max(...cells.map(row => row.length))
  return {
    cells: cells.map(row => Array.from({ length: width }, (_, col) => row[col] ?? '')),
    aligns: aligns ? Array.from({ length: width }, (_, col) => aligns![col] ?? null) : undefined,
  }
}

function splitDelimited(text: string): string[][] {
  const rows: string[][] = [[]]
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index++ }
      else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"' && cell === '') quoted = true
    else if (char === '\t') { rows[rows.length - 1].push(cell); cell = '' }
    else if (char === '\n') { rows[rows.length - 1].push(cell); rows.push([]); cell = '' }
    else cell += char
  }
  rows[rows.length - 1].push(cell)
  return rows
}

/** Bloque TSV (de una hoja de cálculo); `null` si es una sola celda de texto. */
export function parseTsvBlock(text: string): TableBlock | null {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  if (!normalized.includes('\t') && !normalized.includes('\n')) return null
  const rows = splitDelimited(normalized)
  const width = Math.max(...rows.map(row => row.length))
  return { cells: rows.map(row => Array.from({ length: width }, (_, col) => escapeTableCell(row[col] ?? ''))) }
}

/** Primera `<table>` de un fragmento HTML (las celdas quedan como texto). */
export function parseHtmlTableBlock(html: string): TableBlock | null {
  if (!/<table[\s>]/i.test(html) || typeof DOMParser === 'undefined') return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const table = doc.querySelector('table')
  if (!table) return null
  const grid = htmlTableGrid(table)
  if (!grid.length) return null
  const width = Math.max(...grid.map(row => row.length))
  const read = (slot?: HtmlGridSlot) => (slot?.starts ? escapeTableCell((slot.cell.textContent ?? '').replace(/\s+/g, ' ')) : '')
  return { cells: grid.map(row => Array.from({ length: width }, (_, col) => read(row[col]))) }
}

/**
 * Interpreta lo copiado: tabla HTML, tabla Markdown o TSV, por ese orden.
 * `null` si no es una tabla o si trae imágenes: sus datos van al final de la
 * nota, no a una celda, y eso lo hace el editor.
 */
export function parseClipboardBlock(text: string, html = ''): TableBlock | null {
  if (splitDefinitions(text).definitions.length) return null
  return (html ? parseHtmlTableBlock(html) : null)
    ?? parseMarkdownTableBlock(text)
    ?? parseTsvBlock(text)
}

// ── Formato ─────────────────────────────────────────────────────────────────

/**
 * Dibujo de la tabla con columnas alineadas, igual que el editor. Sin medidor
 * usa anchos Unicode enteros (determinista); con el del editor, la fuente real.
 */
export function layoutTable(table: TableModel, measurer?: UnicodeWidthMeasurer): TableRenderResult {
  return renderTableText(table, getTableBorderKey(table), {
    measurer: measurer ?? standardMeasurer,
    widthMode: measurer ? 'measured' : 'standard',
  })
}

export function formatTableLines(table: TableModel, measurer?: UnicodeWidthMeasurer): string[] {
  return layoutTable(table, measurer).text.split('\n')
}

/** Posición (línea relativa y columna) al final del texto de una celda en un dibujo. */
export function cellCaretInLayout(layout: TableRenderResult, cell: TableCell): { line: number; offset: number } | null {
  const pos = layout.cellMap.find(item => item.row === cell.row && item.col === cell.col)
  return pos ? { line: pos.li, offset: pos.textEnd } : null
}
