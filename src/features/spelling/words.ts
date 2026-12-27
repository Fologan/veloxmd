// =============================================================================
// Palabras revisables de un documento Markdown — puro, sin DOM.
//
// Se saltan las zonas que no son prosa: bloques de código, frontmatter, código
// en línea, URLs, destinos de enlaces, etiquetas HTML, #tags, notas al pie y
// palabras pegadas a cifras, `_`, `@` o barras (identificadores, correos, rutas).
// =============================================================================

import { proseRanges } from '../images/payload.js'

export interface SpellWord {
  /** Línea (desde 0). */
  line: number
  /** Columna de inicio y fin dentro de la línea (UTF-16). */
  from: number
  to: number
  word: string
}

const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu
const GLUE = /[\d_@/\\]/
const INLINE_SKIPS = [
  /`+[^`]*`+/g, // código en línea
  /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, // URLs con esquema
  /\bwww\.\S+/gi,
  /\S+@\S+/g, // correos
  /[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/gu, // dominios y archivos (dominio.com, nota.md)
  /\]\([^)]*\)/g, // destino de [texto](destino)
  /\]\[[^\]\n]*\]/g, // etiqueta de [texto][etiqueta]
  /<[^>\n]+>/g, // etiquetas HTML y autoenlaces
  /\[\[[^\]|]*/g, // destino de [[wikilink]] (el texto tras | sí se revisa)
  /(^|[\s(])#[^\s#]+/g, // #tags
  /\[\^[^\]\s]+\]:?/g, // notas al pie
  /\$[^$\n]+\$/g, // math en línea
]

/** Líneas que no son prosa: frontmatter y bloques de código con vallas. */
export function skippedLines(lines: string[]): Set<number> {
  const skipped = new Set<number>()
  let start = 0
  if (lines[0]?.trimEnd() === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (/^(---|\.\.\.)\s*$/.test(lines[i])) {
        for (let j = 0; j <= i; j++) skipped.add(j)
        start = i + 1
        break
      }
    }
  }
  let fence: string | null = null
  for (let i = start; i < lines.length; i++) {
    const match = /^\s{0,3}(`{3,}|~{3,}|\$\$)/.exec(lines[i])
    if (fence === null) {
      if (match) {
        fence = match[1][0] === '$' ? '$$' : match[1][0]
        skipped.add(i)
      } else if (/^( {4}|\t)/.test(lines[i]) && (i === 0 || lines[i - 1].trim() === '' || skipped.has(i - 1))) {
        // Bloque de código sangrado.
        skipped.add(i)
      }
      continue
    }
    skipped.add(i)
    if (match && (fence === '$$' ? match[1] === '$$' : match[1][0] === fence)) fence = null
  }
  return skipped
}

/** Palabras revisables de una línea de prosa. Los datos de una imagen incrustada no se leen. */
export function lineWords(text: string, line: number): SpellWord[] {
  const prose = proseRanges(text)
  if (!prose) return wordsIn(text, line, 0)
  return prose.flatMap(({ from, to }) => wordsIn(text.slice(from, to), line, from))
}

/** Palabras revisables de `text`, que empieza en la columna `offset` de su línea. */
function wordsIn(text: string, line: number, offset: number): SpellWord[] {
  const skips: Array<[number, number]> = []
  for (const pattern of INLINE_SKIPS) {
    pattern.lastIndex = 0
    for (const match of text.matchAll(pattern)) {
      const index = match.index ?? 0
      skips.push([index, index + match[0].length])
    }
  }
  const out: SpellWord[] = []
  for (const match of text.matchAll(WORD)) {
    const word = match[0]
    const from = match.index ?? 0
    const to = from + word.length
    if (word.length < 2) continue
    if (GLUE.test(text[from - 1] ?? '') || GLUE.test(text[to] ?? '')) continue
    if (skips.some(([a, b]) => from < b && to > a)) continue
    out.push({ line, from: from + offset, to: to + offset, word })
  }
  return out
}

/** Todas las palabras revisables del documento (hasta `maxLines` líneas). */
export function documentWords(lines: string[], maxLines = 5000): SpellWord[] {
  const skipped = skippedLines(lines)
  const out: SpellWord[] = []
  const limit = Math.min(lines.length, maxLines)
  for (let i = 0; i < limit; i++) {
    if (skipped.has(i)) continue
    out.push(...lineWords(lines[i], i))
  }
  return out
}
