// =============================================================================
// Comprimir los píxeles de un PNG a cambio de retocarlos un poco.
//
// Un PNG guarda cada valor como la diferencia con lo que se esperaba por sus
// vecinos. Si a esa diferencia se le permite un pequeño error, casi todas pasan
// a ser cero o unas pocas repetidas, y eso ocupa mucho menos. El error tiene un
// tope por píxel, que depende de lo que haya alrededor: nada donde el color es
// plano, casi nada en un degradado (ahí se verían franjas) y más donde hay
// detalle, que lo esconde. No se acumula: cada valor se compara con el original.
// El archivo sigue siendo un PNG corriente.
// =============================================================================

/** Sin tocar ni un valor. */
export const FULL_QUALITY = 100

const LEVELS = 256
/** Más tope que este no se da nunca. */
const MAX_LIMIT = 32

/** El error permitido según lo que cambia el color alrededor (0–255): un renglón para el rojo, otro para el verde y otro para el azul. */
export function lossLimits(quality: number): Uint8Array {
  const limits = new Uint8Array(LEVELS * 3)
  if (quality >= FULL_QUALITY) return limits
  const top = 2 + 0.5 * (FULL_QUALITY - Math.max(1, quality)) ** 0.827
  // El ojo distingue mejor los verdes que los rojos, y mucho mejor que los azules.
  ;[1, 0.8, 1.4].forEach((share, channel) => {
    for (let change = 1; change < LEVELS; change++) {
      limits[channel * LEVELS + change] = Math.min(MAX_LIMIT, Math.floor((top * share * change) / (change + 3) + 0.5))
    }
  })
  return limits
}

/** `SNAP[tope * 511 + 255 + diferencia]`: la diferencia más cercana de las que se usan con ese tope. */
let snapTable: Int16Array | null = null

function snaps(): Int16Array {
  if (snapTable) return snapTable
  snapTable = new Int16Array((MAX_LIMIT + 1) * 511)
  for (let limit = 0; limit <= MAX_LIMIT; limit++) {
    const step = limit * 2 + 1
    for (let gap = -255; gap <= 255; gap++) snapTable[limit * 511 + 255 + gap] = Math.sign(gap) * Math.floor((Math.abs(gap) + limit) / step) * step
  }
  return snapTable
}

const counts = new Uint32Array(LEVELS)

/** Lo que ocuparán estas diferencias, en bits: cuanto más se repiten, menos. */
export function rowWeight(values: Uint8Array): number {
  const size = values.length
  counts.fill(0)
  for (let i = 0; i < size; i++) counts[values[i]]++
  let bits = 0
  for (let i = 0; i < LEVELS; i++) if (counts[i]) bits -= counts[i] * Math.log2(counts[i] / size)
  return bits
}

export type Span = readonly [from: number, to: number]

/** Pone en `out` el tope de cada valor de la fila `row`; fuera de `spans` (en píxeles) es cero. */
export function rowLimits(row: Uint8Array, above: Uint8Array, below: Uint8Array, step: number, spans: readonly Span[], limits: Uint8Array, out: Uint8Array): void {
  out.fill(0)
  for (const [from, to] of spans) {
    for (let x = from; x < to; x++) {
      const at = x * step
      let change = 0
      for (let i = at; i < at + 3; i++) {
        const value = row[i]
        const left = x > from ? row[i - step] : value
        const right = x < to - 1 ? row[i + step] : value
        const up = above[i]
        const down = below[i]
        let low = value
        let high = value
        if (left < low) low = left
        else if (left > high) high = left
        if (right < low) low = right
        else if (right > high) high = right
        if (up < low) low = up
        else if (up > high) high = up
        if (down < low) low = down
        else if (down > high) high = down
        if (high - low > change) change = high - low
      }
      out[at] = limits[change]
      out[at + 1] = limits[LEVELS + change]
      out[at + 2] = limits[LEVELS * 2 + change]
    }
  }
}

export interface LossyRows {
  /** Escribe en `out` (desde `at`) la fila `row` con su filtro delante. Devuelve cómo queda al abrirla, que es la vecina de arriba de la siguiente. */
  write: (row: Uint8Array, limits: Uint8Array, out: Uint8Array, at: number) => Uint8Array
}

/**
 * Cómo se verían estos píxeles (rojo, verde, azul y opacidad) después de
 * comprimirlos con `quality`. Para enseñar un trozo sin escribir el PNG.
 */
export function compressedLook(data: Uint8Array | Uint8ClampedArray, width: number, height: number, quality: number): Uint8ClampedArray<ArrayBuffer> {
  const seen = new Uint8ClampedArray(data)
  if (quality >= FULL_QUALITY) return seen
  const size = width * 4
  const rows = lossyRows(size, 4)
  const limits = lossLimits(quality)
  const allowed = new Uint8Array(size)
  const unused = new Uint8Array(size + 1)
  const row = (y: number) => {
    const from = Math.max(0, Math.min(height - 1, y)) * size
    return new Uint8Array(data.buffer, data.byteOffset + from, size)
  }
  for (let y = 0; y < height; y++) {
    rowLimits(row(y), row(y - 1), row(y + 1), 4, [[0, width]], limits, allowed)
    seen.set(rows.write(row(y), allowed, unused, 0), y * size)
  }
  return seen
}

/** Codifica filas de `size` valores, `step` por píxel, dentro de los topes que se le den. */
export function lossyRows(size: number, step: number): LossyRows {
  const snap = snaps()
  const gaps = [0, 1, 2, 3].map(() => new Uint8Array(size))
  const results = [0, 1, 2, 3].map(() => new Uint8Array(size))
  let up = new Uint8Array(size)

  return {
    write(row, limits, out, at) {
      let best = 0
      let lightest = Infinity
      for (let filter = 0; filter < 4; filter++) {
        const gap = gaps[filter]
        const result = results[filter]
        for (let i = 0; i < size; i++) {
          const a = i < step ? 0 : result[i - step]
          const b = up[i]
          let guess: number
          if (filter === 0) guess = a
          else if (filter === 1) guess = b
          else if (filter === 2) guess = (a + b) >> 1
          else {
            const c = i < step ? 0 : up[i - step]
            const pa = b > c ? b - c : c - b
            const pb = a > c ? a - c : c - a
            const both = a + b - c - c
            const pc = both < 0 ? -both : both
            guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
          }
          const exact = row[i]
          let value = guess + snap[limits[i] * 511 + 255 + exact - guess]
          if (value < 0 || value > 255) value = exact
          result[i] = value
          gap[i] = value - guess
        }
        const bits = rowWeight(gap)
        if (bits < lightest) {
          lightest = bits
          best = filter
        }
      }
      out[at] = best + 1
      out.set(gaps[best], at + 1)
      // La elegida pasa a ser la de arriba, y su sitio lo ocupa la anterior.
      ;[up, results[best]] = [results[best], up]
      return up
    },
  }
}
