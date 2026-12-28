// =============================================================================
// LiveEditorPlus — extends LiveEditor with all markdown features
// =============================================================================

import { LiveEditor, type EditorOptions, type EditSource, type LiveOptions, type PropertiesMode } from './editor.js'
import type { TableMenuEnv } from './features/context-menu/index.js'
import type { LiveLine, LiveSegment } from './types.js'
import { DocumentParser, parseLiveDocumentPlus } from './parse-block-plus.js'
import { createSegmentNodePlus, renderLineElementPlus, type RenderPlusOptions } from './render-plus.js'
import { CALLOUT_HIDDEN, CalloutFolds } from './features/callouts/index.js'
import { toggleTaskLine } from './features/tasks/index.js'
import type { TextChange, TextEdit, TextState } from './features/typing/index.js'
import { DETAILS_HIDDEN, DetailsFolds } from './features/details/index.js'
import { FootnoteRefs } from './features/footnotes/index.js'
import { findTableBlockRange } from './features/tables/line.js'
import { docOf } from './dom-env.js'
import { ViewPool } from './view-pool.js'
import {
  drawnTableRowAt,
  extractTableData,
  fitting,
  formatCells,
  isTableBlockType,
  keepCells,
  placeTable,
  portableTableTextForSelection,
  revealTableSource,
  setupHybridTableOverlays,
  shiftTableOverlays,
  tableActionsAt,
  TableEditController,
  TableTextKeys,
  type GuardedEdit,
  type TableAction,
  type TableActionId,
  type TableBoundaryExit,
  type TableEditResult,
  type TableLineKind,
  type TableNote,
  type TableSelection,
  type TableTextSpan,
} from './features/tables/index.js'
import { hostVisualBlocks, VisualBlockController } from './features/visual-blocks/index.js'

const TABLE_KINDS: Readonly<Record<string, TableLineKind>> = {
  'table-header': 'header',
  'table-separator': 'dashes',
  'table-row': 'body',
}

/** Lo que se deja ver a los lados del cursor en una tabla que no cabe. */
const WIDE_TABLE_MARGIN = 40

/** El campo que tiene el foco mientras hay celdas elegidas en una tabla dibujada. */
const CHOSEN_CELLS = '.veloxmd-table-sink'

export class LiveEditorPlus extends LiveEditor {

  private readonly details = new DetailsFolds()
  private tableEdit: TableEditController | null = null
  private declare documentParser: DocumentParser | undefined
  private declare footnotes: FootnoteRefs | undefined
  private visualBlocks: VisualBlockController | null = null
  /** Se destapó un bloque dibujado para llevar allí la selección: hay que volver a dibujarlo al salir. */
  private visualRevealed = false
  /** La tabla en edición está cambiando ella misma su bloque. */
  private applyingTable = false
  /** Un cambio ajeno a la tabla en edición la movió o la reescribió. */
  private tableStale = false
  /** Activar una tabla la alinea: no es una edición de quien escribe. */
  private aligningTable = false
  /** Se vacía lo elegido para componer ahí una palabra: la tabla se alinea cuando esté entera. */
  private aboutToCompose = false
  /** La tabla que sigue abierta aunque el foco esté más arriba: ahí acaba lo que se elige. */
  private openTable: HTMLElement[] | null = null
  private readonly tableKeys = new TableTextKeys({
    lines: () => this.lines,
    kindOf: (line) => this.tableKindOf(line),
    selection: () => this.saveSelection(),
    flat: (line, offset = 0) => this._lineOffsetToFlat(line, offset) ?? 0,
    select: (anchor, head) => this.select(anchor, head),
    edit: (changes, { anchor, head = anchor }, kind) => {
      this.focusRoot()
      this.applyTextEdit({ changes, anchor, head }, kind)
    },
    isRtl: () => this.getSettings().direction === 'rtl',
  })
  private readonly callouts = new CalloutFolds()
  private readonly views = new ViewPool()
  private properties: PropertiesMode = 'visible'

  constructor(container: HTMLElement, options?: EditorOptions) {
    super(container, options)
    this.root.addEventListener('mousedown', (event) => this.onDrawnMouseDown(event), true)
    // Tras un clic sobre lo elegido, el navegador coloca el cursor después.
    this.root.addEventListener('click', () => {
      if (this.saveSelection() && this.selectionIsEmpty()) this.settleInCell()
      else setTimeout(() => this.settleInCell())
    })
    this.root.addEventListener('keyup', ({ key }) => {
      if (/^(Arrow|Home$|End$|Page)/.test(key)) this.settleInCell()
    })
    this.setProperties(options?.properties ?? 'visible')
    this.start(options)
  }

  override setOptions(options: LiveOptions): void {
    const { tables } = this.getSettings()
    super.setOptions(options)
    if (this.getSettings().tables !== tables) this.onTablesModeChange()
    if (options.properties) this.setProperties(options.properties)
  }

  override destroy(): void {
    this.views.collect(this.root)
    this.views.dispose()
    this.visualBlocks?.destroy()
    this.tableEdit?.destroy()
    super.destroy()
  }

  private getVisualBlocks(): VisualBlockController {
    this.visualBlocks ??= new VisualBlockController({ features: hostVisualBlocks(this.hooks), labels: this.labels.render })
    return this.visualBlocks
  }

  private getFootnotes(): FootnoteRefs {
    this.footnotes ??= new FootnoteRefs(this.labels.render.missingFootnote)
    return this.footnotes
  }

  private setupVisualBlocks(): void {
    if (this.viewMode !== 'hybrid') return
    this.visualRevealed = false
    this.runWithMutationSyncSuppressed(() => {
      this.getVisualBlocks().sync(
        this.root,
        this.lines,
        'hybrid',
        (start, end, replacement) => this.replaceLineRange(start, end, replacement),
        (line) => this.lineEls[line] ?? null,
        this.parsed,
      )
    })
  }

  private getTableEdit(): TableEditController {
    if (!this.tableEdit) {
      this.tableEdit = new TableEditController(this.wrapper, this.getToolbarElement(), this.labels.tables)
      this.tableEdit.onAction((action) => this.handleTableAction(action))
      this.tableEdit.onNeedRerender((newLines, selection) => this.applyTableLines(newLines, selection))
      this.tableEdit.onEdit((result) => this.applyTableEdit(result))
      this.root.addEventListener('beforeinput', () => {
        if (!this.composing) this.activeTable()?.snap(this.root)
      }, true)
    }
    return this.tableEdit
  }

  protected override parseDocument(rawLines: string[]): LiveLine[] {
    // El primer pintado ocurre mientras se construye la clase base.
    this.documentParser ??= new DocumentParser()
    return this.documentParser.parse(rawLines)
  }

  protected override createNode(seg: LiveSegment): Node {
    return createSegmentNodePlus(seg, this.renderOptions())
  }

  protected override renderLine(line: LiveLine, index: number): HTMLElement {
    return renderLineElementPlus(line, index, this.renderOptions())
  }

  private renderOptions(): RenderPlusOptions {
    const source = this.viewMode === 'source'
    return {
      citationMode: source ? 'raw' : 'badge',
      mode: source ? 'source' : 'hybrid',
      hooks: this.hooks,
      labels: this.labels.render,
      // El primer pintado ocurre mientras se construye la clase base.
      reuseView: this.views?.take,
    }
  }

  /** La tabla en edición, al día con el texto; `null` si no hay ninguna. */
  private activeTable(): TableEditController | null {
    if (!this.tableEdit?.isActive()) return null
    if (this.tableStale) {
      this.tableStale = false
      const range = this.focusedBlockRange
      if (range && isTableBlockType(this.parsed[range[0]]?.blockType ?? '')) this.activateTableEdit(range)
      else this.tableEdit.deactivate()
    }
    return this.tableEdit.isActive() ? this.tableEdit : null
  }

  protected override onKeyDown(e: KeyboardEvent): void {
    if (e.target instanceof Element && e.target.matches(CHOSEN_CELLS)) {
      // Con celdas elegidas solo llega aquí lo que no es de ellas. Deshacer y buscar son de la nota.
      if (!/^[zyf]$/i.test(e.key) || !(e.ctrlKey || e.metaKey)) return
      this.focusRoot()
    }
    // Con Ctrl (deshacer, rehacer…) no hace falta: la tabla se pondrá al día después.
    // Mientras se compone una palabra, Enter y las flechas son de sus sugerencias.
    const isElsewhere = this.composing || e.isComposing || this.tableStale && (e.ctrlKey || e.metaKey)
    const table = isElsewhere ? null : this.activeTable()
    if (table && this.tableEdit) {
      const handled = this.tableEdit.handleKey(e)
      if (handled) {
        e.preventDefault()
        if (handled !== true) this.applyTableEdit(handled)
        return
      }
      if (e.key === 'Tab') {
        e.preventDefault()
        const range = this.tableEdit.navigateTab(e.shiftKey)
        if (range) this._restoreCursorRange(range.start, range.end)
        return
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault()
        const boundaryExit = this.tableEdit.getEnterBoundaryExit()
        if (boundaryExit) {
          this.insertParagraphOutsideTable(boundaryExit)
          return
        }
        const newLines = this.tableEdit.insertRowBelow()
        if (newLines) this.applyTableLines(newLines)
        return
      }
      if (e.key === 'Escape') { e.preventDefault(); this.root.blur(); return }
    }
    super.onKeyDown(e)
  }

  protected override handlesTextInputNatively(): boolean {
    // La tabla relee y reformatea su propia celda tras cada tecla. Solo acierta con lo que
    // entra donde está el cursor: lo que sustituye a algo, o va en varios sitios, no.
    return this.activeTable() !== null && this.selectionIsEmpty() && !this.extraCursors.length
  }

  protected override copiesWholeLine(): boolean {
    // En una tabla, copiar sin selección se llevaría una fila con sus bordes.
    return !this.tableEdit?.isActive()
  }

  protected override onInput(): void {
    // Redibujar la tabla a mitad de una palabra que se compone repetiría sus letras.
    if (!this.composing && this.tableEdit?.isActive() && this.tableEdit.hasPendingSnap()) {
      const pos = this.tableEdit.handleInput(this.root)
      if (pos) {
        this.commitManagedDomInput(pos)
        return
      }
    }
    super.onInput()
  }

  protected override onSelectionChange(): void {
    // El foco fue al campo de las celdas elegidas: el cursor no ha entrado en la tabla.
    if (this.hasChosenCells()) return
    super.onSelectionChange()
    if (!this.tableStale) this.tableEdit?.syncActiveCellFromSelection(this.root)
    this.followWideTable()
  }

  /** Una tabla alineada no se parte: si es más ancha que la página, se desplaza con el cursor. */
  private followWideTable(): void {
    const range = this.tableEdit?.isActive() ? this.focusedBlockRange : null
    const row = range && this.lineEls[range[0]]
    const isWide = !!row && row.scrollWidth > row.clientWidth
    this.root.classList.toggle('live-tables-wide', isWide)
    const caret = isWide ? this.caretTarget()?.rect : null
    if (!caret) return
    const page = this.root.getBoundingClientRect()
    if (caret.left < page.left) this.root.scrollLeft -= page.left - caret.left + WIDE_TABLE_MARGIN
    else if (caret.right > page.right) this.root.scrollLeft += caret.right - page.right + WIDE_TABLE_MARGIN
  }

  protected override onFocusSettled(from: number, to: number): void {
    // Un gráfico que se abrió porque la selección pasaba por él se vuelve a dibujar al dejarlo.
    if (this.visualRevealed && (this.isLineFocused(to) || from === to)) this.setupVisualBlocks()
  }

  private handleTableAction(action: TableAction): void {
    const newLines = this.activeTable()?.executeAction(action)
    if (newLines) this.applyTableLines(newLines)
  }

  private applyTableLines(newLines: string[], selection?: TableSelection | null): void {
    if (!this.tableEdit?.getBlockRange()) return
    const model = this.tableEdit.getModel()
    const [start, end] = this.tableEdit.getBlockRange()!
    // Re-activate the controller with updated block range
    const newEnd = start + newLines.length
    this.applyingTable = true
    const table = this.tableEdit
    const oldLines = this.lines.slice(start, end)
    const replace = () => this.replaceLineRange(start, end, newLines, { cosmetic: this.aligningTable, after: selection })
    try {
      if (!this.aligningTable) replace()
      else {
        this.keepExtraCursors(replace, ({ line, offset }) => {
          const [before, after] = [oldLines[line - start], newLines[line - start]]
          return { line, offset: before === undefined || after === undefined ? offset : table.mapLineOffset(before, after, offset) }
        })
      }
    } finally {
      this.applyingTable = false
    }
    // Al alinearse puede juntarse con la línea de arriba, que ahora tiene separador debajo.
    const range = findTableBlockRange(this.parsed, start) ?? [start, newEnd]
    this.focusBlock(range)
    if (this.viewMode === 'hybrid') revealTableSource(this.root, range[0], range[1])
    if (range[0] === start && range[1] === newEnd) this.tableEdit.activate(this.root, range, model ?? extractTableData(parseLiveDocumentPlus(newLines)))
    else this.activateTableEdit(range)
    this.restoreManagedSelection(selection)
  }

  /** Aplica un cambio pedido por la tabla activa como un único paso de deshacer. */
  private applyTableEdit(result: TableEditResult): void {
    const tableEdit = this.tableEdit
    const range = tableEdit?.getBlockRange()
    if (!tableEdit || !range) return
    const caret = result.caret ? { anchor: result.caret, focus: result.caret } : null
    if (result.removed) {
      tableEdit.deactivate()
      this.focusedBlockRange = null
      this.focusedLine = -1
      this.replaceLineRange(range[0], range[1], result.lines ?? [''])
      this.restoreManagedSelection(caret)
      this.onSelectionChange()
      return
    }
    if (result.lines) this.applyTableLines(result.lines, caret)
    else this.restoreManagedSelection(caret)
  }

  /** ¿Se puede ejecutar esta acción de tabla en la posición del cursor? */
  canRunTableAction(action: TableActionId): boolean {
    const table = this.activeTable()
    if (table) return table.canRunAction(action)
    const cursor = this.saveCursor()
    return !!cursor && !!tableActionsAt(this.lines, cursor.line, cursor.offset)?.can(action)
  }

  /** Filas y columnas del menú de clic derecho cuando el clic cae en una tabla. */
  protected override tableMenuAt(position: { line: number; offset: number } | null): TableMenuEnv | null {
    // Sobre el overlay de una tabla (hybrid) el clic ya puso el cursor en la celda.
    const at = position ?? (this.isTableFocused() ? this.saveCursor() : null)
    if (!at || !tableActionsAt(this.lines, at.line, at.offset)) return null
    return {
      can: (action) => this.canRunTableAction(action as TableActionId),
      run: (action) => {
        this.focusRoot()
        this.runTableAction(action as TableActionId)
      },
    }
  }

  /** Acción de tabla en la posición del cursor (menú contextual, paleta); un solo paso de deshacer. */
  override runTableAction(action: TableActionId): boolean {
    const table = this.activeTable()
    if (table) {
      const result = table.runAction(action)
      if (!result) return false
      this.applyTableEdit(result)
      return true
    }
    const cursor = this.saveCursor()
    const context = cursor ? tableActionsAt(this.lines, cursor.line, cursor.offset) : null
    if (!context?.can(action)) return false
    const result = context.apply(action)
    this.replaceLineRange(result.startLine, result.endLine, result.lines)
    this.restoreCursor(result.caret)
    return true
  }

  private insertParagraphOutsideTable(side: TableBoundaryExit): void {
    const tableEdit = this.tableEdit
    if (!tableEdit) return
    const range = tableEdit.getBlockRange()
    if (!range) return
    const line = side === 'before' ? range[0] : range[1]

    tableEdit.deactivate()
    this.replaceLineRange(line, line, [''])
    const selection = { anchor: { line, offset: 0 }, focus: { line, offset: 0 } }
    this.restoreManagedSelection(selection)
    this.onSelectionChange()
  }

  // ---------------------------------------------------------------------------
  // Lo que se dibuja encima del texto: desplegables, tablas y bloques visuales
  // ---------------------------------------------------------------------------

  /** Vuelve a pedir a la app lo que dibuja (imágenes, notas incrustadas…): algo cambió fuera de este texto. */
  refreshViews(): void {
    this.keepViews(this.root)
    this.views.dispose()
    this.repaint()
  }

  protected override beforeFullRender(): void {
    this.visualBlocks?.destroy()
    this.keepViews(this.root)
  }

  /** Aparta los dibujos de la app antes de repintar, para volver a usarlos. */
  private keepViews(...containers: ParentNode[]): void {
    if (this.views) this.runWithMutationSyncSuppressed(() => containers.forEach((container) => this.views.collect(container)))
  }

  /** Clic en algo dibujado que hace algo: una casilla, la flecha de un aviso, la cabecera de las propiedades. */
  private onDrawnMouseDown(event: MouseEvent): void {
    if (event.button !== 0 || this.viewMode !== 'hybrid' || !(event.target instanceof Element)) return
    const target = event.target.closest<HTMLElement>('.live-checkbox, .live-callout-fold, .live-properties-heading')
    const lineEl = target?.closest<HTMLElement>('.live-line')
    if (!target || !lineEl) return
    const line = Number(lineEl.dataset.line)
    if (target.classList.contains('live-checkbox')) {
      // En la línea del cursor la casilla es texto que se edita.
      if (lineEl.classList.contains('focused') || !this.toggleTask(line)) return
    } else if (target.classList.contains('live-callout-fold')) {
      if (this.callouts.toggle(line)) this.callouts.paint(this.lineEls)
    } else {
      this.foldProperties()
    }
    event.preventDefault()
    event.stopPropagation()
  }

  /** Marca o desmarca la tarea de `line`, sin mover el cursor. */
  toggleTask(line: number): boolean {
    const next = toggleTaskLine(this.parsed[line])
    if (next === null || !this.getSettings().editable) return false
    this.replaceLineRange(line, line + 1, [next])
    return true
  }

  /** Propiedades de la nota: como panel, ocultas o como texto. */
  setProperties(mode: PropertiesMode): void {
    this.properties = mode
    this.root.classList.toggle('live-properties-hidden', mode === 'hidden')
    this.root.classList.toggle('live-properties-source', mode === 'source')
  }

  private hasProperties(): boolean {
    return this.parsed[0]?.blockType === 'frontmatter-open'
  }

  propertiesFolded(): boolean {
    return this.hasProperties() && this.getFolds()[0] === 0
  }

  /** Pliega (`true`), despliega (`false`) o alterna las propiedades. `false` si no había nada que cambiar. */
  override foldProperties(folded = !this.propertiesFolded()): boolean {
    return this.hasProperties() && folded !== this.propertiesFolded() && this.toggleFold(0)
  }

  private isPropertyHidden(line: number): boolean {
    return this.properties === 'hidden' && this.parsed[line]?.blockType.startsWith('frontmatter-') === true
  }

  protected override onFullRender(): void {
    this.views?.dispose()
    if (this.viewMode === 'hybrid') {
      this.callouts.update(this.parsed, this.lineEls)
      this.details.update(this.parsed, this.lineEls)
      this.getFootnotes().update(this.root, this.parsed)
      this.setupTableBlocksInRange(0, this.parsed.length)
      this.setupVisualBlocks()
    }
    this.tableStale = this.tableEdit?.isActive() ?? false
  }

  protected override beforeIncrementalRender(start: number, end: number): boolean {
    // Las líneas que tapa un gráfico están fuera del DOM: hay que devolverlas para sustituirlas.
    this.visualBlocks?.release(start, end)
    this.keepViews(...this.lineEls.slice(start, end))
    return true
  }

  protected override onIncrementalRender(start: number, end: number, shift: number): void {
    const oldEnd = end - shift
    if (shift !== 0) {
      this.visualBlocks?.shift(oldEnd, shift)
      shiftTableOverlays(this.root, oldEnd, shift)
      this.details.shift(oldEnd, shift)
      this.callouts.shift(oldEnd, shift)
    }
    this.views.dispose()
    if (this.viewMode === 'hybrid') {
      this.callouts.update(this.parsed, this.lineEls)
      this.details.update(this.parsed, this.lineEls)
      this.getFootnotes().update(this.root, this.parsed, this.lineEls.slice(start, end))
      this.setupTableBlocksInRange(start, end)
      this.setupVisualBlocks()
    }
    const table = this.tableEdit?.getBlockRange()
    if (table && !this.applyingTable && (shift !== 0 ? table[1] > start : start < table[1] && end > table[0])) this.tableStale = true
  }

  /** Tras editar dentro de una tabla, sus columnas se vuelven a alinear. */
  protected override onEditSettled(): void {
    if (!this.aboutToCompose) this.activeTable()
  }

  private isTableFocused(): boolean {
    return this.focusedBlockRange !== null && this.tableKindOf(this.focusedBlockRange[0]) !== undefined
  }

  private activateTableEdit(range: [number, number]): void {
    if (this.getSettings().tables === 'text') return
    this.tableStale = false
    this.aligningTable = true
    try {
      this.getTableEdit().activate(this.root, range, extractTableData(this.parsed.slice(range[0], range[1])))
    } finally {
      this.aligningTable = false
    }
  }

  protected override isDrawnLine(line: number): boolean {
    if (this.viewMode !== 'hybrid') return false
    const el = this.lineEls[line]
    return !!el && (this.visualBlocks?.covers(line) === true || el.style.display === 'none'
      || el.classList.contains(DETAILS_HIDDEN) || el.classList.contains(CALLOUT_HIDDEN) || this.isPropertyHidden(line))
  }

  protected override revealHiddenLine(line: number): void {
    super.revealHiddenLine(line)
    if (this.visualBlocks?.covers(line)) {
      this.runWithMutationSyncSuppressed(() => this.visualBlocks?.release(line, line + 1))
      this.visualRevealed = true
    }
    if (this.lineEls[line]?.classList.contains(CALLOUT_HIDDEN)) {
      this.callouts.reveal(line)
      this.callouts.paint(this.lineEls)
    }
    if (this.lineEls[line]?.classList.contains(DETAILS_HIDDEN)) this.details.reveal(line)
  }

  protected override onBlockFocusChange(oldRange: [number, number] | null, newRange: [number, number] | null): void {
    if (this.viewMode === 'hybrid') {
      this.details.paint()
      this.callouts.paint(this.lineEls)
    }
    if (!oldRange && !newRange) {
      if (this.visualRevealed) this.setupVisualBlocks()
      if (this.tableEdit?.isActive()) this.tableEdit.deactivate()
      return
    }
    this.setupVisualBlocks()
    const isTable = (range: [number, number]) => isTableBlockType(this.parsed[range[0]]?.blockType ?? '')

    // También las tablas de dentro de un desplegable que ahora se ve como texto.
    if (newRange && this.viewMode === 'hybrid') revealTableSource(this.root, newRange[0], newRange[1])
    // Table edit controller — activate/deactivate on any mode
    if (newRange && isTable(newRange)) this.activateTableEdit(newRange)
    else this.tableEdit?.deactivate()

    if (this.viewMode === 'hybrid' && oldRange) this.setupTableBlocksInRange(oldRange[0], oldRange[1])
  }

  /**
   * Lo que se elige desde una tabla hacia arriba empieza fuera de ella, y ahí
   * está el foco. Si la tabla se dibujara, su texto quedaría escondido y el
   * navegador llevaría el final de lo elegido a debajo de ella.
   */
  protected override focusLine(line: number): void {
    const selection = line >= 0 ? this.saveSelection() : null
    const last = selection ? Math.max(selection.anchor.line, selection.focus.line) : line
    const range = this.tableKindOf(last) ? this.multiLineBlockAt(last) : null
    const [before] = this.openTable ?? []
    this.openTable = range && range[0] > line ? this.lineEls.slice(range[0], range[1]) : null
    super.focusLine(line)
    if (line < 0) this.root.classList.remove('live-tables-wide')
    const [now] = this.openTable ?? []
    if (before === now) return
    const { focusedBlockRange } = this
    this.markFocused(this.lineEls.slice(focusedBlockRange?.[0] ?? line, focusedBlockRange?.[1] ?? line + 1), focusedBlockRange)
    if (this.viewMode !== 'hybrid') return
    this.runWithMutationSyncSuppressed(() => {
      for (const first of [before, now]) {
        const at = first?.isConnected ? Number(first.dataset.line) : -1
        if (at >= 0) this.setupTableBlocksInRange(at, at + 1)
      }
    })
  }

  protected override markFocused(elements: Iterable<HTMLElement>, range: [number, number] | null): void {
    super.markFocused([...elements, ...(this.openTable ?? [])], range)
  }

  // ---------------------------------------------------------------------------
  // Tablas: ninguna edición pierde una celda, y con `tables: 'text'` se
  // escriben como el texto que son
  // ---------------------------------------------------------------------------

  private tableKindOf(line: number): TableLineKind | undefined {
    return TABLE_KINDS[this.parsed[line]?.blockType ?? '']
  }

  private tableNote(): TableNote {
    return { lines: this.lines, kindOf: (line) => this.tableKindOf(line) }
  }

  private lineAt(flat: number): number {
    return this._flatToLineOffset(flat)?.line ?? 0
  }

  protected override writesInTable(changes: readonly TextChange[]): boolean {
    return changes.some(({ from, to }) => {
      const [first, last] = [this.lineAt(from), this.lineAt(to)]
      // Hasta el principio de una línea es toda la de antes.
      return [first, last, Math.max(first, last - 1)].some((line) => this.tableKindOf(line))
    })
  }

  protected override guardEdit(edit: GuardedEdit, source: EditSource): GuardedEdit | null {
    const { kind, repeated, command, replaced, pasted } = source
    if (!this.writesInTable(edit.changes)) {
      const [{ from }] = edit.changes
      // En un bloque de código, una tabla es código.
      return pasted && edit.changes.length === 1 && !this.multiLineBlockAt(this.lineAt(from)) ? placeTable(this.lines, edit) : edit
    }
    const note = this.tableNote()
    const fits = command ? fitting(note, edit, command) : edit
    return fits && keepCells(note, fits, { pasted: kind !== 'type', command: !!command, repeated, replaced })
  }

  protected override editPerCell(rule: (state: TextState) => TextEdit | null, state: TextState): TextEdit | null | undefined {
    const { anchor, head } = state
    if (anchor === head) return undefined
    const last = this.lineAt(Math.max(anchor, head))
    for (let line = this.lineAt(Math.min(anchor, head)); line <= last; line++) {
      if (this.tableKindOf(line)) return formatCells(this.tableNote(), rule, state)
    }
    return undefined
  }

  /** Dentro de una tabla no cabe un bloque; alrededor de toda ella, sí. */
  protected override takesBlocks(): boolean {
    const selection = this.saveSelection() ?? this.remembered
    if (!selection) return true
    const [first, last] = [selection.anchor.line, selection.focus.line].sort((a, b) => a - b)
    const range = this.tableKindOf(first) ? this.multiLineBlockAt(first) : null
    return !range || last >= range[1] || (first === range[0] && last === range[1] - 1)
  }

  private writesTablesAsText(): boolean {
    const { tables, editable } = this.getSettings()
    return tables === 'text' && editable
  }

  protected override handleBlockKey(e: KeyboardEvent): boolean {
    if (!this.writesTablesAsText()) return false
    // Con varios cursores, ← y → los mueven a todos a la vez.
    if (this.extraCursors.length && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return false
    return this.tableKeys.handleKey(e)
  }

  protected override handleBlockInput(inputType: string): boolean {
    return this.writesTablesAsText() && this.tableKeys.handleInput(inputType)
  }

  protected override beforeComposition(): void {
    if (!this.isTableFocused()) return
    this.aboutToCompose = true
    try {
      this.tableKeys.beforeComposition()
    } finally {
      this.aboutToCompose = false
    }
  }

  protected override handleBlockMouseDown(e: MouseEvent): boolean {
    if (!this.writesTablesAsText() || e.shiftKey || !(e.target instanceof Element)) return false
    if (e.detail === 3 && this.tableKeys.handleTripleClick(e.target)) return true
    // Fuera de toda línea: a un lado de una tabla dibujada, o debajo de la última.
    if (e.target !== this.root && !e.target.matches('.live-chunk')) return false
    if (this.isBelowText(e.clientY)) return this.tableKeys.handleClickBelow()
    const row = drawnTableRowAt(this.root, e.clientX, e.clientY)
    return !!row && this.tableKeys.handleClickBeside(row.line, row.before)
  }

  private settleInCell(): void {
    if (this.writesTablesAsText() && !this.hasChosenCells() && !this.extraCursors.length) this.tableKeys.settle()
  }

  private selectionIsEmpty(): boolean {
    const { anchor, head } = this.getSelection()
    return anchor === head
  }

  private hasChosenCells(): boolean {
    return docOf(this.root).activeElement?.matches(CHOSEN_CELLS) === true && this.hasFocus()
  }

  /** Pone `text` en vez de lo que dicen esas celdas, con el cursor tras el de la primera. */
  private editCells(cells: TableTextSpan[], text: string): void {
    const spans = cells.map(({ line, from, to }) => ({
      from: this._lineOffsetToFlat(line, from) ?? 0,
      to: this._lineOffsetToFlat(line, to) ?? 0,
      insert: text,
    }))
    const changes = spans.filter(({ from, to }) => from < to || text)
    const at = spans[0].from + text.length
    this.root.focus({ preventScroll: true })
    if (changes.length) this.applyTextEdit({ changes, anchor: at, head: at }, 'other', { pasted: !!text })
    else this.select(at)
  }

  /** Se eligió editar las tablas de la otra manera: la que esté abierta cambia ya. */
  private onTablesModeChange(): void {
    this.tableEdit?.deactivate()
    this.tableStale = false
    const range = this.focusedBlockRange
    if (range && this.isTableFocused()) this.activateTableEdit(range)
    if (this.viewMode === 'hybrid') this.runWithMutationSyncSuppressed(() => this.setupTableBlocksInRange(0, this.parsed.length))
  }

  /**
   * Inserta una tabla en su propio hueco, con el cursor en la primera celda.
   * Dentro de otra no cabe: se abre el menú con lo que se puede hacer en ella.
   */
  override insertTable(table?: string): void {
    this.focusRoot()
    const line = this.saveCursor()?.line ?? 0
    if (this.tableKindOf(line)) {
      this.openContextMenu()
      return
    }
    super.insertTable(table)
  }

  protected override transformCopiedText(text: string): string {
    const portable = portableTableTextForSelection(text, parseLiveDocumentPlus)
    if (portable === null) return text
    return this.tableEdit?.getPortableText() ?? portable
  }

  refreshTableFontMetrics(): boolean {
    return this.tableEdit?.refreshFontMetrics() ?? false
  }

  // ---------------------------------------------------------------------------
  // Table blocks — render <table> overlay when unfocused in hybrid mode
  // ---------------------------------------------------------------------------

  private setupTableBlocksInRange(startIdx: number, endIdx: number): void {
    setupHybridTableOverlays({
      root: this.root,
      parsedLines: this.parsed,
      scanStart: startIdx,
      scanEnd: endIdx,
      onActivate: () => this.onSelectionChange(),
      onEdit: (start, end, lines) => this.replaceLineRange(start, end, lines),
      onEmptyCells: (cells) => this.editCells(cells, ''),
      onPasteText: ([cell], text) => this.editCells([cell], text),
      onMissingCell: (line, col) => this.tableKeys.choose(line, col),
      asText: this.getSettings().tables === 'text',
      render: { ...this.renderOptions(), reuseView: undefined },
      labels: this.labels.tables,
    })
  }
}
