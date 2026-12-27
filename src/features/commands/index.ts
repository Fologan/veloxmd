// =============================================================================
// Todos los comandos del editor, con su id (los de Obsidian 1.15), su
// nombre y su atajo. Quien monte su propia barra, menú o paleta recorre
// `editorCommands(idioma)` y llama a `editor.runCommand(id)`.
// =============================================================================

import type { Locale } from '../../labels.js'
import { EDITOR_COMMANDS, type EditorCommandId as MenuCommandId, type PureCommand } from '../context-menu/commands.js'
import {
  deleteLines,
  duplicateLines,
  insertBlankLine,
  insertDetails,
  insertImage,
  insertTag,
  insertWikilink,
  selectLine,
  toggleCheckList,
  withRenumber,
} from '../typing/index.js'

/** Comandos que son una regla de texto: el editor solo aplica el resultado. */
export const ALL_COMMANDS = {
  ...EDITOR_COMMANDS,
  'editor:cycle-list-checklist': (state) => toggleCheckList(state, true),
  'editor:insert-embed': (state) => insertWikilink(state, true),
  'editor:insert-image': insertImage,
  'editor:insert-tag': insertTag,
  'editor:insert-details': (state) => insertDetails(state),
  'editor:delete-paragraph': withRenumber(deleteLines),
  'editor:duplicate-line-down': withRenumber((state) => duplicateLines(state, 1)),
  'editor:duplicate-line-up': withRenumber((state) => duplicateLines(state, -1)),
  'editor:insert-line-below': withRenumber((state) => insertBlankLine(state, false)),
  'editor:insert-line-above': withRenumber((state) => insertBlankLine(state, true)),
  'editor:select-line': selectLine,
} satisfies Record<string, PureCommand>

type PureCommandId = MenuCommandId | keyof typeof ALL_COMMANDS

/** `Ctrl` se lee `Cmd` en macOS. */
export interface EditorCommandInfo {
  id: string
  name: string
  shortcut?: string
}

/** Nombre (en español y en inglés) y atajo de cada comando, en el orden en que tiene sentido enseñarlos. */
const LIST = [
  ['editor:undo', 'Deshacer', 'Undo', 'Ctrl+Z'],
  ['editor:redo', 'Rehacer', 'Redo', 'Ctrl+Y'],
  ['editor:toggle-bold', 'Negrita', 'Bold', 'Ctrl+B'],
  ['editor:toggle-italics', 'Cursiva', 'Italic', 'Ctrl+I'],
  ['editor:toggle-underline', 'Subrayado', 'Underline', 'Ctrl+U'],
  ['editor:toggle-strikethrough', 'Tachado', 'Strikethrough', 'Ctrl+Mayús+X'],
  ['editor:toggle-highlight', 'Resaltado', 'Highlight', 'Ctrl+Mayús+M'],
  ['editor:toggle-highlight-red', 'Resaltado rojo', 'Highlight in red'],
  ['editor:toggle-highlight-orange', 'Resaltado naranja', 'Highlight in orange'],
  ['editor:toggle-highlight-yellow', 'Resaltado amarillo', 'Highlight in yellow'],
  ['editor:toggle-highlight-green', 'Resaltado verde', 'Highlight in green'],
  ['editor:toggle-highlight-blue', 'Resaltado azul', 'Highlight in blue'],
  ['editor:toggle-highlight-purple', 'Resaltado morado', 'Highlight in purple'],
  ['editor:toggle-code', 'Código', 'Inline code', 'Ctrl+E'],
  ['editor:toggle-inline-math', 'Fórmula', 'Inline math'],
  ['editor:toggle-comments', 'Comentario', 'Comment', 'Ctrl+/'],
  ['editor:clear-formatting', 'Quitar formato', 'Clear formatting', 'Ctrl+\\'],
  ['editor:set-heading', 'Elegir encabezado…', 'Choose heading…'],
  ['editor:set-heading-0', 'Texto normal', 'Normal text', 'Ctrl+0'],
  ['editor:set-heading-1', 'Encabezado 1', 'Heading 1', 'Ctrl+1'],
  ['editor:set-heading-2', 'Encabezado 2', 'Heading 2', 'Ctrl+2'],
  ['editor:set-heading-3', 'Encabezado 3', 'Heading 3', 'Ctrl+3'],
  ['editor:set-heading-4', 'Encabezado 4', 'Heading 4', 'Ctrl+4'],
  ['editor:set-heading-5', 'Encabezado 5', 'Heading 5', 'Ctrl+5'],
  ['editor:set-heading-6', 'Encabezado 6', 'Heading 6', 'Ctrl+6'],
  ['editor:toggle-bullet-list', 'Lista', 'Bullet list', 'Ctrl+Mayús+U'],
  ['editor:toggle-numbered-list', 'Lista numerada', 'Numbered list', 'Ctrl+Mayús+O'],
  ['editor:toggle-checklist-status', 'Tarea', 'Task'],
  ['editor:cycle-list-checklist', 'Alternar lista y tarea', 'Cycle bullet and task', 'Ctrl+L'],
  ['editor:toggle-blockquote', 'Cita', 'Blockquote', 'Ctrl+Mayús+Q'],
  ['editor:indent-list', 'Sangrar', 'Indent', 'Tab'],
  ['editor:unindent-list', 'Quitar sangría', 'Unindent', 'Mayús+Tab'],
  ['editor:insert-link', 'Insertar enlace', 'Insert link', 'Ctrl+K'],
  ['editor:insert-wikilink', 'Insertar enlace interno', 'Insert internal link'],
  ['editor:insert-embed', 'Insertar incrustación', 'Insert embed'],
  ['editor:insert-image', 'Insertar imagen', 'Insert image'],
  ['editor:attach-file', 'Insertar adjunto…', 'Insert attachment…'],
  ['editor:embed-images', 'Meter las imágenes en la nota', 'Store images inside the note'],
  ['editor:extract-images', 'Sacar las imágenes a archivos', 'Save embedded images as files'],
  ['editor:insert-tag', 'Insertar etiqueta', 'Insert tag'],
  ['editor:insert-table', 'Insertar tabla', 'Insert table'],
  ['editor:insert-codeblock', 'Insertar bloque de código', 'Insert code block', 'Ctrl+Mayús+K'],
  ['editor:insert-mathblock', 'Insertar bloque de fórmula', 'Insert math block'],
  ['editor:insert-callout', 'Insertar aviso', 'Insert callout'],
  ['editor:insert-details', 'Insertar desplegable', 'Insert collapsible section'],
  ['editor:insert-footnote', 'Insertar nota al pie', 'Insert footnote'],
  ['editor:insert-horizontal-rule', 'Insertar línea horizontal', 'Insert horizontal rule', 'Ctrl+Mayús+H'],
  ['editor:select-all', 'Seleccionar todo', 'Select all', 'Ctrl+A'],
  ['editor:select-line', 'Seleccionar la línea', 'Select line', 'Alt+L'],
  ['editor:swap-line-up', 'Subir la línea', 'Move line up', 'Alt+↑'],
  ['editor:swap-line-down', 'Bajar la línea', 'Move line down', 'Alt+↓'],
  ['editor:duplicate-line-up', 'Duplicar la línea arriba', 'Duplicate line up', 'Mayús+Alt+↑'],
  ['editor:duplicate-line-down', 'Duplicar la línea abajo', 'Duplicate line down', 'Mayús+Alt+↓'],
  ['editor:insert-line-below', 'Línea nueva debajo', 'New line below', 'Ctrl+Enter'],
  ['editor:insert-line-above', 'Línea nueva encima', 'New line above', 'Ctrl+Mayús+Enter'],
  ['editor:delete-paragraph', 'Borrar la línea', 'Delete line', 'Ctrl+D'],
  ['editor:add-cursor-above', 'Añadir cursor arriba', 'Add cursor above', 'Ctrl+Alt+↑'],
  ['editor:add-cursor-below', 'Añadir cursor abajo', 'Add cursor below', 'Ctrl+Alt+↓'],
  ['editor:select-next-occurrence', 'Seleccionar la siguiente aparición', 'Select next occurrence', 'Ctrl+Mayús+D'],
  ['editor:select-all-occurrences', 'Seleccionar todas las apariciones', 'Select all occurrences', 'Ctrl+Mayús+L'],
  ['editor:toggle-fold', 'Plegar o desplegar aquí', 'Fold or unfold here'],
  ['editor:fold-all', 'Plegar todo', 'Fold all', 'Ctrl+Alt+Mayús+['],
  ['editor:unfold-all', 'Desplegar todo', 'Unfold all', 'Ctrl+Alt+Mayús+]'],
  ['editor:fold-more', 'Plegar un nivel más', 'Fold one level more'],
  ['editor:fold-less', 'Plegar un nivel menos', 'Fold one level less'],
  ['editor:open-search', 'Buscar', 'Find', 'Ctrl+F'],
  ['editor:open-search-replace', 'Buscar y reemplazar', 'Find and replace', 'Ctrl+H'],
  ['editor:table-row-before', 'Tabla: añadir fila encima', 'Table: add row above'],
  ['editor:table-row-after', 'Tabla: añadir fila debajo', 'Table: add row below'],
  ['editor:table-row-up', 'Tabla: subir fila', 'Table: move row up'],
  ['editor:table-row-down', 'Tabla: bajar fila', 'Table: move row down'],
  ['editor:table-row-copy', 'Tabla: duplicar fila', 'Table: duplicate row'],
  ['editor:table-row-delete', 'Tabla: borrar fila', 'Table: delete row'],
  ['editor:table-col-before', 'Tabla: añadir columna a la izquierda', 'Table: add column to the left'],
  ['editor:table-col-after', 'Tabla: añadir columna a la derecha', 'Table: add column to the right'],
  ['editor:table-col-left', 'Tabla: mover columna a la izquierda', 'Table: move column left'],
  ['editor:table-col-right', 'Tabla: mover columna a la derecha', 'Table: move column right'],
  ['editor:table-col-copy', 'Tabla: duplicar columna', 'Table: duplicate column'],
  ['editor:table-col-delete', 'Tabla: borrar columna', 'Table: delete column'],
  ['editor:table-col-align-left', 'Tabla: alinear columna a la izquierda', 'Table: align column left'],
  ['editor:table-col-align-center', 'Tabla: centrar columna', 'Table: center column'],
  ['editor:table-col-align-right', 'Tabla: alinear columna a la derecha', 'Table: align column right'],
  ['editor:table-sort-asc', 'Tabla: ordenar de la A a la Z', 'Table: sort A to Z'],
  ['editor:table-sort-desc', 'Tabla: ordenar de la Z a la A', 'Table: sort Z to A'],
  ['editor:follow-link', 'Seguir el enlace del cursor', 'Follow link under cursor', 'Alt+Enter'],
  ['editor:open-link-in-new-leaf', 'Abrir el enlace del cursor en otra pestaña', 'Open link under cursor in new tab', 'Ctrl+Enter'],
  ['editor:open-link-in-new-split', 'Abrir el enlace del cursor a la derecha', 'Open link under cursor to the right', 'Ctrl+Alt+Enter'],
  ['editor:rename-heading', 'Renombrar el encabezado del cursor…', 'Rename this heading…'],
  ['editor:context-menu', 'Abrir el menú contextual', 'Show context menu', 'Mayús+F10'],
  ['editor:focus', 'Ir al texto', 'Focus on editor'],
  ['editor:toggle-source', 'Alternar vista en vivo y código', 'Toggle live view and source'],
  ['editor:toggle-fold-properties', 'Plegar o desplegar las propiedades', 'Fold or unfold properties'],
  ['editor:toggle-spellcheck', 'Alternar ortografía', 'Toggle spellcheck'],
  ['editor:toggle-line-numbers', 'Alternar números de línea', 'Toggle line numbers'],
  ['editor:toggle-readable-line-length', 'Alternar ancho legible', 'Toggle readable line length'],
] as const

/** Id de cualquier comando de `editor.runCommand`. */
export type EditorCommand = PureCommandId | (typeof LIST)[number][0]

/** Todos los comandos con su nombre en un idioma (`en` si no se dice). */
export function editorCommands(locale: Locale = 'en'): Array<EditorCommandInfo & { id: EditorCommand }> {
  return LIST.map(([id, spanish, english, shortcut]: readonly [EditorCommand, string, string, string?]) => ({
    id,
    name: locale === 'es' ? spanish : english,
    ...(shortcut && { shortcut: locale === 'es' ? shortcut : shortcut.replace('Mayús', 'Shift') }),
  }))
}
