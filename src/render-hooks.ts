// =============================================================================
// Lo que pone la app para dibujar lo que el editor no puede saber por sí solo:
// dónde está una imagen de la bóveda, cómo se compone una fórmula, qué nota va
// incrustada. Sin ellos, el editor enseña el Markdown.
// =============================================================================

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
  /** Bloque dibujado, para lectores de pantalla: `{kind}` es su lenguaje. */
  visualBlock: string
  visualBlockError: string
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
  visualBlock: '{kind} block',
  visualBlockError: 'This block could not be drawn.',
  chart: 'Chart',
  emptyCard: 'Empty card',
  markPending: 'Mark pending',
  markComplete: 'Mark complete',
  citation: 'source',
  citations: '{n} sources',
}
