// =============================================================================
// Guías de sangría: una línea vertical fina por nivel.
//
// Se dibujan como fondo CSS del `.live-line`: la línea solo recibe una clase y
// la variable `--veloxmd-indent-levels`; el ancho de un nivel
// (`--veloxmd-indent-step`) va en el editor. Nada entra en el texto.
// =============================================================================

import { lineElement, registeredLines } from '../../line-index.js'

export const INDENT_GUIDES_CLASS = 'veloxmd-indent-guides'
export const INDENT_LEVELS_VAR = '--veloxmd-indent-levels'
export const INDENT_STEP_VAR = '--veloxmd-indent-step'
export const INDENT_COLUMNS_VAR = '--veloxmd-indent-columns'

/** Columnas de sangría de una línea, o 0 si está en blanco. */
export function indentColumns(text: string, tabSize: number): number {
  let columns = 0
  for (const char of text) {
    if (char === ' ') columns++
    else if (char === '\t') columns += tabSize - (columns % tabSize)
    else return columns
  }
  return 0
}

/** Niveles de sangría completos de una línea. */
export function indentLevels(text: string, tabSize: number): number {
  return Math.floor(indentColumns(text, tabSize) / tabSize)
}

/** Ancho en px de un espacio con la fuente de `el`, o `null` si no se puede medir. */
export function measureSpace(el: HTMLElement): number | null {
  try {
    const context = document.createElement('canvas').getContext('2d')
    if (!context) return null
    context.font = getComputedStyle(el).font
    const width = context.measureText(' ').width
    return width > 0 ? width : null
  } catch {
    return null
  }
}

/** Ancho de un nivel: px medidos o, sin canvas, una aproximación en `em`. */
export function indentStep(root: HTMLElement, tabSize: number): string {
  const space = measureSpace(root)
  return space === null ? `${(tabSize * 0.27).toFixed(2)}em` : `${(tabSize * space).toFixed(2)}px`
}

/** Pinta las guías de las líneas `[from, to)` (por defecto, todas). */
export function paintIndentGuides(root: HTMLElement, lines: string[], tabSize: number, from = 0, to = lines.length): void {
  const elements = registeredLines(root)
  for (let i = from; i < Math.min(to, lines.length); i++) {
    const el = elements ? elements[i] : lineElement(root, i)
    if (el) setLevels(el, indentLevels(lines[i], tabSize))
  }
}

export function clearIndentGuides(root: HTMLElement): void {
  for (const el of root.querySelectorAll<HTMLElement>(`.${INDENT_GUIDES_CLASS}`)) setLevels(el, 0)
  root.style.removeProperty(INDENT_STEP_VAR)
  root.style.removeProperty(INDENT_COLUMNS_VAR)
}

function setLevels(el: HTMLElement, levels: number): void {
  if (levels > 0) {
    if (el.style.getPropertyValue(INDENT_LEVELS_VAR) !== String(levels)) el.style.setProperty(INDENT_LEVELS_VAR, String(levels))
    el.classList.add(INDENT_GUIDES_CLASS)
  } else if (el.classList.contains(INDENT_GUIDES_CLASS)) {
    el.classList.remove(INDENT_GUIDES_CLASS)
    el.style.removeProperty(INDENT_LEVELS_VAR)
  }
}
