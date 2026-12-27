import type { TableLabels } from './labels.js'
import { caretFromPoint, listenOutside, paintHighlight, rangeBetween, selectionOf } from '../../dom-env.js'
import { portableTableCode, portableTableText, writeTableClipboard } from './clipboard.js'
import { cursorToTableCell, renderTableText, tableCellToCursor } from './live-render.js'
import { getTableBorderKey, getTableCell, setTableCell } from './model.js'
import { TableToolbar, type TableAction } from './toolbar.js'
import type { TableAlign, TableModel, TableRenderResult, TableSelectionScope } from './types.js'
import { graphemeLen, graphemeIdxToOffset, UnicodeWidthMeasurer } from './unicode-width.js'
import { planTableAction, type TableActionId, type TableActionPlan } from './actions.js'
import {
  clearRange,
  copyRangeHtml,
  copyRangeMarkdown,
  deleteRange,
  escapeTableCell,
  lastTableCol,
  lastTableRow,
  parseClipboardBlock,
  pasteBlock,
  rangeBounds,
  setColumnsAlign,
  sortByColumn,
  type TableCell,
  type TableCellBounds,
} from './ops.js'
import { injectTableInteractionStyles, TABLE_CELLS_HIGHLIGHT, TABLE_RANGE_LINE_CLASS } from './interaction-styles.js'
import { setFlatOffset } from '../../cursor.js'
import { lineElement } from '../../line-index.js'
export { type TableAction }

export type TableTextPosition = { line: number; offset: number }
export type TableSelection = { anchor: TableTextPosition; focus: TableTextPosition }
export type TableBoundaryExit = 'before' | 'after'
export type TableCellRange = { anchor: TableCell; head: TableCell }
/** Cambio pedido al editor: reescribir el bloque, mover el cursor o quitar la tabla. */
export type TableEditResult = { lines?: string[]; caret?: TableTextPosition | null; removed?: boolean }

const ARROW_STEPS: Readonly<Record<string, [number, number]>> = {
  ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
}
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph'])

export class TableEditController {
  private model: TableModel | null = null
  private lastRender: TableRenderResult | null = null
  private blockRange: [number, number] | null = null
  private activeRow = -1
  private activeCol = 0
  private selectionScope: TableSelectionScope = 'column'
  private root: HTMLElement | null = null
  private measureElement: Element | null = null
  private readonly measurer = new UnicodeWidthMeasurer()
  private toolbar: TableToolbar
  private actionCb: ((action: TableAction) => void) | null = null
  private rerenderCb: ((newLines: string[], selection?: TableSelection | null) => void) | null = null
  private snapData: { lineTexts: string[]; cursorLine: number; cursorOffset: number } | null = null
  private cellRange: TableCellRange | null = null
  private boundRoot: HTMLElement | null = null
  private editCb: ((result: TableEditResult) => void) | null = null

  private readonly offOutside: () => void

  constructor(private readonly wrapper: HTMLElement, toolbarHost: HTMLElement | null = null, labels?: TableLabels) {
    this.toolbar = new TableToolbar(wrapper, toolbarHost, labels)
    injectTableInteractionStyles(wrapper)
    this.offOutside = listenOutside(wrapper, 'document', 'mouseup', this.onDocumentMouseUp)
  }

  activate(root: HTMLElement, blockRange: [number, number], model: TableModel): void {
    // Un borde suelto (`+---+`) aún no es una tabla: volver a dibujarla lo borraría.
    if (model.headers.length === 0) {
      this.deactivate()
      return
    }
    const preserveSelection = this.model === model
    this.root = root
    const el = lineElement(root, blockRange[0])
    this.measureElement = el ?? root
    this.measurer.configureFromElement(this.measureElement)
    this.blockRange = blockRange
    this.model = model
    if (!preserveSelection) {
      this.activeRow = -1
      this.activeCol = 0
      this.selectionScope = 'column'
    } else {
      this.activeRow = Math.max(-1, Math.min(this.activeRow, this.model.rows.length - 1))
      this.activeCol = Math.max(0, Math.min(this.activeCol, this.model.headers.length - 1))
    }
    this.lastRender = this.renderLive()
    const currentLines = this.readBlockTexts(root)
    const renderedLines = this.lastRender.text.split('\n')
    if (!this.sameLines(currentLines, renderedLines) && this.rerenderCb) {
      const selection = this.mapCurrentSelection(root, currentLines, renderedLines)
      this.rerenderCb(renderedLines, selection)
      return
    }
    this.writeBlockTexts(root, renderedLines)
    if (el) this.toolbar.show(el.getBoundingClientRect())
    this.syncToolbar()
    this.toolbar.onAction((a) => this.actionCb?.(a))
    this.bindRoot(root)
    if (!preserveSelection) this.cellRange = null
    this.paintCellRange()
  }
  deactivate(): void {
    this.cellRange = null
    this.paintCellRange()
    this.model = null; this.lastRender = null; this.blockRange = null
    this.root = null; this.measureElement = null; this.snapData = null; this.toolbar.hide()
  }
  isActive(): boolean { return this.model !== null }
  hasPendingSnap(): boolean { return this.snapData !== null }
  getToolbar(): TableToolbar { return this.toolbar }
  getModel(): TableModel | null { return this.model }
  getBlockRange(): [number, number] | null { return this.blockRange }
  getActiveCell() { return { row: this.activeRow, col: this.activeCol } }
  getSelectionScope(): TableSelectionScope { return this.selectionScope }
  syncActiveCellFromSelection(root: HTMLElement = this.root!): boolean {
    if (!this.model || !this.lastRender || !this.blockRange || !root) return false
    const selection = selectionOf(this.boundRoot ?? this.wrapper)
    if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
      this.syncCellRangeFromNativeSelection(selection, root)
      return false
    }
    if (!selection || !selection.isCollapsed || selection.rangeCount === 0) return false
    const lineElement = this.lineOf(selection.focusNode, root)
    if (!lineElement) return false
    const relativeLine = Number(lineElement.dataset.line) - this.blockRange[0]
    if (relativeLine < 0 || relativeLine >= this.lastRender.text.split('\n').length) return false
    const offset = this.flatOffset(lineElement, selection.focusNode!, selection.focusOffset)
    const cell = cursorToTableCell(this.model, this.toAbs(relativeLine, offset), this.lastRender.cellMap)
    if (!cell) return false
    const changed = cell.row !== this.activeRow || cell.col !== this.activeCol || this.selectionScope !== 'column'
    this.activeRow = cell.row
    this.activeCol = cell.col
    this.selectionScope = 'column'
    if (changed) this.syncToolbar()
    return changed
  }
  getEnterBoundaryExit(): TableBoundaryExit | null {
    if (!this.root || !this.blockRange) return null
    const selection = selectionOf(this.boundRoot ?? this.wrapper)
    if (!selection || !selection.isCollapsed || selection.rangeCount === 0) return null
    const range = selection.getRangeAt(0)
    const lineElement = this.lineOf(range.startContainer, this.root)
    if (!lineElement) return null

    const line = Number(lineElement.dataset.line)
    const offset = this.flatOffset(lineElement, range.startContainer, range.startOffset)
    if (line === this.blockRange[0] && offset === 0) return 'before'
    if (line === this.blockRange[1] - 1 && offset === this.readLineText(lineElement).length) return 'after'
    return null
  }
  onNeedRerender(cb: (lines: string[], selection?: TableSelection | null) => void): void { this.rerenderCb = cb }
  onAction(cb: (action: TableAction) => void): void { this.actionCb = cb }
  /** Cambios que nacen dentro de la tabla (portapapeles, ratón): el editor los aplica en un solo paso. */
  onEdit(cb: (result: TableEditResult) => void): void { this.editCb = cb }
  refreshFontMetrics(): boolean {
    if (!this.root || !this.measureElement || !this.model) return false
    this.measurer.configureFromElement(this.measureElement, true)
    this.lastRender = this.renderLive()
    const currentLines = this.readBlockTexts(this.root)
    const renderedLines = this.lastRender.text.split('\n')
    if (!this.sameLines(currentLines, renderedLines) && this.rerenderCb) {
      this.rerenderCb(renderedLines, this.mapCurrentSelection(this.root, currentLines, renderedLines))
    } else {
      this.writeBlockTexts(this.root, renderedLines)
    }
    return true
  }
  getPortableText(): string | null { return this.model ? portableTableText(this.model) : null }
  getPortableCode(): string | null { return this.model ? portableTableCode(this.model) : null }
  snap(root: HTMLElement): void {
    if (!this.blockRange) return
    const lineTexts = this.readBlockTexts(root)
    const sel = selectionOf(this.boundRoot ?? this.wrapper)
    let cLine = 0, cOff = 0
    if (sel && sel.rangeCount > 0) {
      const r = sel.getRangeAt(0), lineEl = this.lineOf(r.startContainer, root)
      if (lineEl) {
        cLine = parseInt(lineEl.dataset.line || '0', 10) - this.blockRange[0]
        cOff = this.flatOffset(lineEl, r.startContainer, r.startOffset)
      }
    }
    this.snapData = { lineTexts, cursorLine: cLine, cursorOffset: cOff }
  }
  handleInput(root: HTMLElement): { line: number; offset: number } | null {
    if (!this.model || !this.lastRender || !this.blockRange || !this.snapData) return null
    const newTexts = this.readBlockTexts(root)
    const { lineTexts: oldTexts, cursorLine: sLine, cursorOffset: sOff } = this.snapData
    this.snapData = null
    let chLine = sLine
    for (let i = 0; i < Math.max(oldTexts.length, newTexts.length); i++)
      if ((oldTexts[i] ?? '') !== (newTexts[i] ?? '')) { chLine = i; break }
    const oldAbs = this.toAbs(sLine, sOff)
    const cell = cursorToTableCell(this.model, oldAbs, this.lastRender.cellMap)
    if (!cell) return null
    const oldL = oldTexts[chLine] ?? '', newL = newTexts[chLine] ?? ''
    const diff = newL.length - oldL.length
    const raw = getTableCell(this.model, cell.row, cell.col), gi = cell.gi
    let txt: string, ngi: number
    if (diff >= 0) {
      const at = graphemeIdxToOffset(raw, gi)
      const ins = diff > 0 ? newL.slice(sOff, sOff + diff) : ''
      txt = raw.slice(0, at) + ins + raw.slice(at); ngi = gi + graphemeLen(ins)
    } else {
      const dc = Math.min(gi, -diff)
      const s = graphemeIdxToOffset(raw, gi - dc), e = graphemeIdxToOffset(raw, gi)
      txt = raw.slice(0, s) + raw.slice(e); ngi = gi - dc
    }
    setTableCell(this.model, cell.row, cell.col, txt)
    this.activeRow = cell.row; this.activeCol = cell.col
    this.lastRender = this.renderLive()
    this.writeBlockTexts(root, this.lastRender.text.split('\n'))
    this.syncToolbar()
    return this.fromAbs(tableCellToCursor(this.model, cell.row, cell.col, ngi, this.lastRender.cellMap))
  }
  navigateTab(reverse: boolean): { start: { line: number; offset: number }; end: { line: number; offset: number } } | null {
    if (!this.model || !this.lastRender || !this.blockRange) return null
    const cc = this.model.headers.length, rc = this.model.rows.length
    let r = this.activeRow, c = this.activeCol
    if (reverse) { c--; if (c < 0) { c = cc - 1; r--; if (r < -1) r = rc - 1 } }
    else {
      c++; if (c >= cc) { c = 0; r++
        if (r >= rc) {
          this.model.rows.push(new Array(cc).fill(''))
          this.lastRender = this.renderLive()
          r = this.model.rows.length - 1
          this.rerenderCb?.(this.lastRender.text.split('\n'))
        }
      }
    }
    this.activeRow = r; this.activeCol = c; this.syncToolbar()
    const t = getTableCell(this.model, r, c)
    const s = this.fromAbs(tableCellToCursor(this.model, r, c, 0, this.lastRender.cellMap))
    const e = this.fromAbs(tableCellToCursor(this.model, r, c, graphemeLen(t), this.lastRender.cellMap))
    return (s && e) ? { start: s, end: e } : null
  }
  insertRowBelow(): string[] | null {
    if (!this.model) return null
    const at = this.activeRow === -1 ? 0 : this.activeRow + 1
    this.insertRowAt(at)
    this.activeRow = at
    this.activeCol = Math.max(0, Math.min(this.activeCol, this.model.headers.length - 1))
    this.selectionScope = 'row'
    this.lastRender = this.renderLive(); this.syncToolbar()
    return this.lastRender.text.split('\n')
  }
  executeAction(action: TableAction): string[] | null {
    if (!this.model || !this.lastRender) return null
    const cc = this.model.headers.length
    switch (action.type) {
      case 'add-row': return this.insertRowBelow()
      case 'add-col':
        this.insertColumnAt(cc)
        this.selectionScope = 'column'
        break
      case 'insert-col-after':
        this.insertColumnAt(Math.min(cc, this.activeCol + 1))
        this.selectionScope = 'column'
        break
      case 'insert-col-before':
        this.insertColumnAt(Math.max(0, this.activeCol))
        this.selectionScope = 'column'
        break
      case 'insert-row-above': {
        const at = this.activeRow < 0 ? 0 : this.activeRow
        this.insertRowAt(at)
        this.activeRow = at
        this.selectionScope = 'row'
        break
      }
      case 'insert-row-below': return this.insertRowBelow()
      case 'delete-row':
        if (this.activeRow < 0 || this.model.rows.length <= 1) return null
        this.selectionScope = 'row'
        this.deleteRowAt(this.activeRow)
        if (this.activeRow >= this.model.rows.length) this.activeRow = this.model.rows.length - 1; break
      case 'delete-col':
        if (cc <= 1) return null
        this.selectionScope = 'column'
        this.model.headers.splice(this.activeCol, 1); this.model.colAligns.splice(this.activeCol, 1)
        for (const r of this.model.rows) r.splice(this.activeCol, 1)
        if (this.activeCol >= this.model.headers.length) this.activeCol = this.model.headers.length - 1; break
      case 'sort-asc':
      case 'sort-desc': {
        this.selectionScope = 'column'
        const sorted = sortByColumn(this.model, this.activeCol, action.type === 'sort-desc')
        this.model.rows = sorted.rows
        this.model.rowAligns = sorted.rowAligns
        break
      }
      case 'set-align': this.model.colAligns[action.col] = action.align; break
      case 'set-selection-align': this.alignSelection(action.align); break
      case 'select-row':
        this.selectionScope = 'row'; this.syncToolbar(); return null
      case 'select-column':
        this.selectionScope = 'column'; this.syncToolbar(); return null
      case 'select-table':
        this.selectionScope = 'table'; this.syncToolbar(); return null
      case 'set-border': this.model.borderKey = action.borderKey; break
      case 'copy': void writeTableClipboard(portableTableText(this.model)).catch(() => {}); return null
      case 'copy-code': void writeTableClipboard(portableTableCode(this.model)).catch(() => {}); return null
    }
    this.lastRender = this.renderLive(); this.syncToolbar()
    return this.lastRender.text.split('\n')
  }
  destroy(): void {
    this.deactivate(); this.toolbar.destroy(); this.measurer.destroy()
    this.unbindRoot()
    this.offOutside()
    this.actionCb = null; this.rerenderCb = null; this.editCb = null
  }

  // ── Acciones de la API por posición ────────────────────────────────────────

  canRunAction(action: TableActionId): boolean {
    return !!this.model && planTableAction(this.model, action, this.currentCell()) !== null
  }

  /** Ejecuta una acción de tabla sobre la celda activa; el editor aplica el resultado. */
  runAction(action: TableActionId): TableEditResult | null {
    if (!this.model) return null
    const plan = planTableAction(this.model, action, this.currentCell())
    return plan ? this.applyPlan(plan) : null
  }

  /** Sustituye el modelo, redibuja con el medidor del editor y deja el cursor en la celda destino. */
  applyPlan(plan: TableActionPlan, keepRange: TableCellRange | null = null): TableEditResult | null {
    if (!this.model || !this.blockRange) return null
    if (!plan.table || plan.table.headers.length === 0) return { lines: [''], removed: true, caret: { line: this.blockRange[0], offset: 0 } }
    this.model = plan.table
    this.activeRow = Math.max(-1, Math.min(plan.target.row, lastTableRow(this.model)))
    this.activeCol = Math.max(0, Math.min(plan.target.col, lastTableCol(this.model)))
    this.cellRange = keepRange
    this.lastRender = this.renderLive()
    this.syncToolbar()
    return { lines: this.lastRender.text.split('\n'), caret: this.cellEndPosition(this.activeRow, this.activeCol) }
  }

  // ── Selección de varias celdas ─────────────────────────────────────────────

  getCellRange(): TableCellRange | null { return this.cellRange ? { ...this.cellRange } : null }
  getCellRangeBounds(): TableCellBounds | null {
    return this.model && this.cellRange ? rangeBounds(this.model, this.cellRange.anchor, this.cellRange.head) : null
  }

  selectCells(anchor: TableCell, head: TableCell): void {
    if (!this.model) return
    const clampCell = (cell: TableCell) => ({
      row: Math.max(-1, Math.min(cell.row, lastTableRow(this.model!))),
      col: Math.max(0, Math.min(cell.col, lastTableCol(this.model!))),
    })
    this.cellRange = { anchor: clampCell(anchor), head: clampCell(head) }
    this.activeRow = this.cellRange.head.row
    this.activeCol = this.cellRange.head.col
    this.syncToolbar()
    this.paintCellRange()
  }

  clearCellRange(): void {
    if (!this.cellRange) return
    this.cellRange = null
    this.paintCellRange()
  }

  selectAllCells(): void {
    if (!this.model) return
    this.selectCells({ row: -1, col: 0 }, { row: lastTableRow(this.model), col: lastTableCol(this.model) })
  }

  /** Teclas de tabla: `true` si se consumió sin cambios, un resultado si hay que aplicarlo, `null` si no es de la tabla. */
  handleKey(e: KeyboardEvent): TableEditResult | true | null {
    if (!this.model || !this.lastRender || e.isComposing) return null
    const command = e.ctrlKey || e.metaKey
    const step = ARROW_STEPS[e.key]
    const range = this.cellRange
    if (range) {
      if (MODIFIER_KEYS.has(e.key)) return null
      if (step && !command && !e.altKey) {
        if (e.shiftKey) {
          this.selectCells(range.anchor, { row: range.head.row + step[0], col: range.head.col + step[1] })
          return true
        }
        const bounds = this.getCellRangeBounds()!
        const toStart = step[0] < 0 || step[1] < 0
        const cell = toStart ? { row: bounds.minRow, col: bounds.minCol } : { row: bounds.maxRow, col: bounds.maxCol }
        this.clearCellRange()
        return { caret: toStart ? this.cellStartPosition(cell.row, cell.col) : this.cellEndPosition(cell.row, cell.col) }
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.altKey) return this.deleteCellRange()
      if (e.key === 'Escape') {
        this.clearCellRange()
        return { caret: this.cellEndPosition(range.anchor.row, range.anchor.col) }
      }
      if (command && !e.altKey && e.key.toLowerCase() === 'a') { this.selectAllCells(); return true }
      if (command && ['c', 'x', 'v'].includes(e.key.toLowerCase())) return null
      this.clearCellRange()
      return null
    }
    if ((e.key === 'Backspace' || e.key === 'Delete') && !e.altKey && selectionOf(this.boundRoot ?? this.wrapper)?.isCollapsed) {
      // En el borde de la celda no hay nada que borrar: los separadores no se tocan.
      const caret = this.caretCell()
      const length = caret ? graphemeLen(getTableCell(this.model, caret.row, caret.col)) : 0
      return caret && (e.key === 'Backspace' ? caret.gi === 0 : caret.gi >= length) ? true : null
    }
    if (step && e.shiftKey && !command && !e.altKey) {
      const caret = this.caretCell()
      if (!caret) return null
      const length = graphemeLen(getTableCell(this.model, caret.row, caret.col))
      const atEdge = step[0] !== 0 || (step[1] < 0 ? caret.gi === 0 : caret.gi >= length)
      if (!atEdge) return null
      const next = { row: caret.row + step[0], col: caret.col + step[1] }
      if (next.row < -1 || next.row > lastTableRow(this.model) || next.col < 0 || next.col > lastTableCol(this.model)) return true
      this.selectCells({ row: caret.row, col: caret.col }, next)
      return { caret: this.cellEndPosition(next.row, next.col) }
    }
    return null
  }

  /** Copiar, cortar y pegar por rangos; `true`/resultado si la tabla se ocupó del evento. */
  handleClipboard(e: ClipboardEvent): TableEditResult | true | null {
    if (!this.model) return null
    const bounds = this.getCellRangeBounds()
    if (e.type === 'copy' || e.type === 'cut') {
      if (!bounds || !e.clipboardData) return null
      e.clipboardData.setData('text/plain', copyRangeMarkdown(this.model, bounds))
      e.clipboardData.setData('text/html', copyRangeHtml(this.model, bounds))
      return e.type === 'cut' ? this.deleteCellRange() : true
    }
    if (e.type !== 'paste') return null
    const text = e.clipboardData?.getData('text/plain') ?? ''
    const html = e.clipboardData?.getData('text/html') ?? ''
    const block = parseClipboardBlock(text, html)
    const at = bounds ? { row: bounds.minRow, col: bounds.minCol } : this.caretCell()
    if (!at) return null
    if (!block) {
      if (!bounds || !text) return null
      return this.applyPlan({ table: pasteBlock(this.model, at, { cells: [[escapeTableCell(text)]] }), target: at })
    }
    const height = block.cells.length
    const width = Math.max(...block.cells.map(row => row.length))
    return this.applyPlan({
      table: pasteBlock(this.model, at, block),
      target: { row: at.row + height - 1, col: at.col + width - 1 },
    })
  }

  /** Alinea las columnas del rango (o la columna activa). */
  alignCellRange(align: TableAlign): TableEditResult | null {
    if (!this.model) return null
    const bounds = this.getCellRangeBounds() ?? { minRow: this.activeRow, maxRow: this.activeRow, minCol: this.activeCol, maxCol: this.activeCol }
    return this.applyPlan({ table: setColumnsAlign(this.model, bounds.minCol, bounds.maxCol, align), target: this.currentCell() }, this.cellRange)
  }

  clearCellRangeContent(): TableEditResult | null {
    const bounds = this.getCellRangeBounds()
    if (!this.model || !bounds) return null
    return this.applyPlan({ table: clearRange(this.model, bounds), target: { row: bounds.minRow, col: bounds.minCol } })
  }

  /** Borra el rango como Obsidian: filas o columnas completas se quitan; si no, se vacían. */
  deleteCellRange(): TableEditResult | null {
    const bounds = this.getCellRangeBounds()
    if (!this.model || !bounds) return null
    const fullWidth = bounds.minCol === 0 && bounds.maxCol === lastTableCol(this.model)
    const target = { row: Math.max(-1, bounds.minRow - (fullWidth ? 1 : 0)), col: bounds.minCol }
    return this.applyPlan({ table: deleteRange(this.model, bounds), target })
  }

  private currentCell(): TableCell {
    const caret = this.caretCell()
    return caret ? { row: caret.row, col: caret.col } : { row: this.activeRow, col: this.activeCol }
  }

  private caretCell(): { row: number; col: number; gi: number } | null {
    if (!this.root) return null
    const selection = selectionOf(this.boundRoot ?? this.wrapper)
    if (!selection || selection.rangeCount === 0) return null
    return this.cellAtNode(selection.focusNode, selection.focusOffset)
  }

  private cellAtNode(node: Node | null, offset: number): { row: number; col: number; gi: number } | null {
    if (!this.model || !this.lastRender || !this.blockRange || !this.root || !node) return null
    const lineElement = this.lineOf(node, this.root)
    if (!lineElement) return null
    const relativeLine = Number(lineElement.dataset.line) - this.blockRange[0]
    if (relativeLine < 0 || relativeLine >= this.blockRange[1] - this.blockRange[0]) return null
    const flat = this.flatOffset(lineElement, node, offset)
    return cursorToTableCell(this.model, this.toAbs(relativeLine, flat), this.lastRender.cellMap)
  }

  private cellEndPosition(row: number, col: number): TableTextPosition | null {
    if (!this.model || !this.lastRender) return null
    return this.fromAbs(tableCellToCursor(this.model, row, col, graphemeLen(getTableCell(this.model, row, col)), this.lastRender.cellMap))
  }

  private cellStartPosition(row: number, col: number): TableTextPosition | null {
    if (!this.model || !this.lastRender) return null
    return this.fromAbs(tableCellToCursor(this.model, row, col, 0, this.lastRender.cellMap))
  }

  private syncCellRangeFromNativeSelection(selection: Selection, root: HTMLElement): void {
    const anchor = this.cellAtNode(selection.anchorNode, selection.anchorOffset)
    const head = this.cellAtNode(selection.focusNode, selection.focusOffset)
    if (!anchor || !head || !root.contains(selection.anchorNode)) {
      this.clearCellRange()
      return
    }
    if (anchor.row === head.row && anchor.col === head.col) {
      this.clearCellRange()
      return
    }
    this.selectCells({ row: anchor.row, col: anchor.col }, { row: head.row, col: head.col })
  }

  /** Al soltar el ratón tras arrastrar entre celdas, la selección nativa se recoge en la celda final. */
  private onDocumentMouseUp = (): void => {
    if (!this.cellRange || !this.root) return
    const selection = selectionOf(this.boundRoot ?? this.wrapper)
    if (!selection || selection.isCollapsed) return
    const caret = this.cellEndPosition(this.cellRange.head.row, this.cellRange.head.col)
    if (!caret) return
    const line = lineElement(this.root, caret.line)
    const point = line ? setFlatOffset(line, caret.offset) : null
    if (!point) return
    selection.collapse(point.node, point.offset)
  }

  private onRootMouseDown = (e: MouseEvent): void => {
    if (!this.model || e.button !== 0) return
    if (!e.shiftKey) {
      this.clearCellRange()
      return
    }
    const range = this.cellRange
    if (!range) return
    const clicked = this.cellFromPoint(e.clientX, e.clientY)
    if (!clicked) return
    e.preventDefault()
    this.selectCells(range.anchor, clicked)
  }

  private onRootClipboard = (e: ClipboardEvent): void => {
    if (!this.model || !this.root) return
    const selection = selectionOf(this.boundRoot ?? this.wrapper)
    if (!this.cellRange && (!selection?.focusNode || !this.cellAtNode(selection.focusNode, selection.focusOffset))) return
    const result = this.handleClipboard(e)
    if (!result) return
    e.preventDefault()
    e.stopImmediatePropagation()
    if (result !== true) this.editCb?.(result)
  }

  private cellFromPoint(x: number, y: number): TableCell | null {
    const point = this.boundRoot ? caretFromPoint(this.boundRoot, x, y) : null
    const cell = point ? this.cellAtNode(point.node, point.offset) : null
    return cell && { row: cell.row, col: cell.col }
  }

  private bindRoot(root: HTMLElement): void {
    if (this.boundRoot === root) return
    this.unbindRoot()
    this.boundRoot = root
    root.addEventListener('mousedown', this.onRootMouseDown, true)
    root.addEventListener('copy', this.onRootClipboard, true)
    root.addEventListener('cut', this.onRootClipboard, true)
    root.addEventListener('paste', this.onRootClipboard, true)
  }

  private unbindRoot(): void {
    const root = this.boundRoot
    if (!root) return
    root.removeEventListener('mousedown', this.onRootMouseDown, true)
    root.removeEventListener('copy', this.onRootClipboard, true)
    root.removeEventListener('cut', this.onRootClipboard, true)
    root.removeEventListener('paste', this.onRootClipboard, true)
    this.boundRoot = null
  }

  /** Pinta el rango con la API de resaltados de CSS (sin tocar el DOM del texto). */
  private paintCellRange(): void {
    const root = this.root ?? this.boundRoot
    root?.querySelectorAll(`.${TABLE_RANGE_LINE_CLASS}`).forEach(line => line.classList.remove(TABLE_RANGE_LINE_CLASS))
    if (root) paintHighlight(TABLE_CELLS_HIGHLIGHT, this, [], root)
    const bounds = this.getCellRangeBounds()
    if (!bounds || !this.root || !this.lastRender || !this.blockRange) return
    for (let line = this.blockRange[0]; line < this.blockRange[1]; line++) {
      lineElement(this.root, line)?.classList.add(TABLE_RANGE_LINE_CLASS)
    }
    const ranges: Range[] = []
    for (const cell of this.lastRender.cellMap) {
      if (cell.row < bounds.minRow || cell.row > bounds.maxRow || cell.col < bounds.minCol || cell.col > bounds.maxCol) continue
      const line = lineElement(this.root, this.blockRange[0] + cell.li)
      if (!line) continue
      const start = setFlatOffset(line, Math.max(0, cell.start - 1))
      const end = setFlatOffset(line, cell.end + 1)
      if (!start || !end) continue
      const range = rangeBetween(start, end)
      if (range) ranges.push(range)
    }
    paintHighlight(TABLE_CELLS_HIGHLIGHT, this, ranges, this.root)
  }

  private renderLive(): TableRenderResult {
    if (this.measureElement) this.measurer.configureFromElement(this.measureElement)
    return renderTableText(this.model!, getTableBorderKey(this.model!), { measurer: this.measurer, widthMode: 'measured' })
  }

  private readBlockTexts(root: HTMLElement): string[] {
    const out: string[] = []
    for (let i = this.blockRange![0]; i < this.blockRange![1]; i++) {
      const el = lineElement(root, i)
      out.push(el ? this.readLineText(el) : '')
    }
    return out
  }

  private writeBlockTexts(root: HTMLElement, lines: string[]): void {
    if (!this.blockRange) return
    for (let i = 0; i < lines.length; i++) {
      const el = lineElement(root, this.blockRange[0] + i)
      if (el && el.textContent !== lines[i]) el.textContent = lines[i]
    }
  }

  private sameLines(left: string[], right: string[]): boolean {
    return left.length === right.length && left.every((line, index) => line === right[index])
  }

  private mapCurrentSelection(root: HTMLElement, oldLines: string[], newLines: string[]): TableSelection | null {
    if (!this.blockRange) return null
    const selection = selectionOf(this.boundRoot ?? this.wrapper)
    if (!selection || selection.rangeCount === 0) return null
    const endpoint = (node: Node | null, offset: number): TableTextPosition | null => {
      const lineElement = this.lineOf(node, root)
      if (!lineElement) return null
      const line = Number(lineElement.dataset.line)
      const relativeLine = line - this.blockRange![0]
      if (relativeLine < 0 || relativeLine >= oldLines.length || relativeLine >= newLines.length) return null
      const flatOffset = this.flatOffset(lineElement, node!, offset)
      return { line, offset: this.mapLineOffset(oldLines[relativeLine], newLines[relativeLine], flatOffset) }
    }
    const anchor = endpoint(selection.anchorNode, selection.anchorOffset)
    const focus = endpoint(selection.focusNode, selection.focusOffset)
    return anchor && focus ? { anchor, focus } : null
  }

  private mapLineOffset(oldLine: string, newLine: string, offset: number): number {
    const safeOffset = Math.max(0, Math.min(offset, oldLine.length))
    if (safeOffset === 0) return 0
    if (safeOffset === oldLine.length) return newLine.length
    const oldPosts = this.characterOffsets(oldLine, '|')
    const newPosts = this.characterOffsets(newLine, '|')
    if (oldPosts.length !== newPosts.length || oldPosts.length < 2) {
      return Math.round((safeOffset / Math.max(1, oldLine.length)) * newLine.length)
    }
    const exactPost = oldPosts.indexOf(safeOffset)
    if (exactPost >= 0) return newPosts[exactPost]
    for (let index = 0; index < oldPosts.length - 1; index++) {
      const oldStart = oldPosts[index] + 1
      const oldEnd = oldPosts[index + 1]
      if (safeOffset < oldStart || safeOffset > oldEnd) continue
      const newStart = newPosts[index] + 1
      const newEnd = newPosts[index + 1]
      const oldSegment = oldLine.slice(oldStart, oldEnd)
      const newSegment = newLine.slice(newStart, newEnd)
      const oldContentStart = oldSegment.search(/\S/)
      const newContentStart = newSegment.search(/\S/)
      const oldTrimmedEnd = oldSegment.trimEnd().length
      const newTrimmedEnd = newSegment.trimEnd().length
      const relative = safeOffset - oldStart
      if (oldContentStart >= 0 && newContentStart >= 0 && relative >= oldContentStart && relative <= oldTrimmedEnd) {
        return newStart + Math.min(newTrimmedEnd, newContentStart + (relative - oldContentStart))
      }
      const ratio = relative / Math.max(1, oldEnd - oldStart)
      return Math.round(newStart + ratio * (newEnd - newStart))
    }
    return Math.min(safeOffset, newLine.length)
  }

  private characterOffsets(text: string, character: string): number[] {
    const offsets: number[] = []
    for (let index = 0; index < text.length; index++) if (text[index] === character) offsets.push(index)
    return offsets
  }

  private readLineText(el: HTMLElement): string {
    let t = ''
    for (let n = 0; n < el.childNodes.length; n++) {
      const nd = el.childNodes[n]
      if (nd.nodeType === Node.TEXT_NODE) t += nd.textContent || ''
      else if (nd instanceof HTMLElement) {
        if (nd.contentEditable === 'false') continue
        t += nd.textContent || ''
      }
    }
    return t
  }

  private lineOf(node: Node | null, root: HTMLElement): HTMLElement | null {
    let c = node
    while (c && c !== root) {
      if (c instanceof HTMLElement && c.dataset.line !== undefined) return c
      c = c.parentNode
    }
    return null
  }

  private flatOffset(lineEl: HTMLElement, container: Node, offset: number): number {
    let flat = 0
    const walk = (node: Node): boolean => {
      if (node === container) { flat += (node.nodeType === Node.TEXT_NODE) ? offset : 0; return true }
      if (node.nodeType === Node.TEXT_NODE) flat += (node.textContent || '').length
      else if (node instanceof HTMLElement && node.contentEditable === 'false') return false
      for (let n = 0; n < node.childNodes.length; n++) { if (walk(node.childNodes[n])) return true }
      return false
    }
    walk(lineEl); return flat
  }

  private fromAbs(abs: number): { line: number; offset: number } | null {
    if (!this.lastRender || !this.blockRange) return null
    const lines = this.lastRender.text.split('\n')
    let pos = 0
    for (let i = 0; i < lines.length; i++) {
      if (abs <= pos + lines[i].length) return { line: this.blockRange[0] + i, offset: abs - pos }
      pos += lines[i].length + 1
    }
    return null
  }

  private toAbs(line: number, offset: number): number {
    if (!this.lastRender) return 0
    const lines = this.lastRender.text.split('\n')
    let abs = 0
    for (let i = 0; i < line && i < lines.length; i++) abs += lines[i].length + 1
    return abs + Math.min(offset, lines[line]?.length ?? 0)
  }

  private insertRowAt(index: number): void {
    if (!this.model) return
    const at = Math.max(0, Math.min(index, this.model.rows.length))
    const shifted: Record<number, TableAlign> = {}
    for (const [rawRow, align] of Object.entries(this.model.rowAligns)) {
      const row = Number(rawRow)
      shifted[row >= at && row >= 0 ? row + 1 : row] = align
    }
    this.model.rowAligns = shifted
    this.model.rows.splice(at, 0, new Array(this.model.headers.length).fill(''))
  }

  private deleteRowAt(index: number): void {
    if (!this.model || index < 0 || index >= this.model.rows.length) return
    this.model.rows.splice(index, 1)
    const shifted: Record<number, TableAlign> = {}
    for (const [rawRow, align] of Object.entries(this.model.rowAligns)) {
      const row = Number(rawRow)
      if (row === index) continue
      shifted[row > index ? row - 1 : row] = align
    }
    this.model.rowAligns = shifted
  }

  private insertColumnAt(index: number): void {
    if (!this.model) return
    const at = Math.max(0, Math.min(index, this.model.headers.length))
    const nextNumber = this.model.headers.length + 1
    this.model.headers.splice(at, 0, `Col${nextNumber}`)
    this.model.colAligns.splice(at, 0, 'left')
    for (const row of this.model.rows) row.splice(at, 0, '')
    this.activeCol = at
  }

  private alignSelection(align: TableAlign): void {
    if (!this.model) return
    if (this.selectionScope === 'table') {
      this.model.colAligns.fill(align)
      this.model.rowAligns = {}
      return
    }
    if (this.selectionScope === 'row') {
      this.model.rowAligns[this.activeRow] = align
      return
    }
    this.model.colAligns[this.activeCol] = align
  }

  private selectedAlignment(): TableAlign | null {
    if (!this.model) return null
    if (this.selectionScope === 'column') return this.model.colAligns[this.activeCol] ?? 'left'
    if (this.selectionScope === 'row') {
      const rowAlign = this.model.rowAligns[this.activeRow]
      if (rowAlign) return rowAlign
      const values = new Set(this.model.colAligns)
      return values.size === 1 ? (this.model.colAligns[0] ?? 'left') : null
    }
    const values = new Set<TableAlign>(this.model.colAligns)
    for (const align of Object.values(this.model.rowAligns)) values.add(align)
    return values.size === 1 ? Array.from(values)[0] : null
  }

  private syncToolbar(): void {
    if (!this.model) return
    this.toolbar.updateSelection({
      row: this.activeRow,
      col: this.activeCol,
      totalRows: this.model.rows.length + 1,
      totalCols: this.model.headers.length,
      scope: this.selectionScope,
      align: this.selectedAlignment(),
    })
    this.toolbar.updateBorder(getTableBorderKey(this.model))
  }
}
