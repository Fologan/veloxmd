// =============================================================================
// Copiar con formato: Markdown → HTML sencillo para el
// portapapeles, de modo que al pegar en Word, Gmail o Docs llegue con estilo.
//
// - Renderer mínimo propio: el de veloxmd pinta nodos del editor en vivo, no
//   HTML portátil. Los estilos van en línea (Gmail y Word ignoran `<style>`).
// - Encabezados, párrafos, negrita, cursiva, tachado, resaltado, código (en
//   línea y en bloque), enlaces, imágenes, enlaces wiki (su texto visible),
//   listas anidadas y de tareas, citas (y callouts), tablas y separadores.
// - Una imagen que va dentro de la nota (`![pie][etiqueta]` con
//   `[etiqueta]: data:…`) sale como `<img>` con sus datos; la línea que los
//   define no se imprime.
// - Empieza por `OWN_HTML` para que, al pegar de vuelta en Zafiro, se use el
//   texto plano en vez de reconvertir el HTML.
// =============================================================================

import { definedReferences, parseReferenceDefinition, referenceKey } from '../../reference-definitions.js'
import { OWN_HTML } from '../clipboard/html-to-markdown.js'
import { isDataUrl } from '../images/payload.js'

const CODE_FONT = "Consolas, 'Cascadia Code', 'Courier New', monospace"
const STYLE = {
  code: `font-family: ${CODE_FONT}; background: #f2f3f5; padding: 0.1em 0.3em; border-radius: 3px;`,
  pre: `font-family: ${CODE_FONT}; background: #f2f3f5; padding: 8px 12px; border-radius: 4px; white-space: pre-wrap;`,
  quote: 'margin: 0 0 0 0.2em; padding-left: 0.8em; border-left: 3px solid #c8ccd2; color: #555;',
  table: 'border-collapse: collapse;',
  cell: 'border: 1px solid #c8ccd2; padding: 4px 8px;',
  mark: 'background: #fff3a3;',
}

const PLACEHOLDER = ''
const ALLOWED_TAGS = /<\/?(u|kbd|sub|sup|mark|br)\s*\/?>/gi

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const MATH = /^\s{0,3}\$\$/
const HEADING = /^\s{0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/
const RULE = /^\s{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/
const QUOTE = /^\s{0,3}>/
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const NO_REFERENCES: ReadonlyMap<string, string> = new Map()
/** Los enlaces definidos en el Markdown que se está convirtiendo: etiqueta → destino. */
let references = NO_REFERENCES

const definesData = (line: string): boolean => line.includes(']:') && isDataUrl(parseReferenceDefinition(line)?.target ?? '')

/** HTML con formato para el portapapeles, con la marca `<!-- zafiro -->` delante. */
export function markdownToClipboardHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').replaceAll(PLACEHOLDER, '').split('\n')
  references = definedReferences(lines)
  try {
    return OWN_HTML + renderBlocks(withoutFrontmatter(references.size ? lines.filter((line) => !definesData(line)) : lines))
  } finally {
    references = NO_REFERENCES
  }
}

function withoutFrontmatter(lines: string[]): string[] {
  if (lines[0]?.trimEnd() !== '---') return lines
  const end = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)\s*$/.test(line))
  return end === -1 ? lines : lines.slice(end + 1)
}

const isBlank = (line: string) => line.trim() === ''

function startsBlock(lines: string[], i: number): boolean {
  const line = lines[i]
  return FENCE.test(line) || MATH.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST_ITEM.test(line) || isTableStart(lines, i)
}

function isTableStart(lines: string[], i: number): boolean {
  return lines[i].includes('|') && i + 1 < lines.length && lines[i + 1].includes('-') && TABLE_SEPARATOR.test(lines[i + 1])
}

function renderBlocks(lines: string[]): string {
  const out: string[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (isBlank(line)) {
      i++
      continue
    }
    const fence = FENCE.exec(line) ?? (MATH.test(line) ? ['$$', '$$'] : null)
    if (fence) {
      const marker = fence[1]
      const body: string[] = []
      const inline = marker === '$$' && line.trim().length > 2 && line.trim().endsWith('$$')
      if (inline) body.push(line.trim().slice(2, -2))
      i++
      while (!inline && i < lines.length && !closesFence(lines[i], marker)) body.push(lines[i++])
      if (!inline) i++
      out.push(`<pre style="${STYLE.pre}"><code>${escapeHtml(body.join('\n'))}</code></pre>`)
      continue
    }
    const heading = HEADING.exec(line)
    if (heading) {
      const level = heading[1].length
      out.push(`<h${level}>${renderInline(heading[2] ?? '')}</h${level}>`)
      i++
      continue
    }
    if (RULE.test(line)) {
      out.push('<hr>')
      i++
      continue
    }
    if (isTableStart(lines, i)) {
      const rows: string[] = [line, lines[i + 1]]
      i += 2
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|')) rows.push(lines[i++])
      out.push(renderTable(rows))
      continue
    }
    if (QUOTE.test(line)) {
      const inner: string[] = []
      while (i < lines.length && QUOTE.test(lines[i])) inner.push(lines[i++].replace(/^\s{0,3}> ?/, ''))
      out.push(renderQuote(inner))
      continue
    }
    if (LIST_ITEM.test(line)) {
      i = renderList(lines, i, out)
      continue
    }
    const paragraph: string[] = []
    while (i < lines.length && !isBlank(lines[i]) && (paragraph.length === 0 || !startsBlock(lines, i))) paragraph.push(lines[i++].trim())
    out.push(`<p>${paragraph.map(renderInline).join('<br>')}</p>`)
  }
  return out.join('')
}

function closesFence(line: string, marker: string): boolean {
  if (marker === '$$') return line.trim() === '$$'
  const close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(line)
  return close !== null && close[1][0] === marker[0] && close[1].length >= marker.length
}

function renderQuote(inner: string[]): string {
  const callout = /^\[!([\w-]+)\][+-]?[ \t]*(.*)$/.exec(inner[0] ?? '')
  if (!callout) return `<blockquote style="${STYLE.quote}">${renderBlocks(inner)}</blockquote>`
  const title = callout[2] || callout[1].charAt(0).toUpperCase() + callout[1].slice(1)
  return `<blockquote style="${STYLE.quote}"><p><strong>${renderInline(title)}</strong></p>${renderBlocks(inner.slice(1))}</blockquote>`
}

const indentOf = (line: string) => /^\s*/.exec(line.replace(/\t/g, '    '))![0].length

/** Pinta la lista que empieza en `start` y devuelve el índice de la línea siguiente. */
function renderList(lines: string[], start: number, out: string[]): number {
  const first = LIST_ITEM.exec(lines[start])!
  const base = indentOf(first[1])
  const ordered = /\d/.test(first[2])
  const items: string[] = []
  let i = start
  while (i < lines.length) {
    const match = LIST_ITEM.exec(lines[i])
    if (!match || indentOf(match[1]) !== base || /\d/.test(match[2]) !== ordered) break
    const body: string[] = []
    i++
    while (i < lines.length) {
      const line = lines[i]
      if (isBlank(line)) {
        const next = lines.slice(i + 1).find((candidate) => !isBlank(candidate))
        if (next === undefined || indentOf(next) <= base) break
        body.push('')
        i++
        continue
      }
      if (indentOf(line) <= base) break
      body.push(line)
      i++
    }
    items.push(`<li>${renderItemText(match[3])}${renderBlocks(dedent(body))}</li>`)
  }
  const startAttr = ordered && parseInt(first[2], 10) !== 1 ? ` start="${parseInt(first[2], 10)}"` : ''
  out.push(ordered ? `<ol${startAttr}>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`)
  return i
}

function renderItemText(text: string): string {
  const task = /^\[([ xX])\][ \t]+(.*)$/.exec(text)
  if (!task) return renderInline(text)
  return `${task[1] === ' ' ? '☐' : '☑'} ${renderInline(task[2])}`
}

function dedent(lines: string[]): string[] {
  const indents = lines.filter((line) => !isBlank(line)).map(indentOf)
  const cut = indents.length ? Math.min(...indents) : 0
  return lines.map((line) => line.replace(/\t/g, '    ').slice(cut))
}

function splitRow(row: string): string[] {
  let text = row.trim()
  if (text.startsWith('|')) text = text.slice(1)
  if (text.endsWith('|') && !text.endsWith('\\|')) text = text.slice(0, -1)
  const cells: string[] = []
  let current = ''
  let inCode = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '\\' && text[i + 1] === '|') {
      current += '|'
      i++
    } else if (char === '`') {
      inCode = !inCode
      current += char
    } else if (char === '|' && !inCode) {
      cells.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  cells.push(current.trim())
  return cells
}

function renderTable(rows: string[]): string {
  const header = splitRow(rows[0])
  const aligns = splitRow(rows[1]).map((cell) => {
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    return left && right ? 'center' : right ? 'right' : left ? 'left' : ''
  })
  const cell = (tag: 'th' | 'td', text: string, index: number) => {
    const align = aligns[index] ? ` text-align: ${aligns[index]};` : ''
    return `<${tag} style="${STYLE.cell}${align}">${renderInline(text)}</${tag}>`
  }
  const head = `<tr>${header.map((text, index) => cell('th', text, index)).join('')}</tr>`
  const body = rows.slice(2).map((row) => {
    const cells = splitRow(row)
    return `<tr>${header.map((_, index) => cell('td', cells[index] ?? '', index)).join('')}</tr>`
  })
  return `<table style="${STYLE.table}"><thead>${head}</thead><tbody>${body.join('')}</tbody></table>`
}

// -----------------------------------------------------------------------------
// En línea
// -----------------------------------------------------------------------------

/** Markdown en línea → HTML. Lo ya convertido se aparta en marcadores para no reprocesarlo. */
export function renderInline(text: string): string {
  const stash: string[] = []
  const keep = (html: string) => `${PLACEHOLDER}${stash.push(html) - 1}${PLACEHOLDER}`

  let s = text
    .replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_, _ticks, code: string) => keep(`<code style="${STYLE.code}">${escapeHtml(code.trim() || code)}</code>`))
    .replace(/\\([\\`*_{}[\]()#+\-.!|~=<>])/g, (_, char: string) => keep(escapeHtml(char)))
    .replace(/!\[\[([^[\]]+?)\]\]/g, (_, target: string) => keep(escapeHtml(wikiText(target))))
    .replace(/\[\[([^[\]]+?)\]\]/g, (_, target: string) => keep(escapeHtml(wikiText(target))))
    .replace(/!\[([^\]]*)\]\[([^\]]*)\]/g, (all: string, alt: string, label: string) => {
      const src = references.get(referenceKey(label || alt))
      return src === undefined ? all : keep(`<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}">`)
    })
    .replace(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g, (_, alt: string, src: string) =>
      keep(`<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}">`),
    )
    .replace(/\[([^\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"([^"]*)")?\s*\)/g, (_, label: string, href: string, title?: string) =>
      keep(`<a href="${escapeHtml(href)}"${title ? ` title="${escapeHtml(title)}"` : ''}>${renderInline(label)}</a>`),
    )
    .replace(/<((?:https?|mailto):[^\s<>]+)>/g, (_, href: string) => keep(`<a href="${escapeHtml(href)}">${escapeHtml(href)}</a>`))
    .replace(/(^|[\s(])(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g, (_, before: string, href: string) =>
      before + keep(`<a href="${escapeHtml(href)}">${escapeHtml(href)}</a>`),
    )
    .replace(/\[\^([^\]\s]+)\]/g, (_, id: string) => keep(`<sup>${escapeHtml(id)}</sup>`))
    .replace(ALLOWED_TAGS, (tag) => keep(tag.toLowerCase().replace(/\s+/g, '')))

  s = escapeHtml(s)
    .replace(/(\*\*\*|___)(?=\S)([\s\S]*?\S)\1/g, '<strong><em>$2</em></strong>')
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\p{L}\p{N}_])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}_])/gu, '$1<strong>$2</strong>')
    .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, '<em>$1</em>')
    .replace(/(^|[^\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_])_(?![\p{L}\p{N}_])/gu, '$1<em>$2</em>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
    .replace(/==(?=\S)([\s\S]*?\S)==/g, `<mark style="${STYLE.mark}">$1</mark>`)

  const restore = new RegExp(`${PLACEHOLDER}(\\d+)${PLACEHOLDER}`, 'g')
  for (let pass = 0; pass < 4 && s.includes(PLACEHOLDER); pass++) s = s.replace(restore, (_, index: string) => stash[Number(index)] ?? '')
  return s
}

/** Texto visible de un enlace wiki: el alias, o el destino sin la ruta ni `#`. */
function wikiText(target: string): string {
  const bar = target.indexOf('|')
  if (bar !== -1) return target.slice(bar + 1)
  const [note, ...rest] = target.split('#')
  const name = note.split('/').pop() ?? note
  const sub = rest.join('#').replace(/^\^/, '')
  return name && sub ? `${name} > ${sub}` : name || sub
}
