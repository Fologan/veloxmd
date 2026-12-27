// =============================================================================
// Colorear código, línea a línea y sin perder un carácter.
//
// El editor repinta por líneas, así que el estado que pasa de una a otra (un
// comentario o una cadena sin cerrar) va fuera: cada línea recibe el de la
// anterior y devuelve el suyo.
// =============================================================================

import type { CodeToken, LiveSegment } from '../../types.js'
import { codeLanguage, type CodeLanguage } from './languages.js'

/** Lo que quedó abierto al acabar una línea. */
export interface CodeState {
  close: string
  token: CodeToken
  raw?: boolean
}

export interface CodeLineResult {
  segments: LiveSegment[]
  state: CodeState | null
}

/** Una línea más larga que esto (un minificado) no se colorea: no aporta y cuesta. */
const MAX_LINE = 2000

/** Primera palabra de la información de una valla: `js title="x"` y `{.js}` son `js`. */
export function languageName(info: string | undefined): string {
  return /^[{.\s]*([^\s{}.,:]+)/.exec(info ?? '')?.[1]?.toLowerCase() ?? ''
}

export function highlightLine(text: string, info: string | undefined, state: CodeState | null): CodeLineResult {
  const language = codeLanguage(languageName(info))
  if (!language || text.length > MAX_LINE) return { segments: text ? [{ text, kind: 'code' }] : [], state: language ? state : null }
  const painter = new Painter(text)
  switch (language.family) {
    case 'markup': return { state: markup(painter, state), segments: painter.segments() }
    case 'css': return { state: css(painter, language, state), segments: painter.segments() }
    case 'yaml': return { state: yaml(painter, language), segments: painter.segments() }
    case 'ini': return { state: ini(painter, language), segments: painter.segments() }
    case 'diff': return { state: diff(painter), segments: painter.segments() }
    case 'markdown': return { state: markdown(painter), segments: painter.segments() }
    default: return { state: general(painter, language, state), segments: painter.segments() }
  }
}

class Painter {
  readonly pieces: Array<{ from: number; to: number; token: CodeToken }> = []
  constructor(readonly text: string) {}

  paint(from: number, to: number, token: CodeToken): number {
    if (to > from) this.pieces.push({ from, to, token })
    return to
  }

  segments(): LiveSegment[] {
    const out: LiveSegment[] = []
    let at = 0
    for (const { from, to, token } of this.pieces) {
      if (from > at) out.push({ text: this.text.slice(at, from), kind: 'code' })
      out.push({ text: this.text.slice(from, to), kind: 'code', token })
      at = to
    }
    if (at < this.text.length) out.push({ text: this.text.slice(at), kind: 'code' })
    return out
  }
}

/** Sigue hasta el cierre: devuelve dónde acaba, o `null` si continúa en la línea siguiente. */
function closeAt(text: string, from: number, close: string, raw = false): number | null {
  for (let i = from; i < text.length; i++) {
    if (!raw && text[i] === '\\') {
      i++
      continue
    }
    if (text.startsWith(close, i)) return i + close.length
  }
  return null
}

const NUMBER = /^(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)[a-zA-Z%]*/
const WORD = /^[\p{L}_][\p{L}\p{N}_]*(?:-[\p{L}\p{N}_]+)*/u
const PLAIN_WORD = /^[\p{L}_][\p{L}\p{N}_]*/u

function resume(painter: Painter, state: CodeState | null): number | null {
  if (!state) return 0
  const end = closeAt(painter.text, 0, state.close, state.raw)
  painter.paint(0, end ?? painter.text.length, state.token)
  return end
}

function general(painter: Painter, language: CodeLanguage, state: CodeState | null): CodeState | null {
  const { text } = painter
  const start = resume(painter, state)
  if (start === null) return state
  let i = start
  if (language.directives && i === 0) {
    const directive = /^\s*#\s*[a-z]+/.exec(text)
    if (directive) i = painter.paint(directive[0].search(/#/), directive[0].length, 'keyword')
  }
  scan: while (i < text.length) {
    const ch = text[i]
    if (ch === ' ' || ch === '\t') {
      i++
      continue
    }
    for (const [open, close] of language.block ?? []) {
      if (!text.startsWith(open, i)) continue
      const end = closeAt(text, i + open.length, close, true)
      i = painter.paint(i, end ?? text.length, 'comment')
      if (end === null) return { close, token: 'comment', raw: true }
      continue scan
    }
    for (const open of language.line ?? []) {
      // `#` solo comenta al empezar una palabra: `$#` o `a#b` no.
      if (text.startsWith(open, i) && (open !== '#' || i === 0 || /\s/.test(text[i - 1]))) {
        painter.paint(i, text.length, 'comment')
        return null
      }
    }
    for (const rule of language.strings ?? []) {
      if (!text.startsWith(rule.open, i)) continue
      const end = closeAt(text, i + rule.open.length, rule.close, rule.raw)
      if (end === null && !rule.multiline) {
        // Una comilla suelta (un apóstrofo, una `'vida` de Rust) no tiñe el resto.
        i += rule.open.length
        continue scan
      }
      const to = end ?? text.length
      const key = language.keys && /^\s*:/.test(text.slice(to))
      i = painter.paint(i, to, key ? 'property' : 'string')
      if (end === null) return { close: rule.close, token: 'string', raw: rule.raw }
      continue scan
    }
    if (/\d/.test(ch)) {
      const number = NUMBER.exec(text.slice(i))
      if (number) {
        i = painter.paint(i, i + number[0].length, 'number')
        continue
      }
    }
    if (language.dollar && ch === '$') {
      const variable = /^\$(?:\{[^}]*\}|\([^)]*\)|[\p{L}_][\p{L}\p{N}_:]*|[\d@#?*!$-])/u.exec(text.slice(i))
      if (variable) {
        i = painter.paint(i, i + variable[0].length, 'variable')
        continue
      }
    }
    if (language.at && ch === '@') {
      const decorator = /^@@?[\p{L}_][\p{L}\p{N}_.]*/u.exec(text.slice(i))
      if (decorator) {
        i = painter.paint(i, i + decorator[0].length, 'constant')
        continue
      }
    }
    if (ch === '\\') {
      const command = /^\\[A-Za-z]+/.exec(text.slice(i))
      if (command) {
        i = painter.paint(i, i + command[0].length, 'keyword')
        continue
      }
    }
    const word = (/[-]/.test(text) && language.keywords?.has('defn-') ? WORD : PLAIN_WORD).exec(text.slice(i))
    if (word) {
      const name = word[0]
      const lookup = language.ignoreCase ? name.toLowerCase() : name
      const to = i + name.length
      const member = text[i - 1] === '.' && text[i - 2] !== '.'
      if (!member && language.keywords?.has(lookup)) painter.paint(i, to, 'keyword')
      else if (!member && language.constants?.has(lookup)) painter.paint(i, to, 'constant')
      else if (!member && language.types?.has(lookup)) painter.paint(i, to, 'type')
      else if (/^!?\s*\(/.test(text.slice(to))) painter.paint(i, to, 'function')
      else if (member) painter.paint(i, to, 'property')
      else if (/^\p{Lu}[\p{L}\p{N}]*\p{Ll}/u.test(name)) painter.paint(i, to, 'type')
      i = to
      continue
    }
    i++
  }
  return null
}

function markup(painter: Painter, state: CodeState | null): CodeState | null {
  const { text } = painter
  const TAG_STATE = '>'
  let i = 0
  let inTag = false
  if (state?.token === 'comment') {
    const end = resume(painter, state)
    if (end === null) return state
    i = end
  } else if (state) {
    inTag = true
  }
  while (i < text.length) {
    if (inTag) {
      const piece = /^(?:\s+|\/?>|"[^"]*"?|'[^']*'?|=|[^\s=>"'/]+|\/)/.exec(text.slice(i))
      if (!piece) break
      const value = piece[0]
      if (/^\/?>$/.test(value)) {
        i = painter.paint(i, i + value.length, 'tag')
        inTag = false
      } else if (/^["']/.test(value)) i = painter.paint(i, i + value.length, 'string')
      else if (/^[^\s=/]/.test(value)) i = painter.paint(i, i + value.length, 'property')
      else i += value.length
      continue
    }
    if (text.startsWith('<!--', i)) {
      const end = closeAt(text, i + 4, '-->', true)
      i = painter.paint(i, end ?? text.length, 'comment')
      if (end === null) return { close: '-->', token: 'comment', raw: true }
      continue
    }
    const tag = /^<[/!?]?[\p{L}][\p{L}\p{N}:._-]*/u.exec(text.slice(i))
    if (tag) {
      i = painter.paint(i, i + tag[0].length, 'tag')
      inTag = true
      continue
    }
    const entity = /^&#?\w+;/.exec(text.slice(i))
    if (entity) i = painter.paint(i, i + entity[0].length, 'constant')
    else i++
  }
  return inTag ? { close: TAG_STATE, token: 'tag' } : null
}

function css(painter: Painter, language: CodeLanguage, state: CodeState | null): CodeState | null {
  const { text } = painter
  const start = resume(painter, state)
  if (start === null) return state
  // `propiedad: valor` frente a un selector, que acaba en `{` o `,`.
  const declaration = /^(\s*)(--[\w-]+|[\w-]+|\$[\w-]+)(\s*:)(?!.*\{\s*$)/.exec(text)
  let i = start
  if (declaration && start === 0) i = painter.paint(declaration[1].length, declaration[1].length + declaration[2].length, 'property')
  while (i < text.length) {
    const rest = text.slice(i)
    if (rest.startsWith('/*')) {
      const end = closeAt(text, i + 2, '*/', true)
      i = painter.paint(i, end ?? text.length, 'comment')
      if (end === null) return { close: '*/', token: 'comment', raw: true }
      continue
    }
    if (language.line && rest.startsWith('//')) {
      painter.paint(i, text.length, 'comment')
      return null
    }
    const piece = /^(?:"[^"]*"?|'[^']*'?)/.exec(rest)
    if (piece) {
      i = painter.paint(i, i + piece[0].length, 'string')
      continue
    }
    const at = /^(?:@[\w-]+|!important)/.exec(rest)
    if (at) {
      i = painter.paint(i, i + at[0].length, 'keyword')
      continue
    }
    if (!declaration) {
      const selector = /^(?:[.#&][\w-]+|::?[\w-]+|[a-z][\w-]*)/i.exec(rest)
      if (selector) {
        i = painter.paint(i, i + selector[0].length, /^[.#&]/.test(selector[0]) ? 'type' : selector[0].startsWith(':') ? 'constant' : 'tag')
        continue
      }
    }
    const number = /^(?:#[\da-f]{3,8}\b|-?\d*\.?\d+(?:%|[a-z]+)?)/i.exec(rest)
    if (number) {
      i = painter.paint(i, i + number[0].length, 'number')
      continue
    }
    const word = /^(?:--)?[\w-]+/.exec(rest)
    if (word) {
      if (/^\(/.test(rest.slice(word[0].length))) painter.paint(i, i + word[0].length, 'function')
      else if (word[0].startsWith('--')) painter.paint(i, i + word[0].length, 'variable')
      i += word[0].length
      continue
    }
    i++
  }
  return null
}

function scalar(painter: Painter, from: number, language: CodeLanguage): void {
  const { text } = painter
  const comment = /(^|\s)#.*$/.exec(text.slice(from))
  const quoted = /^\s*("(?:[^"\\]|\\.)*"|'[^']*')/.exec(text.slice(from))
  const commentAt = comment && !(quoted && comment.index < quoted[0].length) ? from + comment.index + comment[1].length : text.length
  const value = text.slice(from, commentAt)
  const at = from + value.search(/\S|$/)
  const trimmed = value.trim()
  if (quoted) painter.paint(at, from + quoted[0].length, 'string')
  else if (/^[-+]?[\d.][\d._:TZ+-]*$/.test(trimmed)) painter.paint(at, at + trimmed.length, 'number')
  else if (language.constants?.has(trimmed.toLowerCase())) painter.paint(at, at + trimmed.length, 'constant')
  else if (/^[&*!|>]/.test(trimmed)) painter.paint(at, at + trimmed.length, 'keyword')
  else if (trimmed) painter.paint(at, at + trimmed.length, 'string')
  painter.paint(commentAt, text.length, 'comment')
}

function yaml(painter: Painter, language: CodeLanguage): null {
  const { text } = painter
  if (/^\s*#/.test(text)) painter.paint(0, text.length, 'comment')
  else if (/^(?:---|\.\.\.)\s*$/.test(text)) painter.paint(0, text.length, 'keyword')
  else {
    const pair = /^(\s*(?:-\s+)*)("[^"]*"|'[^']*'|[^\s:#'"[{][^:#]*?)(\s*:)(?=\s|$)/.exec(text)
    if (pair) {
      const from = pair[1].length
      painter.paint(from, from + pair[2].length, 'property')
      scalar(painter, pair[0].length, language)
    } else {
      scalar(painter, /^\s*(?:-\s+)*/.exec(text)![0].length, language)
    }
  }
  return null
}

function ini(painter: Painter, language: CodeLanguage): null {
  const { text } = painter
  if (/^\s*[#;]/.test(text)) painter.paint(0, text.length, 'comment')
  else if (/^\s*\[/.test(text)) painter.paint(0, text.length, 'type')
  else {
    const pair = /^(\s*(?:export\s+)?)([^=\s][^=]*?)(\s*=)/.exec(text)
    if (pair) {
      painter.paint(pair[1].length, pair[1].length + pair[2].length, 'property')
      scalar(painter, pair[0].length, language)
    }
  }
  return null
}

function diff(painter: Painter): null {
  const { text } = painter
  const token: CodeToken | null = /^(?:\+\+\+|---|diff |index )/.test(text) ? 'heading'
    : text.startsWith('@@') ? 'keyword'
      : text.startsWith('+') ? 'inserted'
        : text.startsWith('-') ? 'deleted' : null
  if (token) painter.paint(0, text.length, token)
  return null
}

function markdown(painter: Painter): null {
  const { text } = painter
  if (/^\s{0,3}#{1,6}\s/.test(text)) painter.paint(0, text.length, 'heading')
  else {
    const mark = /^\s*(?:[-*+]|\d+[.)]|>|```.*|~~~.*)(?=\s|$)/.exec(text)
    let i = mark ? painter.paint(mark[0].search(/\S/), mark[0].length, 'keyword') : 0
    for (const match of text.slice(i).matchAll(/`[^`]+`|\*\*[^*]+\*\*|\[[^\]]*\]\([^)]*\)|\[\[[^\]]*\]\]/g)) {
      const from = (mark?.[0].length ?? 0) + match.index
      i = painter.paint(from, from + match[0].length, match[0].startsWith('`') ? 'string' : match[0].startsWith('*') ? 'constant' : 'function')
    }
  }
  return null
}
