// =============================================================================
// Plan de rescate: una nota en PNG que perdió su texto (un chat la volvió a
// guardar como JPEG, alguien le hizo una captura). Las imágenes se encuentran
// solo mirando: un muro blanco y, dentro, un marco de línea oscura. Puro.
// =============================================================================

import { LINE_FRACTION, type Tile } from './layout.js'
import type { Pixels } from './png.js'

/** Más claro que esto es muro: el JPEG ensucia un poco el blanco. */
const WALL_LIGHT = 215
/** La línea del marco, aunque al reducir la imagen se haya mezclado con lo de al lado. */
const LINE_DARK = 175
/** Qué parte de cada lado tiene que verse como línea para que sea un marco nuestro. */
const LINE_SEEN = 0.85
const MIN_SIDE = 12

/** Tramos seguidos de `[from, to)` en los que `has` se cumple. */
function runs(from: number, to: number, has: (i: number) => boolean): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let start = -1
  for (let i = from; i <= to; i++) {
    const on = i < to && has(i)
    if (on && start < 0) start = i
    if (!on && start >= 0) {
      if (i - start >= MIN_SIDE) out.push([start, i])
      start = -1
    }
  }
  return out
}

/**
 * Las imágenes enmarcadas que hay en `pixels`, en orden de lectura y sin su
 * marco. Una imagen cualquiera, sin el muro y la línea de una nota, da `[]`.
 */
export function findFramed({ width, height, data }: Pixels): Tile[] {
  const darkest = (x: number, y: number) => {
    const at = (y * width + x) * 4
    return Math.min(data[at], data[at + 1], data[at + 2])
  }
  const inkInRow = (y: number, x0: number, x1: number) => {
    for (let x = x0; x < x1; x++) if (darkest(x, y) < WALL_LIGHT) return true
    return false
  }
  const inkInColumn = (x: number, y0: number, y1: number) => {
    for (let y = y0; y < y1; y++) if (darkest(x, y) < WALL_LIGHT) return true
    return false
  }
  const line = Math.max(1, Math.ceil(Math.max(width, height) / LINE_FRACTION))
  const deep = line + 2

  /** ¿Se ve la línea a lo largo de un lado? `at(i, depth)`: el punto `i` del lado, `depth` píxeles hacia dentro. */
  const lined = (length: number, at: (i: number, depth: number) => number) => {
    let seen = 0
    for (let i = 0; i < length; i++) {
      for (let depth = 0; depth < deep; depth++) {
        if (at(i, depth) >= LINE_DARK) continue
        seen++
        break
      }
    }
    return seen >= length * LINE_SEEN
  }

  /** ¿Es una de las nuestras lo que hay en ese rectángulo? */
  const framed = (x0: number, y0: number, x1: number, y1: number) => {
    const w = x1 - x0
    const h = y1 - y0
    if (w <= deep * 2 || h <= deep * 2) return false
    // El muro rodea cada imagen: una que toca el borde no es de las nuestras.
    if (x0 === 0 || y0 === 0 || x1 === width || y1 === height) return false
    return (
      lined(w, (i, depth) => darkest(x0 + i, y0 + depth)) &&
      lined(w, (i, depth) => darkest(x0 + i, y1 - 1 - depth)) &&
      lined(h, (i, depth) => darkest(x0 + depth, y0 + i)) &&
      lined(h, (i, depth) => darkest(x1 - 1 - depth, y0 + i))
    )
  }

  const trim = line + 1
  const found: Tile[] = []
  // Como las puso `layout.ts`: filas, columnas, las apiladas en cada una, y el ancho propio de cada imagen.
  for (const [bandTop, bandEnd] of runs(0, height, (y) => inkInRow(y, 0, width))) {
    for (const [left, right] of runs(0, width, (x) => inkInColumn(x, bandTop, bandEnd))) {
      for (const [y0, y1] of runs(bandTop, bandEnd, (y) => inkInRow(y, left, right))) {
        for (const [x0, x1] of runs(left, right, (x) => inkInColumn(x, y0, y1))) {
          if (framed(x0, y0, x1, y1)) found.push({ x: x0 + trim, y: y0 + trim, w: x1 - x0 - trim * 2, h: y1 - y0 - trim * 2 })
        }
      }
    }
  }
  return found
}
