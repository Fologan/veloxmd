// =============================================================================
// Una nota en un PNG. Las fotos son los píxeles, todas en una hoja y a su
// tamaño; el Markdown va en un bloque de texto del propio PNG, legible con
// cualquier programa que enseñe los datos de una imagen, y dice qué trozo de la
// hoja es cada foto:
//
//   ![Pie de foto][playa]
//   …
//   [playa]: #xywh=40,40,2000,1660
//
// Un bloque ```html también puede ir dibujado en la hoja; su sitio se apunta en
// su valla (```html #xywh=…) y el código sigue debajo, que es lo que se abre.
//
// Abierta en el editor es una nota con las fotos dentro (`data:…`), como las de
// `features/images/embedded.ts`: aquí se pasa de una forma a la otra.
// =============================================================================

import { parseReferenceDefinition } from '../../reference-definitions.js'
import { htmlFences, mapHtmlFences } from '../html/fences.js'
import { blobDataUrl, embeddedFile, loadLinkedImages, type LoadImage } from '../images/attachments.js'
import { embedLinked, embeddedImages, isDataUrl, linkedImages } from '../images/embedded.js'
import { shrunkSize } from '../images/resize.js'
import { skippedLines } from '../spelling/words.js'
import { fitsInPng, layOut, parseTileTarget, tileTarget, type Sheet, type Size, type Tile } from './layout.js'
import { cropPixels, cutPixels, isAnimated, nativeCutter, readPixels, type Crop, type Cutter, type ImagePixels } from './pixels.js'
import { FULL_QUALITY, compressedLook, type Span } from './loss.js'
import { decodePng, encodePng, hasTextChunk, pngInfo, readChunks, readTextChunk, replaceText, textChunk } from './png.js'
import { findFramed } from './rescue.js'

/** Cómo se llama en el PNG el bloque que lleva la nota. */
export const NOTE_KEYWORD = 'markdown'

/** ¿Lleva este archivo una nota dentro? */
export const hasNotePng = (bytes: Uint8Array): boolean => hasTextChunk(bytes, NOTE_KEYWORD)

/** El PNG de una nota y dónde está en él cada foto (por sus datos `data:…`) y cada bloque HTML (por `pageKey`). Sirve para volver a guardarla. */
export interface NoteSheet {
  png: Uint8Array<ArrayBuffer>
  tiles: ReadonlyMap<string, Tile>
  /** Los bloques HTML que no se pudieron dibujar: no se vuelve a intentar mientras no cambien. */
  undrawn?: ReadonlySet<string>
}

/** Cómo se reconoce un bloque HTML entre las fotos: por su código. */
const pageKey = (code: string) => `html\n${code}`

/** El texto línea a línea, con cada destino de definición que `next` quiera cambiar. */
function mapTargets(text: string, next: (target: string) => string | null | undefined): string {
  const lines = text.split('\n')
  const skipped = skippedLines(lines)
  return lines
    .map((line, i) => {
      const definition = !skipped.has(i) && line.includes(']:') ? parseReferenceDefinition(line) : null
      const target = definition ? next(definition.target) : null
      return definition && typeof target === 'string' ? line.slice(0, definition.from) + target + line.slice(definition.to) : line
    })
    .join('\n')
}

// -----------------------------------------------------------------------------
// Guardar
// -----------------------------------------------------------------------------

/** Las fotos no caben en un PNG que se pueda abrir en cualquier sitio. */
export class NotePngTooLarge extends Error {
  constructor(readonly size: Size) {
    super(`A ${size.width} × ${size.height} PNG is too large`)
    this.name = 'NotePngTooLarge'
  }
}

/** Cómo van las fotos en el PNG. Sin nada: a su tamaño y sin cambiar ni un píxel. */
export interface PngLook {
  /** Reduce las fotos cuyo lado mayor pase de esto (y más, si aun así no caben). */
  maxSide?: number
  /** De 1 a 100. Por debajo de 100 pesa menos, a cambio de retocar un poco los colores. Una foto que así no ahorra no se toca. */
  quality?: number
}

export interface PrepareNoteOptions {
  /** Da las imágenes que la nota enlaza en archivos: pasan a ir dentro. */
  load?: LoadImage
  /** Nombre para una imagen que no tiene. */
  fallbackName?: string
  /** Da el PNG de un bloque ```html (`pagePicture`), para que también se vea en la hoja. Sin esto va solo su código. */
  drawPage?: (code: string) => Promise<Blob | null>
}

export interface WriteNoteOptions extends PrepareNoteOptions, PngLook {
  /** El PNG de la última vez: si las fotos son las mismas, solo cambia el texto. */
  sheet?: NoteSheet | null
}

export interface WrittenNote {
  /** La nota como queda abierta: con todas sus fotos dentro. */
  text: string
  sheet: NoteSheet
  /** Imágenes enlazadas que no se encontraron: siguen enlazadas. */
  missing: string[]
  /** Imágenes que no se pudieron leer: van en el texto, tal como estaban. */
  unread: number
  /** Imágenes que se movían y se quedaron en su primer fotograma. */
  stilled: number
  /** Bloques HTML que no se pudieron dibujar: va su código, sin su foto. */
  undrawn: number
  /** Lo que mide el lado mayor de la foto más grande, sin reducir. */
  longest: number
}

interface Photo {
  /** Sus datos `data:…`, o la clave de su bloque HTML. */
  data: string
  /** ¿Es un bloque HTML? Se reduce por el ancho: es alto, y por el alto no se leería. */
  page: boolean
  file: Blob
  size: Size
  opaque: boolean
  /** Los píxeles, si caben a la espera; si no, se vuelven a leer cuando toca. */
  pixels: ImagePixels | null
  /** ¿Pesa bastante menos con esta calidad? */
  pays: (quality: number) => Promise<boolean>
}

/** Los píxeles que se guardan entre medir las fotos y escribirlas. */
const KEPT_BYTES = 160 * 1024 * 1024

const sameSize = (a: Size, b: Size) => a.width === b.width && a.height === b.height

interface SheetPlan {
  sheet: Sheet
  /** Lo que mide cada foto en la hoja. */
  sizes: Size[]
}

/** La hoja más grande que cabe: con `maxSide`, las fotos se reducen lo que haga falta. */
function fitSheet(photos: readonly Photo[], maxSide: number | undefined): SheetPlan {
  for (let limit = maxSide; ; limit = limit && limit * 0.85) {
    const sizes = photos.map(({ size, page }) => {
      const longest = limit && page ? (limit * Math.max(size.width, size.height)) / size.width : limit
      return (longest && shrunkSize(size.width, size.height, longest)) || size
    })
    const sheet = layOut(sizes)
    if (fitsInPng(sheet)) return { sheet, sizes }
    if (!limit || limit < 64) throw new NotePngTooLarge(sheet)
  }
}

const BAND_ROWS = 16

/** Unas filas de una imagen para hacerse una idea del resto: franjas repartidas por igual, o todas si son pocas. */
function sampleRows(width: number, height: number, maxPixels: number): number[] {
  const bands = Math.max(1, Math.round(maxPixels / width / BAND_ROWS))
  if (bands * BAND_ROWS >= height) return Array.from({ length: height }, (_, y) => y)
  // Cada franja, en medio de la parte que le toca.
  return Array.from({ length: bands * BAND_ROWS }, (_, i) => {
    const band = Math.floor(i / BAND_ROWS)
    return Math.floor(((band + 0.5) * height) / bands - BAND_ROWS / 2) + (i % BAND_ROWS)
  })
}

/** Copia `width` píxeles RGBA, desde el byte `at`, a partir del píxel `x` de una fila. */
function setPixels(row: Uint8Array, x: number, data: Uint8ClampedArray | Uint8Array, at: number, width: number, alpha: boolean) {
  if (alpha) return row.set(data.subarray(at, at + width * 4), x * 4)
  for (let out = x * 3; out < (x + width) * 3; out += 3, at += 4) {
    row[out] = data[at]
    row[out + 1] = data[at + 1]
    row[out + 2] = data[at + 2]
  }
}

const PHOTO_SAMPLE_PIXELS = 250_000
/** Por menos de esto no se retocan los colores de una foto. */
const LEAST_SAVING = 0.05

/**
 * Dice si merece la pena comprimir una foto. Las de colores lisos (capturas,
 * dibujos) ya ocupan lo mínimo: retocarlas las dejaría igual o más pesadas.
 */
function savingJudge({ width, height, data, opaque }: ImagePixels): Photo['pays'] {
  const picked = sampleRows(width, height, PHOTO_SAMPLE_PIXELS)
  const rows = new Uint8Array(picked.length * width * 4)
  picked.forEach((y, i) => rows.set(data.subarray(y * width * 4, (y + 1) * width * 4), i * width * 4))
  const weights = new Map<number, Promise<number>>()
  const weigh = (quality: number) => {
    let weight = weights.get(quality)
    if (!weight) {
      weight = encodePng({
        width,
        height: picked.length,
        alpha: !opaque,
        quality,
        fill: (row, y) => setPixels(row, 0, rows, y * width * 4, width, !opaque),
        loose: () => [[0, width]],
      }).then((png) => png.length)
      weights.set(quality, weight)
    }
    return weight
  }
  return async (quality) => quality < FULL_QUALITY && (await weigh(quality)) < (await weigh(FULL_QUALITY)) * (1 - LEAST_SAVING)
}

/** Cómo se comprime una hoja en la que solo ahorran las fotos de `pays`. El muro y las líneas no se retocan nunca. */
const lossFor = (tiles: readonly Tile[], pays: readonly boolean[], quality: number | undefined) => ({
  quality: pays.some(Boolean) ? quality : FULL_QUALITY,
  looseAt: (y: number) => tiles.flatMap(({ x, y: top, w, h }, i): Span[] => (pays[i] && y >= top && y < top + h ? [[x, x + w]] : [])),
})

const LINE_COLOR = 0x33
const WALL_COLOR = 0xff

/** Pinta la hoja fila a fila, de arriba abajo. Cada foto se tiene lista solo mientras hace falta. */
function sheetPainter(photos: readonly Photo[], { sheet, sizes }: SheetPlan, { spend }: { spend: boolean }) {
  const { tiles, line } = sheet
  const alpha = photos.some((photo) => !photo.opaque)
  const step = alpha ? 4 : 3
  const ready: Array<ImagePixels | null> = photos.map(() => null)

  const load = async (i: number) => {
    const { file, pixels, size } = photos[i]
    const whole = sameSize(sizes[i], size)
    ready[i] = pixels && whole ? pixels : await readPixels(file, whole ? undefined : sizes[i])
    if (spend) photos[i].pixels = null
    if (!ready[i]) throw new Error('An image could not be read again')
  }

  const draw = (row: Uint8Array, y: number) => {
    row.fill(WALL_COLOR)
    tiles.forEach(({ x, y: top, w, h }, i) => {
      if (y < top - line || y >= top + h + line) return
      const edge = (from: number, to: number) => {
        for (let at = from * step; at < to * step; at++) row[at] = alpha && (at & 3) === 3 ? 255 : LINE_COLOR
      }
      if (y < top || y >= top + h) return edge(x - line, x + w + line)
      edge(x - line, x)
      edge(x + w, x + w + line)
      setPixels(row, x, ready[i]!.data, (y - top) * w * 4, w, alpha)
    })
  }

  return {
    alpha,
    fill(row: Uint8Array, y: number): void | Promise<void> {
      const waiting: number[] = []
      tiles.forEach((tile, i) => {
        const inside = y >= tile.y && y < tile.y + tile.h
        if (!inside) ready[i] = null
        else if (!ready[i]) waiting.push(i)
      })
      if (!waiting.length) return draw(row, y)
      return Promise.all(waiting.map(load)).then(() => draw(row, y))
    },
  }
}

/** Unas cuantas franjas de la hoja, para saber lo que pesará sin escribirla entera. */
interface Sample {
  width: number
  height: number
  alpha: boolean
  rows: Uint8Array
  /** Qué filas de la hoja son. */
  picked: number[]
  /** Cuántas veces cabe la muestra en la hoja. */
  times: number
}

const SAMPLE_PIXELS = 2_000_000

async function takeSample(photos: readonly Photo[], plan: SheetPlan): Promise<Sample> {
  const { width, height } = plan.sheet
  const painter = sheetPainter(photos, plan, { spend: false })
  const picked = sampleRows(width, height, SAMPLE_PIXELS)
  const size = width * (painter.alpha ? 4 : 3)
  const rows = new Uint8Array(size * picked.length)
  for (const [i, y] of picked.entries()) await painter.fill(rows.subarray(i * size, (i + 1) * size), y)
  return { width, height: picked.length, alpha: painter.alpha, rows, picked, times: height / picked.length }
}

/** ¿Lleva la nota justo las fotos de `sheet`? Una de más o de menos obliga a rehacer la hoja. */
const sameImages = ({ tiles, undrawn }: NoteSheet, wanted: readonly string[]) =>
  tiles.size + (undrawn?.size ?? 0) === wanted.length && wanted.every((data) => tiles.has(data) || undrawn?.has(data))

/** Un trozo de foto, antes y después. `after` mide menos si las fotos se reducen: enseña la misma parte. */
export interface PngPeek {
  before: Crop
  after: Crop
}

/** Una nota lista para guardarse en un PNG: se puede saber cuánto pesará y cómo se verá antes de escribirlo. */
export interface NoteDraft {
  /** Las imágenes que irían dentro, contando los bloques HTML dibujados. */
  images: number
  /** ¿Lleva las mismas fotos que esta hoja? Entonces guardar solo cambia el texto. */
  holds: (sheet: NoteSheet) => boolean
  /** Las fotos que se pudieron leer, el lado mayor de la más grande y si caben a su tamaño en un PNG. */
  measure: () => Promise<{ sizes: Size[]; longest: number; fits: boolean }>
  /** Lo que pesará el PNG, más o menos, y cuántas fotos cambian de color al comprimir. Lanza `NotePngTooLarge` si no cabe. */
  weigh: (look: PngLook) => Promise<{ bytes: number; retouched: number }>
  /** Un trozo de `size` píxeles de la foto `index`, con el centro en `center` (de 0 a 1, a lo ancho y a lo alto). */
  peek: (index: number, look: PngLook, center: { x: number; y: number }, size: Size) => Promise<PngPeek | null>
  /** Escribe el PNG. Con la `sheet` de la última vez, si las fotos son las mismas, los píxeles no se tocan. */
  write: (look: PngLook, sheet?: NoteSheet | null) => Promise<WrittenNote>
}

/** Filas y columnas de más que se comprimen alrededor de un trozo, para que empiece como en la hoja. */
const PEEK_MARGIN = 12

export async function prepareNotePng(text: string, options: PrepareNoteOptions = {}): Promise<NoteDraft> {
  const lines = text.split(/\r?\n/)
  const wanted = options.load ? linkedImages(lines) : []
  const loaded = options.load ? await loadLinkedImages(wanted, options.load) : new Map<string, string>()
  // También las que llevan los datos a la vista (`![pie](data:…)`) pasan al final.
  const inside = embedLinked(lines, loaded, options.fallbackName).lines
  const note = inside.join('\n')
  const missing = wanted.filter((path) => !loaded.has(path))
  const images = embeddedImages(inside, options.fallbackName).map(({ data }) => data)
  const pages = options.drawPage ? [...new Set(htmlFences(inside).map(({ code }) => code))].filter((code) => code.trim()) : []
  const wantedKeys = [...images, ...pages.map(pageKey)]

  const readPhotos = async () => {
    const photos: Photo[] = []
    const undrawn = new Set<string>()
    let unread = 0
    let stilled = 0
    let kept = 0
    const add = async (data: string, file: Blob | null, page: boolean) => {
      const pixels = file && (await readPixels(file))
      if (!file || !pixels) return false
      kept += pixels.data.length
      const size = { width: pixels.width, height: pixels.height }
      photos.push({ data, page, file, size, opaque: pixels.opaque, pixels: kept <= KEPT_BYTES ? pixels : null, pays: savingJudge(pixels) })
      return true
    }
    for (const data of images) {
      const file = embeddedFile(data, 'image')
      if (!(await add(data, file, false))) unread++
      else if (file && (await isAnimated(file))) stilled++
    }
    const drawn = await eachOf(pages, (code) => options.drawPage!(code))
    for (const [i, code] of pages.entries()) if (!(await add(pageKey(code), drawn[i], true))) undrawn.add(pageKey(code))
    // Lo que mide el lado que se reduciría: en un bloque HTML, su ancho.
    return { photos, unread, stilled, undrawn, longest: Math.max(0, ...photos.map(({ size, page }) => (page ? size.width : Math.max(size.width, size.height)))) }
  }
  let reading: ReturnType<typeof readPhotos> | null = null
  const read = () => (reading ??= readPhotos())

  const payingAt = (photos: readonly Photo[], quality = FULL_QUALITY) => Promise.all(photos.map((photo) => photo.pays(quality)))
  const tilesOf = (photos: readonly Photo[], { sheet }: SheetPlan) => new Map(photos.map(({ data }, i) => [data, sheet.tiles[i]]))
  const textBlock = (tiles: ReadonlyMap<string, Tile>) => textChunk(NOTE_KEYWORD, pointedText(note, tiles))

  const samples = new Map<number | undefined, Promise<Sample>>()
  // La última foto que se miró: volver a leerla en cada paso de la barra sería lento.
  let looked: { key: string; pixels: Promise<ImagePixels | null> } | null = null
  const lookAt = (index: number, photo: Photo, size: Size) => {
    if (photo.pixels && sameSize(size, photo.size)) return Promise.resolve(photo.pixels)
    const key = `${index} ${size.width}`
    if (looked?.key !== key) looked = { key, pixels: readPixels(photo.file, sameSize(size, photo.size) ? undefined : size) }
    return looked.pixels
  }

  return {
    images: wantedKeys.length,
    holds: (sheet) => sameImages(sheet, wantedKeys),

    async measure() {
      const { photos, longest } = await read()
      const sizes = photos.map(({ size }) => size)
      return { sizes, longest, fits: fitsInPng(layOut(sizes)) }
    },

    async weigh({ maxSide, quality }) {
      const { photos } = await read()
      const plan = fitSheet(photos, maxSide)
      if (!samples.has(maxSide)) samples.set(maxSide, takeSample(photos, plan))
      const { width, height, alpha, rows, picked, times } = await samples.get(maxSide)!
      const pays = await payingAt(photos, quality)
      const loss = lossFor(plan.sheet.tiles, pays, quality)
      const size = rows.length / height
      const png = await encodePng({
        width,
        height,
        alpha,
        quality: loss.quality,
        fill: (row, y) => row.set(rows.subarray(y * size, (y + 1) * size)),
        loose: (y) => loss.looseAt(picked[y]),
      })
      return {
        bytes: Math.round(png.length * times) + textBlock(tilesOf(photos, plan)).length,
        retouched: pays.filter(Boolean).length,
      }
    },

    async peek(index, { maxSide, quality = FULL_QUALITY }, center, size) {
      const { photos } = await read()
      const photo = photos[index]
      if (!photo) return null
      const small = fitSheet(photos, maxSide).sizes[index]
      const cut = async (from: Size, wanted: Size, retouch: number) => {
        const pixels = await lookAt(index, photo, from)
        if (!pixels) return null
        const w = Math.min(from.width, Math.max(1, Math.round(wanted.width)))
        const h = Math.min(from.height, Math.max(1, Math.round(wanted.height)))
        const x = Math.max(0, Math.min(from.width - w, Math.round(center.x * from.width - w / 2)))
        const y = Math.max(0, Math.min(from.height - h, Math.round(center.y * from.height - h / 2)))
        const left = Math.min(PEEK_MARGIN, x)
        const top = Math.min(PEEK_MARGIN, y)
        const wide = cropPixels(pixels, { x: x - left, y: y - top, w: w + left, h: h + top })
        const seen = { ...wide, data: compressedLook(wide.data, wide.width, wide.height, retouch) }
        return cropPixels(seen, { x: left, y: top, w, h })
      }
      const before = await cut(photo.size, size, FULL_QUALITY)
      const scale = small.width / photo.size.width
      const after = await cut(small, { width: size.width * scale, height: size.height * scale }, (await photo.pays(quality)) ? quality : FULL_QUALITY)
      return before && after && { before, after }
    },

    async write({ maxSide, quality }, sheet) {
      if (sheet && sameImages(sheet, wantedKeys)) {
        const longest = Math.max(0, ...[...sheet.tiles.values()].map(({ w, h }) => Math.max(w, h)))
        const png = replaceText(sheet.png, NOTE_KEYWORD, pointedText(note, sheet.tiles))
        return { text: note, sheet: { ...sheet, png }, missing, unread: 0, stilled: 0, undrawn: 0, longest }
      }
      const { photos, unread, stilled, undrawn, longest } = await read()
      const plan = fitSheet(photos, maxSide)
      const tiles = tilesOf(photos, plan)
      const { width, height } = plan.sheet
      const loss = lossFor(plan.sheet.tiles, await payingAt(photos, quality), quality)
      const png = await encodePng({ width, height, quality: loss.quality, loose: loss.looseAt, ...sheetPainter(photos, plan, { spend: true }) }, [textBlock(tiles)])
      return { text: note, sheet: { png, tiles, undrawn }, missing, unread, stilled, undrawn: undrawn.size, longest }
    },
  }
}

/** Guarda una nota en un PNG. Lanza `NotePngTooLarge` si sus fotos no caben. */
export async function writeNotePng(text: string, { sheet, ...options }: WriteNoteOptions = {}): Promise<WrittenNote> {
  return (await prepareNotePng(text, options)).write(options, sheet)
}

/** El sitio de un bloque HTML dibujado, al final de la cabecera de su valla. */
const PAGE_PLACE = /\s*(#xywh=\d+,\d+,\d+,\d+)$/

/** La nota como va en el PNG: donde estaban los datos de cada foto, su sitio en la hoja. */
function pointedText(note: string, tiles: ReadonlyMap<string, Tile>): string {
  const placed = mapHtmlFences(note, (info, code) => {
    const tile = tiles.get(pageKey(code))
    return tile && `${info.replace(PAGE_PLACE, '')} ${tileTarget(tile)}`
  })
  return mapTargets(placed, (target) => {
    const tile = isDataUrl(target) ? tiles.get(target) : undefined
    return tile && tileTarget(tile)
  })
}

// -----------------------------------------------------------------------------
// Abrir
// -----------------------------------------------------------------------------

export interface ReadNote {
  /** La nota con sus fotos dentro (`data:…`). */
  text: string
  sheet: NoteSheet
  /** ¿Está roto o cortado el archivo? El texto o las fotos pueden no ser los que eran. */
  damaged: boolean
  /** Fotos que la nota nombra y no se pudieron sacar. */
  lost: number
}

/** Cuántas fotos se recortan a la vez: más irían más rápido, pero cada una ocupa decenas de megas. */
const AT_ONCE = 3

/** Hace `work` con cada elemento, unos pocos a la vez, y da los resultados en su orden. */
async function eachOf<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await work(items[i])
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))
  return results
}

/** La nota que lleva un PNG, o `null` si no lleva ninguna. */
export async function readNotePng(bytes: Uint8Array<ArrayBuffer>): Promise<ReadNote | null> {
  if (!hasNotePng(bytes)) return null
  const chunks = readChunks(bytes)
  const info = pngInfo(chunks)
  let written: string | null = null
  for (const chunk of chunks) written ??= await readTextChunk(chunk, NOTE_KEYWORD)
  if (written === null || !info) return null
  written = written.replace(/\r\n/g, '\n')

  let damaged = chunks.some((chunk) => !chunk.ok) || chunks[chunks.length - 1].type !== 'IEND'
  const wanted = new Map<string, Tile>()
  let lost = 0
  mapTargets(written, (target) => {
    if (!target.startsWith('#xywh=')) return null
    const tile = parseTileTarget(target, info)
    if (tile) wanted.set(target, tile)
    else lost++
    return null
  })

  const cut = new Map<string, string>()
  const tiles = new Map<string, Tile>()
  const sheetSize = info
  // Un bloque HTML se vuelve a dibujar de su código: de su foto solo importa dónde está.
  written = mapHtmlFences(written, (info, code) => {
    const place = PAGE_PLACE.exec(info)
    const tile = place && parseTileTarget(place[1], sheetSize)
    if (tile) tiles.set(pageKey(code), tile)
    return place && info.slice(0, place.index)
  })
  if (wanted.size) {
    const native = info.alpha || damaged ? null : await nativeCutter(bytes)
    const exact = native ? null : await decodePng(bytes, chunks)
    if (exact && exact.rows < exact.height) damaged = true
    const cutter: Cutter | null = native?.cut ?? (exact && ((tile) => cutPixels(exact, tile)))
    const photos = await eachOf([...wanted.values()], async (tile) => {
      const readable = cutter && (!exact || tile.y + tile.h <= exact.rows)
      const photo = readable ? await cutter(tile) : null
      return photo && blobDataUrl(photo)
    })
    for (const [i, [target, tile]] of [...wanted].entries()) {
      const data = photos[i]
      if (data) {
        cut.set(target, data)
        tiles.set(data, tile)
      } else {
        lost++
      }
    }
    native?.close()
  }
  return { text: mapTargets(written, (target) => cut.get(target)), sheet: { png: bytes, tiles }, damaged, lost }
}

// -----------------------------------------------------------------------------
// Rescatar
// -----------------------------------------------------------------------------

/**
 * Las fotos de una nota en PNG que perdió su texto, en orden de lectura y como
 * `data:…`: se encuentran por el muro blanco y la línea que rodea a cada una.
 * Una imagen cualquiera da `[]`.
 */
export async function framedImages(file: Blob): Promise<string[]> {
  const pixels = await readPixels(file)
  if (!pixels) return []
  const photos: string[] = []
  for (const tile of findFramed(pixels)) {
    const photo = await cutPixels(pixels, tile)
    const data = photo && (await blobDataUrl(photo))
    if (data) photos.push(data)
  }
  return photos
}
