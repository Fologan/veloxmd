// =============================================================================
// Segmentos ya analizados. En cada tecla se analiza la nota entera y casi todo
// el texto es el de antes: se reutiliza lo hecho. Quien los recibe no los toca.
// =============================================================================

import { parseInline } from './inline-engine.js'
import { targetStamp } from './reference-definitions.js'
import type { LiveSegment } from './types.js'

const LIMIT = 20000
const NONE: ReadonlyMap<string, string> = new Map()

let paragraphs = new Map<string, LiveSegment[][]>()
let references: ReadonlyMap<string, string> = NONE
let referencesKey = ''

/** Enlaces definidos en la nota que se analiza a continuación: etiqueta (en minúsculas) → destino. */
export function useReferences(next: ReadonlyMap<string, string>): void {
  if (next === references) return
  // Una imagen por referencia se dibuja con su destino: si cambia, lo analizado ya no vale.
  const key = next.size === 0 ? '' : [...next].map(([label, target]) => `${label}\u0000${targetStamp(target)}`).sort().join('\n')
  if (key === referencesKey) {
    references = next
    return
  }
  references = next
  referencesKey = key
  paragraphs = new Map()
}

/** Segmentos de cada línea de un párrafo: un formato puede empezar en una y acabar en otra. */
export function paragraphSegments(text: string): LiveSegment[][] {
  let lines = paragraphs.get(text)
  if (!lines) {
    lines = splitLines(parseInline(text, { references }))
    if (paragraphs.size >= LIMIT) paragraphs.clear()
    paragraphs.set(text, lines)
  }
  return lines
}

export function inlineSegments(text: string): LiveSegment[] {
  return paragraphSegments(text)[0]
}

const HIDDEN: ReadonlySet<LiveSegment['kind']> = new Set(['syntax', 'callout-type', 'link-url', 'link-title', 'ref-link-label', 'image-url', 'comment'] as const)

/** Lo que se lee de un texto Markdown una vez dibujado. */
export function visibleText(markdown: string): string {
  return inlineSegments(markdown)
    .filter((segment) => !HIDDEN.has(segment.kind) && !(segment.kind === 'reference-target' && segment.reference?.label))
    .map((segment) => segment.text)
    .join('')
}

function splitLines(segments: LiveSegment[]): LiveSegment[][] {
  const lines: LiveSegment[][] = [[]]
  for (const segment of segments) {
    if (!segment.text.includes('\n')) {
      lines[lines.length - 1].push(segment)
      continue
    }
    segment.text.split('\n').forEach((text, index) => {
      if (index > 0) lines.push([])
      if (text) lines[lines.length - 1].push({ ...segment, text })
    })
  }
  return lines
}
