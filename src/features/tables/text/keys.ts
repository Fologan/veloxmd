// =============================================================================
// El teclado y el ratón en una tabla que se escribe como texto.
//
// La tabla es texto como el resto de la nota: aquí solo se lleva el cursor de
// celda en celda y se evita que un descuido la rompa. Cada método dice si se
// ocupó de lo que le llega; si no, lo hace el editor como en cualquier línea.
// =============================================================================

import type { EditKind } from '../../../history.js'
import type { TextChange } from '../../typing/index.js'
import { cellsOf, columnsOf, emptyRow, fillRow, type CellSpan } from './cells.js'
import type { TableLineKind } from './keep-cells.js'

export interface TablePlace { line: number; offset: number }

/** Lo que hace falta del editor. Las posiciones sueltas son del texto entero. */
export interface TableTextHost {
  lines(): readonly string[]
  kindOf(line: number): TableLineKind | undefined
  /** La selección que hay ahora en el texto, o `null`. */
  selection(): { anchor: TablePlace; focus: TablePlace } | null
  /** Posición en el texto entero de un sitio de una línea. */
  flat(line: number, offset?: number): number
  select(anchor: number, head?: number): void
  edit(changes: TextChange[], caret: { anchor: number; head?: number }, kind?: EditKind): void
  isRtl(): boolean
}

/** Cuánto se borra: una letra, una palabra o todo hasta el borde. */
type Reach = 'letter' | 'word' | 'all'

/** Dónde está el cursor: la línea, la celda y lo que hay elegido. */
interface Now {
  lines: readonly string[]
  line: number
  offset: number
  anchor: TablePlace
  isCollapsed: boolean
  cells: CellSpan[]
  /** La celda del cursor; `-1` si está fuera de ellas, como tras la última barra. */
  index: number
}
type InCell = Now & { cell: CellSpan }

/** Lo que usa cada tecla del evento; el teclado de un móvil no lo da entero. */
type KeyLike = Partial<Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>>

const STEPS: Readonly<Record<string, -1 | 1>> = { ArrowUp: -1, ArrowDown: 1 }

export class TableTextKeys {
  constructor(private readonly host: TableTextHost) {}

  /** ¿Está el cursor dentro de una celda? */
  isInCell(): boolean {
    const now = this.look()
    return !!now?.cells[now.index]
  }

  // ── Teclado ───────────────────────────────────────────────────────────────

  handleKey(e: KeyboardEvent): boolean {
    const { key, altKey, ctrlKey, metaKey, shiftKey } = e
    const command = ctrlKey || metaKey
    if (altKey && !command && key in STEPS) {
      const now = this.look()
      return !!now && this.moveLines(now, STEPS[key], shiftKey)
    }
    if (key === 'Backspace' || key === 'Delete') {
      // Mayús+Supr es cortar.
      const now = key === 'Delete' && shiftKey && !command ? null : this.look()
      return !!now && this.erase(now, key === 'Backspace', metaKey ? 'all' : ctrlKey || altKey ? 'word' : 'letter')
    }
    if (altKey || (command && !['Enter', 'ArrowLeft', 'ArrowRight'].includes(key))) return false
    if (!['Enter', 'Tab', 'Home', 'End', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return false
    const now = this.look()
    const cell = now?.cells[now.index]
    return !!now && !!cell && this.pressKey(key, { ...now, cell }, e)
  }

  private pressKey(key: string, now: InCell, e: KeyLike): boolean {
    switch (key) {
      case 'Enter': return this.enter(now, e)
      case 'Tab': return this.tab(now, e.shiftKey ? -1 : 1)
      // Ya en el borde de la celda, al de la fila.
      case 'Home': return this.toEdge(now, e, now.offset === now.cell.from ? now.cells[0].from : now.cell.from)
      case 'End': return this.toEdge(now, e, now.offset === now.cell.to ? now.cells[now.cells.length - 1].to : now.cell.to)
      case 'ArrowUp': return this.toRow(now, e, -1)
      case 'ArrowDown': return this.toRow(now, e, 1)
      default: return this.sideways(now, e, (key === 'ArrowLeft') !== this.host.isRtl() ? -1 : 1)
    }
  }

  /** El teclado de un móvil no dice qué tecla es, solo lo que quiere hacer. */
  handleInput(inputType: string): boolean {
    if (inputType === 'insertParagraph' || inputType === 'insertLineBreak') {
      const now = this.look()
      const cell = now?.cells[now.index]
      return !!now && !!cell && this.enter({ ...now, cell }, {})
    }
    const [, what, way] = /^delete(Content|Word|SoftLine|HardLine)(Back|For)ward$/.exec(inputType) ?? []
    const now = what ? this.look() : null
    return !!now && this.erase(now, way === 'Back', what === 'Content' ? 'letter' : what === 'Word' ? 'word' : 'all')
  }

  /** Con Ctrl, siempre otra fila (con Mayús, encima). */
  private enter(now: InCell, { ctrlKey, metaKey, shiftKey }: KeyLike): boolean {
    const { lines, line, offset, cells } = now
    if (ctrlKey || metaKey) return this.addRow(now, shiftKey)
    // La fila no está cerrada por debajo y el cursor sigue tras su última barra: se está escribiendo a mano.
    if (offset === lines[line].length && !this.isTable(line + 1)) return false
    // Como en una lista, en una vacía al final se acaba.
    const isLast = this.host.kindOf(line) === 'body' && this.rowFrom(line, 1) === null
    if (!isLast || cells.some(({ from, to }) => from < to)) return this.addRow(now)
    const at = this.host.flat(line)
    if (!this.isTable(line + 1)) this.host.edit([{ from: at, to: at + lines[line].length, insert: '\n' }], { anchor: at + 1 }, 'newline')
    else {
      // Una dibujada tiene una raya más bajo la última fila.
      this.host.edit([{ from: at, to: this.host.flat(line + 1), insert: '' }], { anchor: at })
      this.leave(line, 1)
    }
    return true
  }

  private tab(now: InCell, step: -1 | 1): boolean {
    const { line, cells, index } = now
    if (cells[index + step] || (step > 0 && index + 1 < this.columnsAt(line))) return this.choose(line, index + step)
    const next = this.rowFrom(line, step)
    if (next !== null) return this.choose(next, step > 0 ? 0 : -1)
    return step < 0 || this.addRow(now)
  }

  private toEdge({ line, anchor }: InCell, { shiftKey }: KeyLike, edge: number): boolean {
    const at = this.host.flat(line, edge)
    this.host.select(shiftKey ? this.host.flat(anchor.line, anchor.offset) : at, at)
    return true
  }

  /** Con Ctrl va por palabras: eso ya lo sabe hacer el editor, hasta el borde de la celda. */
  private sideways({ lines, line, offset, cells, index, cell }: InCell, { shiftKey, ctrlKey }: KeyLike, step: -1 | 1): boolean {
    const isInside = step < 0 ? offset > cell.from : offset < cell.to
    if (shiftKey || (ctrlKey && isInside)) return false
    if (isInside) {
      // `\|` es una sola letra.
      const isBar = step < 0 ? lines[line].slice(cell.from, offset).endsWith('\\|') : lines[line].startsWith('\\|', offset)
      if (isBar) this.host.select(this.host.flat(line, offset + 2 * step))
      return isBar
    }
    const beside = cells[index + step]
    if (beside) {
      this.host.select(this.host.flat(line, step < 0 ? beside.to : beside.from))
      return true
    }
    const next = this.rowFrom(line, step)
    if (next === null) return this.leave(line, step, step < 0)
    const row = cellsOf(lines[next])
    this.host.select(this.host.flat(next, step < 0 ? row[row.length - 1].to : row[0].from))
    return true
  }

  private toRow({ lines, line, offset, index, cell }: InCell, { shiftKey }: KeyLike, step: -1 | 1): boolean {
    if (shiftKey) return false
    const next = this.rowFrom(line, step)
    if (next === null) {
      // El navegador sabe mejor en qué punto de la línea de al lado cae eso.
      const isBeside = !this.isTable(line + step) && lines[line + step] !== undefined
      return !isBeside && this.leave(line, step)
    }
    const cells = cellsOf(lines[next])
    const { from, to } = cells[index] ?? cells[cells.length - 1]
    this.host.select(this.host.flat(next, Math.min(from + Math.max(0, offset - cell.from), to)))
    return true
  }

  // ── Filas y salidas ───────────────────────────────────────────────────────

  private addRow({ lines, line }: Now, above = false): boolean {
    const row = emptyRow(lines[line], this.columnsAt(line))
    const { from } = cellsOf(row)[0]
    if (above && this.host.kindOf(line) === 'body') {
      const at = this.host.flat(line)
      this.host.edit([{ from: at, to: at, insert: `${row}\n` }], { anchor: at + from }, 'newline')
      return true
    }
    const last = this.host.kindOf(line) === 'header' && this.host.kindOf(line + 1) === 'dashes' ? line + 1 : line
    const at = this.host.flat(last, lines[last].length)
    this.host.edit([{ from: at, to: at, insert: `\n${row}` }], { anchor: at + 1 + from }, 'newline')
    return true
  }

  /** Al texto de encima de la tabla, o al de debajo. En el borde de la nota aún no lo hay: se hace una línea para él. */
  leave(line: number, step: -1 | 1, toEnd = false): boolean {
    const lines = this.host.lines()
    let next = line + step
    while (this.isTable(next)) next += step
    if (lines[next] !== undefined) {
      this.host.select(this.host.flat(next, toEnd ? lines[next].length : 0))
      return true
    }
    const at = step < 0 ? 0 : this.host.flat(lines.length - 1, lines[lines.length - 1].length)
    this.host.edit([{ from: at, to: at, insert: '\n\n' }], { anchor: step < 0 ? 0 : at + 2 }, 'newline')
    return true
  }

  /** Elige todo lo que dice una celda. Una fila puede tener menos que el encabezado: si es una de esas, se escribe. */
  choose(line: number, index: number): boolean {
    const row = this.host.lines()[line] ?? ''
    const cell = cellsOf(row).at(index)
    if (cell) {
      this.host.select(this.host.flat(line, cell.from), this.host.flat(line, cell.to))
      return true
    }
    const full = fillRow(row, index + 1)
    const end = this.host.flat(line, row.length)
    this.host.edit([{ from: end, to: end, insert: full.slice(row.length) }], { anchor: this.host.flat(line) + cellsOf(full)[index].from })
    return true
  }

  /**
   * Mueve líneas, o las repite. Las de una tabla no salen de ella ni pasan sobre
   * su encabezado; las demás van a su otro lado: entre sus filas la partirían.
   */
  private moveLines({ lines, line, offset, anchor }: Now, step: -1 | 1, copies: boolean): boolean {
    const [first, last] = [Math.min(line, anchor.line), Math.max(line, anchor.line)]
    const chosen = Array.from({ length: last - first + 1 }, (_, i) => this.host.kindOf(first + i))
    const beside = step < 0 ? first - 1 : last + 1
    if (chosen.some((kind) => kind)) return !(chosen.every((kind) => kind === 'body') && (copies || this.host.kindOf(beside) === 'body'))
    if (copies || !this.isTable(beside)) return false
    let far = beside
    while (this.isTable(far + step)) far += step
    const textOf = (from: number, to: number) => lines.slice(from, to + 1).join('\n')
    const [from, to] = [Math.min(first, far), Math.max(last, far)]
    const moved = textOf(first, last)
    const table = step < 0 ? textOf(far, beside) : textOf(beside, far)
    const shift = step * (table.length + 1)
    this.host.edit(
      [{ from: this.host.flat(from), to: this.host.flat(to, lines[to].length), insert: step < 0 ? `${moved}\n${table}` : `${table}\n${moved}` }],
      { anchor: this.host.flat(anchor.line, anchor.offset) + shift, head: this.host.flat(line, offset) + shift },
    )
    return true
  }

  // ── Borrar ────────────────────────────────────────────────────────────────

  /** Borra sin pasar sobre una barra ni juntar a la tabla lo que tiene al lado, donde no se vería. */
  private erase(now: Now, backward: boolean, reach: Reach): boolean {
    const { lines, line, offset, isCollapsed, cells, index } = now
    if (!isCollapsed) return false
    const cell = cells[index]
    if (cell) return this.eraseInCell({ ...now, cell }, backward, reach)
    const step = backward ? -1 : 1
    if (this.isTable(line) || !this.isTable(line + step)) return false
    const { length } = lines[line]
    if (lines[line].trim()) return offset === (backward ? 0 : length)
    // Una línea vacía se va, salvo que al otro lado haya otra tabla: serían una.
    const row = this.isTable(line - step) ? null : this.rowFrom(line, step)
    if (row === null) return true
    const near = cellsOf(lines[row]).at(backward ? -1 : 0)!
    const at = this.host.flat(line)
    if (backward) this.host.edit([{ from: at - 1, to: at + length, insert: '' }], { anchor: this.host.flat(row, near.to) }, 'delete')
    else this.host.edit([{ from: at, to: at + length + 1, insert: '' }], { anchor: this.host.flat(row, near.from) - length - 1 }, 'delete')
    return true
  }

  private eraseInCell({ lines, line, offset, cells, index, cell }: InCell, backward: boolean, reach: Reach): boolean {
    const at = this.host.flat(line)
    const text = backward ? lines[line].slice(cell.start, offset) : lines[line].slice(offset, cell.end)
    if (!text.trim()) {
      // Con más celdas que el encabezado sobra una barra, como la que se teclea sin querer.
      if (!cells[index + (backward ? -1 : 1)] || cells.length <= this.columnsAt(line)) return true
      const bar = at + (backward ? cell.start - 1 : cell.end)
      this.host.edit([{ from: bar, to: bar + 1, insert: '' }], { anchor: at + offset - (backward ? 1 : 0) }, 'delete')
      return true
    }
    const next = {
      letter: backward ? /\\\|$/ : /^\\\|/,
      word: backward ? /\S+\s*$/ : /^\s*\S+/,
      all: /.*/,
    }[reach].exec(text)
    if (!next) return false
    const gone = next[0].length
    const [from, to] = backward ? [Math.max(offset - gone, cell.from), offset] : [offset, Math.min(offset + gone, cell.to)]
    this.host.edit([{ from: at + from, to: at + to, insert: '' }], { anchor: at + from }, 'delete')
    return true
  }

  /** El teclado de un móvil también escribe por su cuenta y avisa después: lo elegido se va antes, celda a celda. */
  beforeComposition(): void {
    const now = this.look()
    if (!now || now.isCollapsed) return
    const { flat } = this.host
    const ends = [flat(now.anchor.line, now.anchor.offset), flat(now.line, now.offset)]
    this.host.edit([{ from: Math.min(...ends), to: Math.max(...ends), insert: '' }], { anchor: Math.min(...ends) }, 'delete')
  }

  // ── Ratón ─────────────────────────────────────────────────────────────────

  /** El tercer clic elige la línea, que aquí es la fila: mejor todo lo que dice la celda. */
  handleTripleClick(target: Element): boolean {
    const line = Number(target.closest<HTMLElement>('[data-line]')?.dataset.line ?? NaN)
    if (!this.isTable(line)) return false
    const now = this.look()
    return !!now?.cells[now.index] && this.choose(now.line, now.index)
  }

  /** Clic por debajo de una tabla que acaba la nota: allí se sigue escribiendo fuera de ella. */
  handleClickBelow(): boolean {
    const last = this.host.lines().length - 1
    return this.isTable(last) && this.leave(last, 1)
  }

  /** Clic a un lado de una fila dibujada: a su celda más cercana. */
  handleClickBeside(line: number, before: boolean): boolean {
    const cell = cellsOf(this.host.lines()[line] ?? '').at(before ? 0 : -1)
    if (!cell) return false
    this.host.select(this.host.flat(line, cell.to))
    return true
  }

  /** Lo que se escribiera junto a las barras de una fila quedaría fuera de ella: el cursor va al texto de la celda más cercana. */
  settle(): void {
    const now = this.look()
    if (!now?.isCollapsed || !this.isTable(now.line)) return
    const { lines, line, offset, cells, index } = now
    if (cells.length) {
      const cell = cells[index] ?? (offset < cells[0].start ? cells[0] : cells[cells.length - 1])
      const inside = Math.min(Math.max(offset, cell.from), cell.to)
      if (inside !== offset) this.host.select(this.host.flat(line, inside))
      return
    }
    // Entre los guiones de debajo del encabezado se elige cómo se alinea una columna.
    if (lines[line].includes('-') && offset > 0 && offset < lines[line].length) return
    const row = this.rowFrom(line, -1) ?? this.rowFrom(line, 1)
    const cell = row === null ? null : cellsOf(lines[row]).at(offset ? -1 : 0)
    if (row !== null && cell) this.host.select(this.host.flat(row, offset ? cell.to : cell.from))
  }

  // ── Dónde está el cursor ──────────────────────────────────────────────────

  /** `null` si no hay ninguna tabla donde está el cursor (o empieza lo elegido) ni en la línea de al lado. */
  private look(): Now | null {
    const selection = this.host.selection()
    if (!selection) return null
    const { anchor, focus: { line, offset } } = selection
    if (![line, anchor.line].some((at) => [-1, 0, 1].some((step) => this.isTable(at + step)))) return null
    const lines = this.host.lines()
    const cells = this.isRow(line) ? cellsOf(lines[line]) : []
    return {
      lines, line, offset, anchor, cells,
      isCollapsed: anchor.line === line && anchor.offset === offset,
      index: cells.findIndex(({ start, end }) => start <= offset && offset <= end),
    }
  }

  private isTable(line: number): boolean {
    return this.host.kindOf(line) !== undefined
  }

  private isRow(line: number): boolean {
    const kind = this.host.kindOf(line)
    return kind === 'header' || kind === 'body'
  }

  /** La fila que va `step` líneas más allá, saltando la raya de debajo del encabezado. */
  private rowFrom(line: number, step: -1 | 1): number | null {
    let next = line + step
    while (this.host.kindOf(next) === 'dashes') next += step
    return this.isRow(next) ? next : null
  }

  private columnsAt(line: number): number {
    const lines = this.host.lines()
    let dashes = this.host.kindOf(line) === 'header' ? line + 1 : line
    while (this.host.kindOf(dashes) === 'body') dashes--
    return this.host.kindOf(dashes) === 'dashes' ? columnsOf(lines[dashes]) : cellsOf(lines[line]).length
  }
}
