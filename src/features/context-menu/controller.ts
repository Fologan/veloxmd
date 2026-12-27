// =============================================================================
// ContextMenuController — clic derecho en el editor.
//
// Si el clic cae fuera de la selección, primero mueve el cursor
// allí; luego pregunta a la ortografía por la palabra bajo el clic y abre el
// menú de `buildEditorMenu`.
// =============================================================================

import {
  buildEditorMenu,
  DEFAULT_CONTEXT_MENU_LABELS,
  selectedTextOf,
  type ContextMenuLabels,
  type LinePosition,
  type MenuEntry,
  type MenuEnv,
  type MenuSelection,
  type MenuSpelling,
  type TableMenuEnv,
} from './build.js'
import { openMenu, type MenuHandle } from './menu-view.js'

export interface SpellingHit {
  word: string
  from: number
  to: number
  suggestions: string[]
}

export interface ContextMenuHost {
  root: HTMLElement
  /** Dónde se monta el menú (por defecto, `document.body`). */
  container?: HTMLElement
  getLines(): string[]
  positionFromPoint(x: number, y: number): LinePosition | null
  getSelection(): MenuSelection | null
  setCaret(line: number, offset: number): void
  spellingAt?(line: number, offset: number): Promise<SpellingHit | null>
  /** La tabla bajo el clic (sus acciones de fila y columna), o `null`. */
  tableAt?(event: MouseEvent | null, position: LinePosition | null): TableMenuEnv | null
}

export type ContextMenuEnv = Omit<MenuEnv, 'table'>

/** Dibuja el menú: por defecto, el del motor; la app puede dar el suyo. */
/** Dibuja un menú en `container`. `editor` es el editor del que sale, por si hay que imitar su aspecto. */
export type RenderMenu = (items: MenuEntry[], x: number, y: number, container: HTMLElement, editor: HTMLElement) => MenuHandle

const compare = (a: LinePosition, b: LinePosition) => a.line - b.line || a.offset - b.offset

function insideSelection(selection: MenuSelection, position: LinePosition): boolean {
  const [from, to] = compare(selection.anchor, selection.head) <= 0
    ? [selection.anchor, selection.head]
    : [selection.head, selection.anchor]
  return compare(from, position) <= 0 && compare(position, to) <= 0
}

export class ContextMenuController {
  private menu: MenuHandle | null = null
  private request = 0
  private readonly labels: ContextMenuLabels
  private readonly onContextMenu = (event: MouseEvent) => {
    // Con Mayús sale el menú del navegador (ahí están las sugerencias de su corrector).
    if (event.defaultPrevented || event.shiftKey) return
    const position = this.host.positionFromPoint(event.clientX, event.clientY)
    const table = this.host.tableAt?.(event, position) ?? null
    if (!position && !table) return
    event.preventDefault()
    void this.open(event.clientX, event.clientY, position, table)
  }

  constructor(
    private readonly host: ContextMenuHost,
    private readonly env: ContextMenuEnv,
    labels: Partial<ContextMenuLabels> = {},
    private readonly render: RenderMenu = openMenu,
  ) {
    this.labels = { ...DEFAULT_CONTEXT_MENU_LABELS, ...labels }
    host.root.addEventListener('contextmenu', this.onContextMenu)
  }

  /** Añade o cambia acciones del entorno (la app las da después de crear el editor). */
  setEnv(partial: Partial<ContextMenuEnv>): void {
    Object.assign(this.env, partial)
  }

  destroy(): void {
    this.request++
    this.host.root.removeEventListener('contextmenu', this.onContextMenu)
    this.close()
  }

  close(): void {
    this.menu?.close()
    this.menu = null
  }

  /**
   * Abre el menú en `x`, `y` (coordenadas de ventana). Sin `position` actúa
   * sobre el cursor: sirve para la tecla Menú o Mayús+F10.
   */
  async open(x: number, y: number, position: LinePosition | null = null, table?: TableMenuEnv | null): Promise<void> {
    const request = ++this.request
    let selection = this.host.getSelection()
    const at = position ?? selection?.head ?? null
    if (!at) return
    if (position && (!selection || !insideSelection(selection, position))) {
      this.host.setCaret(position.line, position.offset)
      selection = { anchor: position, head: position }
    }
    selection ??= { anchor: at, head: at }
    const tableEnv = table === undefined ? (this.host.tableAt?.(null, at) ?? null) : table

    let spelling: MenuSpelling | null = null
    if (this.host.spellingAt) {
      try {
        const hit = await this.host.spellingAt(at.line, at.offset)
        if (hit) spelling = { ...hit, line: at.line }
      } catch {
        spelling = null
      }
    }
    if (request !== this.request) return

    const lines = this.host.getLines()
    const items = buildEditorMenu(
      { lines, at, selection, selectedText: selectedTextOf(lines, selection), spelling },
      { ...this.env, table: tableEnv },
      this.labels,
    )
    this.show(items, x, y)
  }

  /** Abre un menú cualquiera con el mismo aspecto. */
  show(items: MenuEntry[], x: number, y: number): void {
    this.close()
    this.menu = this.render(items, x, y, this.host.container ?? this.host.root.ownerDocument.body, this.host.root)
  }
}
