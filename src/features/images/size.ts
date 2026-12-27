// =============================================================================
// Imágenes en una línea y su tamaño, como Obsidian 1.15.
//
// - `![[foto.png]]`, `![[foto.png|texto]]`, `![[foto.png|texto|300]]`,
//   `![[foto.png|300x200]]`: el tamaño va tras la última `|` del wikilink.
// - `![alt](url)`, `![alt|300](url)`, `![300](url)`: el tamaño va al final del
//   texto alternativo.
// - `![alt][etiqueta]`, `![etiqueta][]`: la imagen está en `[etiqueta]: destino`,
//   en otra línea de la nota; aquí solo se sabe su etiqueta.
// Todo es puro: columnas dentro de una línea de texto.
// =============================================================================

export interface TextRange {
  from: number
  to: number
}

export interface ImageRef {
  kind: 'wikilink' | 'markdown' | 'reference'
  /** Tramo de toda la imagen en la línea (`!` incluido). */
  from: number
  to: number
  /** Ruta tal como está escrita (sin `<>`); en una imagen por referencia, su etiqueta. */
  src: string
  /** Texto alternativo sin el tamaño. */
  alt: string
  width: number | null
  height: number | null
  srcRange: TextRange
  /** Texto alternativo sin el tamaño; vacío donde iría si no hay. */
  altRange: TextRange
  /** Etiqueta cruda donde vive el tamaño (alias del wikilink o `[...]` de Markdown). */
  labelRange: TextRange
}

export const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|bmp|svg|webp|avif)$/i
export const SIZE_TEXT = /^\s*(\d+)\s*(?:x\s*(\d+)\s*)?$/

/** ¿La ruta de un wikilink apunta a una imagen? (por la extensión, sin `#…`). */
export function isImagePath(path: string): boolean {
  let clean = path.split('#')[0].trim()
  try {
    clean = decodeURIComponent(clean)
  } catch {
    // Un `%` suelto: se mira tal cual.
  }
  return IMAGE_EXTENSIONS.test(clean)
}

interface SplitLabel {
  alt: string
  width: number | null
  height: number | null
}

/** Separa `texto|300x200` en texto y tamaño. */
function splitLabel(label: string): SplitLabel {
  const whole = SIZE_TEXT.exec(label)
  if (whole) return { alt: '', width: Number(whole[1]), height: whole[2] ? Number(whole[2]) : null }
  const bar = label.lastIndexOf('|')
  if (bar !== -1) {
    const tail = SIZE_TEXT.exec(label.slice(bar + 1))
    if (tail) return { alt: label.slice(0, bar), width: Number(tail[1]), height: tail[2] ? Number(tail[2]) : null }
  }
  return { alt: label, width: null, height: null }
}

function backtickRun(line: string, at: number): number {
  let end = at
  while (line[end] === '`') end++
  return end - at
}

/** Fin de un código en línea que empieza en `at`, o `-1` si no se cierra. */
function codeSpanEnd(line: string, at: number): number {
  const size = backtickRun(line, at)
  let i = at + size
  while (i < line.length) {
    const next = line.indexOf('`', i)
    if (next === -1) return -1
    const run = backtickRun(line, next)
    if (run === size) return next + run
    i = next + run
  }
  return -1
}

function parseWikilink(line: string, at: number): ImageRef | null {
  const close = line.indexOf(']]', at + 3)
  if (close === -1) return null
  const inner = line.slice(at + 3, close)
  if (!inner || inner.includes('[[')) return null
  const bar = inner.indexOf('|')
  const src = bar === -1 ? inner : inner.slice(0, bar)
  if (!isImagePath(src)) return null
  const srcFrom = at + 3
  const srcTo = srcFrom + src.length
  const label = bar === -1 ? '' : inner.slice(bar + 1)
  const labelFrom = bar === -1 ? srcTo : srcTo + 1
  const { alt, width, height } = splitLabel(label)
  const altFrom = bar === -1 ? srcTo : labelFrom
  return {
    kind: 'wikilink',
    from: at,
    to: close + 2,
    src,
    alt,
    width,
    height,
    srcRange: { from: srcFrom, to: srcTo },
    altRange: { from: altFrom, to: altFrom + alt.length },
    labelRange: { from: labelFrom, to: close },
  }
}

/** Fin (exclusivo) del texto alternativo `[…]` que abre en `open`, o `-1`. */
function bracketEnd(line: string, open: number): number {
  let depth = 0
  for (let i = open; i < line.length; i++) {
    const char = line[i]
    if (char === '\\') {
      i++
      continue
    }
    if (char === '[') depth++
    else if (char === ']' && --depth === 0) return i
  }
  return -1
}

/** `![alt][etiqueta]` o `![etiqueta][]`, con el `]` del texto alternativo en `altEnd`. */
function parseReference(line: string, at: number, altEnd: number): ImageRef | null {
  const close = line.indexOf(']', altEnd + 2)
  if (close === -1 || line[altEnd + 2] === '[') return null
  const labelFrom = at + 2
  const label = line.slice(labelFrom, altEnd)
  const name = line.slice(altEnd + 2, close)
  if (!name.trim() && !label.trim()) return null
  const { alt, width, height } = splitLabel(label)
  return {
    kind: 'reference',
    from: at,
    to: close + 1,
    src: name.trim() ? name : label,
    alt,
    width,
    height,
    srcRange: name.trim() ? { from: altEnd + 2, to: close } : { from: labelFrom, to: altEnd },
    altRange: { from: labelFrom, to: labelFrom + alt.length },
    labelRange: { from: labelFrom, to: altEnd },
  }
}

function parseMarkdown(line: string, at: number): ImageRef | null {
  const altEnd = bracketEnd(line, at + 1)
  if (altEnd === -1) return null
  if (line[altEnd + 1] === '[') return parseReference(line, at, altEnd)
  if (line[altEnd + 1] !== '(') return null
  let i = altEnd + 2
  while (line[i] === ' ') i++
  let srcFrom: number
  let srcTo: number
  if (line[i] === '<') {
    const close = line.indexOf('>', i + 1)
    if (close === -1) return null
    srcFrom = i + 1
    srcTo = close
    i = close + 1
  } else {
    srcFrom = i
    let depth = 0
    while (i < line.length) {
      const char = line[i]
      if (char === '\\') {
        i += 2
        continue
      }
      if (char === ' ' || char === '\t') break
      if (char === '(') depth++
      else if (char === ')') {
        if (depth === 0) break
        depth--
      }
      i++
    }
    srcTo = Math.min(i, line.length)
  }
  while (line[i] === ' ') i++
  const quote = line[i]
  if (quote === '"' || quote === "'" || quote === '(') {
    const closer = quote === '(' ? ')' : quote
    const close = line.indexOf(closer, i + 1)
    if (close === -1) return null
    i = close + 1
    while (line[i] === ' ') i++
  }
  if (line[i] !== ')') return null
  const labelFrom = at + 2
  const label = line.slice(labelFrom, altEnd)
  const { alt, width, height } = splitLabel(label)
  return {
    kind: 'markdown',
    from: at,
    to: i + 1,
    src: line.slice(srcFrom, srcTo),
    alt,
    width,
    height,
    srcRange: { from: srcFrom, to: srcTo },
    altRange: { from: labelFrom, to: labelFrom + alt.length },
    labelRange: { from: labelFrom, to: altEnd },
  }
}

/** Todas las imágenes de una línea, en orden (fuera del código en línea). */
export function imagesIn(line: string): ImageRef[] {
  const out: ImageRef[] = []
  let i = 0
  while (i < line.length) {
    const char = line[i]
    if (char === '\\') {
      i += 2
      continue
    }
    if (char === '`') {
      const end = codeSpanEnd(line, i)
      i = end === -1 ? i + backtickRun(line, i) : end
      continue
    }
    if (char === '!' && line[i + 1] === '[') {
      const image = line[i + 2] === '[' ? parseWikilink(line, i) : parseMarkdown(line, i)
      if (image) {
        out.push(image)
        i = image.to
        continue
      }
    }
    i++
  }
  return out
}

/**
 * Imagen bajo la columna `column`: la que la contiene (`from <= column < to`)
 * o, si no hay, la que acaba justo ahí. `null` si ninguna.
 */
export function imageAt(line: string, column: number): ImageRef | null {
  const images = imagesIn(line)
  return images.find((image) => image.from <= column && column < image.to) ?? images.find((image) => image.to === column) ?? null
}

/** Tamaño que pide un embed suelto (`![[…]]` o `![…](…)`), o `null`. */
export function imageWidth(source: string): { width: number; height: number | null } | null {
  const image = imagesIn(source)[0]
  if (!image || image.from !== 0 || image.to !== source.length || image.width === null) return null
  return { width: image.width, height: image.height }
}

/** La etiqueta con el ancho `width` (`null`: sin tamaño). */
function labelWithWidth(label: string, width: number | null): string {
  const tail = width === null ? '' : `|${width}`
  if (!label || SIZE_TEXT.test(label)) return width === null ? '' : String(width)
  const bar = label.lastIndexOf('|')
  if (bar !== -1 && SIZE_TEXT.test(label.slice(bar + 1))) return label.slice(0, bar) + tail
  return label + tail
}

/** Cambio que pone (o quita, con `null`) el ancho de `image`; `null` si no cambia nada. */
export function widthChange(line: string, image: ImageRef, width: number | null): { from: number; to: number; insert: string } | null {
  const rounded = width === null ? null : Math.max(1, Math.round(width))
  const label = line.slice(image.labelRange.from, image.labelRange.to)
  const next = labelWithWidth(label, rounded)
  if (image.kind === 'wikilink') {
    const from = image.srcRange.to
    const to = image.to - 2
    const insert = next ? `|${next}` : ''
    return line.slice(from, to) === insert ? null : { from, to, insert }
  }
  return next === label ? null : { from: image.labelRange.from, to: image.labelRange.to, insert: next }
}

function applyChange(line: string, change: { from: number; to: number; insert: string } | null): string {
  return change ? line.slice(0, change.from) + change.insert + line.slice(change.to) : line
}

/** Ancho de la imagen bajo `column`, o `null`. */
export function getImageWidth(line: string, column: number): number | null {
  return imageAt(line, column)?.width ?? null
}

/** La línea con la imagen bajo `column` a `width` px (sin imagen, igual). */
export function setImageWidth(line: string, column: number, width: number): string {
  const image = imageAt(line, column)
  return image ? applyChange(line, widthChange(line, image, width)) : line
}

/** La línea con la imagen bajo `column` sin tamaño. */
export function removeImageWidth(line: string, column: number): string {
  const image = imageAt(line, column)
  return image ? applyChange(line, widthChange(line, image, null)) : line
}

/** Paso y mínimo del ancho con `+` y `-`, en píxeles. */
export const SIZE_STEP = 25
export const MIN_WIDTH = 20

/**
 * Ancho siguiente con `+` (`1`) o `-` (`-1`): al múltiplo de 25 de arriba o de
 * abajo, entre 20 px y `max`.
 */
export function steppedWidth(width: number, direction: 1 | -1, max = Infinity): number {
  const next = direction > 0 ? (Math.floor(width / SIZE_STEP) + 1) * SIZE_STEP : (Math.ceil(width / SIZE_STEP) - 1) * SIZE_STEP
  return Math.round(Math.min(Math.max(next, MIN_WIDTH), Math.max(max, MIN_WIDTH)))
}

/**
 * El cursor que se mueve una posición en `direction` desde `offset` salta la
 * imagen entera: devuelve la columna de destino, o `null` si no hay imagen.
 * Adelante: desde su inicio o su interior, a su final. Atrás: desde su final o
 * su interior, a su inicio.
 */
export function skipImage(line: string, offset: number, direction: 'forward' | 'backward'): number | null {
  for (const image of imagesIn(line)) {
    if (direction === 'forward' && image.from <= offset && offset < image.to) return image.to
    if (direction === 'backward' && image.from < offset && offset <= image.to) return image.from
  }
  return null
}
