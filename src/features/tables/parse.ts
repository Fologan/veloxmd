import { inlineSegments } from '../../inline-cache.js'
import type { LiveLine, LiveSegment } from '../../types.js'
import { createTableModel } from './model.js'
import { TABLE_DEFAULT_BORDER, type TableAlign, type TableBorderKey, type TableModel } from './types.js'

function normalizeTablePosts(raw: string): string {
  return raw.replaceAll('│', '|').replaceAll('║', '|')
}

export function parseTableCells(raw: string): LiveSegment[] {
  const segments: LiveSegment[] = []
  const cells = normalizeTablePosts(raw).split('|')
  for (let column = 0; column < cells.length; column++) {
    if (column > 0) segments.push({ text: '|', kind: 'syntax' })
    if (cells[column].length > 0) segments.push(...inlineSegments(cells[column]))
  }
  return segments
}

export interface ParsedTableDocumentLine {
  state: TableParseState
  line: LiveLine | null
}

export interface TableParseState {
  inTable: boolean
  borderKey: TableBorderKey | null
  phase: 'header' | 'separator' | 'rows'
}

export function createTableParseState(): TableParseState {
  return { inTable: false, borderKey: null, phase: 'header' }
}

type WrappedRule = { borderKey: Exclude<TableBorderKey, 'markdown'>; position: 'top' | 'mid' | 'bottom' | 'rule' }

function wrappedRule(raw: string): WrappedRule | null {
  const value = raw.trim()
  if (/^┌(?:─+┬)*─+┐$/.test(value)) return { borderKey: 'box', position: 'top' }
  if (/^├(?:─+┼)*─+┤$/.test(value)) return { borderKey: 'box', position: 'mid' }
  if (/^└(?:─+┴)*─+┘$/.test(value)) return { borderKey: 'box', position: 'bottom' }
  if (/^╔(?:═+╦)*═+╗$/.test(value)) return { borderKey: 'double', position: 'top' }
  if (/^╠(?:═+╬)*═+╣$/.test(value)) return { borderKey: 'double', position: 'mid' }
  if (/^╚(?:═+╩)*═+╝$/.test(value)) return { borderKey: 'double', position: 'bottom' }
  if (/^\+(?:-+\+)+$/.test(value)) return { borderKey: 'ascii', position: 'rule' }
  return null
}

function contentBorderKey(raw: string): TableBorderKey | null {
  const value = raw.trim()
  if (value.startsWith('│') && value.endsWith('│')) return 'box'
  if (value.startsWith('║') && value.endsWith('║')) return 'double'
  if (value.startsWith('|') && value.endsWith('|')) return 'markdown'
  return null
}

function isContentForBorder(raw: string, borderKey: TableBorderKey): boolean {
  const detected = contentBorderKey(raw)
  return borderKey === 'ascii' ? detected === 'markdown' : detected === borderKey
}

function tableLine(raw: string, blockType: LiveLine['blockType'], borderKey: TableBorderKey): LiveLine {
  return {
    raw,
    blockType,
    segments: blockType === 'table-separator'
      ? [{ text: raw, kind: 'syntax' }]
      : parseTableCells(raw),
    tableAlignments: borderKey === 'markdown' && blockType === 'table-separator'
      ? parseTableAlignments(raw)
      : undefined,
  }
}

/** Parse one table line while the document parser retains block-order control. */
export function parseTableDocumentLine(
  raw: string,
  nextRaw: string | undefined,
  state: TableParseState,
): ParsedTableDocumentLine {
  const trimmed = raw.trimStart()

  if (state.inTable && state.borderKey) {
    if (state.borderKey === 'markdown') {
      if (isTableSeparator(raw) && state.phase === 'separator') {
        return {
          state: { inTable: true, borderKey: 'markdown', phase: 'rows' },
          line: tableLine(raw, 'table-separator', 'markdown'),
        }
      }
      // Como en GFM, una fila no necesita barras en los bordes: basta con que separe celdas.
      if (state.phase === 'rows' && (contentBorderKey(raw) === 'markdown' || splitUnescapedPipes(trimmed).length > 1)) {
        return { state, line: tableLine(raw, 'table-row', 'markdown') }
      }
      return { state: createTableParseState(), line: null }
    }

    const rule = wrappedRule(raw)
    if (rule?.borderKey === state.borderKey) {
      if (state.phase === 'separator') {
        return {
          state: { inTable: true, borderKey: state.borderKey, phase: 'rows' },
          line: tableLine(raw, 'table-separator', state.borderKey),
        }
      }
      if (state.phase === 'rows') {
        return { state: createTableParseState(), line: tableLine(raw, 'table-separator', state.borderKey) }
      }
    }

    if (isContentForBorder(raw, state.borderKey)) {
      if (state.phase === 'header') {
        return {
          state: { inTable: true, borderKey: state.borderKey, phase: 'separator' },
          line: tableLine(raw, 'table-header', state.borderKey),
        }
      }
      if (state.phase === 'rows') return { state, line: tableLine(raw, 'table-row', state.borderKey) }
    }

    return { state: createTableParseState(), line: null }
  }

  if (trimmed.includes('|') && nextRaw !== undefined && isTableSeparator(nextRaw)) {
    return {
      state: { inTable: true, borderKey: 'markdown', phase: 'separator' },
      line: tableLine(raw, 'table-header', 'markdown'),
    }
  }

  const rule = wrappedRule(raw)
  if (rule && (rule.position === 'top' || rule.borderKey === 'ascii') && nextRaw !== undefined
    && isContentForBorder(nextRaw, rule.borderKey)) {
    return {
      state: { inTable: true, borderKey: rule.borderKey, phase: 'header' },
      line: tableLine(raw, 'table-separator', rule.borderKey),
    }
  }

  return { state: createTableParseState(), line: null }
}

export function isTableSeparator(line: string): boolean {
  const value = line.trim()
  if (/^\|?[\s:]*-{3,}[\s:]*(\|[\s:]*-{3,}[\s:]*)*\|?$/.test(value)) return true
  // GFM admite un solo guion por columna; con barras a los lados no se confunde con una lista.
  return /^\|(\s*:?-+:?\s*\|)+$/.test(value)
}

export function parseTableAlignments(line: string): Array<TableAlign | 'default'> {
  return line.split('|').filter(cell => cell.trim()).map(cell => {
    const value = cell.trim()
    if (value.startsWith('::') && value.endsWith('::')) return 'justify'
    if (value.startsWith(':') && value.endsWith(':')) return 'center'
    if (value.endsWith(':')) return 'right'
    if (value.startsWith(':')) return 'left'
    return 'default'
  })
}

export function extractRawTableCells(raw: string): string[] {
  const trimmed = normalizeTablePosts(raw).trim()
  const withoutLeadingPipe = trimmed.startsWith('|') ? trimmed.slice(1) : trimmed
  const content = withoutLeadingPipe.endsWith('|') && !withoutLeadingPipe.endsWith('\\|')
    ? withoutLeadingPipe.slice(0, -1)
    : withoutLeadingPipe
  return splitUnescapedPipes(content).map(cell => cell.trim())
}

/** Parte por las barras de celda sin cortar en las escapadas con barra invertida. */
function splitUnescapedPipes(text: string): string[] {
  const cells: string[] = []
  let current = ''
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '\\' && index + 1 < text.length) {
      current += char + text[index + 1]
      index++
    } else if (char === '|') {
      cells.push(current)
      current = ''
    } else current += char
  }
  cells.push(current)
  return cells
}

export function detectTableBorderKey(lines: ReadonlyArray<Pick<LiveLine, 'raw'>>): TableBorderKey {
  for (const line of lines) {
    const value = line.raw.trim()
    if (/[┌┬┐├┼┤└┴┘│]/u.test(value)) return 'box'
    if (/[╔╦╗╠╬╣╚╩╝║]/u.test(value)) return 'double'
    if (/^\+(?:-+\+)+$/.test(value)) return 'ascii'
    if (value.includes('|')) return 'markdown'
  }
  return TABLE_DEFAULT_BORDER
}

export function extractTableData(lines: LiveLine[]): TableModel {
  let headers: string[] = []
  let rawAligns: Array<TableAlign | 'default'> = []
  const rows: string[][] = []
  const borderKey = detectTableBorderKey(lines)

  for (const line of lines) {
    if (line.blockType === 'table-header') headers = extractRawTableCells(line.raw)
    else if (line.blockType === 'table-separator' && line.tableAlignments?.length) rawAligns = line.tableAlignments
    else if (line.blockType === 'table-row') rows.push(extractRawTableCells(line.raw))
  }

  const colAligns: TableAlign[] = headers.map((_, index) => {
    const alignment = rawAligns[index]
    return alignment && alignment !== 'default' ? alignment : 'left'
  })
  const model = createTableModel(headers, colAligns, borderKey)
  const [margin] = /^\s*/.exec(lines[0]?.raw ?? '')!
  if (margin) model.margin = margin
  // Las celdas que pasan del encabezado se guardan: quien vuelva a escribir la tabla no puede perderlas.
  for (const row of rows) {
    while (row.length < headers.length) row.push('')
    model.rows.push(row)
  }
  return model
}

export function isCompleteTableSelection(lines: LiveLine[]): boolean {
  if (lines.length < 2 || !lines.every(line => line.blockType === 'table-header'
    || line.blockType === 'table-separator'
    || line.blockType === 'table-row')) return false

  const borderKey = detectTableBorderKey(lines)
  const headerIndex = lines.findIndex(line => line.blockType === 'table-header')
  if (borderKey === 'markdown') {
    return headerIndex === 0 && lines[1]?.blockType === 'table-separator'
  }
  return lines.length >= 4
    && headerIndex === 1
    && lines[0]?.blockType === 'table-separator'
    && lines[2]?.blockType === 'table-separator'
    && lines.at(-1)?.blockType === 'table-separator'
}
