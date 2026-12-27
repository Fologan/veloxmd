// =============================================================================
// TableToolbar — contextual table menu mounted below the editor toolbar
// =============================================================================

import { DEFAULT_TABLE_LABELS, type TableLabels } from './labels.js'
import { injectStyles, listenOutside } from '../../dom-env.js'
import { TABLE_BORDERS, type TableAlign, type TableBorderKey, type TableSelectionScope } from './types.js'

export type TableAction =
  | { type: 'add-row' }
  | { type: 'add-col' }
  | { type: 'insert-row-above' }
  | { type: 'insert-row-below' }
  | { type: 'insert-col-before' }
  | { type: 'insert-col-after' }
  | { type: 'delete-row' }
  | { type: 'delete-col' }
  | { type: 'sort-asc' }
  | { type: 'sort-desc' }
  | { type: 'select-row' }
  | { type: 'select-column' }
  | { type: 'select-table' }
  | { type: 'set-align'; col: number; align: TableAlign }
  | { type: 'set-selection-align'; align: TableAlign }
  | { type: 'set-border'; borderKey: TableBorderKey }
  | { type: 'copy' }
  | { type: 'copy-code' }

export interface TableToolbarSelection {
  row: number
  col: number
  totalRows: number
  totalCols: number
  scope: TableSelectionScope
  align: TableAlign | null
}

const ALIGN_OPTIONS = [
  { value: 'left', icon: 'L', label: 'alignLeft' },
  { value: 'center', icon: 'C', label: 'alignCenter' },
  { value: 'right', icon: 'R', label: 'alignRight' },
  { value: 'justify', icon: 'J', label: 'alignJustify' },
] as const satisfies ReadonlyArray<{ value: TableAlign; icon: string; label: keyof TableLabels }>

const borderOptions = (labels: TableLabels): { value: TableBorderKey; label: string }[] => [
  { value: 'markdown', label: 'Markdown' },
  { value: 'box', label: labels.borderBox },
  { value: 'double', label: labels.borderDouble },
  { value: 'ascii', label: 'ASCII' },
]

const numbered = (label: string, n: number) => label.replace('{n}', String(n))

const CSS = `
/* VeloxMD table menu — fixed-size controls, independent of column count. */
.veloxmd-table-toolbar {
  position: static;
  z-index: auto;
  display: none;
  align-items: center;
  flex-wrap: nowrap;
  overflow-x: auto;
  scrollbar-width: thin;
  background: var(--veloxmd-toolbar-bg, #ffffff);
  border: 1px solid var(--veloxmd-toolbar-border, #e1e4e8);
  border-radius: var(--veloxmd-toolbar-radius, 6px);
  box-shadow: var(--veloxmd-toolbar-dropdown-shadow, 0 2px 8px rgba(0,0,0,0.12));
  padding: 5px 10px;
  gap: 6px;
  user-select: none;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
  pointer-events: auto;
  width: 100%;
  min-height: 38px;
  justify-content: flex-start;
}

.veloxmd-table-toolbar.open,
.veloxmd-table-toolbar.docked.visible {
  display: flex;
}

.veloxmd-table-toolbar.docked {
  box-shadow: none;
  border-radius: 0;
  flex: 0 0 auto;
}

.veloxmd-table-toolbar.context-row {
  border-width: 1px 0 0;
  border-radius: 0;
  box-shadow: none;
  padding-inline: 18px;
}

.veloxmd-toolbar-btn.table-context-active {
  color: var(--veloxmd-accent, #0969da);
  background: color-mix(in srgb, var(--veloxmd-accent, #0969da) 14%, transparent);
}

.veloxmd-table-toolbar-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}

.veloxmd-table-toolbar-group.framed {
  min-height: 28px;
  padding: 2px;
  border: 1px solid color-mix(in srgb, var(--veloxmd-toolbar-border, #e1e4e8) 76%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--veloxmd-toolbar-button-hover, #f0f1f3) 42%, transparent);
}

.veloxmd-table-toolbar-label {
  display: none;
}

.veloxmd-table-toolbar-label.structural-label {
  display: inline;
  padding: 0 2px 0 4px;
  color: var(--veloxmd-text-muted, #636c76);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: .02em;
  text-transform: uppercase;
}

.veloxmd-table-toolbar-sep {
  width: 1px;
  height: 20px;
  background: var(--veloxmd-toolbar-separator, #d1d5da);
  margin: 0 1px;
  flex: 0 0 auto;
}

.veloxmd-table-toolbar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 27px;
  height: 25px;
  padding: 0 6px;
  border: 0;
  background: transparent;
  color: var(--veloxmd-toolbar-text, #24292e);
  cursor: pointer;
  border-radius: 4px;
  font: 600 11px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
  white-space: nowrap;
  transition: background .12s ease, color .12s ease;
}

.veloxmd-table-toolbar-btn:hover {
  background: var(--veloxmd-toolbar-button-hover, #f0f1f3);
}

.veloxmd-table-toolbar-btn:active {
  background: var(--veloxmd-toolbar-button-active, #e1e4e8);
}

.veloxmd-table-toolbar-btn[aria-pressed="true"] {
  color: var(--veloxmd-accent, #0969da);
  background: color-mix(in srgb, var(--veloxmd-accent, #0969da) 18%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--veloxmd-accent, #0969da) 45%, transparent);
}

.veloxmd-table-toolbar-btn.add {
  color: var(--veloxmd-green, #1a7f37);
}

.veloxmd-table-toolbar-btn.destructive {
  color: var(--veloxmd-red, #cf222e);
}

.veloxmd-table-toolbar-btn.copy {
  color: var(--veloxmd-orange, #bc4c00);
}

.veloxmd-table-toolbar-btn:disabled {
  color: var(--veloxmd-text-muted, #636c76);
  cursor: default;
  opacity: .35;
  background: transparent;
}

.veloxmd-table-toolbar-selection .veloxmd-table-toolbar-btn {
  min-width: 52px;
}

.veloxmd-table-toolbar-border {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: 0 0 auto;
}

.veloxmd-table-toolbar-border select {
  height: 25px;
  min-width: 104px;
  padding: 0 5px;
  border: 1px solid var(--veloxmd-toolbar-border, #e1e4e8);
  border-radius: 4px;
  background: var(--veloxmd-toolbar-bg, #ffffff);
  color: var(--veloxmd-toolbar-text, #24292e);
  font-size: 11px;
  cursor: pointer;
}

.veloxmd-table-toolbar-border select:focus-visible,
.veloxmd-table-toolbar-btn:focus-visible {
  outline: 2px solid var(--veloxmd-accent, #0969da);
  outline-offset: 1px;
}

@media (max-width: 900px) {
  .veloxmd-table-toolbar.context-row { padding-inline: 8px; }
}

@media (prefers-reduced-motion: reduce) {
  .veloxmd-table-toolbar-btn { transition: none; }
}

@media print {
  .veloxmd-table-toolbar { display: none !important; }
}
`

export class TableToolbar {
  private el: HTMLElement
  private rowSelectionButton: HTMLButtonElement
  private columnSelectionButton: HTMLButtonElement
  private tableSelectionButton: HTMLButtonElement
  private borderSelect: HTMLSelectElement
  private alignButtons: HTMLButtonElement[]
  private actionCb: ((action: TableAction) => void) | null = null
  private offOutside: () => void
  private active = false
  private toolbarHost: HTMLElement | null
  private lastTrigger: HTMLElement | null = null
  private selection: TableToolbarSelection = {
    row: -1,
    col: 0,
    totalRows: 1,
    totalCols: 1,
    scope: 'column',
    align: 'left',
  }

  constructor(
    private container: HTMLElement,
    toolbarHost: HTMLElement | null = null,
    private readonly labels: TableLabels = DEFAULT_TABLE_LABELS,
  ) {
    injectStyles(container, 'table-toolbar', CSS)
    this.toolbarHost = toolbarHost

    const el = document.createElement('div')
    el.className = 'veloxmd-table-toolbar'
    el.setAttribute('role', 'toolbar')
    el.setAttribute('aria-label', labels.toolbar)
    el.innerHTML = this.buildHTML()
    if (toolbarHost) {
      el.classList.add('context-row')
      toolbarHost.insertAdjacentElement('afterend', el)
      toolbarHost.addEventListener('mousedown', this.onToolbarMouseDown, true)
    } else {
      el.classList.add('docked')
      container.insertBefore(el, container.firstChild)
    }
    this.el = el

    this.rowSelectionButton = el.querySelector<HTMLButtonElement>('[data-action="select-row"]')!
    this.columnSelectionButton = el.querySelector<HTMLButtonElement>('[data-action="select-column"]')!
    this.tableSelectionButton = el.querySelector<HTMLButtonElement>('[data-action="select-table"]')!
    this.borderSelect = el.querySelector<HTMLSelectElement>('[data-border]')!
    this.alignButtons = Array.from(el.querySelectorAll<HTMLButtonElement>('[data-align]'))

    el.addEventListener('mousedown', this.onMouseDown)
    el.addEventListener('change', this.onChange)

    this.offOutside = listenOutside(container, 'document', 'mousedown', (e) => {
      if (!el.contains(e.target as Node) && !this.toolbarHost?.contains(e.target as Node)) this.close()
    }, true)
    this.updateSelection(this.selection)
  }

  show(_rect: DOMRect): void {
    this.active = true
    this.el.classList.add('visible')
    this.markTableTriggers(true)
  }

  hide(): void {
    this.active = false
    this.close()
    this.el.classList.remove('visible')
    this.markTableTriggers(false)
  }

  onAction(callback: (action: TableAction) => void): void {
    this.actionCb = callback
  }

  updateSelection(selection: TableToolbarSelection): void {
    this.selection = { ...selection }
    const { labels } = this
    const header = selection.row < 0
    const selectRow = header ? labels.selectHeader : numbered(labels.selectRow, selection.row + 1)
    const selectColumn = numbered(labels.selectColumn, selection.col + 1)

    this.rowSelectionButton.textContent = header ? labels.header : numbered(labels.row, selection.row + 1)
    this.rowSelectionButton.title = selectRow
    this.rowSelectionButton.setAttribute('aria-label', selectRow)
    this.rowSelectionButton.setAttribute('aria-pressed', String(selection.scope === 'row'))

    this.columnSelectionButton.textContent = numbered(labels.column, selection.col + 1)
    this.columnSelectionButton.title = selectColumn
    this.columnSelectionButton.setAttribute('aria-label', selectColumn)
    this.columnSelectionButton.setAttribute('aria-pressed', String(selection.scope === 'column'))
    this.tableSelectionButton.setAttribute('aria-pressed', String(selection.scope === 'table'))

    for (const button of this.alignButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.align === selection.align))
    }

    this.setDisabled('delete-row', selection.row < 0 || selection.totalRows <= 2)
    this.setDisabled('delete-col', selection.totalCols <= 1)
    this.setDisabled('sort-asc', selection.totalRows <= 1)
    this.setDisabled('sort-desc', selection.totalRows <= 1)
  }

  /** Compatibility shim for older hosts; the contextual selector owns current alignment now. */
  updateAlignments(alignments: TableAlign[]): void {
    if (this.selection.scope !== 'column') return
    this.updateSelection({ ...this.selection, align: alignments[this.selection.col] ?? 'left' })
  }

  /** Compatibility shim for the former current-cell indicator API. */
  updateCell(row: number, col: number, totalRows: number, totalCols: number): void {
    this.updateSelection({ ...this.selection, row: row === 0 ? -1 : row - 1, col, totalRows, totalCols })
  }

  updateBorder(borderKey: TableBorderKey): void {
    this.borderSelect.value = borderKey in TABLE_BORDERS ? borderKey : 'box'
  }

  destroy(): void {
    this.offOutside()
    this.toolbarHost?.removeEventListener('mousedown', this.onToolbarMouseDown, true)
    this.el.removeEventListener('mousedown', this.onMouseDown)
    this.el.removeEventListener('change', this.onChange)
    this.el.remove()
    this.actionCb = null
  }

  private buildHTML(): string {
    const { labels } = this
    const button = (action: string, content: string, title: string, kind = '', extra = '') =>
      `<button class="veloxmd-table-toolbar-btn${kind && ` ${kind}`}" data-action="${action}" title="${title}" aria-label="${title}"${extra}>${content}</button>`
    const group = (label: string, content: string, kind = 'framed') =>
      `<div class="veloxmd-table-toolbar-group${kind && ` ${kind}`}" role="group" aria-label="${label}">${content}</div>`
    const caption = (text: string, kind = '') => `<span class="veloxmd-table-toolbar-label${kind && ` ${kind}`}">${text}</span>`
    const separator = '<div class="veloxmd-table-toolbar-sep" role="separator"></div>'

    return [
      group(labels.selection,
        button('select-row', labels.header, labels.selectHeader, '', ' aria-pressed="false"') +
        button('select-column', numbered(labels.column, 1), numbered(labels.selectColumn, 1), '', ' aria-pressed="true"') +
        button('select-table', labels.all, labels.selectTable, '', ' aria-pressed="false"'),
        'framed veloxmd-table-toolbar-selection'),
      group(labels.rows,
        caption(labels.rows, 'structural-label') +
        button('insert-row-above', '+↑', labels.insertRowAbove, 'add') +
        button('insert-row-below', '+↓', labels.insertRowBelow, 'add') +
        button('delete-row', '−', labels.deleteRow, 'destructive')),
      group(labels.columns,
        caption(labels.columns, 'structural-label') +
        button('insert-col-before', '+←', labels.insertColumnBefore, 'add') +
        button('insert-col-after', '+→', labels.insertColumnAfter, 'add') +
        button('delete-col', '−', labels.deleteColumn, 'destructive')),
      group(labels.align,
        caption(labels.align) +
        ALIGN_OPTIONS.map(({ value, icon, label }) =>
          button('set-selection-align', icon, labels[label], '', ` data-align="${value}" aria-pressed="false"`)).join('')),
      group(labels.sortAsc, button('sort-asc', 'A↑', labels.sortAsc) + button('sort-desc', 'Z↓', labels.sortDesc), ''),
      separator,
      `<label class="veloxmd-table-toolbar-border">${caption(labels.border)}<select data-border="true" aria-label="${labels.borderStyle}">${
        borderOptions(labels).map(({ value, label }) => `<option value="${value}">${label}</option>`).join('')
      }</select></label>`,
      separator,
      group(labels.copy, button('copy', labels.copy, labels.copyTitle, 'copy') + button('copy-code', labels.copyCode, labels.copyCodeTitle, 'copy'), ''),
    ].join('')
  }

  private onMouseDown = (e: MouseEvent): void => {
    const button = (e.target as Element).closest<HTMLButtonElement>('[data-action]')
    if (!button || button.disabled) return
    e.preventDefault()
    e.stopPropagation()

    const action = button.dataset.action
    if (action === 'set-selection-align') {
      this.actionCb?.({ type: action, align: button.dataset.align as TableAlign })
      return
    }

    switch (action) {
      case 'add-row':
      case 'add-col':
      case 'insert-row-above':
      case 'insert-row-below':
      case 'insert-col-before':
      case 'insert-col-after':
      case 'delete-row':
      case 'delete-col':
      case 'sort-asc':
      case 'sort-desc':
      case 'select-row':
      case 'select-column':
      case 'select-table':
      case 'copy':
      case 'copy-code':
        this.actionCb?.({ type: action } as TableAction)
        if (action === 'copy' || action === 'copy-code') this.close()
        break
    }
  }

  private onChange = (e: Event): void => {
    const select = e.target as HTMLSelectElement
    if (!select.dataset.border) return
    e.preventDefault()
    e.stopPropagation()
    this.actionCb?.({ type: 'set-border', borderKey: select.value as TableBorderKey })
  }

  private onToolbarMouseDown = (e: MouseEvent): void => {
    if (!this.active) return
    const trigger = (e.target as Element | null)?.closest<HTMLElement>('[data-action="table"]')
    if (!trigger || !this.toolbarHost?.contains(trigger)) return
    e.preventDefault()
    e.stopPropagation()
    this.lastTrigger = trigger
    if (this.el.classList.contains('open')) this.close()
    else this.open()
  }

  private open(): void {
    this.el.classList.add('open')
    this.lastTrigger?.setAttribute('aria-expanded', 'true')
  }

  private close(): void {
    this.el.classList.remove('open')
    this.lastTrigger?.setAttribute('aria-expanded', 'false')
    this.lastTrigger = null
  }

  private markTableTriggers(active: boolean): void {
    this.toolbarHost?.querySelectorAll<HTMLElement>('[data-action="table"]').forEach(trigger => {
      trigger.classList.toggle('table-context-active', active)
      trigger.setAttribute('aria-haspopup', active ? 'true' : 'false')
      trigger.setAttribute('aria-expanded', 'false')
      trigger.dataset.title ??= trigger.title
      trigger.title = active ? this.labels.actions : trigger.dataset.title
    })
  }

  private setDisabled(action: string, disabled: boolean): void {
    const button = this.el.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
    if (button) button.disabled = disabled
  }
}
