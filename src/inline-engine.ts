// =============================================================================
// Analizador en línea — CommonMark + Obsidian, sin perder un solo carácter.
//
// Unir el texto de los segmentos da siempre el texto original: el editor cuenta
// con ello para poner el cursor. Los formatos se combinan: cada segmento tiene
// un `kind` (lo más interior) y, si lleva más formatos encima, `marks`.
//
// Precedencia, como CommonMark: escapes, código, HTML y enlaces mandan sobre
// las marcas de énfasis (`*`, `_`, `~~`, `==`), que se emparejan al final con el
// algoritmo de pilas de la norma. Así `5 * 3 * 2` y `mi_variable_larga` son
// texto, y `**a *b* c**` es negrita con cursiva dentro.
// =============================================================================

import { autolinkAt, bareUrlAt, closingBracket, codeSpanEnd, linkDestination } from './features/links/parse.js'
import { parseWikilinkInline } from './features/reference-syntax/parse.js'
import { referenceKey } from './reference-definitions.js'
import type { HighlightColor, InlineMark, LiveReferenceMeta, LiveSegment } from './types.js'

const CITATION_END = '\uE201'
const CITATION_PREFIX = '\uE200cite\uE202'

export const HIGHLIGHT_COLORS: Readonly<Record<string, HighlightColor>> = {
  '🔴': 'red',
  '🟠': 'orange',
  '🟡': 'yellow',
  '🟢': 'green',
  '🔵': 'blue',
  '🟣': 'purple',
}

/** El símbolo que abre un resaltado de cada color. */
export const COLOR_SYMBOLS = Object.fromEntries(
  Object.entries(HIGHLIGHT_COLORS).map(([symbol, color]) => [color, symbol]),
) as Readonly<Record<HighlightColor, string>>

/** A qué apunta una imagen por referencia: al destino que define su etiqueta. */
function imageReference(target: string | undefined, label: string): LiveReferenceMeta | undefined {
  return target === undefined ? undefined : { target, syntax: 'markdown-image', embed: true, ...(label ? { label } : {}) }
}

export interface InlineOptions {
  /** Solo lo básico: énfasis, código, tachado, enlaces e imágenes. */
  basic?: boolean
  /** Enlaces (`[ref]: destino`) definidos en la nota, por su etiqueta en minúsculas: hacen enlace a `[ref]` suelto e imagen a `![alt][ref]`. */
  references?: ReadonlyMap<string, string>
}

/** De fuera adentro: el orden en que se anidan al dibujar. */
const MARKS: readonly InlineMark[] = [
  'highlight', 'bold', 'italic', 'strikethrough', 'underline', 'superscript', 'subscript', 'keyboard', 'small', 'code',
]
const BIT = Object.fromEntries(MARKS.map((mark, index) => [mark, 1 << index])) as Record<InlineMark, number>

const HTML_MARK: Readonly<Record<string, InlineMark>> = {
  kbd: 'keyboard', mark: 'highlight', u: 'underline', ins: 'underline', sup: 'superscript', sub: 'subscript',
  b: 'bold', strong: 'bold', i: 'italic', em: 'italic', s: 'strikethrough', del: 'strikethrough', small: 'small',
}
const HTML_OPEN = /^<(kbd|mark|u|ins|sup|sub|b|strong|i|em|s|del|small)(?:\s[^<>]*)?>/i
const HTML_LONE = /^<\/?(?:kbd|mark|u|ins|br|sup|sub|b|strong|i|em|s|del|small|details|summary)(?:\s[^<>]*)?\/?>/i
const HTML_BREAK = /^<br\s*\/?>/i

const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/
const PUNCTUATION = /[\p{P}\p{S}]/u
const TAG = /^#([^\s#!"$%&'()*+,.:;<=>?@^`{|}~[\]\\]+)/u
const BLOCK_ID = /(^|\s)(\^[A-Za-z0-9-]+)[ \t]*$/
const BARE_URL_START = /[hHwW]/

interface Leaf {
  kind: LiveSegment['kind']
  reference?: LiveReferenceMeta
}

interface Delimiter {
  char: string
  /** Lo que queda sin emparejar: `[lo, hi)`. */
  lo: number
  hi: number
  size: number
  opens: boolean
  closes: boolean
  leaf: number
}

const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch)
const isPunctuation = (ch: string | undefined) => ch !== undefined && (ASCII_PUNCTUATION.test(ch) || PUNCTUATION.test(ch))

class InlineParser {
  /** A qué hoja pertenece cada carácter (0 = texto). */
  private readonly owner: Int32Array
  private readonly bits: Uint16Array
  private readonly leaves: Leaf[] = [{ kind: 'text' }]
  private readonly colors: Array<{ from: number; to: number; color: HighlightColor }> = []

  constructor(private readonly text: string, private readonly options: InlineOptions) {
    this.owner = new Int32Array(text.length)
    this.bits = new Uint16Array(text.length)
  }

  parse(): LiveSegment[] {
    this.scan(0, this.text.length, 0, false)
    if (!this.options.basic) this.lineEndings()
    return this.emit()
  }

  private leaf(kind: LiveSegment['kind'], reference?: LiveReferenceMeta): number {
    this.leaves.push(reference ? { kind, reference } : { kind })
    return this.leaves.length - 1
  }

  /** `[from, to)` es una pieza de este tipo. */
  private token(from: number, to: number, kind: LiveSegment['kind'], reference?: LiveReferenceMeta): number {
    this.owner.fill(this.leaf(kind, reference), from, to)
    return to
  }

  private mark(from: number, to: number, mark: InlineMark): void {
    const bit = BIT[mark]
    for (let i = from; i < to; i++) this.bits[i] |= bit
  }

  /** Analiza `[from, to)`; su texto corriente pertenece a la hoja `base`. */
  private scan(from: number, to: number, base: number, insideLink: boolean): void {
    const { text } = this
    const { basic } = this.options
    const delimiters: Delimiter[] = []
    if (base) this.owner.fill(base, from, to)
    let i = from
    while (i < to) {
      const ch = text[i]
      switch (ch) {
        case '\\':
          if (i + 1 < to && ASCII_PUNCTUATION.test(text[i + 1])) {
            this.token(i, i + 1, 'syntax')
            i += 2
            continue
          }
          break
        case '`': {
          const end = codeSpanEnd(text, i)
          let size = 1
          while (text[i + size] === '`') size++
          if (end !== -1 && end <= to) {
            this.token(i, i + size, 'syntax')
            // Dentro de un enlace, el código sigue siendo parte del enlace.
            if (base) this.mark(i + size, end - size, 'code')
            else this.token(i + size, end - size, 'code')
            this.token(end - size, end, 'syntax')
            i = end
          } else {
            i += size
          }
          continue
        }
        case '!':
        case '[': {
          const next = this.bracket(i, to, insideLink)
          if (next !== -1) {
            i = next
            continue
          }
          break
        }
        case '*':
        case '_':
        case '~':
        case '=': {
          let size = 1
          while (i + size < to && text[i + size] === ch) size++
          const pair = ch === '~' || ch === '='
          if (!pair || (size === 2 && !(basic && ch === '='))) {
            delimiters.push(this.delimiter(ch, i, size))
            i += size
            continue
          }
          if (ch === '~' && size === 1 && !basic) {
            const next = this.script(i, to, '~', 'subscript')
            if (next !== -1) {
              i = next
              continue
            }
          }
          i += size
          continue
        }
        default:
          if (!basic) {
            const next = this.extended(i, to, insideLink)
            if (next !== -1) {
              i = next
              continue
            }
          }
      }
      i++
    }
    this.pair(delimiters)
  }

  // ---------------------------------------------------------------------------
  // Énfasis: algoritmo de emparejado de CommonMark
  // ---------------------------------------------------------------------------

  private delimiter(char: string, at: number, size: number): Delimiter {
    const before = this.text[at - 1]
    const after = this.text[at + size]
    if (char === '=') return { char, lo: at, hi: at + size, size, opens: !isSpace(after), closes: !isSpace(before), leaf: 0 }
    const left = !isSpace(after) && (!isPunctuation(after) || isSpace(before) || isPunctuation(before))
    const right = !isSpace(before) && (!isPunctuation(before) || isSpace(after) || isPunctuation(after))
    const word = char === '_'
    return {
      char,
      lo: at,
      hi: at + size,
      size,
      opens: left && (!word || !right || isPunctuation(before)),
      closes: right && (!word || !left || isPunctuation(after)),
      leaf: 0,
    }
  }

  private pair(delimiters: Delimiter[]): void {
    for (let c = 0; c < delimiters.length; c++) {
      const closer = delimiters[c]
      while (closer.closes && closer.hi > closer.lo) {
        let o = c - 1
        for (; o >= 0; o--) {
          const opener = delimiters[o]
          if (opener.char !== closer.char || !opener.opens || opener.hi === opener.lo) continue
          if (opener.char === '~' || opener.char === '=') break
          // Regla del tres: `**a*b**` no se empareja mal.
          const mixed = opener.closes || closer.opens
          if (mixed && (opener.size + closer.size) % 3 === 0 && (opener.size % 3 !== 0 || closer.size % 3 !== 0)) continue
          break
        }
        if (o < 0) break
        const opener = delimiters[o]
        const wide = opener.hi - opener.lo >= 2 && closer.hi - closer.lo >= 2
        const use = opener.char === '~' || opener.char === '=' || wide ? 2 : 1
        const mark: InlineMark = opener.char === '~' ? 'strikethrough' : opener.char === '=' ? 'highlight' : use === 2 ? 'bold' : 'italic'
        this.mark(opener.hi, closer.lo, mark)
        if (mark === 'highlight') this.highlightColor(opener.hi, closer.lo)
        this.consume(opener, opener.hi - use, opener.hi)
        opener.hi -= use
        this.consume(closer, closer.lo, closer.lo + use)
        closer.lo += use
        // Lo que quedara a medias entre los dos ya no abre ni cierra nada.
        for (let k = o + 1; k < c; k++) delimiters[k].hi = delimiters[k].lo
      }
    }
  }

  /** Marcas usadas: las contiguas de una misma tirada (`***`) son una sola pieza. */
  private consume(delimiter: Delimiter, from: number, to: number): void {
    if (!delimiter.leaf) delimiter.leaf = this.leaf('syntax')
    this.owner.fill(delimiter.leaf, from, to)
  }

  private highlightColor(from: number, to: number): void {
    const symbol = this.text.slice(from, from + 2)
    const color = HIGHLIGHT_COLORS[symbol]
    if (!color || from + 2 > to) return
    this.token(from, from + 2, 'syntax')
    this.colors.push({ from, to, color })
  }

  // ---------------------------------------------------------------------------
  // Corchetes: enlaces, imágenes, notas al pie, wikilinks
  // ---------------------------------------------------------------------------

  private bracket(at: number, to: number, insideLink: boolean): number {
    const { text } = this
    const { basic } = this.options
    const image = text[at] === '!'
    if (image && text[at + 1] !== '[') return -1
    if (!basic) {
      const wikilink = parseWikilinkInline(text, at)
      if (wikilink && at + wikilink.length <= to) {
        let i = at
        for (const segment of wikilink.segments) i = this.token(i, i + segment.text.length, segment.kind, segment.reference)
        return i
      }
      if (!image && text[at + 1] === '^') {
        const end = text.indexOf(']', at + 2)
        if (end !== -1 && end < to && end > at + 2 && !/\s/.test(text.slice(at + 2, end))) {
          this.token(at, at + 2, 'syntax')
          this.token(at + 2, end, 'footnote-ref')
          return this.token(end, end + 1, 'syntax')
        }
      }
    }
    if (insideLink && !image) return -1

    const labelFrom = at + (image ? 2 : 1)
    const labelTo = closingBracket(text, labelFrom)
    if (labelTo === -1 || labelTo >= to) return -1
    const label = text.slice(labelFrom, labelTo)

    if (text[labelTo + 1] === '(') {
      const target = linkDestination(text, labelTo + 2)
      if (target && target.to <= to) {
        const reference: LiveReferenceMeta = {
          target: target.href,
          syntax: image ? 'markdown-image' : 'markdown-link',
          embed: image,
          ...(label ? { label } : {}),
        }
        this.token(at, labelFrom, 'syntax')
        this.label(labelFrom, labelTo, image ? (basic ? 'link-text' : 'image-alt') : 'link-text', basic ? undefined : reference, image)
        this.token(labelTo, target.hrefFrom, 'syntax')
        this.token(target.hrefFrom, target.hrefTo, image && !basic ? 'image-url' : 'link-url')
        if (target.titleFrom !== -1 && !basic) {
          this.token(target.hrefTo, target.titleFrom, 'syntax')
          this.token(target.titleFrom, target.titleTo, 'link-title')
          return this.token(target.titleTo, target.to, 'syntax')
        }
        return this.token(target.hrefTo, target.to, 'syntax')
      }
    }
    if (basic) return -1

    if (text[labelTo + 1] === '[') {
      const refTo = text.indexOf(']', labelTo + 2)
      if (refTo !== -1 && refTo < to && text[labelTo + 2] !== '[') {
        const name = text.slice(labelTo + 2, refTo) || label
        const target = this.options.references?.get(referenceKey(name))
        if (!this.options.references || target !== undefined) {
          const reference = image ? imageReference(target, label) : undefined
          this.token(at, labelFrom, 'syntax')
          this.label(labelFrom, labelTo, image ? 'image-alt' : 'ref-link-text', reference, image)
          this.token(labelTo, labelTo + 2, 'syntax')
          this.token(labelTo + 2, refTo, 'ref-link-label', reference)
          return this.token(refTo, refTo + 1, 'syntax')
        }
      }
    }
    const target = label ? this.options.references?.get(referenceKey(label)) : undefined
    if (target !== undefined) {
      this.token(at, labelFrom, 'syntax')
      this.label(labelFrom, labelTo, image ? 'image-alt' : 'ref-link-text', image ? imageReference(target, label) : undefined, image)
      return this.token(labelTo, labelTo + 1, 'syntax')
    }
    return -1
  }

  /** El texto de un enlace: admite formatos dentro, pero no otro enlace. */
  private label(from: number, to: number, kind: LiveSegment['kind'], reference: LiveReferenceMeta | undefined, literal: boolean): void {
    const leaf = this.leaf(kind, reference)
    if (literal) this.owner.fill(leaf, from, to)
    else this.scan(from, to, leaf, true)
  }

  // ---------------------------------------------------------------------------
  // Lo que añade Obsidian (y las citas)
  // ---------------------------------------------------------------------------

  private extended(at: number, to: number, insideLink: boolean): number {
    const { text } = this
    const before = text[at - 1]
    switch (text[at]) {
      case '<':
        return this.html(at, to, insideLink)
      case '$':
        return this.math(at, to)
      case '%': {
        if (text[at + 1] !== '%') return -1
        const end = text.indexOf('%%', at + 2)
        return end === -1 || end + 2 > to ? -1 : this.token(at, end + 2, 'comment')
      }
      case '#': {
        if (insideLink || !(isSpace(before) || before === '(')) return -1
        const tag = TAG.exec(text.slice(at, to))
        return tag && !/^\d+$/.test(tag[1]) ? this.token(at, at + tag[0].length, 'tag') : -1
      }
      case '^': {
        if (text[at + 1] === '[') {
          const end = closingBracket(text, at + 2)
          if (end === -1 || end >= to || end === at + 2) return -1
          this.token(at, at + 2, 'syntax')
          this.scan(at + 2, end, this.leaf('footnote-inline'), insideLink)
          return this.token(end, end + 1, 'syntax')
        }
        return this.script(at, to, '^', 'superscript')
      }
      case '\uE200': {
        if (!text.startsWith(CITATION_PREFIX, at)) return -1
        const end = text.indexOf(CITATION_END, at + CITATION_PREFIX.length)
        return end === -1 || end >= to ? -1 : this.token(at, end + 1, 'citation')
      }
      default: {
        if (insideLink || !BARE_URL_START.test(text[at])) return -1
        const url = bareUrlAt(text, at)
        return url && url.to <= to ? this.token(at, url.to, 'autolink') : -1
      }
    }
  }

  private html(at: number, to: number, insideLink: boolean): number {
    const { text } = this
    const rest = text.slice(at, to)
    if (rest.startsWith('<!--')) {
      const end = rest.indexOf('-->', 4)
      return end === -1 ? -1 : this.token(at, at + end + 3, 'comment')
    }
    const open = HTML_OPEN.exec(rest)
    if (open) {
      const close = new RegExp(`</${open[1]}\\s*>`, 'i').exec(rest.slice(open[0].length))
      if (close) {
        const innerFrom = at + open[0].length
        const innerTo = innerFrom + close.index
        this.token(at, innerFrom, 'syntax')
        // El contenido de `<kbd>` es literal: teclas como `*` o `_` no son formato.
        if (open[1].toLowerCase() !== 'kbd') this.scan(innerFrom, innerTo, this.owner[at - 1] && insideLink ? this.owner[at - 1] : 0, insideLink)
        this.mark(innerFrom, innerTo, HTML_MARK[open[1].toLowerCase()])
        return this.token(innerTo, innerTo + close[0].length, 'syntax')
      }
    }
    const lineBreak = HTML_BREAK.exec(rest)
    if (lineBreak) return this.token(at, at + lineBreak[0].length, 'hard-break')
    const lone = HTML_LONE.exec(rest)
    if (lone) return this.token(at, at + lone[0].length, 'html-tag')
    if (insideLink) return -1
    const auto = autolinkAt(text, at)
    if (!auto || auto.to > to) return -1
    this.token(at, at + 1, 'syntax')
    this.token(at + 1, auto.to - 1, 'autolink')
    return this.token(auto.to - 1, auto.to, 'syntax')
  }

  /** `$tex$` (sin espacios junto a los `$` ni un dígito detrás: `$5 y $6` es dinero) y `$$tex$$`. */
  private math(at: number, to: number): number {
    const { text } = this
    if (text[at + 1] === '$') {
      const end = text.indexOf('$$', at + 2)
      if (end === -1 || end + 2 > to || !text.slice(at + 2, end).trim()) return at + 2
      this.token(at, at + 2, 'syntax')
      this.token(at + 2, end, 'math-display')
      return this.token(end, end + 2, 'syntax')
    }
    if (isSpace(text[at + 1])) return -1
    for (let end = at + 2; end < to; end++) {
      if (text[end] !== '$' || text[end - 1] === '\\' || isSpace(text[end - 1]) || /\d/.test(text[end + 1] ?? '')) continue
      this.token(at, at + 1, 'syntax')
      this.token(at + 1, end, 'math-inline')
      return this.token(end, end + 1, 'syntax')
    }
    return -1
  }

  /** `H~2~O`, `x^2^`: pegado a lo de antes y sin espacios dentro. */
  private script(at: number, to: number, char: string, mark: InlineMark): number {
    const { text } = this
    if (isSpace(text[at - 1])) return -1
    const end = text.indexOf(char, at + 1)
    if (end === -1 || end >= to || end === at + 1 || text[end + 1] === char || /\s/.test(text.slice(at + 1, end))) return -1
    this.token(at, at + 1, 'syntax')
    this.mark(at + 1, end, mark)
    return this.token(end, end + 1, 'syntax')
  }

  /** Lo que depende del final de línea: salto forzado (dos espacios) e id de bloque. */
  private lineEndings(): void {
    const { text } = this
    let from = 0
    while (from <= text.length) {
      let to = text.indexOf('\n', from)
      if (to === -1) to = text.length
      if (to - from > 2 && text[to - 1] === ' ' && text[to - 2] === ' ' && this.isPlain(to - 2, to)) {
        this.token(to - 2, to, 'hard-break')
      } else {
        const id = BLOCK_ID.exec(text.slice(from, to))
        if (id) {
          const start = from + id.index + id[1].length
          if (this.isPlain(start, start + id[2].length)) this.token(start, start + id[2].length, 'block-id')
        }
      }
      from = to + 1
    }
  }

  private isPlain(from: number, to: number): boolean {
    for (let i = from; i < to; i++) if (this.owner[i] !== 0) return false
    return true
  }

  // ---------------------------------------------------------------------------
  // De caracteres a segmentos
  // ---------------------------------------------------------------------------

  private emit(): LiveSegment[] {
    const { text, owner, bits } = this
    const segments: LiveSegment[] = []
    let from = 0
    for (let i = 1; i <= text.length; i++) {
      if (i < text.length && owner[i] === owner[from] && (bits[i] === bits[from] || this.leaves[owner[i]].kind === 'syntax')) continue
      segments.push(this.segment(from, i))
      from = i
    }
    return segments
  }

  private segment(from: number, to: number): LiveSegment {
    const { kind, reference } = this.leaves[this.owner[from]]
    const segment: LiveSegment = { text: this.text.slice(from, to), kind }
    if (reference) segment.reference = reference
    const bits = this.bits[from]
    if (!bits || kind === 'syntax') return segment
    const marks = MARKS.filter((mark) => bits & BIT[mark])
    if (marks.includes('highlight')) {
      const color = this.colors.find((range) => from >= range.from && from < range.to)?.color
      if (color) segment.color = color
    }
    if (kind === 'text') {
      // La marca más interior da el tipo; negrita y cursiva juntas son un tipo propio.
      if (marks.includes('bold') && marks.includes('italic')) {
        segment.kind = 'bold-italic'
        marks.splice(marks.indexOf('bold'), 1)
        marks.splice(marks.indexOf('italic'), 1)
      } else {
        segment.kind = marks.pop()!
      }
    }
    if (marks.length > 0) segment.marks = marks
    return segment
  }
}

/** Segmentos de un texto (una línea, o un párrafo con sus saltos). */
export function parseInline(text: string, options: InlineOptions = {}): LiveSegment[] {
  return text ? new InlineParser(text, options).parse() : []
}
