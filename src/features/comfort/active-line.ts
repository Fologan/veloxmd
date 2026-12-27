// =============================================================================
// Línea activa (highlightActiveLine de CodeMirror): una clase en el `.live-line`
// del cursor, solo con la selección vacía.
// =============================================================================

import { lineElement } from './dom.js'
import type { ComfortSelection } from './types.js'

export const ACTIVE_LINE_CLASS = 'veloxmd-active-line'

/** Línea que se marca: la del cursor si la selección está vacía, si no `null`. */
export function activeLineOf(selection: ComfortSelection | null): number | null {
  if (!selection) return null
  const { anchor, head } = selection
  return anchor.line === head.line && anchor.offset === head.offset ? head.line : null
}

const painted = new WeakMap<HTMLElement, HTMLElement>()

/** Deja la clase solo en `line` (o en ninguna). */
export function paintActiveLine(root: HTMLElement, line: number | null): void {
  const target = line === null ? null : lineElement(root, line)
  const previous = painted.get(root)
  if (previous && previous !== target) previous.classList.remove(ACTIVE_LINE_CLASS)
  if (!target) {
    painted.delete(root)
    return
  }
  target.classList.add(ACTIVE_LINE_CLASS)
  painted.set(root, target)
}
