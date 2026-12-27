// =============================================================================
// VeloxMD — Public API
// =============================================================================

// Editor classes
export { LiveEditor } from './editor.js'
export type { EditorHistory, EditorOptions, EditorSettings, FoldStore, LiveOptions, PropertiesMode } from './editor.js'
export { LiveEditorPlus } from './editorPlus.js'

// Texts (English and Spanish; `locale` and `labels` in the options)
export { labelsFor } from './labels.js'
export type { EditorLabels, GeneralLabels, Locale, PartialLabels } from './labels.js'
export type { TitleOptions } from './features/title/index.js'
export type { FoldOptions, FoldSnapshot } from './features/folding/index.js'

// Toolbar
export { Toolbar } from './toolbar.js'
export type { ToolbarLabels } from './toolbar-labels.js'

// Viewer (static read-only)
export { LiveViewer } from './viewer.js'
export type { ViewerOptions } from './viewer.js'

// Types
export type {
  BlockType,
  BlockTypePlus,
  LiveSegmentKind,
  LiveSegmentKindPlus,
  LiveSegment,
  LiveLine,
  LiveReferenceMeta,
  ViewMode,
  ParseState,
} from './types.js'

// Block parsers
export { parseLiveDocument } from './parse-block.js'
export { DocumentParser, parseLiveDocumentPlus } from './parse-block-plus.js'

// Inline parsers
export { parseLiveInline } from './parse-inline.js'
export { parseLiveInlinePlus } from './parse-inline-plus.js'
export { visibleText } from './inline-cache.js'

// Renderers
export { createSegmentNode, renderLineElement } from './render.js'
export { createSegmentNodePlus, renderLineElementPlus } from './render-plus.js'
export type { RenderPlusOptions } from './render-plus.js'
export type { RenderCleanup, RenderedBlock, RenderHooks, RenderLabels } from './render-hooks.js'

// Table engine
export { extractTableData, renderStaticTable } from './features/tables/index.js'
export type { TableModel, TableAlign } from './features/tables/index.js'

// Table engine (advanced)
export {
  createTableModel, renderTableText,
  graphemeLen, graphemes, graphemeIdxToOffset, offsetToGraphemeIdx, displayWidth,
  cursorToTableCell, tableCellToCursor, nearestTableCell,
  TABLE_BORDERS,
  renderPortableTable, wrapPortableTableCodeBlock,
  portableCellWidth, normalizeTableCell,
  portableTableText, portableTableCode, portableTableTextForSelection,
  UnicodeWidthMeasurer, TABLE_TAB_SIZE,
} from './features/tables/index.js'
export type { TableCellPos, TableRenderResult, PortableTableRenderResult, TableBorderKey } from './features/tables/index.js'

// Table toolbar
export { TableToolbar } from './features/tables/index.js'
export type { TableAction } from './features/tables/index.js'

// Table edit controller
export { TableEditController } from './features/tables/index.js'

// Cursor utilities
export { getFlatOffset, setFlatOffset } from './cursor.js'

// Interactive visual block features
export { parseBoard, serializeBoard, moveBoardCard } from './features/board/index.js'
export type { BoardCard, BoardColumn, BoardModel, BoardParseResult } from './features/board/index.js'
export { parseChart, serializeChart, updateChartValue } from './features/chart/index.js'
export type { ChartKind, ChartParseResult, ChartSeries, ChartSpec } from './features/chart/index.js'

// Spelling (checker supplied by the host app)
export { resetSpelling, SpellingController } from './features/spelling/index.js'
export type { SpellChecker, SpellingLabels } from './features/spelling/index.js'
export { htmlToMarkdown, shouldConvertHtml, transferText } from './features/clipboard/index.js'
export { SearchController } from './features/search/index.js'
export type { SearchLabels } from './features/search/index.js'
export { CompletionController } from './features/completion/index.js'
export type {
  CompletionBlock,
  CompletionCommand,
  CompletionHeading,
  CompletionLabels,
  CompletionNote,
  CompletionSource,
} from './features/completion/index.js'
export { FoldingController } from './features/folding/index.js'

// Commands (`editor.runCommand(id)`) and note statistics
export { editorCommands } from './features/commands/index.js'
export type { EditorCommand, EditorCommandInfo } from './features/commands/index.js'
export { countWords, textStats } from './features/stats/index.js'
export type { TextStats } from './features/stats/index.js'

// Typing rules (pure functions)
export {
  continueList,
  newlineIndentOnly,
  moveLines,
  autoPair,
  wrapSelection,
  pasteUrl,
  collapseListMarker,
  applyEdit,
} from './features/typing/index.js'
export type { TextEdit, TextState } from './features/typing/index.js'
export * from './features/links/index.js'
export * from './features/context-menu/index.js'
export * from './features/images/index.js'
export * from './features/note-png/index.js'
export { awakePages, htmlFences, pagePicture } from './features/html/index.js'
export type { HtmlFence, HtmlPageOptions, PagePictureOptions } from './features/html/index.js'
export * from './features/comfort/index.js'
