import type { RenderHooks } from '../../render-hooks.js'
import { htmlPageBlocks } from '../html/index.js'
import type { VisualBlockFeature } from './types.js'

const DEFAULT_LANGUAGES = ['mermaid', 'html'] as const

/** Los bloques que dibuja la app con sus ganchos: fórmulas, diagramas y HTML. */
export function hostVisualBlocks(hooks: RenderHooks | undefined): VisualBlockFeature[] {
  const features: VisualBlockFeature[] = []
  const add = (id: string, draw: (surface: HTMLElement, content: string, source: string) => unknown) => features.push({
    id,
    minHeight: 0,
    plain: true,
    async mount({ surface, source }) {
      const content = source.bodyLines.join('\n')
      const full = id === 'html' ? content : [source.openLine, ...source.bodyLines, source.closeLine].join('\n')
      const cleanup = await draw(surface, content, full)
      return typeof cleanup === 'function' ? { destroy: cleanup as () => void } : undefined
    },
  })
  const { renderMath, renderBlock, htmlPages } = hooks ?? {}
  if (htmlPages) features.push(htmlPageBlocks(htmlPages))
  if (renderMath) {
    add('math', (surface, content, source) => {
      // El contenido puede empezar o acabar en las propias líneas de los `$$`.
      const tex = source.trim().replace(/^\$\$/, '').replace(/\$\$\s*$/, '')
      return renderMath(surface, tex.trim() || content, true)
    })
  }
  if (renderBlock) {
    for (const language of hooks?.blockLanguages ?? DEFAULT_LANGUAGES) {
      add(language, (surface, content, source) => renderBlock(surface, { language, content, source }))
    }
  }
  return features
}
