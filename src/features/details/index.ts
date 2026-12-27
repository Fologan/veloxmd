// =============================================================================
// Desplegables (`<details>`) — se pliegan y se abren con su flecha, también
// anidados. Mientras el cursor está en sus etiquetas se ven como texto; con el
// cursor en su contenido, el desplegable se queda abierto.
// =============================================================================

import type { LiveLine } from '../../types.js'

export const DETAILS_HIDDEN = 'live-details-hidden'
const DETAILS_CONTENT = 'live-details-content'
const TOGGLE = 'live-details-toggle'

export interface DetailsBlock {
  open: number
  summary: number
  close: number
}

/** Los desplegables completos, de fuera adentro. */
export function findDetails(parsed: readonly Pick<LiveLine, 'blockType'>[]): DetailsBlock[] {
  const blocks: DetailsBlock[] = []
  const stack: Array<{ open: number; summary: number }> = []
  parsed.forEach(({ blockType }, line) => {
    const top = stack[stack.length - 1]
    if (blockType === 'details-open') stack.push({ open: line, summary: -1 })
    else if (blockType === 'details-summary' && top && top.summary < 0) top.summary = line
    else if (blockType === 'details-close' && stack.pop() && top.summary >= 0) blocks.push({ ...top, close: line })
  })
  return blocks.sort((a, b) => a.open - b.open)
}

/** El desplegable al que pertenece una de sus etiquetas, `[inicio, fin)`; si le falta alguna, solo la línea. */
export function detailsRange(parsed: readonly Pick<LiveLine, 'blockType'>[], line: number): [number, number] {
  const type = parsed[line].blockType
  let start = line
  for (let depth = type === 'details-open' ? 0 : 1; depth > 0;) {
    if (--start < 0) return [line, line + 1]
    if (parsed[start].blockType === 'details-open') depth--
    else if (parsed[start].blockType === 'details-close') depth++
  }
  let end = start
  for (let depth = 1; depth > 0;) {
    if (++end >= parsed.length) return [line, line + 1]
    if (parsed[end].blockType === 'details-close') depth--
    else if (parsed[end].blockType === 'details-open') depth++
  }
  return [start, end + 1]
}

export class DetailsFolds {
  private blocks: DetailsBlock[] = []
  private elements: readonly HTMLElement[] = []
  private expanded = new Set<number>()
  private painted = new Set<HTMLElement>()

  /** Relee los desplegables de la nota y los pinta. */
  update(parsed: readonly LiveLine[], elements: readonly HTMLElement[]): void {
    this.blocks = findDetails(parsed)
    this.elements = elements
    this.paint()
  }

  /** Cambió la línea con el cursor. */
  paint(): void {
    const { elements } = this
    if (this.blocks.length === 0 && this.painted.size === 0) return
    const focused = (from: number, to: number) => {
      for (let line = from; line <= to; line++) if (elements[line]?.classList.contains('focused')) return true
      return false
    }
    const hidden = new Set<HTMLElement>()
    const content = new Set<HTMLElement>()
    const summaries = new Set<HTMLElement>()
    for (const block of this.blocks) {
      if (focused(block.open, block.summary) || focused(block.close, block.close)) continue
      if (focused(block.summary + 1, block.close - 1)) this.expanded.add(block.open)
      const expanded = this.expanded.has(block.open)
      hidden.add(elements[block.open])
      for (let line = block.summary + 1; line < block.close; line++) {
        content.add(elements[line])
        if (!expanded) hidden.add(elements[line])
      }
      if (!expanded) hidden.add(elements[block.close])
      summaries.add(elements[block.summary])
      this.paintToggle(elements[block.summary], expanded)
    }
    const next = new Set([...hidden, ...content, ...summaries])
    for (const element of new Set([...this.painted, ...next])) {
      element.classList.toggle(DETAILS_HIDDEN, hidden.has(element))
      element.classList.toggle(DETAILS_CONTENT, content.has(element))
      if (!summaries.has(element)) element.querySelector(`:scope > .${TOGGLE}`)?.remove()
    }
    this.painted = next
  }

  /** Abre los desplegables que tapan `line`. */
  reveal(line: number): void {
    for (const block of this.blocks) if (block.open <= line && line <= block.close) this.expanded.add(block.open)
    this.paint()
  }

  /** Las líneas a partir de `from` se movieron `shift` líneas. */
  shift(from: number, shift: number): void {
    this.expanded = new Set([...this.expanded].map((line) => (line >= from ? line + shift : line)))
  }

  reset(): void {
    this.expanded.clear()
  }

  private paintToggle(summary: HTMLElement, expanded: boolean): void {
    let toggle = summary.querySelector<HTMLElement>(`:scope > .${TOGGLE}`)
    if (!toggle) {
      toggle = document.createElement('span')
      toggle.contentEditable = 'false'
      toggle.className = TOGGLE
      toggle.addEventListener('mousedown', (event) => {
        event.preventDefault()
        event.stopPropagation()
      })
      toggle.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        const block = this.blocks.find((entry) => this.elements[entry.summary] === summary)
        if (!block) return
        if (!this.expanded.delete(block.open)) this.expanded.add(block.open)
        this.paint()
      })
      summary.prepend(toggle)
    }
    const arrow = expanded ? '▼ ' : '▶ '
    if (toggle.textContent !== arrow) toggle.textContent = arrow
  }
}
