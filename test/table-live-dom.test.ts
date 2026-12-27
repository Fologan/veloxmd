import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveEditorPlus } from '../src/editorPlus'
import { setFlatOffset } from '../src/cursor'

class CanvasMock {
  getContext() {
    const context = {
      font: '',
      measureText(text: string) {
        const wide = context.font.includes('Wide')
        let width = 0
        for (const character of String(text)) {
          if (character === ' ') width += 10
          else width += wide ? 18 : 10
        }
        return { width }
      },
    }
    return context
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

function pressEnter(root: HTMLElement): void {
  root.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
  }))
}

function pressTableAction(container: HTMLElement, action: string): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(`.veloxmd-table-toolbar [data-action="${action}"]`)!
  button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  return button
}

function postOffsets(text: string): number[] {
  const offsets: number[] = []
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '|') offsets.push(index)
  }
  return offsets
}

describe('live table DOM integration', () => {
  let editor: LiveEditorPlus
  let container: HTMLElement
  let root: HTMLElement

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

  it('applies the measured rendering as soon as the table becomes active', async () => {
    const source = '| H | Much longer header |\n| --- | --- |\n| aaaaa | x |'
    editor.setValue(source)
    focusLine(root, 0)
    await Promise.resolve()

    const rendered = [0, 1, 2].map(index => line(root, index).textContent ?? '')
    expect(rendered).not.toEqual(source.split('\n'))
    expect(postOffsets(rendered[1])).toEqual(postOffsets(rendered[0]))
    expect(postOffsets(rendered[2])).toEqual(postOffsets(rendered[0]))
    expect(editor.getValue().split('\n').map(postOffsets)).toEqual(rendered.map(postOffsets))
  })

  it('keeps table actions behind the existing Table button instead of covering rows', () => {
    editor.setValue('| A | B |\n| --- | --- |\n| x | y |')
    focusLine(root, 0)

    const menu = document.querySelector<HTMLElement>('.veloxmd-table-toolbar')!
    const trigger = container.querySelector<HTMLElement>('[data-action="table"]')!
    expect(menu.previousElementSibling).toBe(container.querySelector('.veloxmd-toolbar'))
    expect(menu.classList.contains('open')).toBe(false)
    expect(getComputedStyle(menu).display).toBe('none')
    expect(trigger.classList.contains('table-context-active')).toBe(true)

    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(menu.classList.contains('open')).toBe(true)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(menu.querySelectorAll('[data-align]')).toHaveLength(4)
    expect(menu.querySelectorAll('.veloxmd-table-toolbar-align select')).toHaveLength(0)
    expect(menu.querySelector('[data-action="select-row"]')).not.toBeNull()
    expect(menu.querySelector('[data-action="select-column"]')).not.toBeNull()
    expect(menu.querySelector('[data-action="select-table"]')).not.toBeNull()

    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(menu.classList.contains('open')).toBe(false)
  })

  it('selects the current row or column and aligns the whole selection', () => {
    editor.setValue('| Wide header | Other header |\n| --- | --- |\n| x | y |')
    focusLine(root, 0)
    const trigger = container.querySelector<HTMLElement>('.veloxmd-toolbar [data-action="table"]')!
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))

    const dataPosts = postOffsets(line(root, 2).textContent ?? '')
    focusLine(root, 2, dataPosts[1] + 2)

    const rowSelector = container.querySelector<HTMLButtonElement>('[data-action="select-row"]')!
    const columnSelector = container.querySelector<HTMLButtonElement>('[data-action="select-column"]')!
    expect(rowSelector.textContent).toBe('Row 1')
    expect(columnSelector.textContent).toBe('Column 2')
    expect(columnSelector.getAttribute('aria-pressed')).toBe('true')

    pressTableAction(container, 'select-row')
    expect(rowSelector.getAttribute('aria-pressed')).toBe('true')

    const leftButton = container.querySelector<HTMLButtonElement>('[data-align="left"]')!
    const rightButton = container.querySelector<HTMLButtonElement>('[data-align="right"]')!
    rightButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(rightButton.getAttribute('aria-pressed')).toBe('true')
    expect(leftButton.getAttribute('aria-pressed')).toBe('false')
    const rowCells = editor.getValue().split('\n')[2].split('|').filter(Boolean)
    expect(rowCells[0].indexOf('x')).toBeGreaterThan(1)
    expect(rowCells[1].indexOf('y')).toBeGreaterThan(1)

    pressTableAction(container, 'select-column')
    const centerButton = container.querySelector<HTMLButtonElement>('[data-align="center"]')!
    centerButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    const separatorCells = editor.getValue().split('\n')[1].split('|').filter(Boolean).map(cell => cell.trim())
    expect(separatorCells[1].startsWith(':') && separatorCells[1].endsWith(':')).toBe(true)
    expect(centerButton.getAttribute('aria-pressed')).toBe('true')

    const tableSelector = pressTableAction(container, 'select-table')
    const justifyButton = container.querySelector<HTMLButtonElement>('[data-align="justify"]')!
    justifyButton.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(tableSelector.getAttribute('aria-pressed')).toBe('true')
    expect(editor.getValue().split('\n')[1].split('|').filter(Boolean).every(cell => /^::.*::$/.test(cell.trim()))).toBe(true)
  })

  it('inserts rows and columns before or after the active selection', () => {
    editor.setValue('| A | B |\n| --- | --- |\n| x | y |')
    focusLine(root, 2)
    const trigger = container.querySelector<HTMLElement>('.veloxmd-toolbar [data-action="table"]')!
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))

    pressTableAction(container, 'insert-row-above')
    pressTableAction(container, 'insert-row-below')
    expect(editor.getValue().split('\n')).toHaveLength(5)

    pressTableAction(container, 'insert-col-before')
    pressTableAction(container, 'insert-col-after')
    const lines = editor.getValue().split('\n')
    expect(lines.every(value => postOffsets(value).length === 5)).toBe(true)
    expect(container.querySelector('[data-action="select-row"]')?.textContent).toBe('Row 2')
    expect(container.querySelector('[data-action="select-column"]')?.textContent).toBe('Column 2')
  })

  it('uses Box Drawing for a newly inserted table', () => {
    editor.setValue('')
    focusLine(root, 0, 0)

    container.querySelector<HTMLElement>('.veloxmd-toolbar [data-action="table"]')!
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))

    const value = editor.getValue()
    expect(value.startsWith('┌')).toBe(true)
    expect(value.endsWith('┘')).toBe(true)
    expect(value.split('\n')).toHaveLength(5)
  })

  it('switches among all four border styles without losing table activation', () => {
    editor.setValue('| A | B |\n| :---: | ---: |\n| x | y |')
    focusLine(root, 0)
    const trigger = container.querySelector<HTMLElement>('.veloxmd-toolbar [data-action="table"]')!
    trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    const border = container.querySelector<HTMLSelectElement>('[data-border]')!
    expect(border.value).toBe('markdown')

    for (const [value, first, last, lineCount] of [
      ['box', '┌', '┘', 5],
      ['double', '╔', '╝', 5],
      ['ascii', '+', '+', 5],
      ['markdown', '|', '|', 3],
    ] as const) {
      border.value = value
      border.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }))
      const source = editor.getValue()
      expect(source.startsWith(first), value).toBe(true)
      expect(source.endsWith(last), value).toBe(true)
      expect(source.split('\n'), value).toHaveLength(lineCount)
      expect(trigger.classList.contains('table-context-active'), value).toBe(true)
      expect(border.value, value).toBe(value)
    }

    const separatorCells = editor.getValue().split('\n')[1].split('|').filter(Boolean).map(cell => cell.trim())
    expect(separatorCells[0].startsWith(':') && separatorCells[0].endsWith(':')).toBe(true)
    expect(!separatorCells[1].startsWith(':') && separatorCells[1].endsWith(':')).toBe(true)
  })

  it('re-measures and rewrites the active table after a font change', async () => {
    editor.setValue('| A | B |\n| --- | --- |\n| xxxx | y |')
    focusLine(root, 0)
    await Promise.resolve()
    const before = line(root, 0).textContent

    root.style.fontFamily = 'Wide'
    expect(editor.refreshTableFontMetrics()).toBe(true)
    await Promise.resolve()

    const after = line(root, 0).textContent
    expect(after).not.toBe(before)
    expect(editor.getValue()).toContain(after!)
  })

  it('creates an editable Markdown line before the table from its first boundary', () => {
    editor.setValue('| A | B |\n| --- | --- |\n| x | y |')
    focusLine(root, 0, 0)
    const liveTable = editor.getValue()

    pressEnter(root)
    expect(editor.getValue()).toBe(`\n${liveTable}`)

    editor.insert('Before')
    expect(editor.getValue()).toBe(`Before\n${liveTable}`)
    expect(line(root, 3).querySelector('.live-hard-break')).toBeNull()
    expect(line(root, 3).textContent).toBe(liveTable.split('\n')[2])
  })

  it('creates an editable Markdown line after the table from its last boundary', () => {
    editor.setValue('| A | B |\n| --- | --- |\n| x | y |')
    focusLine(root, 0, 0)
    const liveTable = editor.getValue()
    focusLine(root, 2, line(root, 2).textContent?.length ?? 0)

    pressEnter(root)
    expect(editor.getValue()).toBe(`${liveTable}\n`)

    editor.insert('After')
    expect(editor.getValue()).toBe(`${liveTable}\nAfter`)
    expect(line(root, 2).querySelector('.live-hard-break')).toBeNull()
    expect(line(root, 2).textContent).toBe(liveTable.split('\n')[2])
  })

  it('keeps Enter as a structural row insertion inside the table', () => {
    editor.setValue('| A | B |\n| --- | --- |\n| x | y |')
    focusLine(root, 2, 3)

    pressEnter(root)

    const lines = editor.getValue().split('\n')
    expect(lines).toHaveLength(4)
    expect(lines.every(value => value.startsWith('|') && value.endsWith('|'))).toBe(true)
  })
})
