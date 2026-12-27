export interface TableLabels {
  /** La barra de la tabla, para lectores de pantalla. */
  toolbar: string
  header: string
  /** `{n}` = 1, 2, 3… */
  row: string
  column: string
  selectHeader: string
  selectRow: string
  selectColumn: string
  selectTable: string
  all: string
  selection: string
  rows: string
  columns: string
  align: string
  border: string
  insertRowAbove: string
  insertRowBelow: string
  deleteRow: string
  insertColumnBefore: string
  insertColumnAfter: string
  deleteColumn: string
  alignLeft: string
  alignCenter: string
  alignRight: string
  alignJustify: string
  sortAsc: string
  sortDesc: string
  borderStyle: string
  borderBox: string
  borderDouble: string
  copy: string
  copyTitle: string
  copyCode: string
  copyCodeTitle: string
  dragRow: string
  dragColumn: string
  addRow: string
  addColumn: string
  actions: string
}

export const DEFAULT_TABLE_LABELS: TableLabels = {
  toolbar: 'Table editing toolbar',
  header: 'Header',
  row: 'Row {n}',
  column: 'Column {n}',
  selectHeader: 'Select header',
  selectRow: 'Select row {n}',
  selectColumn: 'Select column {n}',
  selectTable: 'Select entire table',
  all: 'All',
  selection: 'Table selection',
  rows: 'Row',
  columns: 'Col',
  align: 'Align',
  border: 'Border',
  insertRowAbove: 'Insert row above',
  insertRowBelow: 'Insert row below',
  deleteRow: 'Delete selected row',
  insertColumnBefore: 'Insert column before',
  insertColumnAfter: 'Insert column after',
  deleteColumn: 'Delete selected column',
  alignLeft: 'Align selection left',
  alignCenter: 'Center selection',
  alignRight: 'Align selection right',
  alignJustify: 'Justify selection',
  sortAsc: 'Sort selected column ascending',
  sortDesc: 'Sort selected column descending',
  borderStyle: 'Table border style',
  borderBox: 'Box drawing',
  borderDouble: 'Double line',
  copy: 'Copy',
  copyTitle: 'Copy portable table',
  copyCode: 'Copy code',
  copyCodeTitle: 'Copy portable table as Markdown code block',
  dragRow: 'Drag to move the row',
  dragColumn: 'Drag to move the column',
  addRow: 'Add row',
  addColumn: 'Add column',
  actions: 'Table actions',
}
