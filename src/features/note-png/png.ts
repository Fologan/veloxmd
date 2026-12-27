// =============================================================================
// PNG a mano, con lo que trae la plataforma (`CompressionStream`): los bloques
// del archivo, su texto (`iTXt`) y los píxeles, sin perder ni un valor (salvo
// que se pida comprimirlos: `loss.ts`). El lienzo no sirve para esto: redondea
// los colores de lo translúcido.
// =============================================================================

import { FULL_QUALITY, lossLimits, lossyRows, rowLimits, rowWeight, type Span } from './loss.js'

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** ¿Empiezan estos bytes como un PNG? */
export const isPng = (bytes: Uint8Array): boolean => bytes.length > 8 && SIGNATURE.every((value, i) => bytes[i] === value)

let crcTable: Uint32Array | null = null

/** La suma de control que lleva cada bloque (CRC-32), sobre `[from, to)`. */
export function crc32(bytes: Uint8Array, from = 0, to = bytes.length): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  const table = crcTable
  let c = 0xffffffff
  for (let i = from; i < to; i++) c = table[(c ^ bytes[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

// -----------------------------------------------------------------------------
// Bloques
// -----------------------------------------------------------------------------

export interface PngChunk {
  /** `IHDR`, `iTXt`, `IDAT`… */
  type: string
  /** Dónde empieza el bloque en el archivo (su longitud), y dónde acaba. */
  start: number
  end: number
  data: Uint8Array
  /** ¿Cuadra su suma de control? */
  ok: boolean
}

const typeAt = (bytes: Uint8Array, at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3])

/** Los bloques de un PNG, en orden. Uno cortado (archivo a medias) entra con lo que haya y `ok: false`. */
export function readChunks(bytes: Uint8Array): PngChunk[] {
  const chunks: PngChunk[] = []
  if (!isPng(bytes)) return chunks
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = 8; at + 8 <= bytes.length; ) {
    const from = at + 8
    const end = from + view.getUint32(at) + 4
    const type = typeAt(bytes, at + 4)
    if (end > bytes.length) {
      chunks.push({ type, start: at, end: bytes.length, data: bytes.subarray(from), ok: false })
      break
    }
    chunks.push({ type, start: at, end, data: bytes.subarray(from, end - 4), ok: crc32(bytes, at + 4, end - 4) === view.getUint32(end - 4) })
    if (type === 'IEND') break
    at = end
  }
  return chunks
}

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(data.length + 12)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) chunk[4 + i] = type.charCodeAt(i)
  chunk.set(data, 8)
  view.setUint32(data.length + 8, crc32(chunk, 4, data.length + 8))
  return chunk
}

export function joinBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}

const TEXT_CHUNK = 'iTXt'

/** El bloque estándar de texto UTF-8 de un PNG, sin comprimir: cualquier programa puede leerlo. */
export function textChunk(keyword: string, text: string): Uint8Array {
  // Tras el nombre: sin comprimir, sin idioma y sin nombre traducido.
  return pngChunk(TEXT_CHUNK, new TextEncoder().encode(`${keyword}\0\0\0\0\0${text}`))
}

/** ¿Es este el contenido de un bloque de texto llamado `keyword`? */
const isNamed = (data: Uint8Array, keyword: string): boolean =>
  data[keyword.length] === 0 && [...keyword].every((letter, i) => data[i] === letter.charCodeAt(0))

/** El texto de un bloque `iTXt` llamado `keyword`, o `null`. Las letras dañadas salen como `�`. */
export async function readTextChunk(chunk: PngChunk, keyword: string): Promise<string | null> {
  const { data } = chunk
  if (chunk.type !== TEXT_CHUNK || !isNamed(data, keyword)) return null
  const nameEnd = keyword.length
  const compressed = data[nameEnd + 1] === 1
  const languageEnd = data.indexOf(0, nameEnd + 3)
  const translatedEnd = languageEnd === -1 ? -1 : data.indexOf(0, languageEnd + 1)
  if (translatedEnd === -1) return null
  const text = data.subarray(translatedEnd + 1)
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(compressed ? await inflate(text) : text)
}

/** ¿Trae este archivo un texto llamado `keyword`? Solo salta de cabecera en cabecera: no lee los píxeles. */
export function hasTextChunk(bytes: Uint8Array, keyword: string): boolean {
  if (!isPng(bytes)) return false
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let at = 8; at + 8 <= bytes.length; at += view.getUint32(at) + 12) {
    const type = typeAt(bytes, at + 4)
    if (type === TEXT_CHUNK && isNamed(bytes.subarray(at + 8), keyword)) return true
    if (type === 'IEND') return false
  }
  return false
}

/** El mismo PNG con `text` en lugar de su texto `keyword`: los píxeles ni se tocan. */
export function replaceText(png: Uint8Array, keyword: string, text: string): Uint8Array<ArrayBuffer> {
  const chunks = readChunks(png)
  const own = (chunk: PngChunk) => chunk.type === TEXT_CHUNK && isNamed(chunk.data, keyword)
  const [header, ...rest] = chunks
  return joinBytes([
    png.subarray(0, header.end),
    textChunk(keyword, text),
    ...rest.filter((chunk) => !own(chunk)).map((chunk) => png.subarray(chunk.start, chunk.end)),
  ])
}

// -----------------------------------------------------------------------------
// Comprimir y descomprimir
// -----------------------------------------------------------------------------

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = []
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return joinBytes(parts)
    parts.push(value)
  }
}

type ByteStream = { readable: ReadableStream<Uint8Array>; writable: WritableStream<BufferSource> }

const PIECE_BYTES = 1 << 16

/** Lo descomprimido. De unos datos rotos o cortados, lo que se pudo leer antes del fallo. */
async function inflate(bytes: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new DecompressionStream('deflate') as ByteStream
  const writer = stream.writable.getWriter()
  const send = async () => {
    for (let at = 0; at < bytes.length; at += PIECE_BYTES) await writer.write(bytes.slice(at, at + PIECE_BYTES))
    await writer.close()
  }
  // El fallo se ve al leer; el del envío es el mismo.
  send().catch(() => {})
  const parts: Uint8Array[] = []
  const reader = stream.readable.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value)
    }
  } catch {
    // Hasta aquí llegó.
  }
  return joinBytes(parts)
}

/** Lo que se trabaja de un tirón antes de dejar respirar a la página. */
const SLICE_MS = 24
const BLOCK_BYTES = 1 << 18

const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

// -----------------------------------------------------------------------------
// Escribir los píxeles
// -----------------------------------------------------------------------------

export interface PngRows {
  width: number
  height: number
  /** ¿Lleva transparencia? Sin ella se escriben tres valores por píxel y no cuatro. */
  alpha: boolean
  /** Escribe la fila `y` en `row`: `width` × 3 valores, o × 4 con transparencia. */
  fill: (row: Uint8Array, y: number) => void | Promise<void>
  /** De 1 a 100. Por debajo de 100, los píxeles de `loose` se retocan un poco para que ocupen menos. */
  quality?: number
  /** Los tramos de la fila `y`, en píxeles, que se pueden retocar. Lo demás queda exacto. */
  loose?: (y: number) => readonly Span[]
}

/** Escribe filas dentro de lo que permite `quality`. Hay que dárselas en orden y con la siguiente, que cuenta para el tope. */
function looseWriter({ width, height, alpha, fill, quality = FULL_QUALITY, loose }: PngRows) {
  if (quality >= FULL_QUALITY || !loose) return null
  const step = alpha ? 4 : 3
  const size = width * step
  const rows = lossyRows(size, step)
  const limits = lossLimits(quality)
  const allowed = new Uint8Array(size)
  let [above, row, below] = [0, 1, 2].map(() => new Uint8Array(size))
  return async (y: number, out: Uint8Array, at: number) => {
    if (y === 0) await fill(row, 0)
    const last = y === height - 1
    const pending = last ? undefined : fill(below, y + 1)
    if (pending) await pending
    rowLimits(row, y ? above : row, last ? row : below, step, loose(y), limits, allowed)
    rows.write(row, allowed, out, at)
    ;[above, row, below] = [row, below, above]
  }
}

/**
 * Escribe en `out` la fila `row` como diferencia con sus vecinas, con el filtro
 * que deje los números más repetidos: es lo que hace que un PNG comprima bien.
 * Una foto que ya se comprimió vuelve a dar así con el filtro que tuvo, y no
 * recupera el peso al guardarla otra vez.
 */
function filterRow(row: Uint8Array, up: Uint8Array, step: number, tries: Uint8Array[], out: Uint8Array, at: number): void {
  const [sub, above, average, paeth] = tries
  const size = row.length
  for (let i = 0; i < size; i++) {
    const value = row[i]
    const a = i < step ? 0 : row[i - step]
    const b = up[i]
    const c = i < step ? 0 : up[i - step]
    sub[i] = value - a
    above[i] = value - b
    average[i] = value - ((a + b) >> 1)
    const pa = b > c ? b - c : c - b
    const pb = a > c ? a - c : c - a
    const both = a + b - c - c
    const pc = both < 0 ? -both : both
    paeth[i] = value - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
  }
  let best = 0
  let lightest = rowWeight(row)
  for (let i = 1; i < 5; i++) {
    const weight = rowWeight(tries[i - 1])
    if (weight < lightest) {
      lightest = weight
      best = i
    }
  }
  out[at] = best
  out.set(best === 0 ? row : tries[best - 1], at + 1)
}

/** Un PNG de 8 bits con las filas que da `rows` y los bloques `extra` antes de los píxeles. */
export async function encodePng(rows: PngRows, extra: readonly Uint8Array[] = []): Promise<Uint8Array<ArrayBuffer>> {
  const { width, height, alpha } = rows
  const step = alpha ? 4 : 3
  const size = width * step
  const stream = new CompressionStream('deflate') as ByteStream
  const writer = stream.writable.getWriter()
  const packed = collect(stream.readable)
  packed.catch(() => {})
  const perBlock = Math.max(1, Math.floor(BLOCK_BYTES / (size + 1)))
  const writeLoose = looseWriter(rows)
  const tries = [0, 1, 2, 3].map(() => new Uint8Array(size))
  let row = new Uint8Array(size)
  let up = new Uint8Array(size)
  let rested = performance.now()
  for (let y = 0; y < height; y += perBlock) {
    const count = Math.min(perBlock, height - y)
    const block = new Uint8Array(count * (size + 1))
    for (let i = 0; i < count; i++) {
      if (writeLoose) {
        await writeLoose(y + i, block, i * (size + 1))
        continue
      }
      const pending = rows.fill(row, y + i)
      if (pending) await pending
      filterRow(row, up, step, tries, block, i * (size + 1))
      ;[row, up] = [up, row]
    }
    await writer.write(block)
    if (performance.now() - rested > SLICE_MS) {
      await breathe()
      rested = performance.now()
    }
  }
  await writer.close()

  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 8
  header[9] = alpha ? 6 : 2
  return joinBytes([Uint8Array.from(SIGNATURE), pngChunk('IHDR', header), ...extra, pngChunk('IDAT', await packed), pngChunk('IEND', new Uint8Array(0))])
}

// -----------------------------------------------------------------------------
// Leer los píxeles
// -----------------------------------------------------------------------------

export interface Pixels {
  width: number
  height: number
  /** Rojo, verde, azul y opacidad de cada píxel, de arriba abajo. */
  data: Uint8Array | Uint8ClampedArray
}

export interface PngInfo {
  width: number
  height: number
  depth: number
  /** 0 grises, 2 color, 3 paleta, 4 grises con opacidad, 6 color con opacidad. */
  color: number
  interlaced: boolean
  /** ¿Puede tener píxeles que no sean opacos? */
  alpha: boolean
  /** ¿Trae un perfil de color que hay que aplicar para verlo como es? */
  profiled: boolean
  animated: boolean
}

export function pngInfo(chunks: readonly PngChunk[]): PngInfo | null {
  const header = chunks[0]
  if (header?.type !== 'IHDR' || header.data.length < 13) return null
  const view = new DataView(header.data.buffer, header.data.byteOffset, header.data.byteLength)
  const has = (type: string) => chunks.some((chunk) => chunk.type === type)
  const gamma = chunks.find((chunk) => chunk.type === 'gAMA')
  const usualGamma = !gamma || new DataView(gamma.data.buffer, gamma.data.byteOffset, 4).getUint32(0) === 45455
  return {
    width: view.getUint32(0),
    height: view.getUint32(4),
    depth: header.data[8],
    color: header.data[9],
    interlaced: header.data[12] !== 0,
    alpha: header.data[9] === 4 || header.data[9] === 6 || has('tRNS'),
    profiled: has('iCCP') || has('cICP') || (!has('sRGB') && !usualGamma),
    animated: has('acTL'),
  }
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }

/** ¿Sabe `decodePng` leer este PNG tal cual? Los demás (16 bits, entrelazados, con perfil de color) los lee el navegador. */
export const isPlainPng = (info: PngInfo): boolean =>
  !info.interlaced && !info.profiled && info.depth <= 8 && info.color in CHANNELS && info.width > 0 && info.height > 0

/** Deshace los filtros de cada fila, en el sitio. Devuelve cuántas filas salieron: se para en una que esté rota. */
async function unfilter(raw: Uint8Array, size: number, height: number, step: number): Promise<number> {
  let rested = performance.now()
  for (let y = 0; y < height; y++) {
    const at = y * (size + 1)
    const filter = raw[at]
    const from = at + 1
    const end = from + size
    const above = from - size - 1
    if (filter === 1) {
      for (let i = from + step; i < end; i++) raw[i] += raw[i - step]
    } else if (filter === 2) {
      if (y) for (let i = from, b = above; i < end; i++, b++) raw[i] += raw[b]
    } else if (filter === 3) {
      for (let i = from, b = above; i < end; i++, b++) raw[i] += ((i < from + step ? 0 : raw[i - step]) + (y ? raw[b] : 0)) >> 1
    } else if (filter === 4) {
      for (let i = from, up = above; i < end; i++, up++) {
        const a = i < from + step ? 0 : raw[i - step]
        const b = y ? raw[up] : 0
        const c = y && i >= from + step ? raw[up - step] : 0
        const pa = b > c ? b - c : c - b
        const pb = a > c ? a - c : c - a
        const both = a + b - c - c
        const pc = both < 0 ? -both : both
        raw[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
    } else if (filter !== 0) {
      return y
    }
    if ((y & 63) === 63 && performance.now() - rested > SLICE_MS) {
      await breathe()
      rested = performance.now()
    }
  }
  return height
}

export interface DecodedPng extends Pixels {
  /** Filas que se pudieron leer: menos que `height` si el archivo está cortado o roto. El resto queda transparente. */
  rows: number
}

/** Los píxeles de un PNG, valor por valor. `null` si es de los que lee el navegador (`isPlainPng`). */
export async function decodePng(bytes: Uint8Array, chunks = readChunks(bytes)): Promise<DecodedPng | null> {
  const info = pngInfo(chunks)
  if (!info || !isPlainPng(info)) return null
  const { width, height, depth, color } = info
  const channels = CHANNELS[color]
  const size = Math.ceil((width * channels * depth) / 8)
  const raw = await inflate(joinBytes(chunks.filter((chunk) => chunk.type === 'IDAT').map((chunk) => chunk.data)))
  const whole = Math.min(height, Math.floor(raw.length / (size + 1)))
  const rows = await unfilter(raw, size, whole, Math.max(1, (channels * depth) >> 3))

  const palette = chunks.find((chunk) => chunk.type === 'PLTE')?.data
  const clear = chunks.find((chunk) => chunk.type === 'tRNS')?.data
  if (color === 3 && !palette) return null
  const data = new Uint8Array(width * height * 4)
  // Un gris o un color concreto puede estar declarado como transparente.
  const clearGray = color === 0 && clear && clear.length >= 2 ? (clear[0] << 8) | clear[1] : -1
  const clearColor = color === 2 && clear && clear.length >= 6 ? [clear[1], clear[3], clear[5]] : null
  const grayScale = 255 / (2 ** depth - 1)
  const mask = 2 ** depth - 1
  let out = 0
  for (let y = 0; y < rows; y++) {
    const from = y * (size + 1) + 1
    for (let x = 0; x < width; x++, out += 4) {
      if (color === 6 || color === 2) {
        const i = from + x * channels
        data[out] = raw[i]
        data[out + 1] = raw[i + 1]
        data[out + 2] = raw[i + 2]
        if (color === 6) data[out + 3] = raw[i + 3]
        else data[out + 3] = clearColor && raw[i] === clearColor[0] && raw[i + 1] === clearColor[1] && raw[i + 2] === clearColor[2] ? 0 : 255
      } else if (color === 4) {
        const i = from + x * 2
        data[out] = data[out + 1] = data[out + 2] = raw[i]
        data[out + 3] = raw[i + 1]
      } else {
        const value = depth === 8 ? raw[from + x] : (raw[from + ((x * depth) >> 3)] >> (8 - depth - ((x * depth) & 7))) & mask
        if (color === 3) {
          data[out] = palette![value * 3]
          data[out + 1] = palette![value * 3 + 1]
          data[out + 2] = palette![value * 3 + 2]
          data[out + 3] = clear && value < clear.length ? clear[value] : 255
        } else {
          data[out] = data[out + 1] = data[out + 2] = Math.round(value * grayScale)
          data[out + 3] = value === clearGray ? 0 : 255
        }
      }
    }
  }
  return { width, height, data, rows }
}
