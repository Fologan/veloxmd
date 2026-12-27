// =============================================================================
// Base Renderer — segment → DOM node, line → div element
// =============================================================================

import type { HighlightColor, InlineMark, LiveSegment, LiveLine } from './types.js'
import { createReferenceNode } from './features/reference-syntax/render.js'

const MARK_TAG: Readonly<Record<InlineMark, string>> = {
  bold: 'strong',
  italic: 'em',
  strikethrough: 'del',
  highlight: 'mark',
  underline: 'u',
  superscript: 'sup',
  subscript: 'sub',
  keyboard: 'kbd',
  small: 'small',
  code: 'code',
}

export function createMarkElement(mark: InlineMark, color?: HighlightColor): HTMLElement {
  const el = document.createElement(MARK_TAG[mark])
  if (mark === 'highlight' && color) el.className = `live-highlight-${color}`
  return el
}

/** Mete `node` en los formatos que lleva encima, de fuera adentro. */
export function wrapMarks(node: Node, seg: LiveSegment): Node {
  let current = node
  for (let i = (seg.marks?.length ?? 0) - 1; i >= 0; i--) {
    const wrapper = createMarkElement(seg.marks![i], seg.color)
    wrapper.appendChild(current)
    current = wrapper
  }
  return current
}

function span(className: string, text: string): HTMLElement {
  const el = document.createElement('span')
  el.className = className
  el.textContent = text
  return el
}

/** El nodo de un segmento, sin los formatos que lleve encima (`marks`). */
export function createBareSegmentNode(seg: LiveSegment): Node {
  const reference = createReferenceNode(seg)
  if (reference) return reference

  switch (seg.kind) {
    case 'syntax': return span('syntax', seg.text)
    case 'link-text': return span('live-link-text', seg.text)
    case 'link-url': return span('live-link-url', seg.text)
    case 'bold-italic': {
      const el = document.createElement('strong')
      const em = document.createElement('em')
      em.textContent = seg.text
      el.appendChild(em)
      return el
    }
    case 'bold':
    case 'italic':
    case 'strikethrough':
    case 'highlight':
    case 'underline':
    case 'superscript':
    case 'subscript':
    case 'keyboard':
    case 'small':
    case 'code': {
      const el = createMarkElement(seg.kind, seg.color)
      if (seg.token) el.className = `live-tok-${seg.token}`
      el.textContent = seg.text
      return el
    }
    default:
      return document.createTextNode(seg.text)
  }
}

export function createSegmentNode(seg: LiveSegment): Node {
  return wrapMarks(createBareSegmentNode(seg), seg)
}

/** El `div` de una línea con las clases de su bloque, todavía sin contenido. */
export function createLineElement(line: LiveLine, index: number): HTMLElement {
  const div = document.createElement('div')
  div.className = 'live-line'
  div.dataset.line = String(index)

  switch (line.blockType) {
    case 'heading': div.classList.add(`live-h${line.blockLevel}`); break
    case 'blockquote': div.classList.add('live-blockquote'); break
    case 'code-block-open':
    case 'code-block-close': div.classList.add('live-code-fence'); break
    case 'code-block-line': div.classList.add('live-code-line'); break
    case 'horizontal-rule': div.classList.add('live-hr'); break
    case 'unordered-list': div.classList.add('live-ul'); break
    case 'ordered-list': div.classList.add('live-ol'); break
  }
  return div
}

export function renderLineElement(line: LiveLine, index: number, nodeFactory?: (seg: LiveSegment) => Node): HTMLElement {
  const div = createLineElement(line, index)

  if (line.segments.length === 0) {
    // Una línea con solo espacios los enseña: el cursor tiene que poder andar por ellos.
    div.appendChild(line.raw ? document.createTextNode(line.raw) : document.createElement('br'))
    return div
  }

  const create = nodeFactory ?? createSegmentNode
  for (const seg of line.segments) div.appendChild(create(seg))
  return div
}
