import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveEditorPlus } from '../src/editorPlus'
import { setFlatOffset } from '../src/cursor'
import { extractTableData, tableCellAt, type TableEditController } from '../src/features/tables'
import { parseLiveDocumentPlus } from '../src/parse-block-plus'

class CanvasMock {
  getContext() {
    return {
      font: '',
      measureText(text: string) { return { width: Array.from(String(text)).length * 10 } },
    }
  }
}

function line(root: HTMLElement, index: number): HTMLElement {
  return root.querySelector<HTMLElement>(`[data-line="${index}"]`)!
}

function focusLine(root: HTMLElement, index: number, offset = 2): void {
  const endpoint = setFlatOffset(line(root, index), offset)!
  const range = document.createRange()
  range.setStart(endpoint.node, endpoint.offset)
  range.collapse(true)
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  root.focus()
  document.dispatchEvent(new Event('selectionchange'))
}

/** Pone el cursor al final del texto `needle` de la línea `index`. */
function focusAfter(root: HTMLElement, index: number, needle: string): void {
  const text = line(root, index).textContent ?? ''
  focusLine(root, index, text.indexOf(needle) + needle.length)
}

function key(target: EventTarget, keyName: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}

function clipboard(target: EventTarget, type: 'copy' | 'cut' | 'paste', data: Record<string, string> = {}) {
  const store = new Map(Object.entries(data))
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: { getData: (format: string) => store.get(format) ?? '', setData: (format: string, value: string) => store.set(format, value) },
  })
  target.dispatchEvent(event)
  return { event, store }
}

function modelOf(value: string, at = 0) {
  const parsed = parseLiveDocumentPlus(value.split('\n'))
  let start = at
  while (start < parsed.length && !parsed[start].blockType.startsWith('table-')) start++
  let end = start
  while (end < parsed.length && parsed[end].blockType.startsWith('table-')) end++
  return extractTableData(parsed.slice(start, end))
}

describe('table interaction while editing (source and focused hybrid)', () => {
  let editor: LiveEditorPlus
  let container: HTMLElement
  let root: HTMLElement
  const controller = () => (editor as unknown as { tableEdit: TableEditController }).tableEdit

  beforeEach(() => {
    vi.stubGlobal('OffscreenCanvas', CanvasMock)
    container = document.createElement('div')
    document.body.appendChild(container)
    editor = new LiveEditorPlus(container, { toolbar: true })
    root = container.querySelector<HTMLElement>('.live-editor')!
  })

  afterEach(() => {
    editor.destroy()
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  async function openTable(value: string, lineIndex = 2): Promise<void> {
    editor.setValue(value)
    focusLine(root, lineIndex)
    await Promise.resolve()
  }

  it('Shift+Arrow at the edge of a cell starts and extends a cell range', async () => {
    await openTable('| A | B | C |\n| --- | --- | --- |\n| x | y | z |\n| u | v | w |')
    focusAfter(root, 2, 'x')
    const started = key(root, 'ArrowRight', { shiftKey: true })
    expect(started.defaultPrevented).toBe(true)
    expect(controller().getCellRange()).toEqual({ anchor: { row: 0, col: 0 }, head: { row: 0, col: 1 } })
    key(root, 'ArrowDown', { shiftKey: true })
    expect(controller().getCellRangeBounds()).toEqual({ minRow: 0, maxRow: 1, minCol: 0, maxCol: 1 })
    expect(line(root, 2).classList.contains('veloxmd-table-range-active')).toBe(true)
  })

  it('Shift+ArrowLeft in the middle of a cell keeps native text selection', async () => {
    await openTable('| A | B |\n| --- | --- |\n| xyz | y |')
    focusAfter(root, 2, 'xy')
    key(root, 'ArrowLeft', { shiftKey: true })
    expect(controller().getCellRange()).toBeNull()
  })

  it('Delete clears the selected cells in a single undo step', async () => {
    await openTable('| A | B | C |\n| --- | --- | --- |\n| x | y | z |\n| u | v | w |')
    focusAfter(root, 2, 'x')
    key(root, 'ArrowRight', { shiftKey: true })
    const before = editor.getValue()
    key(root, 'Delete')
    expect(modelOf(editor.getValue()).rows).toEqual([['', '', 'z'], ['u', 'v', 'w']])
    expect(controller().getCellRange()).toBeNull()
    editor.undo()
    expect(editor.getValue()).toBe(before)
  })

  it('Backspace on full rows removes them', async () => {
    await openTable('| A | B |\n| --- | --- |\n| x | y |\n| u | v |')
    focusAfter(root, 2, 'x')
    key(root, 'ArrowRight', { shiftKey: true })
    key(root, 'Backspace')
    expect(modelOf(editor.getValue()).rows).toEqual([['u', 'v']])
  })

  it('Escape and plain arrows collapse the range into a cell', async () => {
    await openTable('| A | B |\n| --- | --- |\n| x | y |')
    focusAfter(root, 2, 'x')
    key(root, 'ArrowRight', { shiftKey: true })
    key(root, 'ArrowRight')
    expect(controller().getCellRange()).toBeNull()
    const cursor = (editor as unknown as { saveCursor(): { line: number; offset: number } }).saveCursor()
    expect(tableCellAt(editor.getValue().split('\n'), cursor.line, cursor.offset)).toMatchObject({ row: 0, col: 1 })
    focusAfter(root, 2, 'x')
    key(root, 'ArrowRight', { shiftKey: true })
    key(root, 'Escape')
    expect(controller().getCellRange()).toBeNull()
  })

  it('Ctrl+A with a range selects every cell', async () => {
    await openTable('| A | B |\n| --- | --- |\n| x | y |')
    focusAfter(root, 2, 'x')
    key(root, 'ArrowRight', { shiftKey: true })
    key(root, 'a', { ctrlKey: true })
    expect(controller().getCellRangeBounds()).toEqual({ minRow: -1, maxRow: 0, minCol: 0, maxCol: 1 })
  })

  it('copies a range as Markdown and HTML, and cut empties it', async () => {
    await openTable('| A | B | C |\n| --- | --- | --- |\n| x | y | z |')
    focusAfter(root, 2, 'x')
    key(root, 'ArrowRight', { shiftKey: true })
    const copied = clipboard(line(root, 2), 'copy')
    expect(copied.event.defaultPrevented).toBe(true)
    expect(modelOf(copied.store.get('text/plain')!).headers).toEqual(['x', 'y'])
    expect(copied.store.get('text/html')).toBe('<table><tr><td>x</td><td>y</td></tr></table>')
    expect(editor.getValue()).toContain('x')

    clipboard(line(root, 2), 'cut')
    expect(modelOf(editor.getValue()).rows).toEqual([['', '', 'z']])
  })

  it('pastes a TSV block from the caret cell, growing the table, as one undo step', async () => {
    await openTable('| A | B |\n| --- | --- |\n| x | y |')
    focusAfter(root, 2, 'y')
    const before = editor.getValue()
    const pasted = clipboard(line(root, 2), 'paste', { 'text/plain': 'p\tq\nr\ts' })
    expect(pasted.event.defaultPrevented).toBe(true)
    const model = modelOf(editor.getValue())
    expect(model.headers).toEqual(['A', 'B', ''])
    expect(model.rows).toEqual([['x', 'p', 'q'], ['', 'r', 's']])
    editor.undo()
    expect(editor.getValue()).toBe(before)
  })

  it('pastes an HTML table over a range', async () => {
    await openTable('| A | B |\n| --- | --- |\n| x | y |')
    focusAfter(root, 0, 'A')
    key(root, 'ArrowRight', { shiftKey: true })
    clipboard(line(root, 0), 'paste', { 'text/plain': 'ignored', 'text/html': '<table><tr><th>H1</th><th>H2</th></tr></table>' })
    expect(modelOf(editor.getValue()).headers).toEqual(['H1', 'H2'])
  })

  it('leaves a plain single-line paste to the editor', async () => {
    await openTable('| A | B |\n| --- | --- |\n| x | y |')
    focusAfter(root, 2, 'x')
    const pasted = clipboard(line(root, 2), 'paste', { 'text/plain': 'word' })
    expect(controller().getCellRange()).toBeNull()
    expect(pasted.store.get('text/plain')).toBe('word')
    expect(modelOf(editor.getValue()).headers).toEqual(['A', 'B'])
  })

  it('a native selection dragged across cells becomes a cell range', async () => {
    await openTable('| A | B |\n| --- | --- |\n| x | y |')
    const text = line(root, 2).textContent ?? ''
    const start = setFlatOffset(line(root, 0), (line(root, 0).textContent ?? '').indexOf('A'))!
    const end = setFlatOffset(line(root, 2), text.indexOf('y'))!
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.setBaseAndExtent(start.node, start.offset, end.node, end.offset)
    document.dispatchEvent(new Event('selectionchange'))
    expect(controller().getCellRangeBounds()).toEqual({ minRow: -1, maxRow: 0, minCol: 0, maxCol: 1 })
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    expect(window.getSelection()!.isCollapsed).toBe(true)
    expect(controller().getCellRange()).not.toBeNull()
  })

  it('runTableAction moves the row with the caret and undoes in one step', async () => {
    await openTable('| A | B |\n| --- | --- |\n| x | 1 |\n| u | 2 |', 3)
    focusAfter(root, 3, 'u')
    const before = editor.getValue()
    expect(editor.canRunTableAction('row-down')).toBe(false)
    expect(editor.canRunTableAction('row-up')).toBe(true)
    expect(editor.runTableAction('row-up')).toBe(true)
    expect(modelOf(editor.getValue()).rows).toEqual([['u', '2'], ['x', '1']])
    const cursor = (editor as unknown as { saveCursor(): { line: number; offset: number } }).saveCursor()
    expect(tableCellAt(editor.getValue().split('\n'), cursor.line, cursor.offset)).toMatchObject({ row: 0, col: 0 })
    editor.undo()
    expect(editor.getValue()).toBe(before)
  })

  it('runTableAction col-delete on the only column removes the table', async () => {
    await openTable('a\n| A |\n| --- |\n| x |\nb', 3)
    expect(editor.runTableAction('col-delete')).toBe(true)
    expect(editor.getValue()).toBe('a\n\nb')
    expect(controller().isActive()).toBe(false)
  })

  it('toolbar sort uses natural order', async () => {
    await openTable('| N |\n| --- |\n| item10 |\n| item2 |')
    focusAfter(root, 2, 'item10')
    container.querySelector<HTMLButtonElement>('.veloxmd-table-toolbar [data-action="sort-asc"]')!
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(modelOf(editor.getValue()).rows).toEqual([['item2'], ['item10']])
  })

  it('Tab, Shift+Tab and Enter keep working after the new key handling', async () => {
    await openTable('| A | B |\n| --- | --- |\n| x | y |')
    focusAfter(root, 2, 'x')
    key(root, 'Tab')
    expect(controller().getActiveCell()).toEqual({ row: 0, col: 1 })
    key(root, 'Tab', { shiftKey: true })
    expect(controller().getActiveCell()).toEqual({ row: 0, col: 0 })
    key(root, 'Enter')
    expect(modelOf(editor.getValue()).rows).toHaveLength(2)
  })
})

describe('table interaction on the hybrid overlay', () => {
  let editor: LiveEditorPlus
  let container: HTMLElement
  let root: HTMLElement
  const controller = () => (editor as unknown as { tableEdit: TableEditController | null }).tableEdit
  const overlay = () => root.querySelector<HTMLTableElement>('.veloxmd-table-overlay')!
  const cell = (row: number, col: number) => overlay().querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`)!
  const source = 'Intro\n\n| A | B |\n| --- | --- |\n| x | 1 |\n| u | 2 |'

  beforeEach(() => {
    vi.stubGlobal('OffscreenCanvas', CanvasMock)
    container = document.createElement('div')
    document.body.appendChild(container)
    editor = new LiveEditorPlus(container, { toolbar: true })
    root = container.querySelector<HTMLElement>('.live-editor')!
    editor.setViewMode('hybrid')
    editor.setValue(source)
  })

  afterEach(() => {
    editor.destroy()
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function mouse(target: EventTarget, type: string, init: MouseEventInit = {}) {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init }))
  }

  function dragSelect(from: HTMLElement, to: HTMLElement) {
    const spy = vi.spyOn(document, 'elementFromPoint').mockReturnValue(to)
    mouse(from, 'mousedown')
    mouse(window, 'mousemove', { clientX: 1, clientY: 1 })
    mouse(window, 'mouseup')
    spy.mockRestore()
  }

  it('tags overlay cells with their coordinates and adds controls', () => {
    expect(overlay().dataset.tableStart).toBe('2')
    expect(overlay().dataset.tableEnd).toBe('6')
    expect(cell(-1, 1).textContent).toBe('B')
    expect(cell(1, 0).textContent).toBe('u')
    expect(overlay().querySelectorAll('.veloxmd-table-row-handle')).toHaveLength(3)
    expect(overlay().querySelectorAll('.veloxmd-table-col-handle')).toHaveLength(2)
    expect(overlay().querySelector('.veloxmd-table-add-row')).not.toBeNull()
    expect(overlay().querySelector('.veloxmd-table-add-col')).not.toBeNull()
  })

  it('a click opens the table with the caret in the clicked cell', () => {
    mouse(cell(1, 1), 'mousedown')
    mouse(window, 'mouseup')
    expect(root.querySelector('.veloxmd-table-overlay')).toBeNull()
    expect(controller()?.isActive()).toBe(true)
    expect(controller()?.getActiveCell()).toEqual({ row: 1, col: 1 })
  })

  it('dragging across cells selects a rectangle without opening the table', () => {
    dragSelect(cell(0, 0), cell(1, 1))
    expect(root.querySelector('.veloxmd-table-overlay')).not.toBeNull()
    expect(overlay().querySelectorAll('.veloxmd-table-cell-selected')).toHaveLength(4)
    expect(document.activeElement?.classList.contains('veloxmd-table-sink')).toBe(true)
  })

  it('Shift+click extends the overlay selection', () => {
    dragSelect(cell(-1, 0), cell(-1, 1))
    mouse(cell(1, 1), 'mousedown', { shiftKey: true })
    expect(overlay().querySelectorAll('.veloxmd-table-cell-selected')).toHaveLength(6)
  })

  it('Delete on an overlay selection clears it in one undo step and keeps the selection', () => {
    dragSelect(cell(0, 1), cell(1, 1))
    key(document.activeElement!, 'Delete')
    expect(modelOf(editor.getValue()).rows).toEqual([['x', ''], ['u', '']])
    expect(overlay().querySelectorAll('.veloxmd-table-cell-selected')).toHaveLength(2)
    editor.undo()
    expect(editor.getValue()).toBe(source)
  })

  it('Shift+arrows on the overlay extend the selection', () => {
    dragSelect(cell(0, 0), cell(0, 1))
    key(document.activeElement!, 'ArrowDown', { shiftKey: true })
    expect(overlay().querySelectorAll('.veloxmd-table-cell-selected')).toHaveLength(4)
  })

  it('copies, cuts and pastes on the overlay selection', () => {
    dragSelect(cell(0, 0), cell(1, 0))
    const sink = document.activeElement!
    const copied = clipboard(sink, 'copy')
    expect(copied.store.get('text/plain')).toContain('x')
    expect(copied.store.get('text/html')).toBe('<table><tr><td>x</td></tr><tr><td>u</td></tr></table>')
    expect(editor.getValue()).toBe(source)

    clipboard(document.activeElement!, 'paste', { 'text/plain': '| P | Q |\n| --- | --- |\n| R | S |' })
    expect(modelOf(editor.getValue()).rows).toEqual([['P', 'Q'], ['R', 'S']])

    dragSelect(cell(1, 0), cell(1, 1))
    clipboard(document.activeElement!, 'cut')
    expect(modelOf(editor.getValue()).rows).toEqual([['P', 'Q']])
  })

  it('a letter replaces the selected cells; the other keys never reach the document', () => {
    dragSelect(cell(0, 0), cell(0, 1))
    key(document.activeElement!, 'Enter')
    key(document.activeElement!, 'Tab')
    key(document.activeElement!, 'q', { altKey: true })
    expect(editor.getValue()).toBe(source)
    key(document.activeElement!, 'q')
    expect(modelOf(editor.getValue()).rows).toEqual([['', ''], ['u', '2']])
  })

  it('the "+" buttons add a row and a column and open the new cell', async () => {
    mouse(overlay().querySelector('.veloxmd-table-add-row')!, 'mousedown')
    expect(modelOf(editor.getValue()).rows).toEqual([['x', '1'], ['u', '2'], ['', '']])
    await Promise.resolve()
    expect(controller()?.getActiveCell()).toEqual({ row: 2, col: 0 })
    editor.undo()
    expect(editor.getValue()).toBe(source)
  })

  it('the column "+" adds an empty column at the right', () => {
    mouse(overlay().querySelector('.veloxmd-table-add-col')!, 'mousedown')
    expect(modelOf(editor.getValue()).headers).toEqual(['A', 'B', ''])
  })

  it('dragging a row handle moves the row', () => {
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const rows = Array.from(this.closest('table')?.querySelectorAll('tr') ?? [])
      const index = rows.indexOf(this as HTMLTableRowElement)
      const top = Math.max(0, index) * 20
      return { top, bottom: top + 20, left: 0, right: 100, width: 100, height: 20, x: 0, y: top, toJSON: () => ({}) } as DOMRect
    })
    const handle = cell(1, 0).querySelector<HTMLElement>('.veloxmd-table-row-handle')!
    mouse(handle, 'mousedown')
    mouse(window, 'mousemove', { clientY: 25 })
    mouse(window, 'mouseup')
    rects.mockRestore()
    expect(modelOf(editor.getValue()).rows).toEqual([['u', '2'], ['x', '1']])
    expect(overlay().querySelectorAll('.veloxmd-table-cell-selected')).toHaveLength(2)
  })

  it('dragging a column handle moves the column', () => {
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const index = this.parentElement ? Array.from(this.parentElement.children).indexOf(this) : 0
      const left = index * 50
      return { top: 0, bottom: 20, left, right: left + 50, width: 50, height: 20, x: left, y: 0, toJSON: () => ({}) } as DOMRect
    })
    const handle = cell(-1, 0).querySelector<HTMLElement>('.veloxmd-table-col-handle')!
    mouse(handle, 'mousedown')
    mouse(window, 'mousemove', { clientX: 75 })
    mouse(window, 'mouseup')
    rects.mockRestore()
    expect(modelOf(editor.getValue()).headers).toEqual(['B', 'A'])
  })
})
