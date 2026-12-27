// =============================================================================
// Pareja de corchetes (bracketMatching de CodeMirror).
//
// Se mira primero el carácter antes del cursor y luego el de después. La
// pareja se busca solo en el mismo «terreno»: un corchete de prosa no casa con
// uno metido en código en línea ni en un bloque de código, y viceversa. Como
// CodeMirror, no se recorren más de MAX_BRACKET_SCAN caracteres.
// =============================================================================

import { codeLines } from '../completion/context.js'
import type { TextSpan } from './dom.js'

export const BRACKET_MATCH_HIGHLIGHT = 'veloxmd-bracket-match'
export const BRACKET_NOMATCH_HIGHLIGHT = 'veloxmd-bracket-nomatch'
export const MAX_BRACKET_SCAN = 10000

const PAIRS = new Map([
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
  [')', '('],
  [']', '['],
  ['}', '{'],
])
const OPENERS = new Set(['(', '[', '{'])

export interface BracketMatch {
  /** El corchete junto al cursor. */
  start: TextSpan
  /** Su pareja (o el corchete de otro tipo que la cierra mal); `null` si no hay. */
  end: TextSpan | null
  matched: boolean
}

/** Tramos `[from, to)` de código en línea de un texto (sin cerrar = hasta el final). */
export function inlineCodeSpans(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = []
  let i = 0
  while (i < text.length) {
    if (text[i] !== '`' || (i > 0 && text[i - 1] === '\\')) {
      i++
      continue
    }
    let n = 1
    while (text[i + n] === '`') n++
    const close = closingRun(text, i + n, n)
    if (close === -1) {
      // Comillas sueltas sin pareja: no abren nada (como CommonMark).
      i += n
      continue
    }
    spans.push([i, close + n])
    i = close + n
  }
  return spans
}

function closingRun(text: string, start: number, length: number): number {
  for (let j = start; j < text.length; j++) {
    if (text[j] !== '`') continue
    let n = 1
    while (text[j + n] === '`') n++
    if (n === length) return j
    j += n - 1
  }
  return -1
}

/**
 * Clasifica cada posición en un terreno: prosa (`'p'`), un bloque de código
 * (`'b<n>'`) o un tramo de código en línea (`'i<línea>:<inicio>'`).
 */
class Terrain {
  private readonly code: Set<number>
  private readonly blockId = new Map<number, number>()
  private readonly spans = new Map<number, Array<[number, number]>>()

  constructor(private readonly lines: string[]) {
    this.code = codeLines(lines)
    let block = 0
    for (let i = 0; i < lines.length; i++) {
      if (!this.code.has(i)) continue
      if (!this.code.has(i - 1)) block++
      this.blockId.set(i, block)
    }
  }

  of(line: number, offset: number): string {
    const block = this.blockId.get(line)
    if (block !== undefined) return `b${block}`
    let spans = this.spans.get(line)
    if (!spans) this.spans.set(line, (spans = inlineCodeSpans(this.lines[line] ?? '')))
    for (const [from, to] of spans) {
      if (offset >= from && offset < to) return `i${line}:${from}`
    }
    return 'p'
  }
}

/** Pareja del corchete junto a `(line, offset)`, o `null` si no hay corchete. */
export function matchBracket(lines: string[], line: number, offset: number): BracketMatch | null {
  const text = lines[line]
  if (text === undefined) return null
  for (const at of [offset - 1, offset]) {
    const char = text[at]
    if (at < 0 || char === undefined || !PAIRS.has(char)) continue
    const terrain = new Terrain(lines)
    const start = { line, from: at, to: at + 1 }
    const found = scan(lines, terrain, line, at, char, terrain.of(line, at))
    return { start, end: found?.span ?? null, matched: found?.matched ?? false }
  }
  return null
}

/**
 * Como CodeMirror: cualquier corchete en el mismo sentido anida; el primero
 * en sentido contrario a profundidad 0 es la pareja, y si es de otro tipo
 * (`(]`) se devuelve como no casada.
 */
function scan(
  lines: string[],
  terrain: Terrain,
  line: number,
  at: number,
  char: string,
  zone: string,
): { span: TextSpan; matched: boolean } | null {
  const forward = OPENERS.has(char)
  const partner = PAIRS.get(char)!
  const step = forward ? 1 : -1
  let depth = 0
  let budget = MAX_BRACKET_SCAN
  let l = line
  let i = at + step
  while (budget-- > 0) {
    const text = lines[l]
    if (text === undefined) return null
    if (i < 0 || i >= text.length) {
      l += step
      if (l < 0 || l >= lines.length) return null
      i = forward ? 0 : lines[l].length - 1
      continue
    }
    const current = text[i]
    if (PAIRS.has(current) && terrain.of(l, i) === zone) {
      if (OPENERS.has(current) === forward) depth++
      else if (depth === 0) return { span: { line: l, from: i, to: i + 1 }, matched: current === partner }
      else depth--
    }
    i += step
  }
  return null
}
