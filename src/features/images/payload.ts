// =============================================================================
// Datos dentro del texto: `data:image/png;base64,…`. Una imagen que va dentro
// de la nota son megas de letras que nadie lee: aquí se dice dónde están, para
// que el dibujado los pliegue y la búsqueda, la ortografía y el contador de
// palabras pasen de largo. Puro y sin dependencias.
// =============================================================================

export interface PayloadRange {
  from: number
  to: number
}

/** Unos datos más cortos que esto se dejan a la vista: caben en una línea. */
export const PAYLOAD_MIN = 256

/** Con lo que empiezan unos datos. */
export const DATA_SCHEME = 'data:'
/** Lo que separa su tipo de sus letras. */
export const BASE64_MARKER = ';base64,'
/**
 * Lo que nunca forma parte de unos datos: ahí acaban. Los espacios van uno a
 * uno y no como `\s`: sobre megas de texto que no cabe en Latin-1 (una nota con
 * una raya o un emoji), `\s` es cientos de veces más lento.
 */
const PAYLOAD_END = /[ \t\n\r\f\v"'()<>[\]|]/g
const PAYLOAD_BREAK = /[ \t\n\r\f\v"'()<>[\]|]/
const NO_RANGES: readonly PayloadRange[] = []

export const isDataUrl = (target: string): boolean => target.startsWith(DATA_SCHEME)

/** Tramos de `text` que son datos incrustados (`data:…;base64,…`), en orden. */
export function payloadRanges(text: string): readonly PayloadRange[] {
  if (text.length < PAYLOAD_MIN) return NO_RANGES
  let marker = text.indexOf(BASE64_MARKER)
  if (marker === -1) return NO_RANGES
  const out: PayloadRange[] = []
  while (marker !== -1) {
    const from = text.lastIndexOf(DATA_SCHEME, marker)
    let to = marker + BASE64_MARKER.length
    // Entre `data:` y `;base64,` solo cabe el tipo (`image/png`).
    if (from !== -1 && marker - from <= 96 && !PAYLOAD_BREAK.test(text.slice(from, marker))) {
      PAYLOAD_END.lastIndex = to
      const end = PAYLOAD_END.exec(text)
      to = end ? end.index : text.length
      if (to - from >= PAYLOAD_MIN) out.push({ from, to })
    }
    marker = text.indexOf(BASE64_MARKER, to)
  }
  return out.length ? out : NO_RANGES
}

/** Los tramos de `text` que sí se leen; `null` si no lleva datos incrustados. */
export function readablePieces(text: string): PayloadRange[] | null {
  const ranges = payloadRanges(text)
  if (!ranges.length) return null
  const pieces: PayloadRange[] = []
  let at = 0
  for (const { from, to } of ranges) {
    if (from > at) pieces.push({ from: at, to: from })
    at = to
  }
  if (at < text.length) pieces.push({ from: at, to: text.length })
  return pieces
}

const DEFINITION_START = /^\s{0,3}\[[^\]^][^\]]*\]:\s*$/

/**
 * Los tramos de `text` que son prosa: sin los datos y, en la línea que solo los
 * define (`[etiqueta]: data:…`), sin su etiqueta. `null` si no lleva datos.
 */
export function proseRanges(text: string): PayloadRange[] | null {
  const pieces = readablePieces(text)
  if (pieces?.length && pieces[0].from === 0 && DEFINITION_START.test(text.slice(0, pieces[0].to))) pieces.shift()
  return pieces
}

/** El texto sin lo incrustado: ni los datos ni la línea que solo los define. */
export function withoutEmbedded(text: string): string {
  const ranges = payloadRanges(text)
  if (!ranges.length) return text
  let out = ''
  let at = 0
  for (const { from, to } of ranges) {
    const lineStart = text.lastIndexOf('\n', from - 1) + 1
    const whole = lineStart >= at && DEFINITION_START.test(text.slice(lineStart, from))
    out += text.slice(at, whole ? lineStart : from)
    at = to
    if (whole) {
      const lineEnd = text.indexOf('\n', to)
      at = lineEnd === -1 ? text.length : lineEnd + 1
    }
  }
  return out + text.slice(at)
}

/** La columna a la que salta el cursor si cae dentro de unos datos: su borde en el sentido de la marcha. */
export function payloadEdge(line: string, column: number, direction: -1 | 1): number {
  for (const { from, to } of payloadRanges(line)) {
    if (column > from && column < to) return direction < 0 ? from : to
  }
  return column
}

/** ¿Acaban unos datos justo en `column`? Lo que se escriba ahí se les pegaría. */
export function endsPayload(line: string, column: number): boolean {
  return payloadRanges(line).some(({ to }) => to === column)
}

/** ¿Seguiría `text` formando parte de unos datos si se escribe pegado a ellos? */
export const joinsPayload = (text: string): boolean => text !== '' && !PAYLOAD_BREAK.test(text[0])
