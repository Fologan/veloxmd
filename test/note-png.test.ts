import { deflateSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { blobDataUrl, embeddedFile } from '../src/features/images/attachments.js'
import { NOTE_KEYWORD, NotePngTooLarge, framedImages, hasNotePng, prepareNotePng, readNotePng, writeNotePng } from '../src/features/note-png/index.js'
import { MAX_SHEET_SIDE, fitsInPng, layOut, parseTileTarget, tileTarget } from '../src/features/note-png/layout.js'
import { lossLimits } from '../src/features/note-png/loss.js'
import { crc32, decodePng, encodePng, joinBytes, pngChunk, pngInfo, readChunks, readTextChunk, replaceText, textChunk, type Pixels } from '../src/features/note-png/png.js'
import { findFramed } from '../src/features/note-png/rescue.js'

const SIGNATURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** Una imagen con ruido y degradados, distinta según `seed`; con `alpha`, translúcida a ratos. */
function picture(width: number, height: number, seed = 1, alpha = false): Pixels {
  const data = new Uint8Array(width * height * 4)
  let random = seed * 7919
  for (let y = 0, at = 0; y < height; y++) {
    for (let x = 0; x < width; x++, at += 4) {
      random = (random * 1103515245 + 12345) & 0x7fffffff
      data[at] = (x * 3 + seed * 40) & 255
      data[at + 1] = (y * 5 + (random & 7)) & 255
      data[at + 2] = ((x + y) * seed) & 255
      data[at + 3] = alpha ? (x * y + seed) & 255 : 255
    }
  }
  return { width, height, data }
}

const pngOf = ({ width, height, data }: Pixels, alpha = false, extra: Uint8Array[] = []) =>
  encodePng({
    width,
    height,
    alpha,
    fill: (row, y) => {
      const step = alpha ? 4 : 3
      for (let x = 0; x < width; x++) for (let i = 0; i < step; i++) row[x * step + i] = data[(y * width + x) * 4 + i]
    },
  }, extra)

const dataUrl = async (bytes: Uint8Array<ArrayBuffer>, type = 'image/png') => (await blobDataUrl(new Blob([bytes], { type })))!

const bytesOf = async (data: string) => new Uint8Array(await embeddedFile(data, 'a')!.arrayBuffer())

/** Los datos de la definición `[label]: …` de una nota. */
const target = (note: string, label: string) => note.split('\n').find((line) => line.startsWith(`[${label}]: `))!.slice(label.length + 4)

const textIn = async (png: Uint8Array) => {
  for (const chunk of readChunks(png)) {
    const text = await readTextChunk(chunk, NOTE_KEYWORD)
    if (text !== null) return text
  }
  return null
}

describe('PNG a mano', () => {
  it('la suma de control es la del estándar', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
    expect(crc32(new TextEncoder().encode('IEND'))).toBe(0xae426082)
  })

  it('lo que escribe lo lee igual, valor por valor, también lo translúcido', async () => {
    for (const alpha of [false, true]) {
      const image = picture(97, 61, 3, alpha)
      const png = await pngOf(image, alpha)
      const back = await decodePng(png)
      expect(back).toMatchObject({ width: 97, height: 61, rows: 61 })
      expect(Buffer.compare(Buffer.from(back!.data), Buffer.from(image.data))).toBe(0)
      expect(readChunks(png).map((chunk) => [chunk.type, chunk.ok])).toEqual([['IHDR', true], ['IDAT', true], ['IEND', true]])
    }
  })

  it('lee grises, paletas y transparencias declaradas, de 1 a 8 bits', async () => {
    const file = (depth: number, color: number, width: number, rows: number[][], extra: Uint8Array[] = []) => {
      const header = Uint8Array.from([0, 0, 0, width, 0, 0, 0, rows.length, depth, color, 0, 0, 0])
      const raw = Uint8Array.from(rows.flatMap((row) => [0, ...row]))
      return joinBytes([SIGNATURE, pngChunk('IHDR', header), ...extra, pngChunk('IDAT', new Uint8Array(deflateSync(raw))), pngChunk('IEND', new Uint8Array(0))])
    }
    const pixels = async (png: Uint8Array) => [...(await decodePng(png))!.data]

    // 1 bit de gris: blanco, negro, blanco.
    expect(await pixels(file(1, 0, 3, [[0b10100000]]))).toEqual([255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255])
    // Paleta de 2 bits con la segunda entrada translúcida.
    const palette = [pngChunk('PLTE', Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255])), pngChunk('tRNS', Uint8Array.from([255, 128]))]
    expect(await pixels(file(2, 3, 3, [[0b00011000]], palette))).toEqual([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255])
    // Gris con opacidad, y un color declarado como transparente.
    expect(await pixels(file(8, 4, 2, [[10, 255, 20, 0]]))).toEqual([10, 10, 10, 255, 20, 20, 20, 0])
    expect(await pixels(file(8, 2, 2, [[1, 2, 3, 4, 5, 6]], [pngChunk('tRNS', Uint8Array.from([0, 4, 0, 5, 0, 6]))]))).toEqual([1, 2, 3, 255, 4, 5, 6, 0])
    // 16 bits por color: ese lo lee el navegador.
    expect(await decodePng(file(16, 0, 1, [[1, 2]]))).toBeNull()
  })

  it('de un archivo cortado saca las filas que llegan, y marca el bloque roto', async () => {
    const image = picture(200, 200, 5)
    const png = await pngOf(image)
    const cut = png.slice(0, Math.floor(png.length * 0.6))
    expect(readChunks(cut).at(-1)).toMatchObject({ type: 'IDAT', ok: false })
    const back = (await decodePng(cut))!
    expect(back.rows).toBeGreaterThan(20)
    expect(back.rows).toBeLessThan(200)
    expect(Buffer.compare(Buffer.from(back.data.subarray(0, back.rows * 800)), Buffer.from(image.data.subarray(0, back.rows * 800)))).toBe(0)
  })

  it('cambia el texto sin tocar los píxeles', async () => {
    const png = await pngOf(picture(20, 10), false, [textChunk(NOTE_KEYWORD, 'Uno — ñ'), textChunk('otro', 'se queda')])
    const next = replaceText(png, NOTE_KEYWORD, 'Dos 🌊')
    expect(await textIn(next)).toBe('Dos 🌊')
    expect(readChunks(next).map((chunk) => chunk.type)).toEqual(['IHDR', 'iTXt', 'iTXt', 'IDAT', 'IEND'])
    const pixels = (bytes: Uint8Array) => Buffer.from(readChunks(bytes).find((chunk) => chunk.type === 'IDAT')!.data)
    expect(Buffer.compare(pixels(next), pixels(png))).toBe(0)
  })

  it('avisa de un perfil de color y de una animación', async () => {
    const plain = readChunks(await pngOf(picture(4, 4)))
    expect(pngInfo(plain)).toMatchObject({ width: 4, height: 4, alpha: false, profiled: false, animated: false })
    const rich = readChunks(await pngOf(picture(4, 4), false, [pngChunk('iCCP', Uint8Array.from([97, 0, 0])), pngChunk('acTL', new Uint8Array(8))]))
    expect(pngInfo(rich)).toMatchObject({ profiled: true, animated: true })
  })
})

describe('la hoja', () => {
  const sizesOf = (list: number[][]) => list.map(([width, height]) => ({ width, height }))
  /** Qué parte de la hoja son fotos. */
  const filled = (sizes: { width: number; height: number }[], { width, height }: { width: number; height: number }) =>
    sizes.reduce((total, size) => total + size.width * size.height, 0) / (width * height)

  it('cuatro fotos iguales van dos y dos, en orden de lectura', () => {
    const [a, b, c, d] = layOut(sizesOf([[1200, 800], [1200, 800], [1200, 800], [1200, 800]])).tiles
    expect([b.y, c.x, d.x, d.y]).toEqual([a.y, a.x, b.x, c.y])
    expect(b.x).toBeGreaterThan(a.x + a.w)
    expect(c.y).toBeGreaterThan(a.y + a.h)
    expect(layOut([])).toMatchObject({ width: 64, height: 64, tiles: [] })
  })

  it('una alta y dos apaisadas: las dos, apiladas a su lado', () => {
    const [tall, first, second] = layOut(sizesOf([[3024, 4032], [4032, 3024], [4032, 3024]])).tiles
    expect(first.x).toBeGreaterThan(tall.x + tall.w)
    expect(second.x).toBe(first.x)
    expect(second.y).toBeGreaterThan(first.y + first.h)
  })

  it('con fotos de tamaños distintos ninguna se deforma ni se pisa, hay muro entre todas y poco hueco', () => {
    const shapes = [[1920, 1080], [1600, 900], [1200, 800], [640, 480], [1200, 1200], [800, 1200], [1080, 1920], [2000, 700], [600, 300]]
    let random = 11
    const next = () => (random = (random * 1103515245 + 12345) & 0x7fffffff)
    for (let count = 1; count <= 24; count++) {
      const sizes = sizesOf(Array.from({ length: count }, () => shapes[(next() >> 8) % shapes.length]))
      const sheet = layOut(sizes)
      const { tiles } = sheet
      // El muro mide ocho líneas; al centrar se redondea a píxeles enteros.
      const wall = sheet.line * 8 - 1
      expect(tiles.map(({ w, h }) => ({ width: w, height: h }))).toEqual(sizes)
      tiles.forEach(({ x, y, w, h }, i) => {
        expect(Math.min(x, y, sheet.width - x - w, sheet.height - y - h)).toBeGreaterThanOrEqual(wall)
        for (const other of tiles.slice(i + 1)) {
          const apart = Math.max(other.x - x - w, x - other.x - other.w, other.y - y - h, y - other.y - other.h)
          expect(apart).toBeGreaterThanOrEqual(wall)
        }
      })
      if (count > 1) expect(filled(sizes, sheet)).toBeGreaterThan(0.5)
    }
  })

  it('de un ensayo con cinco gráficos distintos, más de dos tercios de la hoja son gráficos', () => {
    const sizes = sizesOf([[1600, 900], [800, 1200], [1200, 1200], [640, 480], [2000, 700]])
    const sheet = layOut(sizes)
    expect(filled(sizes, sheet)).toBeGreaterThan(0.7)
    expect(Math.max(sheet.width / sheet.height, sheet.height / sheet.width)).toBeLessThan(2)
  })

  it('con cientos de imágenes no se eterniza', () => {
    const started = performance.now()
    expect(layOut(Array.from({ length: 200 }, () => ({ width: 200, height: 200 }))).tiles).toHaveLength(200)
    expect(performance.now() - started).toBeLessThan(3000)
  })

  it('las coordenadas van y vuelven, y no se aceptan fuera de la hoja', () => {
    const tile = { x: 40, y: 40, w: 2000, h: 1660 }
    expect(tileTarget(tile)).toBe('#xywh=40,40,2000,1660')
    expect(parseTileTarget('#xywh=40,40,2000,1660', { width: 2100, height: 1800 })).toEqual(tile)
    expect(parseTileTarget('#xywh=pixel:40,40,2000,1660', { width: 2100, height: 1800 })).toEqual(tile)
    expect(parseTileTarget('#xywh=40,40,2000,1660', { width: 2039, height: 1800 })).toBeNull()
    expect(parseTileTarget('#xywh=1,1,0,5', { width: 100, height: 100 })).toBeNull()
    expect(parseTileTarget('#otra-cosa', { width: 100, height: 100 })).toBeNull()
  })

  it('sabe cuándo no cabe', () => {
    expect(fitsInPng({ width: MAX_SHEET_SIDE, height: 6000 })).toBe(true)
    expect(fitsInPng({ width: MAX_SHEET_SIDE + 1, height: 10 })).toBe(false)
    expect(fitsInPng({ width: 12000, height: 12000 })).toBe(false)
  })
})

describe('una nota en un PNG', () => {
  const photo = async (seed: number, width = 60, height = 40, alpha = false) => dataUrl(await pngOf(picture(width, height, seed, alpha), alpha))

  it('las fotos son los píxeles y el Markdown se lee tal cual, sin base64', async () => {
    const [playa, mapa] = [await photo(1), await photo(2, 80, 50)]
    const note = `# Vacaciones — día 1 🌊\n\n![Atardecer][playa]\n\nTexto con “comillas”.\n\n![][mapa]\n\n[playa]: ${playa}\n[mapa]: ${mapa}`
    const written = await writeNotePng(note)

    const text = (await textIn(written.sheet.png))!
    expect(text).not.toContain('base64')
    expect(text.split('\n').slice(0, -2)).toEqual(note.split('\n').slice(0, -2))
    expect(target(text, 'playa')).toMatch(/^#xywh=\d+,\d+,60,40$/)
    expect(target(text, 'mapa')).toMatch(/^#xywh=\d+,\d+,80,50$/)
    // Cualquier lector de PNG lo encuentra: la clave, y detrás el texto en UTF-8.
    expect(Buffer.from(written.sheet.png).includes(Buffer.from('iTXtmarkdown\0\0\0\0\0# Vacaciones — día 1 🌊'))).toBe(true)
    expect(written).toMatchObject({ text: note, missing: [], unread: 0, stilled: 0, longest: 80 })
    expect(hasNotePng(written.sheet.png)).toBe(true)
  })

  it('al abrirla, las fotos vuelven sin una sola diferencia, también las translúcidas', async () => {
    const note = `![][a]\n![][b]\n![][c]\n\n[a]: ${await photo(1)}\n[b]: ${await photo(2, 33, 90, true)}\n[c]: ${await photo(3, 70, 20)}`
    const { sheet } = await writeNotePng(note)
    const back = (await readNotePng(sheet.png))!
    expect(back).toMatchObject({ damaged: false, lost: 0 })
    expect(back.text.split('\n').slice(0, 4)).toEqual(note.split('\n').slice(0, 4))
    for (const [label, seed, width, height, alpha] of [['a', 1, 60, 40, false], ['b', 2, 33, 90, true], ['c', 3, 70, 20, false]] as const) {
      const pixels = (await decodePng(await bytesOf(target(back.text, label))))!
      expect([pixels.width, pixels.height]).toEqual([width, height])
      expect(Buffer.compare(Buffer.from(pixels.data), Buffer.from(picture(width, height, seed, alpha).data))).toBe(0)
    }
  })

  it('si solo cambia el texto, los píxeles se quedan como estaban; si cambia una foto, la hoja se rehace', async () => {
    const note = `Hola\n\n![][a]\n\n[a]: ${await photo(1)}`
    const first = await writeNotePng(note)
    const opened = (await readNotePng(first.sheet.png))!
    const pixels = (png: Uint8Array) => Buffer.from(readChunks(png).find((chunk) => chunk.type === 'IDAT')!.data)

    const edited = await writeNotePng(opened.text.replace('Hola', 'Adiós'), { sheet: opened.sheet })
    expect((await textIn(edited.sheet.png))!.startsWith('Adiós\n')).toBe(true)
    expect(Buffer.compare(pixels(edited.sheet.png), pixels(first.sheet.png))).toBe(0)

    // Una foto borrada no se queda escondida en la hoja.
    const without = await writeNotePng('Adiós', { sheet: edited.sheet })
    expect(readChunks(without.sheet.png)[0].data.slice(0, 8)).toEqual(Uint8Array.from([0, 0, 0, 64, 0, 0, 0, 64]))
    expect(without.sheet.tiles.size).toBe(0)
  })

  it('mete las imágenes enlazadas y las que llevan los datos a la vista; la que no está sigue enlazada', async () => {
    const png = await pngOf(picture(30, 20, 4))
    const note = `![[media/playa.png|300]]\n![](falta.png)\n![Vista](${await photo(5)})`
    const written = await writeNotePng(note, {
      load: async (path) => (path === 'media/playa.png' ? new Blob([png], { type: 'image/png' }) : null),
    })
    expect(written.missing).toEqual(['falta.png'])
    const text = (await textIn(written.sheet.png))!
    expect(text).toMatch(/^!\[300\]\[playa\]\n!\[\]\(falta\.png\)\n!\[Vista\]\[vista\]\n\n\[playa\]: #xywh=\d+,\d+,30,20\n\[vista\]: #xywh=\d+,\d+,60,40$/)
    expect(written.text).toContain('[playa]: data:image/png;base64,')
  })

  it('una foto repetida ocupa un solo sitio, y lo que hay en un bloque de código no se toca', async () => {
    const same = await photo(1)
    const code = '```md\n[ejemplo]: #xywh=1,1,5,5\n```'
    const { sheet } = await writeNotePng(`![][a] ![][b]\n\n${code}\n\n[a]: ${same}\n[b]: ${same}`)
    expect(sheet.tiles.size).toBe(1)
    const back = (await readNotePng(sheet.png))!
    expect(target(back.text, 'a')).toBe(target(back.text, 'b'))
    expect(back.text).toContain(code)
    expect(back.lost).toBe(0)
  })

  it('lo que no se puede leer como imagen no se pierde: sigue en el texto', async () => {
    const broken = `data:image/png;base64,${'A'.repeat(400)}`
    const written = await writeNotePng(`![][x]\n\n[x]: ${broken}`)
    expect(written.unread).toBe(1)
    expect(await textIn(written.sheet.png)).toContain(broken)
  })

  it('un PNG cualquiera no lleva nota', async () => {
    const png = await pngOf(picture(10, 10), false, [textChunk('Comment', 'markdown')])
    expect(hasNotePng(png)).toBe(false)
    expect(await readNotePng(png)).toBeNull()
    expect(hasNotePng(new Uint8Array([1, 2, 3]))).toBe(false)
  })

  it('de una nota cortada salen el texto y las fotos que llegaron enteras', async () => {
    const photos = await Promise.all([1, 2, 3, 4].map((seed) => photo(seed, 120, 90)))
    const note = `${photos.map((_, i) => `![][f${i}]`).join('\n')}\n\n${photos.map((data, i) => `[f${i}]: ${data}`).join('\n')}`
    const { sheet } = await writeNotePng(note)
    const back = (await readNotePng(sheet.png.slice(0, Math.floor(sheet.png.length * 0.7))))!
    expect(back).toMatchObject({ damaged: true, lost: 2 })
    expect(target(back.text, 'f0')).toMatch(/^data:image\/png/)
    expect(target(back.text, 'f1')).toMatch(/^data:image\/png/)
    expect(target(back.text, 'f3')).toMatch(/^#xywh=/)
  })

  it('unas letras cambiadas en el texto se notan, y lo demás se lee', async () => {
    const { sheet } = await writeNotePng('Una nota corta')
    const bytes = sheet.png.slice()
    bytes[Buffer.from(bytes).indexOf('corta')] = 'l'.charCodeAt(0)
    expect(await readNotePng(bytes)).toMatchObject({ text: 'Una nota lorta', damaged: true })
  })

  it('si no cabe en un PNG lo dice, sin escribir nada', async () => {
    // Una tira de 16.300 px: con su muro ya se pasa del lado máximo.
    const wide = await dataUrl(await pngOf(picture(16300, 2)))
    await expect(writeNotePng(`![][a]\n\n[a]: ${wide}`)).rejects.toBeInstanceOf(NotePngTooLarge)
  })
})

describe('comprimir las fotos', () => {
  /** Parecida a una foto: un degradado con grano, un recuadro plano y, con `alpha`, translúcida a ratos. */
  function scene(width: number, height: number, alpha = false): Pixels {
    const data = new Uint8Array(width * height * 4)
    let random = 7
    for (let y = 0, at = 0; y < height; y++) {
      for (let x = 0; x < width; x++, at += 4) {
        const flat = x > 20 && x < 60 && y > 20 && y < 60
        for (let i = 0; i < 3; i++) {
          random = (Math.imul(random, 1103515245) + 12345) & 0x7fffffff
          data[at + i] = flat ? 90 : 60 + ((x + y * (i + 1)) >> 2) % 120 + ((random >> 16) % 12)
        }
        data[at + 3] = alpha ? (x * 3) & 255 : 255
      }
    }
    return { width, height, data }
  }
  const noteWith = async (...photos: string[]) => `${photos.map((_, i) => `![][f${i}]`).join('\n\n')}\n\n${photos.map((data, i) => `[f${i}]: ${data}`).join('\n')}`
  const sceneNote = async (alpha = false) => noteWith(await dataUrl(await pngOf(scene(240, 160, alpha), alpha)))

  it('cuanto menos calidad, menos pesa; con 100 es el mismo PNG de siempre', async () => {
    const note = await sceneNote()
    const plain = (await writeNotePng(note)).sheet.png
    expect((await writeNotePng(note, { quality: 100 })).sheet.png).toEqual(plain)
    const sizes = await Promise.all([99, 93, 85, 50, 1].map(async (quality) => (await writeNotePng(note, { quality })).sheet.png.length))
    expect(sizes[0]).toBeLessThan(plain.length)
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeLessThan(sizes[i - 1])
  })

  it('ningún color se aleja más de su tope, y lo plano, la transparencia y el muro no cambian', async () => {
    for (const alpha of [false, true]) {
      const note = await sceneNote(alpha)
      const exact = await writeNotePng(note)
      const { sheet } = await writeNotePng(note, { quality: 60 })
      const [before, after] = (await Promise.all([decodePng(exact.sheet.png), decodePng(sheet.png)])) as [Pixels, Pixels]
      const [tile] = [...sheet.tiles.values()]
      const top = Math.max(...lossLimits(60))
      let farthest = 0
      const wrong: string[] = []
      for (let y = 0, at = 0; y < before.height; y++) {
        for (let x = 0; x < before.width; x++, at += 4) {
          const [px, py] = [x - tile.x, y - tile.y]
          const inside = px >= 0 && py >= 0 && px < tile.w && py < tile.h
          const flat = px > 21 && px < 59 && py > 21 && py < 59
          for (let i = 0; i < 4; i++) {
            const gap = Math.abs(before.data[at + i] - after.data[at + i])
            farthest = Math.max(farthest, gap)
            if (gap && (!inside || flat || i === 3)) wrong.push(`${x},${y}`)
          }
        }
      }
      expect(wrong).toEqual([])
      expect(farthest).toBeGreaterThan(0)
      expect(farthest).toBeLessThanOrEqual(top)
    }
  })

  it('abrirla y volver a guardarla sin comprimir conserva el peso y los píxeles', async () => {
    const small = await writeNotePng(await sceneNote(), { quality: 80 })
    const opened = (await readNotePng(small.sheet.png))!
    const again = await writeNotePng(`${opened.text}\n`)
    expect(again.sheet.png.length).toBeLessThan(small.sheet.png.length * 1.03)
    expect((await decodePng(again.sheet.png))!.data).toEqual((await decodePng(small.sheet.png))!.data)
  })

  it('el Markdown y el plan de rescate no notan la compresión', async () => {
    const photos = await Promise.all([scene(200, 140), scene(120, 150)].map(async (pixels) => dataUrl(await pngOf(pixels))))
    const note = await noteWith(...photos)
    const exact = await writeNotePng(note)
    const { sheet } = await writeNotePng(note, { quality: 1 })
    expect(await textIn(sheet.png)).toMatch(/^!\[\]\[f0\]\n\n!\[\]\[f1\]\n\n\[f0\]: #xywh=/)
    const found = findFramed((await decodePng(sheet.png))!)
    expect(found).toHaveLength(2)
    expect(found).toEqual(findFramed((await decodePng(exact.sheet.png))!))
  })

  it('dice lo que pesará antes de escribirlo', async () => {
    const note = await sceneNote()
    const draft = await prepareNotePng(note)
    expect(draft.images).toBe(1)
    expect(await draft.measure()).toEqual({ sizes: [{ width: 240, height: 160 }], longest: 240, fits: true })
    // Una hoja pequeña se mide entera: el peso es el que será.
    for (const quality of [100, 85]) expect((await draft.weigh({ quality })).bytes).toBe((await writeNotePng(note, { quality })).sheet.png.length)
    // Y medir no gasta las fotos: después se puede guardar.
    expect((await draft.write({ quality: 85 })).sheet.tiles.size).toBe(1)
  })

  it('de una hoja grande mide unas franjas, y se acerca', async () => {
    const note = await noteWith(await dataUrl(await pngOf(scene(2000, 1500))))
    const draft = await prepareNotePng(note)
    const guess = (await draft.weigh({ quality: 85 })).bytes
    const real = (await draft.write({ quality: 85 })).sheet.png.length
    expect(Math.abs(guess / real - 1)).toBeLessThan(0.1)
  }, 20_000)

  it('un dibujo de colores lisos no se toca: comprimido no pesaría menos', async () => {
    const drawing: Pixels = { width: 400, height: 300, data: new Uint8Array(400 * 300 * 4).fill(255) }
    for (let y = 0; y < 300; y++) {
      for (let x = 0; x < 400; x++) {
        if (Math.abs(Math.hypot(x - 200, y - 150) - 90) < 6) drawing.data.set([40, 90, 200], (y * 400 + x) * 4)
      }
    }
    const flat = await dataUrl(await pngOf(drawing))
    const alone = await prepareNotePng(await noteWith(flat))
    expect((await alone.weigh({ quality: 50 })).retouched).toBe(0)
    const peek = (await alone.peek(0, { quality: 50 }, { x: 0.5, y: 0.2 }, { width: 60, height: 40 }))!
    expect(peek.after).toEqual(peek.before)
    expect((await alone.write({ quality: 50 })).sheet.png).toEqual((await writeNotePng(await noteWith(flat))).sheet.png)

    // Junto a una foto, cada una por su lado.
    const both = await prepareNotePng(await noteWith(flat, await dataUrl(await pngOf(scene(240, 160)))))
    expect((await both.weigh({ quality: 50 })).retouched).toBe(1)
    const back = (await readNotePng((await both.write({ quality: 50 })).sheet.png))!
    expect((await decodePng(await bytesOf(target(back.text, 'f0'))))!.data).toEqual(drawing.data)
  })

  it('enseña el mismo trozo antes y después, sin salirse de la foto', async () => {
    const photo = scene(240, 160)
    const draft = await prepareNotePng(await noteWith(await dataUrl(await pngOf(photo))))
    const size = { width: 50, height: 40 }
    const same = (await draft.peek(0, {}, { x: 0.5, y: 0.5 }, size))!
    expect(same.after).toEqual(same.before)
    expect([same.before.width, same.before.height]).toEqual([50, 40])
    expect([...same.before.data.slice(0, 4)]).toEqual([...photo.data.slice((60 * 240 + 95) * 4, (60 * 240 + 95) * 4 + 4)])

    const corner = (await draft.peek(0, { quality: 50 }, { x: 1, y: 1 }, size))!
    expect([...corner.before.data.slice(-4)]).toEqual([...photo.data.slice(-4)])
    expect(corner.after.data).not.toEqual(corner.before.data)
    expect(await draft.peek(3, {}, { x: 0, y: 0 }, size)).toBeNull()
  })

  it('sin fotos no hay nada que comprimir', async () => {
    const draft = await prepareNotePng('Solo texto')
    expect(draft.images).toBe(0)
    expect(await draft.measure()).toEqual({ sizes: [], longest: 0, fits: true })
    expect(await textIn((await draft.write({ quality: 50 })).sheet.png)).toBe('Solo texto')
  })
})

describe('el plan de rescate', () => {
  it('sin texto, encuentra las fotos por su marco y en orden', async () => {
    const photos = await Promise.all([[1, 120, 90], [2, 80, 100], [3, 150, 60], [4, 60, 60]].map(async ([seed, w, h]) => dataUrl(await pngOf(picture(w, h, seed)))))
    const note = `${photos.map((_, i) => `![][f${i}]`).join('\n')}\n\n${photos.map((data, i) => `[f${i}]: ${data}`).join('\n')}`
    const { sheet } = await writeNotePng(note)
    const found = findFramed((await decodePng(sheet.png))!)
    const real = [...sheet.tiles.values()]
    expect(found).toHaveLength(4)
    found.forEach((tile, i) => {
      for (const side of ['x', 'y', 'w', 'h'] as const) expect(Math.abs(tile[side] - real[i][side])).toBeLessThanOrEqual(4)
    })
    expect(await framedImages(new Blob([sheet.png], { type: 'image/png' }))).toHaveLength(4)
  })

  it('también las apiladas, en el orden de la nota', async () => {
    for (const sizes of [[[90, 160], [160, 90], [160, 90]], [[160, 90], [80, 60], [90, 170], [60, 60], [170, 60]], [[80, 60], [140, 60], [80, 60], [140, 60]]]) {
      const photos = await Promise.all(sizes.map(async ([w, h], i) => dataUrl(await pngOf(picture(w, h, i + 1)))))
      const note = `${photos.map((_, i) => `![][f${i}]`).join('\n')}\n\n${photos.map((data, i) => `[f${i}]: ${data}`).join('\n')}`
      const { sheet } = await writeNotePng(note)
      const found = findFramed((await decodePng(sheet.png))!)
      expect(found.map(({ w, h }) => sizes.findIndex(([width, height]) => Math.abs(width - w) <= 4 && Math.abs(height - h) <= 4)))
        .toEqual(sizes.map(([w, h]) => sizes.findIndex(([width, height]) => width === w && height === h)))
    }
  })

  it('una foto con fondo blanco también, gracias a la línea', async () => {
    const white: Pixels = { width: 200, height: 140, data: new Uint8Array(200 * 140 * 4).fill(255) }
    const { sheet } = await writeNotePng(`![][a]\n\n[a]: ${await dataUrl(await pngOf(white))}`)
    expect(findFramed((await decodePng(sheet.png))!)).toHaveLength(1)
  })

  it('una imagen que no viene de una nota no da nada', () => {
    expect(findFramed(picture(300, 200))).toEqual([])
    const page: Pixels = { width: 300, height: 200, data: new Uint8Array(300 * 200 * 4).fill(255) }
    // Unas manchas sueltas sobre blanco: no tienen marco.
    for (let y = 40; y < 90; y++) for (let x = 40; x < 40 + (y - 39) * 2; x++) page.data.set([20, 20, 20], (y * 300 + x) * 4)
    expect(findFramed(page)).toEqual([])
  })
})

describe('bloques HTML en la hoja', () => {
  const NOTE = ['# Colores', '', '```html Paleta', '<b>azul</b>', '```', '', '![][monte]', '', '```html', '<script>while (true);</script>', '```', '']
  const drawing = async () => new Blob([await pngOf(picture(160, 90, 5))], { type: 'image/png' })

  it('se ven en el PNG, dicen dónde están y al abrirlo vuelven a ser su código', async () => {
    const photo = await dataUrl(await pngOf(picture(60, 40, 2)))
    const text = [...NOTE, `[monte]: ${photo}`].join('\n')
    const drawPage = vi.fn(async (code: string) => (code.includes('while') ? null : drawing()))
    const first = await writeNotePng(text, { drawPage })
    expect(first).toMatchObject({ undrawn: 1, unread: 0, text })
    expect(first.sheet.tiles.size).toBe(2)

    const inside = (await textIn(first.sheet.png))!
    const place = /^```html Paleta (#xywh=\S+)$/m.exec(inside)![1]
    expect(inside).toContain('```html\n<script>')
    const sheet = (await decodePng(first.sheet.png, readChunks(first.sheet.png)))!
    const { x, y, w, h } = parseTileTarget(place, sheet)!
    expect([w, h]).toEqual([160, 90])
    const wanted = picture(160, 90, 5)
    expect([...sheet.data.slice((y * sheet.width + x) * 4, (y * sheet.width + x + w) * 4)]).toEqual([...wanted.data.slice(0, w * 4)])

    const opened = (await readNotePng(first.sheet.png))!
    expect(opened).toMatchObject({ text, lost: 0, damaged: false })

    // Guardar otra vez con otro texto no vuelve a dibujar nada; con otro código, sí.
    drawPage.mockClear()
    const again = await writeNotePng(text.replace('Colores', 'Otros'), { drawPage, sheet: first.sheet })
    expect(drawPage).not.toHaveBeenCalled()
    expect(await textIn(again.sheet.png)).toContain(`\`\`\`html Paleta ${place}`)
    await writeNotePng(text.replace('azul', 'rojo'), { drawPage, sheet: again.sheet })
    expect(drawPage).toHaveBeenCalledTimes(2)
  })

  it('una página muy alta se reduce por el ancho, para que se siga leyendo', async () => {
    const tall = async () => new Blob([await pngOf(picture(400, 1600))], { type: 'image/png' })
    const note = '```html\n<b>larga</b>\n```'
    const size = async (maxSide: number) => {
      const [{ w, h }] = (await writeNotePng(note, { drawPage: tall, maxSide })).sheet.tiles.values()
      return [w, h]
    }
    expect(await size(400)).toEqual([400, 1600])
  })

  it('sin quien los dibuje, va solo su código', async () => {
    const { sheet, text } = await writeNotePng(NOTE.join('\n'))
    expect(sheet.tiles.size).toBe(0)
    expect(await textIn(sheet.png)).toBe(text)
  })
})
