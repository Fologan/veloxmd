// =============================================================================
// Ajustes de presentación del editor (como los de Obsidian).
//
// - `readableLineLength`: limita el ancho del texto y lo centra. `true` usa el
//   ancho por defecto (`--veloxmd-readable-width`, 700px); un número son px.
// - `tabSize`: ancho del tabulador (`tab-size` CSS) y de un nivel de sangría.
// - `useTab`: si Tab sangra con `\t` o con `tabSize` espacios (`indentUnit`).
// =============================================================================

export const READABLE_CLASS = 'veloxmd-readable'
export const READABLE_WIDTH_VAR = '--veloxmd-readable-width'
export const TAB_SIZE_VAR = '--veloxmd-tab-size'
export const DEFAULT_TAB_SIZE = 4

/** Un `tabSize` válido (entero de 1 a 16); si no, el de por defecto. */
export function normalizeTabSize(tabSize: unknown): number {
  return Number.isInteger(tabSize) && (tabSize as number) >= 1 && (tabSize as number) <= 16 ? (tabSize as number) : DEFAULT_TAB_SIZE
}

/** La cadena que inserta Tab (y que quita Mayús+Tab): `\t` o `tabSize` espacios. */
export function indentUnit(useTab: boolean, tabSize: number): string {
  return useTab ? '\t' : ' '.repeat(normalizeTabSize(tabSize))
}

export function applyReadableLineLength(root: HTMLElement, value: boolean | number): void {
  root.classList.toggle(READABLE_CLASS, value !== false)
  // También en su contenedor, para el título de la nota.
  for (const element of [root, root.parentElement]) {
    if (typeof value === 'number' && value > 0) element?.style.setProperty(READABLE_WIDTH_VAR, `${value}px`)
    else element?.style.removeProperty(READABLE_WIDTH_VAR)
  }
}

export function applyTabSize(root: HTMLElement, tabSize: number): void {
  const size = String(normalizeTabSize(tabSize))
  root.style.setProperty(TAB_SIZE_VAR, size)
  root.style.setProperty('tab-size', size)
}

export function clearSettings(root: HTMLElement): void {
  root.classList.remove(READABLE_CLASS)
  root.style.removeProperty(READABLE_WIDTH_VAR)
  root.style.removeProperty(TAB_SIZE_VAR)
  root.style.removeProperty('tab-size')
}
