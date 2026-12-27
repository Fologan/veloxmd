// =============================================================================
// El collage de una nota en PNG: dónde va cada imagen, en orden de lectura y a
// su tamaño, como en una hoja de tiles. Van por filas; en una fila, cada columna
// lleva una imagen o varias seguidas apiladas, y de todos los repartos se elige
// el que deja menos hueco. Alrededor de cada una, una línea fina oscura; entre
// ellas, un muro blanco. Las coordenadas viajan en el texto; el muro y la línea
// son el plan de rescate si el texto se pierde (`rescue.ts`).
// =============================================================================

export interface Size {
  width: number
  height: number
}

export interface Tile {
  x: number
  y: number
  w: number
  h: number
}

export interface Sheet extends Size {
  tiles: Tile[]
  /** Grosor de la línea que rodea cada imagen. */
  line: number
}

/** Lo más que puede medir el PNG: más allá, los navegadores y muchos visores no lo abren. */
export const MAX_SHEET_SIDE = 16_384
export const MAX_SHEET_PIXELS = 100_000_000

/** La línea es 1/600 del lado mayor: sigue viéndose si alguien reduce la imagen. */
export const LINE_FRACTION = 600
const MIN_LINE = 3
const WALL_LINES = 8

/** Hasta esta proporción la hoja vale igual; más alargada, tiene que ahorrar hueco para que compense. */
const EASY_RATIO = 1.6
/** Lo más que lleva una fila. */
const ROW_IMAGES = 40
/** Con pilas más altas que la mayor imagen de su fila, los bordes ya no casan: solo si la hoja baja de esta parte. */
const WORTH_STACKING = 0.92
/** Hasta cuántas imágenes por fila se prueban esas pilas. */
const STACKED_ROW_IMAGES = 8
/** Cuántos anchos de hoja se prueban. */
const WIDTHS_TRIED = 80

/** Una fila: las imágenes de `[from, to)`, en columnas que empiezan en cada una de `starts`. */
interface Row extends Size {
  from: number
  to: number
  starts: number[]
}

/** Las columnas de una fila: qué imágenes apila cada una y lo que mide. */
const columnsOf = (sizes: readonly Size[], { starts, to }: Row, wall: number) =>
  starts.map((from, i) => {
    const stack = sizes.slice(from, starts[i + 1] ?? to)
    return {
      stack,
      width: Math.max(...stack.map((size) => size.width)),
      height: stack.reduce((total, size) => total + size.height + wall, -wall),
    }
  })

/** La fila más estrecha para las imágenes de `[from, to)`, con pilas de hasta `limit` de alto. */
function narrowestRow(sizes: readonly Size[], from: number, to: number, limit: number, wall: number): Row {
  // Lo mejor hasta cada imagen, y dónde empieza su última columna.
  const best = [{ width: -wall, height: 0, start: from }]
  for (let end = from + 1; end <= to; end++) {
    let width = 0
    let height = -wall
    let choice = { width: Infinity, height: 0, start: end - 1 }
    for (let start = end - 1; start >= from; start--) {
      width = Math.max(width, sizes[start].width)
      height += sizes[start].height + wall
      if (height > limit) break
      const before = best[start - from]
      const total = before.width + wall + width
      if (total < choice.width) choice = { width: total, height: Math.max(before.height, height), start }
    }
    best.push(choice)
  }
  const starts: number[] = []
  for (let end = to; end > from; end = starts[0]) starts.unshift(best[end - from].start)
  const { width, height } = best[to - from]
  return { from, to, starts, width, height }
}

/** ¿La cruza un hueco de lado a lado? Se vería como dos filas, y las imágenes se leerían en otro orden. */
function readsAsTwoRows(sizes: readonly Size[], row: Row, wall: number): boolean {
  const spans = columnsOf(sizes, row, wall).flatMap(({ stack, height }) => {
    let y = (row.height - height) / 2
    return stack.map((size) => {
      const span = { top: y, end: y + size.height }
      y = span.end + wall
      return span
    })
  })
  spans.sort((a, b) => a.top - b.top)
  let reach = spans[0].end
  return spans.some(({ top, end }) => {
    const gap = top > reach
    reach = Math.max(reach, end)
    return gap
  })
}

/** Las filas que pueden formar las imágenes a partir de `from`; con `tall`, también con pilas más altas que la mayor. */
function rowsFrom(sizes: readonly Size[], from: number, wall: number, tall: boolean): Row[] {
  const rows: Row[] = []
  let tallest = 0
  for (let to = from + 1; to <= Math.min(sizes.length, from + ROW_IMAGES); to++) {
    tallest = Math.max(tallest, sizes[to - 1].height)
    rows.push(narrowestRow(sizes, from, to, tallest, wall))
    if (!tall || to - from > STACKED_ROW_IMAGES) continue
    const limits = new Set<number>()
    for (let i = from; i < to; i++) {
      for (let j = i, height = -wall; j < to; j++) {
        height += sizes[j].height + wall
        if (height > tallest) limits.add(height)
      }
    }
    for (const limit of limits) {
      const row = narrowestRow(sizes, from, to, limit, wall)
      if (!readsAsTwoRows(sizes, row, wall)) rows.push(row)
    }
  }
  return rows
}

const sheetSize = (rows: readonly Row[], wall: number): Size => ({
  width: Math.max(...rows.map((row) => row.width)) + wall * 2,
  height: rows.reduce((total, row) => total + row.height + wall, wall),
})

/** Lo que cuesta una hoja: su superficie, y más si queda muy alargada o tan larga que no se podría abrir. */
function costOf({ width, height }: Size): number {
  const ratio = Math.max(width / height, height / width)
  const tooLong = Math.max(width, height) > MAX_SHEET_SIDE
  return width * height * Math.max(1, Math.sqrt(ratio / EASY_RATIO)) * (tooLong ? 1000 : 1)
}

/** El reparto en filas que deja menos hueco: para cada ancho de hoja, el más bajo; y de todos, el mejor. */
function bestRows(sizes: readonly Size[], wall: number, tall: boolean): { rows: Row[]; cost: number } {
  const rows = sizes.map((_, from) => rowsFrom(sizes, from, wall, tall))
  const widest = Math.max(...sizes.map((size) => size.width))
  const widths = [...new Set(rows.flat().map((row) => row.width))].filter((width) => width >= widest).sort((a, b) => a - b)
  const step = Math.max(1, (widths.length - 1) / (WIDTHS_TRIED - 1))
  let best: Row[] = []
  let least = Infinity
  for (let i = 0; i < widths.length; i += step) {
    const limit = widths[Math.round(i)]
    // Hasta cada imagen, lo menos que se puede ocupar de alto y con qué última fila.
    const lowest: Array<{ height: number; row: Row | null }> = sizes.map(() => ({ height: Infinity, row: null }))
    lowest.unshift({ height: 0, row: null })
    for (const row of rows.flat()) {
      const height = lowest[row.from].height + row.height + wall
      if (row.width <= limit && height < lowest[row.to].height) lowest[row.to] = { height, row }
    }
    const chosen: Row[] = []
    for (let to = sizes.length; to > 0; to = chosen[0].from) chosen.unshift(lowest[to].row!)
    const cost = costOf(sheetSize(chosen, wall))
    if (cost < least) {
      least = cost
      best = chosen
    }
  }
  return { rows: best, cost: least }
}

/** El reparto que se usa: en filas parejas, salvo que apilar ahorre bastante. */
function arrange(sizes: readonly Size[], wall: number): Row[] {
  const even = bestRows(sizes, wall, false)
  const stacked = bestRows(sizes, wall, true)
  return stacked.cost < even.cost * WORTH_STACKING ? stacked.rows : even.rows
}

/** Cada imagen en su sitio: las filas, las columnas y las imágenes de una pila, centradas. */
function place(sizes: readonly Size[], rows: readonly Row[], line: number): Sheet {
  const wall = line * WALL_LINES
  const sheet = sheetSize(rows, wall)
  const tiles: Tile[] = []
  let top = wall
  for (const row of rows) {
    let x = (sheet.width - row.width) / 2
    for (const { stack, width, height } of columnsOf(sizes, row, wall)) {
      let y = top + (row.height - height) / 2
      for (const size of stack) {
        tiles.push({ x: Math.round(x + (width - size.width) / 2), y: Math.round(y), w: size.width, h: size.height })
        y += size.height + wall
      }
      x += width + wall
    }
    top += row.height + wall
  }
  return { ...sheet, tiles, line }
}

const lineFor = (side: number) => Math.max(MIN_LINE, Math.round(side / LINE_FRACTION))

/** El sitio de cada imagen, y el tamaño del PNG que las lleva a todas. */
export function layOut(sizes: readonly Size[]): Sheet {
  if (!sizes.length) return { width: 64, height: 64, tiles: [], line: 0 }
  let line = lineFor(Math.sqrt(sizes.reduce((total, size) => total + size.width * size.height, 0)))
  // La línea depende de lo que mida la hoja, y la hoja, del muro: en un par de vueltas cuadran.
  for (let turn = 1; ; turn++) {
    const sheet = place(sizes, arrange(sizes, line * WALL_LINES), line)
    const next = lineFor(Math.max(sheet.width, sheet.height))
    if (next === line || turn === 4) return sheet
    line = next
  }
}

/** ¿Cabe en un PNG que se pueda abrir en cualquier sitio? */
export const fitsInPng = ({ width, height }: Size): boolean =>
  width <= MAX_SHEET_SIDE && height <= MAX_SHEET_SIDE && width * height <= MAX_SHEET_PIXELS

/** `#xywh=40,40,2000,1660`: el trozo de una imagen, como lo escribe el estándar de la web (Media Fragments). */
export const tileTarget = ({ x, y, w, h }: Tile): string => `#xywh=${x},${y},${w},${h}`

const TILE_TARGET = /^#xywh=(?:pixel:)?(\d{1,6}),(\d{1,6}),(\d{1,6}),(\d{1,6})$/

/** El trozo que nombra un destino, si es uno y cae dentro de una imagen de ese tamaño. */
export function parseTileTarget(target: string, sheet: Size): Tile | null {
  const match = TILE_TARGET.exec(target)
  if (!match) return null
  const [x, y, w, h] = match.slice(1).map(Number)
  return w > 0 && h > 0 && x + w <= sheet.width && y + h <= sheet.height ? { x, y, w, h } : null
}
