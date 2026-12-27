// =============================================================================
// Contador de palabras y caracteres (como el de Obsidian):
// - el frontmatter no cuenta;
// - un número con sus separadores (`1.234,5`) es una palabra;
// - letras con guiones y apóstrofos forman una palabra (`e-mail`, `don't`);
// - en chino y japonés cada carácter cuenta como una palabra;
// - los caracteres son el largo del texto sin el frontmatter;
// - los datos de las imágenes que van dentro de la nota no cuentan.
// =============================================================================

import { withoutEmbedded } from '../images/payload.js'

export interface TextStats {
  words: number
  characters: number
}

const CJK = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}'
const WORDS = new RegExp(`\\d+(?:[.,]\\d+)*|[${CJK}]|(?:(?![${CJK}])[\\p{L}\\p{M}'’-])+`, 'gu')
const HAS_LETTER = /[\p{L}\p{M}]/u

/** El texto sin su frontmatter (`---` … `---` al principio). */
export function withoutFrontmatter(text: string): string {
  if (!/^---[ \t]*\r?\n/.test(text)) return text
  const close = /\r?\n(---|\.\.\.)[ \t]*(\r?\n|$)/.exec(text)
  return close ? text.slice(close.index + close[0].length) : text
}

export function countWords(text: string): number {
  let count = 0
  for (const match of text.matchAll(WORDS)) {
    if (/^\d/.test(match[0]) || HAS_LETTER.test(match[0])) count++
  }
  return count
}

/** Palabras y caracteres de una nota entera (sin frontmatter) o de una selección. */
export function textStats(text: string, options: { selection?: boolean } = {}): TextStats {
  const body = withoutEmbedded(options.selection ? text : withoutFrontmatter(text))
  return { words: countWords(body), characters: body.length }
}
