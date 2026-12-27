// =============================================================================
// Pegar o soltar imágenes y archivos, como Obsidian 1.15:
// - archivos del portapapeles o arrastrados: se guardan como adjuntos (la app
//   da `save(file) → ruta relativa`) y se inserta su enlace;
// - HTML pegado con imágenes incrustadas (`data:`) grandes: se convierte a
//   Markdown y cada imagen se guarda como adjunto;
// - una sola imagen que llega como HTML y como archivo: se guarda el archivo.
// - si la app prefiere la imagen dentro de la nota (`{ embed }`), no se guarda
//   nada: se escribe `![][etiqueta]` y, al final, `[etiqueta]: data:…`.
// =============================================================================

import { DEFAULT_IMAGE_LABELS } from './labels.js'
import { htmlToMarkdown } from '../clipboard/html-to-markdown.js'
import { IMAGE_LOAD_LIMIT_MS, embeddedImages, embeddedMarkdown, extensionOf, isDataUrl, joinCarried, mimeOfName, payloadInfo, splitDefinitions, withCarried, withinTime, type CarriedDefinition } from './embedded.js'
import { IMAGE_EXTENSIONS } from './size.js'

export type AttachmentStyle = 'wikilink' | 'markdown'
/**
 * Lo que la app hizo con un archivo: lo guardó y da su ruta (el editor escribe
 * el enlace), da el texto ya hecho (`{ markdown }`), pide meterlo dentro de la
 * nota (`{ embed }`: el archivo tal cual, otro ya reducido o sus datos como
 * `data:…`) o no hizo nada (`null`).
 */
export type SavedAttachment = string | { markdown: string } | { embed: Blob | string } | null
export type SaveAttachment = (file: File) => Promise<SavedAttachment>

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

/** Lo que se guarda de un HTML pegado: fotos y capturas. */
const PASTED_TYPES = /^image\/(png|jpeg|gif|webp)$/i
const ANY_IMAGE = /^image\//i

/** Un `File` a partir de una imagen `data:` pegada (`null` si no es PNG, JPEG, GIF o WebP en base64). */
export function dataUrlFile(dataUrl: string, name: string): File | null {
  return decodedFile(dataUrl, name, PASTED_TYPES)
}

/** Un `File` con la imagen que va dentro de una nota como `data:` (`null` si no es una imagen en base64): sus bytes, tal cual. */
export function embeddedFile(dataUrl: string, name: string): File | null {
  return decodedFile(dataUrl, name, ANY_IMAGE)
}

function decodedFile(dataUrl: string, name: string, types: RegExp): File | null {
  const match = /^data:([a-z0-9.+/-]+);base64,/i.exec(dataUrl)
  if (!match || !types.test(match[1])) return null
  let binary: string
  try {
    binary = atob(dataUrl.slice(match[0].length).replace(/\s+/g, ''))
  } catch {
    return null
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new File([bytes], name, { type: match[1].toLowerCase() })
}

/** Un archivo como `data:tipo;base64,…`: copia exacta de sus bytes. `name` da el tipo si el archivo no lo trae. */
export function blobDataUrl(blob: Blob, name = ''): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onerror = () => resolve(null)
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : ''
      const comma = url.indexOf(',')
      if (comma === -1) return resolve(null)
      const type = blob.type || mimeOfName(name)
      resolve(type ? `data:${type};base64,${url.slice(comma + 1)}` : url)
    }
    reader.readAsDataURL(blob)
  })
}

/** Da la imagen de una ruta de la nota: su archivo, o sus datos `data:` si ya los trae. */
export type LoadImage = (path: string) => Promise<Blob | string | null>

/** Los datos (`data:…`) de cada imagen de `paths` que `load` encuentra. */
export async function loadLinkedImages(paths: readonly string[], load: LoadImage): Promise<Map<string, string>> {
  const loaded = new Map<string, string>()
  for (const path of paths) {
    // Una que no llega (un gancho que la sigue esperando) no deja fuera a las demás.
    const image = await withinTime(load(path), IMAGE_LOAD_LIMIT_MS).catch(() => null)
    const data = typeof image === 'string' ? image : image ? await blobDataUrl(image, path) : null
    if (data && isDataUrl(data) && payloadInfo(data).mime.startsWith('image/')) loaded.set(path, data)
  }
  return loaded
}

/**
 * Guarda en un archivo cada imagen que la nota lleva dentro. Da la ruta de cada
 * una por sus datos (`data:…`), como la espera `extractEmbedded`; la que `save`
 * no guarda no está, y sigue dentro.
 */
export async function saveEmbeddedImages(lines: readonly string[], save: SaveAttachment, fallbackName?: string): Promise<Map<string, string>> {
  const saved = new Map<string, string>()
  for (const { data, name } of embeddedImages(lines, fallbackName)) {
    const file = embeddedFile(data, `${name}.${extensionOf(payloadInfo(data).mime)}`)
    const path = file ? await save(file).catch(() => null) : null
    if (typeof path === 'string' && path) saved.set(data, path)
  }
  return saved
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
/** La fecha que lleva el nombre de una imagen pegada: en una etiqueta sobra. */
const PASTED_STAMP = / \d{14}(?:-\d+)?(?=\.[^.]+$)/

/** Nombre para una imagen pegada sin archivo: `Imagen pegada 20261214093000.png`. */
export function pastedImageName(type: string, now = new Date(), index = 0, name = DEFAULT_IMAGE_LABELS.pastedImage): string {
  const extension = type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `${name} ${stamp}${index ? `-${index}` : ''}.${extension}`
}

async function saveLink(file: File, save: SaveAttachment, style: AttachmentStyle): Promise<string | null> {
  const saved = await save(file)
  if (!saved) return null
  if (typeof saved === 'string') return attachmentMarkdown(saved, isImageFile(file), style)
  if ('markdown' in saved) return saved.markdown
  const data = typeof saved.embed === 'string' ? saved.embed : await blobDataUrl(saved.embed, file.name)
  return data && isDataUrl(data) ? embeddedMarkdown(file.name.replace(PASTED_STAMP, ''), data) : null
}

/**
 * Guarda los archivos y devuelve sus enlaces, uno por línea (`null` si no se
 * guardó ninguno). Los que van dentro de la nota dejan sus datos al final.
 */
export async function saveFiles(files: File[], save: SaveAttachment, style: AttachmentStyle = 'wikilink'): Promise<string | null> {
  const links: string[] = []
  for (const file of files) {
    const link = await saveLink(file, save, style)
    if (link) links.push(link)
  }
  return links.length ? joinCarried(links) : null
}

async function saveInlineImages(converted: ReturnType<typeof htmlWithInlineImages>, save: SaveAttachment, style: AttachmentStyle, name?: string): Promise<string | null> {
  const now = new Date()
  const replacements = new Map<string, string>()
  let embedded: CarriedDefinition[] = []
  for (const [index, { token, dataUrl }] of converted.images.entries()) {
    const type = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'image/png'
    const file = dataUrlFile(dataUrl, pastedImageName(type, now, index, name))
    const link = file && await saveLink(file, save, style)
    if (!link) continue
    // Una imagen que va dentro de la nota: su sitio en el texto, y sus datos al final.
    const { body, definitions } = splitDefinitions(link)
    replacements.set(token, body)
    embedded = embedded.concat(definitions)
  }
  const text = placeImages(converted.text, replacements).trim()
  return text ? withCarried(text, embedded) : null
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
