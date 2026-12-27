// =============================================================================
// Índice de líneas — línea del modelo ↔ elemento `.live-line`.
//
// Dentro del `.live-editor` no todo hijo es una línea: en `hybrid` hay tablas
// dibujadas encima y los bloques visuales sustituyen líneas por comentarios.
// Por eso el nº de línea nunca se deduce de la posición del hijo: el editor
// registra aquí sus elementos en orden y todo el mundo pregunta por esta vía.
// =============================================================================

import { isChunk, isPainted } from './chunks.js'

const registry = new WeakMap<HTMLElement, HTMLElement[]>()

/** El editor registra sus líneas tras cada pintado (posición i = línea i). */
export function registerLineElements(root: HTMLElement, elements: HTMLElement[]): void {
  registry.set(root, elements)
}

/** Los elementos registrados, en orden (también los que ahora tapa un dibujo), o `null`. */
export function registeredLines(root: HTMLElement): readonly HTMLElement[] | null {
  return registry.get(root) ?? null
}

function isNumbered(root: HTMLElement): boolean {
  return root.querySelector(':scope > [data-line]') !== null
}

/** El elemento pintado de una línea, o `null` si ahora mismo no está en el DOM. */
export function lineElement(root: HTMLElement, line: number): HTMLElement | null {
  const known = registry.get(root)?.[line]
  if (known && known.dataset.line === String(line)) return root.contains(known) ? known : null
  const direct = root.children[line] as HTMLElement | undefined
  if (direct?.dataset.line === String(line)) return direct
  // Un contenedor ajeno al editor, sin numerar: el hijo i es la línea i.
  if (!registry.has(root) && direct && !isNumbered(root)) return direct
  return root.querySelector<HTMLElement>(`:scope > [data-line="${line}"], :scope > .live-chunk > [data-line="${line}"]`)
}

/** La línea que contiene `node`, o -1. Una tabla dibujada cuenta como su primera línea. */
export function lineIndexOf(root: HTMLElement, node: Node | null): number {
  let current: Node | null = node
  while (current && current !== root) {
    if (current instanceof HTMLElement && isPainted(root, current)) {
      if (!registry.has(root) && !isNumbered(root)) return Array.prototype.indexOf.call(root.children, current)
      const value = current.dataset.line ?? current.dataset.tableStart
      const line = value === undefined ? NaN : Number(value)
      return Number.isInteger(line) && line >= 0 ? line : -1
    }
    current = current.parentNode
  }
  return -1
}

/** La primera línea que hay desde la posición `offset` de un contenedor (el editor o un trozo), o -1. */
export function lineFrom(root: HTMLElement, container: Node, offset: number): number {
  for (let node: ChildNode | null = container.childNodes[offset] ?? null; node; node = node.nextSibling) {
    const line = isChunk(node) ? lineFrom(root, node, 0) : lineIndexOf(root, node)
    if (line >= 0) return line
  }
  return container === root ? -1 : lineFrom(root, root, Array.prototype.indexOf.call(root.childNodes, container) + 1)
}
