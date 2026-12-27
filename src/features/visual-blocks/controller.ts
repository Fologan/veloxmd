import { docOf, selectionOf, winOf } from '../../dom-env.js'
import { boardFeature } from '../board/index.js'
import { chartFeature } from '../chart/index.js'
import { languageName } from '../code/index.js'
import { drawsAsPage, HTML_PAGE } from '../html/index.js'
import { DEFAULT_RENDER_LABELS, type RenderLabels } from '../../render-hooks.js'
import type { LiveLine } from '../../types.js'
import type {
  VisualBlockCommit,
  VisualBlockFeature,
  VisualBlockMode,
  VisualBlockMountHandle,
  VisualBlockSource,
} from './types.js'

const OPEN_FENCE = /^(\s*)```([a-z][\w-]*)(?:\s+(.*?))?\s*$/i
const CLOSE_FENCE = /^\s*```\s*$/

type MountedVisualBlock = {
  cancelled: boolean
  feature: VisualBlockFeature
  handle: VisualBlockMountHandle | null
  host: HTMLElement
  signature: string
  source: VisualBlockSource
  sourceContents: DocumentFragment[]
  sourceElements: HTMLElement[]
  sourcePlaceholders: Array<Comment | null>
  wrapper: HTMLElement
}

type Features = ReadonlyMap<string, VisualBlockFeature>

const FEATURES: Features = new Map<string, VisualBlockFeature>(
  [boardFeature, chartFeature].map(feature => [feature.id, feature]),
)

/** Los bloques que se dibujan, a partir de lo que ya sabe el analizador. */
function drawnBlocks(parsed: readonly LiveLine[], features: Features): VisualBlockSource[] {
  const blocks: VisualBlockSource[] = []
  for (let start = 0; start < parsed.length; start += 1) {
    const { blockType, lang } = parsed[start]
    if (blockType !== 'code-block-open' && blockType !== 'html-block') continue
    const html = blockType === 'html-block'
    let end = start
    if (html) while (parsed[end + 1]?.blockType === 'html-block') end += 1
    else while (end < parsed.length && parsed[end].blockType !== 'code-block-close') end += 1
    if (end >= parsed.length) break
    // Un ```html es una página si se dibujan; el HTML suelto en la nota, no.
    const page = !html && features.has(HTML_PAGE) && drawsAsPage(lang ?? '')
    const id = html ? 'html' : lang === 'math' ? 'math' : page ? HTML_PAGE : languageName(lang)
    if (features.has(id)) {
      const raws = parsed.slice(start, end + 1).map(line => line.raw)
      blocks.push({
        id,
        startLine: start,
        endLine: end,
        openLine: raws[0],
        bodyLines: html ? raws : raws.slice(1, -1),
        closeLine: raws[raws.length - 1],
        info: html ? '' : (lang ?? '').slice(id.length).trim(),
      })
    }
    start = end
  }
  return blocks
}

function findVisualBlocks(lines: string[]): VisualBlockSource[] {
  const blocks: VisualBlockSource[] = []

  for (let start = 0; start < lines.length; start += 1) {
    const opening = lines[start].match(OPEN_FENCE)
    if (!opening) continue

    const id = opening[2].toLowerCase()
    if (!FEATURES.has(id)) continue

    let end = start + 1
    while (end < lines.length && !CLOSE_FENCE.test(lines[end])) end += 1
    if (end >= lines.length) continue

    blocks.push({
      id,
      startLine: start,
      endLine: end,
      openLine: lines[start],
      bodyLines: lines.slice(start + 1, end),
      closeLine: lines[end],
      info: opening[3]?.trim() || '',
    })
    start = end
  }

  return blocks
}

function placeholderText(line: number): string {
  return `veloxmd-visual-line:${line}`
}

function blockSignature(source: VisualBlockSource) {
  return [source.openLine, ...source.bodyLines, source.closeLine].join('\n')
}

function renderMountError(surface: HTMLElement, error: unknown, fallback: string) {
  surface.replaceChildren()
  const message = document.createElement('p')
  message.className = 'veloxmd-visual-error'
  message.textContent = error instanceof Error ? error.message : fallback
  surface.appendChild(message)
}

export interface VisualBlockOptions {
  /** Bloques que dibuja la app, además de los propios. */
  features?: readonly VisualBlockFeature[]
  labels?: RenderLabels
}

export class VisualBlockController {
  private entries = new Map<number, MountedVisualBlock>()
  private readonly features: Features
  private readonly labels: RenderLabels

  constructor(options: VisualBlockOptions = {}) {
    this.features = options.features?.length
      ? new Map([...FEATURES, ...options.features.map(feature => [feature.id, feature] as const)])
      : FEATURES
    this.labels = options.labels ?? DEFAULT_RENDER_LABELS
  }

  sync(
    root: HTMLElement,
    lines: string[],
    mode: VisualBlockMode,
    commit: VisualBlockCommit,
    /** Elemento de una línea, aunque ahora esté fuera del DOM (tapada por su bloque). */
    elementOf: (line: number) => HTMLElement | null = line => root.querySelector<HTMLElement>(`[data-line="${line}"]`),
    parsed?: readonly LiveLine[],
  ): void {
    const sources = parsed ? drawnBlocks(parsed, this.features) : findVisualBlocks(lines)
    const nextStarts = new Set(sources.map(source => source.startLine))

    for (const [start, entry] of this.entries) {
      if (!nextStarts.has(start) || !entry.host.isConnected) {
        this.destroyEntry(entry)
        this.entries.delete(start)
      }
    }

    for (const source of sources) {
      const feature = this.features.get(source.id)
      if (!feature) continue

      const sourceElements: HTMLElement[] = []
      for (let line = source.startLine; line <= source.endLine; line += 1) {
        const element = elementOf(line)
        if (element) sourceElements.push(element)
      }
      if (sourceElements.length !== source.endLine - source.startLine + 1) continue

      const focused = mode === 'hybrid' && sourceElements.some(element => element.classList.contains('focused'))
      const signature = blockSignature(source)
      const current = this.entries.get(source.startLine)

      if (focused) {
        if (current) {
          this.destroyEntry(current)
          this.entries.delete(source.startLine)
        }
        continue
      }

      if (
        current &&
        current.signature === signature &&
        current.host === sourceElements[0] &&
        current.wrapper.isConnected
      ) {
        continue
      }

      if (current) this.destroyEntry(current)
      const entry = this.mountEntry(root, source, sourceElements, feature, mode, commit)
      this.entries.set(source.startLine, entry)
    }
  }

  /** ¿La línea está tapada por un bloque dibujado? */
  covers(line: number): boolean {
    return this.entryAt(line) !== null
  }

  /** Quita el dibujo de los bloques que tocan `[start, end)` y devuelve sus líneas al texto. */
  release(start: number, end: number): void {
    for (const [key, entry] of this.entries) {
      if (entry.source.startLine >= end || entry.source.endLine < start) continue
      this.destroyEntry(entry)
      this.entries.delete(key)
    }
  }

  /** Los bloques a partir de la línea `from` se movieron `shift` líneas. */
  shift(from: number, shift: number): void {
    if (shift === 0 || this.entries.size === 0) return
    const next = new Map<number, MountedVisualBlock>()
    for (const [start, entry] of this.entries) {
      if (start < from) {
        next.set(start, entry)
        continue
      }
      entry.source.startLine += shift
      entry.source.endLine += shift
      entry.wrapper.dataset.startLine = String(entry.source.startLine)
      entry.sourcePlaceholders.forEach((placeholder, index) => {
        if (placeholder) placeholder.data = placeholderText(entry.source.startLine + index)
      })
      next.set(entry.source.startLine, entry)
    }
    this.entries = next
  }

  private entryAt(line: number): MountedVisualBlock | null {
    for (const entry of this.entries.values()) {
      if (line >= entry.source.startLine && line <= entry.source.endLine) return entry
    }
    return null
  }

  destroy(): void {
    for (const entry of this.entries.values()) this.destroyEntry(entry)
    this.entries.clear()
  }

  private mountEntry(
    root: HTMLElement,
    source: VisualBlockSource,
    sourceElements: HTMLElement[],
    feature: VisualBlockFeature,
    mode: VisualBlockMode,
    commit: VisualBlockCommit,
  ): MountedVisualBlock {
    const host = sourceElements[0]
    host.classList.add('veloxmd-visual-host')
    host.style.setProperty('--veloxmd-visual-min-height', `${feature.minHeight}px`)
    for (const element of sourceElements) element.classList.add('veloxmd-visual-source-hidden')

    const sourceContents = sourceElements.map(element => {
      const content = document.createDocumentFragment()
      while (element.firstChild) content.appendChild(element.firstChild)
      return content
    })
    const sourcePlaceholders = sourceElements.map((element, index) => {
      if (index === 0) return null
      const placeholder = document.createComment(placeholderText(source.startLine + index))
      element.replaceWith(placeholder)
      return placeholder
    })

    const wrapper = document.createElement('section')
    wrapper.className = `veloxmd-visual-block veloxmd-${feature.id}-block${feature.plain ? ' veloxmd-visual-plain' : ''}`
    host.classList.toggle('veloxmd-visual-plain-host', feature.plain === true)
    wrapper.contentEditable = 'false'
    wrapper.dataset.visualBlock = feature.id
    wrapper.dataset.startLine = String(source.startLine)
    wrapper.dataset.visualState = 'loading'
    wrapper.setAttribute('aria-label', this.labels.visualBlock.replace('{kind}', feature.id))

    if (mode === 'hybrid') {
      const controls = document.createElement('div')
      controls.className = 'veloxmd-visual-controls'
      const editSource = document.createElement('button')
      editSource.type = 'button'
      editSource.className = 'veloxmd-visual-source-button'
      editSource.textContent = feature.plain ? '</>' : this.labels.editBlock
      editSource.title = this.labels.editBlock
      editSource.setAttribute('aria-label', this.labels.editBlock)
      // Sin esto, pulsarlo se lleva el cursor, el bloque se abre a mitad del clic y el foco se pierde.
      editSource.addEventListener('mousedown', event => event.preventDefault())
      editSource.addEventListener('click', () => this.revealSource(root, source.startLine))
      controls.appendChild(editSource)
      wrapper.appendChild(controls)
      if (feature.plain) {
        // Un clic en el dibujo lo edita, salvo que caiga en algo que ya hace otra cosa.
        wrapper.addEventListener('mousedown', event => {
          if (event.button !== 0 || (event.target as Element).closest('a, button, input, select, textarea, summary, video, audio, iframe')) return
          event.preventDefault()
          this.revealSource(root, source.startLine)
        })
      }
    }

    const surface = document.createElement('div')
    surface.className = 'veloxmd-visual-surface'
    wrapper.appendChild(surface)
    host.appendChild(wrapper)

    const entry: MountedVisualBlock = {
      cancelled: false,
      feature,
      handle: null,
      host,
      signature: blockSignature(source),
      source,
      sourceContents,
      sourceElements,
      sourcePlaceholders,
      wrapper,
    }

    const mount = () => feature.mount({
      surface,
      source,
      mode,
      labels: this.labels,
      commit: bodyLines => {
        if (entry.cancelled) return
        commit(source.startLine, source.endLine + 1, [source.openLine, ...bodyLines, source.closeLine])
      },
    })

    try {
      Promise.resolve(mount())
        .then(handle => {
          wrapper.dataset.visualState = 'ready'
          if (!handle) return
          if (entry.cancelled) handle.destroy()
          else entry.handle = handle
        })
        .catch(error => {
          if (!entry.cancelled) {
            wrapper.dataset.visualState = 'error'
            renderMountError(surface, error, this.labels.visualBlockError)
          }
        })
    } catch (error) {
      wrapper.dataset.visualState = 'error'
      renderMountError(surface, error, this.labels.visualBlockError)
    }

    return entry
  }

  private revealSource(root: HTMLElement, startLine: number) {
    const entry = this.entries.get(startLine)
    if (!entry) return
    this.destroyEntry(entry)
    this.entries.delete(startLine)

    const targetLine = Math.min(entry.source.endLine, entry.source.startLine + 1)
    const target = root.querySelector<HTMLElement>(`[data-line="${targetLine}"]`)
    if (!target) return

    winOf(root).requestAnimationFrame(() => {
      root.focus({ preventScroll: true })
      const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT)
      const textNode = walker.nextNode()
      if (!textNode) return
      const range = docOf(textNode).createRange()
      range.setStart(textNode, 0)
      range.collapse(true)
      const selection = selectionOf(root)
      selection?.removeAllRanges()
      selection?.addRange(range)
    })
  }

  private destroyEntry(entry: MountedVisualBlock) {
    entry.cancelled = true
    entry.handle?.destroy()
    entry.wrapper.remove()
    entry.host.classList.remove('veloxmd-visual-host', 'veloxmd-visual-plain-host')
    entry.host.style.removeProperty('--veloxmd-visual-min-height')
    entry.sourceElements.forEach((element, index) => {
      const placeholder = entry.sourcePlaceholders[index]
      if (placeholder?.parentNode) placeholder.replaceWith(element)
      element.classList.remove('veloxmd-visual-source-hidden')
      const content = entry.sourceContents[index]
      if (content) element.appendChild(content)
    })
  }
}
