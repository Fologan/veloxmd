// =============================================================================
// Ids de los comandos del menú (los de Obsidian 1.15)
// y el comando puro de `features/typing` que hace cada uno.
// =============================================================================

import {
  clearFormatting,
  insertBlock,
  insertCallout,
  insertFootnote,
  insertHorizontalRule,
  insertMarkdownLink,
  insertTable,
  insertWikilink,
  setHeading,
  toggleBlockquote,
  toggleBulletList,
  toggleCheckList,
  toggleFormat,
  toggleNumberList,
  withRenumber,
  type InlineKind,
  type TextEdit,
  type TextState,
} from '../typing/index.js'
import type { HighlightColor } from '../../types.js'

export const EDITOR_COMMAND_IDS = [
  'editor:toggle-bold',
  'editor:toggle-italics',
  'editor:toggle-underline',
  'editor:toggle-strikethrough',
  'editor:toggle-highlight',
  'editor:toggle-highlight-red',
  'editor:toggle-highlight-orange',
  'editor:toggle-highlight-yellow',
  'editor:toggle-highlight-green',
  'editor:toggle-highlight-blue',
  'editor:toggle-highlight-purple',
  'editor:toggle-code',
  'editor:toggle-inline-math',
  'editor:toggle-comments',
  'editor:clear-formatting',
  'editor:set-heading-0',
  'editor:set-heading-1',
  'editor:set-heading-2',
  'editor:set-heading-3',
  'editor:set-heading-4',
  'editor:set-heading-5',
  'editor:set-heading-6',
  'editor:toggle-bullet-list',
  'editor:toggle-numbered-list',
  'editor:toggle-checklist-status',
  'editor:toggle-blockquote',
  'editor:insert-wikilink',
  'editor:insert-link',
  'editor:insert-footnote',
  'editor:insert-table',
  'editor:insert-callout',
  'editor:insert-horizontal-rule',
  'editor:insert-codeblock',
  'editor:insert-mathblock',
] as const

export type EditorCommandId = (typeof EDITOR_COMMAND_IDS)[number]

export type PureCommand = (state: TextState) => TextEdit | null

const format = (kind: InlineKind): PureCommand => (state) => toggleFormat(state, kind)
const highlight = (color: HighlightColor): PureCommand => (state) => toggleFormat(state, 'highlight', color)
const heading = (level: number): PureCommand => (state) => setHeading(state, level)

/** Comando puro de cada id: el editor solo tiene que aplicar el `TextEdit`. */
export const EDITOR_COMMANDS: Record<EditorCommandId, PureCommand> = {
  'editor:toggle-bold': format('bold'),
  'editor:toggle-italics': format('italic'),
  'editor:toggle-underline': format('underline'),
  'editor:toggle-strikethrough': format('strikethrough'),
  'editor:toggle-highlight': format('highlight'),
  'editor:toggle-highlight-red': highlight('red'),
  'editor:toggle-highlight-orange': highlight('orange'),
  'editor:toggle-highlight-yellow': highlight('yellow'),
  'editor:toggle-highlight-green': highlight('green'),
  'editor:toggle-highlight-blue': highlight('blue'),
  'editor:toggle-highlight-purple': highlight('purple'),
  'editor:toggle-code': format('code'),
  'editor:toggle-inline-math': format('math'),
  'editor:toggle-comments': format('comment'),
  'editor:clear-formatting': clearFormatting,
  'editor:set-heading-0': heading(0),
  'editor:set-heading-1': heading(1),
  'editor:set-heading-2': heading(2),
  'editor:set-heading-3': heading(3),
  'editor:set-heading-4': heading(4),
  'editor:set-heading-5': heading(5),
  'editor:set-heading-6': heading(6),
  'editor:toggle-bullet-list': toggleBulletList,
  'editor:toggle-numbered-list': withRenumber(toggleNumberList),
  'editor:toggle-checklist-status': (state) => toggleCheckList(state, false),
  'editor:toggle-blockquote': toggleBlockquote,
  'editor:insert-wikilink': (state) => insertWikilink(state, false),
  'editor:insert-link': insertMarkdownLink,
  'editor:insert-footnote': insertFootnote,
  'editor:insert-table': insertTable,
  'editor:insert-callout': insertCallout,
  'editor:insert-horizontal-rule': insertHorizontalRule,
  'editor:insert-codeblock': (state) => insertBlock(state, '```', '```'),
  'editor:insert-mathblock': (state) => insertBlock(state, '$$', '$$'),
}

export const isEditorCommandId = (id: string): id is EditorCommandId => id in EDITOR_COMMANDS
