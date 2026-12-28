export { createTableModel, getTableBorderKey, getTableCell, getTableCellAlign, setTableCell } from './model.js'
export {
  isCompleteTableSelection,
  isTableSeparator,
  createTableParseState,
  detectTableBorderKey,
  extractRawTableCells,
  extractTableData,
  parseTableAlignments,
  parseTableCells,
} from './parse.js'
export { parseTableDocumentLine } from './parse.js'
export type { TableParseState } from './parse.js'
export { renderStaticTable, renderStaticTableBlockAt } from './static-render.js'
export type { StaticTableBlock } from './static-render.js'
export {
  findTableBlockRange,
  isTableBlockType,
  isTableHeaderBlock,
  tableLineClass,
  tableSourceLine,
  TABLE_MARKDOWN_TEMPLATE,
  TABLE_BOX_TEMPLATE,
  TABLE_DEFAULT_TEMPLATE,
  TABLE_SEPARATOR_LINE_CLASS,
} from './line.js'
export { drawnTableRowAt, revealTableSource, setupHybridTableOverlays, shiftTableOverlays } from './overlay.js'
export type { TableOverlayOptions, TableTextSpan } from './overlay.js'
export {
  cursorToTableCell,
  nearestTableCell,
  renderTableText,
  tableCellToCursor,
  TABLE_BORDERS,
  TABLE_GRID_EPSILON,
} from './live-render.js'
export type { LiveTableRenderOptions } from './live-render.js'
export {
  codePointCellWidth,
  formatPortableTableCell,
  graphemeCellWidth,
  normalizeTableCell,
  portableCellWidth,
  portableGraphemes,
  renderPortableTable,
  wrapPortableTableCodeBlock,
} from './portable-render.js'
export {
  portableTableCode,
  portableTableText,
  portableTableTextForSelection,
  writeTableClipboard,
} from './clipboard.js'
export {
  defaultTableWidthMeasurer,
  displayWidth,
  displayWidthToGraphemeIdx,
  graphemeIdxToDisplayWidth,
  graphemeIdxToOffset,
  graphemeLen,
  graphemes,
  initTableCanvas,
  offsetToGraphemeIdx,
  TABLE_TAB_SIZE,
  UnicodeWidthMeasurer,
} from './unicode-width.js'
export * from './ops.js'
export {
  planTableAction,
  TABLE_ACTION_IDS,
  tableActionsAt,
  tableActionsAtCell,
  tableCellAt,
  tableCellTextPosition,
  tableColumnAtOffset,
  tableEditResult,
} from './actions.js'
export type { TableActionId, TableActionOptions, TableActionPlan, TableActionResult, TableContext } from './actions.js'
export {
  fitting,
  formatCells,
  keepCells,
  placeTable,
  TableTextKeys,
  type GuardedEdit,
  type TableLineKind,
  type TableNote,
} from './text/index.js'
export { htmlTableGrid, type HtmlGridSlot } from './html-grid.js'
export { TableEditController } from './controller.js'
export type { TableBoundaryExit, TableCellRange, TableEditResult, TableSelection, TableTextPosition } from './controller.js'
export { TableToolbar } from './toolbar.js'
export type {
  PortableTableRenderResult,
  TableAlign,
  TableBorder,
  TableBorderKey,
  TableCellPos,
  TableModel,
  TableRenderResult,
  TableSelectionScope,
} from './types.js'
export { TABLE_DEFAULT_BORDER } from './types.js'
export type { TableAction, TableToolbarSelection } from './toolbar.js'
