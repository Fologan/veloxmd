// Estilos de la interacción de tablas (selección de celdas, asas, botones "+").
// Se inyectan desde la feature para no tocar la hoja global ni el dibujo de la tabla.

import { injectStyles } from '../../dom-env.js'

export const TABLE_CELLS_HIGHLIGHT = 'veloxmd-table-cells'
export const TABLE_RANGE_LINE_CLASS = 'veloxmd-table-range-active'

const CSS = `
::highlight(${TABLE_CELLS_HIGHLIGHT}) {
  background-color: color-mix(in srgb, var(--veloxmd-accent, #0969da) 24%, transparent);
}
.live-line.${TABLE_RANGE_LINE_CLASS}::selection,
.live-line.${TABLE_RANGE_LINE_CLASS} *::selection {
  background: transparent;
}
.veloxmd-table-interactive {
  position: relative;
}
.veloxmd-table-interactive.has-cell-selection {
  user-select: none;
}
.veloxmd-table-interactive .veloxmd-table-cell-selected {
  box-shadow: inset 0 0 0 9999px color-mix(in srgb, var(--veloxmd-accent, #0969da) 18%, transparent);
}
.veloxmd-table-handle {
  position: absolute;
  z-index: 1;
  opacity: 0;
  pointer-events: none;
  cursor: grab;
  color: var(--veloxmd-text-muted, #636c76);
  font: 700 10px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
  user-select: none;
  transition: opacity .12s ease;
}
.veloxmd-table-row-handle { inset-inline-start: -16px; margin-top: 2px; }
.veloxmd-table-row-handle::before { content: '⋮⋮'; letter-spacing: -2px; }
.veloxmd-table-col-handle { top: -13px; }
.veloxmd-table-col-handle::before { content: '⋯'; font-size: 14px; }
.veloxmd-table-interactive tr:hover .veloxmd-table-row-handle,
.veloxmd-table-interactive th:hover .veloxmd-table-col-handle,
.veloxmd-table-interactive.has-cell-selection .veloxmd-table-handle {
  opacity: .7;
  pointer-events: auto;
}
.veloxmd-table-handle:hover { opacity: 1; }
.veloxmd-table-add {
  position: absolute;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  opacity: 0;
  pointer-events: none;
  border: 1px solid var(--veloxmd-table-border, #d0d7de);
  border-radius: 4px;
  background: var(--veloxmd-table-header-bg, #f6f8fa);
  color: var(--veloxmd-text-muted, #636c76);
  font: 600 12px/1 -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
  cursor: pointer;
  transition: opacity .12s ease;
}
.veloxmd-table-add-col { top: 0; inset-inline-end: -20px; width: 16px; height: 100%; }
.veloxmd-table-add-row { left: 0; bottom: -18px; width: 100%; height: 14px; }
.veloxmd-table-interactive:hover .veloxmd-table-add { opacity: .75; pointer-events: auto; }
.veloxmd-table-add:hover { opacity: 1; color: var(--veloxmd-accent, #0969da); }
.veloxmd-table-drop {
  position: absolute;
  z-index: 2;
  background: var(--veloxmd-accent, #0969da);
  pointer-events: none;
}
.veloxmd-table-sink {
  position: absolute;
  left: 0;
  top: 0;
  width: 1px;
  height: 1px;
  padding: 0;
  border: 0;
  opacity: 0;
  resize: none;
  overflow: hidden;
  pointer-events: none;
}
.veloxmd-table-interactive.is-dragging,
.veloxmd-table-interactive.is-dragging * { cursor: grabbing; }
@media print {
  .veloxmd-table-handle, .veloxmd-table-add { display: none !important; }
}
`

export function injectTableInteractionStyles(near: Node): void {
  injectStyles(near, 'table-interaction', CSS)
}
