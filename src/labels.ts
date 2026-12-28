// =============================================================================
// Todos los textos que enseña el motor, en español y en inglés.
//
// La app elige idioma con `locale` y, si quiere, cambia textos sueltos con
// `labels`. Cada control recibe solo su sección.
// =============================================================================

import { DEFAULT_COMPLETION_LABELS, type CompletionLabels } from './features/completion/index.js'
import { DEFAULT_CONTEXT_MENU_LABELS, type ContextMenuLabels } from './features/context-menu/build.js'
import { DEFAULT_SEARCH_LABELS, type SearchLabels } from './features/search/index.js'
import { DEFAULT_SPELLING_LABELS, type SpellingLabels } from './features/spelling/index.js'
import { DEFAULT_IMAGE_LABELS, type ImageLabels } from './features/images/labels.js'
import { DEFAULT_TABLE_LABELS, type TableLabels } from './features/tables/labels.js'
import { DEFAULT_RENDER_LABELS, type RenderLabels } from './render-hooks.js'
import { DEFAULT_TOOLBAR_LABELS, type ToolbarLabels } from './toolbar-labels.js'

export type Locale = 'en' | 'es'

export interface GeneralLabels {
  /** Nombre del área de texto para lectores de pantalla. */
  editor: string
  placeholder: string
  /** El campo con el nombre de la nota. */
  title: string
  /** Título de un desplegable o un aviso nuevos. */
  blockTitle: string
  /** Texto de un aviso nuevo. */
  blockContent: string
}

export interface EditorLabels {
  general: GeneralLabels
  completion: CompletionLabels
  contextMenu: ContextMenuLabels
  images: ImageLabels
  render: RenderLabels
  search: SearchLabels
  spelling: SpellingLabels
  tables: TableLabels
  toolbar: ToolbarLabels
}

export type PartialLabels = { [Section in keyof EditorLabels]?: Partial<EditorLabels[Section]> }

const EN: EditorLabels = {
  general: {
    editor: 'Markdown editor',
    placeholder: 'Start typing markdown…',
    title: 'Note title',
    blockTitle: 'Title',
    blockContent: 'Contents',
  },
  completion: DEFAULT_COMPLETION_LABELS,
  contextMenu: DEFAULT_CONTEXT_MENU_LABELS,
  images: DEFAULT_IMAGE_LABELS,
  render: DEFAULT_RENDER_LABELS,
  search: DEFAULT_SEARCH_LABELS,
  spelling: DEFAULT_SPELLING_LABELS,
  tables: DEFAULT_TABLE_LABELS,
  toolbar: DEFAULT_TOOLBAR_LABELS,
}

const ES: EditorLabels = {
  general: {
    editor: 'Editor de Markdown',
    placeholder: 'Escribe en Markdown…',
    title: 'Título de la nota',
    blockTitle: 'Título',
    blockContent: 'Contenido',
  },
  completion: {
    heading1: 'Encabezado 1',
    heading2: 'Encabezado 2',
    heading3: 'Encabezado 3',
    bulletList: 'Lista',
    numberedList: 'Lista numerada',
    task: 'Tarea',
    quote: 'Cita',
    codeBlock: 'Bloque de código',
    table: 'Tabla',
    separator: 'Separador',
    callout: 'Aviso',
    footnote: 'Nota al pie',
    formula: 'Fórmula',
    colorNone: 'Normal',
    red: 'Rojo',
    orange: 'Naranja',
    yellow: 'Amarillo',
    green: 'Verde',
    blue: 'Azul',
    purple: 'Morado',
  },
  contextMenu: {
    noSuggestions: 'Sin sugerencias',
    addToDictionary: 'Añadir al diccionario',
    open: 'Abrir',
    openInNewTab: 'Abrir en pestaña nueva',
    openToTheRight: 'Abrir a la derecha',
    createNote: 'Crear esta nota',
    openInBrowser: 'Abrir en el navegador',
    copyUrl: 'Copiar URL',
    editLink: 'Editar enlace',
    renameFile: 'Renombrar archivo…',
    editTag: 'Editar etiqueta',
    renameBlock: 'Renombrar id de bloque…',
    search: 'Buscar «{text}»',
    extractSelection: 'Extraer la selección a otra nota…',
    renameHeading: 'Renombrar encabezado…',
    extractHeading: 'Extraer este encabezado a otra nota…',
    deleteFootnote: 'Borrar la referencia y su nota al pie',
    addLink: 'Añadir enlace',
    addExternalLink: 'Añadir enlace externo',
    format: 'Formato',
    bold: 'Negrita',
    italic: 'Cursiva',
    underline: 'Subrayado',
    strikethrough: 'Tachado',
    highlight: 'Resaltado',
    colorNone: 'Normal',
    red: 'Rojo',
    orange: 'Naranja',
    yellow: 'Amarillo',
    green: 'Verde',
    blue: 'Azul',
    purple: 'Morado',
    code: 'Código',
    math: 'Fórmula',
    comment: 'Comentario',
    clearFormatting: 'Limpiar formato',
    paragraph: 'Párrafo',
    bulletList: 'Lista de viñetas',
    numberedList: 'Lista numerada',
    taskList: 'Lista de tareas',
    noHeading: 'Sin encabezado',
    heading: 'Encabezado {level}',
    blockquote: 'Cita',
    insert: 'Insertar',
    footnote: 'Nota al pie',
    table: 'Tabla',
    callout: 'Aviso',
    horizontalRule: 'Línea horizontal',
    codeBlock: 'Bloque de código',
    mathBlock: 'Bloque de fórmula',
    row: 'Fila',
    rowBefore: 'Añadir fila encima',
    rowAfter: 'Añadir fila debajo',
    rowUp: 'Subir fila',
    rowDown: 'Bajar fila',
    rowCopy: 'Duplicar fila',
    rowDelete: 'Borrar fila',
    column: 'Columna',
    colBefore: 'Añadir columna a la izquierda',
    colAfter: 'Añadir columna a la derecha',
    colLeft: 'Mover a la izquierda',
    colRight: 'Mover a la derecha',
    colCopy: 'Duplicar columna',
    colDelete: 'Borrar columna',
    alignLeft: 'Alinear a la izquierda',
    alignCenter: 'Centrar',
    alignRight: 'Alinear a la derecha',
    sortAsc: 'Ordenar de la A a la Z',
    sortDesc: 'Ordenar de la Z a la A',
    cut: 'Cortar',
    copy: 'Copiar',
    paste: 'Pegar',
    pastePlain: 'Pegar como texto plano',
    selectAll: 'Seleccionar todo',
  },
  images: { close: 'Cerrar', originalSize: 'Tamaño original', pastedImage: 'Imagen pegada', embeddedName: 'imagen' },
  render: {
    copyCode: 'Copiar',
    copied: 'Copiado',
    properties: 'Propiedades',
    editBlock: 'Editar',
    toggleTask: 'Marcar la tarea',
    foldCallout: 'Plegar o desplegar el aviso',
    missingFootnote: 'Nota al pie sin definir',
    missingImage: 'No se encontró la imagen',
    embeddedData: 'Archivo {type} guardado dentro de esta nota ({size})',
    numberLocale: 'es',
    visualBlock: 'Bloque {kind}',
    visualBlockError: 'No se pudo dibujar este bloque.',
    htmlPage: 'Bloque HTML',
    htmlStuck: 'Este bloque HTML dejó de responder y se paró.',
    htmlLeft: 'Este bloque HTML intentó cargar otra página y se paró.',
    htmlRetry: 'Volver a probar',
    htmlNoteBlocked: 'Bloqueaste las páginas HTML de esta nota.',
    htmlUnblock: 'Desbloquear',
    htmlShow: 'Ver la página',
    htmlFull: 'Pantalla completa',
    htmlFullExit: 'Salir de pantalla completa',
    htmlSaid: 'Mensaje del bloque: {message}',
    htmlError: 'Error en el bloque: {message}.',
    htmlBlocked: 'No se carga de internet: {hosts}. Todo tiene que ir dentro del bloque.',
    chart: 'Gráfico',
    emptyCard: 'Tarjeta vacía',
    markPending: 'Marcar como pendiente',
    markComplete: 'Marcar como hecha',
    citation: 'cita',
    citations: '{n} citas',
  },
  search: {
    find: 'Buscar…',
    replace: 'Reemplazar por…',
    previous: 'Anterior (Mayús+Enter)',
    next: 'Siguiente (Enter)',
    close: 'Cerrar (Escape)',
    caseSensitive: 'Distinguir mayúsculas y minúsculas (Alt+C)',
    wholeWord: 'Solo palabras completas (Alt+W)',
    regex: 'Usar expresión regular (Alt+R)',
    toggleReplace: 'Mostrar u ocultar reemplazar',
    replaceOne: 'Reemplazar',
    replaceAll: 'Reemplazar todas',
    replaceOneTitle: 'Reemplazar esta coincidencia (Enter)',
    replaceAllTitle: 'Reemplazar todas las coincidencias (Ctrl+Enter)',
    noResults: 'Sin resultados',
    invalidRegex: 'Expresión no válida',
    count: '{current} de {total}',
  },
  spelling: { addToDictionary: 'Añadir al diccionario', noSuggestions: 'Sin sugerencias' },
  tables: {
    toolbar: 'Editar la tabla',
    header: 'Cabecera',
    row: 'Fila {n}',
    column: 'Columna {n}',
    selectHeader: 'Seleccionar la cabecera',
    selectRow: 'Seleccionar la fila {n}',
    selectColumn: 'Seleccionar la columna {n}',
    selectTable: 'Seleccionar toda la tabla',
    all: 'Todo',
    selection: 'Selección de la tabla',
    rows: 'Fila',
    columns: 'Col.',
    align: 'Alinear',
    border: 'Borde',
    insertRowAbove: 'Añadir fila encima',
    insertRowBelow: 'Añadir fila debajo',
    deleteRow: 'Borrar la fila',
    insertColumnBefore: 'Añadir columna a la izquierda',
    insertColumnAfter: 'Añadir columna a la derecha',
    deleteColumn: 'Borrar la columna',
    alignLeft: 'Alinear a la izquierda',
    alignCenter: 'Centrar',
    alignRight: 'Alinear a la derecha',
    alignJustify: 'Justificar',
    sortAsc: 'Ordenar de la A a la Z',
    sortDesc: 'Ordenar de la Z a la A',
    borderStyle: 'Estilo de borde de la tabla',
    borderBox: 'Líneas',
    borderDouble: 'Línea doble',
    copy: 'Copiar',
    copyTitle: 'Copiar la tabla para pegarla en cualquier sitio',
    copyCode: 'Copiar código',
    copyCodeTitle: 'Copiar la tabla como bloque de código Markdown',
    dragRow: 'Arrastra para mover la fila',
    dragColumn: 'Arrastra para mover la columna',
    addRow: 'Añadir fila',
    addColumn: 'Añadir columna',
    actions: 'Acciones de la tabla',
  },
  toolbar: {
    toolbar: 'Barra de formato',
    more: 'Más',
    history: 'Historial',
    headings: 'Encabezados',
    inline: 'Formato del texto',
    insert: 'Insertar',
    lists: 'Listas',
    blocks: 'Bloques',
    advanced: 'Avanzado',
    undo: 'Deshacer',
    redo: 'Rehacer',
    heading: 'Encabezado',
    normalText: 'Texto normal',
    bold: 'Negrita',
    italic: 'Cursiva',
    underline: 'Subrayado',
    strikethrough: 'Tachado',
    highlight: 'Resaltado',
    'code-inline': 'Código',
    link: 'Enlace',
    image: 'Imagen',
    table: 'Tabla',
    hr: 'Línea horizontal',
    ul: 'Lista de viñetas',
    ol: 'Lista numerada',
    task: 'Lista de tareas',
    blockquote: 'Cita',
    'code-block': 'Bloque de código',
    details: 'Desplegable',
    superscript: 'Superíndice',
    subscript: 'Subíndice',
    math: 'Fórmula',
    footnote: 'Nota al pie',
    text: 'texto',
    expression: 'expresión',
  },
}

const LOCALES: Readonly<Record<Locale, EditorLabels>> = { en: EN, es: ES }

/** Los textos de un idioma (`en` si no se dice), con los cambios de la app encima. */
export function labelsFor(locale: Locale = 'en', overrides: PartialLabels = {}): EditorLabels {
  const base = LOCALES[locale] ?? EN
  const merged = { ...base }
  for (const section of Object.keys(overrides) as Array<keyof EditorLabels>) {
    Object.assign(merged, { [section]: { ...base[section], ...overrides[section] } })
  }
  return merged
}
