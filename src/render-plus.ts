// =============================================================================
// Extended Renderer — handles plus segment kinds and block types
//
// El texto de la nota está siempre entero en el DOM. Lo dibujado (una imagen,
// una fórmula, el botón de copiar) son adornos `contenteditable="false"` que no
// ocupan ningún carácter: el CSS enseña el adorno o el texto según tenga el
// foco la línea.
// =============================================================================

import type { LiveLine, LiveReferenceMeta, LiveSegment } from './types.js'
import { modelText, setOrnamentText } from './cursor.js'
import { calloutBase, calloutTitle } from './features/callouts/model.js'
import { languageName } from './features/code/index.js'
import { formatBytes, isDataUrl, payloadInfo, payloadName, payloadRanges } from './features/images/embedded.js'
import { isImagePath } from './features/images/size.js'
import { targetStamp } from './reference-definitions.js'
import { tableLineClass, tableSourceLine } from './features/tables/line.js'
import { createBareSegmentNode, createLineElement, wrapMarks } from './render.js'
import { DEFAULT_RENDER_LABELS, type RenderHooks, type RenderLabels } from './render-hooks.js'

export type CitationRenderMode = 'badge' | 'raw'

export interface RenderPlusOptions {
  citationMode?: CitationRenderMode
  /** En `source` no se dibuja nada: solo el texto. */
  mode?: 'source' | 'hybrid' | 'static'
  hooks?: RenderHooks
  labels?: RenderLabels
  /** Un dibujo ya hecho con esta misma clave que se pueda volver a usar. */
  reuseView?: (key: string) => HTMLElement | null
}

const CITATION_START = '\uE200'
const CITATION_END = '\uE201'
const CITATION_SEPARATOR = '\uE202'
const CITATION_PREFIX = `${CITATION_START}cite${CITATION_SEPARATOR}`

/** Segment kinds that map to a simple <span class="..."> */
const SPAN_CLASS: Record<string, string> = {
  'autolink': 'live-autolink',
  'footnote-label': 'live-footnote-label',
  'footnote-inline': 'live-footnote-inline',
  'ref-link-text': 'live-link-text',
  'ref-link-label': 'live-ref-label',
  'link-title': 'live-link-title',
  'html-tag': 'live-html-tag',
  'math-inline': 'live-math',
  'math-display': 'live-math live-math-display',
  'hard-break': 'live-hard-break',
  'image-alt': 'live-image-alt',
  'image-url': 'live-link-url',
  'comment': 'live-comment-text',
  'tag': 'live-tag',
  'block-id': 'live-block-id',
  'callout-type': 'live-callout-type syntax',
  'code-lang': 'live-code-lang',
  'property-key': 'live-property-key',
  'property-value': 'live-property-value',
}

function citationRefs(rawText: string): string[] {
  if (rawText.startsWith(CITATION_PREFIX) && rawText.endsWith(CITATION_END)) {
    return rawText
      .slice(CITATION_PREFIX.length, -CITATION_END.length)
      .split(CITATION_SEPARATOR)
      .map(ref => ref.trim())
      .filter(Boolean)
  }

  return rawText.split(/\s+/).filter(Boolean)
}

function createCitationNode(rawText: string, mode: CitationRenderMode = 'badge', labels: RenderLabels = DEFAULT_RENDER_LABELS): HTMLElement {
  const refs = citationRefs(rawText)
  if (mode === 'raw') {
    const el = document.createElement('span')
    el.className = 'live-citation-source'
    el.textContent = rawText
    if (refs.length > 0) el.title = refs.join(', ')
    return el
  }

  const count = refs.length || 1
  const el = document.createElement('sup')
  el.className = 'live-citation'
  el.contentEditable = 'false'
  el.dataset.raw = rawText
  el.textContent = count === 1 ? labels.citation : labels.citations.replace('{n}', String(count))
  if (refs.length > 0) {
    el.title = refs.join(', ')
  }
  return el
}

function createBareNode(seg: LiveSegment, options: RenderPlusOptions): Node {
  // La etiqueta de `![alt][etiqueta]` sabe a qué imagen apunta, pero se pinta como etiqueta.
  if (seg.reference && seg.kind !== 'ref-link-label') return createBareSegmentNode(seg)
  if (seg.kind === 'citation') return createCitationNode(seg.text, options.citationMode, options.labels)

  const className = SPAN_CLASS[seg.kind]
  if (className) {
    const el = document.createElement('span')
    el.className = className
    el.textContent = seg.text
    if (seg.kind === 'tag') el.dataset.tag = seg.text
    return el
  }

  switch (seg.kind) {
    case 'footnote-ref': {
      const el = document.createElement('sup')
      el.className = 'live-footnote-ref'
      el.dataset.footnote = seg.text
      el.textContent = seg.text
      return el
    }
    case 'task-checkbox': {
      const el = document.createElement('span')
      const checked = seg.text !== ' '
      el.className = checked ? 'live-checkbox live-checked' : 'live-checkbox'
      el.dataset.task = seg.text
      el.textContent = seg.text
      return el
    }
    case 'list-indent': {
      const el = document.createElement('span')
      el.className = 'live-list-indent'
      el.textContent = seg.text
      return el
    }
    case 'list-marker': {
      const el = document.createElement('span')
      el.className = /^[-*+]/.test(seg.text) ? 'live-list-marker live-bullet' : 'live-list-marker'
      el.textContent = seg.text
      return el
    }
    default:
      return createBareSegmentNode(seg)
  }
}

export function createSegmentNodePlus(seg: LiveSegment, options: RenderPlusOptions = {}): Node {
  return wrapMarks(createBareNode(seg, options), seg)
}

/**
 * Los datos de un archivo metido en la nota (`data:image/png;base64,…`): en vez
 * de megas de letras, una pastilla que dice qué es y cuánto pesa. Ocupa en el
 * texto lo que sus datos, que no van en el DOM.
 */
function createPayloadChip(payload: string, options: RenderPlusOptions): HTMLElement {
  const labels = options.labels ?? DEFAULT_RENDER_LABELS
  const { mime, bytes } = payloadInfo(payload)
  const type = payloadName(mime)
  const size = formatBytes(bytes, labels.numberLocale)
  const chip = document.createElement('span')
  chip.className = 'live-embedded-data'
  chip.contentEditable = 'false'
  chip.dataset.embedded = mime
  chip.title = labels.embeddedData.replace('{type}', type).replace('{size}', size)
  chip.textContent = `${type} · ${size}`
  setOrnamentText(chip, payload)
  return chip
}

/** Los nodos de un segmento: uno, salvo que lleve datos incrustados, que van plegados. */
function segmentNodes(segment: LiveSegment, options: RenderPlusOptions): Node[] {
  const payloads = payloadRanges(segment.text)
  if (!payloads.length) return [createSegmentNodePlus(segment, options)]
  const nodes: Node[] = []
  let at = 0
  for (const { from, to } of payloads) {
    if (from > at) nodes.push(createSegmentNodePlus({ ...segment, text: segment.text.slice(at, from) }, options))
    nodes.push(createPayloadChip(segment.text.slice(from, to), options))
    at = to
  }
  if (at < segment.text.length) nodes.push(createSegmentNodePlus({ ...segment, text: segment.text.slice(at) }, options))
  return nodes
}

// -----------------------------------------------------------------------------
// Adornos
// -----------------------------------------------------------------------------

/** Quien limpia cada dibujo hecho por la app, para cuando desaparezca de verdad. */
const cleanups = new WeakMap<HTMLElement, () => void>()

/** Avisa a la app de que un dibujo suyo ya no está. */
export function disposeView(view: HTMLElement): void {
  cleanups.get(view)?.()
  cleanups.delete(view)
}

function createView(key: string, className: string, options: RenderPlusOptions, build: (view: HTMLElement) => unknown): HTMLElement | null {
  const reused = options.reuseView?.(key)
  if (reused) return reused
  const view = document.createElement('span')
  view.className = `live-view ${className}`
  view.contentEditable = 'false'
  view.dataset.viewKey = key
  try {
    const result = build(view)
    if (result === false) return null
    if (typeof result === 'function') cleanups.set(view, result as () => void)
    else if (result instanceof Promise) result.catch((error) => showViewError(view, error))
  } catch (error) {
    showViewError(view, error)
  }
  return view
}

function showViewError(view: HTMLElement, error: unknown): void {
  view.classList.add('is-broken')
  view.textContent = error instanceof Error ? error.message : String(error)
}

interface ImageSource {
  target: string
  alt: string
  width: string | null
  height: string | null
}

function imageSource(reference: LiveReferenceMeta): ImageSource {
  const label = reference.label ?? ''
  const size = /(?:^|\|)\s*(\d+)(?:\s*x\s*(\d+))?\s*$/.exec(label)
  return {
    target: reference.target,
    alt: size ? label.slice(0, size.index) : label,
    width: size?.[1] ?? null,
    height: size?.[2] ?? null,
  }
}

function createImageView(reference: LiveReferenceMeta, options: RenderPlusOptions): HTMLElement | null {
  const source = imageSource(reference)
  const labels = options.labels ?? DEFAULT_RENDER_LABELS
  const wikilink = reference.syntax === 'wikilink-embed'
  // Sin quien diga dónde está, de una imagen de la bóveda solo se sabe el nombre.
  if (wikilink && !options.hooks?.imageUrl) return null
  const key = `image\n${targetStamp(reference.target)}\n${reference.label ?? ''}`
  return createView(key, 'live-image-preview-wrap', options, (view) => {
    const img = document.createElement('img')
    img.className = 'live-image-preview'
    img.alt = source.alt
    if (source.width) {
      img.style.width = `${source.width}px`
      img.style.height = source.height ? `${source.height}px` : 'auto'
    }
    img.loading = 'lazy'
    img.draggable = false
    const missing = () => {
      view.classList.add('is-broken')
      const note = document.createElement('span')
      note.className = 'live-image-missing'
      note.title = labels.missingImage
      note.textContent = source.alt || source.target
      view.replaceChildren(note)
    }
    img.onerror = missing
    const show = (url: string | null) => { if (url) img.src = url; else missing() }
    // Una imagen que va dentro de la nota ya trae sus datos: no hay nada que buscar.
    const url = options.hooks?.imageUrl && !isDataUrl(source.target) ? options.hooks.imageUrl(source.target) : source.target
    if (url instanceof Promise) url.then(show, missing)
    else show(url)
    if (!view.classList.contains('is-broken')) view.appendChild(img)
  })
}

/** Fin (excluido) de la imagen o incrustación que empieza en `segments[start]`, y a qué apunta. */
function embedAt(segments: readonly LiveSegment[], start: number): { end: number; reference: LiveReferenceMeta } | null {
  const opening = segments[start]
  if (opening.kind !== 'syntax' || !opening.text.startsWith('![')) return null
  const wikilink = opening.text === '![['
  let reference: LiveReferenceMeta | null = null
  for (let i = start + 1; i < segments.length; i++) {
    const segment = segments[i]
    if (segment.reference?.embed) reference = segment.reference
    if (segment.kind === 'image-url' && !reference) reference = { target: segment.text, syntax: 'markdown-image', embed: true }
    if (segment.kind !== 'syntax') continue
    if (wikilink ? segment.text === ']]' : segment.text.endsWith(')') && segments[i - 1].kind !== 'image-alt') {
      return reference ? { end: i + 1, reference } : null
    }
    // `![alt][etiqueta]`, `![etiqueta][]` o `![etiqueta]`: acaba en su último corchete.
    if (!wikilink && segment.text === ']') return reference ? { end: i + 1, reference } : null
  }
  return null
}

/** Nodos de los segmentos de un texto, con sus adornos detrás de lo que dibujan. */
export function appendInline(parent: Node, segments: readonly LiveSegment[], options: RenderPlusOptions = {}): void {
  const draws = options.mode !== 'source'
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]
    const embed = draws ? embedAt(segments, i) : null
    if (embed) {
      const { reference } = embed
      const image = reference.syntax === 'markdown-image' || isImagePath(reference.target)
      const view = image
        ? createImageView(reference, options)
        : options.hooks?.renderEmbed
          ? createView(`embed\n${reference.target}\n${reference.label ?? ''}`, 'live-embed-view', options, (holder) => options.hooks!.renderEmbed!(holder, reference))
          : null
      for (; i < embed.end; i++) {
        for (const node of segmentNodes(segments[i], options)) {
          if (view && node instanceof HTMLElement) node.classList.add('live-view-source')
          parent.appendChild(node)
        }
      }
      i--
      if (view) parent.appendChild(view)
      continue
    }
    const nodes = segmentNodes(segment, options)
    const node = nodes[0]
    for (const piece of nodes) parent.appendChild(piece)
    if (draws && options.hooks?.renderMath && (segment.kind === 'math-inline' || segment.kind === 'math-display') && node instanceof HTMLElement) {
      const display = segment.kind === 'math-display'
      const view = createView(`math\n${display}\n${segment.text}`, display ? 'live-math-view live-math-block-view' : 'live-math-view', options,
        (holder) => options.hooks!.renderMath!(holder, segment.text, display))
      if (view) {
        node.classList.add('live-view-source')
        parent.appendChild(view)
      }
    }
  }
}

function ornament(tag: string, className: string): HTMLElement {
  const el = document.createElement(tag)
  el.className = className
  el.contentEditable = 'false'
  return el
}

/** Cabecera de un bloque de código: su lenguaje y el botón de copiar. */
function codeHeader(language: string, labels: RenderLabels): HTMLElement {
  const tools = ornament('span', 'live-code-tools')
  if (language) {
    const name = document.createElement('span')
    name.className = 'live-code-language'
    name.textContent = language
    tools.appendChild(name)
  }
  const button = document.createElement('button')
  button.type = 'button'
  button.tabIndex = -1
  button.className = 'live-code-copy'
  button.title = labels.copyCode
  button.textContent = labels.copyCode
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    const code: string[] = []
    for (let el = button.closest('.live-line')?.nextElementSibling; el && el.classList.contains('live-code-line'); el = el.nextElementSibling) {
      // Dentro de una cita se copia sin la marca `>`.
      const quote = el.classList.contains('live-blockquote') ? el.firstElementChild?.textContent?.length ?? 0 : 0
      code.push(modelText(el).slice(quote))
    }
    void navigator.clipboard?.writeText(code.join('\n')).then(() => {
      button.textContent = labels.copied
      setTimeout(() => { button.textContent = labels.copyCode }, 1200)
    }, () => undefined)
  })
  tools.appendChild(button)
  return tools
}

// -----------------------------------------------------------------------------
// Líneas
// -----------------------------------------------------------------------------

/** Ancho de una columna de sangría y de la marca de una lista, en `em`. */
const INDENT_EM = 0.5
const MARKER_EM = 1.5

function blockClasses(div: HTMLElement, blockType: LiveLine['blockType'], level?: number): void {
  switch (blockType) {
    case 'heading':
    case 'alt-heading': div.classList.add(`live-h${level}`); break
    case 'alt-heading-marker': div.classList.add('live-alt-heading-marker'); break
    case 'unordered-list': div.classList.add('live-ul'); break
    case 'ordered-list': div.classList.add('live-ol'); break
    case 'task-list': div.classList.add('live-task'); break
    case 'horizontal-rule': div.classList.add('live-hr'); break
    case 'code-block-open': div.classList.add('live-code-fence', 'live-code-open'); break
    case 'code-block-close': div.classList.add('live-code-fence', 'live-code-close'); break
    case 'code-block-line': div.classList.add('live-code-line'); break
    case 'code-indented': div.classList.add('live-code-line', 'live-code-indented'); break
    case 'footnote-def': div.classList.add('live-footnote-def'); break
    case 'html-comment':
    case 'comment-line': div.classList.add('live-comment'); break
    case 'html-block': div.classList.add('live-html-block'); break
    case 'frontmatter-open': div.classList.add('live-frontmatter', 'live-frontmatter-open'); break
    case 'frontmatter-line': div.classList.add('live-frontmatter', 'live-frontmatter-line'); break
    case 'frontmatter-close': div.classList.add('live-frontmatter', 'live-frontmatter-close'); break
    case 'details-open':
    case 'details-close': div.classList.add('live-details-fence'); break
    case 'details-summary': div.classList.add('live-details-summary'); break
  }
}

export function renderLineElementPlus(line: LiveLine, index: number, options: RenderPlusOptions = {}): HTMLElement {
  const sourceLine = tableSourceLine(line)
  const div = createLineElement(line, index)
  const labels = options.labels ?? DEFAULT_RENDER_LABELS
  const draws = options.mode !== 'source'

  const tableClass = tableLineClass(line.blockType)
  if (tableClass) div.classList.add(tableClass)
  blockClasses(div, line.blockType, line.blockLevel)
  if (line.inner) blockClasses(div, line.inner.blockType, line.inner.blockLevel)

  // Nested blockquote depth
  if (line.blockType === 'blockquote' && line.blockLevel && line.blockLevel > 1) {
    div.dataset.depth = String(line.blockLevel)
  }

  if (line.callout) {
    const { callout } = line
    div.classList.add('live-callout')
    div.dataset.callout = calloutBase(callout.type)
    div.dataset.calloutType = callout.type
    if (callout.role === 'title') {
      div.classList.add('live-callout-title')
      if (draws) div.appendChild(ornament('span', 'live-callout-icon'))
    }
  }

  if (line.blockType === 'frontmatter-line' && (/^\s*-\s/.test(line.raw) || line.segments[2]?.text.startsWith('['))) div.classList.add('live-property-list')
  if (line.segments[1]?.kind === 'ref-link-label' && line.segments[0].kind === 'text') {
    div.classList.add('live-ref-def')
    // La definición de una imagen incrustada: su etiqueta y la pastilla de sus datos.
    if (payloadRanges(line.segments[3]?.text ?? '').length) div.classList.add('live-embedded-def')
  }

  if (sourceLine.segments.length === 0) {
    // Una línea con solo espacios los enseña: el cursor tiene que poder andar por ellos.
    div.appendChild(line.raw ? document.createTextNode(line.raw) : document.createElement('br'))
  } else {
    appendInline(div, sourceLine.segments, options)
  }

  if (line.indent !== undefined) {
    div.classList.add(line.blockType === 'paragraph' ? 'live-list-continuation' : 'live-list-item')
    div.style.setProperty('--veloxmd-list-indent', `${line.indent * INDENT_EM}em`)
    div.style.setProperty('--veloxmd-list-hang', `${line.indent * INDENT_EM + MARKER_EM}em`)
  }

  if (!draws) return div

  if ((line.inner ?? line).blockType === 'code-block-open' && line.lang !== 'math') {
    div.appendChild(codeHeader(languageName((line.inner ?? line).lang), labels))
  }
  if (line.callout?.untitled) {
    const name = ornament('span', 'live-callout-name')
    name.textContent = calloutTitle(line.callout.type)
    div.appendChild(name)
  }
  if (line.callout?.role === 'title' && line.callout.fold) {
    const fold = ornament('span', 'live-callout-fold')
    fold.setAttribute('role', 'button')
    fold.title = labels.foldCallout
    div.appendChild(fold)
  }
  if (line.blockType === 'frontmatter-open') {
    const heading = ornament('span', 'live-properties-heading')
    heading.setAttribute('role', 'button')
    heading.textContent = labels.properties
    div.appendChild(heading)
  }
  return div
}
