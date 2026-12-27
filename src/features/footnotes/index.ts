// =============================================================================
// Notas al pie — cada llamada `[^1]` enseña al pasar por encima el texto de su
// nota, y se marca si nadie la ha definido.
// =============================================================================

import type { LiveLine } from '../../types.js'

const MISSING = 'is-missing'

/** El texto de cada nota al pie definida, por su nombre. */
export function footnoteTexts(parsed: readonly LiveLine[]): Map<string, string> {
  const notes = new Map<string, string>()
  for (const line of parsed) {
    if (line.blockType !== 'footnote-def') continue
    const at = line.segments.findIndex((segment) => segment.kind === 'footnote-label')
    if (at < 0) continue
    const id = line.segments[at].text.toLowerCase()
    const text = line.segments.slice(at + 1).filter((segment) => segment.kind !== 'syntax').map((segment) => segment.text).join('').trim()
    if (!notes.has(id)) notes.set(id, text)
  }
  return notes
}

export class FootnoteRefs {
  private key = ''

  constructor(private readonly missingLabel: string) {}

  /** Pone al día las llamadas de las líneas pintadas; si cambió alguna nota, las de todo el texto. */
  update(root: ParentNode, parsed: readonly LiveLine[], painted?: Iterable<HTMLElement>): void {
    const notes = footnoteTexts(parsed)
    const key = JSON.stringify([...notes])
    const places = painted && key === this.key ? painted : [root]
    this.key = key
    for (const place of places) {
      for (const ref of place.querySelectorAll<HTMLElement>('.live-footnote-ref')) {
        const text = notes.get((ref.dataset.footnote ?? '').toLowerCase())
        ref.classList.toggle(MISSING, text === undefined)
        ref.title = text ?? this.missingLabel
      }
    }
  }
}
