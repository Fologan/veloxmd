// =============================================================================
// Búsqueda pura sobre las líneas del modelo.
//
// - Cada coincidencia vive dentro de una línea: `^` y `$` anclan por línea.
// - Las coincidencias vacías (`x*`, `^`) se saltan: no hay nada que seleccionar.
// - "Palabra completa" se comprueba a mano con letras y números Unicode, así
//   funciona igual con texto literal y con regex, y entiende tildes y eñes.
// =============================================================================

export interface SearchOptions {
  caseSensitive: boolean
  wholeWord: boolean
  regex: boolean
}

export interface SearchMatch {
  line: number
  from: number
  to: number
}

export const DEFAULT_SEARCH_OPTIONS: SearchOptions = { caseSensitive: false, wholeWord: false, regex: false }

const WORD_CHAR = /[\p{L}\p{N}\p{M}_]/u

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/** La regex de búsqueda; `null` si la consulta está vacía o no es una regex válida. */
export function compileQuery(query: string, options: SearchOptions): RegExp | null {
  if (!query) return null
  const flags = options.caseSensitive ? 'g' : 'gi'
  if (!options.regex) return new RegExp(escapeRegExp(query), `${flags}u`)
  for (const unicode of ['u', '']) {
    try {
      return new RegExp(query, flags + unicode)
    } catch {
      // Sin `u` se aceptan escapes laxos como `\-`.
    }
  }
  return null
}

export function isValidQuery(query: string, options: SearchOptions): boolean {
  return !query || compileQuery(query, options) !== null
}

function isWordAt(text: string, index: number): boolean {
  if (index < 0 || index >= text.length) return false
  const code = text.codePointAt(index) ?? 0
  const low = code >= 0xdc00 && code <= 0xdfff && index > 0
  return WORD_CHAR.test(String.fromCodePoint(low ? (text.codePointAt(index - 1) ?? code) : code))
}

function isWholeWord(text: string, from: number, to: number): boolean {
  return !isWordAt(text, from - 1) && !isWordAt(text, to)
}

function lineMatches(text: string, line: number, pattern: RegExp, wholeWord: boolean, out: SearchMatch[], limit: number): void {
  pattern.lastIndex = 0
  while (out.length < limit) {
    const found = pattern.exec(text)
    if (!found) return
    const from = found.index
    const to = from + found[0].length
    if (to === from || (wholeWord && !isWholeWord(text, from, to))) {
      pattern.lastIndex = from + 1
      if (pattern.lastIndex > text.length) return
      continue
    }
    out.push({ line, from, to })
    pattern.lastIndex = to
  }
}

/** Todas las coincidencias, en orden de documento (como mucho `limit`). */
export function findMatches(
  lines: readonly string[],
  query: string,
  options: SearchOptions = DEFAULT_SEARCH_OPTIONS,
  limit = Infinity,
): SearchMatch[] {
  const pattern = compileQuery(query, options)
  const out: SearchMatch[] = []
  if (!pattern) return out
  for (let line = 0; line < lines.length && out.length < limit; line++) {
    lineMatches(lines[line], line, pattern, options.wholeWord, out, limit)
  }
  return out
}

/** Expande `$&`, `$1`…`$99`, `$<nombre>`, `` $` ``, `$'` y `$$` como `String.replace`. */
export function expandReplacement(template: string, found: RegExpExecArray): string {
  const input = found.input
  const start = found.index
  const end = start + found[0].length
  return template.replace(/\$(\$|&|`|'|\d{1,2}|<([^>]*)>)/g, (token, key: string, name: string | undefined) => {
    if (key === '$') return '$'
    if (key === '&') return found[0]
    if (key === '`') return input.slice(0, start)
    if (key === "'") return input.slice(end)
    if (name !== undefined) return found.groups ? (found.groups[name] ?? '') : token
    const groupCount = found.length - 1
    let index = Number(key)
    if (index >= 1 && index <= groupCount) return found[index] ?? ''
    if (key.length === 2) {
      index = Number(key[0])
      if (index >= 1 && index <= groupCount) return (found[index] ?? '') + key[1]
    }
    return token
  })
}

/** El texto que sustituye a `match`: literal, o con grupos si la búsqueda es regex. */
export function replacementFor(
  lines: readonly string[],
  match: SearchMatch,
  query: string,
  options: SearchOptions,
  template: string,
): string {
  if (!options.regex) return template
  const pattern = compileQuery(query, options)
  if (!pattern) return template
  const text = lines[match.line] ?? ''
  pattern.lastIndex = match.from
  let found = pattern.exec(text)
  while (found && found.index < match.from) found = pattern.exec(text)
  if (!found || found.index !== match.from || found.index + found[0].length !== match.to) return template
  return expandReplacement(template, found)
}
