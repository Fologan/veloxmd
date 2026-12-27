// =============================================================================
// LiveViewer — la nota dibujada, sin edición: lo mismo que ve `hybrid` en las
// líneas sin cursor.
// =============================================================================

import type { LiveLine } from './types.js'
import { parseLiveDocumentPlus } from './parse-block-plus.js'
import { appendInline, renderLineElementPlus, type RenderPlusOptions } from './render-plus.js'
import { FootnoteRefs } from './features/footnotes/index.js'
import { labelsFor, type Locale, type PartialLabels } from './labels.js'
import type { RenderHooks } from './render-hooks.js'
import { CalloutFolds } from './features/callouts/index.js'
import { renderStaticTableBlockAt } from './features/tables/index.js'
import { toggleTaskLine } from './features/tasks/index.js'
import { hostVisualBlocks, VisualBlockController } from './features/visual-blocks/index.js'
import { ViewPool } from './view-pool.js'

export type ViewerOptions = {
  parser?: (lines: string[]) => LiveLine[]
  /** Con él, las casillas y los tableros se pueden usar; recibe el Markdown que queda. */
  onChange?: (text: string) => void
  /** Lo que dibuja la app: imágenes, fórmulas, notas incrustadas, diagramas. */
  hooks?: RenderHooks
  /** Idioma de los textos. Por defecto, `en`. */
  locale?: Locale
  labels?: PartialLabels
}

const PROPERTIES_FOLDED = 'live-properties-folded'

export class LiveViewer {
  private root: HTMLDivElement
  private parseDoc: (lines: string[]) => LiveLine[]
  private lines: string[] = ['']
  private parsed: LiveLine[] = []
  private lineEls: Array<HTMLElement | undefined> = []
  private changeCallback: ((text: string) => void) | null = null
  private readonly visualBlocks: VisualBlockController
  private readonly callouts = new CalloutFolds()
  private readonly footnotes: FootnoteRefs
  private readonly views = new ViewPool()
  private readonly renderOptions: RenderPlusOptions

  constructor(
    container: HTMLElement,
    parserOrOptions?: ((lines: string[]) => LiveLine[]) | ViewerOptions,
  ) {
    const options: ViewerOptions = typeof parserOrOptions === 'function' ? { parser: parserOrOptions } : parserOrOptions ?? {}
    this.root = document.createElement('div')
    this.root.className = 'live-editor live-static'
    container.appendChild(this.root)
    this.parseDoc = options.parser ?? parseLiveDocumentPlus
    this.changeCallback = options.onChange ?? null
    const labels = labelsFor(options.locale, options.labels).render
    this.footnotes = new FootnoteRefs(labels.missingFootnote)
    this.renderOptions = { mode: 'static', hooks: options.hooks, labels, reuseView: this.views.take }
    this.visualBlocks = new VisualBlockController({ features: hostVisualBlocks(options.hooks), labels })
    this.root.addEventListener('click', this.onClick)
  }

  setValue(text: string): void {
    this.lines = text.replace(/\r\n?/g, '\n').split('\n')
    this.callouts.reset()
    this.render()
  }

  getValue(): string {
    return this.lines.join('\n')
  }

  /** Vuelve a pedir a la app lo que dibuja: algo cambió fuera de este texto. */
  refreshViews(): void {
    this.views.collect(this.root)
    this.views.dispose()
    this.render()
  }

  private onClick = (event: MouseEvent): void => {
    if (!(event.target instanceof Element)) return
    const target = event.target.closest<HTMLElement>('.live-checkbox, .live-callout-title, .live-properties-heading')
    const lineEl = target?.closest<HTMLElement>('.live-line')
    if (!target || !lineEl) return
    const line = Number(lineEl.dataset.line)
    if (target.classList.contains('live-checkbox')) {
      const next = this.changeCallback ? toggleTaskLine(this.parsed[line]) : null
      if (next !== null) this.replace(line, line + 1, [next])
    } else if (target.classList.contains('live-properties-heading')) {
      this.root.classList.toggle(PROPERTIES_FOLDED)
    } else if (!event.target.closest('a, button, .live-reference, .live-link-text, .live-autolink') && this.callouts.toggle(line)) {
      this.callouts.paint(this.lineEls)
    }
  }

  private replace(start: number, end: number, replacement: string[]): void {
    this.lines = [...this.lines.slice(0, start), ...replacement, ...this.lines.slice(end)]
    this.render()
    this.changeCallback?.(this.getValue())
  }

  private render(): void {
    this.visualBlocks.destroy()
    this.views.collect(this.root)
    const parsed = this.parseDoc(this.lines)
    this.parsed = parsed
    this.lineEls = []
    const frag = document.createDocumentFragment()

    const details: HTMLDetailsElement[] = []
    const container = () => details[details.length - 1] ?? frag

    for (let i = 0; i < parsed.length; i++) {
      const line = parsed[i]

      const tableBlock = renderStaticTableBlockAt(parsed, i, this.renderOptions)
      if (tableBlock) {
        container().appendChild(tableBlock.element)
        i = tableBlock.end - 1
        continue
      }

      if (line.blockType === 'details-open') {
        const element = document.createElement('details')
        element.className = 'live-viewer-details'
        container().appendChild(element)
        details.push(element)
        continue
      }
      if (line.blockType === 'details-summary' && details.length) {
        const summary = document.createElement('summary')
        summary.className = 'live-viewer-summary'
        appendInline(summary, line.segments.filter((segment) => segment.kind !== 'html-tag'), this.renderOptions)
        container().appendChild(summary)
        continue
      }
      if (line.blockType === 'details-close' && details.length) {
        details.pop()
        continue
      }

      const el = renderLineElementPlus(line, i, this.renderOptions)
      this.lineEls[i] = el
      container().appendChild(el)
    }

    this.root.innerHTML = ''
    this.root.appendChild(frag)
    this.views.dispose()
    this.callouts.update(parsed, this.lineEls)
    this.footnotes.update(this.root, parsed)
    this.visualBlocks.sync(
      this.root,
      this.lines,
      'static',
      (start, end, replacement) => this.replace(start, end, replacement),
      (line) => this.lineEls[line] ?? null,
      parsed,
    )
  }

  destroy(): void {
    this.visualBlocks.destroy()
    this.views.collect(this.root)
    this.views.dispose()
    this.root.remove()
  }
}
