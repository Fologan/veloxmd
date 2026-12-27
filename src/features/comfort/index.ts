export {
  ComfortController,
  DEFAULT_COMFORT_OPTIONS,
  type ComfortHost,
  type ComfortOptions,
} from './controller.js'
export type { ComfortPosition, ComfortSelection } from './types.js'
export { ACTIVE_LINE_CLASS, activeLineOf, paintActiveLine } from './active-line.js'
export { findSelectionMatches, MAX_SELECTION_MATCHES, SELECTION_MATCH_HIGHLIGHT, selectedWord } from './selection-matches.js'
export {
  BRACKET_MATCH_HIGHLIGHT,
  BRACKET_NOMATCH_HIGHLIGHT,
  inlineCodeSpans,
  matchBracket,
  MAX_BRACKET_SCAN,
  type BracketMatch,
} from './brackets.js'
export { INDENT_GUIDES_CLASS, INDENT_LEVELS_VAR, INDENT_STEP_VAR, indentColumns, indentLevels } from './guides.js'
export { LINE_NUMBERS_CLASS, LineNumberGutter, numberHeight, WITH_LINE_NUMBERS_CLASS, type LineBox } from './line-numbers.js'
export { DEFAULT_TAB_SIZE, indentUnit, normalizeTabSize, READABLE_CLASS } from './settings.js'
export { escapeHtml, markdownToClipboardHtml, renderInline } from './copy-html.js'
export type { TextSpan } from './dom.js'
