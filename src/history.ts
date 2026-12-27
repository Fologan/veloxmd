// =============================================================================
// Historial de deshacer — guarda solo las líneas que cambian, no el texto entero.
//
// Reglas de agrupado (las de CodeMirror): lo que se teclea o se
// borra seguido, sin mover el cursor y con menos de medio segundo entre
// pulsaciones, es un solo paso. Enter abre un paso nuevo y lo que se escribe
// detrás se le une. Deshacer devuelve también la selección que había.
// =============================================================================

export interface HistoryPosition {
  line: number
  offset: number
}

export interface HistorySelection {
  anchor: HistoryPosition
  focus: HistoryPosition
}

/** `type` y `delete` se unen al paso anterior; `newline` abre uno al que se puede unir lo siguiente. */
export type EditKind = 'type' | 'delete' | 'newline' | 'other'

interface HistoryStep {
  /** Primera línea que cambia. */
  readonly at: number
  readonly removed: readonly string[]
  readonly inserted: readonly string[]
  readonly before: HistorySelection | null
  readonly after: HistorySelection | null
}

export interface HistoryResult {
  lines: string[]
  selection: HistorySelection | null
}

const MAX_STEPS = 500
const JOIN_WINDOW_MS = 500

/** El tramo de líneas que cambia entre dos textos (por prefijo y sufijo comunes), o `null`. */
export function lineDiff(before: readonly string[], after: readonly string[]): { at: number; removed: string[]; inserted: string[] } | null {
  const shortest = Math.min(before.length, after.length)
  let top = 0
  while (top < shortest && before[top] === after[top]) top++
  if (top === before.length && top === after.length) return null
  let tail = 0
  while (tail < shortest - top && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  return { at: top, removed: before.slice(top, before.length - tail), inserted: after.slice(top, after.length - tail) }
}

function replaceLines(lines: readonly string[], at: number, count: number, insert: readonly string[]): string[] {
  return [...lines.slice(0, at), ...insert, ...lines.slice(at + count)]
}

function samePosition(a: HistoryPosition, b: HistoryPosition): boolean {
  return a.line === b.line && a.offset === b.offset
}

export function sameSelection(a: HistorySelection | null, b: HistorySelection | null): boolean {
  if (!a || !b) return a === b
  return samePosition(a.anchor, b.anchor) && samePosition(a.focus, b.focus)
}

export class History {
  private undoSteps: HistoryStep[] = []
  private redoSteps: HistoryStep[] = []
  private lastKind: EditKind | null = null
  private lastTime = 0

  clear(): void {
    this.undoSteps = []
    this.redoSteps = []
    this.lastKind = null
  }

  /** Corta el agrupado: lo siguiente será un paso nuevo. */
  close(): void {
    this.lastKind = null
  }

  /** Anota el paso de `before` a `after`. No hace nada si el texto es el mismo. */
  record(
    before: readonly string[],
    after: readonly string[],
    selection: { before: HistorySelection | null; after: HistorySelection | null },
    kind: EditKind,
    now = Date.now(),
  ): void {
    const diff = lineDiff(before, after)
    if (!diff) return
    const last = this.undoSteps[this.undoSteps.length - 1]
    const joins = last !== undefined
      && (kind === 'type' || kind === 'delete')
      && this.lastKind !== null && this.lastKind !== 'other'
      && now - this.lastTime < JOIN_WINDOW_MS
      && sameSelection(last.after, selection.before)
    if (joins) {
      const original = replaceLines(before, last.at, last.inserted.length, last.removed)
      const merged = lineDiff(original, after)
      this.undoSteps.pop()
      if (merged) this.undoSteps.push({ ...merged, before: last.before, after: selection.after })
    } else {
      this.undoSteps.push({ ...diff, before: selection.before, after: selection.after })
      if (this.undoSteps.length > MAX_STEPS) this.undoSteps.shift()
    }
    this.redoSteps = []
    this.lastKind = kind
    this.lastTime = now
  }

  /**
   * Un arreglo automático que sigue a una edición (alinear la tabla que se
   * acaba de tocar): se suma al último paso, para que deshacer lo quite con él.
   * No cambia el nº de líneas, así que lo pendiente de rehacer sigue valiendo.
   */
  amend(before: readonly string[], after: readonly string[], selection: { after: HistorySelection | null }): void {
    const last = this.undoSteps[this.undoSteps.length - 1]
    if (!last) return
    const merged = lineDiff(replaceLines(before, last.at, last.inserted.length, last.removed), after)
    this.undoSteps.pop()
    if (merged) this.undoSteps.push({ ...merged, before: last.before, after: selection.after ?? last.after })
  }

  undo(lines: readonly string[]): HistoryResult | null {
    const step = this.undoSteps.pop()
    if (!step) return null
    this.lastKind = null
    this.redoSteps.push(step)
    return { lines: replaceLines(lines, step.at, step.inserted.length, step.removed), selection: step.before }
  }

  redo(lines: readonly string[]): HistoryResult | null {
    const step = this.redoSteps.pop()
    if (!step) return null
    this.lastKind = null
    this.undoSteps.push(step)
    return { lines: replaceLines(lines, step.at, step.removed.length, step.inserted), selection: step.after }
  }

  canUndo(): boolean {
    return this.undoSteps.length > 0
  }

  canRedo(): boolean {
    return this.redoSteps.length > 0
  }

  save(): { undo: readonly unknown[]; redo: readonly unknown[] } {
    return { undo: [...this.undoSteps], redo: [...this.redoSteps] }
  }

  restore(saved: { undo: readonly unknown[]; redo: readonly unknown[] }): void {
    this.undoSteps = [...saved.undo as HistoryStep[]]
    this.redoSteps = [...saved.redo as HistoryStep[]]
    this.lastKind = null
  }
}
