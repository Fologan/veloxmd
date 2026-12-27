// =============================================================================
// Enlaces de una línea — análisis puro, sin DOM.
//
// Reconoce, como Obsidian: `[[nota#sub|alias]]`, `![[embed]]`, `[texto](destino)`,
// `![alt](destino)`, `<https://…>` / `<correo@dominio>` y URLs sueltas
// (`https://…`, `www.…`, reglas de autolink de GFM). Lo que va dentro de código
// en línea (`…`) no es enlace. Las columnas son índices UTF-16 de la línea:
// `from` incluido, `to` excluido.
// =============================================================================

export type LinkKind = 'wikilink' | 'embed' | 'markdown' | 'url' | 'autolink'

export interface LinkAt {
  kind: LinkKind
  /** Ruta o URL, sin el `#subpath` en los internos. Vacío en `[[#Encabezado]]`. */
  target: string
  /** `#Encabezado` o `#^bloque` (con su `#`), o vacío. Siempre vacío en externos. */
  subpath: string
  /** Texto visible: alias, texto del enlace o la propia URL. */
  label: string
  from: number
  to: number
  external: boolean
  /** Markdown exacto del enlace (`line.slice(from, to)`). */
  raw: string
}

const SCHEME = /^[a-z][a-z0-9+.-]{1,31}:/i
const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i

/** `true` si el destino sale de la nota: tiene esquema (`https:`, `mailto:`…) o empieza por `www.`. */
export function isExternalTarget(target: string): boolean {
  return SCHEME.test(target) || /^www\./i.test(target)
}

/** `href` partido en ruta y `#subpath` (con su `#`, o vacío). */
export function splitHref(href: string): { linkpath: string; subpath: string } {
  const hash = href.indexOf('#')
  return hash === -1 ? { linkpath: href, subpath: '' } : { linkpath: href.slice(0, hash), subpath: href.slice(hash) }
}

/**
 * `link` (un `[[…]]` o un `[…](…)` recién hecho) apuntando además a `subpath`
 * (`#Encabezado`, `#^bloque`). En Markdown los espacios del subpath van como `%20`,
 * salvo si el destino va entre `<…>`.
 */
export function linkWithSubpath(link: string, subpath: string): string {
  if (!subpath) return link
  const wiki = /^(!?\[\[)([^|\]]*)(\|[^\]]*)?\]\]$/.exec(link)
  if (wiki) return `${wiki[1]}${wiki[2]}${subpath}${wiki[3] ?? ''}]]`
  const markdown = /^(!?\[[^\]]*\]\()(<[^>]*>|[^)]*)\)$/.exec(link)
  if (!markdown) return link
  const target = markdown[2].startsWith('<')
    ? `${markdown[2].slice(0, -1)}${subpath}>`
    : `${markdown[2]}${subpath.replace(/ /g, '%20')}`
  return `${markdown[1]}${target})`
}

/** El enlace que contiene la columna (los bordes cuentan), o `null`. */
export function linkAt(line: string, column: number): LinkAt | null {
  let edge: LinkAt | null = null
  for (const link of linksIn(line)) {
    if (column >= link.from && column < link.to) return link
    if (column === link.to) edge = link
    if (link.from > column) break
  }
  return edge
}

/** Todos los enlaces de la línea, en orden y sin solaparse. */
export function linksIn(line: string): LinkAt[] {
  const found: LinkAt[] = []
  let i = 0
  while (i < line.length) {
    const ch = line[i]
    if (ch === '\\') {
      i += 2
      continue
    }
    if (ch === '`') {
      const end = codeSpanEnd(line, i)
      if (end !== -1) {
        i = end
        continue
      }
      while (line[i] === '`') i++
      continue
    }
    const link = wikilinkAt(line, i) ?? markdownLinkAt(line, i) ?? autolinkAt(line, i) ?? bareUrlAt(line, i)
    if (link) {
      found.push(link)
      i = link.to
      continue
    }
    i++
  }
  return found
}

/** Fin de un código en línea que empieza en `start` (tras sus comillas de cierre), o `-1`. */
export function codeSpanEnd(line: string, start: number): number {
  let n = 0
  while (line[start + n] === '`') n++
  let i = start + n
  while (i < line.length) {
    if (line[i] !== '`') {
      i++
      continue
    }
    let run = 0
    while (line[i + run] === '`') run++
    if (run === n) return i + run
    i += run
  }
  return -1
}

function wikilinkAt(line: string, start: number): LinkAt | null {
  const embed = line.startsWith('![[', start)
  if (!embed && !line.startsWith('[[', start)) return null
  const open = start + (embed ? 3 : 2)
  const close = line.indexOf(']]', open)
  if (close === -1) return null
  const content = line.slice(open, close)
  if (!content.trim() || content.includes('[[')) return null
  const { href, display, alias } = wikilinkParts(content)
  const { linkpath, subpath } = splitHref(href)
  const to = close + 2
  return {
    kind: embed ? 'embed' : 'wikilink',
    target: linkpath,
    subpath,
    label: alias ?? display,
    from: start,
    to,
    external: false,
    raw: line.slice(start, to),
  }
}

/** Destino y texto visible del contenido de un `[[…]]`, con las reglas de Obsidian. */
export function wikilinkParts(raw: string): { href: string; display: string; alias: string | null } {
  const content = raw.trim()
  const bar = content.indexOf('|')
  let target = bar > 0 ? content.slice(0, bar).trim() : content
  const alias = bar > 0 ? content.slice(bar + 1).trim() : null
  if (target.endsWith('\\')) target = target.slice(0, -1)
  const href = target.replace(/ /g, ' ').trim().normalize('NFC')
  const display = target.split('#').filter(Boolean).join(' > ').trim()
  return { href, display, alias }
}

function markdownLinkAt(line: string, start: number): LinkAt | null {
  const image = line.startsWith('![', start)
  if (!image && line[start] !== '[') return null
  if (line[start + (image ? 2 : 1)] === '^' && !image) return null
  const labelStart = start + (image ? 2 : 1)
  const labelEnd = closingBracket(line, labelStart)
  if (labelEnd === -1 || line[labelEnd + 1] !== '(') return null
  const destination = linkDestination(line, labelEnd + 2)
  if (!destination) return null
  const { href, to } = destination
  const external = isExternalTarget(href)
  const label = line.slice(labelStart, labelEnd)
  const base = { from: start, to, label, raw: line.slice(start, to), kind: image ? 'embed' : 'markdown' } as const
  if (external) return { ...base, target: href, subpath: '', external }
  const { linkpath, subpath } = splitHref(href)
  return { ...base, target: decode(linkpath), subpath: decode(subpath), external }
}

/** El `]` que cierra el corchete cuyo contenido empieza en `from`, o `-1`. */
export function closingBracket(line: string, from: number): number {
  let depth = 0
  for (let i = from; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\n') {
      return -1
    } else if (ch === '\\') {
      i++
    } else if (ch === '`') {
      const end = codeSpanEnd(line, i)
      if (end !== -1) i = end - 1
    } else if (ch === '[') {
      depth++
    } else if (ch === ']') {
      if (depth === 0) return i
      depth--
    }
  }
  return -1
}

export interface LinkDestination {
  href: string
  /** Fin, tras el `)`. */
  to: number
  hrefFrom: number
  hrefTo: number
  /** Título entre comillas, sin ellas; `-1` si no hay. */
  titleFrom: number
  titleTo: number
}

/** `(destino "título")` a partir de justo después del `(`. */
export function linkDestination(line: string, from: number): LinkDestination | null {
  let i = from
  while (line[i] === ' ') i++
  let href: string
  let hrefFrom = i
  let hrefTo: number
  let titleFrom = -1
  let titleTo = -1
  if (line[i] === '<') {
    const close = line.indexOf('>', i + 1)
    if (close === -1) return null
    href = line.slice(i + 1, close)
    if (href.includes('<')) return null
    hrefFrom = i + 1
    hrefTo = close
    i = close + 1
  } else {
    const begin = i
    let depth = 0
    while (i < line.length) {
      const ch = line[i]
      if (ch === '\\') {
        i += 2
        continue
      }
      if (ch === ' ' || ch === '\n') break
      if (ch === '(') depth++
      if (ch === ')') {
        if (depth === 0) break
        depth--
      }
      i++
    }
    href = line.slice(begin, i)
    hrefTo = Math.min(i, line.length)
  }
  while (line[i] === ' ') i++
  const quote = line[i]
  if (quote === '"' || quote === "'" || quote === '(') {
    const closer = quote === '(' ? ')' : quote
    const end = line.indexOf(closer, i + 1)
    if (end === -1) return null
    titleFrom = i + 1
    titleTo = end
    i = end + 1
    while (line[i] === ' ') i++
  }
  if (line[i] !== ')') return null
  return { href: href.trim(), to: i + 1, hrefFrom, hrefTo, titleFrom, titleTo }
}

function decode(text: string): string {
  try {
    return decodeURI(text)
  } catch {
    return text
  }
}

export function autolinkAt(line: string, start: number): LinkAt | null {
  if (line[start] !== '<') return null
  const close = line.indexOf('>', start + 1)
  if (close === -1) return null
  const inner = line.slice(start + 1, close)
  if (!inner || /[\s<]/.test(inner)) return null
  const email = !SCHEME.test(inner) && EMAIL.test(inner)
  if (!email && !SCHEME.test(inner)) return null
  const to = close + 1
  return {
    kind: 'autolink',
    target: email ? `mailto:${inner}` : inner,
    subpath: '',
    label: inner,
    from: start,
    to,
    external: true,
    raw: line.slice(start, to),
  }
}

const URL_START = /^(?:https?:\/\/|www\.)/i
const URL_BODY = /^[^\s<]+/
const TRAILING = /[?!.,:*_~'"]$/

export function bareUrlAt(line: string, start: number): LinkAt | null {
  const before = line[start - 1]
  if (before !== undefined && !/[\s*_~(=]/.test(before)) return null
  const rest = line.slice(start)
  if (!URL_START.test(rest)) return null
  let url = URL_BODY.exec(rest)![0]
  for (;;) {
    if (TRAILING.test(url)) {
      url = url.slice(0, -1)
    } else if (url.endsWith('==')) {
      url = url.slice(0, -2)
    } else if (url.endsWith(')') && count(url, '(') < count(url, ')')) {
      url = url.slice(0, -1)
    } else if (/&[a-z0-9]+;$/i.test(url)) {
      url = url.replace(/&[a-z0-9]+;$/i, '')
    } else {
      break
    }
  }
  if (!URL_START.test(url)) return null
  const host = url.replace(URL_START, '').split(/[/?#]/)[0]
  if (!/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/i.test(host)) return null
  if (/_/.test(host.split('.').slice(-2).join('.'))) return null
  const to = start + url.length
  return {
    kind: 'url',
    target: /^www\./i.test(url) ? `https://${url}` : url,
    subpath: '',
    label: url,
    from: start,
    to,
    external: true,
    raw: url,
  }
}

function count(text: string, ch: string): number {
  let n = 0
  for (const c of text) if (c === ch) n++
  return n
}

// -----------------------------------------------------------------------------
// Arrastre de enlaces
// -----------------------------------------------------------------------------

/** Tipo propio del arrastre de un enlace de Zafiro: un `LinkAt` en JSON. */
export const LINK_MIME = 'application/x-zafiro-link'

/** Lo que lleva el arrastre de un enlace, como pares `[tipo, valor]` para `setData`. */
export function linkDragData(link: LinkAt, source?: string): Array<[string, string]> {
  const plain = link.external ? link.target : `${link.target}${link.subpath}`
  const pairs: Array<[string, string]> = [[LINK_MIME, JSON.stringify(source ? { ...link, source } : link)], ['text/plain', plain]]
  if (link.external) pairs.push(['text/uri-list', link.target])
  return pairs
}

/** El enlace de un arrastre propio (y la nota de la que salió), o `null`. */
export function readLinkDrag(data: Pick<DataTransfer, 'getData'> | null | undefined): (LinkAt & { source?: string }) | null {
  const raw = data?.getData(LINK_MIME)
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Partial<LinkAt & { source: string }>
    if (typeof value.target !== 'string' || typeof value.raw !== 'string' || typeof value.kind !== 'string') return null
    return {
      kind: value.kind,
      target: value.target,
      subpath: typeof value.subpath === 'string' ? value.subpath : '',
      label: typeof value.label === 'string' ? value.label : '',
      from: 0,
      to: value.raw.length,
      external: value.external === true,
      raw: value.raw,
      ...(typeof value.source === 'string' && { source: value.source }),
    }
  } catch {
    return null
  }
}

/** Markdown a insertar al soltar un enlace arrastrado: un externo suelto va entre `<…>`. */
export function droppedLinkText(link: LinkAt): string {
  if (link.kind === 'url') return `<${link.target}>`
  return link.raw
}
