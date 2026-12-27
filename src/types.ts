// =============================================================================
// VeloxMD Types — shared across base and plus modules
// =============================================================================

/** Block-level element types (base) */
export type BlockType =
  | 'heading'
  | 'paragraph'
  | 'code-block-open'
  | 'code-block-line'
  | 'code-block-close'
  | 'blockquote'
  | 'unordered-list'
  | 'ordered-list'
  | 'horizontal-rule'
  | 'empty'

/** Extended block types (plus) */
export type BlockTypePlus =
  | BlockType
  | 'table-header'
  | 'table-separator'
  | 'table-row'
  | 'task-list'
  | 'alt-heading'
  | 'alt-heading-marker'
  | 'footnote-def'
  | 'html-comment'
  | 'details-open'
  | 'details-summary'
  | 'details-close'
  | 'frontmatter-open'
  | 'frontmatter-line'
  | 'frontmatter-close'
  | 'comment-line'
  | 'html-block'
  | 'code-indented'

/** Inline segment kinds (base) */
export type LiveSegmentKind =
  | 'text'
  | 'syntax'
  | 'bold'
  | 'italic'
  | 'bold-italic'
  | 'code'
  | 'strikethrough'
  | 'link-text'
  | 'link-url'

/** Extended inline segment kinds (plus) */
export type LiveSegmentKindPlus =
  | LiveSegmentKind
  | 'task-checkbox'
  | 'footnote-ref'
  | 'footnote-label'
  | 'autolink'
  | 'html-tag'
  | 'highlight'
  | 'keyboard'
  | 'underline'
  | 'superscript'
  | 'subscript'
  | 'math-inline'
  | 'ref-link-text'
  | 'ref-link-label'
  | 'link-title'
  | 'hard-break'
  | 'image-alt'
  | 'image-url'
  | 'citation'
  | 'reference-target'
  | 'reference-label'
  | 'math-display'
  | 'comment'
  | 'tag'
  | 'block-id'
  | 'footnote-inline'
  | 'small'
  | 'list-indent'
  | 'list-marker'
  | 'callout-type'
  | 'code-lang'
  | 'property-key'
  | 'property-value'

/** Formatos que se pueden combinar entre sí y con un enlace o un código. */
export type InlineMark =
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'highlight'
  | 'underline'
  | 'superscript'
  | 'subscript'
  | 'keyboard'
  | 'small'
  | 'code'

export type HighlightColor = 'red' | 'orange' | 'yellow' | 'green' | 'blue' | 'purple'

/** Qué es un trozo de código, para colorearlo. */
export type CodeToken =
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'function'
  | 'type'
  | 'property'
  | 'tag'
  | 'constant'
  | 'variable'
  | 'operator'
  | 'inserted'
  | 'deleted'
  | 'heading'

export interface LiveReferenceMeta {
  target: string
  syntax: 'markdown-link' | 'markdown-image' | 'wikilink' | 'wikilink-embed'
  embed: boolean
  label?: string
}

/** A segment of inline content with its kind */
export interface LiveSegment {
  text: string
  kind: LiveSegmentKind | LiveSegmentKindPlus
  reference?: LiveReferenceMeta
  /** Más formatos encima de `kind`, de fuera adentro. */
  marks?: InlineMark[]
  /** Color de un resaltado (`==🔴texto==`). */
  color?: HighlightColor
  /** Qué es dentro de un bloque de código. */
  token?: CodeToken
}

/** Un aviso (`> [!tipo] Título`): qué es y qué lugar ocupa la línea en él. */
export interface CalloutMeta {
  type: string
  role: 'title' | 'body'
  /** `+` o `-` si se puede plegar. */
  fold: '' | '+' | '-'
  /** Solo en la línea del título: no lleva título escrito. */
  untitled?: boolean
}

/** A parsed line — block type + inline segments */
export interface LiveLine {
  raw: string
  blockType: BlockType | BlockTypePlus
  blockLevel?: number
  segments: LiveSegment[]
  lang?: string
  tableAlignments?: ('left' | 'center' | 'right' | 'justify' | 'default')[]
  callout?: CalloutMeta
  /** Dentro de una cita: el bloque que hay tras los `>`. */
  inner?: { blockType: BlockType | BlockTypePlus; blockLevel?: number; lang?: string }
  /** Columnas de sangría de un elemento de lista (un tabulador llega a la siguiente múltiplo de 4). */
  indent?: number
}

/** Editor view modes */
export type ViewMode = 'source' | 'hybrid'

/** Multi-line parse state (used by plus block parser) */
export interface ParseState {
  inCodeBlock: boolean
  inTable: boolean
  inMathBlock: boolean
  tableAlignments: ('left' | 'center' | 'right' | 'justify' | 'default')[]
}
