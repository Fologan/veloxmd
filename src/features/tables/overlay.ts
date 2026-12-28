import { DEFAULT_TABLE_LABELS, type TableLabels } from './labels.js'
import { docOf, selectionOf, winOf } from '../../dom-env.js'
import type { LiveLine } from '../../types.js'
import { setFlatOffset } from '../../cursor.js'
import { lineElement } from '../../line-index.js'
import { tableCellTextPosition } from './actions.js'
import { injectTableInteractionStyles } from './interaction-styles.js'
import { findTableBlockRange, isTableBlockType } from './line.js'
import {
  boundsContain,
  copyRangeHtml,
  copyRangeMarkdown,
  deleteRange,
  escapeTableCell,
  formatTableLines,
  insertColumn,
  insertRow,
  isFullHeightRange,
  isFullWidthRange,
  lastTableCol,
  lastTableRow,
  moveColumn,
  moveRow,
  parseClipboardBlock,
  pasteBlock,
  rangeBounds,
  type TableCell,
  type TableCellBounds,
} from './ops.js'
import { extractTableData } from './parse.js'
import type { RenderPlusOptions } from '../../render-plus.js'
import { renderStaticTable } from './static-render.js'
import { cellsOf } from './text/index.js'
import type { TableModel } from './types.js'

/** Un tramo de una línea del documento. */
export interface TableTextSpan { line: number; from: number; to: number }

export interface TableOverlayOptions {
  root: HTMLElement
  parsedLines: LiveLine[]
  scanStart?: number
  scanEnd?: number
  onActivate?: (startLine: number, endLine: number) => void
  /**
   * Con esta función el overlay es interactivo (selección de celdas, asas para
   * mover filas y columnas, botones "+"). Recibe el bloque reescrito y debe
   * aplicarlo como un único paso de deshacer.
   */
  onEdit?: (startLine: number, endLine: number, lines: string[]) => void
  /** Vacía las celdas elegidas sin reescribir la tabla, con el foco en el texto y el cursor en la primera. */
  onEmptyCells?: (cells: TableTextSpan[]) => void
  /** Pega un texto en la primera de las celdas elegidas, con el foco en el texto y el cursor detrás. */
  onPasteText?: (cells: TableTextSpan[], text: string) => void
  /** Clic en una celda que se dibuja porque la tiene el encabezado, pero que su fila no llega a escribir. */
  onMissingCell?: (line: number, col: number) => void
  /** La tabla es texto (`tables: 'text'`): borrar vacía las celdas y no se lleva filas ni columnas. */
  asText?: boolean
  /** Cómo se dibuja el contenido de las celdas (imágenes, fórmulas…). */
  render?: RenderPlusOptions
  labels?: TableLabels
}

type CellRange = { anchor: TableCell; head: TableCell }
type PendingOverlay = { start: number; select?: CellRange; edit?: TableCell }

/** Lo que el overlay debe recuperar al volver a montarse tras un cambio propio. */
const pendingByRoot = new WeakMap<HTMLElement, PendingOverlay>()

function placeCaret(node: Node, offset: number): void {
  const range = docOf(node).createRange()
  range.setStart(node, offset)
  range.collapse(true)
  const selection = selectionOf(node)
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function focusFirstTextNode(element: HTMLElement): void {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const textNode = walker.nextNode()
  if (textNode) placeCaret(textNode, 0)
}

const sameCell = (a: TableCell, b: TableCell) => a.row === b.row && a.col === b.col

function cellOf(element: Element): TableCell {
  const cell = element as HTMLElement
  return { row: Number(cell.dataset.row), col: Number(cell.dataset.col) }
}

function tagCells(table: HTMLTableElement): void {
  table.querySelectorAll('thead tr').forEach(tr => {
    Array.from(tr.children).forEach((cell, col) => {
      (cell as HTMLElement).dataset.row = '-1'
      ;(cell as HTMLElement).dataset.col = String(col)
    })
  })
  table.querySelectorAll('tbody tr').forEach((tr, row) => {
    Array.from(tr.children).forEach((cell, col) => {
      (cell as HTMLElement).dataset.row = String(row)
      ;(cell as HTMLElement).dataset.col = String(col)
    })
  })
}

interface MountedTable {
  table: HTMLTableElement
  model: TableModel
  start: number
  end: number
  blockLines: HTMLElement[]
  /** Las líneas de la tabla (no las del documento). */
  sourceLines: string[]
  /** De cada fila dibujada (el encabezado, la primera), cuál es su línea en `sourceLines`. */
  rowLines: number[]
  options: TableOverlayOptions
}

const mountedByElement = new WeakMap<Element, MountedTable>()

function mountedTables(root: HTMLElement): MountedTable[] {
  return Array.from(root.querySelectorAll('.veloxmd-table-overlay'))
    .flatMap(element => mountedByElement.get(element) ?? [])
}

/** Las tablas dibujadas a partir de la línea `from` se movieron `shift` líneas. */
export function shiftTableOverlays(root: HTMLElement, from: number, shift: number): void {
  if (shift === 0) return
  for (const mounted of mountedTables(root)) {
    if (mounted.start < from) continue
    mounted.start += shift
    mounted.end += shift
    mounted.table.dataset.tableStart = String(mounted.start)
    mounted.table.dataset.tableEnd = String(mounted.end)
  }
}

/** La línea del documento de la fila dibujada a la altura `y` de la pantalla, y si `x` queda a su izquierda. */
export function drawnTableRowAt(root: HTMLElement, x: number, y: number): { line: number; before: boolean } | null {
  for (const mounted of mountedTables(root)) {
    for (const [index, row] of Array.from(mounted.table.rows).entries()) {
      const { top, bottom, left } = row.getBoundingClientRect()
      if (top <= y && y < bottom) return { line: mounted.start + mounted.rowLines[index], before: x < left }
    }
  }
  return null
}

/** Quita el dibujo de la tabla que ocupa `[start, end)` y enseña su Markdown. */
export function revealTableSource(root: HTMLElement, start: number, end: number): void {
  for (const mounted of mountedTables(root)) {
    if (mounted.start >= end || mounted.end <= start) continue
    for (const element of mounted.blockLines) element.style.display = ''
    mounted.table.remove()
  }
}

/** Quita el overlay y abre la tabla en edición con el cursor en `cell` (o al principio). */
function activateTable(mounted: MountedTable, cell?: TableCell): void {
  const { root, onActivate } = mounted.options
  for (const element of mounted.blockLines) element.style.display = ''
  mounted.table.remove()
  const firstLine = lineElement(root, mounted.start)
  if (!firstLine) return
  if (docOf(root).activeElement !== root) root.focus({ preventScroll: true })
  const position = cell ? tableCellTextPosition(mounted.sourceLines, 0, cell) : null
  const target = position ? lineElement(root, mounted.start + position.line) : null
  const point = target && position ? setFlatOffset(target, position.offset) : null
  if (point) placeCaret(point.node, point.offset)
  else focusFirstTextNode(firstLine)
  onActivate?.(mounted.start, mounted.end)
}

/** Selección de celdas, teclado, portapapeles, asas y botones "+" sobre el overlay. */
function makeInteractive(mounted: MountedTable, onEdit: NonNullable<TableOverlayOptions['onEdit']>): void {
  const { table, model, options } = mounted
  const root = options.root
  let selection: CellRange | null = null
  table.classList.add('veloxmd-table-interactive')

  const sink = document.createElement('textarea')
  sink.className = 'veloxmd-table-sink'
  sink.tabIndex = -1
  sink.setAttribute('aria-hidden', 'true')
  sink.dataset.tableControl = 'sink'
  table.appendChild(sink)

  const cellElements = () => Array.from(table.querySelectorAll<HTMLElement>('th[data-row], td[data-row]'))
  const bounds = (): TableCellBounds | null => (selection ? rangeBounds(model, selection.anchor, selection.head) : null)

  const paint = () => {
    const current = bounds()
    for (const element of cellElements()) {
      element.classList.toggle('veloxmd-table-cell-selected', !!current && boundsContain(current, cellOf(element)))
    }
    table.classList.toggle('has-cell-selection', !!current)
  }

  const focusSink = () => {
    sink.value = ' '
    sink.focus({ preventScroll: true })
    sink.select()
  }

  const select = (anchor: TableCell, head: TableCell) => {
    const clampCell = (cell: TableCell) => ({
      row: Math.max(-1, Math.min(cell.row, lastTableRow(model))),
      col: Math.max(0, Math.min(cell.col, lastTableCol(model))),
    })
    selection = { anchor: clampCell(anchor), head: clampCell(head) }
    paint()
    focusSink()
  }

  const clearSelection = () => {
    selection = null
    paint()
  }

  /** Dónde están en el documento las celdas elegidas; las que a su fila le faltan, no. */
  const chosenSpans = (): TableTextSpan[] => {
    const current = bounds()
    if (!current) return []
    return mounted.rowLines.slice(current.minRow + 1, current.maxRow + 2).flatMap((line) =>
      cellsOf(mounted.sourceLines[line]).slice(current.minCol, current.maxCol + 1)
        .map(({ from, to }) => ({ line: mounted.start + line, from, to })))
  }

  const emptyCells = () => {
    const spans = chosenSpans()
    if (spans.length) options.onEmptyCells?.(spans)
  }

  const commit = (next: TableModel | null, after: Omit<PendingOverlay, 'start'> = {}) => {
    pendingByRoot.set(root, { start: mounted.start, ...after })
    try {
      onEdit(mounted.start, mounted.end, next ? formatTableLines(next) : [''])
    } finally {
      pendingByRoot.delete(root)
    }
  }

  const selectRow = (row: number) => select({ row, col: 0 }, { row, col: lastTableCol(model) })
  const selectColumn = (col: number) => select({ row: -1, col }, { row: lastTableRow(model), col })

  const deleteSelection = () => {
    if (options.asText) {
      emptyCells()
      return
    }
    const current = bounds()
    if (!current) return
    const next = deleteRange(model, current)
    const fullWidth = isFullWidthRange(model, current)
    const removesCells = fullWidth || isFullHeightRange(model, current)
    const row = Math.max(-1, current.minRow - (fullWidth ? 1 : 0))
    const cell = { row, col: current.minCol }
    if (!next) commit(null)
    else commit(next, { select: removesCells ? { anchor: cell, head: cell } : selection! })
  }

  const pasteInto = (text: string, html: string) => {
    const current = bounds()
    if (!current) return
    const at = { row: current.minRow, col: current.minCol }
    const found = parseClipboardBlock(text, html)
    if (!found && text && options.onPasteText) {
      const spans = chosenSpans()
      if (spans.length) options.onPasteText(spans, text)
      return
    }
    const block = found ?? (text ? { cells: [[escapeTableCell(text)]] } : null)
    if (!block) return
    const height = block.cells.length
    const width = Math.max(...block.cells.map(row => row.length))
    commit(pasteBlock(model, at, block), {
      select: { anchor: at, head: { row: at.row + height - 1, col: at.col + width - 1 } },
    })
  }

  const steps: Readonly<Record<string, [number, number]>> = {
    ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
  }

  sink.addEventListener('keydown', event => {
    const command = event.ctrlKey || event.metaKey
    // Deshacer, buscar o guardar no son de las celdas: siguen hasta el editor y la app.
    if (command && !['a', 'c', 'x', 'v'].includes(event.key.toLowerCase()) && event.key.length === 1) return
    event.stopPropagation()
    if (!selection) return
    const step = steps[event.key]
    if (step && !command && !event.altKey) {
      event.preventDefault()
      if (event.shiftKey) {
        select(selection.anchor, { row: selection.head.row + step[0], col: selection.head.col + step[1] })
        return
      }
      const current = bounds()!
      const toStart = step[0] < 0 || step[1] < 0
      activateTable(mounted, toStart ? { row: current.minRow, col: current.minCol } : { row: current.maxRow, col: current.maxCol })
      return
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault()
      deleteSelection()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      const anchor = selection.anchor
      clearSelection()
      activateTable(mounted, anchor)
      return
    }
    if (command && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      select({ row: -1, col: 0 }, { row: lastTableRow(model), col: lastTableCol(model) })
      return
    }
    if (command) return
    if (event.key.length === 1 && !event.altKey && options.onEmptyCells) {
      // Sustituye lo elegido: el navegador la escribe donde está el foco para entonces, que es el texto.
      emptyCells()
      return
    }
    if (event.key.length === 1 || event.key === 'Enter' || event.key === 'Tab') event.preventDefault()
  })
  for (const type of ['beforeinput', 'input', 'keyup', 'keypress']) {
    sink.addEventListener(type, event => {
      event.stopPropagation()
      if (type === 'beforeinput') event.preventDefault()
    })
  }
  const onCopy = (event: ClipboardEvent) => {
    event.stopPropagation()
    event.preventDefault()
    const current = bounds()
    if (!current || !event.clipboardData) return
    event.clipboardData.setData('text/plain', copyRangeMarkdown(model, current))
    event.clipboardData.setData('text/html', copyRangeHtml(model, current))
    if (event.type === 'cut') deleteSelection()
  }
  sink.addEventListener('copy', onCopy)
  sink.addEventListener('cut', onCopy)
  sink.addEventListener('paste', event => {
    event.stopPropagation()
    event.preventDefault()
    pasteInto(event.clipboardData?.getData('text/plain') ?? '', event.clipboardData?.getData('text/html') ?? '')
  })
  sink.addEventListener('blur', () => {
    setTimeout(() => {
      if (docOf(sink).activeElement !== sink && table.isConnected) clearSelection()
    }, 120)
  })

  const labels = mounted.options.labels ?? DEFAULT_TABLE_LABELS
  // Asas para arrastrar filas (en la primera celda) y columnas (en la cabecera).
  const handle = (kind: 'row' | 'col', index: number) => {
    const node = document.createElement('span')
    node.className = `veloxmd-table-handle veloxmd-table-${kind}-handle`
    node.contentEditable = 'false'
    node.dataset.tableControl = `${kind}-handle`
    node.dataset.index = String(index)
    node.title = kind === 'row' ? labels.dragRow : labels.dragColumn
    return node
  }
  for (const element of cellElements()) {
    const cell = cellOf(element)
    if (cell.col === 0) element.appendChild(handle('row', cell.row))
    if (cell.row === -1) element.appendChild(handle('col', cell.col))
  }

  const button = (kind: 'row' | 'col', title: string, run: () => void) => {
    const node = document.createElement('button')
    node.type = 'button'
    node.className = `veloxmd-table-add veloxmd-table-add-${kind}`
    node.dataset.tableControl = `add-${kind}`
    node.title = title
    node.setAttribute('aria-label', title)
    node.textContent = '+'
    node.addEventListener('mousedown', event => {
      event.preventDefault()
      event.stopPropagation()
      if (event.button === 0) run()
    })
    table.appendChild(node)
  }
  button('col', labels.addColumn, () => {
    const col = model.headers.length
    commit(insertColumn(model, col), { edit: { row: -1, col } })
  })
  button('row', labels.addRow, () => {
    const row = model.rows.length
    commit(insertRow(model, row), { edit: { row, col: 0 } })
  })

  const dragHandle = (kind: 'row' | 'col', index: number, event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    const isRow = kind === 'row'
    if (isRow) selectRow(index)
    else selectColumn(index)
    table.classList.add('is-dragging')
    const marker = document.createElement('div')
    marker.className = `veloxmd-table-drop veloxmd-table-drop-${kind}`
    marker.hidden = true
    table.appendChild(marker)
    const rows = () => Array.from(table.querySelectorAll('tr'))
    const boxes = () => (isRow ? rows() : Array.from(rows()[0]?.children ?? [])).map(node => node.getBoundingClientRect())
    const first = isRow ? -1 : 0
    let target = index
    const onMove = (moved: MouseEvent) => {
      const rects = boxes()
      if (!rects.length) return
      const point = isRow ? moved.clientY : moved.clientX
      let found = rects.findIndex(rect => point <= (isRow ? rect.bottom : rect.right))
      if (found === -1) found = rects.length - 1
      target = found + first
      const host = table.getBoundingClientRect()
      const rect = rects[found]
      marker.hidden = target === index
      if (isRow) {
        const y = (target < index ? rect.top : rect.bottom) - host.top
        Object.assign(marker.style, { top: `${y - 1}px`, left: '0px', width: `${host.width}px`, height: '2px' })
      } else {
        const x = (target < index ? rect.left : rect.right) - host.left
        Object.assign(marker.style, { left: `${x - 1}px`, top: '0px', height: `${host.height}px`, width: '2px' })
      }
    }
    const onUp = () => {
      winOf(table).removeEventListener('mousemove', onMove)
      winOf(table).removeEventListener('mouseup', onUp)
      marker.remove()
      table.classList.remove('is-dragging')
      if (target === index) return
      const to = target
      if (isRow) {
        commit(moveRow(model, index, to), {
          select: { anchor: { row: to, col: 0 }, head: { row: to, col: lastTableCol(model) } },
        })
      } else {
        commit(moveColumn(model, index, to), {
          select: { anchor: { row: -1, col: to }, head: { row: lastTableRow(model), col: to } },
        })
      }
    }
    winOf(table).addEventListener('mousemove', onMove)
    winOf(table).addEventListener('mouseup', onUp)
  }

  const cellFromPoint = (x: number, y: number): TableCell | null => {
    const found = docOf(table).elementFromPoint?.(x, y)?.closest?.('th[data-row], td[data-row]')
    return found && table.contains(found) ? cellOf(found) : null
  }

  table.addEventListener('mousedown', event => {
    const target = event.target as Element
    const control = target.closest<HTMLElement>('[data-table-control]')
    if (control?.dataset.tableControl === 'row-handle' || control?.dataset.tableControl === 'col-handle') {
      if (event.button === 0) dragHandle(control.dataset.tableControl === 'row-handle' ? 'row' : 'col', Number(control.dataset.index), event)
      return
    }
    if (control) return
    event.preventDefault()
    event.stopPropagation()
    const cellElement = target.closest('th[data-row], td[data-row]')
    if (!cellElement) {
      activateTable(mounted)
      return
    }
    const here = cellOf(cellElement)
    const current = bounds()
    if (event.button === 2) {
      if (current && boundsContain(current, here)) return
      activateTable(mounted, here)
      return
    }
    if (event.button !== 0) return
    if (event.shiftKey && selection) {
      select(selection.anchor, here)
      return
    }
    let dragged = false
    const onMove = (moved: MouseEvent) => {
      const over = cellFromPoint(moved.clientX, moved.clientY)
      if (!over || (!dragged && sameCell(over, here))) return
      dragged = true
      if (!selection || !sameCell(selection.anchor, here) || !sameCell(selection.head, over)) select(here, over)
    }
    const onUp = () => {
      winOf(table).removeEventListener('mousemove', onMove)
      winOf(table).removeEventListener('mouseup', onUp)
      if (dragged) return
      clearSelection()
      const line = mounted.rowLines[here.row + 1]
      const isMissing = line !== undefined && here.col >= cellsOf(mounted.sourceLines[line]).length
      if (isMissing && options.onMissingCell) options.onMissingCell(mounted.start + line, here.col)
      else activateTable(mounted, here)
    }
    winOf(table).addEventListener('mousemove', onMove)
    winOf(table).addEventListener('mouseup', onUp)
  })

  const pending = pendingByRoot.get(root)
  if (pending?.start === mounted.start) {
    pendingByRoot.delete(root)
    if (pending.select) select(pending.select.anchor, pending.select.head)
    else if (pending.edit) queueMicrotask(() => { if (table.isConnected) activateTable(mounted, pending.edit) })
  }
}

/** Mount static HTML overlays for unfocused tables in hybrid mode. */
export function setupHybridTableOverlays(options: TableOverlayOptions): void {
  const { root, parsedLines, onActivate } = options
  if (parsedLines.length === 0) return
  if (options.onEdit) injectTableInteractionStyles(options.root)

  let scanStart = Math.max(0, options.scanStart ?? 0)
  let scanEnd = Math.min(parsedLines.length, options.scanEnd ?? parsedLines.length)

  const startRange = findTableBlockRange(parsedLines, scanStart)
  if (startRange) scanStart = startRange[0]
  const endRange = findTableBlockRange(parsedLines, Math.max(scanStart, scanEnd - 1))
  if (endRange) scanEnd = endRange[1]

  let lineIndex = scanStart
  while (lineIndex < scanEnd) {
    if (!isTableBlockType(parsedLines[lineIndex]?.blockType ?? '')) {
      lineIndex++
      continue
    }

    const blockRange = findTableBlockRange(parsedLines, lineIndex)
    if (!blockRange || blockRange[0] !== lineIndex) {
      lineIndex++
      continue
    }

    const [start, end] = blockRange
    const blockLines: HTMLElement[] = []
    for (let current = start; current < end; current++) {
      const element = lineElement(root, current)
      if (element) blockLines.push(element)
    }

    const previous = root.querySelector(
      `.veloxmd-table-overlay[data-table-start="${start}"]`,
    ) as HTMLElement | null
    if (previous) {
      previous.remove()
      for (const element of blockLines) element.style.display = ''
    }

    if (blockLines.length === end - start && !blockLines.some(element => element.classList.contains('focused'))) {
      const model = extractTableData(parsedLines.slice(start, end))
      if (model.headers.length > 0) {
        const table = renderStaticTable(model, options.render)
        table.contentEditable = 'false'
        table.classList.add('veloxmd-table-overlay')
        table.dataset.tableStart = String(start)
        table.dataset.tableEnd = String(end)
        tagCells(table)
        const sourceLines = parsedLines.slice(start, end).map(line => line.raw)
        const rowLines = sourceLines.flatMap((_, line) => (parsedLines[start + line].blockType === 'table-separator' ? [] : [line]))
        const mounted: MountedTable = { table, model, start, end, blockLines, sourceLines, rowLines, options: { ...options, onActivate } }

        mountedByElement.set(table, mounted)
        for (const element of blockLines) element.style.display = 'none'
        blockLines[0].parentNode?.insertBefore(table, blockLines[0])

        if (options.onEdit) {
          makeInteractive(mounted, options.onEdit)
        } else {
          table.addEventListener('mousedown', event => {
            event.preventDefault()
            event.stopPropagation()
            const cellElement = (event.target as Element).closest?.('th[data-row], td[data-row]')
            activateTable(mounted, cellElement ? cellOf(cellElement) : undefined)
          })
        }
      }
    }

    lineIndex = end
  }
}
