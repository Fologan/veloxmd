// =============================================================================
// LiveEditor — base editor class with protected extension points
//
// Uses: types, parse-inline, parse-block, render, cursor
// Extended by: LiveEditorPlus (editorPlus.ts)
// =============================================================================

import { caretFromPoint, docOf, listenOutside, paintHighlight, rangeBetween, rebindEnvironment, selectionOf, winOf } from './dom-env.js'
import { DocumentMemory } from './document-memory.js'
import { detailsRange } from './features/details/index.js'
import { chunking, chunksOutdated, groupInChunks, isChunk, isPainted, needsChunks, paintedNodes } from './chunks.js'
import type { LiveLine, LiveSegment, ViewMode } from './types.js'
import { parseLiveDocument } from './parse-block.js'
import { createSegmentNode, renderLineElement } from './render.js'
import { labelsFor, type EditorLabels, type Locale, type PartialLabels } from './labels.js'
import type { RenderHooks } from './render-hooks.js'
import { getFlatOffset, modelText, setFlatOffset } from './cursor.js'
import { CaretScroller, scrollContainerFor, type CaretTarget, type ScrollMode } from './caret-scroll.js'
import { History, lineDiff, type EditKind } from './history.js'
import { lineElement, lineIndexOf, registerLineElements, lineFrom } from './line-index.js'
import { Toolbar } from './toolbar.js'
import { findTableBlockRange, isTableBlockType } from './features/tables/line.js'
import type { TableActionId } from './features/tables/index.js'
import {
  autoPair,
  autoPairMarkdown,
  isBracket,
  isMark,
  collapseListMarker,
  continueList,
  deletePair,
  deleteText,
  enterAfterFold,
  indentLines,
  indentListItem,
  moveByChar,
  moveByGroup,
  moveLines,
  newlineAndIndent,
  newlineIndentOnly,
  normalizeTypedText,
  pasteUrl,
  quoteLines,
  skipClosing,
  wrapSelection,
  clearFormatting,
  deleteLines,
  duplicateLines,
  insertBlankLine,
  insertCallout,
  insertDetails,
  insertTable,
  mapThrough,
  enterOnParent,
  moveListBlock,
  pasteLinesAbove,
  multiCursorEdit,
  changeBetween,
  editAtCarets,
  formatAtCarets,
  allOccurrences,
  nextOccurrence,
  wordRangeAt,
  selectLine,
  setHeading,
  smartHome,
  toggleBlockquote,
  toggleBulletList,
  toggleCheckList,
  toggleFormat,
  toggleNumberList,
  transposeChars,
  withRenumber,
  type DeleteUnit,
  type Caret,
  type InlineKind,
  type MultiEdit,
  type MultiOp,
  type TextChange,
  type TextEdit,
  type TextState,
} from './features/typing/index.js'

import {
  SpellingController,
  type SpellChecker,
} from './features/spelling/index.js'

import { ALL_COMMANDS, type EditorCommand } from './features/commands/index.js'
import { PointerController } from './features/pointer/index.js'
import { textStats, type TextStats } from './features/stats/index.js'
import { FoldingController, foldSnapshot, restoreFolds, type FoldSnapshot } from './features/folding/index.js'
import { InlineTitle, type TitleOptions } from './features/title/index.js'
import { transferText } from './features/clipboard/index.js'
import { LinkController, type LinkHandlers, type LinkOpenOptions } from './features/links/index.js'
import { ComfortController, markdownToClipboardHtml, type ComfortOptions } from './features/comfort/index.js'
import {
  ImageController,
  PAYLOAD_MIN,
  appendDefinitions,
  dataDefinition,
  dropOrphans,
  embedLinked,
  extractEmbedded,
  guardPayloads,
  filesFromTransfer,
  handleFilePaste,
  imageElementPosition,
  imagesIn,
  isDataUrl,
  keepDataLines,
  linkedImages,
  loadLinkedImages,
  pastedImageName,
  payloadEdge,
  proseEnd,
  saveEmbeddedImages,
  saveFiles,
  unpackCarried,
  withDefinitions,
  type LoadImage,
  type SaveAttachment,
} from './features/images/index.js'
import { definedReferences } from './reference-definitions.js'
import {
  ContextMenuController,
  headingOf,
  type RenderMenu,
  type MenuEnv as ContextMenuEnv,
  type TableMenuEnv,
} from './features/context-menu/index.js'
import { SearchController } from './features/search/index.js'
import {
  CompletionController,
  type CompletionSource,
} from './features/completion/index.js'

interface TextPosition {
  line: number
  offset: number
}

interface SelectionSnapshot {
  anchor: TextPosition
  focus: TextPosition
}

export type ManagedSelection = SelectionSnapshot

interface TextSelection extends SelectionSnapshot {
  start: TextPosition
  end: TextPosition
  startFlat: number
  endFlat: number
  isCollapsed: boolean
}

/** Historial de deshacer de un documento, para guardarlo por pestaña. */
export interface EditorHistory {
  readonly text: string
  readonly undo: readonly unknown[]
  readonly redo: readonly unknown[]
}

/** Comandos que, tras escribir, abren las sugerencias. */
const SUGGESTING: ReadonlySet<string> = new Set(['editor:insert-wikilink', 'editor:insert-embed', 'editor:insert-tag'])
const TABLE_COMMAND = 'editor:table-'
/** Comandos que ponen o quitan un formato: con varios cursores, en todos. */
const FORMAT_COMMAND = /^editor:toggle-(bold|italics|underline|strikethrough|highlight|code|inline-math|comments)/

/** Marcas de `toggleInline` que se resuelven con los comandos de formato. */
const INLINE_KINDS: Record<string, InlineKind> = {
  '****': 'bold',
  '**': 'italic',
  '~~~~': 'strikethrough',
  '====': 'highlight',
  '<mark></mark>': 'highlight',
  '``': 'code',
  '$$': 'math',
  '%%%%': 'comment',
  '<u></u>': 'underline',
}

const STATS_DELAY_MS = 200

/**
 * Lo último que se copió con imágenes incrustadas: su texto y el mismo con los
 * datos detrás. Un pegado que solo trae el texto (menú contextual, arrastrar)
 * las recupera de aquí, también en otra nota.
 */
let carriedCopy: { plain: string; markdown: string } | null = null

/** Lo que se puede cambiar con el editor ya en marcha (`setOptions`). */
export interface EditorSettings {
  /** `false`: se lee, se selecciona y se copia, pero no se cambia. Por defecto, `true`. */
  editable: boolean
  /** Cerrar solos `(`, `[`, `{` y `"`. Por defecto, `true`. */
  autoPairBrackets: boolean
  /** Cerrar solos `*`, `_` y `` ` ``. Por defecto, `true`. */
  autoPairMarkdown: boolean
  /** Enter sigue las listas, los elementos se mueven con sus hijos y se renumeran. Por defecto, `true`. */
  smartLists: boolean
  /** Convertir a Markdown el HTML que se pega o se suelta. Por defecto, `true`. */
  convertHtml: boolean
  /** Plegar las secciones por sus encabezados. Por defecto, `true`. */
  foldHeadings: boolean
  /** Plegar lo sangrado (listas con hijos). Por defecto, `true`. */
  foldIndent: boolean
  /** Subrayar las faltas (si hay `spellChecker`). Por defecto, `true`. */
  spellcheck: boolean
  /** Sentido del texto. Por defecto, `ltr`. */
  direction: 'ltr' | 'rtl'
  /**
   * Cómo se edita una tabla. `aligned` (por defecto): sus columnas se alinean
   * al entrar y con cada tecla. `text`: es texto como lo demás; solo cambia lo
   * que se escribe, y las teclas llevan el cursor de celda en celda.
   */
  tables: 'aligned' | 'text'
}

/** De dónde viene una edición: `guardEdit` la mira antes de aplicarla. */
export interface EditSource {
  kind: EditKind
  /** Va en todos los cursores a la vez. */
  repeated?: boolean
  /** La hace un comando (negrita, una lista…) sobre este estado. */
  command?: TextState
  /** Es un reemplazo del panel de buscar. */
  replaced?: boolean
  /** Entra un texto de fuera: pegado, soltado o con `insert`. */
  pasted?: boolean
}

const DEFAULT_SETTINGS: EditorSettings = {
  editable: true,
  autoPairBrackets: true,
  autoPairMarkdown: true,
  smartLists: true,
  convertHtml: true,
  foldHeadings: true,
  foldIndent: true,
  spellcheck: true,
  direction: 'ltr',
  tables: 'aligned',
}

/** Guarda y devuelve los pliegues de cada documento (`open(text, key)`). */
export interface FoldStore {
  load(key: string): FoldSnapshot | null | undefined
  save(key: string, folds: FoldSnapshot): void
}

/** Lo que admite `setOptions`: los ajustes y algunas opciones de creación. */
export type LiveOptions = Partial<EditorSettings> & Pick<EditorOptions, 'comfort' | 'placeholder' | 'title' | 'properties'> & {
  /** `null` apaga la ortografía. */
  spellChecker?: SpellChecker | 'browser' | null
}

/** Menús del editor que se montan fuera de él: tener ahí el foco no es salir. */
const OWN_FLOATING = '.veloxmd-context-menu'
const FOLD_SAVE_DELAY_MS = 200

export interface EditorOptions extends Partial<EditorSettings> {
  /** Idioma de los textos del editor. Por defecto, `en`. */
  locale?: Locale
  /** Cambios sueltos sobre los textos del idioma. */
  labels?: PartialLabels
  /** Texto inicial. */
  value?: string
  /** Cómo se ve al empezar: `hybrid` (dibujado, con la línea del cursor en Markdown) o `source`. Por defecto, `source`. */
  viewMode?: ViewMode
  /** Coger el foco al crearse. Por defecto, sí. */
  autoFocus?: boolean
  /** El nombre de la nota encima del texto, editable. */
  title?: TitleOptions | null
  /** Pliegues guardados por documento. */
  folds?: FoldStore
  /** El foco salió del editor. */
  onBlur?: () => void
  /** HTML que acompaña al Markdown al copiar. Por defecto, el del propio motor. */
  clipboardHtml?: (markdown: string) => string
  /** Notas y etiquetas para autocompletar `[[…]]` y `#…` (las da la app). */
  completionSource?: CompletionSource
  /** Comodidades de escritura (línea activa, guías, números de línea…). */
  comfort?: Partial<ComfortOptions>
  /** Guarda un archivo pegado, soltado o elegido; devuelve su ruta relativa a la nota (o el Markdown ya hecho). */
  saveAttachment?: SaveAttachment
  /** Menú de clic derecho propio (por defecto, sí). */
  contextMenu?: boolean
  /** Dibuja los menús con el aspecto de la app (cada elemento trae un `id` para su icono). */
  renderMenu?: RenderMenu
  /** Clic derecho en la cabecera de las propiedades. */
  onPropertiesMenu?: (event: MouseEvent) => void
  /** Comandos de la app: se prueban antes que los del editor con el mismo id (`false` = no hizo nada). */
  commands?: Readonly<Record<string, () => boolean | void>>
  onChange?: (text: string) => void
  /** Palabras y caracteres de la nota (o de lo seleccionado), con el tecleo ya parado. */
  onStats?: (stats: TextStats & { selection: boolean }) => void
  placeholder?: string
  toolbar?: boolean
  /**
   * Corrector ortográfico: uno de la app, o `browser` para el del navegador (sus
   * sugerencias salen con Mayús+clic derecho). Sin él, no se subraya nada.
   */
  spellChecker?: SpellChecker | 'browser'
  /** Lo que dibuja la app: imágenes de la bóveda, fórmulas, notas incrustadas, diagramas. */
  hooks?: RenderHooks
  /** Propiedades de la nota: como panel, ocultas o como texto. Por defecto, `visible`. */
  properties?: PropertiesMode
}

export type PropertiesMode = 'visible' | 'hidden' | 'source'

export class LiveEditor {
  protected root: HTMLDivElement
  protected lines: string[] = ['']
  protected rendering = false
  protected focusedLine = -1
  protected focusedBlockRange: [number, number] | null = null
  protected viewMode: ViewMode = 'source'
  protected wrapper: HTMLDivElement
  private toolbar?: Toolbar
  /** Lo que se escucha fuera del editor (ventana y documento). */
  private readonly offOutside: Array<() => void> = []
  private changeCallback: ((text: string) => void) | null = null
  private mutationObserver: MutationObserver | null = null
  private ownDomWork = 0
  /** Líneas cuyo DOM cambió el navegador y aún no se han releído. */
  private foreignLines: Set<number> | 'all' = new Set()
  private mutationSyncQueued = false
  private readonly scroller = new CaretScroller(() => this.caretTarget(), () => winOf(this.root))
  /** Cuánto acompaña la vista al cursor según lo último que se hizo (teclado, tecleo o ratón). */
  private scrollMode: ScrollMode = 'safe'
  private pointer: PointerController | null = null

  /** Lo que hay pintado ahora mismo: textos, líneas analizadas y sus elementos (posición i = línea i). */
  private prevLines: string[] = ['']
  protected parsed: LiveLine[] = []
  protected lineEls: HTMLElement[] = []
  private focusedEls = new Set<HTMLElement>()
  private joined: { lines: string[]; text: string } | null = null

  private readonly history = new History()
  /** Selección justo antes de que el navegador escriba por su cuenta (tablas, composición). */
  private selectionBeforeInput: SelectionSnapshot | null = null
  protected composing = false
  private compositionStart: { lines: string[]; selection: SelectionSnapshot | null } | null = null
  /** Texto copiado sin selección (líneas enteras): se pega por encima de la línea. */
  private linewiseCopy: string | null = null
  private statsCallback: EditorOptions['onStats'] | null = null
  private statsTimer: ReturnType<typeof setTimeout> | null = null
  private settings: EditorSettings = DEFAULT_SETTINGS
  /** Última selección conocida: al volver al editor, el cursor sigue ahí. */
  protected remembered: SelectionSnapshot | null = null
  /** El foco está fuera del editor. */
  private away = true
  private blurCallback: (() => void) | null = null
  private title: InlineTitle | null = null
  private readonly memory = new DocumentMemory<EditorHistory>()
  private documentKey: string | null = null
  private foldStore: FoldStore | null = null
  private foldTimer: ReturnType<typeof setTimeout> | null = null
  private clipboardHtml: (markdown: string) => string = markdownToClipboardHtml
  private checker: SpellChecker | 'browser' | null = null
  /** Sin menú contextual propio, la ortografía abre el suyo. */
  private spellingMenu = false
  protected hooks: RenderHooks = {}
  protected readonly labels: EditorLabels
  private readonly commands: NonNullable<EditorOptions['commands']>
  private spelling: SpellingController | null = null
  /** Cursores extra (offsets planos); el principal es la selección del navegador. */
  protected extraCursors: number[] = []
  private links: LinkController | null = null
  private images: ImageController | null = null
  private comfort: ComfortController | null = null
  private saveAttachment: SaveAttachment | null = null
  private contextMenu: ContextMenuController | null = null
  /** Lo que la app añade al menú contextual (abrir enlaces, renombrar…). */
  protected contextMenuEnv: Partial<ContextMenuEnv> = {}
  /** Ancla de los cursores extra que llevan selección (clave: su `head`). */
  private extraAnchors = new Map<number, number>()
  private cursorLayer: HTMLDivElement | null = null
  private folding: FoldingController | null = null
  private search: SearchController | null = null
  private completion: CompletionController | null = null

  constructor(container: HTMLElement, options?: EditorOptions) {
    this.hooks = options?.hooks ?? {}
    this.labels = labelsFor(options?.locale, options?.labels)
    this.commands = options?.commands ?? {}
    this.wrapper = document.createElement('div')
    this.wrapper.className = 'veloxmd-wrapper'
    container.appendChild(this.wrapper)

    this.root = document.createElement('div')
    this.root.className = 'live-editor source-mode'
    this.root.contentEditable = 'true'
    this.root.spellcheck = false
    this.root.setAttribute('role', 'textbox')
    this.root.setAttribute('aria-multiline', 'true')
    this.root.setAttribute('aria-label', this.labels.general.editor)
    this.root.setAttribute('data-placeholder', options?.placeholder ?? this.labels.general.placeholder)
    this.wrapper.appendChild(this.root)

    if (options?.toolbar) this.toolbar = new Toolbar(this, this.wrapper, this.labels.toolbar)
    if (options?.onChange) this.changeCallback = options.onChange
    this.statsCallback = options?.onStats ?? null
    this.blurCallback = options?.onBlur ?? null
    this.foldStore = options?.folds ?? null
    if (options?.clipboardHtml) this.clipboardHtml = options.clipboardHtml
    this.root.addEventListener('focus', (e) => this.onFocusIn(e))
    this.wrapper.addEventListener('focusout', (e) => this.onFocusOut(e))

    this.root.addEventListener('beforeinput', (e) => this.onBeforeInput(e as InputEvent))
    this.root.addEventListener('input', () => this.onInput())
    this.root.addEventListener('paste', (e) => this.onPaste(e))
    this.root.addEventListener('copy', (e) => this.onCopy(e))
    this.root.addEventListener('cut', (e) => this.onCut(e))
    this.root.addEventListener('keydown', (e) => this.onKeyDown(e))
    this.root.addEventListener('mousedown', (e) => this.onMouseDown(e))
    this.root.addEventListener('compositionstart', () => this.onCompositionStart())
    this.root.addEventListener('compositionend', () => this.onCompositionEnd())
    this.offOutside.push(listenOutside(this.root, 'document', 'selectionchange', () => this.onSelectionChange()))

    this.pointer = new PointerController({
      root: this.root,
      getDoc: () => this.getValue(),
      offsetFromPoint: (x, y) => {
        const at = this.positionFromPoint(x, y)
        return at ? this._lineOffsetToFlat(at.line, at.offset) : null
      },
      sideOf: (offset, x) => {
        const rect = this.rectAt(offset)
        return rect && x < rect.left ? -1 : 1
      },
      getSelection: () => {
        const state = this.saveSelection() ? this.textState() : null
        return state ? { anchor: state.anchor, head: state.head } : null
      },
      select: (anchor, head) => this.restoreSelectionByFlat(anchor, head, 'none'),
      release: () => this.onSelectionChange(),
      clipboard: (from, to) => {
        const plain = this.transformCopiedText(this.getValue().slice(from, to))
        return { plain, html: this.clipboardHtml(this.carrying(plain)) }
      },
      moveText: (from, to, at, copy) => this.moveText(from, to, this.pastDataLine(at), copy),
      dropped: (e, at) => {
        const lead = this.placeDrop(e.clientX, e.clientY, at)
        // Con Mayús se suelta el texto tal cual, sin convertir.
        if (e.shiftKey) this.pasteContent(e.dataTransfer?.getData('text/plain') ?? '')
        else this.pasteTransfer(e, lead)
      },
    })

    // Todo clic (también en una tabla dibujada, que se queda el evento) deja la vista quieta.
    this.root.addEventListener('mousedown', () => { this.scrollMode = 'none' }, true)
    const { onPropertiesMenu } = options ?? {}
    if (onPropertiesMenu) {
      this.root.addEventListener('contextmenu', (event) => {
        if (!(event.target instanceof Element && event.target.closest('.live-properties-heading'))) return
        event.preventDefault()
        onPropertiesMenu(event)
      }, true)
    }

    this.renderAll()
    if (options?.autoFocus !== false) this.root.focus()
    this.spellingMenu = options?.contextMenu === false
    this.setSpellChecker(options?.spellChecker ?? null)
    if (options?.contextMenu !== false) {
      this.contextMenu = new ContextMenuController(
        {
          root: this.root,
          getLines: () => this.lines,
          positionFromPoint: (x, y) => this.positionFromPoint(x, y),
          getSelection: () => {
            const selection = this.saveSelection()
            return selection ? { anchor: selection.anchor, head: selection.focus } : null
          },
          setCaret: (line, offset) => this.restoreCursor({ line, offset }),
          spellingAt: (line, offset) => this.spelling?.spellingAt(line, offset) ?? Promise.resolve(null),
          tableAt: (_event, position) => this.tableMenuAt(position),
        },
        {
          exec: (id) => {
            this.focusRoot()
            this.runCommand(id)
          },
          replaceWord: (replacement, hit) => {
            if (hit.line === undefined || hit.from === undefined || hit.to === undefined) return
            const start = this._lineOffsetToFlat(hit.line, hit.from)
            const end = this._lineOffsetToFlat(hit.line, hit.to)
            if (start !== null && end !== null) this.replaceFlatRange(start, end, replacement)
          },
          addWord: (word) => this.spelling?.addWord(word),
          copyText: (text) => void navigator.clipboard?.writeText(text),
          select: (lineFrom, colFrom, lineTo, colTo) => {
            const from = this._lineOffsetToFlat(lineFrom, colFrom)
            const to = this._lineOffsetToFlat(lineTo, colTo)
            this.focusRoot()
            if (from !== null && to !== null) this.restoreSelectionByFlat(from, to)
          },
          search: (text) => {
            this.search?.open({ replace: false, query: text })
          },
          deleteFootnote: (edit) => this.applyTextEdit(edit, 'other'),
          cut: () => {
            this.focusRoot()
            docOf(this.root).execCommand('cut')
          },
          copy: () => {
            this.focusRoot()
            docOf(this.root).execCommand('copy')
          },
          paste: () => void this.pasteFromClipboard(false),
          pastePlain: () => void this.pasteFromClipboard(true),
          selectAll: () => {
            this.focusRoot()
            this.selectAll()
          },
          ...this.contextMenuEnv,
        },
        this.labels.contextMenu,
        options?.renderMenu,
      )
    }
    this.comfort = new ComfortController(
      {
        root: this.root,
        wrapper: this.wrapper,
        getLines: () => this.lines,
        getSelection: () => {
          const selection = this.saveSelection()
          return selection ? { anchor: selection.anchor, head: selection.focus } : null
        },
      },
      // Zafiro sangra con dos espacios y su contenedor ya limita el ancho.
      { useTab: false, tabSize: 2, readableLineLength: false, ...options?.comfort },
    )
    this.saveAttachment = options?.saveAttachment ?? null
    this.images = new ImageController({
      root: this.root,
      wrapper: this.wrapper,
      getLines: () => this.lines,
      getCaret: () => this.saveSelection()?.focus ?? null,
      getSelection: () => {
        const selection = this.saveSelection()
        return selection ? { anchor: selection.anchor, head: selection.focus } : null
      },
      select: (from, to) => this._restoreCursorRange(from, to),
      applyEdit: (edit) => this.applyTextEdit(edit, 'other'),
      positionOfImageElement: (el) => imageElementPosition(el, this.lines),
      isActive: () => this.viewMode !== 'source',
    }, { labels: this.labels.images })
    this.links = new LinkController({
      root: this.root,
      wrapper: this.wrapper,
      getLines: () => this.lines,
      getCaret: () => this.saveSelection()?.focus ?? null,
      setCaret: (at) => this.restoreSelection({ anchor: at, focus: at }, 'none'),
      positionFromPoint: (x, y) => this.positionFromPoint(x, y),
      insertText: (at, text) => {
        const flat = this._lineOffsetToFlat(at.line, at.offset)
        if (flat === null) return
        const end = flat + text.length
        this.applyTextEdit({ changes: [{ from: flat, to: flat, insert: text }], anchor: end, head: end })
        this.focusRoot()
      },
      insertFiles: this.saveAttachment ? (files, point) => this.insertFiles(files, point) : undefined,
    })
    this.folding = new FoldingController({
      root: this.root,
      getLines: () => this.lines,
      getCaretLine: () => this.saveSelection()?.focus.line ?? null,
      onFoldsChange: () => this.queueFoldSave(),
    })
    this.search = new SearchController(
      {
        root: this.root,
        wrapper: this.wrapper,
        getLines: () => this.lines,
        getSelection: () => {
          const selection = this.saveSelection()
          return selection ? { anchor: selection.anchor, head: selection.focus } : null
        },
        select: (from, to) => {
          this.restoreSelection({ anchor: from, focus: to }, 'safe')
        },
        replaceRanges: (ranges) => {
          const changes = ranges.flatMap((range) => {
            const from = this._lineOffsetToFlat(range.from.line, range.from.offset)
            const to = this._lineOffsetToFlat(range.to.line, range.to.offset)
            return from === null || to === null ? [] : [{ from, to, insert: range.text }]
          })
          if (!changes.length) return
          const last = changes.reduce((a, b) => (a.from > b.from ? a : b))
          const end = mapThrough(changes, last.to)
          this.applyTextEdit({ changes, anchor: end, head: end }, 'other', { replaced: true })
        },
        undo: () => this.undo(),
        focusEditor: () => this.focusRoot(),
      },
      this.labels.search,
    )
    this.completion = new CompletionController(
      {
        root: this.root,
        wrapper: this.wrapper,
        getLines: () => this.lines,
        getCaret: () => {
          const selection = this.saveSelection()
          if (!selection) return null
          const { anchor, focus } = selection
          return anchor.line === focus.line && anchor.offset === focus.offset ? focus : null
        },
        caretRect: () => {
          const target = this.caretTarget()
          return target ? target.rect : null
        },
        takesBlocks: () => this.takesBlocks(),
        replaceInLine: (line, from, to, text, cursor) => {
          const start = this._lineOffsetToFlat(line, from)
          const end = this._lineOffsetToFlat(line, to)
          if (start === null || end === null) return
          const at = start + cursor
          this.applyTextEdit({ changes: [{ from: start, to: end, insert: text }], anchor: at, head: at })
        },
        // Añade ` ^id` a un bloque sin mover el cursor (mismo paso de deshacer que el enlace).
        insertText: (line, offset, text) => {
          const at = this._lineOffsetToFlat(line, offset)
          const state = this.textState()
          if (at === null || !state) return
          const shift = (pos: number) => (pos >= at ? pos + text.length : pos)
          this.applyTextEdit({ changes: [{ from: at, to: at, insert: text }], anchor: shift(state.anchor), head: shift(state.head) }, 'type')
        },
      },
      options?.completionSource,
      this.labels.completion,
    )
    this.mutationObserver = new MutationObserver(records => this.onDomMutations(records))
    this.mutationObserver.observe(this.root, {
      childList: true,
      characterData: true,
      subtree: true,
    })
    this.applySettings({ ...DEFAULT_SETTINGS, ...pickSettings(options) })
    if (options?.title) this.setTitle(options.title)
    if (new.target === LiveEditor) this.start(options)
  }

  /** Primer documento, con todo ya montado (también lo de las clases que heredan). */
  protected start(options: EditorOptions | undefined): void {
    // Primero el modo: abrirla en uno y pasarla a otro dibujaría dos veces la nota.
    if (options?.viewMode && options.viewMode !== this.viewMode) this.setViewMode(options.viewMode)
    if (options?.value) this.open(options.value)
  }

  destroy(): void {
    this.blurCallback = null
    this.saveFoldsNow()
    this.title?.destroy()
    if (this.statsTimer) clearTimeout(this.statsTimer)
    this.pointer?.destroy()
    this.completion?.destroy()
    this.search?.destroy()
    this.links?.destroy()
    this.images?.destroy()
    this.comfort?.destroy()
    this.contextMenu?.destroy()
    this.folding?.destroy()
    this.spelling?.destroy()
    this.toolbar?.destroy()
    this.mutationObserver?.disconnect()
    this.scroller.stop()
    for (const off of this.offOutside) off()
    this.wrapper.remove()
  }

  // ---------------------------------------------------------------------------
  // Ajustes en marcha
  // ---------------------------------------------------------------------------

  /** Cambia opciones con el editor en marcha; lo que no se nombra se queda como está. */
  setOptions(options: LiveOptions): void {
    this.applySettings({ ...this.settings, ...pickSettings(options) })
    if (options.comfort) this.setComfortOptions(options.comfort)
    if (options.placeholder !== undefined) this.root.setAttribute('data-placeholder', options.placeholder)
    if (options.title !== undefined) this.setTitle(options.title)
    if (options.spellChecker !== undefined) this.setSpellChecker(options.spellChecker)
  }

  getSettings(): EditorSettings {
    return { ...this.settings }
  }

  private applySettings(next: EditorSettings): void {
    const { root, wrapper } = this
    const spelling = next.spellcheck !== this.settings.spellcheck
    this.settings = next
    if (spelling) this.setSpellChecker(this.checker)
    root.contentEditable = next.editable ? 'true' : 'false'
    root.setAttribute('aria-readonly', String(!next.editable))
    // Sin edición también se puede llegar con el teclado, para leer, copiar y buscar.
    if (next.editable) root.removeAttribute('tabindex')
    else root.tabIndex = 0
    root.classList.toggle('live-tables-text', next.tables === 'text')
    wrapper.classList.toggle('veloxmd-readonly', !next.editable)
    if (next.direction === 'rtl') wrapper.dir = 'rtl'
    else wrapper.removeAttribute('dir')
    if (!next.editable) this.unfocusLines()
    this.folding?.setOptions({ headings: next.foldHeadings, indent: next.foldIndent })
  }

  private setTitle(title: TitleOptions | null): void {
    this.title?.destroy()
    this.title = title && new InlineTitle({ label: this.labels.general.title, ...title }, this.root, () => this.focus())
  }

  /** El nombre de la nota cambió: se vuelve a pedir. */
  refreshTitle(): void {
    this.title?.refresh()
  }

  private setSpellChecker(checker: SpellChecker | 'browser' | null): void {
    this.checker = checker
    this.root.spellcheck = checker === 'browser' && this.settings.spellcheck
    this.spelling?.destroy()
    this.spelling = !checker || checker === 'browser' || !this.settings.spellcheck ? null : new SpellingController(
      {
        root: this.root,
        wrapper: this.wrapper,
        getLines: () => this.lines,
        getCaret: () => {
          const selection = this.saveSelection()
          return selection && isCollapsed(selection) ? selection.focus : null
        },
        replaceInLine: (line, from, to, text) => {
          const start = this._lineOffsetToFlat(line, from)
          const end = this._lineOffsetToFlat(line, to)
          if (start !== null && end !== null) this.replaceFlatRange(start, end, text)
        },
      },
      checker,
      this.labels.spelling,
      { contextMenu: this.spellingMenu },
    )
  }

  /**
   * Pasa el editor a `container`, que puede estar en otra ventana. Si la app ya
   * movió el nodo por su cuenta, basta con llamarlo sin nada.
   */
  moveTo(container?: HTMLElement): void {
    container?.appendChild(this.wrapper)
    rebindEnvironment(this.root)
    rebindEnvironment(this.wrapper)
    this.scroller.stop()
    this.renderAll()
  }

  // ---------------------------------------------------------------------------
  // Documentos
  // ---------------------------------------------------------------------------

  /**
   * Abre un documento sin avisar a `onChange`. Con `key` (la ruta de la nota)
   * se recuerdan su historial de deshacer y sus pliegues para cuando se vuelva.
   */
  open(text: string, key: string | null = null): void {
    this.keepDocument()
    this.documentKey = null
    this.setValue(text)
    const known = key === null ? null : this.memory.recall(key, this.getValue())
    if (known) this.history.restore(known.history)
    if (key !== null) this.folding?.setFolds(restoreFolds(this.lines, this.foldStore?.load(key)))
    this.documentKey = key
    // Dentro de las propiedades no: el primer clic las abriría bajo el ratón.
    this.placeCaret(known?.selection ?? caretAt({ line: bodyLine(this.lines), offset: 0 }))
    this.scrollToTop()
    this.title?.refresh()
  }

  /**
   * Cambia el texto entero sin avisar a `onChange` (la nota se tocó desde fuera).
   * Se puede deshacer. Con `keepSelection` el cursor y la vista no se mueven.
   */
  setText(text: string, options: { keepSelection?: boolean } = {}): void {
    this.clearCursors()
    const selection = this.saveSelection() ?? this.remembered
    const previous = this.lines
    this.commitLines(this.toLines(text), { before: selection, force: true })
    const kept = options.keepSelection && selection ? mapSelection(previous, this.lines, selection) : caretAt({ line: 0, offset: 0 })
    this.placeCaret(kept)
    if (!options.keepSelection) this.scrollToTop()
    this.queueStats()
  }

  /** Deja el cursor en `selection`; si el foco está en otro sitio, no se lo quita. */
  private placeCaret(selection: SelectionSnapshot): void {
    this.remembered = selection
    if (this.hasFocus()) {
      this.restoreSelection(selection, 'none')
      this.syncFocus()
      return
    }
    // Al cambiar las líneas, el navegador deja su selección al principio del texto: sin ella, al volver el foco vale `remembered`.
    if (this.saveSelection()) selectionOf(this.root)?.removeAllRanges()
    this.away = true
    this.syncToolbar()
  }

  private keepDocument(): void {
    this.saveFoldsNow()
    if (this.documentKey === null) return
    this.memory.keep(this.documentKey, {
      text: this.getValue(),
      history: this.getHistory(),
      selection: this.saveSelection() ?? this.remembered,
    })
  }

  private queueFoldSave(): void {
    if (!this.foldStore || this.documentKey === null) return
    if (this.foldTimer) clearTimeout(this.foldTimer)
    this.foldTimer = setTimeout(() => this.saveFoldsNow(), FOLD_SAVE_DELAY_MS)
  }

  private saveFoldsNow(): void {
    if (!this.foldTimer) return
    clearTimeout(this.foldTimer)
    this.foldTimer = null
    if (this.documentKey !== null) this.foldStore?.save(this.documentKey, foldSnapshot(this.lines, this.getFolds()))
  }

  /** Enseña el principio del documento. */
  private scrollToTop(): void {
    const scroller = scrollContainerFor(this.wrapper)
    if (!scroller) return
    const top = scroller === docOf(scroller).scrollingElement ? 0 : scroller.getBoundingClientRect().top
    const hidden = top - this.wrapper.getBoundingClientRect().top
    if (hidden > 0) scroller.scrollTop -= hidden
  }

  setValue(text: string): void {
    this.clearCursors()
    this.remembered = null
    this.lines = this.toLines(text)
    this.history.clear()
    this.composing = false
    this.compositionStart = null
    this.linewiseCopy = null
    this.focusedLine = -1
    this.focusedBlockRange = null
    this.renderAll()
    this.queueStats()
  }

  /** Acciones de la app para el menú contextual (abrir enlaces, renombrar encabezado…). */
  setContextMenuActions(actions: Partial<ContextMenuEnv>): void {
    Object.assign(this.contextMenuEnv, actions)
    this.contextMenu?.setEnv(actions)
  }

  /** Acciones de tabla del menú contextual en `position` (las da `LiveEditorPlus`). */
  protected tableMenuAt(_position: TextPosition | null): TableMenuEnv | null {
    return null
  }

  /** Pega desde el portapapeles del sistema (menú contextual). */
  private async pasteFromClipboard(plainOnly: boolean): Promise<void> {
    this.focusRoot()
    try {
      if (plainOnly || !navigator.clipboard?.read) {
        this.pasteContent(await navigator.clipboard.readText())
        return
      }
      const found = new Map<string, string>()
      const files: File[] = []
      for (const item of await navigator.clipboard.read()) {
        for (const type of item.types) {
          if (type.startsWith('text/')) found.set(type, found.get(type) ?? await (await item.getType(type)).text())
          else if (type.startsWith('image/')) files.push(new File([await item.getType(type)], pastedImageName(type, undefined, undefined, this.labels.images.pastedImage), { type }))
        }
      }
      const plain = found.get('text/plain')
      if (plain && this.isLiteralAtCaret()) {
        this.pasteContent(plain)
        return
      }
      if (files.length && this.saveAttachment && !found.has('text/plain')) {
        await this.insertWhenReady(saveFiles(files, this.saveAttachment))
        return
      }
      this.pasteContent(transferText({ getData: (type) => found.get(type) ?? '' }, this.settings))
    } catch {
      docOf(this.root).execCommand('paste')
    }
  }

  /** Qué hace la app con los enlaces (abrir, vista previa, soltar archivos). */
  setLinkHandlers(handlers: LinkHandlers): void {
    this.links?.setHandlers(handlers)
  }

  /** El controlador de enlaces (para cablear el soltado nativo de Tauri). */
  getLinkController(): LinkController | null {
    return this.links
  }

  /** Pone el foco en el editor con el cursor al principio del texto. */
  focusStart(): void {
    this.focusRoot()
    this.restoreSelectionByFlat(0, 0)
  }

  /** El historial de deshacer de este documento (para guardarlo al cambiar de pestaña). */
  getHistory(): EditorHistory {
    return { text: this.getValue(), ...this.history.save() }
  }

  /** Recupera un historial guardado si corresponde al texto actual. */
  setHistory(history: EditorHistory | null | undefined): void {
    if (!history || history.text !== this.getValue()) return
    this.history.restore(history)
  }

  getValue(): string {
    if (this.joined?.lines !== this.lines) this.joined = { lines: this.lines, text: this.lines.join('\n') }
    return this.joined.text
  }

  /** Palabras y caracteres de la nota o, si hay texto seleccionado, de la selección. */
  getStats(): TextStats & { selection: boolean } {
    const selected = this.selectedText()
    return selected === null
      ? { ...textStats(this.getValue()), selection: false }
      : { ...textStats(selected, { selection: true }), selection: true }
  }

  private queueStats(): void {
    if (!this.statsCallback) return
    if (this.statsTimer) clearTimeout(this.statsTimer)
    this.statsTimer = setTimeout(() => {
      this.statsTimer = null
      this.statsCallback?.(this.getStats())
    }, STATS_DELAY_MS)
  }

  setViewMode(mode: ViewMode): void {
    this.repaint(() => {
      this.viewMode = mode
      this.root.classList.toggle('hybrid-mode', mode === 'hybrid')
      this.root.classList.toggle('source-mode', mode === 'source')
    })
  }

  /** Repinta el documento entero sin mover el cursor ni lo que se está viendo. */
  protected repaint(change: () => void = () => {}): void {
    const selection = this.saveSelection() ?? this.remembered
    const seen = this.visibleLine(selection?.focus.line)
    change()
    this.renderAll()
    if (selection) this.placeCaret(selection)
    if (!seen) return
    // Lo que tapa un dibujo no tiene sitio propio: vale lo que hay justo encima.
    for (let line = Math.min(seen.line, this.lineEls.length - 1); line >= 0; line--) {
      const box = this.lineEls[line].getBoundingClientRect()
      if (!box.height) continue
      seen.scroller.scrollTop += (line === seen.line ? box.top : box.bottom) - seen.top
      return
    }
  }

  /** La línea `preferred` si está a la vista; si no, la primera que lo esté. */
  private visibleLine(preferred: number | undefined): { line: number; top: number; scroller: HTMLElement } | null {
    const scroller = scrollContainerFor(this.wrapper)
    if (!scroller) return null
    const page = scroller === docOf(scroller).scrollingElement
    const view = page ? { top: 0, bottom: winOf(scroller).innerHeight } : scroller.getBoundingClientRect()
    const box = preferred === undefined ? null : this.lineEls[preferred]?.getBoundingClientRect()
    if (preferred !== undefined && box && box.height && box.bottom > view.top && box.top < view.bottom) return { line: preferred, top: box.top, scroller }
    const root = this.root.getBoundingClientRect()
    const line = this.positionFromPoint(root.left + 4, Math.max(root.top, view.top) + 4)?.line
    const first = line === undefined ? null : this.lineEls[line]?.getBoundingClientRect()
    return line !== undefined && first ? { line, top: first.top, scroller } : null
  }

  getViewMode(): ViewMode {
    return this.viewMode
  }

  onChange(callback: (text: string) => void): void {
    this.changeCallback = callback
  }

  /** Apply one source-level transaction from an interactive feature. */
  protected replaceLineRange(start: number, end: number, replacement: string[], options: { cosmetic?: boolean; after?: ManagedSelection | null } = {}): void {
    const safeStart = Math.max(0, Math.min(start, this.lines.length))
    const safeEnd = Math.max(safeStart, Math.min(end, this.lines.length))
    const next = [...this.lines.slice(0, safeStart), ...replacement, ...this.lines.slice(safeEnd)]
    if (this.commitLines(next.length > 0 ? next : [''], options)) this.emitChange()
  }

  /** Sustituye la selección por `text` y deja el cursor detrás. */
  insert(text: string): void {
    this.focusRoot()
    this.replaceCurrentSelection(text, 'other', { pasted: true })
  }

  /** La selección en posiciones del texto; sin foco, la última que hubo. */
  getSelection(): { anchor: number; head: number } {
    const selection = this.saveSelection() ?? this.remembered
    if (!selection) return { anchor: 0, head: 0 }
    return {
      anchor: this._lineOffsetToFlat(selection.anchor.line, selection.anchor.offset) ?? 0,
      head: this._lineOffsetToFlat(selection.focus.line, selection.focus.offset) ?? 0,
    }
  }

  /** Selecciona de `anchor` a `head`, con el foco y a la vista. */
  select(anchor: number, head = anchor): void {
    this.focusRoot()
    this.restoreSelectionByFlat(anchor, head)
    this.syncFocus()
  }

  /**
   * Aplica varios cambios como un solo paso de deshacer. Las posiciones son las
   * del texto de antes. En una tabla se conservan sus celdas: de lo que pasa por
   * encima de una barra se cambia solo el texto, y una barra o un salto de línea
   * que se escriben en una celda se quedan dentro de ella.
   */
  edit(changes: TextChange[], selection?: { anchor: number; head?: number }): boolean {
    if (!this.settings.editable) return false
    const current = this.getSelection()
    const anchor = selection ? selection.anchor : mapThrough(changes, current.anchor)
    const head = selection ? selection.head ?? selection.anchor : mapThrough(changes, current.head)
    return this.applyTextEdit({ changes, anchor, head })
  }

  /** Dónde está en pantalla una posición del texto (para abrir un menú junto a ella). */
  coordsAt(offset: number): DOMRect | null {
    const rect = this.rectAt(offset)
    if (rect) return rect
    const at = this._flatToLineOffset(offset)
    return (at && lineElement(this.root, at.line)?.getBoundingClientRect()) ?? null
  }

  /** Devuelve el foco al texto, con el cursor donde estaba. */
  protected focusRoot(): void {
    if (this.root.contains(docOf(this.root).activeElement) && this.saveSelection()) return
    const selection = this.saveSelection() ?? this.remembered
    this.root.focus({ preventScroll: true })
    if (selection) this.restoreSelection(selection, 'none')
  }

  /** ¿Se está escribiendo aquí? */
  hasFocus(): boolean {
    return this.root.contains(docOf(this.root).activeElement)
  }

  /** Da el foco al texto; el cursor sigue donde estaba. */
  focus(): void {
    this.focusRoot()
    if (!this.saveSelection()) this.restoreCursor({ line: bodyLine(this.lines), offset: 0 })
  }

  /** Lleva el cursor al final del texto, como un clic en el blanco de debajo. */
  focusEnd(): void {
    this.focusRoot()
    const end = this.textEnd()
    this.restoreSelectionByFlat(end, end, 'none')
  }

  /** Al volver al texto (Tab, `focus()` de la app) el navegador llevaría el cursor al principio. */
  private onFocusIn(event: FocusEvent): void {
    if (event.target !== this.root) return
    // Con el ratón, el cursor va a donde se pulsa.
    if (this.away && this.remembered && !this.pointer?.isDown()) this.restoreSelection(this.remembered, 'none')
    this.away = false
  }

  /** El foco sale del editor: nada queda abierto como Markdown. */
  private onFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget as Element | null
    if (next && (this.wrapper.contains(next) || next.closest?.(OWN_FLOATING))) return
    // Cambiar de ventana no es salir: al volver, todo sigue igual.
    if (next || docOf(this.root).hasFocus()) {
      this.away = true
      this.unfocusLines()
    }
    this.blurCallback?.()
  }

  private unfocusLines(): void {
    if (this.focusedLine >= 0) this.focusLine(-1)
  }

  /**
   * Ejecuta un comando de edición por su id (`editorCommands()` los
   * enumera). Devuelve `false` si no existe o no aplica donde está el cursor.
   */
  runCommand(id: EditorCommand | (string & {})): boolean {
    if (Object.hasOwn(this.commands, id) && this.commands[id]() !== false) return true
    this.focusRoot()
    const { blockTitle, blockContent } = this.labels.general
    if (id === 'editor:insert-details') return this.runRule((state) => insertDetails(state, blockTitle))
    if (id === 'editor:insert-callout') return this.runRule((state) => insertCallout(state, blockTitle, blockContent))
    const pure = Object.hasOwn(ALL_COMMANDS, id) ? (ALL_COMMANDS as Record<string, (state: TextState) => TextEdit | null>)[id] : undefined
    if (pure) {
      const done = FORMAT_COMMAND.test(id) ? this.runInline(pure) : this.runRule(pure)
      if (SUGGESTING.has(id)) this.completion?.open()
      return done
    }
    switch (id) {
      case 'editor:undo': this.undo(); return true
      case 'editor:redo': this.redo(); return true
      case 'editor:select-all': this.selectAll(); return true
      case 'editor:indent-list': return this.handleTab(false)
      case 'editor:unindent-list': return this.handleTab(true)
      case 'editor:swap-line-up': return this.moveSelectedLines(-1)
      case 'editor:swap-line-down': return this.moveSelectedLines(1)
      case 'editor:add-cursor-above': return this.addCursor(-1)
      case 'editor:add-cursor-below': return this.addCursor(1)
      case 'editor:select-next-occurrence': return this.selectOccurrence(false)
      case 'editor:select-all-occurrences': return this.selectOccurrence(true)
      case 'editor:toggle-fold': return this.toggleFold()
      case 'editor:fold-all': this.foldAll(); return true
      case 'editor:unfold-all': this.unfoldAll(); return true
      case 'editor:fold-more': this.folding?.foldMore(); return true
      case 'editor:fold-less': this.folding?.foldLess(); return true
      case 'editor:open-search': this.openSearch(false); return true
      case 'editor:open-search-replace': this.openSearch(true); return true
      case 'editor:focus': this.focus(); return true
      case 'editor:toggle-source': this.setViewMode(this.viewMode === 'source' ? 'hybrid' : 'source'); return true
      case 'editor:set-heading': return this.chooseHeading()
      case 'editor:attach-file': return this.attachFiles()
      case 'editor:embed-images': void this.embedImages(); return true
      case 'editor:extract-images': void this.extractImages(); return true
      case 'editor:toggle-fold-properties': return this.foldProperties()
      case 'editor:toggle-spellcheck': this.setOptions({ spellcheck: !this.settings.spellcheck }); return true
      case 'editor:toggle-line-numbers': this.toggleComfort('lineNumbers'); return true
      case 'editor:toggle-readable-line-length': this.toggleComfort('readableLineLength'); return true
      case 'editor:follow-link': return this.followLink({ newTab: false, split: false })
      case 'editor:open-link-in-new-leaf': return this.followLink({ newTab: true, split: false })
      case 'editor:open-link-in-new-split': return this.followLink({ newTab: false, split: true })
      case 'editor:rename-heading': return this.renameHeading()
      case 'editor:context-menu': return this.openContextMenu()
      default: return id.startsWith(TABLE_COMMAND) && this.runTableAction(id.slice(TABLE_COMMAND.length) as TableActionId)
    }
  }

  /** Acción sobre la tabla del cursor (la hace `LiveEditorPlus`). */
  runTableAction(_action: TableActionId): boolean {
    return false
  }

  /** Pliega o despliega las propiedades de la nota (lo hace `LiveEditorPlus`). */
  foldProperties(_folded?: boolean): boolean {
    return false
  }

  private toggleComfort(option: 'lineNumbers' | 'readableLineLength'): void {
    this.setComfortOptions({ [option]: !this.getComfortOptions()?.[option] })
  }

  /** Abre el enlace del cursor. */
  private followLink(options: LinkOpenOptions): boolean {
    const hit = this.links?.linkAtPosition(this.saveSelection()?.focus ?? null)
    if (hit) this.links!.follow(hit.link, options)
    return !!hit
  }

  private renameHeading(): boolean {
    const line = this.saveSelection()?.focus.line
    const rename = this.contextMenuEnv.renameHeading
    if (line === undefined || !rename || !headingOf(this.lines[line])) return false
    rename(line)
    return true
  }

  /** Abre el menú de clic derecho junto al cursor. */
  openContextMenu(): boolean {
    const rect = this.caretTarget()?.rect
    if (!rect || !this.contextMenu) return false
    void this.contextMenu.open(rect.left, rect.bottom)
    return true
  }

  /** Menú con los niveles de encabezado, junto al cursor. */
  private chooseHeading(): boolean {
    const rect = this.caretTarget()?.rect
    if (!rect || !this.contextMenu) return false
    const { heading, noHeading } = this.labels.contextMenu
    this.contextMenu.show([1, 2, 3, 4, 5, 6, 0].map((level) => ({
      id: level ? `heading${level}` : 'noHeading',
      title: level ? heading.replace('{level}', String(level)) : noHeading,
      run: () => this.runCommand(`editor:set-heading-${level}`),
    })), rect.left, rect.bottom)
    return true
  }

  toggleInline(before: string, after: string, placeholder: string): void {
    this.focusRoot()
    // Formatos conocidos: se quitan si ya están y actúan sobre la palabra del cursor.
    const kind = INLINE_KINDS[`${before}${after}`]
    if (kind && this.runFormat(kind)) return
    this.runInline(({ doc, anchor, head }) => {
      const from = Math.min(anchor, head)
      const to = Math.max(anchor, head)
      if (from !== to && doc.slice(from - before.length, from) === before && doc.slice(to, to + after.length) === after) {
        return {
          changes: [{ from: from - before.length, to: from, insert: '' }, { from: to, to: to + after.length, insert: '' }],
          anchor: anchor - before.length,
          head: head - before.length,
        }
      }
      const text = from === to ? placeholder : doc.slice(from, to)
      const start = from + before.length
      return { changes: [{ from, to, insert: before + text + after }], anchor: start, head: start + text.length }
    })
  }

  toggleBlock(prefix: string): void {
    this.focusRoot()
    const heading = /^(#{1,6}) $/.exec(prefix)
    const command = prefix === ''
      ? (state: TextState) => setHeading(state, 0)
      : heading
        ? (state: TextState) => setHeading(state, heading[1].length)
        : prefix === '> '
          ? toggleBlockquote
          : prefix === '- '
            ? toggleBulletList
            : prefix === '1. '
              ? withRenumber(toggleNumberList)
              : prefix === '- [ ] '
                ? (state: TextState) => toggleCheckList(state)
                : null
    if (command && this.runRule(command)) return
    // Prefijo propio de la app: se pone o se quita al principio de la línea.
    this.runRule(({ doc, head }) => {
      const at = head === 0 ? 0 : doc.lastIndexOf('\n', head - 1) + 1
      const has = prefix !== '' && doc.startsWith(prefix, at)
      const caret = Math.max(at, head + (has ? -prefix.length : prefix.length))
      return { changes: [{ from: at, to: at + (has ? prefix.length : 0), insert: has ? '' : prefix }], anchor: caret, head: caret }
    })
  }

  /** Abre el panel de buscar (y reemplazar) del editor. */
  openSearch(replace = false): void {
    this.search?.open({ replace })
  }

  closeSearch(): void {
    this.search?.close()
  }

  isSearchOpen(): boolean {
    return this.search?.isOpen() ?? false
  }

  /** Pliega o despliega la sección del cursor (o de `line`). */
  toggleFold(line?: number): boolean {
    return this.folding?.toggle(line) ?? false
  }

  foldAll(): void {
    this.folding?.foldAll()
  }

  unfoldAll(): void {
    this.folding?.unfoldAll()
  }

  getFolds(): number[] {
    return this.folding?.getFolds() ?? []
  }

  setFolds(lines: number[]): void {
    this.folding?.setFolds(lines)
  }

  insertTemplate(template: string): void {
    this.insert(template)
  }

  /** Inserta una tabla en su propio hueco, con el cursor en la primera celda. */
  insertTable(table?: string): void {
    this.focusRoot()
    this.runRule((state) => insertTable(state, table))
  }

  wrapOrInsert(template: string, placeholder: string): void {
    this.focusRoot()
    this.insert(template.replace('${sel}', () => this.selectedText() ?? placeholder))
  }

  // ---------------------------------------------------------------------------
  // Extension points — override in LiveEditorPlus
  // ---------------------------------------------------------------------------

  protected parseDocument(rawLines: string[]): LiveLine[] {
    return parseLiveDocument(rawLines)
  }

  protected createNode(seg: LiveSegment): Node {
    return createSegmentNode(seg)
  }

  protected renderLine(line: LiveLine, index: number): HTMLElement {
    return renderLineElement(line, index, (seg) => this.createNode(seg))
  }

  /** Última palabra sobre una edición antes de aplicarla: la misma, otra, o `null` para no hacer nada. */
  protected guardEdit(edit: TextEdit & { others?: number[] }, _source: EditSource): (TextEdit & { others?: number[] }) | null {
    return edit
  }

  /** ¿Escriben estos cambios en la celda de una tabla? */
  protected writesInTable(_changes: readonly TextChange[]): boolean {
    return false
  }

  /**
   * Lo que hace `rule` a lo elegido, celda a celda si son varias de una tabla.
   * `undefined` si no es el caso.
   */
  protected editPerCell(_rule: (state: TextState) => TextEdit | null, _state: TextState): TextEdit | null | undefined {
    return undefined
  }

  /** ¿Cabe un bloque (una lista, un encabezado…) donde está el cursor? En una celda, no. */
  protected takesBlocks(): boolean {
    return true
  }

  /** Una tecla para el bloque del cursor, después de las sugerencias, los cursores y los enlaces. `true` = consumida. */
  protected handleBlockKey(_e: KeyboardEvent): boolean {
    return false
  }

  /** Lo mismo, dicho por un teclado que no manda teclas (`inputType` de `beforeinput`). */
  protected handleBlockInput(_inputType: string): boolean {
    return false
  }

  /** Un clic que lleva el cursor a un sitio que el navegador no acierta. `true` = consumido. */
  protected handleBlockMouseDown(_e: MouseEvent): boolean {
    return false
  }

  /** El teclado va a componer una palabra, y la escribe él. */
  protected beforeComposition(): void {
    // Override in LiveEditorPlus
  }

  // ---------------------------------------------------------------------------
  // Undo / Redo
  // ---------------------------------------------------------------------------

  public undo(): void {
    this.travel(this.settings.editable && this.history.undo(this.lines))
  }

  public redo(): void {
    this.travel(this.settings.editable && this.history.redo(this.lines))
  }

  private travel(step: ReturnType<History['undo']> | false): void {
    if (!step) return
    this.clearCursors()
    this.lines = step.lines
    this.render()
    if (step.selection) this.restoreSelection(step.selection, 'visible')
    this.syncFocus()
    this.emitChange()
  }

  // ---------------------------------------------------------------------------
  // Event handlers
  // ---------------------------------------------------------------------------

  private emitChange(): void {
    this.queueStats()
    if (this.changeCallback) this.changeCallback(this.getValue())
  }

  private normalizeInputText(text: string): string {
    return text.replace(/\r\n?/g, '\n')
  }

  private toLines(text: string): string[] {
    return this.normalizeInputText(text).split('\n')
  }

  private positionToDom(pos: TextPosition): { node: Node; offset: number } | null {
    const el = lineElement(this.root, pos.line)
    if (!el) return null
    return setFlatOffset(el, Math.max(0, Math.min(pos.offset, this.lines[pos.line]?.length ?? 0)))
  }

  protected saveSelection(): SelectionSnapshot | null {
    const sel = selectionOf(this.root)
    if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !sel.focusNode) return null
    if (!this.root.contains(sel.anchorNode) || !this.root.contains(sel.focusNode)) return null

    const anchor = this._rangeEndpointToLineOffset(sel.anchorNode, sel.anchorOffset)
    const focus = this._rangeEndpointToLineOffset(sel.focusNode, sel.focusOffset)
    if (!anchor || !focus) return null
    return { anchor, focus }
  }

  private restoreSelection(selection: SelectionSnapshot, scroll: ScrollMode = this.scrollMode): void {
    this.remembered = selection
    this.revealHiddenLine(selection.focus.line)
    const anchor = this.positionToDom(selection.anchor)
    const focus = this.positionToDom(selection.focus)
    const sel = selectionOf(this.root)
    if (!anchor || !focus || !sel) return

    let restored = false
    try {
      if (typeof sel.setBaseAndExtent === 'function') {
        sel.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset)
        restored = true
      } else {
        const anchorFlat = this._lineOffsetToFlat(selection.anchor.line, selection.anchor.offset)
        const focusFlat = this._lineOffsetToFlat(selection.focus.line, selection.focus.offset)
        const range = docOf(this.root).createRange()
        if (anchorFlat !== null && focusFlat !== null && anchorFlat > focusFlat) {
          range.setStart(focus.node, focus.offset)
          range.setEnd(anchor.node, anchor.offset)
        } else {
          range.setStart(anchor.node, anchor.offset)
          range.setEnd(focus.node, focus.offset)
        }
        sel.removeAllRanges()
        sel.addRange(range)
        restored = true
      }
    } catch { /* best-effort */ }

    if (restored) {
      this.scrollMode = scroll
      this.scroller.queue(scroll)
    }
  }
  /** Destapa una línea que el render tiene escondida (plegado, tabla dibujada, gráfico…). */
  protected revealHiddenLine(line: number): void {
    if (this.folding?.isHidden(line)) this.folding.revealLine(line)
  }

  /** ¿La línea está ahora mismo sustituida por algo dibujado (tabla, gráfico)? */
  protected isDrawnLine(_line: number): boolean {
    return false
  }

  private getTextSelection(): TextSelection | null {
    const sel = selectionOf(this.root)
    if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !sel.focusNode) return null

    const range = sel.getRangeAt(0)
    if (
      !this.root.contains(range.startContainer)
      || !this.root.contains(range.endContainer)
      || !this.root.contains(sel.anchorNode)
      || !this.root.contains(sel.focusNode)
    ) return null

    const start = this._rangeEndpointToLineOffset(range.startContainer, range.startOffset)
    const end = this._rangeEndpointToLineOffset(range.endContainer, range.endOffset)
    const anchor = this._rangeEndpointToLineOffset(sel.anchorNode, sel.anchorOffset)
    const focus = this._rangeEndpointToLineOffset(sel.focusNode, sel.focusOffset)
    if (!start || !end || !anchor || !focus) return null

    const startFlat = this._lineOffsetToFlat(start.line, start.offset)
    const endFlat = this._lineOffsetToFlat(end.line, end.offset)
    if (startFlat === null || endFlat === null) return null

    return {
      anchor,
      focus,
      start,
      end,
      startFlat: Math.min(startFlat, endFlat),
      endFlat: Math.max(startFlat, endFlat),
      isCollapsed: sel.isCollapsed || startFlat === endFlat,
    }
  }

  private replaceCurrentSelection(text: string, kind: EditKind = 'other', source: Partial<EditSource> = {}): boolean {
    const state = this.textState()
    return state ? this.replaceFlatRange(Math.min(state.anchor, state.head), Math.max(state.anchor, state.head), text, kind, source) : false
  }
  private replaceFlatRange(startFlat: number, endFlat: number, text: string, kind: EditKind = 'other', source: Partial<EditSource> = {}): boolean {
    const length = this.getValue().length
    const from = Math.max(0, Math.min(startFlat, length))
    const to = Math.max(from, Math.min(endFlat, length))
    const insert = this.normalizeInputText(text)
    if (from === to && insert.length === 0) return false
    const at = from + insert.length
    return this.applyTextEdit({ changes: [{ from, to, insert }], anchor: at, head: at }, kind, source)
  }

  // ---------------------------------------------------------------------------
  // Edición con el texto primero
  //
  // El navegador no toca el DOM al teclear: el cambio se aplica a `lines`, se
  // repinta lo afectado y se coloca la selección. Así no se cuelan espacios
  // duros ni se descuadra el cursor al releer el DOM.
  // ---------------------------------------------------------------------------

  /**
   * Único punto por el que cambia el texto: anota el paso de deshacer y
   * repinta. No toca la selección ni avisa a la app. `false` si no hay cambio.
   * `force`: también en solo lectura. `cosmetic`: solo recoloca lo que ya había (alinear una tabla); se deshace con lo anterior.
   */
  private commitLines(
    next: string[],
    step: { kind?: EditKind; before?: SelectionSnapshot | null; after?: SelectionSnapshot | null; cosmetic?: boolean; force?: boolean } = {},
  ): boolean {
    const previous = this.lines
    if (!this.settings.editable && !step.force) return false
    if (!lineDiff(previous, next)) return false
    const live = this.saveSelection()
    const before = step.before === undefined ? live : step.before
    this.lines = next
    if (!live && this.remembered) this.remembered = mapSelection(previous, next, this.remembered)
    const selection = { before, after: step.after ?? null }
    if (step.cosmetic && previous.length === next.length) this.history.amend(previous, next, selection)
    else this.history.record(previous, next, selection, step.kind ?? 'other')
    this.render()
    return true
  }

  /** Las features que reformatean su propio DOM (tablas) dejan teclear al navegador. */
  protected handlesTextInputNatively(): boolean {
    return false
  }

  private textState(): TextState | null {
    const selection = this.getTextSelection()
    if (selection) {
      const anchor = this._lineOffsetToFlat(selection.anchor.line, selection.anchor.offset)
      const head = this._lineOffsetToFlat(selection.focus.line, selection.focus.offset)
      if (anchor !== null && head !== null) return { doc: this.getValue(), anchor, head }
    }
    return { doc: this.getValue(), ...this.getSelection() }
  }
  protected applyTextEdit(edit: TextEdit, kind: EditKind = 'other', source: Partial<EditSource> = {}): boolean {
    if (!this.settings.editable && edit.changes.length) return false
    const { repeated = false } = source
    const edited = edit.changes.length
      ? this.editedLines(repeated ? { ...edit, others: this.extraCursors } : edit, { kind, ...source })
      : { lines: this.lines, after: { anchor: positionIn(this.lines, edit.anchor), focus: positionIn(this.lines, edit.head) } }
    if (!edited) return false
    if (!repeated) this.clearCursors()
    const { lines: next, after } = edited
    const changed = this.commitLines(next, { kind, after })
    const scroll: ScrollMode = !changed || kind === 'newline' ? 'safe' : 'visible'
    this.restoreSelection(after, scroll)
    if (changed) {
      this.syncFocus()
      this.onEditSettled()
      this.emitChange()
    }
    return true
  }

  /**
   * Las líneas tras `edit` y dónde queda la selección, cuidando las imágenes
   * que van dentro de la nota: sus datos se borran enteros o no se tocan, nada
   * se escribe en su línea, los que llegan con lo que se escribe van al final, y
   * los de una imagen que se borró y ya nadie usa se van con ella. Todo en el
   * mismo paso de deshacer. `null` si `guardEdit` no deja nada que hacer.
   */
  private editedLines(edit: TextEdit & { others?: number[] }, source: EditSource): { lines: string[]; after: SelectionSnapshot } | null {
    const locate = (flat: number) => positionIn(this.lines, flat)
    // En una celda no caben los datos de una imagen, por cortos que sean.
    const carried = unpackCarried(this.lines, edit, this.writesInTable(edit.changes) ? 0 : undefined)
    const guarded = this.guardEdit(carried ? { ...edit, ...carried.edit } : edit, source)
    if (!guarded) return null
    if (guarded.others) this.extraCursors = [...new Set(guarded.others)].filter((at) => at !== guarded.head)
    const flatOf = ({ line, offset }: TextPosition) => this._lineOffsetToFlat(line, offset) ?? 0
    const kept = keepDataLines(this.lines, guarded, locate, flatOf, this.viewMode === 'source')
    const { changes, anchor, head } = guardPayloads(this.lines, kept, locate)
    const removed = this.removedImages(changes)
    let lines = this.applyChanges(changes)
    let after = { anchor: positionIn(lines, anchor), focus: positionIn(lines, head) }
    const settle = (next: string[]) => {
      if (next === lines) return
      after = mapSelection(lines, next, after)
      lines = next
    }
    if (carried?.definitions.length) settle(appendDefinitions(lines, carried.definitions))
    if (removed) settle(dropOrphans(lines, removed))
    return { lines, after }
  }

  /** Lo que borran unos cambios, si en ello va alguna imagen por referencia (`![pie][etiqueta]`). */
  private removedImages(changes: readonly TextChange[]): string {
    let removed = ''
    for (const { from, to } of changes) if (to > from) removed += `${this.getValue().slice(from, to)}\n`
    return removed.includes('![') ? removed : ''
  }

  /** Una edición terminó: ya está pintada y con el cursor en su sitio (deshacer no pasa por aquí). */
  protected onEditSettled(): void {
    // Override in LiveEditorPlus
  }

  /** Las líneas tras unos cambios; las que no se tocan son las mismas de antes. */
  private applyChanges(changes: TextChange[]): string[] {
    const lines = [...this.lines]
    // De abajo arriba, para que los offsets de los demás sigan valiendo.
    // Dos cambios en el mismo sitio quedan en el orden en que vienen.
    for (const change of [...changes].reverse().sort((a, b) => b.from - a.from || b.to - a.to)) {
      const from = positionIn(lines, change.from)
      const to = change.to === change.from ? from : positionIn(lines, change.to)
      const text = lines[from.line].slice(0, from.offset) + this.normalizeInputText(change.insert) + lines[to.line].slice(to.offset)
      lines.splice(from.line, to.line - from.line + 1, ...text.split('\n'))
    }
    return lines
  }

  /** Un texto tecleado: reglas de pares y envoltura, o sustituir la selección. */
  private typeText(raw: string): boolean {
    const text = normalizeTypedText(raw)
    if (this.extraCursors.length && text) return this.runMulti({ kind: 'insert', text })
    const state = this.textState()
    if (!state || !text) return false
    const ruled = text.length === 1
      ? this.pairRule(state, text)
      : null
    const from = Math.min(state.anchor, state.head)
    const to = Math.max(state.anchor, state.head)
    const at = from + text.length
    const done = this.applyTextEdit(ruled ?? { changes: [{ from, to, insert: text }], anchor: at, head: at }, 'type')
    // Teclados chinos: 【【 y 】】 se convierten en [[ y ]].
    if (text === '【' || text === '】') {
      const after = this.textState()
      if (after && after.anchor === after.head && after.doc.slice(after.head - 2, after.head) === text + text) {
        const pair = text === '【' ? '[[' : ']]'
        this.applyTextEdit({ changes: [{ from: after.head - 2, to: after.head, insert: pair }], anchor: after.head, head: after.head }, 'type')
      }
    }
    this.completion?.onTextInput()
    return done
  }

  /** Envolver, cerrar o saltar un par, según los ajustes. */
  private pairRule(state: TextState, text: string): TextEdit | null {
    const perCell = this.editPerCell((piece) => this.pairRuleAt(piece, text), state)
    return perCell === undefined ? this.pairRuleAt(state, text) : perCell
  }

  private pairRuleAt(state: TextState, text: string): TextEdit | null {
    const { autoPairBrackets, autoPairMarkdown: autoPairMarks } = this.settings
    const wraps = isBracket(text) ? autoPairBrackets : isMark(text) ? autoPairMarks : true
    return (wraps ? wrapSelection(state, text) : null)
      ?? (autoPairBrackets ? skipClosing(state, text) ?? autoPair(state, text) : null)
      ?? (autoPairMarks ? autoPairMarkdown(state, text) : null)
  }

  /** Aplica una regla sobre el estado actual; `false` si no aplica. Sin `kind` es un comando: no se tecleó. */
  private runRule(rule: (state: TextState) => TextEdit | null, kind?: EditKind): boolean {
    const state = this.textState()
    const edit = state ? rule(state) : null
    return state && edit ? this.applyTextEdit(edit, kind, kind ? {} : { command: state }) : false
  }

  /** Un comando que pone marcas alrededor de lo elegido: en todos los cursores y, en una tabla, celda a celda. */
  private runInline(rule: (state: TextState) => TextEdit | null): boolean {
    let inTable = false
    const perCell = (state: TextState) => {
      const edit = this.editPerCell(rule, state)
      if (edit === undefined) return rule(state)
      inTable = true
      return edit
    }
    const done = this.extraCursors.length
      ? this.runAtCursors((doc, carets) => formatAtCarets(doc, carets, perCell))
      : this.runRule(perCell)
    // En una tabla no hay plan B: las marcas alrededor de todo abarcarían las barras.
    return done || inTable
  }

  /** Formato en línea: pone, amplía o quita las marcas. */
  private runFormat(kind: InlineKind): boolean {
    return this.runInline((state) => toggleFormat(state, kind))
  }

  // ---------------------------------------------------------------------------
  // Varios cursores
  // ---------------------------------------------------------------------------

  /** Aplica `op` en el cursor principal y en los extra (un paso de deshacer). */
  private runMulti(op: MultiOp): boolean {
    const kind = op.kind === 'insert' ? (op.text.includes('\n') ? 'newline' : 'type') : 'delete'
    return this.runAtCursors((doc, carets) => {
      const { changes, carets: placed } = multiCursorEdit(doc, carets, op)
      return changes.length ? { changes, carets: placed.map((at) => ({ anchor: at, head: at })) } : null
    }, kind)
  }

  /** Aplica en un paso lo que `edit` hace con todos los cursores: el principal, el primero, y los extra. */
  private runAtCursors(edit: (doc: string, carets: Caret[]) => MultiEdit | null, kind: EditKind = 'other'): boolean {
    const state = this.textState()
    const result = state && edit(state.doc, [
      { anchor: state.anchor, head: state.head },
      ...this.extraCursors.map((head) => ({ anchor: this.extraAnchors.get(head) ?? head, head })),
    ])
    if (!result) return false
    const [main, ...extras] = result.carets
    this.editAtCursors(result.changes, main, extras, kind)
    return true
  }

  /** Aplica unos cambios que dejan un cursor en `main` y los demás en `extras`; si no se hace nada, siguen donde estaban. */
  private editAtCursors(changes: TextChange[], main: Caret, extras: Caret[], kind: EditKind): void {
    const before = { cursors: this.extraCursors, anchors: this.extraAnchors }
    const others = extras.filter(({ head }) => head !== main.head)
    this.extraCursors = [...new Set(others.map(({ head }) => head))]
    this.extraAnchors = new Map(others.filter(({ anchor, head }) => anchor !== head).map(({ anchor, head }) => [head, anchor]))
    if (!this.applyTextEdit({ changes, ...main }, kind, { repeated: true })) {
      this.extraCursors = before.cursors
      this.extraAnchors = before.anchors
    }
    this.paintCursors()
  }

  /** Cambia el texto sin que los cursores extra pierdan su sitio: `follow` dice dónde queda cada uno. */
  protected keepExtraCursors(change: () => void, follow: (at: TextPosition) => TextPosition): void {
    const places = this.extraCursors.map((head) => [head, this.extraAnchors.get(head) ?? head].map((flat) => this._flatToLineOffset(flat)))
    const flatOf = (at: TextPosition | null) => {
      const next = at && follow(at)
      return (next && this._lineOffsetToFlat(next.line, next.offset)) ?? 0
    }
    change()
    if (!places.length) return
    const moved = places.map(([head, anchor]) => [flatOf(head), flatOf(anchor)] as const)
    this.extraCursors = moved.map(([head]) => head)
    this.extraAnchors = new Map(moved.filter(([head, anchor]) => head !== anchor))
    this.paintCursors()
  }

  /** Añade un cursor en la línea de arriba (-1) o abajo (1) del más extremo, en la misma columna. */
  private addCursor(direction: -1 | 1): boolean {
    const state = this.textState()
    if (!state) return false
    const all = [state.head, ...this.extraCursors]
    const edge = direction > 0 ? Math.max(...all) : Math.min(...all)
    const pos = this._flatToLineOffset(edge)
    if (!pos) return false
    const target = pos.line + direction
    if (target < 0 || target >= this.lines.length) return true
    const flat = this._lineOffsetToFlat(target, Math.min(pos.offset, this.lines[target].length))
    if (flat !== null && flat !== state.head && !this.extraCursors.includes(flat)) this.extraCursors.push(flat)
    this.paintCursors()
    return true
  }

  /** Posición del modelo bajo un punto de la pantalla, o `null`. */
  positionFromPoint(x: number, y: number): TextPosition | null {
    const point = caretFromPoint(this.root, x, y)
    return point && this._rangeEndpointToLineOffset(point.node, point.offset)
  }

  /** Alt+clic: pone (o quita) un cursor extra en el punto. */
  private toggleCursorAt(x: number, y: number): boolean {
    const pos = this.positionFromPoint(x, y)
    const flat = pos ? this._lineOffsetToFlat(pos.line, pos.offset) : null
    if (flat === null) return false
    const state = this.textState()
    if (state && state.head === flat) return true
    const index = this.extraCursors.indexOf(flat)
    if (index >= 0) this.extraCursors.splice(index, 1)
    else {
      if (!state) return false
      this.extraCursors.push(flat)
    }
    this.paintCursors()
    return true
  }

  private clearCursors(): void {
    if (!this.extraCursors.length) return
    this.extraCursors = []
    this.extraAnchors.clear()
    this.paintCursors()
  }

  /**
   * Ctrl+Mayús+D: sin selección, selecciona la palabra; con ella, añade la
   * siguiente aparición como otra selección. Con `all` (Ctrl+Mayús+L), todas.
   */
  private selectOccurrence(all: boolean): boolean {
    const state = this.textState()
    if (!state) return false
    let from = Math.min(state.anchor, state.head)
    let to = Math.max(state.anchor, state.head)
    let wholeWord = false
    if (from === to) {
      const word = wordRangeAt(state.doc, state.head)
      if (!word) return true
      from = word.from
      to = word.to
      wholeWord = true
      if (!all) {
        this.restoreSelectionByFlat(from, to)
        return true
      }
    }
    const text = state.doc.slice(from, to)
    if (all) {
      this.extraCursors = []
      this.extraAnchors.clear()
      for (const range of allOccurrences(state.doc, text, wholeWord)) {
        if (range.from === from) continue
        this.extraCursors.push(range.to)
        this.extraAnchors.set(range.to, range.from)
      }
      this.restoreSelectionByFlat(from, to)
      this.paintCursors()
      return true
    }
    const taken = [{ from, to }, ...this.extraCursors.map((head) => ({ from: this.extraAnchors.get(head) ?? head, to: head }))]
    const last = taken.reduce((a, b) => (a.from > b.from ? a : b))
    const next = nextOccurrence(state.doc, text, last.to, taken, wholeWord)
    if (!next) return true
    this.extraCursors.push(next.to)
    this.extraAnchors.set(next.to, next.from)
    this.paintCursors()
    return true
  }

  /** Pinta las selecciones de los cursores extra con `CSS.highlights` (sin tocar el DOM). */
  private paintExtraSelections(): void {
    const ranges: Range[] = []
    for (const head of this.extraCursors) {
      const anchor = this.extraAnchors.get(head)
      if (anchor === undefined || anchor === head) continue
      const a = this._flatToLineOffset(Math.min(anchor, head))
      const b = this._flatToLineOffset(Math.max(anchor, head))
      const start = a ? this.positionToDom(a) : null
      const end = b ? this.positionToDom(b) : null
      if (!start || !end) continue
      const range = rangeBetween(start, end)
      if (range) ranges.push(range)
    }
    paintHighlight('veloxmd-extra-selection', this, ranges, this.root)
  }

  /** Mueve los cursores extra como el principal: por carácter o por palabra; `extend` amplía su selección. */
  private moveExtraCursors(direction: -1 | 1, byWord: boolean, extend: boolean): void {
    const doc = this.getValue()
    const anchors = new Map<number, number>()
    const moved = new Set<number>()
    for (const head of this.extraCursors) {
      const anchor = this.extraAnchors.get(head) ?? head
      const next = !extend && anchor !== head
        ? (direction < 0 ? Math.min(anchor, head) : Math.max(anchor, head))
        : byWord ? moveByGroup(doc, head, direction) : moveByChar(doc, head, direction)
      moved.add(next)
      if (extend && next !== anchor) anchors.set(next, anchor)
    }
    this.extraCursors = [...moved]
    this.extraAnchors = anchors
    this.paintCursors()
  }

  /** Dibuja los cursores extra (una raya fina) sin tocar el texto. */
  private paintCursors(): void {
    this.paintExtraSelections()
    if (!this.extraCursors.length) {
      if (this.cursorLayer) this.cursorLayer.replaceChildren()
      return
    }
    if (!this.cursorLayer) {
      this.cursorLayer = document.createElement('div')
      this.cursorLayer.className = 'veloxmd-cursor-layer'
      this.cursorLayer.setAttribute('aria-hidden', 'true')
      this.wrapper.appendChild(this.cursorLayer)
      this.offOutside.push(
        listenOutside(this.root, 'window', 'scroll', () => this.paintCursors(), true),
        listenOutside(this.root, 'window', 'resize', () => this.paintCursors()),
      )
    }
    const box = this.wrapper.getBoundingClientRect()
    const marks: HTMLElement[] = []
    for (const flat of this.extraCursors) {
      const pos = this._flatToLineOffset(flat)
      const dom = pos ? this.positionToDom(pos) : null
      if (!pos || !dom) continue
      let rect: DOMRect | null = null
      try {
        const range = docOf(this.root).createRange()
        range.setStart(dom.node, dom.offset)
        range.setEnd(dom.node, dom.offset)
        rect = range.getClientRects()[0] ?? null
      } catch { /* posición no válida */ }
      const lineEl = lineElement(this.root, pos.line)
      if (!rect || (rect.height === 0 && lineEl)) {
        const lineRect = lineEl?.getBoundingClientRect()
        if (!lineRect) continue
        const padding = lineEl ? parseFloat(getComputedStyle(lineEl).paddingLeft) || 0 : 0
        rect = new DOMRect(lineRect.left + padding, lineRect.top, 0, lineRect.height)
      }
      const mark = document.createElement('div')
      mark.className = 'veloxmd-extra-cursor'
      mark.style.left = `${rect.left - box.left}px`
      mark.style.top = `${rect.top - box.top}px`
      mark.style.height = `${rect.height}px`
      marks.push(mark)
    }
    this.cursorLayer.replaceChildren(...marks)
  }

  /** Los rangos de todos los cursores, en orden de texto. */
  private allRanges(state: TextState): Array<{ from: number; to: number }> {
    return [
      { from: Math.min(state.anchor, state.head), to: Math.max(state.anchor, state.head) },
      ...this.extraCursors.map((head) => {
        const anchor = this.extraAnchors.get(head) ?? head
        return { from: Math.min(anchor, head), to: Math.max(anchor, head) }
      }),
    ].sort((a, b) => a.from - b.from)
  }

  private selectedText(): string | null {
    const selection = this.getTextSelection()
    if (!selection || selection.isCollapsed) return null
    return this.getValue().slice(selection.startFlat, selection.endFlat)
  }

  // ---------------------------------------------------------------------------
  // Borrar, sangrar y moverse
  // ---------------------------------------------------------------------------

  private deleteBy(direction: -1 | 1, unit: DeleteUnit = 'character'): boolean {
    const comfort = this.comfort?.getOptions()
    const tabSize = comfort?.tabSize ?? 2
    return this.runRule((state) => deleteText(state, direction, unit, tabSize, tabSize), 'delete')
  }

  /** Tab: sangra las líneas seleccionadas (o el elemento de lista); sin selección, inserta la sangría. */
  private handleTab(reverse: boolean): boolean {
    const { smartLists } = this.settings
    const inList = (state: TextState) => indentListItem(state, reverse, smartLists)
    if (this.runRule(smartLists ? withRenumber(inList) : inList)) return true
    const state = this.textState()
    if (!state) return false
    if (reverse || state.anchor !== state.head) return this.runRule((s) => indentLines(s, reverse, this.indentUnit()))
    return this.replaceCurrentSelection(this.indentUnit())
  }

  /** Un elemento de lista se mueve con sus hijos; si no, la línea. */
  private moveSelectedLines(direction: -1 | 1): boolean {
    if (!this.settings.smartLists) return this.runRule((state) => moveLines(state, direction))
    return this.runRule(withRenumber((state) => moveListBlock(state, direction) ?? moveLines(state, direction)))
  }

  /** Enter: sigue la lista, conserva la sangría o abre el par vacío; con Mayús, salto sin marcador. */
  private handleEnter(shift: boolean): boolean {
    if (this.extraCursors.length) return this.enterAtCursors(shift)
    if (!this.settings.smartLists) return this.runRule((state) => newlineAndIndent(state, this.indentUnit()), 'newline')
    if (shift) {
      return this.runRule(newlineIndentOnly, 'newline') || this.replaceCurrentSelection('  \n', 'newline')
    }
    const fold = this.foldAtCaret()
    if (fold && this.runRule(withRenumber((state) => enterAfterFold(state, fold)), 'newline')) return true
    return this.runRule(withRenumber((state) => enterOnParent(state) ?? continueList(state)), 'newline')
      || this.runRule((state) => newlineAndIndent(state, this.indentUnit()), 'newline')
  }

  /** Enter con varios cursores: en cada uno, lo mismo que si fuera el único. */
  private enterAtCursors(shift: boolean): boolean {
    const plain = (state: TextState) => newlineAndIndent(state, this.indentUnit())
    const hardBreak = ({ anchor, head }: TextState) => {
      const from = Math.min(anchor, head)
      return { changes: [{ from, to: Math.max(anchor, head), insert: '  \n' }], anchor: from + 3, head: from + 3 }
    }
    const inList = (state: TextState) => {
      const fold = this.folding?.foldedRange(positionIn(this.lines, state.head).line)
      return (fold ? enterAfterFold(state, fold) : null) ?? enterOnParent(state) ?? continueList(state)
    }
    return this.runAtCursors((doc, carets) => {
      if (!this.settings.smartLists) return editAtCarets(doc, carets, plain)
      if (shift) return editAtCarets(doc, carets, (state) => newlineIndentOnly(state) ?? hardBreak(state))
      return editAtCarets(doc, carets, plain, inList)
    }, 'newline')
  }

  /** El tramo plegado de la línea del cursor, o `null`. */
  private foldAtCaret(): { from: number; to: number } | null {
    const line = this.saveSelection()?.focus.line
    return line === undefined ? null : this.folding?.foldedRange(line) ?? null
  }

  /** Mueve (o copia) un tramo de texto a `at` y lo deja seleccionado. */
  private moveText(from: number, to: number, at: number, copy: boolean): void {
    const text = this.getValue().slice(from, to)
    const changes: TextChange[] = [{ from: at, to: at, insert: text }]
    if (!copy) changes.push({ from, to, insert: '' })
    const start = !copy && at > from ? at - (to - from) : at
    this.root.focus({ preventScroll: true })
    this.applyTextEdit({ changes, anchor: start, head: start + text.length }, 'other', { pasted: true })
  }

  /** Lo que inserta Tab: un tabulador o `tabSize` espacios (ajustes de comodidad). */
  private indentUnit(): string {
    return this.comfort?.getIndentUnit() ?? '  '
  }

  /** Comodidades: línea activa, guías, números de línea, ancho legible, sangría… */
  setComfortOptions(options: Partial<ComfortOptions>): void {
    this.comfort?.setOptions(options)
  }

  getComfortOptions(): ComfortOptions | null {
    return this.comfort?.getOptions() ?? null
  }

  private restoreSelectionByFlat(anchorFlat: number, focusFlat: number, scroll: ScrollMode = 'safe'): boolean {
    const length = this.getValue().length
    const anchor = this._flatToLineOffset(Math.max(0, Math.min(anchorFlat, length)))
    const focus = this._flatToLineOffset(Math.max(0, Math.min(focusFlat, length)))
    if (!anchor || !focus) return false
    this.restoreSelection({ anchor, focus }, scroll)
    return true
  }

  /** Lleva el cursor a `target`; con `extend`, amplía la selección. */
  private moveHead(target: number, extend: boolean): boolean {
    const state = this.textState()
    return state ? this.restoreSelectionByFlat(extend ? state.anchor : target, target) : false
  }

  private moveHorizontal(direction: -1 | 1, extend: boolean, byWord: boolean): boolean {
    const state = this.textState()
    if (!state) return false
    if (state.anchor !== state.head && !extend) return this.moveHead(this.edgeOf(state, direction), false)
    const target = byWord ? moveByGroup(state.doc, state.head, direction) : moveByChar(state.doc, state.head, direction)
    return this.moveHead(this.pastPayload(target, direction), extend)
  }

  /** Los datos de una imagen incrustada se cruzan de un paso: si `flat` cae dentro, su borde en el sentido de la marcha. */
  private pastPayload(flat: number, direction: -1 | 1): number {
    const at = this._flatToLineOffset(flat)
    const line = at ? this.lines[at.line] : ''
    return at && line.length >= PAYLOAD_MIN ? flat + payloadEdge(line, at.offset, direction) - at.offset : flat
  }

  /** Soltar algo sobre los datos de una imagen, aunque sea en su etiqueta, es soltarlo tras ellos. */
  private pastDataLine(flat: number): number {
    const at = this._flatToLineOffset(flat)
    const line = at ? this.lines[at.line] : ''
    return at && line.length >= PAYLOAD_MIN && dataDefinition(line) ? flat + line.length - at.offset : flat
  }

  /** Dónde acaba la nota para quien escribe: el final de su texto, antes de los datos de las imágenes. */
  private textEnd(): number {
    const end = proseEnd(this.lines)
    return (end && this._lineOffsetToFlat(end.line, end.offset)) ?? this.getValue().length
  }

  /** A dónde lleva Ctrl+Fin: al final del texto y, si ya está ahí o amplía la selección, al de verdad. */
  private documentEnd(extend: boolean): number {
    const end = this.textEnd()
    return extend || end === this.textState()?.head ? this.getValue().length : end
  }

  /** Hacia dónde avanza el texto con ← y →: de derecha a izquierda, al revés. */
  private arrowDirection(key: string): -1 | 1 {
    return (key === 'ArrowLeft') === (this.settings.direction === 'rtl') ? 1 : -1
  }

  private edgeOf(state: TextState, direction: -1 | 1): number {
    return direction < 0 ? Math.min(state.anchor, state.head) : Math.max(state.anchor, state.head)
  }

  /**
   * ↑ y ↓ los mueve el navegador, salvo dos casos: con texto seleccionado el
   * cursor va a su borde, y junto a algo dibujado (una tabla, un gráfico) se
   * entra en él en vez de saltarlo. `false` = que siga el navegador.
   */
  private moveVertical(direction: -1 | 1, extend: boolean): boolean {
    const state = this.textState()
    if (!state) return false
    if (!extend && state.anchor !== state.head) return this.moveHead(this.edgeOf(state, direction), false)
    const at = this._flatToLineOffset(state.head)
    if (!at) return false
    let next = at.line + direction
    while (this.folding?.isHidden(next)) next += direction
    if (next < 0 || next >= this.lines.length || !this.isDrawnLine(next) || !this.onEdgeRow(at, direction)) return false
    const target = this._lineOffsetToFlat(next, Math.min(at.offset, this.lines[next].length))
    return target === null ? false : this.moveHead(target, extend)
  }

  /** ¿El cursor está en la primera (o última) fila visual de su línea? */
  private onEdgeRow(at: TextPosition, direction: -1 | 1): boolean {
    const line = lineElement(this.root, at.line)?.getBoundingClientRect()
    const caret = this.caretTarget()?.rect
    if (!line || !caret) return true
    const gap = direction < 0 ? caret.top - line.top : line.bottom - caret.bottom
    return gap < Math.max(caret.height, 1) * 0.8
  }

  /**
   * Inicio y Fin van al borde de la fila que se ve; pulsados otra vez, al de
   * la línea entera. Inicio respeta la sangría y el marcador de la línea.
   */
  private moveToLineBoundary(direction: -1 | 1, extend: boolean): boolean {
    const state = this.textState()
    const at = state ? this._flatToLineOffset(state.head) : null
    if (!state || !at) return false
    const edge = this._lineOffsetToFlat(at.line, direction > 0 ? this.lines[at.line].length : 0)!
    const row = this.visualRowEdge(state.head, direction, extend)
    if (row !== null && row !== edge && row !== state.head) return true
    if (direction > 0) return this.moveHead(edge, extend)
    return this.runRule((s) => smartHome({ ...s, anchor: extend ? state.anchor : state.head, head: state.head }, extend)) || this.moveHead(edge, extend)
  }

  /** Mueve la selección al borde de la fila visual con el navegador y devuelve dónde quedó. */
  private visualRowEdge(head: number, direction: -1 | 1, extend: boolean): number | null {
    const selection = selectionOf(this.root)
    if (!selection || typeof selection.modify !== 'function') return null
    if (!extend && !selection.isCollapsed) this.moveHead(head, false)
    selection.modify(extend ? 'extend' : 'move', direction > 0 ? 'forward' : 'backward', 'lineboundary')
    return this.textState()?.head ?? null
  }

  private selectAll(): void {
    this.restoreSelectionByFlat(0, this.getValue().length, 'none')
  }

  /** Cambia el DOM sin que parezca que lo cambió el navegador. */
  protected runWithMutationSyncSuppressed(work: () => void): void {
    // Dentro de otro cambio propio no hay nada ajeno que recoger.
    if (this.ownDomWork++ === 0) this.collectDomMutations()
    try {
      work()
    } finally {
      this.ownDomWork--
      this.mutationObserver?.takeRecords()
    }
  }

  /** Recoge ya lo que el navegador haya cambiado por su cuenta. */
  private collectDomMutations(): void {
    const records = this.mutationObserver?.takeRecords()
    if (records?.length) this.onDomMutations(records)
  }

  /** El navegador (o una extensión) tocó el DOM: apunta en qué líneas y relee luego su texto. */
  private onDomMutations(records: MutationRecord[]): void {
    let changed = false
    for (const record of records) {
      const element = record.target instanceof Element ? record.target : record.target.parentElement
      if (element?.closest('[contenteditable="false"]')) continue
      changed = true
      const line = record.target === this.root ? -1 : lineIndexOf(this.root, record.target)
      if (line < 0) this.foreignLines = 'all'
      else if (this.foreignLines !== 'all') this.foreignLines.add(line)
    }
    if (changed) this.queueDomMutationSync()
  }

  /**
   * El navegador cambió el DOM por su cuenta (una tabla, el corrector del
   * móvil…): se lee el texto nuevo y se trata como una edición más.
   */
  private adoptDom(kind: EditKind, before: SelectionSnapshot | null, repaint: 'changed' | 'all' | 'none'): boolean {
    const previous = this.lines
    const after = this.saveSelection()
    this.readLines()
    if (!lineDiff(previous, this.lines)) {
      this.lines = previous
      return false
    }
    this.history.record(previous, this.lines, { before, after }, kind)
    if (repaint === 'none') this.adoptPaintedLines()
    // Con otro nº de líneas el DOM ya no casa con lo pintado: se rehace entero.
    else if (repaint === 'all' || previous.length !== this.lines.length) this.renderAll()
    else this.render()
    if (after && repaint !== 'none') this.restoreSelection(after, 'visible')
    return true
  }

  private queueDomMutationSync(): void {
    if (this.rendering || this.mutationSyncQueued || this.composing) return

    this.mutationSyncQueued = true
    queueMicrotask(() => {
      this.mutationSyncQueued = false
      if (this.rendering || this.composing) return
      if (this.adoptDom('other', this.selectionBeforeInput, 'all')) this.emitChange()
    })
  }

  private onBeforeInput(e: InputEvent): void {
    if (this.rendering) return
    if (!this.settings.editable) {
      e.preventDefault()
      return
    }
    this.selectionBeforeInput = this.saveSelection()
    if (this.composing && e.inputType === 'insertCompositionText') return
    if (!e.cancelable) return
    if (this.handleBlockInput(e.inputType)) {
      e.preventDefault()
      return
    }

    switch (e.inputType) {
      case 'insertText': {
        if (this.handlesTextInputNatively() || !e.data) return
        e.preventDefault()
        this.typeText(e.data)
        break
      }
      case 'insertParagraph':
        e.preventDefault()
        this.handleEnter(false)
        break
      case 'insertLineBreak':
        e.preventDefault()
        this.handleEnter(true)
        break
      // El teclado del móvil corrige una palabra; el sistema pega o suelta texto.
      case 'insertReplacementText':
      case 'insertFromYank':
      case 'insertFromDrop':
      case 'insertFromPaste':
      case 'insertFromPasteAsQuotation': {
        const text = e.dataTransfer?.getData('text/plain') || e.data || ''
        if (!text) return
        e.preventDefault()
        this.replaceTarget(e, text)
        break
      }
      case 'deleteByCut':
      case 'deleteByDrag':
      case 'deleteContent':
        e.preventDefault()
        this.replaceTarget(e, '')
        break
      case 'insertTranspose':
        e.preventDefault()
        this.runRule(transposeChars)
        break
      case 'deleteContentBackward':
        e.preventDefault()
        this.deleteBy(-1)
        break
      case 'deleteContentForward':
        e.preventDefault()
        this.deleteBy(1)
        break
      case 'deleteWordBackward':
        e.preventDefault()
        this.deleteBy(-1, 'word')
        break
      case 'deleteWordForward':
        e.preventDefault()
        this.deleteBy(1, 'word')
        break
      case 'deleteEntireSoftLine':
        e.preventDefault()
        this.runRule(withRenumber(deleteLines))
        break
      case 'deleteHardLineBackward':
      case 'deleteSoftLineBackward':
        e.preventDefault()
        this.deleteBy(-1, 'line')
        break
      case 'deleteHardLineForward':
      case 'deleteSoftLineForward':
        e.preventDefault()
        this.deleteBy(1, 'line')
        break
      case 'historyUndo':
        e.preventDefault()
        this.undo()
        break
      case 'historyRedo':
        e.preventDefault()
        this.redo()
        break
      case 'formatBold':
        e.preventDefault()
        this.toggleInline('**', '**', 'bold')
        break
      case 'formatItalic':
        e.preventDefault()
        this.toggleInline('*', '*', 'italic')
        break
      case 'formatUnderline':
        e.preventDefault()
        this.toggleInline('<u>', '</u>', 'underline')
        break
      case 'formatStrikeThrough':
        e.preventDefault()
        this.toggleInline('~~', '~~', 'strikethrough')
        break
    }
  }
  /** Sustituye el rango que indica el navegador (o la selección) por `text`. */
  private replaceTarget(e: InputEvent, text: string): void {
    const target = e.getTargetRanges?.()[0]
    const from = target ? this._rangeEndpointToLineOffset(target.startContainer, target.startOffset) : null
    const to = target ? this._rangeEndpointToLineOffset(target.endContainer, target.endOffset) : null
    const start = from ? this._lineOffsetToFlat(from.line, from.offset) : null
    const end = to ? this._lineOffsetToFlat(to.line, to.offset) : null
    const source = { pasted: /^insertFrom/.test(e.inputType) }
    if (start !== null && end !== null && start !== end) this.replaceFlatRange(start, end, text, 'other', source)
    else this.replaceCurrentSelection(text, 'other', source)
  }

  protected onInput(): void {
    if (this.rendering) return
    if (this.composing) {
      this.readLines()
      this.emitChange()
      return
    }
    if (this.adoptDom('type', this.selectionBeforeInput, 'changed')) this.emitChange()
  }

  protected onPaste(e: ClipboardEvent): void {
    this.pasteTransfer(e)
    e.preventDefault()
  }

  /** Pega o suelta en la selección: archivos e imágenes como adjuntos, y lo demás como texto. */
  private pasteTransfer(e: ClipboardEvent | DragEvent, lead = ''): void {
    const data = 'clipboardData' in e ? e.clipboardData : (e as DragEvent).dataTransfer
    if (!data) return
    // Donde no hay Markdown entra el texto, aunque venga con formato. Un archivo a secas sí se guarda.
    const plain = data.getData('text/plain')
    if (plain && (data.getData('text/html') || !filesFromTransfer(data).length) && this.isLiteralAtCaret()) {
      this.pasteContent(plain)
      return
    }
    const pending = handleFilePaste(e, this.saveAttachment, { ...this.settings, imageName: this.labels.images.pastedImage })
    if (e.defaultPrevented) void this.insertWhenReady(pending, lead)
    else this.pasteContent(transferText(data, this.settings))
  }

  /**
   * Mete unos archivos en la nota como si se soltaran en ese punto de la
   * pantalla, o donde está el cursor. Un punto a un lado del texto vale por la
   * línea de su altura; uno por debajo, por el final de la nota.
   */
  async insertFiles(files: File[], point?: { x: number; y: number }): Promise<void> {
    const save = this.saveAttachment
    if (!save || !this.settings.editable || !files.length) return
    const lead = point ? this.placeDrop(point.x, point.y) : ''
    await this.insertWhenReady(saveFiles(files, save), lead)
  }

  /** ¿Está ese punto por debajo de la última línea? */
  protected isBelowText(y: number): boolean {
    const last = this.root.lastElementChild?.getBoundingClientRect()
    return last !== undefined && y > last.bottom
  }

  /**
   * Pone el cursor donde cae lo que se suelta: encima de una imagen, justo
   * detrás de ella. Da lo que va delante: tras una imagen que cierra su línea,
   * o debajo del texto, un párrafo aparte.
   */
  private placeDrop(x: number, y: number, under?: number): string {
    this.focusRoot()
    const below = this.isBelowText(y)
    let spot = below ? this.textEnd() : under
    if (spot === undefined) {
      const { left, right, top } = this.root.getBoundingClientRect()
      const near = this.positionFromPoint(Math.min(Math.max(x, left + 1), right - 1), Math.max(y, top + 1))
      spot = (near && this._lineOffsetToFlat(near.line, near.offset)) ?? this.textEnd()
    }
    spot = this.pastDataLine(spot)
    const at = this._flatToLineOffset(spot) ?? { line: 0, offset: 0 }
    const line = this.lines[at.line]
    const image = imagesIn(line).find(({ from, to }) => at.offset > from && at.offset <= to)
    if (image) spot += image.to - at.offset
    this.restoreSelectionByFlat(spot, spot, 'none')
    const apart = image ? !line.slice(image.to).trim() : below && line.trim()
    return apart ? '\n\n' : ''
  }

  /** Escribe en la selección de ahora un texto que aún se está preparando (guardar un adjunto tarda), con `lead` delante. */
  private async insertWhenReady(pending: Promise<string | null>, lead = ''): Promise<void> {
    const lines = this.lines
    const selection = this.saveSelection() ?? this.remembered
    const ready = await pending.catch(() => null)
    const text = ready && lead + ready
    if (!text || !selection || !this.root.isConnected) return
    const { anchor, focus } = mapSelection(lines, this.lines, selection)
    const at = [anchor, focus].map(({ line, offset }) => this._lineOffsetToFlat(line, offset) ?? 0)
    const [from, to] = [Math.min(...at), Math.max(...at)]
    // Si entretanto se siguió escribiendo, el cursor se queda donde va quien escribe.
    if (this.lines === lines) this.replaceFlatRange(from, to, text)
    else this.edit([{ from, to, insert: text }])
  }

  /** Elige archivos del disco y los inserta como adjuntos. */
  private attachFiles(): boolean {
    const save = this.saveAttachment
    if (!save || !this.settings.editable) return false
    const input = docOf(this.root).createElement('input')
    input.type = 'file'
    input.multiple = true
    input.addEventListener('change', () => void this.insertWhenReady(saveFiles(Array.from(input.files ?? []), save)))
    input.click()
    return true
  }

  /**
   * Mete en la nota las imágenes que tiene enlazadas en archivos: cada
   * `![[foto.png]]` pasa a `![][foto]` y sus datos van al final, en
   * `[foto]: data:…`. La nota se lleva así sus fotos a donde vaya. `load` da
   * cada imagen por su ruta (el archivo, o ya sus datos `data:`); por defecto
   * se pide a `hooks.imageUrl`. Devuelve cuántas metió; un solo paso de deshacer.
   */
  async embedImages(load: LoadImage = (path) => this.loadImage(path)): Promise<number> {
    if (!this.settings.editable) return 0
    const loaded = await loadLinkedImages(linkedImages(this.lines), load)
    // Sobre la nota de ahora: mientras se cargaban se pudo seguir escribiendo.
    const { lines, count } = embedLinked(this.lines, loaded, this.imageFallbackName())
    if (count) this.replaceLines(lines)
    return count
  }

  /**
   * Saca a archivos las imágenes que van dentro de la nota: `save` guarda cada
   * una (por defecto, `saveAttachment`) y la nota pasa a enlazarla. Devuelve
   * cuántas sacó; un solo paso de deshacer.
   */
  async extractImages(save: SaveAttachment | null = this.saveAttachment): Promise<number> {
    if (!save || !this.settings.editable) return 0
    const saved = await saveEmbeddedImages(this.lines, save, this.imageFallbackName())
    // Sobre la nota de ahora: mientras se guardaban se pudo seguir escribiendo.
    const { lines, count } = extractEmbedded(this.lines, saved)
    if (count) this.replaceLines(lines)
    return count
  }

  /** La imagen de `path`, como la ve la app (`hooks.imageUrl`): su archivo, o sus datos `data:` si ya los trae. */
  private async loadImage(path: string): Promise<Blob | string | null> {
    const url = this.hooks.imageUrl ? await this.hooks.imageUrl(path) : path
    if (!url) return null
    if (isDataUrl(url)) return url
    const response = await fetch(url)
    return response.ok ? response.blob() : null
  }

  /** Nombre para una imagen que no tiene: `imagen`. */
  private imageFallbackName(): string {
    return this.labels.images.embeddedName
  }

  /** Cambia el texto entero en un paso de deshacer, con el cursor donde le toque. */
  private replaceLines(next: string[]): void {
    const selection = this.saveSelection() ?? this.remembered
    const after = selection ? mapSelection(this.lines, next, selection) : null
    if (!this.commitLines(next, { after })) return
    if (after && this.saveSelection()) this.restoreSelection(after, 'safe')
    this.syncFocus()
    this.onEditSettled()
    this.emitChange()
  }

  /** ¿Lo que hay en `at` es texto tal cual (código, propiedades, HTML), donde el Markdown no vale? */
  private isLiteral({ line, offset }: TextPosition): boolean {
    const { raw, blockType, inner } = this.parsed[line]
    const type = inner?.blockType ?? blockType
    // Delante de la valla que lo abre, aún no.
    return /^(code|frontmatter|html)-/.test(type) && !(type === 'code-block-open' && offset <= raw.search(/[`~]{3}/))
  }

  private isLiteralAtCaret(): boolean {
    const state = this.textState()
    return state !== null && this.isLiteral(positionIn(this.lines, Math.min(state.anchor, state.head)))
  }

  /** `text` como debe entrar en `flat`: en el código de una cita, con las marcas de la cita en cada línea. */
  private fitted(text: string, flat: number): string {
    const at = positionIn(this.lines, flat)
    return this.parsed[at.line].inner && this.isLiteral(at) ? quoteLines(this.lines, at.line, text) : text
  }

  /** Pega texto en la selección, encajándolo con la lista, el enlace o los cursores que haya. */
  protected pasteContent(pasted: string): void {
    const plain = this.normalizeInputText(pasted)
    const literal = this.isLiteralAtCaret()
    // Lo copiado aquí con imágenes incrustadas llega con ellas aunque el pegado solo traiga el texto.
    const text = !literal && carriedCopy && plain === carriedCopy.plain ? carriedCopy.markdown : plain
    if (!text) return
    if (this.extraCursors.length && this.pasteInCursors(text)) return
    if (this.linewiseCopy !== null && text === this.linewiseCopy && this.runRule((state) => pasteLinesAbove(state, text))) return
    if (literal) {
      const state = this.textState()!
      this.replaceCurrentSelection(this.fitted(text, Math.min(state.anchor, state.head)), 'other', { pasted: true })
      return
    }
    if (this.runRule((state) => pasteUrl(state, text))) return
    if (this.settings.smartLists && this.runRule(withRenumber((state) => collapseListMarker(state, text)))) return
    this.replaceCurrentSelection(text, 'other', { pasted: true })
  }

  /** Con varios cursores: una línea para cada uno si cuadran; si no, todo en cada uno. */
  private pasteInCursors(text: string): boolean {
    const state = this.textState()
    if (!state) return false
    const ranges = this.allRanges(state)
    const lines = text.split('\n')
    const each = lines.length === ranges.length
    const changes = ranges.map((range, index) => ({ from: range.from, to: range.to, insert: each ? lines[index] : this.fitted(text, range.from) }))
    const ends = changes.map((change) => mapThrough(changes, change.to)).map((at) => ({ anchor: at, head: at }))
    const main = ranges.findIndex((range) => range.from === Math.min(state.anchor, state.head))
    this.editAtCursors(changes, ends[main], ends.filter((_, index) => index !== main), 'other')
    return true
  }

  protected transformCopiedText(text: string): string {
    return text
  }

  /** ¿Copiar sin selección se lleva la línea entera? (en una tabla en edición, no). */
  protected copiesWholeLine(): boolean {
    return true
  }

  protected getToolbarElement(): HTMLElement | null {
    return this.toolbar?.getElement() ?? null
  }

  protected restoreManagedSelection(selection: ManagedSelection | null | undefined): void {
    if (selection) this.restoreSelection(selection)
  }
  /** Commit a DOM update already normalized by a feature controller. */
  protected commitManagedDomInput(cursor?: TextPosition | null): void {
    if (cursor) this.restoreCursor(cursor)
    if (this.adoptDom('type', this.selectionBeforeInput, 'none')) this.emitChange()
  }

  /** Lo que se lleva copiar o cortar: la selección, las de todos los cursores o la línea entera. */
  private copiedContent(): { text: string; changes: TextChange[]; linewise: boolean } | null {
    const state = this.textState()
    if (!state || !this.saveSelection()) return null
    const ranges = this.allRanges(state)
    const filled = ranges.filter((range) => range.from !== range.to)
    if (filled.length) {
      return {
        text: filled.map((range) => state.doc.slice(range.from, range.to)).join('\n'),
        changes: filled.map((range) => ({ ...range, insert: '' })),
        linewise: false,
      }
    }
    if (!this.copiesWholeLine()) return null
    const lines = [...new Set(ranges.map((range) => this._flatToLineOffset(range.from)?.line ?? 0))]
    return {
      text: lines.map((line) => this.lines[line]).join('\n') + '\n',
      changes: lines.map((line) => {
        const from = this._lineOffsetToFlat(line, 0)!
        const to = from + this.lines[line].length
        return to < state.doc.length ? { from, to: to + 1, insert: '' } : { from: Math.max(0, from - 1), to, insert: '' }
      }),
      linewise: true,
    }
  }

  private writeClipboard(e: ClipboardEvent, content: { text: string; linewise: boolean }, text: string): void {
    // El texto plano va limpio; el Markdown y el HTML llevan las imágenes incrustadas que usa.
    const markdown = this.carrying(text)
    e.clipboardData?.setData('text/plain', text)
    e.clipboardData?.setData('text/markdown', markdown)
    // Copiar con formato: al pegar en Word o en el correo llega con estilo.
    e.clipboardData?.setData('text/html', this.clipboardHtml(markdown))
    e.preventDefault()
    this.linewiseCopy = content.linewise ? markdown : null
  }

  /** `text` con los datos de las imágenes incrustadas que usa detrás: así llegan con él a donde se pegue. */
  private carrying(text: string, definitions: ReadonlyMap<string, string> = definedReferences(this.lines)): string {
    const markdown = withDefinitions(text, definitions)
    carriedCopy = markdown === text ? null : { plain: text, markdown }
    return markdown
  }

  /** Copiar o cortar la imagen seleccionada; si va dentro de la nota, con sus datos. */
  private copyImage(e: ClipboardEvent): boolean {
    // Antes de cortar: después, los datos de una imagen que ya nadie usa no están.
    const definitions = definedReferences(this.lines)
    if (!this.images?.handleCopy(e)) return false
    const text = e.clipboardData?.getData('text/plain') ?? ''
    const markdown = this.carrying(text, definitions)
    if (markdown !== text) {
      e.clipboardData?.setData('text/markdown', markdown)
      e.clipboardData?.setData('text/html', this.clipboardHtml(markdown))
    }
    return true
  }

  protected onCopy(e: ClipboardEvent): void {
    if (this.copyImage(e)) return
    const content = this.copiedContent()
    if (content) this.writeClipboard(e, content, this.transformCopiedText(content.text))
  }

  private onCut(e: ClipboardEvent): void {
    if (this.copyImage(e)) return
    const content = this.copiedContent()
    if (!content) return
    this.writeClipboard(e, content, content.text)
    const { changes } = content
    const state = this.textState()
    if (!state) return
    const at = mapThrough(changes, Math.min(state.anchor, state.head))
    this.applyTextEdit({ changes, anchor: at, head: at })
  }

  private onCompositionStart(): void {
    if (this.composing) return
    if (this.settings.editable) this.beforeComposition()
    this.composing = true
    this.compositionStart = { lines: this.lines, selection: this.saveSelection() }
  }

  private onCompositionEnd(): void {
    if (!this.composing) return
    this.composing = false
    const start = this.compositionStart
    this.compositionStart = null
    const selection = this.saveSelection()
    this.readLines()
    const previous = start?.lines ?? this.prevLines
    if (this.extraCursors.length && start?.selection && this.composeAtCursors(start.lines, start.selection)) return
    this.history.record(previous, this.lines, { before: start?.selection ?? null, after: selection }, 'type')
    // Aunque el texto sea el mismo, el navegador pudo dejar nodos sueltos.
    if (previous.length !== this.lines.length || !lineDiff(this.prevLines, this.lines)) this.renderAll()
    else this.render()
    if (selection) this.restoreSelection(selection, 'visible')
    this.onEditSettled()
    this.emitChange()
  }

  /**
   * El navegador compone solo en el cursor principal. Al acabar, se vuelve a
   * como estaba y el texto compuesto se escribe en todos, en un paso de
   * deshacer. `false` si lo compuesto cambió algo más que la selección: los
   * demás cursores se quedan en su sitio, y el cambio donde está.
   */
  private composeAtCursors(lines: string[], selection: SelectionSnapshot): boolean {
    const before = lines.join('\n')
    const now = this.getValue()
    const flat = ({ line, offset }: TextPosition) => lines.slice(0, line).reduce((sum, text) => sum + text.length + 1, offset)
    const [from, to] = [flat(selection.anchor), flat(selection.focus)].sort((a, b) => a - b)
    const end = now.length - (before.length - to)
    if (end < from || now.slice(0, from) !== before.slice(0, from) || now.slice(end) !== before.slice(to)) {
      const change = changeBetween(before, now)
      const moved = (pos: number) => mapThrough([change], pos)
      this.extraAnchors = new Map([...this.extraAnchors].map(([head, anchor]) => [moved(head), moved(anchor)]))
      this.extraCursors = this.extraCursors.map(moved)
      return false
    }
    this.lines = lines
    this.renderAll()
    this.restoreSelection(selection, 'none')
    if (!this.runMulti({ kind: 'insert', text: now.slice(from, end) })) this.emitChange()
    return true
  }

  /** Teclas que también valen en solo lectura: seleccionar todo, buscar, plegar y seguir enlaces. */
  private isReadingKey(e: KeyboardEvent): boolean {
    if (e.key === 'Escape' || e.key === 'F3') return true
    if (!(e.ctrlKey || e.metaKey || e.altKey)) return false
    return ['a', 'f', 'g'].includes(e.key.toLowerCase()) || e.code === 'BracketLeft' || e.code === 'BracketRight' || e.key === 'Enter' && (this.links?.handleKey(e) ?? false)
  }

  protected onKeyDown(e: KeyboardEvent): void {
    // AltGr escribe caracteres (`[`, `~`, `@`…): nunca es un atajo.
    if (isTypedCharacter(e)) return
    const command = e.ctrlKey || e.metaKey
    this.scrollMode = 'safe'
    if (!this.settings.editable && !this.isReadingKey(e)) return
    if (this.images?.handleKey(e)) return
    if (this.completion?.handleKey(e)) return

    if (e.key === 'Escape' && !this.extraCursors.length && this.search?.isOpen()) {
      e.preventDefault()
      this.search.close()
      return
    }

    // Ctrl+Espacio: sugerencias.
    if (e.code === 'Space' && command && !e.shiftKey && !e.altKey) {
      e.preventDefault()
      this.completion?.open()
      return
    }

    // Ctrl+F: buscar; Ctrl+H: buscar y reemplazar.
    if ((e.key.toLowerCase() === 'f' || e.key.toLowerCase() === 'h') && command && !e.shiftKey && !e.altKey) {
      e.preventDefault()
      this.openSearch(e.key.toLowerCase() === 'h')
      return
    }

    // F3 y Ctrl+G: siguiente coincidencia (con Mayús, la anterior).
    if ((e.key === 'F3' && !command || e.key.toLowerCase() === 'g' && command) && !e.altKey) {
      e.preventDefault()
      if (!this.search?.isOpen()) this.openSearch()
      else if (e.shiftKey) this.search.previous()
      else this.search.next()
      return
    }

    // Plegado: Ctrl+Mayús+[ / ] pliega o despliega aquí; con Alt además, todo.
    if (command && e.shiftKey && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
      e.preventDefault()
      const fold = e.code === 'BracketLeft'
      if (e.altKey) {
        if (fold) this.folding?.foldAll()
        else this.folding?.unfoldAll()
      } else if (fold) this.folding?.foldMore()
      else this.folding?.foldLess()
      return
    }

    // Mientras se compone un texto (IME), las flechas y Escape son de sus sugerencias.
    if (this.extraCursors.length && !this.composing && !e.isComposing) {
      if (e.key === 'Escape') {
        e.preventDefault()
        this.clearCursors()
        return
      }
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey) {
        this.moveExtraCursors(this.arrowDirection(e.key), command, e.shiftKey)
      } else if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key) && !(command && e.altKey)) {
        this.clearCursors()
      } else if (!command && !e.altKey && (e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Enter')) {
        e.preventDefault()
        if (e.key === 'Enter') this.handleEnter(e.shiftKey)
        else this.runMulti({ kind: e.key === 'Backspace' ? 'deleteBackward' : 'deleteForward' })
        return
      }
    }

    // Añadir cursor arriba o abajo: Ctrl+Alt+↑/↓.
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && command && e.altKey && !e.shiftKey) {
      e.preventDefault()
      this.addCursor(e.key === 'ArrowUp' ? -1 : 1)
      return
    }

    if (this.links?.handleKey(e)) return

    if (!this.composing && !e.isComposing && this.handleBlockKey(e)) {
      e.preventDefault()
      return
    }

    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault()
      this.handleTab(e.shiftKey)
      return
    }

    if (this.composing || e.isComposing) return

    // Ctrl+Enter: línea nueva debajo sin partir la actual (con Mayús, encima).
    if (e.key === 'Enter' && command && !e.altKey) {
      e.preventDefault()
      this.runRule(withRenumber((state) => insertBlankLine(state, e.shiftKey)), 'newline')
      return
    }

    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault()
      this.handleEnter(e.shiftKey)
      return
    }

    if (e.key === 'Backspace' && !e.altKey) {
      e.preventDefault()
      const pairs = this.settings.autoPairBrackets || this.settings.autoPairMarkdown
      if (!command && pairs && this.runRule(deletePair, 'delete')) return
      this.deleteBy(-1, deleteUnitOf(e))
      return
    }

    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault()
      const direction = e.key === 'ArrowUp' ? -1 : 1
      if (e.shiftKey) {
        // Mayús+Alt+↑/↓: duplicar líneas.
        this.runRule(withRenumber((state) => duplicateLines(state, direction)))
        return
      }
      this.moveSelectedLines(direction)
      return
    }

    // Mayús+Supr es cortar: lo dispara el navegador como evento `cut`.
    if (e.key === 'Delete' && !e.altKey && !(e.shiftKey && !command)) {
      e.preventDefault()
      this.deleteBy(1, deleteUnitOf(e))
      return
    }

    const key = e.key.toLowerCase()
    const usesCommandKey = e.ctrlKey || e.metaKey

    if (key === 'a' && usesCommandKey && !e.shiftKey && !e.altKey) {
      e.preventDefault()
      this.selectAll()
      return
    }

    if (e.key === 'Home' && !e.altKey) {
      e.preventDefault()
      if (usesCommandKey) {
        this.moveHead(0, e.shiftKey)
      } else {
        this.moveToLineBoundary(-1, e.shiftKey)
      }
      return
    }

    if (e.key === 'End' && !e.altKey) {
      e.preventDefault()
      if (usesCommandKey) {
        this.moveHead(this.documentEnd(e.shiftKey), e.shiftKey)
      } else {
        this.moveToLineBoundary(1, e.shiftKey)
      }
      return
    }

    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.altKey) {
      e.preventDefault()
      this.moveHorizontal(this.arrowDirection(e.key), e.shiftKey, usesCommandKey)
      return
    }

    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !command && !e.altKey) {
      if (this.moveVertical(e.key === 'ArrowUp' ? -1 : 1, e.shiftKey)) e.preventDefault()
      return
    }

    // Undo: Ctrl+Z / Cmd+Z
    if (key === 'z' && usesCommandKey && !e.shiftKey) {
      e.preventDefault()
      this.undo()
      return
    }

    // Redo: Ctrl+Y / Cmd+Y / Ctrl+Shift+Z / Cmd+Shift+Z
    if (
      (key === 'y' && usesCommandKey) ||
      (key === 'z' && usesCommandKey && e.shiftKey)
    ) {
      e.preventDefault()
      this.redo()
      return
    }

    // Ctrl+Mayús+D: siguiente aparición; Ctrl+Mayús+L: todas.
    if ((key === 'd' || key === 'l') && usesCommandKey && e.shiftKey && !e.altKey) {
      e.preventDefault()
      this.selectOccurrence(key === 'l')
      return
    }

    // Ctrl+D: borrar la línea (o las líneas seleccionadas).
    if (key === 'd' && usesCommandKey && !e.shiftKey && !e.altKey) {
      e.preventDefault()
      this.runRule(withRenumber(deleteLines))
      return
    }

    // Alt+L: seleccionar la línea (otra vez, la siguiente).
    if (key === 'l' && e.altKey && !usesCommandKey) {
      e.preventDefault()
      this.runRule(selectLine)
      return
    }

    // Ctrl+L: tarea (texto → viñeta → casilla → marcada → viñeta).
    if (key === 'l' && usesCommandKey && !e.shiftKey && !e.altKey) {
      e.preventDefault()
      this.runRule((state) => toggleCheckList(state, true))
      return
    }

    // Ctrl+/: comentario %% %%.
    if (e.key === '/' && usesCommandKey && !e.altKey) {
      e.preventDefault()
      this.runFormat('comment')
      return
    }

    // Ctrl+\: quitar el formato.
    if ((e.key === '\\' || e.code === 'Backslash') && usesCommandKey && !e.altKey) {
      e.preventDefault()
      this.runRule(clearFormatting)
      return
    }

    // Ctrl+0…6: párrafo y encabezados.
    if (usesCommandKey && !e.shiftKey && !e.altKey && /^Digit[0-6]$/.test(e.code)) {
      e.preventDefault()
      const level = Number(e.code.slice(5))
      this.runRule((state) => setHeading(state, level))
      return
    }

    // Ctrl+Shift+M: resaltado ==.
    if (key === 'm' && usesCommandKey && e.shiftKey && !e.altKey) {
      e.preventDefault()
      this.runFormat('highlight')
      return
    }

    // Bold: Ctrl+B / Cmd+B
    if (key === 'b' && usesCommandKey && !e.shiftKey) {
      e.preventDefault()
      this.toggleInline('**', '**', 'bold')
      return
    }

    // Italic: Ctrl+I / Cmd+I
    if (key === 'i' && usesCommandKey && !e.shiftKey) {
      e.preventDefault()
      this.toggleInline('*', '*', 'italic')
      return
    }

    // Underline: Ctrl+U / Cmd+U
    if (key === 'u' && usesCommandKey && !e.shiftKey) {
      e.preventDefault()
      this.toggleInline('<u>', '</u>', 'underline')
      return
    }

    // Strikethrough: Ctrl+Shift+X / Cmd+Shift+X
    if (key === 'x' && usesCommandKey && e.shiftKey) {
      e.preventDefault()
      this.toggleInline('~~', '~~', 'strikethrough')
      return
    }

    // Code inline: Ctrl+E / Cmd+E
    if (key === 'e' && usesCommandKey && !e.shiftKey) {
      e.preventDefault()
      this.toggleInline('`', '`', 'code')
      return
    }

    // Link: Ctrl+K / Cmd+K — [selección]() con el cursor donde toca.
    if (key === 'k' && usesCommandKey && !e.shiftKey) {
      e.preventDefault()
      this.runCommand('editor:insert-link')
      return
    }

    // Code block: Ctrl+Shift+K / Cmd+Shift+K
    if (key === 'k' && usesCommandKey && e.shiftKey) {
      e.preventDefault()
      this.runCommand('editor:insert-codeblock')
      return
    }

    // Blockquote: Ctrl+Shift+Q / Cmd+Shift+Q
    if (key === 'q' && usesCommandKey && e.shiftKey) {
      e.preventDefault()
      this.toggleBlock('> ')
      return
    }

    // Ordered list: Ctrl+Shift+O / Cmd+Shift+O
    if (key === 'o' && usesCommandKey && e.shiftKey) {
      e.preventDefault()
      this.toggleBlock('1. ')
      return
    }

    // Unordered list: Ctrl+Shift+U / Cmd+Shift+U
    if (key === 'u' && usesCommandKey && e.shiftKey) {
      e.preventDefault()
      this.toggleBlock('- ')
      return
    }

    // Horizontal rule: Ctrl+Shift+H / Cmd+Shift+H
    if (key === 'h' && usesCommandKey && e.shiftKey) {
      e.preventDefault()
      this.runCommand('editor:insert-horizontal-rule')
      return
    }
  }

  protected onMouseDown(e: MouseEvent): void {
    if (e.button !== 0) return
    this.scrollMode = 'none'
    this.history.close()
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      // Alt+clic: añade (o quita) un cursor; el principal se queda donde estaba.
      if (this.toggleCursorAt(e.clientX, e.clientY)) {
        e.preventDefault()
        return
      }
    } else {
      this.clearCursors()
    }
    if (this.handleBlockMouseDown(e)) {
      e.preventDefault()
      return
    }
    if (e.target === this.root && !e.shiftKey && e.detail < 2 && this.isBelowText(e.clientY) && proseEnd(this.lines)) {
      // El navegador lo llevaría a los datos de las imágenes, que son la última línea.
      e.preventDefault()
      this.focusEnd()
      return
    }
    this.pointer?.press(e)
  }

  protected onSelectionChange(): void {
    const selection = this.saveSelection()
    if (!selection) return
    this.remembered = selection
    this.syncToolbar()
    this.comfort?.onSelectionChange()
    // La palabra que se escribía se revisa cuando el cursor sale de ella.
    this.spelling?.schedule()
    if (this.statsCallback && !isCollapsed(selection)) this.queueStats()
    // Con el botón pulsado no se revela nada: el texto no puede moverse bajo el ratón.
    if (this.pointer?.isDown() || !this.settings.editable) return
    if (this.folding?.isHidden(selection.focus.line)) this.folding.revealLine(selection.focus.line)
    this.focusLine(Math.min(selection.anchor.line, selection.focus.line))
    if (isCollapsed(selection)) this.scroller.queue(this.scrollMode)
    this.onFocusSettled(Math.min(selection.anchor.line, selection.focus.line), Math.max(selection.anchor.line, selection.focus.line))
  }

  /** La selección va de la línea `from` a la `to` y la primera ya enseña el Markdown. */
  protected onFocusSettled(_from: number, _to: number): void {
    // Override in LiveEditorPlus
  }

  /** Pone el foco visual donde está el cursor sin esperar al evento del navegador. */
  protected syncFocus(): void {
    const selection = this.settings.editable ? this.saveSelection() : null
    if (selection) this.focusLine(Math.min(selection.anchor.line, selection.focus.line))
    this.syncToolbar()
  }

  /** Apaga los botones de lo que no cabe donde está el cursor. */
  private syncToolbar(): void {
    this.toolbar?.allowBlocks(this.takesBlocks())
  }

  /** El bloque de varias líneas (código, tabla, desplegable) al que pertenece `line`, o `null`. */
  protected multiLineBlockAt(line: number): [number, number] | null {
    const parsed = this.parsed[line]
    return parsed && LiveEditor.isMultiLineBlockType(parsed.blockType) ? this.findBlockRange(this.parsed, line) : null
  }

  /** Enseña el Markdown de la línea (o del bloque) con el cursor y recoge el de la anterior. */
  protected focusLine(line: number): void {
    const oldLine = this.focusedLine
    // La línea que se deja pudo convertirse en parte de un bloque mientras tenía el cursor.
    const oldRange = this.focusedBlockRange ?? this.multiLineBlockAt(oldLine)
    const range = this.multiLineBlockAt(line)
    const elements = this.lineEls.slice(range?.[0] ?? line, range?.[1] ?? line + 1)
    const sameBlock = oldRange && range ? oldRange[0] === range[0] && oldRange[1] === range[1] : oldRange === range && oldLine === line
    this.focusedLine = line
    // Dentro del mismo bloque solo cambia la línea.
    if (sameBlock && this.focusedBlockRange !== null === (range !== null) && elements.every((el) => this.focusedEls.has(el))) return

    this.markFocused(elements, range)
    this.runWithMutationSyncSuppressed(() => this.onBlockFocusChange(oldRange, range))
  }

  /** Deja `focused` solo en estas líneas. */
  protected markFocused(elements: Iterable<HTMLElement>, range: [number, number] | null): void {
    const next = new Set(elements)
    for (const el of this.focusedEls) if (!next.has(el)) el.classList.remove('focused')
    for (const el of next) el.classList.add('focused')
    this.focusedEls = next
    this.focusedBlockRange = range
  }

  /** El bloque en edición abarca ahora `range` (p. ej. creció o se juntó con el de al lado). */
  protected focusBlock(range: [number, number]): void {
    this.markFocused(this.lineEls.slice(range[0], range[1]), range)
  }

  /** Called when block focus changes — override in subclass to react */
  protected onBlockFocusChange(_oldRange: [number, number] | null, _newRange: [number, number] | null): void {
    // Override in LiveEditorPlus
  }

  // ---------------------------------------------------------------------------
  // Text extraction
  // ---------------------------------------------------------------------------

  protected readLines(): void {
    this.collectDomMutations()
    const foreign = this.foreignLines
    this.foreignLines = new Set()
    if (foreign !== 'all' && this.lineEls.length === this.lines.length && this.mutationObserver) {
      this.readChangedLines(foreign)
      return
    }
    const out: string[] = []
    for (const child of paintedNodes(this.root)) {
      if (child.nodeType === Node.TEXT_NODE) {
        out.push(...this.normalizeInputText(child.textContent || '').split('\n'))
      } else if (child.nodeType === Node.COMMENT_NODE) {
        const match = /^veloxmd-visual-line:(\d+)$/.exec((child as Comment).data)
        if (match) out.push(this.lines[Number(match[1])] ?? '')
      } else if (child instanceof HTMLElement) {
        if (child.contentEditable === 'false') continue
        const text = child.tagName === 'BR' ? '' : this.readLineText(child).replace(/\r/g, '')
        out.push(...this.normalizeInputText(text).split('\n'))
      }
    }
    if (out.length === 0) out.push('')
    this.lines = out.map((text, i) => this.plainSpaces(text, i))
  }

  /** Relee solo las líneas que tocó el navegador. */
  private readChangedLines(changed: ReadonlySet<number>): void {
    if (changed.size === 0) return
    const next: string[] = []
    let from = 0
    for (const line of [...changed].sort((a, b) => a - b)) {
      if (line >= this.lineEls.length) continue
      for (; from < line; from++) next.push(this.lines[from])
      const text = this.normalizeInputText(this.readLineText(this.lineEls[line]).replace(/\r/g, ''))
      next.push(...text.split('\n').map((part) => this.plainSpaces(part, line)))
      from = line + 1
    }
    for (; from < this.lines.length; from++) next.push(this.lines[from])
    this.lines = next
  }

  /**
   * Espacios duros que metió el navegador al teclear: en el Markdown son
   * espacios normales. Los que ya traía el archivo se respetan.
   */
  private plainSpaces(text: string, line: number): string {
    return text.includes('\u00a0') && !(this.lines[line] ?? '').includes('\u00a0') ? normalizeTypedText(text) : text
  }

  /** Read text content of a line element, excluding non-editable decorations */
  private readLineText(el: HTMLElement): string {
    if (el.classList.contains('veloxmd-visual-source-hidden')) {
      const line = Number(el.dataset.line)
      if (Number.isInteger(line) && line >= 0) return this.lines[line] ?? ''
    }

    if (
      el.childNodes.length === 1
      && el.firstChild instanceof HTMLElement
      && el.firstChild.tagName === 'BR'
    ) return ''

    return modelText(el)
  }

  // ---------------------------------------------------------------------------
  // Cursor save / restore
  // ---------------------------------------------------------------------------

  protected saveCursor(): { line: number; offset: number } | null {
    const selection = this.getTextSelection()
    return selection ? selection.start : null
  }

  protected restoreCursor(c: { line: number; offset: number }): void {
    this.restoreSelection({ anchor: c, focus: c })
  }

  /** El rectángulo del cursor en `flat`, o `null` si no se puede medir. */
  private rectAt(flat: number): DOMRect | null {
    const at = this._flatToLineOffset(flat)
    const dom = at ? this.positionToDom(at) : null
    if (!dom) return null
    const range = docOf(this.root).createRange()
    range.setStart(dom.node, dom.offset)
    range.collapse(true)
    return range.getClientRects?.()[0] ?? null
  }

  /** Dónde está el cursor en pantalla: su rectángulo o, en una línea vacía, el de la línea. */
  protected caretTarget(): (CaretTarget & { rect: DOMRect }) | null {
    const selection = selectionOf(this.root)
    const node = selection?.focusNode
    if (!selection || !node || !this.root.contains(node)) return this.rememberedTarget()
    const line = this.lineOf(node)
    if (!line) return null
    let rect: DOMRect | null = null
    try {
      const range = docOf(this.root).createRange()
      range.setStart(node, selection.focusOffset)
      range.collapse(true)
      const rects = range.getClientRects?.()
      // En el doblez de un párrafo hay dos: el del final de una fila y el del principio de la otra.
      rect = rects?.[rects.length - 1] ?? null
    } catch { /* posición no válida */ }
    if (!rect || rect.height === 0) rect = line.getBoundingClientRect()
    return { line, rect, box: { top: rect.top, bottom: rect.bottom } }
  }

  /** Con el foco en otro sitio (el panel de buscar), el cursor está donde se dejó. */
  private rememberedTarget(): (CaretTarget & { rect: DOMRect }) | null {
    const at = this.remembered?.focus
    const line = at && lineElement(this.root, at.line)
    const flat = at ? this._lineOffsetToFlat(at.line, at.offset) : null
    const rect = flat === null ? null : this.coordsAt(flat)
    return line && rect ? { line, rect, box: { top: rect.top, bottom: rect.bottom } } : null
  }

  protected lineOf(node: Node): HTMLElement | null {
    let n: Node | null = node
    while (n && n !== this.root) {
      if (n instanceof HTMLElement && n.dataset.line !== undefined) return n
      n = n.parentNode
    }
    return null
  }

  // ---------------------------------------------------------------------------
  // Internal cursor / offset utilities
  // ---------------------------------------------------------------------------

  private _rangeEndpointToLineOffset(
    node: Node,
    domOffset: number
  ): { line: number; offset: number } | null {
    if (!this.root.contains(node)) return null

    if (node === this.root || isChunk(node)) {
      // Entre líneas: el principio de la primera que venga detrás.
      const next = lineFrom(this.root, node, domOffset)
      if (next >= 0) return { line: Math.min(next, this.lines.length - 1), offset: 0 }
      const last = this.lines.length - 1
      return { line: last, offset: this.lines[last]?.length ?? 0 }
    }

    const line = lineIndexOf(this.root, node)
    const el = line >= 0 ? this.lineOf(node) : null
    if (line < 0) return null
    return { line, offset: el ? getFlatOffset(el, node, domOffset) : 0 }
  }

  protected _lineOffsetToFlat(line: number, offset: number): number | null {
    if (this.lines.length === 0) return 0
    if (line < 0 || line >= this.lines.length) return null
    let flat = 0
    for (let i = 0; i < line; i++) flat += this.lines[i].length + 1
    flat += Math.min(offset, this.lines[line].length)
    return flat
  }

  protected _flatToLineOffset(flat: number): { line: number; offset: number } | null {
    if (this.lines.length === 0) return { line: 0, offset: 0 }
    let remaining = Math.max(0, flat)
    for (let i = 0; i < this.lines.length; i++) {
      const lineLen = this.lines[i].length
      if (remaining <= lineLen) return { line: i, offset: remaining }
      remaining -= lineLen + 1
    }
    const lastLine = this.lines.length - 1
    return { line: lastLine, offset: this.lines[lastLine].length }
  }

  protected _restoreCursorRange(startPos: TextPosition, endPos: TextPosition): void {
    this.restoreSelection({ anchor: startPos, focus: endPos })
  }

  // ---------------------------------------------------------------------------
  // Incremental render
  // ---------------------------------------------------------------------------

  /** Repinta lo que cambió; si no se puede por partes, todo. */
  private render(): void {
    let done = false
    this.runWithMutationSyncSuppressed(() => { done = this.renderIncremental() })
    if (!done) this.renderAll()
  }

  /**
   * Las líneas `[start, end)` se van a sustituir: suelta lo que haya montado en
   * ellas. `false` si así no se puede y hay que repintar todo.
   */
  protected beforeIncrementalRender(_start: number, _end: number): boolean {
    return true
  }

  /** Se va a repintar todo: suelta lo que haya montado sobre las líneas. */
  protected beforeFullRender(): void {
    // Override in LiveEditorPlus
  }

  /** Todas las líneas son nuevas. */
  protected onFullRender(): void {
    // Override in LiveEditorPlus
  }

  /**
   * Las líneas `[start, end)` son nuevas y las siguientes se movieron `shift`
   * posiciones.
   */
  protected onIncrementalRender(_start: number, _end: number, _shift: number): void {
    // Override in LiveEditorPlus
  }

  protected isLineFocused(i: number): boolean {
    if (this.focusedBlockRange) {
      return i >= this.focusedBlockRange[0] && i < this.focusedBlockRange[1]
    }
    return i === this.focusedLine
  }

  private static isMultiLineBlockType(bt: string): boolean {
    if (isTableBlockType(bt)) return true
    switch (bt) {
      case 'code-block-open':
      case 'code-block-line':
      case 'code-block-close':
      case 'details-open':
      case 'details-summary':
      case 'details-close':
      case 'frontmatter-open':
      case 'frontmatter-line':
      case 'frontmatter-close':
      case 'html-block':
        return true
      default:
        return false
    }
  }

  private findBlockRange(parsed: LiveLine[], lineIdx: number): [number, number] {
    const bt = parsed[lineIdx].blockType

    if (!LiveEditor.isMultiLineBlockType(bt)) {
      return [lineIdx, lineIdx + 1]
    }

    if (bt === 'code-block-open' || bt === 'code-block-line' || bt === 'code-block-close') {
      let start = lineIdx
      while (start > 0 && parsed[start].blockType !== 'code-block-open') start--
      let end = lineIdx
      while (end < parsed.length - 1 && parsed[end].blockType !== 'code-block-close') end++
      return [start, end + 1]
    }

    if (bt === 'html-block' || bt.startsWith('frontmatter-')) {
      const family = bt === 'html-block' ? bt : 'frontmatter-'
      let start = lineIdx
      while (start > 0 && parsed[start - 1].blockType.startsWith(family)) start--
      let end = lineIdx + 1
      while (end < parsed.length && parsed[end].blockType.startsWith(family)) end++
      return [start, end]
    }

    const tableRange = findTableBlockRange(parsed, lineIdx)
    if (tableRange) return tableRange

    if (bt === 'details-open' || bt === 'details-summary' || bt === 'details-close') return detailsRange(parsed, lineIdx)

    return [lineIdx, lineIdx + 1]
  }

  /** Amplía `[start, end)` hasta abarcar enteros los bloques que toca. */
  private wholeBlocks(parsed: LiveLine[], start: number, end: number): [number, number] {
    let from = start
    let to = end
    for (let i = start; i < end; i++) {
      const range = this.findBlockRange(parsed, i)
      from = Math.min(from, range[0])
      to = Math.max(to, range[1])
      i = Math.max(i, range[1] - 1)
    }
    return [from, Math.min(to, parsed.length)]
  }

  private renderIncremental(): boolean {
    const oldLines = this.prevLines
    const newLines = this.lines
    const oldParsed = this.parsed
    if (oldParsed.length !== oldLines.length || this.lineEls.length !== oldLines.length) return false
    if (chunksOutdated(this.root, newLines.length)) return false
    const diff = lineDiff(oldLines, newLines)
    if (!diff) return true

    const shift = newLines.length - oldLines.length
    const parsed = this.parseDocument(newLines)
    let start = diff.at
    let end = diff.at + diff.inserted.length

    // Un cambio puede afectar a lo de fuera (abrir un bloque de código, subrayar un título…).
    for (let i = 0; i < start; i++) if (!sameBlock(parsed[i], oldParsed[i])) { start = i; break }
    for (let i = newLines.length - 1; i >= end; i--) if (!sameBlock(parsed[i], oldParsed[i - shift])) { end = i + 1; break }

    // Los bloques se repintan enteros, tanto los de antes como los de ahora.
    for (;;) {
      const now = this.wholeBlocks(parsed, start, end)
      const before = this.wholeBlocks(oldParsed, now[0], Math.max(now[0], now[1] - shift))
      const next: [number, number] = [before[0], Math.max(now[1], before[1] + shift)]
      const settled = next[0] === start && next[1] === end
      start = next[0]
      end = next[1]
      if (settled) break
    }

    const oldEnd = end - shift
    const removed = this.lineEls.slice(start, oldEnd)
    if (!this.beforeIncrementalRender(start, oldEnd)) return false
    if (removed.some((el) => !isPainted(this.root, el))) return false
    const following = this.lineEls[oldEnd]
    if (following && !isPainted(this.root, following)) return false
    // En una nota agrupada, un pegado enorme se reparte en trozos nuevos.
    if (isChunk(this.root.firstChild) && end - start > chunking.lines * 3) return false

    this.rendering = true
    this.shiftFocus(parsed, start, oldEnd, shift)
    const fragment = document.createDocumentFragment()
    const created: HTMLElement[] = []
    for (let i = start; i < end; i++) {
      const el = this.renderLine(parsed[i], i)
      if (this.isLineFocused(i)) {
        el.classList.add('focused')
        this.focusedEls.add(el)
      }
      created.push(el)
      fragment.appendChild(el)
    }

    // Lo dibujado encima de un bloque (una tabla) va justo delante de él.
    const overlayOf = (el: Element | null | undefined) => {
      const previous = el?.previousElementSibling
      return previous instanceof HTMLElement && previous.dataset.line === undefined ? previous : null
    }
    const anchor = overlayOf(following) ?? following ?? null
    const container = (removed[0] ?? following ?? this.lineEls[start - 1])?.parentNode ?? this.root
    const containers = new Set(removed.map((el) => el.parentNode))
    for (const el of removed) {
      overlayOf(el)?.remove()
      el.remove()
      this.focusedEls.delete(el)
    }
    container.insertBefore(fragment, anchor?.parentNode === container ? anchor : null)
    for (const chunk of containers) if (isChunk(chunk) && !chunk.hasChildNodes()) chunk.remove()

    this.lineEls.splice(start, oldEnd - start, ...created)
    if (shift !== 0) for (let i = end; i < this.lineEls.length; i++) this.lineEls[i].dataset.line = String(i)
    registerLineElements(this.root, this.lineEls)

    this.prevLines = newLines
    this.parsed = parsed
    this.onIncrementalRender(start, end, shift)
    this.rendering = false
    this.afterRender(oldLines, [start, end])
    return true
  }

  /** Tras cambiar el nº de líneas, el foco sigue en la línea o el bloque en que estaba. */
  private shiftFocus(parsed: LiveLine[], start: number, oldEnd: number, shift: number): void {
    const range = this.focusedBlockRange
    if (this.focusedLine >= oldEnd) this.focusedLine += shift
    if (!range || range[1] <= start) return
    if (range[0] >= oldEnd) {
      this.focusedBlockRange = [range[0] + shift, range[1] + shift]
      return
    }
    const line = Math.min(parsed.length - 1, Math.max(range[0], this.focusedLine))
    if (LiveEditor.isMultiLineBlockType(parsed[line].blockType)) {
      this.focusedBlockRange = this.findBlockRange(parsed, line)
      return
    }
    // El bloque dejó de serlo: que `focusLine` lo vuelva a mirar.
    this.focusedBlockRange = null
    this.focusedLine = -1
  }

  private afterRender(previousLines: string[], changed?: [number, number]): void {
    this.folding?.afterRender(previousLines)
    this.comfort?.afterRender(changed)
    this.search?.refresh()
    this.spelling?.schedule()
    this.paintCursors()
  }

  /** El DOM ya enseña el texto nuevo (lo escribió una tabla en su celda): solo se pone al día la cuenta. */
  private adoptPaintedLines(): void {
    this.prevLines = this.lines
    this.parsed = this.parseDocument(this.lines)
    this.spelling?.schedule()
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  protected renderAll(): void {
    this.runWithMutationSyncSuppressed(() => this.paintAll())
    this.foreignLines = new Set()
  }

  private paintAll(): void {
    const previousLines = this.prevLines
    this.rendering = true
    this.beforeFullRender()
    const parsed = this.parseDocument(this.lines)
    this.lineEls = []
    this.focusedEls.clear()

    for (let i = 0; i < parsed.length; i++) {
      const el = this.renderLine(parsed[i], i)
      if (this.isLineFocused(i)) {
        el.classList.add('focused')
        this.focusedEls.add(el)
      }
      this.lineEls.push(el)
    }

    this.root.innerHTML = ''
    if (needsChunks(parsed.length)) this.root.appendChild(groupInChunks(this.lineEls, (i) => parsed[i].blockType === 'empty'))
    else this.root.append(...this.lineEls)
    registerLineElements(this.root, this.lineEls)

    this.prevLines = this.lines
    this.parsed = parsed
    this.onFullRender()

    this.rendering = false
    this.afterRender(previousLines)
  }
}

// -----------------------------------------------------------------------------
// Utilidades
// -----------------------------------------------------------------------------

/** Línea y columna de un offset plano (recortado al texto). */
function positionIn(lines: string[], flat: number): TextPosition {
  let remaining = Math.max(0, flat)
  for (let line = 0; line < lines.length; line++) {
    if (remaining <= lines[line].length) return { line, offset: remaining }
    remaining -= lines[line].length + 1
  }
  const last = Math.max(0, lines.length - 1)
  return { line: last, offset: lines[last]?.length ?? 0 }
}

function caretAt(at: TextPosition): SelectionSnapshot {
  return { anchor: at, focus: at }
}

/** Primera línea detrás de las propiedades (`---` … `---`), o la primera de todas. */
function bodyLine(lines: readonly string[]): number {
  if (!/^---[ \t]*$/.test(lines[0])) return 0
  const close = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)[ \t]*$/.test(line))
  return close < 0 ? 0 : Math.min(close + 1, lines.length - 1)
}

/** Dónde queda una selección cuando el texto cambia por fuera de ella. */
function mapSelection(before: readonly string[], after: readonly string[], selection: SelectionSnapshot): SelectionSnapshot {
  const diff = lineDiff(before, after)
  if (!diff) return selection
  const move = (at: TextPosition): TextPosition => {
    if (at.line < diff.at) return at
    const inside = at.line - diff.at
    if (inside === 0 && diff.removed.length === 1 && diff.inserted.length === 1) return { line: at.line, offset: mapOffset(diff.removed[0], diff.inserted[0], at.offset) }
    const line = inside >= diff.removed.length
      ? at.line - diff.removed.length + diff.inserted.length
      : Math.min(diff.at + Math.min(inside, Math.max(0, diff.inserted.length - 1)), after.length - 1)
    return { line, offset: Math.min(at.offset, after[line].length) }
  }
  return { anchor: move(selection.anchor), focus: move(selection.focus) }
}

/** Dónde queda la letra `offset` de una línea que cambió por dentro. */
function mapOffset(before: string, after: string, offset: number): number {
  const shortest = Math.min(before.length, after.length)
  let start = 0
  while (start < shortest && before[start] === after[start]) start++
  if (offset <= start) return offset
  let end = 0
  while (end < shortest - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  return offset >= before.length - end ? offset + after.length - before.length : Math.min(offset, after.length - end)
}

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as Array<keyof EditorSettings>

/** Solo los ajustes que vienen en `options` con algún valor. */
function pickSettings(options: Partial<EditorSettings> | undefined): Partial<EditorSettings> {
  return Object.fromEntries(SETTING_KEYS.filter((key) => options?.[key] !== undefined).map((key) => [key, options![key]]))
}

function isCollapsed(selection: SelectionSnapshot): boolean {
  return selection.anchor.line === selection.focus.line && selection.anchor.offset === selection.focus.offset
}

/** ¿El mismo texto se pinta igual? (depende de lo que haya alrededor). */
function sameBlock(a: LiveLine, b: LiveLine): boolean {
  return a.blockType === b.blockType && a.blockLevel === b.blockLevel && a.lang === b.lang && a.indent === b.indent
    && a.inner?.blockType === b.inner?.blockType && a.inner?.blockLevel === b.inner?.blockLevel
    && a.callout?.type === b.callout?.type && a.callout?.role === b.callout?.role && a.callout?.fold === b.callout?.fold
    && a.callout?.untitled === b.callout?.untitled && sameSegments(a.segments, b.segments)
}

function sameSegments(a: readonly LiveSegment[], b: readonly LiveSegment[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]
    const y = b[i]
    if (x === y) continue
    if (x.kind !== y.kind || x.text !== y.text || x.color !== y.color || x.token !== y.token) return false
    if (x.marks !== y.marks && x.marks?.join() !== y.marks?.join()) return false
    if (x.reference !== y.reference && (x.reference?.target !== y.reference?.target || x.reference?.label !== y.reference?.label)) return false
  }
  return true
}

/**
 * AltGr (o Ctrl+Alt en Windows) más una tecla que da un signo: es escribir.
 * Las letras y los números sin AltGr sí pueden ser atajos.
 */
function isTypedCharacter(e: KeyboardEvent): boolean {
  if (e.key.length !== 1) return false
  if (e.getModifierState?.('AltGraph')) return true
  return e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && !/^[a-z0-9]$/i.test(e.key)
}

/** Con Ctrl, una palabra; con Ctrl+Mayús (o Cmd), hasta el borde de la línea. */
function deleteUnitOf(e: KeyboardEvent): DeleteUnit {
  if (e.metaKey || (e.ctrlKey && e.shiftKey)) return 'line'
  return e.ctrlKey ? 'word' : 'character'
}
