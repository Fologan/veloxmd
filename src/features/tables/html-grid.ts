/** Lo que hay en un hueco de la tabla: su celda, y si empieza ahí o llega con `colspan` o `rowspan`. */
export interface HtmlGridSlot { cell: Element; starts: boolean }

/** Una tabla rara no puede pedir miles de columnas. */
const MAX_SPAN = 100

const spanOf = (cell: Element, name: string) => {
  const span = Number.parseInt(cell.getAttribute(name) ?? '1', 10)
  return Number.isNaN(span) || span < 0 ? 1 : span
}

/**
 * Las filas de una `<table>` con cada celda en su columna. Una que ocupa varias
 * (`colspan`) o varias filas (`rowspan`) aparece en todos sus huecos. Un hueco
 * sin celda queda `undefined`; las filas sin ninguna no salen.
 */
export function htmlTableGrid(table: Element): (HtmlGridSlot | undefined)[][] {
  const rows = [...table.querySelectorAll('tr')].filter((row) => row.closest('table') === table)
  const grid: (HtmlGridSlot | undefined)[][] = rows.map(() => [])
  rows.forEach((row, top) => {
    let col = 0
    for (const cell of row.children) {
      if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue
      while (grid[top][col]) col++
      const width = Math.min(Math.max(spanOf(cell, 'colspan'), 1), MAX_SPAN)
      // Ninguna pasa de su grupo (`thead`, `tbody`…); con 0, llega hasta el final de él.
      const group = rows.filter((other) => other.parentElement === row.parentElement)
      const left = group.length - group.indexOf(row)
      const height = Math.min(spanOf(cell, 'rowspan') || left, left)
      for (const line of group.slice(group.length - left, group.length - left + height)) {
        const target = grid[rows.indexOf(line)]
        for (let i = 0; i < width; i++) target[col + i] ??= { cell, starts: line === row && i === 0 }
      }
      col += width
    }
  })
  return grid.filter((row) => row.length)
}
