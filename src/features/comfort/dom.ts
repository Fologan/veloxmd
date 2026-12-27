// =============================================================================
// Utilidades de DOM compartidas por las comodidades.
//
// - `lineElement`: el `.live-line` de una línea (del índice de líneas).
// - `rangeIn`: un `Range` de columnas del modelo dentro de una línea pintada.
// =============================================================================

import { setFlatOffset } from '../../cursor.js'
import { rangeBetween } from '../../dom-env.js'
import { lineElement } from '../../line-index.js'

export { lineElement }
export { paintedCount, paintHighlight } from '../../dom-env.js'

export interface TextSpan {
  line: number
  from: number
  to: number
}

export function rangeIn(root: HTMLElement, span: TextSpan): Range | null {
  const el = lineElement(root, span.line)
  if (!el) return null
  const start = setFlatOffset(el, span.from)
  const end = setFlatOffset(el, span.to)
  if (!start || !end) return null
  return rangeBetween(start, end)
}
