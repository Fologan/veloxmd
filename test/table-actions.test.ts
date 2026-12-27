import { describe, expect, it } from 'vitest'
import { parseLiveDocumentPlus } from '../src/parse-block-plus'
import {
  extractTableData,
  planTableAction,
  TABLE_ACTION_IDS,
  tableActionsAt,
  tableActionsAtCell,
  tableCellAt,
  tableCellTextPosition,
  tableColumnAtOffset,
  type TableActionResult,
} from '../src/features/tables'

const doc = [
  'Intro',
  '',
  '| Name | Qty |',
  '| --- | ---: |',
  '| pear | 10 |',
  '| fig | 2 |',
  '| kiwi | 33 |',
  '',
  'Outro',
]

function applied(lines: string[], result: TableActionResult): string[] {
  return [...lines.slice(0, result.startLine), ...result.lines, ...lines.slice(result.endLine)]
}

function modelOf(lines: string[], line: number) {
  const parsed = parseLiveDocumentPlus(lines)
  let start = line
  while (start > 0 && parsed[start - 1].blockType.startsWith('table-')) start--
  let end = line
  while (end < parsed.length && parsed[end].blockType.startsWith('table-')) end++
  return extractTableData(parsed.slice(start, end))
}

/** Celda en la que queda el cursor tras aplicar el resultado. */
function caretCell(lines: string[], result: TableActionResult) {
  const next = applied(lines, result)
  const cell = tableCellAt(next, result.caret.line, result.caret.offset)
  return { next, cell: cell && { row: cell.row, col: cell.col } }
}

const offsetIn = (line: string, needle: string) => line.indexOf(needle) + 1

describe('tableColumnAtOffset', () => {
  it('counts posts before the offset', () => {
    const line = '| a | bb | c |'
    expect(tableColumnAtOffset(line, 2)).toBe(0)
    expect(tableColumnAtOffset(line, 6)).toBe(1)
    expect(tableColumnAtOffset(line, 12)).toBe(2)
    expect(tableColumnAtOffset('a | b', 4)).toBe(1)
    expect(tableColumnAtOffset('│ a │ b │', 6)).toBe(1)
    expect(tableColumnAtOffset('| a \\| x | b |', 7)).toBe(0)
  })
})

describe('tableActionsAt', () => {
  it('returns null outside tables', () => {
    expect(tableActionsAt(doc, 0, 2)).toBeNull()
    expect(tableActionsAt(doc, 7, 0)).toBeNull()
  })

  it('locates the block and the cell under the cursor', () => {
    const ctx = tableActionsAt(doc, 5, offsetIn(doc[5], '2'))!
    expect(ctx.startLine).toBe(2)
    expect(ctx.endLine).toBe(7)
    expect(ctx.cell).toEqual({ row: 1, col: 1 })
    expect(tableActionsAt(doc, 2, 3)!.cell).toEqual({ row: -1, col: 0 })
    expect(tableActionsAt(doc, 3, 9)!.cell.row).toBe(-1)
  })

  it('exposes every action id', () => {
    expect(TABLE_ACTION_IDS).toHaveLength(17)
  })

  it('reports what can be done', () => {
    const header = tableActionsAt(doc, 2, 3)!
    expect(header.can('row-up')).toBe(false)
    expect(header.can('row-down')).toBe(true)
    expect(header.can('col-left')).toBe(false)
    expect(header.can('col-right')).toBe(true)
    const last = tableActionsAt(doc, 6, offsetIn(doc[6], '33'))!
    expect(last.can('row-down')).toBe(false)
    expect(last.can('col-right')).toBe(false)
    expect(last.can('col-left')).toBe(true)
    for (const action of ['row-before', 'row-after', 'row-copy', 'row-delete', 'col-before', 'col-after', 'col-copy', 'col-delete', 'col-align-left', 'col-align-center', 'col-align-right', 'sort-asc', 'sort-desc'] as const) {
      expect(last.can(action)).toBe(true)
    }
  })

  it.each([
    ['row-before', { row: 1, col: 1 }, (m: ReturnType<typeof modelOf>) => expect(m.rows.map(r => r[0])).toEqual(['pear', '', 'fig', 'kiwi'])],
    ['row-after', { row: 2, col: 1 }, (m: ReturnType<typeof modelOf>) => expect(m.rows.map(r => r[0])).toEqual(['pear', 'fig', '', 'kiwi'])],
    ['row-up', { row: 0, col: 1 }, (m: ReturnType<typeof modelOf>) => expect(m.rows.map(r => r[0])).toEqual(['fig', 'pear', 'kiwi'])],
    ['row-down', { row: 2, col: 1 }, (m: ReturnType<typeof modelOf>) => expect(m.rows.map(r => r[0])).toEqual(['pear', 'kiwi', 'fig'])],
    ['row-copy', { row: 2, col: 1 }, (m: ReturnType<typeof modelOf>) => expect(m.rows.map(r => r[0])).toEqual(['pear', 'fig', 'fig', 'kiwi'])],
    ['row-delete', { row: 1, col: 1 }, (m: ReturnType<typeof modelOf>) => expect(m.rows.map(r => r[0])).toEqual(['pear', 'kiwi'])],
    ['col-before', { row: 1, col: 1 }, (m: ReturnType<typeof modelOf>) => expect(m.headers).toEqual(['Name', '', 'Qty'])],
    ['col-after', { row: 1, col: 2 }, (m: ReturnType<typeof modelOf>) => expect(m.headers).toEqual(['Name', 'Qty', ''])],
    ['col-left', { row: 1, col: 0 }, (m: ReturnType<typeof modelOf>) => expect(m.headers).toEqual(['Qty', 'Name'])],
    ['col-copy', { row: 1, col: 2 }, (m: ReturnType<typeof modelOf>) => expect(m.headers).toEqual(['Name', 'Qty', 'Qty'])],
    ['col-delete', { row: 1, col: 0 }, (m: ReturnType<typeof modelOf>) => expect(m.headers).toEqual(['Name'])],
    ['col-align-center', { row: 1, col: 1 }, (m: ReturnType<typeof modelOf>) => expect(m.colAligns).toEqual(['left', 'center'])],
    ['col-align-left', { row: 1, col: 1 }, (m: ReturnType<typeof modelOf>) => expect(m.colAligns).toEqual(['left', 'left'])],
    ['sort-asc', { row: 1, col: 1 }, (m: ReturnType<typeof modelOf>) => expect(m.rows.map(r => r[1])).toEqual(['2', '10', '33'])],
    ['sort-desc', { row: 1, col: 1 }, (m: ReturnType<typeof modelOf>) => expect(m.rows.map(r => r[1])).toEqual(['33', '10', '2'])],
  ] as const)('%s rewrites the block and leaves the caret in the right cell', (action, expectedCell, check) => {
    const ctx = tableActionsAt(doc, 5, offsetIn(doc[5], '2'))!
    const result = ctx.apply(action)
    const { next, cell } = caretCell(doc, result)
    check(modelOf(next, result.startLine))
    expect(cell).toEqual(expectedCell)
    expect(next[0]).toBe('Intro')
    expect(next.at(-1)).toBe('Outro')
  })

  it('col-right moves the column and follows it', () => {
    const ctx = tableActionsAt(doc, 4, offsetIn(doc[4], 'pear'))!
    const result = ctx.apply('col-right')
    const { next, cell } = caretCell(doc, result)
    expect(modelOf(next, 2).headers).toEqual(['Qty', 'Name'])
    expect(modelOf(next, 2).colAligns).toEqual(['right', 'left'])
    expect(cell).toEqual({ row: 0, col: 1 })
  })

  it('col-align-right on a cell rewrites the separator', () => {
    const ctx = tableActionsAt(doc, 4, offsetIn(doc[4], 'pear'))!
    const result = ctx.apply('col-align-right')
    expect(result.lines[1]).toMatch(/^\|-+:\|-+:\|$/)
  })

  it('deleting the only column replaces the table with one empty line', () => {
    const lines = ['a', '| X |', '| --- |', '| y |', 'b']
    const result = tableActionsAt(lines, 3, 2)!.apply('col-delete')
    expect(applied(lines, result)).toEqual(['a', '', 'b'])
    expect(result.caret).toEqual({ line: 1, offset: 0 })
  })

  it('impossible actions return the block untouched with the caret in the cell', () => {
    const ctx = tableActionsAt(doc, 2, 3)!
    const result = ctx.apply('row-up')
    expect(result.lines).toEqual(doc.slice(2, 7))
    expect(result.caret.line).toBe(2)
  })

  it('works with box-drawn tables (source text)', () => {
    const lines = ['┌───┬───┐', '│ A │ B │', '├───┼───┤', '│ x │ y │', '└───┴───┘']
    const ctx = tableActionsAt(lines, 3, 6)!
    expect(ctx.cell).toEqual({ row: 0, col: 1 })
    const result = ctx.apply('row-after')
    const { next, cell } = caretCell(lines, result)
    expect(next[0].startsWith('┌')).toBe(true)
    expect(modelOf(next, 1).rows).toEqual([['x', 'y'], ['', '']])
    expect(cell).toEqual({ row: 1, col: 1 })
  })

  it('separators map to the content row above them (or the header)', () => {
    const lines = ['┌───┬───┐', '│ A │ B │', '├───┼───┤', '│ x │ y │', '└───┴───┘']
    expect(tableActionsAt(lines, 0, 5)!.cell).toEqual({ row: -1, col: 1 })
    expect(tableActionsAt(lines, 4, 1)!.cell).toEqual({ row: 0, col: 0 })
  })

  it('uses already aligned (live rendered) text in the same way', () => {
    const first = tableActionsAt(doc, 4, 3)!.apply('row-after')
    const once = applied(doc, first)
    const second = tableActionsAt(once, first.caret.line, first.caret.offset)!.apply('row-delete')
    expect(modelOf(applied(once, second), 2).rows.map(r => r[0])).toEqual(['pear', 'fig', 'kiwi'])
  })

  it('tableActionsAtCell works from overlay coordinates', () => {
    const ctx = tableActionsAtCell(doc, 3, { row: 2, col: 0 })!
    expect(ctx.cell).toEqual({ row: 2, col: 0 })
    const result = ctx.apply('row-up')
    expect(caretCell(doc, result).cell).toEqual({ row: 1, col: 0 })
  })

  it('planTableAction refuses deleting the last remaining row', () => {
    const model = modelOf(['| A |', '| --- |'], 0)
    expect(planTableAction(model, 'row-delete', { row: -1, col: 0 })).toBeNull()
    expect(planTableAction(model, 'sort-asc', { row: -1, col: 0 })).toBeNull()
  })
})

describe('tableCellTextPosition', () => {
  it('points at the end of the cell text in raw lines', () => {
    expect(tableCellTextPosition(doc, 2, { row: 1, col: 0 })).toEqual({ line: 5, offset: 5 })
    expect(tableCellTextPosition(doc, 2, { row: -1, col: 1 })).toEqual({ line: 2, offset: 12 })
    expect(tableCellTextPosition(['| a |  |', '| --- | --- |'], 0, { row: -1, col: 1 })).toEqual({ line: 0, offset: 6 })
    expect(tableCellTextPosition(doc, 2, { row: 9, col: 0 })).toBeNull()
  })
})
