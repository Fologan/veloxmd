// =============================================================================
// LiveEditorPlus — extends LiveEditor with all markdown features
// =============================================================================

import { LiveEditor, type EditorOptions, type LiveOptions, type PropertiesMode } from './editor.js'
import type { TableMenuEnv } from './features/context-menu/index.js'
import type { LiveLine, LiveSegment } from './types.js'
import { DocumentParser, parseLiveDocumentPlus } from './parse-block-plus.js'
import { createSegmentNodePlus, renderLineElementPlus, type RenderPlusOptions } from './render-plus.js'
import { CALLOUT_HIDDEN, CalloutFolds } from './features/callouts/index.js'
import { toggleTaskLine } from './features/tasks/index.js'
import { DETAILS_HIDDEN, DetailsFolds } from './features/details/index.js'
import { FootnoteRefs } from './features/footnotes/index.js'
import { findTableBlockRange } from './features/tables/line.js'
import { ViewPool } from './view-pool.js'
import {
  extractTableData,
  isTableBlockType,
  portableTableTextForSelection,
  revealTableSource,
  setupHybridTableOverlays,
  shiftTableOverlays,
  tableActionsAt,
  TableEditController,
  type TableAction,
  type TableActionId,
  type TableBoundaryExit,
  type TableEditResult,
  type TableSelection,
} from './features/tables/index.js'
import { hostVisualBlocks, VisualBlockController } from './features/visual-blocks/index.js'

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
  private readonly callouts = new CalloutFolds()
  private readonly views = new ViewPool()
  private properties: PropertiesMode = 'visible'

  constructor(container: HTMLElement, options?: EditorOptions) {
    super(container, options)
    this.root.addEventListener('mousedown', (event) => this.onDrawnMouseDown(event), true)
    this.setProperties(options?.properties ?? 'visible')
    this.start(options)
  }

  override setOptions(options: LiveOptions): void {
    super.setOptions(options)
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
      this.root.addEventListener('beforeinput', () => this.activeTable()?.snap(this.root), true)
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
    // Con Ctrl (deshacer, rehacer…) no hace falta: la tabla se pondrá al día después.
    const table = this.tableStale && (e.ctrlKey || e.metaKey) ? null : this.activeTable()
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
    // La tabla relee y reformatea su propia celda tras cada tecla.
    return this.activeTable() !== null
  }

  protected override copiesWholeLine(): boolean {
    // En una tabla, copiar sin selección se llevaría una fila con sus bordes.
    return !this.tableEdit?.isActive()
  }

  protected override onInput(): void {
    if (this.tableEdit?.isActive() && this.tableEdit.hasPendingSnap()) {
      const pos = this.tableEdit.handleInput(this.root)
      if (pos) {
        this.commitManagedDomInput(pos)
        return
      }
    }
    super.onInput()
  }

  protected override onSelectionChange(): void {
    super.onSelectionChange()
    if (!this.tableStale) this.tableEdit?.syncActiveCellFromSelection(this.root)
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
    try {
      this.replaceLineRange(start, end, newLines, { cosmetic: this.aligningTable, after: selection })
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
    const at = position ?? (this.tableEdit?.isActive() ? this.saveCursor() : null)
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
    this.activeTable()
  }

  private activateTableEdit(range: [number, number]): void {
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
      render: { ...this.renderOptions(), reuseView: undefined },
      labels: this.labels.tables,
    })
  }
}
