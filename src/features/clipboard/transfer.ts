// =============================================================================
// Qué texto sale de lo que se pega o se suelta, como en Obsidian:
// Markdown si viene como tal, el HTML convertido, y una dirección con título
// como enlace. Lo copiado del propio editor vuelve igual.
// =============================================================================

import { splitDefinitions } from '../images/embedded.js'
import { IMAGE_EXTENSIONS } from '../images/size.js'
import { htmlToMarkdown, OWN_HTML, shouldConvertHtml } from './html-to-markdown.js'

export type TransferData = Pick<DataTransfer, 'getData'>

function decoded(url: string): string {
  try {
    return decodeURIComponent(url)
  } catch {
    return url
  }
}

/** ¿Es `markdown` el mismo `plain` con los datos de sus imágenes incrustadas detrás? */
function carriesImages(markdown: string, plain: string): boolean {
  return markdown.length > plain.length && markdown.startsWith(plain) && splitDefinitions(markdown).body === plain
}

/** El texto que hay que insertar. `convertHtml: false` deja el texto plano. */
export function transferText(data: TransferData, { convertHtml = true } = {}): string {
  const plain = data.getData('text/plain')
  const html = data.getData('text/html')
  const markdown = data.getData('text/markdown')
  // Lo copiado del propio editor vuelve tal cual; si usa imágenes que van dentro de la nota, con sus datos detrás.
  if (plain && html.includes(OWN_HTML)) return carriesImages(markdown, plain) ? markdown : plain
  if (markdown) return markdown
  if (html) return (convertHtml && shouldConvertHtml(html, plain) && htmlToMarkdown(html)) || plain
  // `text/uri-list`: una dirección por línea; las que empiezan por `#` son comentarios.
  const uris = data.getData('text/uri-list').split(/\r?\n/).filter((line) => line && !line.startsWith('#'))
  if (!uris.length) return plain
  if (!plain) return uris.join('\n')
  const [uri] = uris
  const same = [uri, decoded(uri)].some((url) => url.toLowerCase() === plain.trim().toLowerCase())
  if (uris.length > 1 || same || plain.includes('\n')) return plain
  return `${IMAGE_EXTENSIONS.test(uri.split(/[?#]/)[0]) ? '!' : ''}[${plain}](${uri})`
}
