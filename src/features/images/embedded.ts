// =============================================================================
// Imágenes dentro de la nota (nota portátil), en Markdown estándar:
//
//   ![Pie de foto][playa]                     ← donde se ve
//   …
//   [playa]: data:image/webp;base64,UklGR…    ← al final, sus datos
//
// La nota se lleva sus fotos consigo y, abierta en cualquier editor de texto,
// enseña primero lo que se lee. Los datos (`data:…;base64,…`) pesan megas: el
// editor los pliega y nada de aquí los recorre más de una vez.
//
// Todo es puro: texto o líneas que entran, texto o líneas que salen.
// =============================================================================

import { definedReferences, parseReferenceDefinition, referenceKey } from '../../reference-definitions.js'
import { skippedLines } from '../spelling/words.js'
import type { TextChange, TextEdit } from '../typing/types.js'
import { BASE64_MARKER as MARKER, DATA_SCHEME as SCHEME, PAYLOAD_MIN, endsPayload, isDataUrl, joinsPayload, payloadEdge, readablePieces } from './payload.js'
import { imagesIn, isImagePath, type ImageRef } from './size.js'

// -----------------------------------------------------------------------------
// Datos incrustados
// -----------------------------------------------------------------------------

export {
  PAYLOAD_MIN,
  endsPayload,
  isDataUrl,
  joinsPayload,
  payloadEdge,
  payloadRanges,
  proseRanges,
  readablePieces,
  withoutEmbedded,
} from './payload.js'

export interface PayloadInfo {
  /** `image/png`. */
  mime: string
  /** Lo que pesa el archivo, no su texto en base64. */
  bytes: number
}

export function payloadInfo(payload: string): PayloadInfo {
  const marker = payload.indexOf(MARKER)
  const data = marker === -1 ? payload.indexOf(',') : marker + MARKER.length - 1
  const head = payload.slice(SCHEME.length, data === -1 ? payload.length : data)
  const mime = head.split(';')[0].toLowerCase()
  if (marker === -1) return { mime, bytes: data === -1 ? 0 : payload.length - data - 1 }
  const size = payload.length - data - 1
  let padding = 0
  while (padding < 2 && payload[payload.length - 1 - padding] === '=') padding++
  return { mime, bytes: Math.max(0, Math.floor((size * 3) / 4) - padding) }
}

const TYPE_NAMES: Record<string, string> = {
  jpeg: 'JPEG', jpg: 'JPEG', png: 'PNG', gif: 'GIF', webp: 'WebP', avif: 'AVIF', bmp: 'BMP', 'svg+xml': 'SVG', pdf: 'PDF',
}

/** Cómo se llama un tipo de archivo: `image/webp` → `WebP`. */
export function payloadName(mime: string): string {
  const subtype = mime.split('/')[1] ?? ''
  return TYPE_NAMES[subtype] ?? (subtype.replace(/^x-|\+.*$/g, '').toUpperCase() || 'data')
}

/** `340 KB`, `1,2 MB`: con los decimales del idioma. */
export function formatBytes(bytes: number, locale?: string): string {
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1000) return `${Math.round(kb).toLocaleString(locale)} KB`
  return `${(kb / 1024).toLocaleString(locale, { maximumFractionDigits: 1 })} MB`
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/svg+xml': 'svg',
}

/** Extensión de archivo de un tipo (`image/jpeg` → `jpg`). */
export function extensionOf(mime: string): string {
  return EXTENSIONS[mime] ?? (mime.split('/')[1]?.replace(/^x-|\+.*$/g, '') || 'bin')
}

const MIME_BY_EXTENSION: Record<string, string> = Object.fromEntries([...Object.entries(EXTENSIONS).map(([mime, extension]) => [extension, mime]), ['jpeg', 'image/jpeg']])

/** Tipo de una imagen por su nombre (`foto.JPG` → `image/jpeg`), o `''`. */
export function mimeOfName(name: string): string {
  return MIME_BY_EXTENSION[/\.([a-z0-9]+)$/i.exec(name.split(/[?#]/)[0])?.[1].toLowerCase() ?? ''] ?? ''
}

// -----------------------------------------------------------------------------
// Etiquetas
// -----------------------------------------------------------------------------

/** Una etiqueta legible a partir de un nombre de archivo: `Playa 2024.JPG` → `playa-2024`. */
export function labelFromName(name: string, fallback = 'image'): string {
  let stem = name.split(/[\\/]/).pop() ?? ''
  try {
    stem = decodeURIComponent(stem)
  } catch {
    // Un `%` suelto: se deja tal cual.
  }
  const clean = stem
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_.-]+/gu, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '')
  return clean || fallback
}

/** `label`, o `label-2`, `label-3`… hasta dar con una que no esté en `taken`. */
export function freeLabel(label: string, taken: { has(key: string): boolean }): string {
  if (!taken.has(referenceKey(label))) return label
  for (let n = 2; ; n++) {
    const next = `${label}-${n}`
    if (!taken.has(referenceKey(next))) return next
  }
}

const REFERENCE_USE = /(!?)\[((?:\\.|[^[\]\\\n])*)\](?:\[([^\]\n]*)\])?/g

/** ¿Es `[texto]` otra cosa que un uso por referencia? Un `[[wikilink]]`, un `[enlace](…)` o una `[definición]: …`. */
function notReference(text: string, at: number, end: number, second: string | undefined): boolean {
  if (text[at - 1] === '[') return true
  return second === undefined && (text[end] === '(' || text[end] === ':')
}

/** Etiquetas que `text` usa por referencia: `[a][etiqueta]`, `[etiqueta][]` o `[etiqueta]`. */
export function usedLabels(text: string): Set<string> {
  const used = new Set<string>()
  if (!text.includes('[')) return used
  const readable = readablePieces(text)
  const pieces = readable ? readable.map(({ from, to }) => text.slice(from, to)) : [text]
  for (const piece of pieces) {
    for (const match of piece.matchAll(REFERENCE_USE)) {
      const at = (match.index ?? 0) + match[1].length
      if (notReference(piece, at, (match.index ?? 0) + match[0].length, match[3])) continue
      used.add(referenceKey(match[3] || match[2]))
    }
  }
  return used
}

/** `text` con sus usos de cada etiqueta de `names` (en minúsculas) apuntando a su nombre nuevo. */
export function renameLabels(text: string, names: ReadonlyMap<string, string>): string {
  if (!names.size) return text
  return text.replace(REFERENCE_USE, (all: string, bang: string, first: string, second: string | undefined, offset: number) => {
    if (notReference(text, offset + bang.length, offset + all.length, second)) return all
    const name = names.get(referenceKey(second || first))
    return name === undefined ? all : `${bang}[${first}][${name}]`
  })
}

// -----------------------------------------------------------------------------
// Un texto con sus imágenes a cuestas (copiar, pegar, soltar)
// -----------------------------------------------------------------------------

export interface CarriedDefinition {
  label: string
  target: string
}

const definitionLine = ({ label, target }: CarriedDefinition) => `[${label}]: ${target}`

/** Lo que se espera, como mucho, a que llegue cada imagen que se va a meter en la nota. */
export const IMAGE_LOAD_LIMIT_MS = 15_000

/** Lo que dé `work`, o `null` si en `ms` no ha llegado. */
export function withinTime<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), ms)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/** ¿Define esta línea unos datos (`[etiqueta]: data:…`)? */
export function dataDefinition(line: string): CarriedDefinition | null {
  const definition = parseReferenceDefinition(line)
  return definition && isDataUrl(definition.target) ? { label: definition.label, target: definition.target } : null
}

/**
 * `text` seguido de las definiciones de datos que usa y no trae: pegado en otra
 * nota, llega con sus imágenes. `splitDefinitions` devuelve el texto tal cual era.
 */
export function withDefinitions(text: string, definitions: ReadonlyMap<string, string>): string {
  if (!definitions.size || !text.includes('[')) return text
  let own: Map<string, string> | null = null
  const lines: string[] = []
  for (const key of usedLabels(text)) {
    const target = definitions.get(key)
    if (target === undefined || !isDataUrl(target)) continue
    own ??= definedReferences(text.split('\n'))
    if (!own.has(key)) lines.push(definitionLine({ label: key, target }))
  }
  return lines.length ? `${text}\n\n${lines.join('\n')}` : text
}

/** El texto y, aparte, las definiciones de datos que trae al final. */
export function splitDefinitions(text: string): { body: string; definitions: CarriedDefinition[] } {
  if (!text.includes(']:') || !text.includes(SCHEME)) return { body: text, definitions: [] }
  const lines = text.split('\n')
  const definitions: CarriedDefinition[] = []
  let top = lines.length
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].trim() === '') continue
    const definition = dataDefinition(lines[i].replace(/\r$/, ''))
    if (!definition) break
    definitions.unshift(definition)
    top = i
  }
  if (!definitions.length) return { body: text, definitions }
  const body = lines.slice(0, top)
  // La línea en blanco que separa el texto de sus definiciones no es suya.
  if (body.length && body[body.length - 1] === '') body.pop()
  return { body: body.join('\n'), definitions }
}

/**
 * Lo que hay que añadir a una nota que ya define `existing` para que `body`
 * tenga sus imágenes: las repetidas se aprovechan y las etiquetas ocupadas por
 * otra imagen cambian de nombre (también en `body`).
 */
export function mergeDefinitions(
  existing: ReadonlyMap<string, string>,
  body: string,
  carried: readonly CarriedDefinition[],
): { body: string; definitions: CarriedDefinition[] } {
  const taken = new Map(existing)
  const arriving = new Set(carried.map(({ label }) => referenceKey(label)))
  // Un nombre nuevo no puede pisar ni lo que hay ni lo que llega.
  const busy = { has: (key: string) => taken.has(key) || arriving.has(key) }
  const names = new Map<string, string>()
  const definitions: CarriedDefinition[] = []
  for (const { label, target } of carried) {
    const key = referenceKey(label)
    if (names.has(key) || existing.get(key) === target) continue
    let same: string | null = null
    for (const [other, data] of taken) {
      if (data.length === target.length && data === target) {
        same = other
        break
      }
    }
    if (same !== null) {
      if (same !== key) names.set(key, same)
      continue
    }
    const name = taken.has(key) ? freeLabel(label, busy) : label
    if (name !== label) names.set(key, name)
    taken.set(referenceKey(name), target)
    definitions.push({ label: name, target })
  }
  return { body: renameLabels(body, names), definitions }
}

/** `text` con unas definiciones de datos detrás, tras una línea en blanco. */
export function withCarried(text: string, definitions: readonly CarriedDefinition[]): string {
  return definitions.length ? `${text}\n\n${definitions.map(definitionLine).join('\n')}` : text
}

/** Varios textos con sus definiciones, uno por línea, y todas las definiciones al final. */
export function joinCarried(parts: readonly string[]): string {
  const bodies: string[] = []
  let all: CarriedDefinition[] = []
  const taken = new Map<string, string>()
  for (const part of parts) {
    const { body, definitions } = splitDefinitions(part)
    const merged = mergeDefinitions(taken, body, definitions)
    for (const definition of merged.definitions) taken.set(referenceKey(definition.label), definition.target)
    all = all.concat(merged.definitions)
    bodies.push(merged.body)
  }
  return withCarried(bodies.join('\n'), all)
}

/** El Markdown de una imagen que va dentro de la nota: dónde se ve y, detrás, sus datos. */
export function embeddedMarkdown(name: string, dataUrl: string, options: { alt?: string; fallback?: string } = {}): string {
  const label = labelFromName(name, options.fallback)
  return `![${options.alt ?? ''}][${label}]\n\n${definitionLine({ label, target: dataUrl })}`
}

export interface LinePosition {
  line: number
  offset: number
}

/** Las líneas con unas definiciones añadidas al final: tras una línea en blanco, o a continuación de las que ya haya. */
export function appendDefinitions(lines: readonly string[], added: readonly CarriedDefinition[]): string[] {
  if (!added.length) return [...lines]
  let end = lines.length
  while (end > 0 && lines[end - 1].trim() === '') end--
  const follows = end > 0 && dataDefinition(lines[end - 1]) !== null
  return [...lines.slice(0, end), ...(end === 0 || follows ? [] : ['']), ...added.map(definitionLine), ...lines.slice(end)]
}

/**
 * Escribe `text` en `[from, to)`. Si trae definiciones de datos, van al final de
 * la nota y no donde está el cursor. `null` si no trae ninguna: es un texto normal.
 */
export function insertCarried(
  lines: readonly string[],
  from: LinePosition,
  to: LinePosition,
  text: string,
): { lines: string[]; caret: LinePosition } | null {
  const split = splitDefinitions(text)
  if (!split.definitions.length) return null
  const { body, definitions } = mergeDefinitions(definedReferences(lines), split.body, split.definitions)
  const tail = lines[to.line].slice(to.offset)
  const written = (lines[from.line].slice(0, from.offset) + body + tail).split('\n')
  const caret = { line: from.line + written.length - 1, offset: written[written.length - 1].length - tail.length }
  const next = [...lines.slice(0, from.line), ...written, ...lines.slice(to.line + 1)]
  return { lines: appendDefinitions(next, definitions), caret }
}

// -----------------------------------------------------------------------------
// Ediciones retocadas: los datos van enteros y lo que llega con datos los aparta
// -----------------------------------------------------------------------------

/** Un cambio retocado: borra `before` letras más por delante y `after` más por detrás, y escribe `insert`. */
interface Retouch {
  change: TextChange
  before: number
  after: number
  insert: string
}

/** La edición con sus cambios retocados y la selección donde le toca ahora. */
function retouched(edit: TextEdit, retouches: readonly Retouch[]): TextEdit {
  const order = [...retouches].sort((a, b) => a.change.from - b.change.from)
  const move = (pos: number): number => {
    let shift = 0
    let delta = 0
    for (const { change, before, after, insert } of order) {
      const start = change.from + delta
      const end = start + change.insert.length
      const grown = insert.length - change.insert.length
      if (pos > start - before) shift -= Math.min(before, pos - (start - before))
      if (pos > start) {
        // Lo que se escribía sigue al final (se le antepuso algo) o es otro texto: el cursor no pasa de él.
        if (pos >= end || insert.endsWith(change.insert)) shift += grown
        else shift += Math.min(pos - start, insert.length) - (pos - start)
      }
      if (pos > end) shift -= Math.min(after, pos - end)
      delta += change.insert.length - (change.to - change.from)
    }
    return pos + shift
  }
  return {
    changes: retouches.map(({ change, before, after, insert }) => ({ from: change.from - before, to: change.to + after, insert })),
    anchor: move(edit.anchor),
    head: move(edit.head),
  }
}

/**
 * Los datos incrustados van enteros: un borrado que los corta se los lleva
 * todos, y lo que se escribe pegado detrás se separa con un espacio para que
 * no pase a formar parte de ellos. Si no hay nada que retocar, devuelve `edit`.
 */
export function guardPayloads(lines: readonly string[], edit: TextEdit, locate: (flat: number) => LinePosition): TextEdit {
  let touched = false
  const retouches = edit.changes.map((change): Retouch => {
    const from = locate(change.from)
    const line = lines[from.line] ?? ''
    let before = 0
    let after = 0
    if (change.to > change.from) {
      if (line.length >= PAYLOAD_MIN) before = from.offset - payloadEdge(line, from.offset, -1)
      const to = locate(change.to)
      const last = lines[to.line] ?? ''
      if (last.length >= PAYLOAD_MIN) after = payloadEdge(last, to.offset, 1) - to.offset
    }
    const glued = line.length >= PAYLOAD_MIN && joinsPayload(change.insert) && endsPayload(line, from.offset - before)
    if (before || after || glued) touched = true
    return { change, before, after, insert: glued ? ` ${change.insert}` : change.insert }
  })
  return touched ? retouched(edit, retouches) : edit
}

/**
 * Si lo que escribe `edit` trae definiciones de datos al final (una imagen
 * pegada, un texto copiado con sus imágenes), las aparta: la edición escribe
 * solo el texto y las definiciones se devuelven para añadirlas al final de la
 * nota. `null` si no trae ninguna. Los textos de menos de `min` letras no se
 * miran: es algo que se teclea.
 */
export function unpackCarried(lines: readonly string[], edit: TextEdit, min = PAYLOAD_MIN): { edit: TextEdit; definitions: CarriedDefinition[] } | null {
  let existing: Map<string, string> | null = null
  let definitions: CarriedDefinition[] = []
  let found = false
  const retouches = edit.changes.map((change): Retouch => {
    const same = { change, before: 0, after: 0, insert: change.insert }
    if (change.insert.length < min || !change.insert.includes(MARKER)) return same
    const split = splitDefinitions(change.insert)
    // Unas definiciones solas se quedan donde se escriben.
    if (!split.definitions.length || !split.body.trim()) return same
    existing ??= definedReferences(lines)
    const merged = mergeDefinitions(existing, split.body, split.definitions)
    for (const definition of merged.definitions) existing.set(referenceKey(definition.label), definition.target)
    definitions = definitions.concat(merged.definitions)
    found = true
    return { ...same, insert: merged.body }
  })
  return found ? { edit: retouched(edit, retouches), definitions } : null
}

// -----------------------------------------------------------------------------
// El pie de la nota: los datos cierran el texto, y se sigue escribiendo encima
// -----------------------------------------------------------------------------

const isBlank = (line: string) => line.trim() === ''
const isDataLine = (line: string) => line.length >= PAYLOAD_MIN && dataDefinition(line) !== null

/** Dónde acaba lo que se lee antes de los datos que empiezan en la línea `first`; `null` si no hay nada. */
function proseEndBefore(lines: readonly string[], first: number): LinePosition | null {
  if (first === 0) return null
  // La última línea en blanco solo separa: el texto acaba en la de antes.
  const line = first > 1 && isBlank(lines[first - 1]) ? first - 2 : first - 1
  return { line, offset: lines[line].length }
}

/** El final de lo que se lee en una nota que acaba en los datos de sus imágenes; `null` si no acaba en ellos. */
export function proseEnd(lines: readonly string[]): LinePosition | null {
  let end = lines.length
  while (end > 0 && isBlank(lines[end - 1])) end--
  let first = end
  while (first > 0 && isDataLine(lines[first - 1])) first--
  return first === end ? null : proseEndBefore(lines, first)
}

/** ¿Escribir `insert` en esa columna de una línea de datos es retocar su etiqueta? */
const editsLabel = (line: string, offset: number, insert: string) =>
  offset > 0 && offset <= line.indexOf(']:') && !/\n|!\[/.test(insert)

/**
 * Lo que se escribe, pega o suelta en una línea que guarda los datos de una
 * imagen (`[etiqueta]: data:…`) la rompería: va al final del texto que tiene
 * encima, en un párrafo suyo. Si no hay nada que mover, devuelve `edit`. Con
 * `labels` (el Markdown a la vista) se puede retocar la etiqueta.
 */
export function keepDataLines(
  lines: readonly string[],
  edit: TextEdit,
  locate: (flat: number) => LinePosition,
  flatOf: (position: LinePosition) => number,
  labels = false,
): TextEdit {
  const moved = new Map<number, { skipped: number; lead: string }>()
  const changes = edit.changes.map((change, index): TextChange => {
    if (change.to > change.from || !change.insert) return change
    const at = locate(change.from)
    const line = lines[at.line] ?? ''
    if (!isDataLine(line) || (labels && editsLabel(line, at.offset, change.insert))) return change
    let first = at.line
    while (first > 0 && isDataLine(lines[first - 1])) first--
    const end = proseEndBefore(lines, first)
    const text = change.insert.replace(/^\n+/, '')
    const lead = end && !isBlank(lines[end.line]) ? '\n\n' : ''
    // Los datos no pueden ir pegados a un párrafo: en otros editores serían parte de él.
    const tail = !end ? '\n\n' : end.line + 1 === first ? '\n' : ''
    let from = flatOf(end ?? { line: first, offset: 0 })
    // Si justo ahí se borra algo (mover ese texto), en su lugar.
    for (const other of edit.changes) if (other.from < from && from < other.to) from = other.from
    moved.set(index, { skipped: change.insert.length - text.length, lead })
    return { from, to: from, insert: lead + text + tail }
  })
  if (!moved.size) return edit
  /** Dónde empieza el cambio `index` en el texto ya cambiado. */
  const startOf = (all: readonly TextChange[], index: number) => all.reduce((at, { from, to, insert }, i) => {
    const before = from < all[index].from || (from === all[index].from && to === from && i < index)
    return i !== index && before ? at + insert.length - (to - from) : at
  }, all[index].from)
  const move = (pos: number): number => {
    let rest = pos
    for (const [index, { skipped, lead }] of moved) {
      const start = startOf(edit.changes, index)
      const { length } = edit.changes[index].insert
      if (pos >= start && pos <= start + length) return startOf(changes, index) + lead.length + Math.max(0, pos - start - skipped)
      if (pos > start) rest -= length
    }
    for (const index of moved.keys()) if (startOf(changes, index) < rest) rest += changes[index].insert.length
    return rest
  }
  return { changes, anchor: move(edit.anchor), head: move(edit.head) }
}

// -----------------------------------------------------------------------------
// Limpieza: unos datos que ya nadie usa
// -----------------------------------------------------------------------------

/** Etiquetas de las imágenes por referencia que `text` trae enteras. */
function imageLabels(text: string): Set<string> {
  const labels = new Set<string>()
  if (!text.includes('![')) return labels
  for (const line of text.split('\n')) {
    if (line.length >= PAYLOAD_MIN && dataDefinition(line)) continue
    for (const image of imagesIn(line)) if (image.kind === 'reference') labels.add(referenceKey(image.src))
  }
  return labels
}

/** Quita la línea `at` y, si deja un hueco doble al final del texto, también el hueco. */
function removeDefinitionLine(lines: string[], at: number): void {
  lines.splice(at, 1)
  const gap = at > 0 && lines[at - 1].trim() === ''
  const after = at >= lines.length || lines[at].trim() === ''
  const before = at < 2 || dataDefinition(lines[at - 2]) === null
  if (gap && after && before) lines.splice(at - 1, 1)
}

/**
 * Tras borrar `removed` de la nota: las líneas sin las definiciones de datos
 * de las imágenes que iban en lo borrado y ya nadie usa. Si no sobra ninguna,
 * devuelve las mismas `lines`.
 */
export function dropOrphans(lines: string[], removed: string): string[] {
  const candidates = imageLabels(removed)
  if (!candidates.size) return lines
  const definitions: number[] = []
  const rest: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const definition = lines[i].includes(']:') ? dataDefinition(lines[i]) : null
    if (definition && candidates.has(referenceKey(definition.label))) definitions.push(i)
    else rest.push(lines[i])
  }
  if (!definitions.length) return lines
  const used = usedLabels(rest.join('\n'))
  const next = [...lines]
  let dropped = false
  for (const at of definitions.reverse()) {
    if (used.has(referenceKey(dataDefinition(lines[at])!.label))) continue
    removeDefinitionLine(next, at)
    dropped = true
  }
  return dropped ? next : lines
}

// -----------------------------------------------------------------------------
// Meter en la nota las imágenes enlazadas, y sacarlas a archivos
// -----------------------------------------------------------------------------

const REMOTE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i

/** ¿Es una imagen que vive en un archivo aparte (ni de internet ni dentro de la nota)? */
const isLinkedFile = (src: string): boolean => src !== '' && !REMOTE.test(src)

/** Imágenes de una línea que no van por referencia: las que apuntan a un archivo o llevan los datos a la vista. */
function directImages(line: string): ImageRef[] {
  return line.includes('![') ? imagesIn(line).filter((image) => image.kind !== 'reference') : []
}

/** Rutas de las imágenes de la nota que viven en archivos aparte, sin repetir y en orden. */
export function linkedImages(lines: readonly string[]): string[] {
  const skipped = skippedLines(lines as string[])
  const found = new Set<string>()
  lines.forEach((line, i) => {
    if (skipped.has(i)) return
    for (const image of directImages(line)) if (isLinkedFile(image.src)) found.add(image.src)
    const definition = line.includes(']:') ? parseReferenceDefinition(line) : null
    if (definition && isLinkedFile(definition.target) && isImagePath(definition.target)) found.add(definition.target)
  })
  return [...found]
}

/**
 * La nota con sus imágenes dentro: cada una enlazada cuyos datos están en
 * `loaded` (ruta → `data:…`), y las que llevaban los datos a la vista, pasan a
 * `![pie][etiqueta]` con su definición al final. `count`: cuántas cambiaron.
 */
export function embedLinked(lines: readonly string[], loaded: ReadonlyMap<string, string>, fallback = 'image'): { lines: string[]; count: number } {
  const skipped = skippedLines(lines as string[])
  const taken = definedReferences(lines)
  const labels = new Map<string, string>()
  for (const [key, target] of taken) if (isDataUrl(target) && !labels.has(target)) labels.set(target, key)
  const added: CarriedDefinition[] = []
  const labelFor = (data: string, name: string): string => {
    let label = labels.get(data)
    if (label === undefined) {
      label = freeLabel(labelFromName(name, fallback), taken)
      labels.set(data, label)
      taken.set(referenceKey(label), data)
      added.push({ label, target: data })
    }
    return label
  }
  let count = 0
  const next = lines.map((line, i) => {
    if (skipped.has(i)) return line
    let text = ''
    let at = 0
    for (const image of directImages(line)) {
      const data = isDataUrl(image.src) ? image.src : loaded.get(image.src)
      if (data === undefined) continue
      const label = labelFor(data, isDataUrl(image.src) ? image.alt : image.src)
      text += `${line.slice(at, image.from)}![${line.slice(image.labelRange.from, image.labelRange.to)}][${label}]`
      at = image.to
      count++
    }
    text += line.slice(at)
    const definition = text.includes(']:') ? parseReferenceDefinition(text) : null
    const data = definition && !isDataUrl(definition.target) ? loaded.get(definition.target) : undefined
    if (definition && data !== undefined) {
      text = text.slice(0, definition.from) + data + text.slice(definition.to)
      count++
    }
    return text
  })
  return { lines: count ? appendDefinitions(next, added) : [...lines], count }
}

export interface EmbeddedImage {
  /** La etiqueta, o `''` si los datos van a la vista (`![pie](data:…)`). */
  label: string
  /** Un nombre para su archivo, sin extensión. */
  name: string
  /** `data:image/…;base64,…`. */
  data: string
}

/** Las imágenes que la nota lleva dentro, sin repetir. */
export function embeddedImages(lines: readonly string[], fallback = 'image'): EmbeddedImage[] {
  const skipped = skippedLines(lines as string[])
  const found = new Map<string, EmbeddedImage>()
  lines.forEach((line, i) => {
    if (skipped.has(i)) return
    const definition = line.includes(']:') ? dataDefinition(line) : null
    if (definition) {
      if (!found.has(definition.target)) found.set(definition.target, { label: definition.label, name: labelFromName(definition.label, fallback), data: definition.target })
      return
    }
    for (const image of directImages(line)) {
      if (isDataUrl(image.src) && !found.has(image.src)) found.set(image.src, { label: '', name: labelFromName(image.alt, fallback), data: image.src })
    }
  })
  return [...found.values()].filter(({ data }) => payloadInfo(data).mime.startsWith('image/'))
}

const encodePath = (path: string) => encodeURI(path.replace(/\\/g, '/')).replace(/\(/g, '%28').replace(/\)/g, '%29')

/** Una imagen enlazada con su pie y su tamaño: `![[foto.png|pie|300]]` o `![pie|300](foto.png)`. */
export function linkedImageMarkdown(path: string, caption: string, style: 'wikilink' | 'markdown' = 'wikilink'): string {
  if (style === 'wikilink') return `![[${path.replace(/\\/g, '/')}${caption ? `|${caption}` : ''}]]`
  return `![${caption}](${encodePath(path)})`
}

/**
 * Lo contrario de `embedLinked`: cada imagen cuyos datos están en `saved`
 * (`data:…` → ruta de su archivo) pasa a enlazar el archivo, y su definición se
 * va. `count`: cuántas imágenes dejaron de ir dentro.
 */
export function extractEmbedded(
  lines: readonly string[],
  saved: ReadonlyMap<string, string>,
  style: 'wikilink' | 'markdown' = 'wikilink',
): { lines: string[]; count: number } {
  const skipped = skippedLines(lines as string[])
  const paths = new Map<string, string>()
  const dropped: number[] = []
  lines.forEach((line, i) => {
    if (skipped.has(i) || !line.includes(']:')) return
    const definition = dataDefinition(line)
    const path = definition ? saved.get(definition.target) : undefined
    if (!definition || path === undefined) return
    dropped.push(i)
    if (!paths.has(referenceKey(definition.label))) paths.set(referenceKey(definition.label), path)
  })
  let count = dropped.length
  const next = lines.map((line, i) => {
    if (skipped.has(i) || !line.includes('![') || (line.length >= PAYLOAD_MIN && dataDefinition(line))) return line
    let text = line
    for (const image of imagesIn(line).reverse()) {
      const path = image.kind === 'reference' ? paths.get(referenceKey(image.src)) : isDataUrl(image.src) ? saved.get(image.src) : undefined
      if (path === undefined) continue
      if (image.kind !== 'reference') count++
      const caption = line.slice(image.labelRange.from, image.labelRange.to)
      text = text.slice(0, image.from) + linkedImageMarkdown(path, caption, style) + text.slice(image.to)
    }
    return text
  })
  for (const at of dropped.reverse()) removeDefinitionLine(next, at)
  return { lines: count ? next : [...lines], count }
}
