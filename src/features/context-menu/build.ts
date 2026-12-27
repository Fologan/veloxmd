// =============================================================================
// Menú contextual del editor — puro, sin DOM.
//
// El contenido y el orden del menú de Obsidian 1.15. Recibe el texto, el clic y la selección (`ctx`), y lo
// que la app sabe hacer (`env`); devuelve los elementos para `openMenu`. Lo que
// la app no da (`undefined`) no sale.
// =============================================================================

import { inFencedCode } from '../typing/rules.js'
import { toggleFormat, type InlineKind, type TextEdit, type TextState } from '../typing/index.js'
import { COLOR_SYMBOLS } from '../../inline-engine.js'
import type { HighlightColor } from '../../types.js'
import type { EditorCommandId } from './commands.js'
import { headingOf, isExternalUrl, tokenAt, type LineToken } from './tokens.js'

export interface MenuItem {
  /** Nombre estable (la clave de su texto): para que la app le ponga icono. */
  id?: string
  title: string
  checked?: boolean
  disabled?: boolean
  run?: () => void
  submenu?: MenuEntry[]
}

export type MenuEntry = MenuItem | '-'

export interface LinePosition {
  line: number
  offset: number
}

export interface MenuSelection {
  anchor: LinePosition
  head: LinePosition
}

export interface MenuSpelling {
  word: string
  suggestions: string[]
  /** Dónde está la palabra (lo rellena el controlador para `replaceWord`). */
  line?: number
  from?: number
  to?: number
}

export interface MenuContext {
  lines: string[]
  /** Dónde cayó el clic. */
  at: LinePosition
  selection: MenuSelection
  selectedText: string
  spelling?: MenuSpelling | null
}

export type TableAction =
  | 'row-before' | 'row-after' | 'row-up' | 'row-down' | 'row-copy' | 'row-delete'
  | 'col-before' | 'col-after' | 'col-left' | 'col-right' | 'col-copy' | 'col-delete'
  | 'col-align-left' | 'col-align-center' | 'col-align-right'
  | 'sort-asc' | 'sort-desc'

export interface TableMenuEnv {
  can(action: TableAction): boolean
  run(action: TableAction): void
}

export interface MenuEnv {
  exec(command: EditorCommandId): void
  replaceWord(replacement: string, spelling: MenuSpelling): void
  addWord(word: string): void
  /** Abre una nota (wikilink o enlace interno); si no existe, la crea. */
  openLink?(target: string, options: { newTab: boolean }): void
  /** Abre una nota al lado de esta. */
  openLinkAside?(target: string): void
  /** Cambia el nombre del archivo al que lleva el enlace. */
  renameFile?(target: string): void
  /** ¿Existe la nota? Sin esto se ofrecen «Abrir» y «Abrir en pestaña nueva». */
  linkExists?(target: string): boolean
  openExternal?(url: string): void
  copyText(text: string): void
  select(lineFrom: number, colFrom: number, lineTo: number, colTo: number): void
  search?(text: string): void
  renameHeading?(line: number): void
  renameBlock?(line: number, id: string): void
  /** Lleva lo seleccionado a otra nota. */
  extractSelection?(): void
  /** Lleva la sección del encabezado de `line` a otra nota. */
  extractHeading?(line: number): void
  /** Elementos propios de la app, al final. */
  moreItems?(context: MenuContext): MenuEntry[]
  /** Aplica el `TextEdit` (offsets sobre `lines.join('\n')`) de `deleteFootnoteEdit`. */
  deleteFootnote(edit: TextEdit): void
  cut(): void
  copy(): void
  paste(): void
  pastePlain(): void
  selectAll(): void
  /** Solo si el clic cae en una tabla. */
  table?: TableMenuEnv | null
}

export interface ContextMenuLabels {
  noSuggestions: string
  addToDictionary: string
  open: string
  openInNewTab: string
  openToTheRight: string
  createNote: string
  openInBrowser: string
  copyUrl: string
  editLink: string
  renameFile: string
  editTag: string
  renameBlock: string
  /** `{text}` = lo seleccionado, recortado. */
  search: string
  extractSelection: string
  renameHeading: string
  extractHeading: string
  deleteFootnote: string
  addLink: string
  addExternalLink: string
  format: string
  bold: string
  italic: string
  underline: string
  strikethrough: string
  highlight: string
  colorNone: string
  red: string
  orange: string
  yellow: string
  green: string
  blue: string
  purple: string
  code: string
  math: string
  comment: string
  clearFormatting: string
  paragraph: string
  bulletList: string
  numberedList: string
  taskList: string
  noHeading: string
  /** `{level}` = 1…6. */
  heading: string
  blockquote: string
  insert: string
  footnote: string
  table: string
  callout: string
  horizontalRule: string
  codeBlock: string
  mathBlock: string
  row: string
  rowBefore: string
  rowAfter: string
  rowUp: string
  rowDown: string
  rowCopy: string
  rowDelete: string
  column: string
  colBefore: string
  colAfter: string
  colLeft: string
  colRight: string
  colCopy: string
  colDelete: string
  alignLeft: string
  alignCenter: string
  alignRight: string
  sortAsc: string
  sortDesc: string
  cut: string
  copy: string
  paste: string
  pastePlain: string
  selectAll: string
}

export const DEFAULT_CONTEXT_MENU_LABELS: ContextMenuLabels = {
  noSuggestions: 'No suggestions',
  addToDictionary: 'Add to dictionary',
  open: 'Open',
  openInNewTab: 'Open in new tab',
  openToTheRight: 'Open to the right',
  createNote: 'Create this note',
  openInBrowser: 'Open in browser',
  copyUrl: 'Copy URL',
  editLink: 'Edit link',
  renameFile: 'Rename file…',
  editTag: 'Edit tag',
  renameBlock: 'Rename block id…',
  search: 'Search for “{text}”',
  extractSelection: 'Extract selection to another note…',
  renameHeading: 'Rename heading…',
  extractHeading: 'Extract this heading to another note…',
  deleteFootnote: 'Delete the reference and its footnote',
  addLink: 'Add link',
  addExternalLink: 'Add external link',
  format: 'Format',
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  strikethrough: 'Strikethrough',
  highlight: 'Highlight',
  colorNone: 'No color',
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
  code: 'Code',
  math: 'Math',
  comment: 'Comment',
  clearFormatting: 'Clear formatting',
  paragraph: 'Paragraph',
  bulletList: 'Bullet list',
  numberedList: 'Numbered list',
  taskList: 'Task list',
  noHeading: 'No heading',
  heading: 'Heading {level}',
  blockquote: 'Quote',
  insert: 'Insert',
  footnote: 'Footnote',
  table: 'Table',
  callout: 'Callout',
  horizontalRule: 'Horizontal rule',
  codeBlock: 'Code block',
  mathBlock: 'Math block',
  row: 'Row',
  rowBefore: 'Add row above',
  rowAfter: 'Add row below',
  rowUp: 'Move row up',
  rowDown: 'Move row down',
  rowCopy: 'Duplicate row',
  rowDelete: 'Delete row',
  column: 'Column',
  colBefore: 'Add column to the left',
  colAfter: 'Add column to the right',
  colLeft: 'Move left',
  colRight: 'Move right',
  colCopy: 'Duplicate column',
  colDelete: 'Delete column',
  alignLeft: 'Align left',
  alignCenter: 'Center',
  alignRight: 'Align right',
  sortAsc: 'Sort A to Z',
  sortDesc: 'Sort Z to A',
  cut: 'Cut',
  copy: 'Copy',
  paste: 'Paste',
  pastePlain: 'Paste as plain text',
  selectAll: 'Select all',
}

/** Secciones del menú, en el orden de Obsidian. */
const SECTIONS = ['correction', 'spellcheck', 'open', 'selection-link', 'selection', 'format', 'paragraph', 'insert', 'table', 'clipboard', 'info', 'action'] as const
type Section = (typeof SECTIONS)[number]

/** Quita separadores al principio, al final y repetidos. */
export function tidyItems(items: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = []
  for (const item of items) {
    if (item === '-' && (out.length === 0 || out[out.length - 1] === '-')) continue
    out.push(item)
  }
  while (out[out.length - 1] === '-') out.pop()
  return out
}

/** Offset plano de una posición (línea, columna) en `lines.join('\n')`. */
export function flatOffset(lines: string[], position: LinePosition): number {
  let offset = 0
  for (let i = 0; i < position.line && i < lines.length; i++) offset += lines[i].length + 1
  return offset + Math.min(position.offset, lines[position.line]?.length ?? 0)
}

/** Texto de la selección. */
export function selectedTextOf(lines: string[], selection: MenuSelection): string {
  const doc = lines.join('\n')
  const a = flatOffset(lines, selection.anchor)
  const b = flatOffset(lines, selection.head)
  return doc.slice(Math.min(a, b), Math.max(a, b))
}

const FOOTNOTE_DEF = (id: string) => `[^${id}]:`
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Borra las referencias `[^id]` y la definición `[^id]: …` (con sus líneas de
 * continuación sangradas). `null` si no hay nada que borrar.
 */
export function deleteFootnoteEdit(lines: string[], id: string): TextEdit | null {
  const changes: TextEdit['changes'] = []
  const reference = new RegExp(`\\[\\^${escapeRegExp(id)}\\](?!:)`, 'g')
  let base = 0
  let defStart = -1
  let defEnd = -1
  lines.forEach((text, index) => {
    if (defStart === -1 && text.startsWith(FOOTNOTE_DEF(id)) && !inFencedCode(lines, index)) {
      defStart = defEnd = index
      while (defEnd + 1 < lines.length && /^( {2,}|\t)\S/.test(lines[defEnd + 1])) defEnd++
    }
  })
  lines.forEach((text, index) => {
    if (index < defStart || index > defEnd) {
      for (const match of text.matchAll(reference)) {
        const from = base + (match.index ?? 0)
        changes.push({ from, to: from + match[0].length, insert: '' })
      }
    }
    base += text.length + 1
  })
  if (defStart !== -1) {
    const from = flatOffset(lines, { line: defStart, offset: 0 })
    const to = flatOffset(lines, { line: defEnd, offset: lines[defEnd].length })
    if (defStart > 0) changes.push({ from: from - 1, to, insert: '' })
    else changes.push({ from, to: defEnd + 1 < lines.length ? to + 1 : to, insert: '' })
  }
  if (!changes.length) return null
  changes.sort((a, b) => a.from - b.from)
  const caret = changes[0].from
  return { changes, anchor: caret, head: caret }
}

function shorten(text: string, length = 25): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > length ? `${flat.slice(0, length)}…` : flat
}

const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (all, key: string) => (key in values ? String(values[key]) : all))

/** ¿Está puesto el formato en la selección? (si el comando lo quitaría). */
function formatActive(state: TextState, kind: InlineKind, color?: HighlightColor | ''): boolean {
  const result = toggleFormat(state, kind, color)
  if (result === null || result.changes.some((change) => change.insert !== '')) return false
  // Con otro color puesto, quitárselo no es quitar el resaltado: solo cuenta si se van las marcas.
  return color === undefined || result.changes.length === 0 || result.changes.some((change) => state.doc.slice(change.from, change.to).startsWith('=='))
}

const COLORS = Object.keys(COLOR_SYMBOLS) as HighlightColor[]

/** Nivel común de encabezado de las líneas de la selección (0 = párrafo), o `null` si difieren. */
function headingLevel(lines: string[], selection: MenuSelection): number | null {
  const first = Math.min(selection.anchor.line, selection.head.line)
  let last = Math.max(selection.anchor.line, selection.head.line)
  const end = selection.anchor.line > selection.head.line ? selection.anchor : selection.head
  if (last > first && end.offset === 0) last--
  const picked = lines.slice(first, last + 1)
  const targets = picked.length > 1 ? picked.filter((line) => line.trim() !== '') : picked
  const levels = new Set(targets.map((line) => /^[>\s]*(#{1,6}) /.exec(line)?.[1].length ?? 0))
  return levels.size === 1 ? [...levels][0] : null
}

/** Pone a cada elemento el nombre de su texto (`bold`, `copy`…). */
function withIds(items: MenuEntry[], labels: ContextMenuLabels): MenuEntry[] {
  const ids = new Map(Object.entries(labels).map(([id, title]) => [title, id]))
  const visit = (list: MenuEntry[]): MenuEntry[] => list.map((item) => {
    if (item === '-') return item
    const id = item.id ?? ids.get(item.title)
    return { ...item, ...(id && { id }), ...(item.submenu && { submenu: visit(item.submenu) }) }
  })
  return visit(items)
}

export function buildEditorMenu(
  ctx: MenuContext,
  env: MenuEnv,
  labels: ContextMenuLabels = DEFAULT_CONTEXT_MENU_LABELS,
): MenuEntry[] {
  const groups = new Map<Section, MenuItem[]>()
  const add = (section: Section, item: MenuItem) => {
    const group = groups.get(section)
    if (group) group.push(item)
    else groups.set(section, [item])
  }

  const { lines, at, selection } = ctx
  const lineText = lines[at.line] ?? ''
  const inCode = inFencedCode(lines, at.line) || /^\s{0,3}(`{3,}|~{3,})/.test(lineText)
  const token: LineToken | null = inCode ? null : tokenAt(lineText, at.offset)
  const text = ctx.selectedText.trim()
  const multiline = text.includes('\n')
  const empty = ctx.selectedText.length === 0
  const table = env.table ?? null

  if (ctx.spelling) {
    const spelling = ctx.spelling
    if (!spelling.suggestions.length) add('correction', { title: labels.noSuggestions, disabled: true })
    for (const suggestion of spelling.suggestions.slice(0, 6)) {
      add('correction', { title: suggestion, run: () => env.replaceWord(suggestion, spelling) })
    }
    add('spellcheck', { title: labels.addToDictionary, run: () => env.addWord(spelling.word) })
  }

  const target = token?.target ?? ''
  const external = (token?.type === 'link' || token?.type === 'url') && isExternalUrl(target)
  const internal = token?.type === 'wikilink' || (token?.type === 'link' && !external)

  if (internal && env.openLink) {
    const openLink = env.openLink
    const exists = env.linkExists?.(target)
    if (exists === false) {
      add('open', { title: labels.createNote, run: () => openLink(target, { newTab: false }) })
    } else {
      add('open', { title: labels.open, run: () => openLink(target, { newTab: false }) })
      add('open', { title: labels.openInNewTab, run: () => openLink(target, { newTab: true }) })
      if (env.openLinkAside) add('open', { title: labels.openToTheRight, run: () => env.openLinkAside!(target) })
      if (env.renameFile) add('action', { title: labels.renameFile, run: () => env.renameFile!(target) })
    }
  } else if (external) {
    const openExternal = env.openExternal
    if (openExternal) add('open', { title: labels.openInBrowser, run: () => openExternal(target) })
    add('info', { title: labels.copyUrl, run: () => env.copyText(target) })
  } else if (token?.type === 'footnote') {
    const id = token.text
    add('action', {
      title: labels.deleteFootnote,
      run: () => {
        const edit = deleteFootnoteEdit(lines, id)
        if (edit) env.deleteFootnote(edit)
      },
    })
  }

  const selectToken = (range: { from: number; to: number }) => () => env.select(at.line, range.from, at.line, range.to)
  if (internal || external) add('selection', { title: labels.editLink, run: selectToken(token!.edit) })
  else if (token?.type === 'tag') add('selection', { title: labels.editTag, run: selectToken(token.edit) })
  if (token?.type === 'blockid' && env.renameBlock) {
    const { renameBlock } = env
    const id = token.text
    add('selection', { title: labels.renameBlock, run: () => renameBlock(at.line, id) })
  }
  if (text && env.search) {
    const { search } = env
    add('selection', { id: 'search', title: fill(labels.search, { text: shorten(text) }), run: () => search(text) })
  }
  if (text && env.extractSelection) add('selection', { title: labels.extractSelection, run: () => env.extractSelection!() })
  if (!inCode && headingOf(lineText)) {
    if (env.renameHeading) add('action', { title: labels.renameHeading, run: () => env.renameHeading!(at.line) })
    if (env.extractHeading) add('action', { title: labels.extractHeading, run: () => env.extractHeading!(at.line) })
  }

  add('selection-link', { title: labels.addLink, disabled: multiline, run: () => env.exec('editor:insert-wikilink') })
  add('selection-link', { title: labels.addExternalLink, disabled: multiline, run: () => env.exec('editor:insert-link') })

  const state: TextState = {
    doc: lines.join('\n'),
    anchor: flatOffset(lines, selection.anchor),
    head: flatOffset(lines, selection.head),
  }
  if (!token || token.type === 'heading') {
    const mark = (title: string, kind: InlineKind, id: EditorCommandId): MenuItem => ({
      title,
      checked: formatActive(state, kind),
      run: () => env.exec(id),
    })
    const color = (name: HighlightColor): MenuItem => ({
      id: name,
      title: `${COLOR_SYMBOLS[name]} ${labels[name]}`,
      checked: formatActive(state, 'highlight', name),
      run: () => env.exec(`editor:toggle-highlight-${name}`),
    })
    add('format', {
      title: labels.format,
      submenu: [
        mark(labels.bold, 'bold', 'editor:toggle-bold'),
        mark(labels.italic, 'italic', 'editor:toggle-italics'),
        mark(labels.underline, 'underline', 'editor:toggle-underline'),
        mark(labels.strikethrough, 'strikethrough', 'editor:toggle-strikethrough'),
        {
          title: labels.highlight,
          checked: formatActive(state, 'highlight'),
          submenu: [
            { ...mark(labels.colorNone, 'highlight', 'editor:toggle-highlight'), checked: formatActive(state, 'highlight', '') },
            ...COLORS.map(color),
          ],
        },
        '-',
        mark(labels.code, 'code', 'editor:toggle-code'),
        mark(labels.math, 'math', 'editor:toggle-inline-math'),
        mark(labels.comment, 'comment', 'editor:toggle-comments'),
        '-',
        { title: labels.clearFormatting, disabled: empty, run: () => env.exec('editor:clear-formatting') },
      ],
    })
  }

  const level = headingLevel(lines, selection)
  const heading = (n: number): MenuItem => ({
    title: n === 0 ? labels.noHeading : fill(labels.heading, { level: n }),
    checked: level === n,
    run: () => env.exec(`editor:set-heading-${n}` as EditorCommandId),
  })
  add('paragraph', {
    title: labels.paragraph,
    disabled: Boolean(table),
    submenu: [
      { title: labels.bulletList, run: () => env.exec('editor:toggle-bullet-list') },
      { title: labels.numberedList, run: () => env.exec('editor:toggle-numbered-list') },
      { title: labels.taskList, run: () => env.exec('editor:toggle-checklist-status') },
      '-',
      ...[1, 2, 3, 4, 5, 6, 0].map(heading),
      '-',
      { title: labels.blockquote, run: () => env.exec('editor:toggle-blockquote') },
    ],
  })
  add('insert', {
    title: labels.insert,
    disabled: Boolean(table),
    submenu: [
      { title: labels.footnote, run: () => env.exec('editor:insert-footnote') },
      { title: labels.table, run: () => env.exec('editor:insert-table') },
      { title: labels.callout, run: () => env.exec('editor:insert-callout') },
      { title: labels.horizontalRule, run: () => env.exec('editor:insert-horizontal-rule') },
      '-',
      { title: labels.codeBlock, run: () => env.exec('editor:insert-codeblock') },
      { title: labels.mathBlock, run: () => env.exec('editor:insert-mathblock') },
    ],
  })

  if (table) {
    const item = (title: string, action: TableAction): MenuItem => ({
      title,
      disabled: !table.can(action),
      run: () => table.run(action),
    })
    add('table', {
      title: labels.row,
      submenu: [
        item(labels.rowBefore, 'row-before'),
        item(labels.rowAfter, 'row-after'),
        '-',
        item(labels.rowUp, 'row-up'),
        item(labels.rowDown, 'row-down'),
        '-',
        item(labels.rowCopy, 'row-copy'),
        item(labels.rowDelete, 'row-delete'),
      ],
    })
    add('table', {
      title: labels.column,
      submenu: [
        item(labels.colBefore, 'col-before'),
        item(labels.colAfter, 'col-after'),
        '-',
        item(labels.colLeft, 'col-left'),
        item(labels.colRight, 'col-right'),
        '-',
        item(labels.colCopy, 'col-copy'),
        item(labels.colDelete, 'col-delete'),
        '-',
        item(labels.alignLeft, 'col-align-left'),
        item(labels.alignCenter, 'col-align-center'),
        item(labels.alignRight, 'col-align-right'),
        '-',
        item(labels.sortAsc, 'sort-asc'),
        item(labels.sortDesc, 'sort-desc'),
      ],
    })
  }

  add('clipboard', { title: labels.cut, disabled: empty, run: () => env.cut() })
  add('clipboard', { title: labels.copy, disabled: empty, run: () => env.copy() })
  add('clipboard', { title: labels.paste, run: () => env.paste() })
  add('clipboard', { title: labels.pastePlain, run: () => env.pastePlain() })
  add('clipboard', { title: labels.selectAll, run: () => env.selectAll() })

  const out: MenuEntry[] = []
  for (const section of SECTIONS) {
    const group = groups.get(section)
    if (group?.length) out.push('-', ...group)
  }
  const more = env.moreItems?.(ctx) ?? []
  if (more.length) out.push('-', ...more)
  return tidyItems(withIds(out, labels))
}
