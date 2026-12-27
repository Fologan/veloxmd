// =============================================================================
// Trozos — en una nota muy larga las líneas van agrupadas de cien en cien.
//
// El navegador solo maqueta y pinta los trozos que se ven (`content-visibility`),
// así que teclear cuesta lo mismo en una nota de 1 MB que en una corta. En las
// notas normales no hay trozos: cada línea cuelga directamente del editor.
// Un trozo nunca parte un bloque (tabla, código, desplegable…).
// =============================================================================

export const CHUNK_CLASS = 'live-chunk'
const CHUNK_LINES_VAR = '--veloxmd-chunk-lines'

/** A partir de cuántas líneas se agrupa y cuántas lleva cada trozo. */
export const chunking = { from: 1500, lines: 100 }

export function isChunk(node: Node | null | undefined): node is HTMLElement {
  return node instanceof HTMLElement && node.classList.contains(CHUNK_CLASS)
}

export function needsChunks(lineCount: number): boolean {
  return lineCount >= chunking.from
}

/** ¿Es `node` algo pintado en el editor (una línea o un dibujo), dentro o no de un trozo? */
export function isPainted(root: HTMLElement, node: Node): boolean {
  const parent = node.parentNode
  return parent === root ? !isChunk(node) : isChunk(parent) && parent.parentNode === root
}

/** Lo pintado en el editor, en orden y sin los trozos. */
export function* paintedNodes(root: HTMLElement): Generator<ChildNode> {
  for (const node of root.childNodes) {
    if (isChunk(node)) yield* node.childNodes
    else yield node
  }
}

/** Reparte los elementos en trozos; `canSplit(i)` dice si se puede cortar delante del elemento `i`. */
export function groupInChunks(elements: readonly HTMLElement[], canSplit: (index: number) => boolean): DocumentFragment {
  const fragment = document.createDocumentFragment()
  let chunk: HTMLElement | null = null
  elements.forEach((element, index) => {
    if (!chunk || (chunk.childNodes.length >= chunking.lines && canSplit(index))) {
      if (chunk) sizeChunk(chunk)
      chunk = document.createElement('div')
      chunk.className = CHUNK_CLASS
      fragment.appendChild(chunk)
    }
    chunk.appendChild(element)
  })
  if (chunk) sizeChunk(chunk)
  return fragment
}

/** Lo que ocupará aproximadamente mientras no se haya pintado nunca. */
export function sizeChunk(chunk: HTMLElement): void {
  chunk.style.setProperty(CHUNK_LINES_VAR, String(chunk.childNodes.length))
}

/** ¿Hay que rehacer los trozos porque la nota creció, encogió o uno se hizo enorme? */
export function chunksOutdated(root: HTMLElement, lineCount: number): boolean {
  const chunked = isChunk(root.firstChild)
  if (chunked) return lineCount < chunking.from / 2
  return needsChunks(lineCount)
}

/** El trozo de un elemento está ahora mismo lejos de la vista (medirlo obligaría a maquetarlo). */
export function isFarFromView(element: HTMLElement, view: { top: number; bottom: number }): boolean {
  const chunk = element.parentNode
  if (!isChunk(chunk)) return false
  const box = chunk.getBoundingClientRect()
  return box.bottom < view.top || box.top > view.bottom
}

/** Lo pintado a la altura `y` de la ventana. */
export function paintedAt(root: HTMLElement, y: number): Element | null {
  for (const child of root.children) {
    const rect = child.getBoundingClientRect()
    if (rect.height === 0 || y < rect.top || y >= rect.bottom) continue
    return isChunk(child) ? paintedAt(child, y) : child
  }
  return null
}
