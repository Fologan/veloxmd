// =============================================================================
// Pegar o soltar imágenes y archivos, como Obsidian 1.15:
// - archivos del portapapeles o arrastrados: se guardan como adjuntos (la app
//   da `save(file) → ruta relativa`) y se inserta su enlace;
// - HTML pegado con imágenes incrustadas (`data:`) grandes: se convierte a
//   Markdown y cada imagen se guarda como adjunto;
// - una sola imagen que llega como HTML y como archivo: se guarda el archivo.
// =============================================================================

import { DEFAULT_IMAGE_LABELS } from './labels.js'
import { htmlToMarkdown } from '../clipboard/html-to-markdown.js'
import { IMAGE_EXTENSIONS } from './size.js'

export type AttachmentStyle = 'wikilink' | 'markdown'
/**
 * Guarda un archivo. Devuelve su ruta (el editor escribe el enlace), el texto
 * ya hecho (`{ markdown }`) o `null` si no se guardó.
 */
export type SaveAttachment = (file: File) => Promise<string | { markdown: string } | null>

/** Las imágenes `data:` más largas que esto se guardan como adjuntos; las cortas se quedan en el texto. */
export const INLINE_IMAGE_LIMIT = 1000
const TOKEN_PREFIX = 'veloxmd-image-'

/** Archivos de un `DataTransfer` (de `files` o, si viene vacío, de sus `items`). */
export function filesFromTransfer(dt: DataTransfer): File[] {
  const files = Array.from(dt.files ?? [])
  if (files.length) return files
  const out: File[] = []
  for (const item of Array.from(dt.items ?? [])) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (file) out.push(file)
  }
  return out
}

/** ¿El archivo es una imagen? (por su tipo o por su extensión). */
export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_EXTENSIONS.test(file.name)
}

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path

const encodePath = (path: string) => encodeURI(path.replace(/\\/g, '/')).replace(/\(/g, '%28').replace(/\)/g, '%29')

/** Enlace a un adjunto: `![[a.png]]`, `[[a.pdf]]`, `![](a.png)` o `[a.pdf](a.pdf)`. */
export function attachmentMarkdown(path: string, isImage: boolean, style: AttachmentStyle = 'wikilink'): string {
  const embed = isImage ? '!' : ''
  if (style === 'wikilink') return `${embed}[[${path.replace(/\\/g, '/')}]]`
  return `${embed}[${isImage ? '' : baseName(path).replace(/([[\]\\])/g, '\\$1')}](${encodePath(path)})`
}

/** Un `File` a partir de una imagen `data:` (`null` si no es PNG, JPEG, GIF o WebP en base64). */
export function dataUrlFile(dataUrl: string, name: string): File | null {
  const match = /^data:(image\/(png|jpeg|gif|webp));base64,(.*)$/s.exec(dataUrl)
  if (!match) return null
  let binary: string
  try {
    binary = atob(match[3].replace(/\s+/g, ''))
  } catch {
    return null
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new File([bytes], name, { type: match[1] })
}

/** Sustituye cada `![alt](veloxmd-image-N)` por el enlace de su adjunto (o lo quita). */
export function placeImages(text: string, replacements: Map<string, string>): string {
  return text.replace(/!\[(?:\\.|[^\]\\])*\]\((veloxmd-image-\d+)[^)]*\)/g, (_all, token: string) => replacements.get(token) ?? '')
}

/**
 * HTML a Markdown apartando las imágenes `data:` grandes: salen como
 * `![alt](veloxmd-image-N)` y en `images` va su `{ token, dataUrl }`.
 */
export function htmlWithInlineImages(html: string): { text: string; images: Array<{ token: string; dataUrl: string }> } {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const images: Array<{ token: string; dataUrl: string }> = []
  for (const image of Array.from(doc.body.querySelectorAll('img'))) {
    const source = image.getAttribute('src') ?? ''
    if (source.startsWith('data:') && source.length > INLINE_IMAGE_LIMIT) {
      const token = `${TOKEN_PREFIX}${images.length}`
      images.push({ token, dataUrl: source })
      image.setAttribute('src', token)
    }
  }
  if (!images.length) return { text: '', images }
  return { text: htmlToMarkdown(doc.body.innerHTML), images }
}

/** ¿El HTML es solo una `<img>`? (lo que copia un navegador con «Copiar imagen»). */
function isSingleImage(html: string): boolean {
  const body = new DOMParser().parseFromString(html, 'text/html').body
  const meaningful = Array.from(body.childNodes).filter((node) => node.nodeType === 1 || (node.textContent ?? '').trim())
  return meaningful.length === 1 && (meaningful[0] as Element).tagName === 'IMG'
}

const pad = (value: number) => String(value).padStart(2, '0')

/** Nombre para una imagen pegada sin archivo: `Imagen pegada 20261214093000.png`. */
export function pastedImageName(type: string, now = new Date(), index = 0, name = DEFAULT_IMAGE_LABELS.pastedImage): string {
  const extension = type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `${name} ${stamp}${index ? `-${index}` : ''}.${extension}`
}

async function saveLink(file: File, save: SaveAttachment, style: AttachmentStyle): Promise<string | null> {
  const saved = await save(file)
  if (!saved) return null
  return typeof saved === 'string' ? attachmentMarkdown(saved, isImageFile(file), style) : saved.markdown
}

/** Guarda los archivos y devuelve sus enlaces, uno por línea (`null` si no se guardó ninguno). */
export async function saveFiles(files: File[], save: SaveAttachment, style: AttachmentStyle = 'wikilink'): Promise<string | null> {
  const links: string[] = []
  for (const file of files) {
    const link = await saveLink(file, save, style)
    if (link) links.push(link)
  }
  return links.length ? links.join('\n') : null
}

async function saveInlineImages(converted: ReturnType<typeof htmlWithInlineImages>, save: SaveAttachment, style: AttachmentStyle, name?: string): Promise<string | null> {
  const now = new Date()
  const replacements = new Map<string, string>()
  for (const [index, { token, dataUrl }] of converted.images.entries()) {
    const type = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'image/png'
    const file = dataUrlFile(dataUrl, pastedImageName(type, now, index, name))
    const link = file && await saveLink(file, save, style)
    if (link) replacements.set(token, link)
  }
  const text = placeImages(converted.text, replacements).trim()
  return text || null
}

/**
 * Pegar (`ClipboardEvent`) o soltar (`DragEvent`) con archivos o con HTML que
 * trae imágenes incrustadas. Si lo atiende, llama a `preventDefault` en el
 * acto (antes de esperar nada) y resuelve con el texto a insertar (`null` si
 * no se pudo guardar nada). Si no le toca, devuelve `null` sin tocar el evento
 * y el editor sigue con su pegado normal.
 */
export function handleFilePaste(
  e: ClipboardEvent | DragEvent,
  save?: SaveAttachment | null,
  options: { style?: AttachmentStyle; convertHtml?: boolean; imageName?: string } = {},
): Promise<string | null> {
  const dt = 'clipboardData' in e ? e.clipboardData : (e as DragEvent).dataTransfer
  if (!dt || !save) return Promise.resolve(null)
  const style = options.style ?? 'wikilink'
  const files = filesFromTransfer(dt)
  const html = dt.getData('text/html')
  if (files.length && (!html.trim() || isSingleImage(html))) {
    e.preventDefault()
    return saveFiles(files, save, style)
  }
  if (!html || options.convertHtml === false) return Promise.resolve(null)
  const converted = htmlWithInlineImages(html)
  if (!converted.images.length) return Promise.resolve(null)
  e.preventDefault()
  return saveInlineImages(converted, save, style, options.imageName)
}
