import { TABLE_BORDERS, TABLE_DEFAULT_BORDER, type TableAlign, type TableBorderKey, type TableModel } from './types.js'

export function createTableModel(
  headers: string[],
  colAligns?: TableAlign[],
  borderKey: TableBorderKey = TABLE_DEFAULT_BORDER,
): TableModel {
  return {
    headers: [...headers],
    rows: [],
    colAligns: headers.map((_, index) => colAligns?.[index] ?? 'left'),
    rowAligns: {},
    borderKey,
  }
}

export function getTableBorderKey(table: TableModel): TableBorderKey {
  return table.borderKey && table.borderKey in TABLE_BORDERS
    ? table.borderKey
    : TABLE_DEFAULT_BORDER
}

export function getTableCellAlign(table: TableModel, row: number, column: number): TableAlign {
  return table.rowAligns[row] ?? table.colAligns[column] ?? 'left'
}

export function getTableCell(table: TableModel, row: number, column: number): string {
  return row === -1 ? (table.headers[column] ?? '') : (table.rows[row]?.[column] ?? '')
}

export function setTableCell(table: TableModel, row: number, column: number, value: string): void {
  if (row === -1) table.headers[column] = value
  else if (table.rows[row]) table.rows[row][column] = value
}
