// =============================================================================
// Comandos puros de una imagen (`TextState → TextEdit | null`), como Obsidian
// 1.15: cambiar su ancho, borrarla y seleccionar su ruta o su texto
// alternativo para editarlos. `at` es cualquier offset plano dentro de la
// imagen (o justo tras ella).
// =============================================================================

import type { TextEdit, TextState } from '../typing/types.js'
import { imageAt, SIZE_TEXT, steppedWidth, widthChange, type ImageRef } from './size.js'

/** Imagen en offsets planos del documento. */
export interface LocatedImage {
  image: ImageRef
  /** Texto de la línea y offset plano de su inicio. */
  line: string
  lineStart: number
  from: number
  to: number
}

/** La imagen del documento en el offset plano `at`, o `null`. */
export function locateImage(doc: string, at: number): LocatedImage | null {
  if (at < 0 || at > doc.length) return null
  const lineStart = doc.lastIndexOf('\n', at - 1) + 1
  const end = doc.indexOf('\n', at)
  const line = doc.slice(lineStart, end === -1 ? doc.length : end)
  const image = imageAt(line, at - lineStart)
  return image ? { image, line, lineStart, from: lineStart + image.from, to: lineStart + image.to } : null
}

const caretAt = (offset: number): Pick<TextEdit, 'anchor' | 'head'> => ({ anchor: offset, head: offset })

/** Ancho `width` (`null`: sin tamaño); el cursor queda al inicio de la imagen. */
export function resizeImage(state: TextState, at: number, width: number | null): TextEdit | null {
  const located = locateImage(state.doc, at)
  if (!located) return null
  const change = widthChange(located.line, located.image, width)
  if (!change) return null
  return {
    changes: [{ from: located.lineStart + change.from, to: located.lineStart + change.to, insert: change.insert }],
    ...caretAt(located.from),
  }
}

/**
 * `+` (`1`) o `-` (`-1`): de 25 en 25 desde su ancho escrito o, si no tiene,
 * desde `renderedWidth` (el que se ve), sin pasar de `max`.
 */
export function stepImageWidth(state: TextState, at: number, direction: 1 | -1, renderedWidth = 0, max = Infinity): TextEdit | null {
  const located = locateImage(state.doc, at)
  if (!located) return null
  const current = located.image.width ?? renderedWidth
  return resizeImage(state, at, steppedWidth(current, direction, max))
}

/** Quita el tamaño. */
export function resetImageWidth(state: TextState, at: number): TextEdit | null {
  return resizeImage(state, at, null)
}

/** Borra la imagen; el cursor queda donde estaba. */
export function deleteImage(state: TextState, at: number): TextEdit | null {
  const located = locateImage(state.doc, at)
  if (!located) return null
  return { changes: [{ from: located.from, to: located.to, insert: '' }], ...caretAt(located.from) }
}

/** Selecciona la ruta de la imagen. */
export function selectImageSource(state: TextState, at: number): TextEdit | null {
  const located = locateImage(state.doc, at)
  if (!located) return null
  const { srcRange } = located.image
  return { changes: [], anchor: located.lineStart + srcRange.from, head: located.lineStart + srcRange.to }
}

/**
 * Selecciona el texto alternativo. Si no tiene y hace falta un separador para
 * no escribir dentro de la ruta o del tamaño, lo inserta y deja el cursor
 * listo para teclear (`![[a.png]]` → `![[a.png|▮]]`, `![[a.png|300]]` →
 * `![[a.png|▮|300]]`, `![300](u)` → `![▮|300](u)`).
 */
export function selectImageAlt(state: TextState, at: number): TextEdit | null {
  const located = locateImage(state.doc, at)
  if (!located) return null
  const { image, line, lineStart } = located
  const altFrom = lineStart + image.altRange.from
  const altTo = lineStart + image.altRange.to
  const label = line.slice(image.labelRange.from, image.labelRange.to)
  const onlySize = image.width !== null && SIZE_TEXT.test(label)
  const noLabel = image.kind === 'wikilink' && image.labelRange.from === image.srcRange.to
  if (noLabel) return { changes: [{ from: altFrom, to: altFrom, insert: '|' }], ...caretAt(altFrom + 1) }
  if (onlySize) return { changes: [{ from: altFrom, to: altFrom, insert: '|' }], ...caretAt(altFrom) }
  return { changes: [], anchor: altFrom, head: altTo }
}
