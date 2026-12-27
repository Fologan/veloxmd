// =============================================================================
// Plegado — reglas puras, sin DOM (las de Obsidian).
//
// Qué se pliega desde una línea (índices desde 0):
// - el frontmatter `---` inicial, hasta su cierre;
// - un bloque de código con vallas, hasta la valla de cierre;
// - un encabezado, hasta antes del siguiente de su nivel o superior;
// - una cita o callout de varias líneas, desde su primera línea;
// - cualquier otra línea con líneas más sangradas debajo (listas con hijos).
// Las líneas en blanco del final de un tramo quedan fuera de él.
// Dentro del frontmatter y del código no se pliega nada más.
// =============================================================================

export interface FoldRange {
  /** Cabecera: la línea que queda visible. */
  from: number
  /** Última línea oculta (inclusive). */
  to: number
}

/** Qué se puede plegar además del código, las citas y las propiedades. */
export interface FoldOptions {
  /** Secciones, por su encabezado. */
  headings?: boolean
  /** Lo sangrado debajo de una línea (listas con hijos). */
  indent?: boolean
}

/** Pliegues guardados: cabeceras y nº de líneas de la nota cuando se guardaron. */
export interface FoldSnapshot {
  folds: number[]
  lines: number
}

const TAB_SIZE = 4
const HEADING = /^(#{1,6})\s/
const FENCE = /^ {0,3}(`{3,}|~{3,})/
const QUOTE = /^ {0,3}>/
const FRONTMATTER_END = /^(---|\.\.\.)\s*$/

type LineKind = 'text' | 'frontmatter' | 'fence-open' | 'code' | 'fence-close'

/** Contexto de bloque de cada línea; `closeOf` da la valla de cierre de cada apertura. */
interface DocContext {
  kinds: LineKind[]
  closeOf: Map<number, number>
  frontmatterEnd: number
}

const isBlank = (text: string) => text.trim() === ''

function indentOf(text: string): number {
  let columns = 0
  for (const char of text) {
    if (char === ' ') columns++
    else if (char === '\t') columns += TAB_SIZE - (columns % TAB_SIZE)
    else break
  }
  return columns
}

function headingLevel(text: string): number {
  return HEADING.exec(text)?.[1].length ?? 0
}

function analyze(lines: string[]): DocContext {
  const kinds: LineKind[] = new Array(lines.length).fill('text')
  const closeOf = new Map<number, number>()
  let start = 0
  let frontmatterEnd = -1

  if (lines.length > 1 && lines[0].trimEnd() === '---') {
    for (let i = 1; i < lines.length; i++) {
      if (FRONTMATTER_END.test(lines[i])) {
        frontmatterEnd = i
        break
      }
    }
    if (frontmatterEnd > 0) {
      for (let i = 0; i <= frontmatterEnd; i++) kinds[i] = 'frontmatter'
      start = frontmatterEnd + 1
    }
  }

  let open = -1
  let marker = ''
  for (let i = start; i < lines.length; i++) {
    const match = FENCE.exec(lines[i])
    if (open < 0) {
      if (!match) continue
      open = i
      marker = match[1]
      kinds[i] = 'fence-open'
      continue
    }
    const closes =
      match !== null &&
      match[1][0] === marker[0] &&
      match[1].length >= marker.length &&
      isBlank(lines[i].slice(match[0].length))
    if (closes) {
      kinds[i] = 'fence-close'
      closeOf.set(open, i)
      open = -1
    } else {
      kinds[i] = 'code'
    }
  }
  // Una valla sin cerrar se come el resto del documento: todo es código.
  if (open >= 0) kinds[open] = 'code'

  return { kinds, closeOf, frontmatterEnd }
}

/** Última línea no vacía en `[from, to]`, o `from - 1` si no hay. */
function lastFilled(lines: string[], from: number, to: number): number {
  let last = to
  while (last >= from && isBlank(lines[last])) last--
  return last
}

function rangeAt(lines: string[], line: number, ctx: DocContext, options: FoldOptions = {}): FoldRange | null {
  if (line < 0 || line >= lines.length) return null
  const kind = ctx.kinds[line]
  const text = lines[line]
  let end = -1

  if (kind === 'frontmatter') {
    if (line !== 0) return null
    end = ctx.frontmatterEnd
  } else if (kind === 'fence-open') {
    end = ctx.closeOf.get(line) ?? -1
  } else if (kind !== 'text' || isBlank(text)) {
    return null
  } else if (headingLevel(text)) {
    if (options.headings === false) return null
    const level = headingLevel(text)
    let stop = lines.length
    for (let n = line + 1; n < lines.length; n++) {
      const other = ctx.kinds[n] === 'text' ? headingLevel(lines[n]) : 0
      if (other && other <= level) {
        stop = n
        break
      }
    }
    end = lastFilled(lines, line + 1, stop - 1)
  } else if (QUOTE.test(text)) {
    if (line > 0 && ctx.kinds[line - 1] === 'text' && QUOTE.test(lines[line - 1])) return null
    end = line
    while (end + 1 < lines.length && ctx.kinds[end + 1] === 'text' && QUOTE.test(lines[end + 1])) end++
  } else if (options.indent === false) {
    return null
  } else {
    const own = indentOf(text)
    let stop = lines.length
    for (let n = line + 1; n < lines.length; n++) {
      if (isBlank(lines[n])) continue
      if (indentOf(lines[n]) <= own) {
        stop = n
        break
      }
    }
    end = lastFilled(lines, line + 1, stop - 1)
  }

  return end > line ? { from: line, to: end } : null
}

/** Lo que se pliega desde `line`, o `null` si no es plegable. */
export function foldableRange(lines: string[], line: number): FoldRange | null {
  return rangeAt(lines, line, analyze(lines))
}

/** Todos los tramos plegables, en orden de cabecera. */
export function foldableRanges(lines: string[], options: FoldOptions = {}): FoldRange[] {
  const ctx = analyze(lines)
  const out: FoldRange[] = []
  for (let line = 0; line < lines.length; line++) {
    const range = rangeAt(lines, line, ctx, options)
    if (range) out.push(range)
  }
  return out
}

/** Las cabeceras de `folds` que siguen siendo plegables, ordenadas y sin repetir. */
export function validFolds(lines: string[], folds: Iterable<number>): number[] {
  const ctx = analyze(lines)
  return [...new Set(folds)].filter((line) => rangeAt(lines, line, ctx) !== null).sort((a, b) => a - b)
}

/**
 * Traslada los pliegues (cabeceras) tras pasar de `oldLines` a `newLines`.
 * El cambio se localiza con el prefijo y el sufijo comunes. Un pliegue
 * desaparece si se borró o partió su cabecera, si el cambio toca sus líneas
 * ocultas o si deja de ser plegable. Editar la cabecera sin cambiar el número
 * de líneas lo conserva.
 */
export function mapFolds(oldLines: string[], newLines: string[], folds: number[]): number[] {
  const oldLen = oldLines.length
  const newLen = newLines.length
  const shortest = Math.min(oldLen, newLen)

  let prefix = 0
  while (prefix < shortest && oldLines[prefix] === newLines[prefix]) prefix++
  if (prefix === oldLen && prefix === newLen) return validFolds(newLines, folds)

  let suffix = 0
  while (suffix < shortest - prefix && oldLines[oldLen - 1 - suffix] === newLines[newLen - 1 - suffix]) suffix++

  const oldEnd = oldLen - suffix
  const delta = newLen - oldLen
  const sameShape = delta === 0
  const touchEnd = Math.max(oldEnd, prefix + 1)
  const oldCtx = analyze(oldLines)
  const newCtx = analyze(newLines)
  const out = new Set<number>()

  for (const header of folds) {
    const range = rangeAt(oldLines, header, oldCtx)
    if (!range) continue
    const touchesHidden = prefix <= range.to && touchEnd > range.from + 1
    if (touchesHidden) continue
    const headerChanged = header >= prefix && header < oldEnd
    if (headerChanged && !sameShape) continue
    const mapped = header < oldEnd ? header : header + delta
    if (rangeAt(newLines, mapped, newCtx)) out.add(mapped)
  }

  return [...out].sort((a, b) => a - b)
}

/** Líneas ocultas por unos pliegues (las cabeceras no plegables se ignoran). */
export function hiddenLines(lines: string[], folds: Iterable<number>): Set<number> {
  const ctx = analyze(lines)
  const hidden = new Set<number>()
  for (const header of folds) {
    const range = rangeAt(lines, header, ctx)
    if (!range) continue
    for (let line = range.from + 1; line <= range.to; line++) hidden.add(line)
  }
  return hidden
}

/** Pliegues para guardar junto a la nota. */
export function foldSnapshot(lines: string[], folds: number[]): FoldSnapshot {
  return { folds: validFolds(lines, folds), lines: lines.length }
}

/** Cabeceras a reaplicar; ninguna si la nota cambió de nº de líneas (como Obsidian). */
export function restoreFolds(lines: string[], snapshot: FoldSnapshot | null | undefined): number[] {
  if (!snapshot || !Array.isArray(snapshot.folds) || snapshot.lines !== lines.length) return []
  return validFolds(lines, snapshot.folds.filter((line) => Number.isInteger(line)))
}
