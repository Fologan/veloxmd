// =============================================================================
// Lo que hay bajo el clic en una línea — puro, sin DOM.
//
// Lo que hay bajo el clic, sin árbol sintáctico:
// enlaces internos y externos, URLs sueltas, tags, referencias de nota al pie,
// ids de bloque y, si no hay nada de eso, el encabezado de la línea. Dentro de
// código o math en línea no hay nada que pulsar.
// =============================================================================

export type TokenType = 'wikilink' | 'link' | 'url' | 'tag' | 'footnote' | 'heading' | 'blockid'

export interface TextRange {
  from: number
  to: number
}

export interface LineToken extends TextRange {
  type: TokenType
  /** Lo que se ve: alias o destino del wikilink, texto del enlace, la URL, `#tag`, id… */
  text: string
  /** Adónde lleva (wikilink, link y url). */
  target?: string
  /** Tramo que selecciona «Editar enlace» / «Editar tag». */
  edit: TextRange
}

const WIKILINK = /!?\[\[([^\[\]\n]*?)\]\]/g
const LINK = /!?\[((?:\\.|[^\[\]\\]|\[[^\[\]]*\])*)\]\((<[^<>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(\s+(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s*\)/g
const AUTOLINK = /<([a-z][a-z0-9+.-]*:[^\s<>]*)>/gi
const BARE_URL = /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.)[^\s<>]*[^\s<>.,;:!?'")\]*_~]/gi
const FOOTNOTE = /\[\^([^\]\s]+)\](?!:)/g
const TAG = /(^|[\s(])#([^\s#!"$%&'()*+,.:;<=>?@^`{|}~[\]\\]+)/gu
const BLOCK_ID = /(^|\s)\^([A-Za-z0-9-]+)\s*$/
const HEADING = /^(\s*(?:>\s*)*)(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/

export const isExternalUrl = (href: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('www.')

/** URL abrible: `www.` gana `https://`. */
export const normalizeUrl = (href: string): string => (href.startsWith('www.') ? `https://${href}` : href)

/** Tramos de código y math en línea (con sus marcas). */
export function codeRanges(line: string): TextRange[] {
  const out: TextRange[] = []
  let i = 0
  while (i < line.length) {
    const ch = line[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '`') {
      let run = 1
      while (line[i + run] === '`') run++
      const fence = '`'.repeat(run)
      let j = line.indexOf(fence, i + run)
      while (j !== -1 && line[j + run] === '`') {
        let k = j
        while (line[k] === '`') k++
        j = line.indexOf(fence, k)
      }
      if (j === -1) {
        i += run
        continue
      }
      out.push({ from: i, to: j + run })
      i = j + run
      continue
    }
    if (ch === '$' && line[i + 1] !== '$' && line[i + 1] !== undefined && !/\s/.test(line[i + 1])) {
      const j = line.indexOf('$', i + 1)
      if (j !== -1 && !/\s/.test(line[j - 1])) {
        out.push({ from: i, to: j + 1 })
        i = j + 1
        continue
      }
    }
    i++
  }
  return out
}

const contains = (range: TextRange, column: number) => range.from <= column && column <= range.to
const overlaps = (a: TextRange, b: TextRange) => a.from < b.to && b.from < a.to

function* matches(pattern: RegExp, line: string, code: TextRange[]): Generator<RegExpMatchArray & { index: number }> {
  pattern.lastIndex = 0
  for (const match of line.matchAll(pattern)) {
    const range = { from: match.index ?? 0, to: (match.index ?? 0) + match[0].length }
    if (code.some((zone) => overlaps(zone, range))) continue
    yield match as RegExpMatchArray & { index: number }
  }
}

function decode(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function wikilinkAt(line: string, column: number, code: TextRange[]): LineToken | null {
  for (const match of matches(WIKILINK, line, code)) {
    const from = match.index
    const to = from + match[0].length
    if (!contains({ from, to }, column)) continue
    const open = match[0].startsWith('!') ? 3 : 2
    const inner = match[1]
    const bar = inner.indexOf('|')
    const target = (bar === -1 ? inner : inner.slice(0, bar)).replace(/\\$/, '').trim()
    const alias = bar === -1 ? '' : inner.slice(bar + 1).trim()
    return { type: 'wikilink', from, to, text: alias || target, target, edit: { from: from + open, to: to - 2 } }
  }
  return null
}

function linkAt(line: string, column: number, code: TextRange[]): LineToken | null {
  for (const match of matches(LINK, line, code)) {
    const from = match.index
    const to = from + match[0].length
    if (!contains({ from, to }, column)) continue
    const label = match[1]
    const rawUrl = match[2]
    const urlFrom = from + match[0].indexOf('](') + 2
    const angled = rawUrl.startsWith('<')
    const url = angled ? rawUrl.slice(1, -1) : rawUrl
    const edit = angled ? { from: urlFrom + 1, to: urlFrom + rawUrl.length - 1 } : { from: urlFrom, to: urlFrom + rawUrl.length }
    const target = isExternalUrl(url) ? normalizeUrl(url) : decode(url)
    return { type: 'link', from, to, text: label, target, edit }
  }
  return null
}

function urlAt(line: string, column: number, code: TextRange[]): LineToken | null {
  for (const match of matches(AUTOLINK, line, code)) {
    const from = match.index
    const to = from + match[0].length
    if (!contains({ from, to }, column)) continue
    return { type: 'url', from, to, text: match[1], target: normalizeUrl(match[1]), edit: { from: from + 1, to: to - 1 } }
  }
  for (const match of matches(BARE_URL, line, code)) {
    const from = match.index
    const to = from + match[0].length
    if (!contains({ from, to }, column)) continue
    return { type: 'url', from, to, text: match[0], target: normalizeUrl(match[0]), edit: { from, to } }
  }
  return null
}

function footnoteAt(line: string, column: number, code: TextRange[]): LineToken | null {
  for (const match of matches(FOOTNOTE, line, code)) {
    const from = match.index
    const to = from + match[0].length
    if (contains({ from, to }, column)) return { type: 'footnote', from, to, text: match[1], edit: { from: from + 2, to: to - 1 } }
  }
  return null
}

function blockIdAt(line: string, column: number): LineToken | null {
  const block = BLOCK_ID.exec(line)
  if (!block) return null
  const from = block.index + block[1].length
  const to = from + 1 + block[2].length
  return contains({ from, to }, column) ? { type: 'blockid', from, to, text: block[2], edit: { from: from + 1, to } } : null
}

function tagAt(line: string, column: number, code: TextRange[]): LineToken | null {
  const heading = HEADING.exec(line)
  if (heading && column <= heading[1].length + heading[2].length) return null
  for (const match of matches(TAG, line, code)) {
    if (/^\d+$/.test(match[2])) continue
    const from = match.index + match[1].length
    const to = from + 1 + match[2].length
    if (heading && from === heading[1].length) continue
    if (contains({ from, to }, column)) return { type: 'tag', from, to, text: `#${match[2]}`, edit: { from: from + 1, to } }
  }
  return null
}

/** Encabezado ATX de la línea (también dentro de una cita), o `null`. */
export function headingOf(line: string): { level: number; title: string; edit: TextRange } | null {
  const match = HEADING.exec(line)
  if (!match) return null
  const title = match[3] ?? ''
  const start = title ? line.indexOf(title, match[1].length + match[2].length) : match[0].length
  return { level: match[2].length, title, edit: { from: start, to: start + title.length } }
}

/** Lo que se puede pulsar en `column` de `line`, o `null`. */
export function tokenAt(line: string, column: number): LineToken | null {
  const code = codeRanges(line)
  if (code.some((zone) => zone.from < column && column < zone.to)) return null
  const token =
    wikilinkAt(line, column, code) ??
    linkAt(line, column, code) ??
    urlAt(line, column, code) ??
    footnoteAt(line, column, code) ??
    blockIdAt(line, column) ??
    tagAt(line, column, code)
  if (token) return token
  const heading = headingOf(line)
  if (!heading) return null
  return { type: 'heading', from: 0, to: line.length, text: heading.title, edit: heading.edit }
}
