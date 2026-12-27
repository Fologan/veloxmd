// =============================================================================
// Pegado HTML → Markdown — sin dependencias, solo DOMParser.
//
// Escrito a mano, con las reglas de Turndown y Obsidian. Tres pasadas: limpiar el DOM (basura de Word y Google Docs,
// estilos que equivalen a negrita/cursiva), colapsar los espacios como el
// navegador y convertir a Markdown con bloques e «inline» por separado.
// =============================================================================

/** Marca del HTML que copia Zafiro: al pegarlo de vuelta se usa el texto plano. */
export const OWN_HTML = '<!-- zafiro -->'

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BODY', 'CENTER', 'DD', 'DETAILS', 'DIALOG', 'DIR', 'DIV', 'DL', 'DT',
  'FIELDSET', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HGROUP', 'HR',
  'LI', 'MAIN', 'MENU', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD',
  'TR', 'UL', 'CAPTION',
])
const DROPPED_TAGS = 'script, style, head, meta, link, title, template, noscript, iframe, object, embed, svg, math, button, select, textarea'
const LISTS = new Set(['UL', 'OL'])
const ALIGN: Record<string, string> = { left: ':--', right: '--:', center: ':-:' }
const CANONICAL: Record<string, string> = {
  B: 'STRONG', STRONG: 'STRONG', I: 'EM', EM: 'EM', S: 'DEL', DEL: 'DEL', STRIKE: 'DEL', MARK: 'MARK', SUB: 'SUB', SUP: 'SUP',
}

interface Context {
  /** Delimitadores ya abiertos (evita `****x****` en `<b><b>`). */
  open: ReadonlySet<string>
  inTable: boolean
  inHeading: boolean
  inListItem: boolean
}

const ROOT: Context = { open: new Set(), inTable: false, inHeading: false, inListItem: false }

const isElement = (node: Node): node is HTMLElement => node.nodeType === 1
const isText = (node: Node): node is Text => node.nodeType === 3

function styleOf(element: Element): Map<string, string> {
  const map = new Map<string, string>()
  for (const declaration of (element.getAttribute('style') ?? '').split(';')) {
    const colon = declaration.indexOf(':')
    if (colon > 0) map.set(declaration.slice(0, colon).trim().toLowerCase(), declaration.slice(colon + 1).trim().toLowerCase())
  }
  return map
}

function isBoldWeight(weight: string | undefined): boolean | undefined {
  if (!weight) return undefined
  if (weight === 'bold' || weight === 'bolder') return true
  if (weight === 'normal' || weight === 'lighter') return false
  const numeric = Number.parseInt(weight, 10)
  return Number.isNaN(numeric) ? undefined : numeric >= 600
}

function unwrap(element: Element): void {
  element.replaceWith(...element.childNodes)
}

function wrapChildren(element: Element, tags: string[]): void {
  if (!tags.length) return
  const doc = element.ownerDocument
  const outer = doc.createElement(tags[0])
  let inner = outer
  for (const tag of tags.slice(1)) {
    const next = doc.createElement(tag)
    inner.append(next)
    inner = next
  }
  inner.append(...element.childNodes)
  element.append(outer)
}

// ---------------------------------------------------------------------------
// Pasada 1: limpieza del DOM
// ---------------------------------------------------------------------------

function removeComments(root: Node): void {
  const doc = root.ownerDocument ?? (root as Document)
  const walker = doc.createTreeWalker(root, 128)
  const comments: Node[] = []
  while (walker.nextNode()) comments.push(walker.currentNode)
  for (const comment of comments) comment.parentNode?.removeChild(comment)
}

/** Listas de Word: párrafos con `mso-list:lN levelM` se convierten en `ul`/`ol` anidadas. */
function rebuildWordLists(body: HTMLElement): void {
  const listId = (node: Node | null): string | undefined =>
    node && isElement(node) ? /mso-list:\s*(l\d+)\s+level\d+/i.exec(node.getAttribute('style') ?? '')?.[1] : undefined
  const doc = body.ownerDocument

  for (const first of [...body.querySelectorAll<HTMLElement>('[style*="mso-list"]')]) {
    const id = listId(first)
    if (!first.isConnected || !id || listId(previousElementLike(first)) === id) continue
    const group: HTMLElement[] = []
    for (let node: Node | null = first; node; node = node.nextSibling) {
      if (isText(node) && !node.data.trim()) continue
      if (listId(node) !== id) break
      group.push(node as HTMLElement)
    }

    const stack: { list: HTMLElement; level: number }[] = []
    let root: HTMLElement | null = null
    for (const paragraph of group) {
      const level = Number(/level(\d+)/i.exec(paragraph.getAttribute('style') ?? '')?.[1] ?? 1)
      const ignored = [...paragraph.querySelectorAll('[style*="mso-list"]')].filter((node) => /mso-list:\s*ignore/i.test(node.getAttribute('style') ?? ''))
      const marker = ignored.map((node) => node.textContent ?? '').join('').replace(/\s+/g, '')
      for (const node of ignored) node.remove()
      const ordered = /^[\da-z]+[.)]$/i.test(marker)

      while (stack.length && stack[stack.length - 1].level > level) stack.pop()
      let top = stack[stack.length - 1]
      if (!top || top.level < level) {
        const list = doc.createElement(ordered ? 'ol' : 'ul')
        const start = /^(\d+)[.)]$/.exec(marker)?.[1]
        if (ordered && start && start !== '1') list.setAttribute('start', start)
        if (top) {
          let owner = top.list.lastElementChild
          if (!owner) {
            owner = doc.createElement('li')
            top.list.append(owner)
          }
          owner.append(list)
        } else {
          root = list
        }
        top = { list, level }
        stack.push(top)
      }
      const item = doc.createElement('li')
      item.append(...paragraph.childNodes)
      top.list.append(item)
    }
    if (root) first.before(root)
    for (const paragraph of group) paragraph.remove()
  }
}

function previousElementLike(node: Node): Node | null {
  let previous = node.previousSibling
  while (previous && isText(previous) && !previous.data.trim()) previous = previous.previousSibling
  return previous
}

/** Estilos en línea que equivalen a formato (Google Docs y Word) pasan a etiquetas. */
function normalizeFormatting(body: HTMLElement): void {
  for (const element of [...body.querySelectorAll<HTMLElement>('*')]) {
    const tag = element.tagName
    const style = styleOf(element)
    if (style.get('display') === 'none' || style.get('mso-hide') === 'all' || style.get('visibility') === 'hidden' || style.get('mso-list') === 'ignore') {
      element.remove()
      continue
    }
    if (tag.includes(':')) {
      unwrap(element)
      continue
    }
    if ((tag === 'B' || tag === 'STRONG') && isBoldWeight(style.get('font-weight')) === false) {
      unwrap(element)
      continue
    }
    if ((tag === 'I' || tag === 'EM') && style.get('font-style') === 'normal') {
      unwrap(element)
      continue
    }
    if (tag !== 'SPAN' && tag !== 'FONT') continue
    const tags: string[] = []
    if (isBoldWeight(style.get('font-weight'))) tags.push('strong')
    if (style.get('font-style') === 'italic' || style.get('font-style') === 'oblique') tags.push('em')
    const decoration = `${style.get('text-decoration') ?? ''} ${style.get('text-decoration-line') ?? ''}`
    if (decoration.includes('line-through')) tags.push('del')
    const align = style.get('vertical-align')
    if (align === 'super') tags.push('sup')
    else if (align === 'sub') tags.push('sub')
    wrapChildren(element, tags)
  }
}

/** `<b>a</b><b>b</b>` (típico de Word, que parte los «runs») se funde en uno. */
function mergeAdjacent(body: HTMLElement): void {
  for (const element of [...body.querySelectorAll('*')]) {
    const canonical = CANONICAL[element.tagName]
    if (!canonical || !element.isConnected) continue
    let next = element.nextSibling
    while (next && isElement(next) && CANONICAL[next.tagName] === canonical) {
      element.append(...next.childNodes)
      next.remove()
      next = element.nextSibling
    }
  }
}

// ---------------------------------------------------------------------------
// Pasada 2: espacios en blanco como los colapsa el navegador
// ---------------------------------------------------------------------------

function collapseWhitespace(root: HTMLElement): void {
  let previousSpace = true
  let lastText: Text | null = null
  const boundary = () => {
    if (lastText && lastText.data.endsWith(' ')) lastText.data = lastText.data.slice(0, -1)
    previousSpace = true
    lastText = null
  }
  const walk = (node: Node) => {
    for (const child of [...node.childNodes]) {
      if (isText(child)) {
        let text = child.data.replace(/ /g, ' ').replace(/[ \t\n\r\f]+/g, ' ')
        if (previousSpace && text.startsWith(' ')) text = text.slice(1)
        if (!text) {
          child.remove()
          continue
        }
        child.data = text
        previousSpace = text.endsWith(' ')
        lastText = child
      } else if (isElement(child)) {
        const tag = child.tagName
        if (BLOCK_TAGS.has(tag) || tag === 'BR') {
          boundary()
          if (tag !== 'PRE') walk(child)
          boundary()
        } else if (tag === 'IMG' || tag === 'INPUT') {
          previousSpace = false
          lastText = null
        } else {
          walk(child)
        }
      }
    }
  }
  walk(root)
  boundary()
}

function prepare(html: string): HTMLElement {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const body = doc.body
  for (const element of [...doc.querySelectorAll(DROPPED_TAGS)]) element.remove()
  removeComments(body)
  rebuildWordLists(body)
  normalizeFormatting(body)
  mergeAdjacent(body)
  collapseWhitespace(body)
  return body
}

// ---------------------------------------------------------------------------
// Pasada 3: conversión
// ---------------------------------------------------------------------------

const countOf = (text: string, char: string) => text.split(char).length - 1

/** Escapa lo que, dentro de una línea, cambiaría el sentido del texto. */
function escapeText(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    const before = text[i - 1] ?? ' '
    const after = text[i + 1] ?? ' '
    const spaced = /\s/.test(before) && /\s/.test(after)
    switch (char) {
      case '\\':
        out += /[!-/:-@[-`{-~]/.test(after) ? '\\\\' : '\\'
        break
      case '*':
        out += spaced ? '*' : '\\*'
        break
      case '_':
        out += spaced || (/[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after)) ? '_' : '\\_'
        break
      case '`':
      case '[':
      case ']':
        out += `\\${char}`
        break
      case '=':
        out += before === '=' || after === '=' ? '\\=' : '='
        break
      case '~':
      case '^':
      case '$':
        out += countOf(text, char) > 1 ? `\\${char}` : char
        break
      case '<':
        out += /[a-z/!?]/i.test(after) ? '\\<' : '<'
        break
      case '&':
        out += /^&(#\d+|#x[\da-f]+|[a-z][a-z\d]*);/i.test(text.slice(i)) ? '\\&' : '&'
        break
      default:
        out += char
    }
  }
  return out
}

/** Escapa lo que al principio de línea se leería como bloque. */
function escapeLineStart(line: string): string {
  if (/^(?:[-_*=]\s*){3,}$/.test(line) || /^=+$/.test(line)) return `\\${line}`
  return line
    .replace(/^(#{1,6})(?=\s|$)/, '\\$1')
    .replace(/^([-+*])(?=\s)/, '\\$1')
    .replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2')
    .replace(/^>/, '\\>')
}

function splitSpace(text: string): [string, string, string] {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!
  return [match[1], match[2], match[3]]
}

function wrapInline(element: Element, delimiter: string, context: Context): string {
  if (context.open.has(delimiter)) return inlineChildren(element, context)
  const content = inlineChildren(element, { ...context, open: new Set([...context.open, delimiter]) })
  const [lead, core, trail] = splitSpace(content)
  if (!core) return content
  const wrapped = core.split('\n').map((line) => (line.trim() ? `${delimiter}${line.trim()}${delimiter}` : line)).join('\n')
  return lead + wrapped + trail
}

function codeSpan(text: string): string {
  if (!text) return ''
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return `${fence}${pad}${text}${pad}${fence}`
}

function escapeUrl(url: string): string {
  return url.replace(/ /g, '%20').replace(/</g, '%3C').replace(/>/g, '%3E').replace(/([()])/g, '\\$1')
}

function titleOf(element: Element): string {
  const title = (element.getAttribute('title') ?? '').replace(/\s+/g, ' ').trim()
  return title ? ` "${title.replace(/"/g, '\\"')}"` : ''
}

function link(element: HTMLElement, context: Context): string {
  const content = inlineChildren(element, context)
  const href = (element.getAttribute('href') ?? '').trim()
  if (!href || /^javascript:/i.test(href)) return content
  const [lead, core, trail] = splitSpace(content.replace(/\n+/g, ' '))
  if (!core) return content
  const text = (element.textContent ?? '').trim()
  const absolute = /^[a-z][a-z\d+.-]*:/i.test(href)
  if (absolute && !element.querySelector('img') && (text === href || `mailto:${text}` === href)) return `${lead}<${href}>${trail}`
  return `${lead}[${core}](${escapeUrl(href)}${titleOf(element)})${trail}`
}

function image(element: HTMLElement): string {
  const source = (element.getAttribute('src') ?? '').trim()
  if (!source) return ''
  const alt = (element.getAttribute('alt') ?? '').replace(/\s+/g, ' ').trim().replace(/([[\]\\])/g, '\\$1')
  return `![${alt}](${escapeUrl(source)}${titleOf(element)})`
}

function inline(node: Node, context: Context): string {
  if (isText(node)) return escapeText(node.data)
  if (!isElement(node)) return ''
  switch (node.tagName) {
    case 'BR':
      return context.inTable ? '<br>' : context.inHeading ? ' ' : '\n'
    case 'B':
    case 'STRONG':
      return wrapInline(node, '**', context)
    case 'I':
    case 'EM':
      return wrapInline(node, '*', context)
    case 'DEL':
    case 'S':
    case 'STRIKE':
      return wrapInline(node, '~~', context)
    case 'MARK':
      return wrapInline(node, '==', context)
    case 'SUB':
      return wrapInline(node, '~', context)
    case 'SUP':
      return wrapInline(node, '^', context)
    case 'CODE':
    case 'KBD':
    case 'SAMP':
    case 'TT': {
      const [lead, core, trail] = splitSpace(node.textContent ?? '')
      return core ? lead + codeSpan(core) + trail : lead
    }
    case 'A':
      return link(node, context)
    case 'IMG':
      return image(node)
    case 'INPUT':
      if ((node as HTMLInputElement).type !== 'checkbox' || !context.inListItem) return ''
      return node.hasAttribute('checked') || (node as HTMLInputElement).checked ? '[x] ' : '[ ] '
    default:
      return inlineChildren(node, context)
  }
}

function inlineChildren(element: Element, context: Context): string {
  let out = ''
  for (const child of element.childNodes) out += inline(child, context)
  return out
}

/** Un nodo es bloque si su etiqueta lo es o si (como el `<b>` de Google Docs) envuelve bloques. */
function isBlock(node: Node): node is HTMLElement {
  if (!isElement(node)) return false
  if (BLOCK_TAGS.has(node.tagName)) return true
  if (node.tagName === 'CODE' || node.tagName === 'KBD') return false
  for (const descendant of node.querySelectorAll('*')) if (BLOCK_TAGS.has(descendant.tagName)) return true
  return false
}

interface Piece {
  text: string
  list: boolean
}

function flushInline(run: string, context: Context): string {
  const lines = run.split('\n').map((line) => line.trim())
  while (lines.length && !lines[0]) lines.shift()
  while (lines.length && !lines[lines.length - 1]) lines.pop()
  return lines.map((line) => (context.inTable ? line : escapeLineStart(line))).join('\n')
}

function blockChildren(element: Element, context: Context): string {
  const pieces: Piece[] = []
  let run = ''
  const flush = () => {
    const text = flushInline(run, context)
    if (text) pieces.push({ text, list: false })
    run = ''
  }
  for (const child of element.childNodes) {
    if (isBlock(child)) {
      flush()
      const text = block(child, context)
      if (text.trim()) pieces.push({ text, list: LISTS.has(child.tagName) })
    } else {
      run += inline(child, context)
    }
  }
  flush()
  return pieces
    .map((piece, index) => (index === 0 ? piece.text : `${context.inListItem && piece.list ? '\n' : '\n\n'}${piece.text}`))
    .join('')
}

function indent(text: string, width: number): string {
  const pad = ' '.repeat(width)
  return text.split('\n').map((line, index) => (index === 0 || !line ? line : pad + line)).join('\n')
}

function listItem(item: Element, marker: string, context: Context): string {
  const content = blockChildren(item, { ...context, inListItem: true, inHeading: false })
    .replace(/^\[([ x])\]\s*/, '[$1] ')
    .trimEnd()
  return indent(`${marker} ${content}`, marker.length + 1).trimEnd()
}

function list(element: Element, context: Context): string {
  const ordered = element.tagName === 'OL'
  let number = Number.parseInt(element.getAttribute('start') ?? '1', 10)
  if (Number.isNaN(number)) number = 1
  const items: string[] = []
  let lastWidth = 2
  for (const child of element.children) {
    if (LISTS.has(child.tagName)) {
      const nested = indent(list(child, context), lastWidth)
      if (!nested.trim()) continue
      const pad = ' '.repeat(lastWidth)
      if (items.length) items[items.length - 1] += `\n${pad}${nested}`
      else items.push(pad + nested)
      continue
    }
    if (ordered) {
      const value = Number.parseInt(child.getAttribute('value') ?? '', 10)
      if (!Number.isNaN(value)) number = value
    }
    const marker = ordered ? `${number++}.` : '-'
    lastWidth = marker.length + 1
    items.push(listItem(child, marker, context))
  }
  return items.join('\n')
}

function fencedCode(pre: HTMLElement): string {
  const code = pre.querySelector('code')
  const classes = `${code?.className ?? ''} ${pre.className} ${pre.parentElement?.className ?? ''}`
  const language = /(?:^|\s)(?:language|lang|highlight-source)-([\w+#-]+)/.exec(classes)?.[1] ?? ''
  const text = (pre.textContent ?? '').replace(/\r\n?/g, '\n').replace(/\n$/, '')
  const longest = Math.max(0, ...(text.match(/^`{3,}/gm) ?? []).map((run) => run.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}${language}\n${text}\n${fence}`
}

function tableCell(cell: Element, context: Context): string {
  return blockChildren(cell, { ...context, inTable: true, inListItem: false })
    .replace(/\n+/g, '<br>')
    .replace(/\|/g, '\\|')
    .trim()
}

function table(element: HTMLTableElement, context: Context): string {
  const rows = [...element.querySelectorAll('tr')].filter((row) => row.closest('table') === element)
  if (!rows.length) return ''
  const cells = rows.map((row) => {
    const out: string[] = []
    for (const cell of row.children) {
      if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue
      out.push(tableCell(cell, context))
      const span = Number.parseInt(cell.getAttribute('colspan') ?? '1', 10)
      for (let i = 1; i < span; i++) out.push('')
    }
    return out
  })
  const width = Math.max(...cells.map((row) => row.length))
  if (!width) return ''
  const first = [...rows[0].children].filter((cell) => cell.tagName === 'TD' || cell.tagName === 'TH')
  const aligns = Array.from({ length: width }, (_, index) => {
    const cell = first[index]
    const align = (cell?.getAttribute('align') ?? (cell ? styleOf(cell).get('text-align') : '') ?? '').toLowerCase()
    return ALIGN[align] ?? '---'
  })
  const line = (row: string[]) => `| ${Array.from({ length: width }, (_, index) => row[index] ?? '').join(' | ')} |`
  const [header, ...body] = cells
  return [line(header), `| ${aligns.join(' | ')} |`, ...body.map(line)].join('\n')
}

function block(element: HTMLElement, context: Context): string {
  const tag = element.tagName
  switch (tag) {
    case 'H1':
    case 'H2':
    case 'H3':
    case 'H4':
    case 'H5':
    case 'H6': {
      if (context.inTable) return blockChildren(element, context)
      const content = blockChildren(element, { ...context, inHeading: true }).replace(/\s*\n+\s*/g, ' ').trim()
      return content ? `${'#'.repeat(Number(tag[1]))} ${content}` : ''
    }
    case 'BLOCKQUOTE': {
      const content = blockChildren(element, { ...context, inListItem: false })
      if (context.inTable) return content
      return content.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n')
    }
    case 'UL':
    case 'OL':
      return list(element, context)
    case 'LI':
      return listItem(element, '-', context)
    case 'PRE':
      return context.inTable ? codeSpan((element.textContent ?? '').replace(/\s+/g, ' ').trim()) : fencedCode(element)
    case 'HR':
      return context.inTable ? '' : '---'
    case 'TABLE':
      return context.inTable ? blockChildren(element, context) : table(element as HTMLTableElement, context)
    default:
      return blockChildren(element, context)
  }
}

/** Una línea en blanco como máximo (salvo dentro de bloques de código) y sin espacios finales. */
function tidy(markdown: string): string {
  const out: string[] = []
  let fence = ''
  for (const raw of markdown.split('\n')) {
    const line = raw.replace(/\s+$/, '')
    const marker = /^[\s>]*(`{3,}|~{3,})/.exec(line)?.[1]
    if (marker) {
      if (!fence) fence = marker
      else if (marker[0] === fence[0] && marker.length >= fence.length && /^[\s>]*[`~]+$/.test(line)) fence = ''
    }
    if (!fence && !line && !out[out.length - 1]) continue
    out.push(line)
  }
  while (out.length && !out[out.length - 1]) out.pop()
  return out.join('\n')
}

/** Convierte HTML (de una web, Word, Google Docs…) en Markdown. */
export function htmlToMarkdown(html: string): string {
  if (!html.trim()) return ''
  return tidy(blockChildren(prepare(html), ROOT))
}

const STRUCTURE = 'h1, h2, h3, h4, h5, h6, ul, ol, li, a[href], strong, b, em, i, del, s, strike, mark, table, img[src], blockquote, code, pre, hr, sub, sup'

const normalizeSpace = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * `true` si el HTML aporta estructura que el texto plano pierde; `false` si es
 * texto plano envuelto (un editor de código, el propio Zafiro…).
 */
export function shouldConvertHtml(html: string, plain: string): boolean {
  if (!html.trim() || html.includes(OWN_HTML)) return false
  const body = prepare(html)
  const structural = [...body.querySelectorAll(STRUCTURE)]
  if (!structural.length) return false
  const meaningful = [...body.childNodes].filter((node) => !isText(node) || node.data.trim())
  if (meaningful.length === 1 && isElement(meaningful[0]) && meaningful[0].tagName === 'PRE' && structural.every((node) => node === meaningful[0] || node.tagName === 'CODE')) return false
  return normalizeSpace(tidy(blockChildren(body, ROOT))) !== normalizeSpace(plain)
}
