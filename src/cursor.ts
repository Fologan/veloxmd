// =============================================================================
// Cursor Helpers — flat offset ↔ DOM position
//
// Because every raw character exists in the DOM, the flat character offset
// in the raw text is identical to the flat offset in the DOM text nodes.
//
// La excepción son los adornos (`contenteditable="false"`): una vista previa o
// una flecha no ocupan ningún carácter, y un distintivo que sustituye texto
// (citas) ocupa los de su `data-raw`.
// =============================================================================

/** Caracteres del modelo que ocupa un adorno, o `null` si el nodo es texto normal. */
function ornamentLength(node: Node): number | null {
  if (!(node instanceof HTMLElement) || node.contentEditable !== 'false') return null
  return node.dataset.raw?.length ?? 0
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
  return walk(container) ?? (remaining === 0 ? after ?? { node: container, offset: container.childNodes.length } : null)
}
