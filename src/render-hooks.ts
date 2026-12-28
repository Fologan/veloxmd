// =============================================================================
// Lo que pone la app para dibujar lo que el editor no puede saber por sí solo:
// dónde está una imagen de la bóveda, cómo se compone una fórmula, qué nota va
// incrustada. Sin ellos, el editor enseña el Markdown.
// =============================================================================

import type { HtmlPageOptions } from './features/html/index.js'
import type { LiveReferenceMeta } from './types.js'

/** Lo que devuelve un dibujo para limpiar al quitarse, si le hace falta. */
export type RenderCleanup = void | (() => void)

export interface RenderedBlock {
  /** Lenguaje de la valla (`mermaid`, `dataview`…), `html` o `math`. */
  language: string
  /** El contenido, sin las vallas. */
  content: string
  /** El Markdown completo del bloque. */
  source: string
}

export interface RenderHooks {
  /** URL para el `<img>` de una imagen (`![[foto.png]]`, `![](img/foto.png)`); `null` si no existe. */
  imageUrl?(target: string): string | null | Promise<string | null>
  /** Dibuja `tex` dentro de `holder`. `display`: en bloque (`$$`). */
  renderMath?(holder: HTMLElement, tex: string, display: boolean): RenderCleanup | Promise<unknown>
  /** Dibuja lo incrustado con `![[…]]` (una nota, un audio, un PDF…). `false` si no sabe: se ve como enlace. */
  renderEmbed?(holder: HTMLElement, reference: LiveReferenceMeta): RenderCleanup | false | Promise<unknown>
  /** Dibuja un bloque con valla de los `blockLanguages`, o uno de HTML. */
  renderBlock?(holder: HTMLElement, block: RenderedBlock): RenderCleanup | Promise<unknown>
  /**
   * Dibuja los bloques ```html como páginas, con su CSS y su JavaScript, cada
   * una aislada: sin internet y sin acceso a la nota ni a la app. Solo corren al
   * leer la nota: al editarla, cada bloque es una tarjeta con su título. Un
   * bloque ```html código se queda como código.
   */
  htmlPages?: HtmlPageOptions
  /** Lenguajes que dibuja `renderBlock`. Por defecto, `mermaid` y `html`. */
  blockLanguages?: readonly string[]
}

export interface RenderLabels {
  copyCode: string
  copied: string
  properties: string
  editBlock: string
  toggleTask: string
  foldCallout: string
  missingFootnote: string
  missingImage: string
  /** Los datos de un archivo que van dentro de la nota: `{type}` es su tipo y `{size}` lo que pesa. */
  embeddedData: string
  /** Idioma con el que se escriben las cifras (`es`: `1,2 MB`). */
  numberLocale: string
  /** Bloque dibujado, para lectores de pantalla: `{kind}` es su lenguaje. */
  visualBlock: string
  visualBlockError: string
  /** Un bloque ```html dibujado, para lectores de pantalla. */
  htmlPage: string
  /** Se paró porque no respondía. */
  htmlStuck: string
  /** Se paró porque intentó cargar otra página. */
  htmlLeft: string
  htmlRetry: string
  /** Alguien bloqueó las páginas de la nota. */
  htmlNoteBlocked: string
  htmlUnblock: string
  /** Lleva a verla en marcha, desde el modo de edición. */
  htmlShow: string
  /** Agranda la página hasta llenar la pantalla. */
  htmlFull: string
  htmlFullExit: string
  /** Lo que dijo con `alert`, que aquí no abre una ventana. */
  htmlSaid: string
  /** Su código falló: `{message}` es el error. */
  htmlError: string
  /** Pidió algo de internet, que no se le da: `{hosts}` son los sitios. */
  htmlBlocked: string
  chart: string
  emptyCard: string
  markPending: string
  markComplete: string
  citation: string
  citations: string
}

export const DEFAULT_RENDER_LABELS: RenderLabels = {
  copyCode: 'Copy',
  copied: 'Copied',
  properties: 'Properties',
  editBlock: 'Edit',
  toggleTask: 'Toggle task',
  foldCallout: 'Fold or unfold the callout',
  missingFootnote: 'Undefined footnote',
  missingImage: 'Image not found',
  embeddedData: '{type} file stored inside this note ({size})',
  numberLocale: 'en',
  visualBlock: '{kind} block',
  visualBlockError: 'This block could not be drawn.',
  htmlPage: 'HTML block',
  htmlStuck: 'This HTML block stopped responding and was turned off.',
  htmlLeft: 'This HTML block tried to load another page and was turned off.',
  htmlRetry: 'Try again',
  htmlNoteBlocked: 'You blocked the HTML pages in this note.',
  htmlUnblock: 'Unblock',
  htmlShow: 'View page',
  htmlFull: 'Full screen',
  htmlFullExit: 'Exit full screen',
  htmlSaid: 'Message from the block: {message}',
  htmlError: 'Error in the block: {message}.',
  htmlBlocked: 'Not loaded from the internet: {hosts}. Everything must be inside the block.',
  chart: 'Chart',
  emptyCard: 'Empty card',
  markPending: 'Mark pending',
  markComplete: 'Mark complete',
  citation: 'source',
  citations: '{n} sources',
}
