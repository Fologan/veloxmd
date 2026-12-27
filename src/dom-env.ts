// =============================================================================
// Ventana y documento de cada editor.
//
// Un editor puede vivir en otra ventana que la que cargó el código (una nota
// sacada aparte) y puede haber varios a la vez. Por eso nadie usa `window` ni
// `document` a secas: se pregunta aquí, y al cambiar de ventana las escuchas se
// pasan solas a la nueva con `rebindEnvironment`.
// =============================================================================

export function docOf(node: Node): Document {
  return node.nodeType === 9 ? node as Document : node.ownerDocument ?? document
}

export function winOf(node: Node): Window & typeof globalThis {
  return docOf(node).defaultView ?? window
}

export function selectionOf(node: Node): Selection | null {
  return winOf(node).getSelection()
}

export function rangeBetween(start: { node: Node; offset: number }, end: { node: Node; offset: number }): Range | null {
  try {
    const range = docOf(start.node).createRange()
    range.setStart(start.node, start.offset)
    range.setEnd(end.node, end.offset)
    return range
  } catch {
    return null
  }
}

/** Lo que hay bajo un punto de la ventana, en nodo y posición. */
export function caretFromPoint(node: Node, x: number, y: number): { node: Node; offset: number } | null {
  const doc = docOf(node) as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  const range = doc.caretRangeFromPoint?.(x, y)
  if (range) return { node: range.startContainer, offset: range.startOffset }
  const position = doc.caretPositionFromPoint?.(x, y)
  return position ? { node: position.offsetNode, offset: position.offset } : null
}

/**
 * Pone `menu` (en `position: fixed`) por encima de toda la página. Dentro del texto
 * lo recortarían o lo taparían los contenedores y las barras del anfitrión.
 */
export function raiseMenu(menu: HTMLElement): void {
  if (typeof menu.showPopover !== 'function') return
  menu.popover = 'manual'
  menu.showPopover()
}

const styled = new WeakMap<Document, Set<string>>()

/** Pone una hoja de estilos (una sola vez) en el documento de `node`. */
export function injectStyles(node: Node, name: string, css: string): void {
  const doc = docOf(node)
  let names = styled.get(doc)
  if (!names) styled.set(doc, (names = new Set()))
  if (names.has(name)) return
  names.add(name)
  const style = doc.createElement('style')
  style.dataset.veloxmd = name
  style.textContent = css
  doc.head.appendChild(style)
}

// -----------------------------------------------------------------------------
// Escuchas de la ventana y del documento
// -----------------------------------------------------------------------------

interface Binding {
  on: 'window' | 'document'
  type: string
  handler: EventListener
  capture: boolean
  target: EventTarget
}

const bindings = new WeakMap<HTMLElement, Set<Binding>>()

const targetOf = (root: HTMLElement, on: Binding['on']): EventTarget => (on === 'window' ? winOf(root) : docOf(root))

/** Escucha en la ventana o el documento de `root`, también si cambia de ventana. Devuelve cómo dejar de hacerlo. */
export function listenOutside<E extends Event>(root: HTMLElement, on: Binding['on'], type: string, handler: (event: E) => void, capture = false): () => void {
  const binding: Binding = { on, type, handler: handler as EventListener, capture, target: targetOf(root, on) }
  let own = bindings.get(root)
  if (!own) bindings.set(root, (own = new Set()))
  own.add(binding)
  binding.target.addEventListener(type, binding.handler, capture)
  return () => {
    bindings.get(root)?.delete(binding)
    binding.target.removeEventListener(type, binding.handler, capture)
  }
}

/** `root` cambió de ventana: sus escuchas pasan a la de ahora. */
export function rebindEnvironment(root: HTMLElement): void {
  for (const binding of bindings.get(root) ?? []) {
    const target = targetOf(root, binding.on)
    if (target === binding.target) continue
    binding.target.removeEventListener(binding.type, binding.handler, binding.capture)
    target.addEventListener(binding.type, binding.handler, binding.capture)
    binding.target = target
  }
}

// -----------------------------------------------------------------------------
// Resaltados (`CSS.highlights`): el registro es de cada ventana y lo comparten
// todos sus editores, así que aquí se juntan los rangos de cada uno.
// -----------------------------------------------------------------------------

interface HighlightRegistry {
  set(name: string, highlight: unknown): void
  delete(name: string): void
}
interface HighlightWindow {
  CSS?: { highlights?: HighlightRegistry }
  Highlight?: new (...ranges: Range[]) => { priority?: number }
}

const painted = new WeakMap<Window, Map<string, Map<object, Range[]>>>()
/** En qué ventana pintó cada uno la última vez. */
const homes = new WeakMap<object, Window>()

export function canHighlight(node: Node): boolean {
  const view = winOf(node) as unknown as HighlightWindow
  return Boolean(view.CSS?.highlights && view.Highlight)
}

/** Fija los rangos que `owner` pinta con `name` en la ventana de `node` (lista vacía = quitar los suyos). */
export function paintHighlight(name: string, owner: object, ranges: Range[], node: Node): void {
  const view = winOf(node)
  const home = homes.get(owner)
  homes.set(owner, view)
  // Se mudó de ventana: en la de antes no queda nada suyo.
  if (home && home !== view) for (const old of painted.get(home)?.keys() ?? []) paintIn(home, old, owner, [])
  paintIn(view, name, owner, ranges)
}

function paintIn(view: Window, name: string, owner: object, ranges: Range[]): void {
  let names = painted.get(view)
  if (!names) painted.set(view, (names = new Map()))
  let owners = names.get(name)
  if (!owners) names.set(name, (owners = new Map()))
  if (ranges.length) owners.set(owner, ranges)
  else if (!owners.delete(owner)) return
  const { CSS: css, Highlight } = view as unknown as HighlightWindow
  if (!css?.highlights || !Highlight) return
  const all = [...owners.values()].flat()
  if (all.length) css.highlights.set(name, new Highlight(...all))
  else css.highlights.delete(name)
}

/** Para pruebas: cuántos rangos pinta `owner` con `name`. */
export function paintedCount(name: string, owner: object, node: Node = document): number {
  return painted.get(winOf(node))?.get(name)?.get(owner)?.length ?? 0
}
