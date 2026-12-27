export interface ToolbarLabels {
  /** La barra entera, para lectores de pantalla. */
  toolbar: string
  more: string
  history: string
  headings: string
  inline: string
  insert: string
  lists: string
  blocks: string
  advanced: string
  undo: string
  redo: string
  heading: string
  normalText: string
  bold: string
  italic: string
  underline: string
  strikethrough: string
  highlight: string
  'code-inline': string
  link: string
  image: string
  table: string
  hr: string
  ul: string
  ol: string
  task: string
  blockquote: string
  'code-block': string
  details: string
  superscript: string
  subscript: string
  math: string
  footnote: string
  /** Lo que se escribe entre las marcas cuando no hay nada seleccionado. */
  text: string
  expression: string
}

export const DEFAULT_TOOLBAR_LABELS: ToolbarLabels = {
  toolbar: 'Formatting toolbar',
  more: 'More',
  history: 'History',
  headings: 'Headings',
  inline: 'Inline formatting',
  insert: 'Insert',
  lists: 'Lists',
  blocks: 'Blocks',
  advanced: 'Advanced',
  undo: 'Undo',
  redo: 'Redo',
  heading: 'Heading',
  normalText: 'Normal text',
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  strikethrough: 'Strikethrough',
  highlight: 'Highlight',
  'code-inline': 'Inline code',
  link: 'Link',
  image: 'Image',
  table: 'Table',
  hr: 'Horizontal rule',
  ul: 'Bullet list',
  ol: 'Numbered list',
  task: 'Task list',
  blockquote: 'Blockquote',
  'code-block': 'Code block',
  details: 'Details',
  superscript: 'Superscript',
  subscript: 'Subscript',
  math: 'Math',
  footnote: 'Footnote',
  text: 'text',
  expression: 'expression',
}
