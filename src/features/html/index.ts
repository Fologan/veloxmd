import type { VisualBlockFeature } from '../visual-blocks/types.js'
import { HtmlBlock, type HtmlPageOptions } from './blocks.js'
import { htmlPageCard } from './card.js'

/** Nombre con el que los bloques visuales conocen a un ```html que se dibuja. */
export const HTML_PAGE = 'html-page'

/** Dibuja los bloques ```html como páginas aisladas al leer la nota; al editarla, como una tarjeta. */
export function htmlPageBlocks(options: HtmlPageOptions): VisualBlockFeature {
  return {
    id: HTML_PAGE,
    minHeight: 0,
    plain: true,
    mount({ surface, source, labels, mode }) {
      const code = source.bodyLines.join('\n')
      if (mode === 'hybrid') {
        htmlPageCard(surface, code, labels, options)
        return
      }
      const block = new HtmlBlock(surface, code, labels, options)
      return { destroy: () => block.destroy() }
    },
  }
}

export { awakePages, type HtmlPageOptions } from './blocks.js'
export { drawsAsPage, htmlFences, mapHtmlFences, type HtmlFence } from './fences.js'
export { pagePicture, type PagePictureOptions } from './picture.js'
