// =============================================================================
// Reducir una imagen antes de meterla en la nota: una foto de móvil pesa varios
// megas y en la nota basta con mucho menos. Se dibuja en un lienzo más pequeño
// y se vuelve a codificar, con lo que trae el navegador.
// =============================================================================

export interface ShrinkOptions {
  /** Lo que puede medir, como mucho, el lado mayor. Por defecto, 2000 px. */
  maxSide?: number
  /** Calidad al recodificar JPEG o WebP, de 0 a 1. Por defecto, 0.85. */
  quality?: number
}

export const DEFAULT_MAX_SIDE = 2000

/** Lo que no se toca: se mueve (GIF, APNG) o no tiene píxeles (SVG). */
const UNTOUCHED = /^image\/(gif|apng|svg\+xml)$/i
/** Tipos que el lienzo sabe escribir; lo demás sale como JPEG. */
const WRITABLE = /^image\/(png|jpeg|webp)$/i

/** El tamaño al que queda una imagen de `width` × `height` con el lado mayor en `maxSide`; `null` si ya cabe. */
export function shrunkSize(width: number, height: number, maxSide = DEFAULT_MAX_SIDE): { width: number; height: number } | null {
  const longest = Math.max(width, height)
  if (!(longest > maxSide) || maxSide <= 0) return null
  const scale = maxSide / longest
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/**
 * `image` reducida para que su lado mayor no pase de `maxSide`. Devuelve la
 * misma si ya cabe, si no es una imagen de píxeles, si el navegador no puede
 * leerla o si reducida no pesa menos.
 */
export async function shrinkImage(image: Blob, options: ShrinkOptions = {}): Promise<Blob> {
  if (!image.type.startsWith('image/') || UNTOUCHED.test(image.type) || typeof createImageBitmap !== 'function') return image
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(image)
  } catch {
    return image
  }
  try {
    const size = shrunkSize(bitmap.width, bitmap.height, options.maxSide)
    if (!size) return image
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const context = canvas.getContext('2d')
    if (!context) return image
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, size.width, size.height)
    const type = WRITABLE.test(image.type) ? image.type.toLowerCase() : 'image/jpeg'
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, options.quality ?? 0.85))
    return blob && blob.size < image.size ? blob : image
  } finally {
    bitmap.close()
  }
}
