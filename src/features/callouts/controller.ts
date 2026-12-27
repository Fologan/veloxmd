// =============================================================================
// Avisos plegables (`> [!tip]-`): qué cuerpo se ve. Lo comparten el editor y el
// visor; el texto no se toca, solo se tapan sus líneas.
// =============================================================================

import type { LiveLine } from '../../types.js'

export const CALLOUT_HIDDEN = 'live-callout-hidden'
export const CALLOUT_FOLDED = 'live-callout-folded'

interface FoldableCallout {
  start: number
  /** Última línea, incluida. */
  end: number
  foldedByDefault: boolean
}

export class CalloutFolds {
  private blocks: FoldableCallout[] = []
  /** Avisos que no están como dice su `+` o su `-`, por la línea de su título. */
  private flipped = new Set<number>()

  /** Relee los avisos de la nota y los pinta. */
  update(parsed: readonly LiveLine[], elements: ArrayLike<HTMLElement | undefined>): void {
    this.blocks = []
    for (let line = 0; line < parsed.length; line++) {
      const callout = parsed[line].callout
      if (callout?.role !== 'title' || !callout.fold) continue
      let end = line
      while (parsed[end + 1]?.callout?.role === 'body') end++
      this.blocks.push({ start: line, end, foldedByDefault: callout.fold === '-' })
      line = end
    }
    this.paint(elements)
  }

  /** Con el cursor dentro, el aviso se ve entero. */
  paint(elements: ArrayLike<HTMLElement | undefined>): void {
    for (const block of this.blocks) {
      let focused = false
      for (let line = block.start; line <= block.end && !focused; line++) focused = elements[line]?.classList.contains('focused') ?? false
      const folded = !focused && this.isFolded(block)
      const title = elements[block.start]
      if (title?.classList.contains(CALLOUT_FOLDED) !== folded) title?.classList.toggle(CALLOUT_FOLDED, folded)
      for (let line = block.start + 1; line <= block.end; line++) {
        const el = elements[line]
        if (el && el.classList.contains(CALLOUT_HIDDEN) !== folded) el.classList.toggle(CALLOUT_HIDDEN, folded)
      }
    }
  }

  private isFolded(block: FoldableCallout): boolean {
    return block.foldedByDefault !== this.flipped.has(block.start)
  }

  toggle(title: number): boolean {
    if (!this.blocks.some((block) => block.start === title)) return false
    if (!this.flipped.delete(title)) this.flipped.add(title)
    return true
  }

  /** Despliega el aviso que tapa la línea. */
  reveal(line: number): void {
    const block = this.blocks.find((entry) => entry.start <= line && line <= entry.end)
    if (block && this.isFolded(block)) this.toggle(block.start)
  }

  /** Se añadieron o quitaron líneas antes de `from`. */
  shift(from: number, shift: number): void {
    if (this.flipped.size > 0) this.flipped = new Set([...this.flipped].map((line) => (line >= from ? line + shift : line)))
  }

  reset(): void {
    this.flipped.clear()
  }
}
