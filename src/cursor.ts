// =============================================================================
// Cursor Helpers — flat offset ↔ DOM position
//
// Because every raw character exists in the DOM, the flat character offset
// in the raw text is identical to the flat offset in the DOM text nodes.
//
// La excepción son los adornos (`contenteditable="false"`): una vista previa o
// una flecha no ocupan ningún carácter, y un distintivo que sustituye texto
// ocupa los del texto que sustituye: el de su `data-raw` (citas) o, si es
// largo (los datos de una imagen incrustada), el que guarda `setOrnamentText`.
// =============================================================================

/** El texto que sustituye cada adorno, fuera del DOM: puede medir megas. */
const ornamentTexts = new WeakMap<Node, string>()

/** `element` es un adorno que sustituye a `text`: ocupa sus caracteres sin llevarlos en el DOM. */
export function setOrnamentText(element: HTMLElement, text: string): void {
  ornamentTexts.set(element, text)
}

/** El texto que sustituye un adorno (`''` si solo adorna). */
export function ornamentText(node: HTMLElement): string {
  return ornamentTexts.get(node) ?? node.dataset.raw ?? ''
}

/** Caracteres del modelo que ocupa un adorno, o `null` si el nodo es texto normal. */
export function ornamentLength(node: Node): number | null {
  if (!(node instanceof HTMLElement) || node.contentEditable !== 'false') return null
  return ornamentText(node).length
}

/** El Markdown que representa un trozo del DOM: los adornos no cuentan, salvo los que sustituyen texto. */
export function modelText(container: Node): string {
  let text = ''
  for (const node of container.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent || ''
    else if (!(node instanceof HTMLElement)) continue
    else if (node.contentEditable === 'false') text += ornamentText(node)
    else text += node.tagName === 'BR' ? '\n' : modelText(node)
  }
  return text
}

function modelLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent || '').length
  const ornament = ornamentLength(node)
  if (ornament !== null) return ornament
  let length = 0
  for (const child of node.childNodes) length += modelLength(child)
  return length
}

export function getFlatOffset(container: Node, targetNode: Node, targetOffset: number): number {
  let offset = 0
  const walk = (node: Node): boolean => {
    if (node !== container && ornamentLength(node) !== null) {
      // Dentro de un adorno no hay posiciones: cuenta como su principio.
      if (node.contains(targetNode)) return true
      offset += ornamentLength(node) ?? 0
      return false
    }
    if (node === targetNode) {
      if (node.nodeType === Node.TEXT_NODE) {
        offset += targetOffset
      } else {
        for (let c = 0; c < targetOffset && c < node.childNodes.length; c++) offset += modelLength(node.childNodes[c])
      }
      return true
    }
    if (node.nodeType === Node.TEXT_NODE) {
      offset += (node.textContent || '').length
    } else {
      for (const child of node.childNodes) {
        if (walk(child)) return true
      }
    }
    return false
  }
  walk(container)
  return offset
}

export function setFlatOffset(container: Node, target: number): { node: Node; offset: number } | null {
  let remaining = target
  /** Justo detrás del último adorno, por si no queda texto donde apoyarse. */
  let after: { node: Node; offset: number } | null = null
  const walk = (node: Node): { node: Node; offset: number } | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      const len = (node.textContent || '').length
      if (remaining <= len) return { node, offset: remaining }
      remaining -= len
      return null
    }
    const ornament = node === container ? null : ornamentLength(node)
    if (ornament !== null) {
      const parent = node.parentNode!
      const index = Array.prototype.indexOf.call(parent.childNodes, node)
      if (ornament > 0 && remaining < ornament) return { node: parent, offset: remaining === 0 ? index : index + 1 }
      remaining -= ornament
      if (ornament > 0) after = { node: parent, offset: index + 1 }
      return null
    }
    for (const child of node.childNodes) {
      const r = walk(child)
      if (r) return r
    }
    return null
  }
  const found = walk(container)
  if (found || remaining !== 0) return found
  // En una línea vacía, delante de su `<br>`: detrás, el teclado de un móvil escribe dos veces la primera letra.
  const { length } = container.childNodes
  return after ?? { node: container, offset: container.lastChild?.nodeName === 'BR' ? length - 1 : length }
}
