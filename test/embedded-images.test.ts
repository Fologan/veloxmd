import { describe, expect, it } from 'vitest'
import {
  PAYLOAD_MIN,
  appendDefinitions,
  dropOrphans,
  embedLinked,
  embeddedImages,
  embeddedMarkdown,
  extractEmbedded,
  formatBytes,
  freeLabel,
  insertCarried,
  joinCarried,
  keepDataLines,
  labelFromName,
  linkedImages,
  mergeDefinitions,
  payloadEdge,
  payloadInfo,
  payloadName,
  payloadRanges,
  proseEnd,
  readablePieces,
  splitDefinitions,
  usedLabels,
  withDefinitions,
  withoutEmbedded,
} from '../src/features/images/embedded.js'
import { imagesIn } from '../src/features/images/size.js'
import { definedReferences, parseReferenceDefinition, targetStamp } from '../src/reference-definitions.js'

/** Unos datos de imagen de `size` caracteres de base64, distintos según `seed`. */
function png(size = 400, seed = 'A'): string {
  return `data:image/png;base64,${seed.repeat(size)}`
}

describe('definiciones de enlace', () => {
  it('lee etiqueta y destino, con título o entre ángulos', () => {
    expect(parseReferenceDefinition('[foto]: media/a.png')).toEqual({ label: 'foto', target: 'media/a.png', from: 8, to: 19 })
    expect(parseReferenceDefinition('  [Foto 1]: <mi foto.png> "Título"')?.target).toBe('mi foto.png')
    expect(parseReferenceDefinition('[a]: https://x.y/z.png "Título"')?.target).toBe('https://x.y/z.png')
    expect(parseReferenceDefinition('[^nota]: texto')).toBeNull()
    expect(parseReferenceDefinition('[a]:   ')).toBeNull()
    expect(parseReferenceDefinition('texto [a]: b')).toBeNull()
  })

  it('con etiquetas repetidas vale la primera y no distingue mayúsculas', () => {
    const found = definedReferences(['[Foto]: a.png', 'texto', '[foto]: b.png', '[otra]: c.png'])
    expect([...found]).toEqual([['foto', 'a.png'], ['otra', 'c.png']])
  })

  it('la firma de un destino largo es corta y cambia con él', () => {
    const a = png(500000, 'A')
    const b = `${a.slice(0, 250000)}B${a.slice(250001)}`
    expect(targetStamp('media/a.png')).toBe('media/a.png')
    expect(targetStamp(a).length).toBeLessThan(140)
    expect(targetStamp(a)).toBe(targetStamp(`${a}`))
    expect(targetStamp(a)).not.toBe(targetStamp(`${a}A`))
    expect(b.length).toBe(a.length)
  })
})

describe('datos incrustados', () => {
  it('encuentra los datos largos y deja en paz los cortos', () => {
    const data = png()
    expect(payloadRanges(`[foto]: ${data}`)).toEqual([{ from: 8, to: 8 + data.length }])
    expect(payloadRanges(`![a](${data}) y ![b](${data} "t")`)).toHaveLength(2)
    expect(payloadRanges(`[foto]: ${png(20)}`)).toEqual([])
    expect(payloadRanges('x'.repeat(PAYLOAD_MIN * 4))).toEqual([])
    expect(payloadRanges(`data:text/plain;base64 no es ${'x'.repeat(400)};base64,${'A'.repeat(400)}`)).toEqual([])
  })

  it('unos datos acaban en un espacio, un paréntesis o el fin de línea', () => {
    const data = png()
    const line = `![a](${data})`
    expect(line.slice(payloadRanges(line)[0].to)).toBe(')')
    expect(payloadRanges(`${data} "título"`)[0].to).toBe(data.length)
    expect(payloadRanges(`${data}\nmás`)[0].to).toBe(data.length)
    // Los espacios de siempre cortan los datos; con letras que no caben en Latin-1 alrededor, igual.
    for (const end of [' ', '\t', '\r', '\f', '\v', '"', "'", '(', ')', '<', '>', '[', ']', '|']) {
      expect(payloadRanges(`“Foto” — 🙂 ${data}${end}más “texto”`)).toEqual([{ from: 12, to: 12 + data.length }])
    }
  })

  it('dice qué son y cuánto pesan', () => {
    expect(payloadInfo(`data:image/webp;base64,${'A'.repeat(4000)}`)).toEqual({ mime: 'image/webp', bytes: 3000 })
    expect(payloadInfo('data:image/png;base64,QUJD')).toEqual({ mime: 'image/png', bytes: 3 })
    expect(payloadInfo('data:image/png;base64,QUI=')).toEqual({ mime: 'image/png', bytes: 2 })
    expect(payloadInfo('data:image/png;base64,QQ==')).toEqual({ mime: 'image/png', bytes: 1 })
    expect(payloadName('image/webp')).toBe('WebP')
    expect(payloadName('image/svg+xml')).toBe('SVG')
    expect(payloadName('image/x-icon')).toBe('ICON')
    expect(formatBytes(900)).toBe('900 B')
    expect(formatBytes(340 * 1024, 'es')).toBe('340 KB')
    expect(formatBytes(1.25 * 1024 * 1024, 'es')).toBe('1,3 MB')
    expect(formatBytes(1.25 * 1024 * 1024, 'en')).toBe('1.3 MB')
  })

  it('lo que se lee es lo de alrededor', () => {
    const data = png()
    const line = `![pie](${data}) y sigue`
    expect(readablePieces('sin datos')).toBeNull()
    expect(readablePieces(line)!.map(({ from, to }) => line.slice(from, to))).toEqual(['![pie](', ') y sigue'])
    expect(withoutEmbedded(`Hola ![pie](${data}) mundo\n\n[foto]: ${data}\nfin`)).toBe('Hola ![pie]() mundo\n\nfin')
    expect(withoutEmbedded(`a\n[foto]: ${data}`)).toBe('a\n')
  })

  it('el cursor no se queda dentro de unos datos', () => {
    const data = png()
    const line = `[foto]: ${data} fin`
    const end = 8 + data.length
    expect(payloadEdge(line, 8, -1)).toBe(8)
    expect(payloadEdge(line, 9, 1)).toBe(end)
    expect(payloadEdge(line, end - 1, -1)).toBe(8)
    expect(payloadEdge(line, end, -1)).toBe(end)
    expect(payloadEdge('corta', 2, 1)).toBe(2)
  })
})

describe('imágenes por referencia en una línea', () => {
  it('las reconoce con pie, sin pie y abreviadas', () => {
    const [full] = imagesIn('Mira ![La playa|300][playa] qué bien')
    expect(full).toMatchObject({ kind: 'reference', from: 5, to: 27, src: 'playa', alt: 'La playa', width: 300 })
    expect(imagesIn('![][playa]')[0]).toMatchObject({ kind: 'reference', src: 'playa', alt: '', from: 0, to: 10 })
    expect(imagesIn('![playa][]')[0]).toMatchObject({ kind: 'reference', src: 'playa', alt: 'playa' })
    expect(imagesIn('![][]')).toEqual([])
    expect(imagesIn('![a](b.png) ![c][d]').map((image) => image.kind)).toEqual(['markdown', 'reference'])
  })
})

describe('etiquetas', () => {
  it('salen del nombre del archivo', () => {
    expect(labelFromName('Playa 2024.JPG')).toBe('playa-2024')
    expect(labelFromName('media/Mi%20foto (1).png')).toBe('mi-foto-1')
    expect(labelFromName('niño [raro]^.webp')).toBe('niño-raro')
    expect(labelFromName('', 'imagen')).toBe('imagen')
    expect(labelFromName('....png', 'imagen')).toBe('imagen')
  })

  it('una ocupada pasa a la siguiente libre', () => {
    const taken = new Set(['foto', 'foto-2'])
    expect(freeLabel('otra', taken)).toBe('otra')
    expect(freeLabel('Foto', taken)).toBe('Foto-3')
  })

  it('sabe qué etiquetas usa un texto', () => {
    expect([...usedLabels('![a][Uno] [b][dos] ![tres][] [cuatro] [e](f) [g]: h ![[wiki.png]]')].sort()).toEqual(['cuatro', 'dos', 'tres', 'uno'])
    expect(usedLabels(`[foto]: ${png()}`).size).toBe(0)
  })
})

describe('un texto con sus imágenes a cuestas', () => {
  const definitions = new Map([['playa', png(400, 'P')], ['web', 'https://x.y/z.png'], ['monte', png(400, 'M')]])

  it('se lleva los datos de las imágenes que usa, y se recupera tal cual', () => {
    for (const text of ['Mira ![a][Playa] y [b][web]', 'Mira ![a][playa]\n', '![][monte]\n![][playa]']) {
      const carried = withDefinitions(text, definitions)
      expect(carried.startsWith(`${text}\n\n[`)).toBe(true)
      expect(carried).not.toContain('https://x.y')
      expect(splitDefinitions(carried).body).toBe(text)
    }
    expect(withDefinitions('sin imágenes', definitions)).toBe('sin imágenes')
    expect(withDefinitions('[b][web]', definitions)).toBe('[b][web]')
    const own = `![a][playa]\n\n[playa]: ${png(400, 'P')}`
    expect(withDefinitions(own, definitions)).toBe(own)
  })

  it('separa las definiciones del final aunque vengan de otro editor', () => {
    const text = `# Nota\n\n![a][uno] y ![b][dos]\n\n[uno]: ${png(400, 'U')}\n\n[dos]: ${png(400, 'D')}\n`
    const { body, definitions: found } = splitDefinitions(text)
    expect(body).toBe('# Nota\n\n![a][uno] y ![b][dos]')
    expect(found.map(({ label }) => label)).toEqual(['uno', 'dos'])
    expect(splitDefinitions('[a]: https://x.y\n[b]: c.png')).toEqual({ body: '[a]: https://x.y\n[b]: c.png', definitions: [] })
    expect(splitDefinitions(`[uno]: ${png()}`)).toEqual({ body: '', definitions: [{ label: 'uno', target: png() }] })
  })

  it('al llegar a una nota, aprovecha las repetidas y renombra las que chocan', () => {
    const existing = new Map([['foto', png(400, 'A')], ['otra', png(400, 'B')]])
    // La misma imagen con la misma etiqueta: nada que añadir.
    expect(mergeDefinitions(existing, '![][foto]', [{ label: 'foto', target: png(400, 'A') }])).toEqual({ body: '![][foto]', definitions: [] })
    // La misma imagen con otra etiqueta: usa la que ya hay.
    expect(mergeDefinitions(existing, '![x][nueva]', [{ label: 'nueva', target: png(400, 'B') }])).toEqual({ body: '![x][otra]', definitions: [] })
    // Otra imagen con una etiqueta ocupada: cambia de nombre.
    expect(mergeDefinitions(existing, '![x][Foto] ![foto][] ![foto]', [{ label: 'Foto', target: png(400, 'C') }])).toEqual({
      body: '![x][Foto-2] ![foto][Foto-2] ![foto][Foto-2]',
      definitions: [{ label: 'Foto-2', target: png(400, 'C') }],
    })
    // Dos que llegan y se cruzan los nombres: cada una acaba con el suyo.
    const crossed = mergeDefinitions(new Map([['a', png(400, 'Z')]]), '![][a] ![][a-2]', [{ label: 'a', target: png(400, 'X') }, { label: 'a-2', target: png(400, 'Y') }])
    expect(crossed.body).toBe('![][a-3] ![][a-2]')
    expect(crossed.definitions).toEqual([{ label: 'a-3', target: png(400, 'X') }, { label: 'a-2', target: png(400, 'Y') }])
  })

  it('varios archivos pegados a la vez dejan sus definiciones juntas al final', () => {
    const joined = joinCarried([embeddedMarkdown('image.png', png(400, 'A')), embeddedMarkdown('image.png', png(400, 'B')), '![[suelta.png]]', embeddedMarkdown('Playa.jpg', png(400, 'A'))])
    expect(joined).toBe(`![][image]\n![][image-2]\n![[suelta.png]]\n![][image]\n\n[image]: ${png(400, 'A')}\n[image-2]: ${png(400, 'B')}`)
  })

  it('las definiciones van al final de la nota, tras una línea en blanco', () => {
    const added = [{ label: 'foto', target: png() }]
    expect(appendDefinitions(['Hola'], added)).toEqual(['Hola', '', `[foto]: ${png()}`])
    expect(appendDefinitions(['Hola', '', ''], added)).toEqual(['Hola', '', `[foto]: ${png()}`, '', ''])
    expect(appendDefinitions(['Hola', '', `[a]: ${png(400, 'B')}`, ''], added)).toEqual(['Hola', '', `[a]: ${png(400, 'B')}`, `[foto]: ${png()}`, ''])
    expect(appendDefinitions([''], added)).toEqual([`[foto]: ${png()}`, ''])
  })

  it('pegar un texto con definiciones lo escribe en el cursor y manda los datos al final', () => {
    const lines = ['Uno', 'Dos tres', 'Fin']
    const result = insertCarried(lines, { line: 1, offset: 4 }, { line: 1, offset: 4 }, `![a][foto]\nsigue\n\n[foto]: ${png()}`)!
    expect(result.lines).toEqual(['Uno', 'Dos ![a][foto]', 'siguetres', 'Fin', '', `[foto]: ${png()}`])
    expect(result.caret).toEqual({ line: 2, offset: 5 })
    expect(insertCarried(lines, { line: 0, offset: 0 }, { line: 0, offset: 0 }, 'texto normal')).toBeNull()
    // Sobre una selección de varias líneas, y al final de la nota.
    const over = insertCarried(lines, { line: 1, offset: 0 }, { line: 2, offset: 3 }, `![][foto]\n\n[foto]: ${png()}`)!
    expect(over.lines).toEqual(['Uno', '![][foto]', '', `[foto]: ${png()}`])
    expect(over.caret).toEqual({ line: 1, offset: 9 })
  })
})

describe('nada se escribe en la línea de los datos', () => {
  const D = `[foto]: ${png()}`
  /** Escribe `insert` en una línea y columna, y da la nota y el texto hasta el cursor. */
  function write(lines: string[], line: number, offset: number, insert: string, labels = false) {
    const text = lines.join('\n')
    const flatOf = (at: { line: number; offset: number }) => lines.slice(0, at.line).reduce((sum, item) => sum + item.length + 1, at.offset)
    const locate = (flat: number) => {
      const before = text.slice(0, flat).split('\n')
      return { line: before.length - 1, offset: before[before.length - 1].length }
    }
    const from = flatOf({ line, offset })
    const edit = { changes: [{ from, to: from, insert }], anchor: from + insert.length, head: from + insert.length }
    const kept = keepDataLines(lines, edit, locate, flatOf, labels)
    const [change] = kept.changes
    const result = text.slice(0, change.from) + change.insert + text.slice(change.to)
    return { result: result.split('\n'), upTo: result.slice(0, kept.head), same: kept === edit }
  }

  it('va al final del texto, en su párrafo, y el cursor con ello', () => {
    for (const offset of [0, 3, 8, D.length]) {
      expect(write(['Hola', '', D], 2, offset, 'sigo')).toMatchObject({ result: ['Hola', '', 'sigo', '', D], upTo: 'Hola\n\nsigo' })
    }
    // Un Intro abre ese párrafo; los de más no se amontonan.
    expect(write(['Hola', '', D], 2, D.length, '\n')).toMatchObject({ result: ['Hola', '', '', '', D], upTo: 'Hola\n\n' })
    expect(write(['Hola', '', D], 2, D.length, '\n\nsigo\n')).toMatchObject({ result: ['Hola', '', 'sigo', '', '', D], upTo: 'Hola\n\nsigo\n' })
  })

  it('con varias imágenes, por encima de todos los datos', () => {
    const other = `[otra]: ${png(400, 'B')}`
    expect(write(['Hola', '', D, other], 3, other.length, 'x').result).toEqual(['Hola', '', 'x', '', D, other])
    // Si hay más texto debajo, en el sitio de esa imagen.
    expect(write(['Hola', '', D, '', 'Fin'], 2, 0, 'x').result).toEqual(['Hola', '', 'x', '', D, '', 'Fin'])
  })

  it('sin texto encima, o sin hueco, los datos quedan separados', () => {
    expect(write([D], 0, 0, 'x')).toMatchObject({ result: ['x', '', D], upTo: 'x' })
    expect(write(['Hola', D], 1, 4, 'x').result).toEqual(['Hola', '', 'x', '', D])
    expect(write(['', D], 1, 0, 'x').result).toEqual(['x', '', D])
    expect(write(['Hola', '', '', D], 3, 0, 'x').result).toEqual(['Hola', 'x', '', D])
  })

  it('con el Markdown a la vista se puede retocar la etiqueta', () => {
    expect(write(['Hola', '', D], 2, 5, '-2', true).same).toBe(true)
    expect(write(['Hola', '', D], 2, 5, '![][b]', true).result).toEqual(['Hola', '', '![][b]', '', D])
    expect(write(['Hola', '', D], 0, 4, ' tú').same).toBe(true)
  })

  it('un texto arrastrado hasta ahí sale de donde estaba y queda seleccionado', () => {
    const lines = ['Uno', 'Dos', '', D]
    const at = lines.join('\n').length
    const edit = { changes: [{ from: at, to: at, insert: 'Uno' }, { from: 0, to: 3, insert: '' }], anchor: at - 3, head: at }
    const kept = keepDataLines(lines, edit, (flat) => (flat === at ? { line: 3, offset: D.length } : { line: 0, offset: flat }), ({ line, offset }) => (line === 1 ? 4 + offset : 0))
    expect(kept.changes).toEqual([{ from: 7, to: 7, insert: '\n\nUno' }, { from: 0, to: 3, insert: '' }])
    expect([kept.anchor, kept.head]).toEqual([6, 9])
  })

  it('sabe dónde acaba el texto', () => {
    expect(proseEnd(['Hola', '', D, ''])).toEqual({ line: 0, offset: 4 })
    expect(proseEnd(['Hola', '', '', D])).toEqual({ line: 1, offset: 0 })
    expect(proseEnd(['Hola', D])).toEqual({ line: 0, offset: 4 })
    expect(proseEnd([D])).toBeNull()
    expect(proseEnd(['Hola', '', D, 'Fin'])).toBeNull()
    expect(proseEnd(['Hola'])).toBeNull()
  })
})

describe('borrar la última imagen se lleva sus datos', () => {
  const data = png()
  const lines = ['Hola ![a][foto] y ![b][foto]', 'Otra ![c][otra]', '', `[foto]: ${data}`, `[otra]: ${png(400, 'B')}`]

  it('si queda otro uso, los datos se quedan', () => {
    const next = ['Hola  y ![b][foto]', ...lines.slice(1)]
    expect(dropOrphans(next, '![a][foto]')).toBe(next)
  })

  it('sin usos, la definición se va; y con ella el hueco si era la última', () => {
    const next = ['Hola  y ', ...lines.slice(1)]
    expect(dropOrphans(next, '![a][foto] y ![b][foto]')).toEqual(['Hola  y ', 'Otra ![c][otra]', '', `[otra]: ${png(400, 'B')}`])
    expect(dropOrphans(['Hola ', '', `[foto]: ${data}`], '![a][foto]')).toEqual(['Hola '])
    expect(dropOrphans(['Hola ', '', `[foto]: ${data}`, ''], '![a][foto]')).toEqual(['Hola ', ''])
  })

  it('no toca nada si lo borrado no traía una imagen entera, ni las definiciones que no son datos', () => {
    const half = ['Hola ![a][fot]', '', `[foto]: ${data}`]
    expect(dropOrphans(half, 'o')).toBe(half)
    const link = ['Hola ', '', '[foto]: https://x.y/z.png']
    expect(dropOrphans(link, '![a][foto]')).toBe(link)
  })
})

describe('meter las imágenes en la nota y sacarlas', () => {
  const A = png(400, 'A')
  const B = png(400, 'B')
  const note = [
    '---',
    'cover: ![[no.png]]',
    '---',
    '# Viaje',
    '![[Playa 2024.jpg|La playa|300]] y ![mapa|200](media/mapa.png)',
    '```',
    '![[codigo.png]]',
    '```',
    'Otra vez ![](media/mapa.png) y ![web](https://x.y/z.png) y ![logo][logo]',
    '',
    '[logo]: media/logo.png',
  ]

  it('lista las imágenes que viven en archivos', () => {
    expect(linkedImages(note)).toEqual(['Playa 2024.jpg', 'media/mapa.png', 'media/logo.png'])
  })

  it('las mete: cada una con su etiqueta y sus datos al final', () => {
    const C = png(400, 'C')
    const loaded = new Map([['Playa 2024.jpg', A], ['media/mapa.png', B], ['media/logo.png', C]])
    const { lines, count } = embedLinked(note, loaded)
    expect(count).toBe(4)
    expect(lines).toEqual([
      '---',
      'cover: ![[no.png]]',
      '---',
      '# Viaje',
      '![La playa|300][playa-2024] y ![mapa|200][mapa]',
      '```',
      '![[codigo.png]]',
      '```',
      'Otra vez ![][mapa] y ![web](https://x.y/z.png) y ![logo][logo]',
      '',
      `[logo]: ${C}`,
      `[playa-2024]: ${A}`,
      `[mapa]: ${B}`,
    ])
    // Otra pasada no cambia nada.
    expect(embedLinked(lines, loaded).count).toBe(0)
  })

  it('las que no se pudieron cargar se quedan como estaban', () => {
    const { lines, count } = embedLinked(['![[a.png]] ![[b.png]]'], new Map([['b.png', B]]))
    expect(count).toBe(1)
    expect(lines).toEqual(['![[a.png]] ![][b]', '', `[b]: ${B}`])
  })

  it('las que llevan los datos a la vista pasan a tenerlos al final', () => {
    const { lines } = embedLinked([`Mira ![Mi foto](${A}) y ![](${A})`], new Map())
    expect(lines).toEqual(['Mira ![Mi foto][mi-foto] y ![][mi-foto]', '', `[mi-foto]: ${A}`])
  })

  it('lista las que van dentro y las saca a archivos', () => {
    const inside = ['Hola ![La playa|300][playa] y ![][Playa]', `Suelta ![x](${B})`, '', `[playa]: ${A}`, '[web]: https://x.y/z.png', '']
    expect(embeddedImages(inside)).toEqual([{ label: '', name: 'x', data: B }, { label: 'playa', name: 'playa', data: A }])
    const saved = new Map([[A, 'playa.png'], [B, 'media/x 1.png']])
    expect(extractEmbedded(inside, saved)).toEqual({
      count: 2,
      lines: ['Hola ![[playa.png|La playa|300]] y ![[playa.png]]', 'Suelta ![[media/x 1.png|x]]', '', '[web]: https://x.y/z.png', ''],
    })
    expect(extractEmbedded(inside, saved, 'markdown').lines).toEqual(['Hola ![La playa|300](playa.png) y ![](playa.png)', 'Suelta ![x](media/x%201.png)', '', '[web]: https://x.y/z.png', ''])
    expect(extractEmbedded(['![][playa]', '', `[playa]: ${A}`], saved).lines).toEqual(['![[playa.png]]'])
  })

  it('meter y sacar devuelve la nota de partida', () => {
    const start = ['![[playa.png|La playa|300]] y ![[mapa.png]]', 'fin']
    const inside = embedLinked(start, new Map([['playa.png', A], ['mapa.png', B]])).lines
    expect(extractEmbedded(inside, new Map([[A, 'playa.png'], [B, 'mapa.png']])).lines).toEqual(start)
  })
})
