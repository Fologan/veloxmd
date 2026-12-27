// =============================================================================
// De una imagen cualquiera a sus píxeles, y de un trozo de píxeles a un PNG.
// Un PNG corriente se lee a mano, valor por valor; lo demás (JPEG, WebP, SVG…)
// lo lee el navegador, que además aplica su giro y su perfil de color.
// =============================================================================

import type { Size, Tile } from './layout.js'
import { decodePng, encodePng, isPng, pngInfo, readChunks, type Pixels } from './png.js'

export interface ImagePixels extends Pixels {
  /** ¿Sin nada de transparencia? */
  opaque: boolean
}

function isOpaque({ data }: Pixels): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false
  return true
}

function canvasOf({ width, height }: Size): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | null {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  return context ? { canvas, context } : null
}

const canvasPng = (canvas: HTMLCanvasElement) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))

interface Drawable extends Size {
  source: CanvasImageSource
  close: () => void
}

/** Un dibujo (SVG) que ya llena la columna se pasa a píxeles al doble, para que no pierda nitidez. */
const SHARP_DRAWING = 600

function loadDrawing(file: Blob): Promise<Drawable | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    const close = () => URL.revokeObjectURL(url)
    image.onerror = () => {
      close()
      resolve(null)
    }
    image.onload = () => {
      const width = image.naturalWidth || 300
      const height = image.naturalHeight || 150
      const scale = Math.max(width, height) >= SHARP_DRAWING ? 2 : 1
      resolve({ source: image, width: width * scale, height: height * scale, close })
    }
    image.src = url
  })
}

/** La imagen lista para dibujar, como la enseñaría el navegador. `null` si no sabe leerla. */
async function drawable(file: Blob): Promise<Drawable | null> {
  if (typeof createImageBitmap !== 'function') return null
  if (file.type === 'image/svg+xml') return loadDrawing(file)
  try {
    const bitmap = await createImageBitmap(file)
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
  } catch {
    return null
  }
}

/** Los píxeles de una imagen, a su tamaño o al que diga `size`. `null` si no se puede leer. */
export async function readPixels(file: Blob, size?: Size): Promise<ImagePixels | null> {
  if (!size) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const exact = isPng(bytes) ? await decodePng(bytes) : null
    if (exact && exact.rows === exact.height) return { ...exact, opaque: isOpaque(exact) }
  }
  const image = await drawable(file)
  if (!image) return null
  try {
    const target = size ?? { width: image.width, height: image.height }
    const surface = canvasOf(target)
    if (!surface) return null
    surface.context.imageSmoothingQuality = 'high'
    surface.context.drawImage(image.source, 0, 0, target.width, target.height)
    const pixels = { ...target, data: surface.context.getImageData(0, 0, target.width, target.height).data }
    return { ...pixels, opaque: isOpaque(pixels) }
  } catch {
    // Más grande de lo que cabe en un lienzo.
    return null
  } finally {
    image.close()
  }
}

/** ¿Se mueve? En un PNG solo cabe su primer fotograma. */
export async function isAnimated(file: Blob): Promise<boolean> {
  if (!/^image\/(gif|webp|a?png)$/.test(file.type)) return false
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (isPng(bytes)) return pngInfo(readChunks(bytes))?.animated ?? false
  const head = String.fromCharCode(...bytes.subarray(0, 1024))
  return file.type === 'image/gif' ? head.includes('NETSCAPE2.0') : head.includes('ANIM')
}

/** Corta un trozo de una hoja y lo da como PNG. */
export type Cutter = (tile: Tile) => Promise<Blob | null>

export interface Crop extends Pixels {
  data: Uint8ClampedArray<ArrayBuffer>
}

/** El trozo `tile` de unos píxeles. */
export function cropPixels(sheet: Pixels, { x, y, w, h }: Tile): Crop {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let row = 0; row < h; row++) {
    const from = ((y + row) * sheet.width + x) * 4
    data.set(sheet.data.subarray(from, from + w * 4), row * w * 4)
  }
  return { width: w, height: h, data }
}

/** El trozo `tile` de unos píxeles, como PNG y sin cambiar ni un valor. */
export async function cutPixels(sheet: Pixels, tile: Tile): Promise<Blob | null> {
  const { w, h } = tile
  const { data } = cropPixels(sheet, tile)
  const opaque = isOpaque({ width: w, height: h, data })
  // El lienzo es más rápido, pero redondea lo translúcido.
  const surface = opaque ? canvasOf({ width: w, height: h }) : null
  if (surface) {
    surface.context.putImageData(new ImageData(data, w, h), 0, 0)
    return canvasPng(surface.canvas)
  }
  const png = await encodePng({
    width: w,
    height: h,
    alpha: !opaque,
    fill: (row, line) => {
      const from = line * w * 4
      if (!opaque) return row.set(data.subarray(from, from + w * 4))
      for (let i = 0, at = from; i < row.length; i += 3, at += 4) {
        row[i] = data[at]
        row[i + 1] = data[at + 1]
        row[i + 2] = data[at + 2]
      }
    },
  })
  return new Blob([png], { type: 'image/png' })
}

/** Una hoja opaca y sana la lee y la corta el navegador, que es lo más rápido. `null` si no puede. */
export async function nativeCutter(png: Uint8Array<ArrayBuffer>): Promise<{ cut: Cutter; close: () => void } | null> {
  if (typeof createImageBitmap !== 'function') return null
  try {
    const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }), { colorSpaceConversion: 'none' })
    const cut: Cutter = async ({ x, y, w, h }) => {
      const surface = canvasOf({ width: w, height: h })
      if (!surface) return null
      surface.context.drawImage(bitmap, -x, -y)
      return canvasPng(surface.canvas)
    }
    return { cut, close: () => bitmap.close() }
  } catch {
    return null
  }
}
