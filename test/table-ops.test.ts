import { describe, expect, it } from 'vitest'
import { parseLiveDocumentPlus } from '../src/parse-block-plus'
import {
  boundsContain,
  clearRange,
  cloneTable,
  copyRangeHtml,
  copyRangeMarkdown,
  copyRangeTsv,
  createTableModel,
  deleteColumn,
  deleteColumns,
  deleteRange,
  deleteRangeColumns,
  deleteRangeRows,
  deleteRow,
  deleteRows,
  duplicateColumn,
  duplicateRow,
  escapeTableCell,
  extractRawTableCells,
  extractTableData,
  formatTableLines,
  insertColumn,
  insertColumnAfter,
  insertColumnBefore,
  insertRowAfter,
  insertRowBefore,
  isFullHeightRange,
  isFullWidthRange,
  moveColumn,
  moveRow,
  parseClipboardBlock,
  parseHtmlTableBlock,
  parseMarkdownTableBlock,
  parseTsvBlock,
  pasteBlock,
  plainCellText,
  rangeBounds,
  rangeCells,
  setColumnAlign,
  setColumnsAlign,
  sliceRange,
  sortByColumn,
  type TableModel,
} from '../src/features/tables'

function table(headers: string[], rows: string[][], borderKey: TableModel['borderKey'] = 'markdown'): TableModel {
  const model = createTableModel(headers, undefined, borderKey)
  model.rows = rows.map(row => row.slice())
  return model
}

const sample = () => table(['Name', 'Qty', 'Note'], [
  ['apple', '10', 'red'],
  ['banana', '2', 'yellow'],
  ['cherry', '33', 'dark'],
])

function reparse(lines: string[]): TableModel {
  return extractTableData(parseLiveDocumentPlus(lines))
}

describe('table ops — rows', () => {
  it('inserts an empty row before and after a body row', () => {
    const t = sample()
    expect(insertRowBefore(t, 1).rows.map(r => r[0])).toEqual(['apple', '', 'banana', 'cherry'])
    expect(insertRowAfter(t, 1).rows.map(r => r[0])).toEqual(['apple', 'banana', '', 'cherry'])
    expect(insertRowAfter(t, 2).rows.at(-1)).toEqual(['', '', ''])
  })

  it('inserts after the header as first body row', () => {
    expect(insertRowAfter(sample(), -1).rows[0]).toEqual(['', '', ''])
  })

  it('inserting before the header makes an empty header and demotes the old one', () => {
    const next = insertRowBefore(sample(), -1)
    expect(next.headers).toEqual(['', '', ''])
    expect(next.rows[0]).toEqual(['Name', 'Qty', 'Note'])
  })

  it('never mutates the input', () => {
    const t = sample()
    const snapshot = JSON.stringify(t)
    insertRowBefore(t, 0); moveRow(t, 0, 2); deleteRow(t, 1); duplicateRow(t, 0)
    insertColumnAfter(t, 0); moveColumn(t, 0, 2); deleteColumn(t, 1); sortByColumn(t, 0, true)
    pasteBlock(t, { row: 0, col: 0 }, { cells: [['x']] })
    expect(JSON.stringify(t)).toBe(snapshot)
  })

  it('moves rows up and down, including swapping with the header', () => {
    const t = sample()
    expect(moveRow(t, 2, 0).rows.map(r => r[0])).toEqual(['cherry', 'apple', 'banana'])
    expect(moveRow(t, 0, 1).rows.map(r => r[0])).toEqual(['banana', 'apple', 'cherry'])
    const swapped = moveRow(t, -1, 0)
    expect(swapped.headers[0]).toBe('apple')
    expect(swapped.rows[0][0]).toBe('Name')
  })

  it('returns the same reference for impossible moves', () => {
    const t = sample()
    expect(moveRow(t, 0, 0)).toBe(t)
    expect(moveRow(t, -1, -2)).toBe(t)
    expect(moveRow(t, 2, 3)).toBe(t)
  })

  it('duplicates a row right below it', () => {
    expect(duplicateRow(sample(), 1).rows.map(r => r[0])).toEqual(['apple', 'banana', 'banana', 'cherry'])
    expect(duplicateRow(sample(), -1).rows[0]).toEqual(['Name', 'Qty', 'Note'])
  })

  it('deletes rows; deleting the header promotes the next row; the last row stays', () => {
    expect(deleteRow(sample(), 1).rows.map(r => r[0])).toEqual(['apple', 'cherry'])
    const promoted = deleteRow(sample(), -1)
    expect(promoted.headers).toEqual(['apple', '10', 'red'])
    const lonely = table(['A'], [])
    expect(deleteRow(lonely, -1)).toBe(lonely)
    expect(deleteRows(sample(), -1, 2)).toBeNull()
    expect(deleteRows(sample(), 0, 1)!.rows).toEqual([['cherry', '33', 'dark']])
  })

  it('keeps per-row alignments attached to their rows', () => {
    const t = sample()
    t.rowAligns = { 0: 'right', 2: 'center' }
    expect(insertRowBefore(t, 0).rowAligns).toEqual({ 1: 'right', 3: 'center' })
    expect(moveRow(t, 0, 2).rowAligns).toEqual({ 2: 'right', 1: 'center' })
    expect(deleteRow(t, 0).rowAligns).toEqual({ 1: 'center' })
    expect(duplicateRow(t, 0).rowAligns).toEqual({ 0: 'right', 1: 'right', 3: 'center' })
  })
})

describe('table ops — columns', () => {
  it('inserts columns left/right inheriting the alignment', () => {
    const t = setColumnAlign(sample(), 1, 'right')
    const left = insertColumnBefore(t, 1)
    expect(left.headers).toEqual(['Name', '', 'Qty', 'Note'])
    expect(left.colAligns).toEqual(['left', 'right', 'right', 'left'])
    const right = insertColumnAfter(t, 1)
    expect(right.headers).toEqual(['Name', 'Qty', '', 'Note'])
    expect(right.rows[0]).toEqual(['apple', '10', '', 'red'])
    expect(insertColumn(t, 99).headers.at(-1)).toBe('')
  })

  it('moves, duplicates and deletes columns', () => {
    const t = setColumnAlign(sample(), 0, 'center')
    const moved = moveColumn(t, 0, 2)
    expect(moved.headers).toEqual(['Qty', 'Note', 'Name'])
    expect(moved.colAligns).toEqual(['left', 'left', 'center'])
    expect(moved.rows[1]).toEqual(['2', 'yellow', 'banana'])
    expect(moveColumn(t, 0, 3)).toBe(t)
    const dup = duplicateColumn(t, 0)
    expect(dup.headers).toEqual(['Name', 'Name', 'Qty', 'Note'])
    expect(dup.colAligns.slice(0, 2)).toEqual(['center', 'center'])
    expect(dup.rows[2].slice(0, 2)).toEqual(['cherry', 'cherry'])
    const deleted = deleteColumn(t, 1)!
    expect(deleted.headers).toEqual(['Name', 'Note'])
    expect(deleted.colAligns).toEqual(['center', 'left'])
  })

  it('deleting the only column removes the table', () => {
    expect(deleteColumn(table(['A'], [['x']]), 0)).toBeNull()
    expect(deleteColumns(sample(), 0, 2)).toBeNull()
  })

  it('sets alignment on one or several columns', () => {
    expect(setColumnAlign(sample(), 2, 'center').colAligns).toEqual(['left', 'left', 'center'])
    expect(setColumnsAlign(sample(), 2, 0, 'right').colAligns).toEqual(['right', 'right', 'right'])
    const t = sample()
    expect(setColumnAlign(t, 5, 'right')).toBe(t)
  })
})

describe('table ops — sort', () => {
  it('sorts naturally (numbers by value) and keeps the header', () => {
    const t = sample()
    expect(sortByColumn(t, 1).rows.map(r => r[1])).toEqual(['2', '10', '33'])
    expect(sortByColumn(t, 1, true).rows.map(r => r[1])).toEqual(['33', '10', '2'])
    expect(sortByColumn(t, 1).headers).toEqual(t.headers)
  })

  it('is case and accent insensitive and stable', () => {
    const t = table(['K', 'i'], [['b', '1'], ['Á', '2'], ['a', '3'], ['B', '4']])
    expect(sortByColumn(t, 0).rows.map(r => r[1])).toEqual(['2', '3', '1', '4'])
  })

  it('compares the visible text, not the Markdown syntax', () => {
    const t = table(['K'], [['**zeta**'], ['alpha'], ['`beta`']])
    expect(sortByColumn(t, 0).rows.map(r => r[0])).toEqual(['alpha', '`beta`', '**zeta**'])
    expect(plainCellText('**bold** and *it*')).toBe('bold and it')
  })

  it('sorts with file-like names item2 < item10', () => {
    const t = table(['F'], [['item10'], ['item2'], ['item1']])
    expect(sortByColumn(t, 0).rows.map(r => r[0])).toEqual(['item1', 'item2', 'item10'])
  })
})

describe('table ops — ranges', () => {
  it('clamps bounds and tests membership', () => {
    const t = sample()
    const b = rangeBounds(t, { row: 5, col: 9 }, { row: -3, col: 1 })
    expect(b).toEqual({ minRow: -1, maxRow: 2, minCol: 1, maxCol: 2 })
    expect(boundsContain(b, { row: 0, col: 1 })).toBe(true)
    expect(boundsContain(b, { row: 0, col: 0 })).toBe(false)
    expect(isFullHeightRange(t, b)).toBe(true)
    expect(isFullWidthRange(t, b)).toBe(false)
  })

  it('slices and copies a range as TSV, Markdown and HTML', () => {
    const t = sample()
    const b = rangeBounds(t, { row: 0, col: 0 }, { row: 1, col: 1 })
    expect(rangeCells(t, b)).toEqual([['apple', '10'], ['banana', '2']])
    expect(sliceRange(t, b).headers).toEqual(['apple', '10'])
    expect(copyRangeTsv(t, b)).toBe('apple\t10\nbanana\t2')
    const md = copyRangeMarkdown(t, b).split('\n')
    expect(md).toHaveLength(3)
    expect(reparse(md).headers).toEqual(['apple', '10'])
    expect(reparse(md).rows).toEqual([['banana', '2']])
    const html = copyRangeHtml(t, rangeBounds(t, { row: -1, col: 0 }, { row: 0, col: 0 }))
    expect(html).toBe('<table><tr><th>Name</th></tr><tr><td>apple</td></tr></table>')
  })

  it('TSV copy unescapes pipes; HTML escapes markup', () => {
    const t = table(['A'], [['a \\| b'], ['<b>&']])
    const b = rangeBounds(t, { row: 0, col: 0 }, { row: 1, col: 0 })
    expect(copyRangeTsv(t, b)).toBe('a | b\n<b>&')
    expect(copyRangeHtml(t, b)).toContain('&lt;b&gt;&amp;')
  })

  it('clears a range', () => {
    const t = clearRange(sample(), { minRow: 0, maxRow: 1, minCol: 1, maxCol: 2 })
    expect(t.rows).toEqual([['apple', '', ''], ['banana', '', ''], ['cherry', '33', 'dark']])
  })

  it('deletes full rows, full columns, the whole table or clears cells', () => {
    const t = sample()
    expect(deleteRange(t, { minRow: 0, maxRow: 1, minCol: 0, maxCol: 2 })!.rows).toEqual([['cherry', '33', 'dark']])
    expect(deleteRange(t, { minRow: -1, maxRow: 2, minCol: 1, maxCol: 1 })!.headers).toEqual(['Name', 'Note'])
    expect(deleteRange(t, { minRow: -1, maxRow: 2, minCol: 0, maxCol: 2 })).toBeNull()
    expect(deleteRange(t, { minRow: 0, maxRow: 0, minCol: 0, maxCol: 0 })!.rows[0]).toEqual(['', '10', 'red'])
    expect(deleteRangeRows(t, { minRow: 1, maxRow: 2, minCol: 1, maxCol: 1 })!.rows).toHaveLength(1)
    expect(deleteRangeColumns(t, { minRow: 0, maxRow: 0, minCol: 0, maxCol: 1 })!.headers).toEqual(['Note'])
  })

  it('pastes a block inside the table', () => {
    const t = pasteBlock(sample(), { row: 0, col: 1 }, { cells: [['a', 'b'], ['c', 'd']] })
    expect(t.rows).toEqual([['apple', 'a', 'b'], ['banana', 'c', 'd'], ['cherry', '33', 'dark']])
  })

  it('pastes a block that grows the table right and down', () => {
    const t = pasteBlock(sample(), { row: 2, col: 2 }, { cells: [['x', 'y'], ['z', 'w']] })
    expect(t.headers).toEqual(['Name', 'Qty', 'Note', ''])
    expect(t.colAligns).toHaveLength(4)
    expect(t.rows).toEqual([
      ['apple', '10', 'red', ''],
      ['banana', '2', 'yellow', ''],
      ['cherry', '33', 'x', 'y'],
      ['', '', 'z', 'w'],
    ])
  })

  it('adopts block alignments when pasting on the header or in new columns', () => {
    const block = { cells: [['H1', 'H2']], aligns: ['right', 'center'] as const }
    const onHeader = pasteBlock(sample(), { row: -1, col: 1 }, { cells: block.cells, aligns: [...block.aligns] })
    expect(onHeader.headers).toEqual(['Name', 'H1', 'H2'])
    expect(onHeader.colAligns).toEqual(['left', 'right', 'center'])
    const onBody = pasteBlock(sample(), { row: 0, col: 2 }, { cells: block.cells, aligns: [...block.aligns] })
    expect(onBody.colAligns).toEqual(['left', 'left', 'left', 'center'])
  })

  it('ignores an empty block', () => {
    const t = sample()
    expect(pasteBlock(t, { row: 0, col: 0 }, { cells: [] })).toBe(t)
  })
})

describe('table ops — clipboard parsing', () => {
  it('escapes cell text', () => {
    expect(escapeTableCell(' a|b||c\n d\t')).toBe('a\\|b\\|\\|c d')
    expect(escapeTableCell('x \\| y')).toBe('x \\| y')
  })

  it('reads TSV with quoted fields (spreadsheet style)', () => {
    expect(parseTsvBlock('a\tb\nc\td\n')!.cells).toEqual([['a', 'b'], ['c', 'd']])
    expect(parseTsvBlock('"x\ty"\t"he said ""hi"""\n1\t2')!.cells).toEqual([['x y', 'he said "hi"'], ['1', '2']])
    expect(parseTsvBlock('a\tb\nc')!.cells).toEqual([['a', 'b'], ['c', '']])
    expect(parseTsvBlock('one line')).toBeNull()
    expect(parseTsvBlock('one\ntwo')!.cells).toEqual([['one'], ['two']])
  })

  it('reads Markdown tables with alignments', () => {
    const block = parseMarkdownTableBlock('| A | B |\n|:--|--:|\n| 1 | 2 |')!
    expect(block.cells).toEqual([['A', 'B'], ['1', '2']])
    expect(block.aligns).toEqual(['left', 'right'])
    expect(parseMarkdownTableBlock('| a | b |')).toBeNull()
    expect(parseMarkdownTableBlock('a\nb')).toBeNull()
  })

  it('reads box drawn tables', () => {
    const block = parseMarkdownTableBlock('┌───┬───┐\n│ A │ B │\n├───┼───┤\n│ x │ y │\n└───┴───┘')!
    expect(block.cells).toEqual([['A', 'B'], ['x', 'y']])
  })

  it('keeps escaped pipes inside a cell', () => {
    expect(parseMarkdownTableBlock('| a \\| b | c |\n| --- | --- |')!.cells).toEqual([['a \\| b', 'c']])
    expect(extractRawTableCells('| a \\| b | c |')).toEqual(['a \\| b', 'c'])
  })

  it('reads HTML tables with th/td and colspan', () => {
    const html = '<meta charset="utf-8"><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody><tr><td colspan="2">x|y</td></tr><tr><td> 1 </td><td>2\n3</td></tr></tbody></table>'
    expect(parseHtmlTableBlock(html)!.cells).toEqual([['A', 'B'], ['x\\|y', ''], ['1', '2 3']])
    expect(parseHtmlTableBlock('<p>no</p>')).toBeNull()
  })

  it('reads HTML tables with rowspan: the rows below keep their columns', () => {
    const html = '<table><tr><th>A</th><th>B</th><th>C</th></tr><tr><td rowspan="2">1</td><td>2</td><td>3</td></tr><tr><td>4</td><td>5</td></tr></table>'
    expect(parseHtmlTableBlock(html)!.cells).toEqual([['A', 'B', 'C'], ['1', '2', '3'], ['', '4', '5']])
  })

  it('leaves the images of a copied text to the editor: their data is not a cell', () => {
    expect(parseClipboardBlock(`![][photo]\n\n[photo]: data:image/png;base64,${'A'.repeat(400)}`)).toBeNull()
  })

  it('prefers HTML, then Markdown, then TSV', () => {
    expect(parseClipboardBlock('a\tb', '<table><tr><td>h</td></tr></table>')!.cells).toEqual([['h']])
    expect(parseClipboardBlock('| A |\n| --- |\n| x |')!.cells).toEqual([['A'], ['x']])
    expect(parseClipboardBlock('a\tb')!.cells).toEqual([['a', 'b']])
    expect(parseClipboardBlock('plain')).toBeNull()
  })
})

describe('table ops — formatting', () => {
  it('formats aligned Markdown that round-trips through the canonical parser', () => {
    const t = setColumnAlign(sample(), 1, 'right')
    const lines = formatTableLines(t)
    expect(lines).toHaveLength(5)
    expect(new Set(lines.map(line => line.length)).size).toBe(1)
    expect(lines.every(line => !line.includes('\t'))).toBe(true)
    const back = reparse(lines)
    expect(back.headers).toEqual(t.headers)
    expect(back.rows).toEqual(t.rows)
    expect(back.colAligns).toEqual(['left', 'right', 'left'])
  })

  it('keeps the border style of the table', () => {
    const lines = formatTableLines(table(['A', 'B'], [['x', 'y']], 'box'))
    expect(lines[0].startsWith('┌')).toBe(true)
    expect(reparse(lines).borderKey).toBe('box')
  })

  it('aligns wide (CJK) cells by display width', () => {
    const lines = formatTableLines(table(['名前', 'x'], [['a', 'bb']]))
    const back = reparse(lines)
    expect(back.headers).toEqual(['名前', 'x'])
    expect(lines[0].indexOf('|', 1)).toBeLessThan(lines[2].indexOf('|', 1))
  })

  it('round-trips escaped pipes through format and parse', () => {
    const t = table(['A', 'B'], [['a \\| b', 'c']])
    expect(reparse(formatTableLines(t)).rows).toEqual([['a \\| b', 'c']])
  })

  it('clones deeply', () => {
    const t = sample()
    const copy = cloneTable(t)
    copy.rows[0][0] = 'changed'
    expect(t.rows[0][0]).toBe('apple')
  })
})
