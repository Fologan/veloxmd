// =============================================================================
// Los bloques ```html de una nota, sin pasar por el analizador. Puro.
// =============================================================================

/** Las mismas vallas que reconoce `parse-block-plus.ts`. */
const FENCE = /^(\s*)(`{3,}|~{3,})\s*(.*?)\s*$/

/** Con una de estas palabras (```html código) el bloque se queda como código. */
const AS_CODE = /(?:^|\s)(?:code|c[oó]digo|source)(?:\s|$)/i

/** ¿Se dibuja un bloque con esta cabecera (`html`, `html título`…)? */
export const drawsAsPage = (info: string): boolean => /^html?(?:\s|$)/i.test(info) && !AS_CODE.test(info)

export interface HtmlFence {
  /** Línea de la valla que lo abre. */
  line: number
  code: string
}

/** El texto con otra cabecera en los bloques HTML que `next` quiera cambiar. */
export function mapHtmlFences(text: string, next: (info: string, code: string) => string | null | undefined): string {
  const lines = text.split('\n')
  for (const { line, code } of htmlFences(lines)) {
    const [, indent, mark, info] = FENCE.exec(lines[line])!
    const changed = next(info, code)
    if (typeof changed === 'string') lines[line] = `${indent}${mark}${changed}`
  }
  return lines.join('\n')
}

/** Los bloques HTML que se dibujan, en orden. Uno sin cerrar todavía no es un bloque. */
export function htmlFences(lines: readonly string[]): HtmlFence[] {
  const found: HtmlFence[] = []
  for (let i = 0; i < lines.length; i++) {
    const opening = FENCE.exec(lines[i])
    if (!opening || (opening[2][0] === '`' && opening[3].includes('`'))) continue
    const mark = opening[2]
    let end = i + 1
    for (; end < lines.length; end++) {
      const closing = FENCE.exec(lines[end])
      if (closing && !closing[3] && closing[2].startsWith(mark)) break
    }
    if (end >= lines.length) break
    if (drawsAsPage(opening[3])) found.push({ line: i, code: lines.slice(i + 1, end).join('\n') })
    i = end
  }
  return found
}
