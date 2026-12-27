// =============================================================================
// Coincidencias de la selección (highlightSelectionMatches de CodeMirror).
//
// Como CodeMirror por defecto: solo cuando lo seleccionado es una palabra
// completa en una línea (con el cursor solo, sin selección, no se marca nada).
// Se buscan las demás apariciones como palabra completa, distinguiendo
// mayúsculas, hasta MAX_SELECTION_MATCHES; la propia selección no se incluye.
// =============================================================================

import type { TextSpan } from './dom.js'
import type { ComfortSelection } from './types.js'

export const SELECTION_MATCH_HIGHLIGHT = 'veloxmd-selection-match'
export const MAX_SELECTION_MATCHES = 1000

const WORD_CHAR = /[\p{L}\p{N}\p{M}_]/u

const isWordChar = (char: string | undefined) => char !== undefined && char !== '' && WORD_CHAR.test(char)

/** La palabra seleccionada (si la selección es exactamente una palabra), o `null`. */
export function selectedWord(lines: string[], selection: ComfortSelection | null): TextSpan & { word: string } | null {
  if (!selection) return null
  const { anchor, head } = selection
  if (anchor.line !== head.line || anchor.offset === head.offset) return null
  const text = lines[head.line]
  if (text === undefined) return null
  const from = Math.min(anchor.offset, head.offset)
  const to = Math.max(anchor.offset, head.offset)
  if (from < 0 || to > text.length) return null
  const word = text.slice(from, to)
  if (![...word].every((char) => isWordChar(char))) return null
  if (isWordChar(text[from - 1]) || isWordChar(text[to])) return null
  return { line: head.line, from, to, word }
}

/** Las otras apariciones de la palabra seleccionada como palabra completa. */
export function findSelectionMatches(lines: string[], selection: ComfortSelection | null, limit = MAX_SELECTION_MATCHES): TextSpan[] {
  const selected = selectedWord(lines, selection)
  if (!selected) return []
  const { word } = selected
  const out: TextSpan[] = []
  for (let line = 0; line < lines.length && out.length < limit; line++) {
    const text = lines[line]
    for (let at = text.indexOf(word); at !== -1 && out.length < limit; at = text.indexOf(word, at + 1)) {
      const to = at + word.length
      if (isWordChar(text[at - 1]) || isWordChar(text[to])) continue
      if (line === selected.line && at === selected.from) continue
      out.push({ line, from: at, to })
    }
  }
  return out
}
