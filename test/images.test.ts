import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  attachmentMarkdown,
  dataUrlFile,
  deleteImage,
  fileName,
  filesFromTransfer,
  getImageWidth,
  handleFilePaste,
  htmlWithInlineImages,
  IMAGE_SELECTED,
  IMAGE_SELECTING,
  ImageController,
  imageAt,
  imageElementPosition,
  imagesIn,
  imageWidth,
  isImageFile,
  isImagePath,
  locateImage,
  nextZoom,
  openLightbox,
  pastedImageName,
  placeImages,
  removeImageWidth,
  resetImageWidth,
  resizeImage,
  selectImageAlt,
  selectImageSource,
  setImageWidth,
  skipImage,
  steppedWidth,
  stepImageWidth,
  wheelZoom,
  wrapIndex,
  type ImageHost,
  type ImagePosition,
} from '../src/features/images'
import type { TextEdit, TextState } from '../src/features/typing/types'

const applyEdit = (doc: string, edit: TextEdit) => {
  let out = doc
  for (const change of [...edit.changes].sort((a, b) => b.from - a.from)) {
    out = out.slice(0, change.from) + change.insert + out.slice(change.to)
  }
  return out
}
const st = (doc: string, at = 0): TextState => ({ doc, anchor: at, head: at })
const run = (doc: string, edit: TextEdit | null) => (edit ? applyEdit(doc, edit) : null)

// ── size.ts ─────────────────────────────────────────────────────────────────

describe('imagesIn', () => {
  it('wikilink simple', () => {
    const [image] = imagesIn('a ![[foto.png]] b')
    expect(image).toMatchObject({ kind: 'wikilink', from: 2, to: 15, src: 'foto.png', alt: '', width: null, height: null })
    expect(image.srcRange).toEqual({ from: 5, to: 13 })
    expect(image.altRange).toEqual({ from: 13, to: 13 })
  })

  it('wikilink con ancho', () => {
    const [image] = imagesIn('![[foto.png|300]]')
    expect(image).toMatchObject({ src: 'foto.png', alt: '', width: 300, height: null })
    expect(image.altRange).toEqual({ from: 12, to: 12 })
    expect(image.labelRange).toEqual({ from: 12, to: 15 })
  })

  it('wikilink con texto y tamaño WxH', () => {
    const line = '![[dir/foto.jpg|un pie|300x200]]'
    const [image] = imagesIn(line)
    expect(image).toMatchObject({ src: 'dir/foto.jpg', alt: 'un pie', width: 300, height: 200 })
    expect(line.slice(image.altRange.from, image.altRange.to)).toBe('un pie')
  })

  it('wikilink con texto sin tamaño', () => {
    const [image] = imagesIn('![[foto.webp|descripción]]')
    expect(image).toMatchObject({ alt: 'descripción', width: null })
  })

  it('wikilink que no es imagen no cuenta', () => {
    expect(imagesIn('![[nota]] ![[doc.pdf]]')).toEqual([])
  })

  it('wikilink con fragmento y extensión en mayúsculas', () => {
    expect(imagesIn('![[FOTO.PNG#x]]')[0]?.src).toBe('FOTO.PNG#x')
  })

  it('markdown simple', () => {
    const line = 'x ![gato](img/gato.png) y'
    const [image] = imagesIn(line)
    expect(image).toMatchObject({ kind: 'markdown', from: 2, to: 23, src: 'img/gato.png', alt: 'gato', width: null })
    expect(line.slice(image.srcRange.from, image.srcRange.to)).toBe('img/gato.png')
    expect(line.slice(image.altRange.from, image.altRange.to)).toBe('gato')
  })

  it('markdown con ancho en el alt', () => {
    expect(imagesIn('![gato|300](u.png)')[0]).toMatchObject({ alt: 'gato', width: 300 })
    expect(imagesIn('![300](u.png)')[0]).toMatchObject({ alt: '', width: 300 })
    expect(imagesIn('![|250x100](u.png)')[0]).toMatchObject({ alt: '', width: 250, height: 100 })
  })

  it('markdown con <ruta>, título y paréntesis anidados', () => {
    const line = '![a](<mi foto.png> "título") ![b](https://x.org/a_(b).png)'
    const [first, second] = imagesIn(line)
    expect(first.src).toBe('mi foto.png')
    expect(line.slice(first.srcRange.from, first.srcRange.to)).toBe('mi foto.png')
    expect(first.to).toBe(line.indexOf(')') + 1)
    expect(second.src).toBe('https://x.org/a_(b).png')
    expect(second.to).toBe(line.length)
  })

  it('markdown con corchetes escapados en el alt', () => {
    expect(imagesIn('![a \\] b](u.png)')[0]?.alt).toBe('a \\] b')
  })

  it('varias imágenes y mezcla', () => {
    const images = imagesIn('![[a.png]]![b](b.png) ![[c.gif|10]]')
    expect(images.map((image) => image.src)).toEqual(['a.png', 'b.png', 'c.gif'])
  })

  it('ignora código en línea y escapes', () => {
    expect(imagesIn('`![[a.png]]` \\![b](b.png) ``![c](c.png)``')).toEqual([])
    expect(imagesIn('`sin cerrar ![[a.png]]')).toHaveLength(1)
  })

  it('sintaxis incompleta no es imagen', () => {
    expect(imagesIn('![a](sin cerrar')).toEqual([])
    expect(imagesIn('![a] (b.png)')).toEqual([])
    expect(imagesIn('![[a.png]')).toEqual([])
    expect(imagesIn('[a](b.png)')).toEqual([])
  })
})

describe('imageAt', () => {
  const line = 'ab ![[x.png]] cd'
  it('dentro, en el inicio y justo al final', () => {
    expect(imageAt(line, 3)?.src).toBe('x.png')
    expect(imageAt(line, 8)?.src).toBe('x.png')
    expect(imageAt(line, 13)?.src).toBe('x.png')
  })
  it('fuera', () => {
    expect(imageAt(line, 2)).toBeNull()
    expect(imageAt(line, 14)).toBeNull()
  })
  it('entre dos pegadas prefiere la que empieza', () => {
    expect(imageAt('![[a.png]]![[b.png]]', 10)?.src).toBe('b.png')
  })
})

describe('ancho', () => {
  it('imageWidth de un embed suelto', () => {
    expect(imageWidth('![[a.png|300]]')).toEqual({ width: 300, height: null })
    expect(imageWidth('![x|20x30](a.png)')).toEqual({ width: 20, height: 30 })
    expect(imageWidth('![[a.png]]')).toBeNull()
    expect(imageWidth('hola ![[a.png|3]]')).toBeNull()
  })

  it('getImageWidth', () => {
    expect(getImageWidth('![[a.png|120]]', 0)).toBe(120)
    expect(getImageWidth('![[a.png]]', 0)).toBeNull()
    expect(getImageWidth('texto', 0)).toBeNull()
  })

  it.each([
    ['![[a.png]]', 300, '![[a.png|300]]'],
    ['![[a.png|100]]', 300, '![[a.png|300]]'],
    ['![[a.png|100x50]]', 300, '![[a.png|300]]'],
    ['![[a.png|pie]]', 300, '![[a.png|pie|300]]'],
    ['![[a.png|pie|100]]', 300, '![[a.png|pie|300]]'],
    ['![](a.png)', 300, '![300](a.png)'],
    ['![gato](a.png)', 300, '![gato|300](a.png)'],
    ['![gato|10](a.png)', 300, '![gato|300](a.png)'],
    ['![|10](a.png)', 300, '![|300](a.png)'],
  ])('setImageWidth %s → %i', (line, width, expected) => {
    expect(setImageWidth(`x ${line} y`, 3, width)).toBe(`x ${expected} y`)
  })

  it('setImageWidth redondea y no baja de 1', () => {
    expect(setImageWidth('![[a.png]]', 0, 99.6)).toBe('![[a.png|100]]')
    expect(setImageWidth('![[a.png]]', 0, -5)).toBe('![[a.png|1]]')
  })

  it.each([
    ['![[a.png|300]]', '![[a.png]]'],
    ['![[a.png|pie|300]]', '![[a.png|pie]]'],
    ['![[a.png|pie]]', '![[a.png|pie]]'],
    ['![300](a.png)', '![](a.png)'],
    ['![gato|300](a.png)', '![gato](a.png)'],
  ])('removeImageWidth %s', (line, expected) => {
    expect(removeImageWidth(line, 0)).toBe(expected)
  })

  it('sin imagen la línea no cambia', () => {
    expect(setImageWidth('hola', 1, 10)).toBe('hola')
    expect(removeImageWidth('hola', 1)).toBe('hola')
  })

  it('steppedWidth va a múltiplos de 25 con mínimo y máximo', () => {
    expect(steppedWidth(300, 1)).toBe(325)
    expect(steppedWidth(310, 1)).toBe(325)
    expect(steppedWidth(310, -1)).toBe(300)
    expect(steppedWidth(300, -1)).toBe(275)
    expect(steppedWidth(30, -1)).toBe(25)
    expect(steppedWidth(25, -1)).toBe(20)
    expect(steppedWidth(500, 1, 400)).toBe(400)
  })

  it('isImagePath', () => {
    expect(isImagePath('a%20b.png')).toBe(true)
    expect(isImagePath('a.svg#x')).toBe(true)
    expect(isImagePath('a.md')).toBe(false)
    expect(isImagePath('100%.png')).toBe(true)
  })
})

describe('skipImage', () => {
  const line = 'ab ![[x.png]] cd'
  it('adelante desde el inicio o el interior salta al final', () => {
    expect(skipImage(line, 3, 'forward')).toBe(13)
    expect(skipImage(line, 7, 'forward')).toBe(13)
  })
  it('atrás desde el final o el interior salta al inicio', () => {
    expect(skipImage(line, 13, 'backward')).toBe(3)
    expect(skipImage(line, 7, 'backward')).toBe(3)
  })
  it('fuera de la imagen: null', () => {
    expect(skipImage(line, 13, 'forward')).toBeNull()
    expect(skipImage(line, 3, 'backward')).toBeNull()
    expect(skipImage(line, 0, 'forward')).toBeNull()
  })
})

// ── commands.ts ─────────────────────────────────────────────────────────────

describe('comandos', () => {
  const doc = 'título\nantes ![[a.png|pie]] después\nfin'
  const at = doc.indexOf('![[')

  it('locateImage en offsets planos', () => {
    const located = locateImage(doc, at + 3)
    expect(located).toMatchObject({ from: at, to: at + '![[a.png|pie]]'.length, lineStart: 7 })
    expect(locateImage(doc, 2)).toBeNull()
    expect(locateImage(doc, -1)).toBeNull()
  })

  it('resizeImage pone el ancho y deja el cursor al inicio', () => {
    const edit = resizeImage(st(doc), at, 300)!
    expect(applyEdit(doc, edit)).toBe('título\nantes ![[a.png|pie|300]] después\nfin')
    expect(edit.anchor).toBe(at)
    expect(edit.head).toBe(at)
  })

  it('resizeImage sin cambio: null', () => {
    expect(resizeImage(st(doc), at, null)).toBeNull()
    expect(resizeImage(st(doc), 0, 100)).toBeNull()
  })

  it('stepImageWidth parte del ancho escrito o del dibujado', () => {
    expect(run('![[a.png|300]]', stepImageWidth(st(''), 0, 1))).toBeNull()
    expect(run('![[a.png|300]]', stepImageWidth(st('![[a.png|300]]'), 0, 1))).toBe('![[a.png|325]]')
    expect(run('![[a.png|300]]', stepImageWidth(st('![[a.png|300]]'), 0, -1))).toBe('![[a.png|275]]')
    expect(run('![[a.png]]', stepImageWidth(st('![[a.png]]'), 0, 1, 412))).toBe('![[a.png|425]]')
    expect(run('![[a.png]]', stepImageWidth(st('![[a.png]]'), 0, 1, 412, 400))).toBe('![[a.png|400]]')
    expect(run('![x](a.png)', stepImageWidth(st('![x](a.png)'), 0, -1, 100))).toBe('![x|75](a.png)')
  })

  it('resetImageWidth', () => {
    expect(run('![[a.png|300]]', resetImageWidth(st('![[a.png|300]]'), 2))).toBe('![[a.png]]')
  })

  it('deleteImage', () => {
    const edit = deleteImage(st(doc), at + 5)!
    expect(applyEdit(doc, edit)).toBe('título\nantes  después\nfin')
    expect(edit.head).toBe(at)
  })

  it('selectImageSource selecciona la ruta sin cambiar el texto', () => {
    const edit = selectImageSource(st(doc), at)!
    expect(edit.changes).toEqual([])
    expect(doc.slice(edit.anchor, edit.head)).toBe('a.png')
    const md = 'x ![gato](<una ruta.png>)'
    const mdEdit = selectImageSource(st(md), 2)!
    expect(md.slice(mdEdit.anchor, mdEdit.head)).toBe('una ruta.png')
  })

  it('selectImageAlt selecciona el texto alternativo', () => {
    const edit = selectImageAlt(st(doc), at)!
    expect(edit.changes).toEqual([])
    expect(doc.slice(edit.anchor, edit.head)).toBe('pie')
    const md = '![gato|30](a.png)'
    const mdEdit = selectImageAlt(st(md), 0)!
    expect(md.slice(mdEdit.anchor, mdEdit.head)).toBe('gato')
  })

  it.each([
    ['![[a.png]]', '![[a.png|▮]]'],
    ['![[a.png|300]]', '![[a.png|▮|300]]'],
    ['![[a.png|]]', '![[a.png|▮]]'],
    ['![300](a.png)', '![▮|300](a.png)'],
    ['![|300](a.png)', '![▮|300](a.png)'],
    ['![](a.png)', '![▮](a.png)'],
  ])('selectImageAlt sin texto prepara dónde escribir: %s', (source, expected) => {
    const edit = selectImageAlt(st(source), 0)!
    expect(edit.anchor).toBe(edit.head)
    const out = applyEdit(source, edit)
    expect(out.slice(0, edit.head) + '▮' + out.slice(edit.head)).toBe(expected)
  })

  it('al escribir el alt queda bien formado', () => {
    for (const [source, expected] of [
      ['![[a.png|300]]', '![[a.png|pie|300]]'],
      ['![300](a.png)', '![pie|300](a.png)'],
      ['![[a.png]]', '![[a.png|pie]]'],
    ]) {
      const edit = selectImageAlt(st(source), 0)!
      const out = applyEdit(source, edit)
      const typed = out.slice(0, edit.head) + 'pie' + out.slice(edit.head)
      expect(typed).toBe(expected)
      expect(imagesIn(typed)[0]).toMatchObject({ alt: 'pie' })
    }
  })
})

// ── attachments.ts ──────────────────────────────────────────────────────────

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

function transfer(data: Record<string, string>, files: File[] = []): DataTransfer {
  return {
    files,
    items: [],
    getData: (type: string) => data[type] ?? '',
  } as unknown as DataTransfer
}

function pasteEvent(dt: DataTransfer): ClipboardEvent & { prevented: boolean } {
  const event = { clipboardData: dt, prevented: false, preventDefault() { event.prevented = true } }
  return event as unknown as ClipboardEvent & { prevented: boolean }
}

describe('adjuntos', () => {
  it('attachmentMarkdown en los dos estilos', () => {
    expect(attachmentMarkdown('adjuntos/foto 1.png', true, 'wikilink')).toBe('![[adjuntos/foto 1.png]]')
    expect(attachmentMarkdown('doc.pdf', false, 'wikilink')).toBe('[[doc.pdf]]')
    expect(attachmentMarkdown('adjuntos/foto 1.png', true, 'markdown')).toBe('![](adjuntos/foto%201.png)')
    expect(attachmentMarkdown('a/informe (v2).pdf', false, 'markdown')).toBe('[informe (v2).pdf](a/informe%20%28v2%29.pdf)')
    expect(attachmentMarkdown('a\\b.png', true)).toBe('![[a/b.png]]')
  })

  it('isImageFile por tipo o extensión', () => {
    expect(isImageFile(new File(['x'], 'a.bin', { type: 'image/png' }))).toBe(true)
    expect(isImageFile(new File(['x'], 'a.JPG'))).toBe(true)
    expect(isImageFile(new File(['x'], 'a.pdf', { type: 'application/pdf' }))).toBe(false)
  })

  it('filesFromTransfer usa files o, si no, items', () => {
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    expect(filesFromTransfer(transfer({}, [file]))).toEqual([file])
    const fromItems = { files: [], items: [{ kind: 'file', getAsFile: () => file }, { kind: 'string', getAsFile: () => null }] } as unknown as DataTransfer
    expect(filesFromTransfer(fromItems)).toEqual([file])
  })

  it('dataUrlFile decodifica PNG en base64', async () => {
    const file = dataUrlFile(`data:image/png;base64,${PNG_1PX}`, 'x.png')!
    expect(file.type).toBe('image/png')
    expect(file.name).toBe('x.png')
    const bytes = new Uint8Array(await file.arrayBuffer())
    expect([...bytes.slice(1, 4)].map((b) => String.fromCharCode(b)).join('')).toBe('PNG')
    expect(dataUrlFile('data:image/svg+xml;base64,AAAA', 'x.svg')).toBeNull()
    expect(dataUrlFile('data:image/png;base64,***', 'x.png')).toBeNull()
  })

  it('placeImages sustituye o quita los tokens', () => {
    const text = 'a ![x](veloxmd-image-0) b ![y \\] z](veloxmd-image-1) c'
    expect(placeImages(text, new Map([['veloxmd-image-0', '![[p.png]]']]))).toBe('a ![[p.png]] b  c')
  })

  it('pastedImageName', () => {
    const date = new Date(2026, 11, 14, 9, 5, 3)
    expect(pastedImageName('image/png', date)).toBe('Pasted image 20261214090503.png')
    expect(pastedImageName('image/jpeg', date, 2)).toBe('Pasted image 20261214090503-2.jpg')
  })

  it('htmlWithInlineImages aparta solo las data: grandes', () => {
    const big = `data:image/png;base64,${'A'.repeat(1200)}`
    const html = `<p>Hola <img alt="g" src="${big}"> y <img src="data:image/png;base64,AAAA"></p>`
    const result = htmlWithInlineImages(html)
    expect(result.images).toEqual([{ token: 'veloxmd-image-0', dataUrl: big }])
    expect(result.text).toContain('![g](veloxmd-image-0)')
    expect(htmlWithInlineImages('<p>sin imágenes</p>')).toEqual({ text: '', images: [] })
  })

  it('handleFilePaste guarda archivos y devuelve sus enlaces', async () => {
    const files = [new File(['x'], 'a.png', { type: 'image/png' }), new File(['y'], 'b.pdf', { type: 'application/pdf' })]
    const event = pasteEvent(transfer({}, files))
    const save = vi.fn(async (file: File) => `adjuntos/${file.name}`)
    const promise = handleFilePaste(event, save)
    expect(event.prevented).toBe(true)
    expect(await promise).toBe('![[adjuntos/a.png]]\n[[adjuntos/b.pdf]]')
    expect(save).toHaveBeenCalledTimes(2)
  })

  it('handleFilePaste en estilo markdown y con fallos de guardado', async () => {
    const files = [new File(['x'], 'a.png', { type: 'image/png' }), new File(['y'], 'b.png', { type: 'image/png' })]
    const save = async (file: File) => (file.name === 'a.png' ? null : 'b.png')
    expect(await handleFilePaste(pasteEvent(transfer({}, files)), save, { style: 'markdown' })).toBe('![](b.png)')
    expect(await handleFilePaste(pasteEvent(transfer({}, files)), async () => null)).toBeNull()
  })

  it('handleFilePaste prefiere el archivo si el HTML es una sola imagen', async () => {
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    const event = pasteEvent(transfer({ 'text/html': '<img src="https://x.org/a.png">' }, [file]))
    expect(await handleFilePaste(event, async () => 'a.png')).toBe('![[a.png]]')
  })

  it('handleFilePaste deja el HTML con texto al pegado normal (Word con captura)', async () => {
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    const event = pasteEvent(transfer({ 'text/html': '<p>Hola <b>mundo</b></p>', 'text/plain': 'Hola mundo' }, [file]))
    expect(await handleFilePaste(event, async () => 'a.png')).toBeNull()
    expect(event.prevented).toBe(false)
  })

  it('handleFilePaste guarda las imágenes data: del HTML', async () => {
    const big = `data:image/png;base64,${btoa('\x89PNG' + 'x'.repeat(1200))}`
    const event = pasteEvent(transfer({ 'text/html': `<p>Mira</p><p><img alt="g" src="${big}"></p>` }))
    const saved: File[] = []
    const result = await handleFilePaste(event, async (file) => {
      saved.push(file)
      return 'adjuntos/pegada.png'
    })
    expect(event.prevented).toBe(true)
    expect(saved).toHaveLength(1)
    expect(saved[0].type).toBe('image/png')
    expect(saved[0].name).toMatch(/^Pasted image \d{14}\.png$/)
    expect(result).toBe('Mira\n\n![[adjuntos/pegada.png]]')
  })

  it('handleFilePaste sin save, sin datos o con solo texto: null', async () => {
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    expect(await handleFilePaste(pasteEvent(transfer({}, [file])))).toBeNull()
    expect(await handleFilePaste(pasteEvent(transfer({ 'text/plain': 'hola' })), async () => 'x')).toBeNull()
    const drop = { dataTransfer: null, preventDefault() {} } as unknown as DragEvent
    expect(await handleFilePaste(drop, async () => 'x')).toBeNull()
  })

  it('handleFilePaste con un drop', async () => {
    const file = new File(['x'], 'foto.png', { type: 'image/png' })
    let prevented = false
    const drop = { dataTransfer: transfer({}, [file]), preventDefault() { prevented = true } } as unknown as DragEvent
    expect(await handleFilePaste(drop, async () => 'foto.png')).toBe('![[foto.png]]')
    expect(prevented).toBe(true)
  })
})

// ── lightbox.ts ─────────────────────────────────────────────────────────────

describe('lightbox', () => {
  afterEach(() => document.querySelectorAll('.veloxmd-lightbox').forEach((node) => node.remove()))

  it('zoom y navegación puros', () => {
    expect(nextZoom(1, 1)).toBe(1.2)
    expect(nextZoom(1.2, -1)).toBe(1)
    expect(nextZoom(1, -1)).toBe(1)
    expect(nextZoom(9.9, 1)).toBe(10)
    expect(wheelZoom(1, -300)).toBeCloseTo(Math.E)
    expect(wheelZoom(1, 300)).toBe(1)
    expect(wheelZoom(9, -3000)).toBe(10)
    expect(wrapIndex(0, -1, 3)).toBe(2)
    expect(wrapIndex(2, 1, 3)).toBe(0)
  })

  it('sin imágenes no abre', () => {
    expect(openLightbox([], 0)).toBeNull()
  })

  it('abre, navega, hace zoom con rueda y teclas y se cierra con Esc', () => {
    const onClose = vi.fn()
    const handle = openLightbox(
      [
        { url: 'https://x.org/a.png', title: 'a.png' },
        { url: 'https://x.org/b.png', title: 'b.png' },
      ],
      0,
      { onClose },
    )!
    const box = handle.element
    expect(box.isConnected).toBe(true)
    expect(box.querySelector('.veloxmd-lightbox-title')?.textContent).toBe('a.png')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(box.querySelector('.veloxmd-lightbox-title')?.textContent).toBe('b.png')
    box.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, bubbles: true, cancelable: true }))
    expect(box.classList.contains('is-zoomed')).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '0', bubbles: true }))
    expect(box.classList.contains('is-zoomed')).toBe(false)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }))
    expect(box.dataset.zoom).toBe('1.20')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(box.isConnected).toBe(false)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('Espacio pulsado dentro lo cierra al soltarlo; el que lo abrió no', () => {
    const handle = openLightbox([{ url: 'a.png' }], 0)!
    document.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }))
    expect(handle.element.isConnected).toBe(true)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    document.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }))
    expect(handle.element.isConnected).toBe(false)
  })

  it('la X y un clic fuera de la imagen lo cierran', () => {
    const first = openLightbox([{ url: 'a.png' }], 0)!
    first.element.querySelector<HTMLButtonElement>('.veloxmd-lightbox-close')!.click()
    expect(first.element.isConnected).toBe(false)
    const second = openLightbox([{ url: 'a.png' }], 0)!
    second.element.querySelector<HTMLElement>('.veloxmd-lightbox-media')!.click()
    expect(second.element.isConnected).toBe(false)
  })

  it('arrastrar con zoom mueve la imagen', () => {
    const handle = openLightbox([{ url: 'a.png' }], 0)!
    const media = handle.element.querySelector<HTMLElement>('.veloxmd-lightbox-media')!
    const img = handle.element.querySelector<HTMLImageElement>('img')!
    handle.element.dispatchEvent(new WheelEvent('wheel', { deltaY: -600, cancelable: true }))
    img.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 0, clientY: 0, bubbles: true }))
    expect(handle.element.classList.contains('is-dragging')).toBe(true)
    media.dispatchEvent(new PointerEvent('pointermove', { clientX: 40, clientY: 0, bubbles: true }))
    media.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
    expect(handle.element.classList.contains('is-dragging')).toBe(false)
    expect(img.style.transform).toContain('scale(')
    handle.close()
  })
})

// ── controller.ts ───────────────────────────────────────────────────────────

class FakeEditor {
  lines: string[]
  anchor: ImagePosition = { line: 0, offset: 0 }
  head: ImagePosition = { line: 0, offset: 0 }
  edits: TextEdit[] = []
  root = document.createElement('div')
  wrapper = document.createElement('div')
  active = true

  constructor(text: string) {
    this.lines = text.split('\n')
    this.root.className = 'live-editor'
    this.root.tabIndex = 0
    this.wrapper.append(this.root)
    document.body.append(this.wrapper)
    this.render()
  }

  /** Como el editor: una `.live-line` por línea y la vista previa al final. */
  render() {
    this.root.replaceChildren(
      ...this.lines.map((text, index) => {
        const line = document.createElement('div')
        line.className = 'live-line'
        line.dataset.line = String(index)
        line.append(text)
        for (const image of imagesIn(text)) {
          const wrap = document.createElement('span')
          wrap.className = 'live-image-preview-wrap'
          wrap.contentEditable = 'false'
          const img = document.createElement('img')
          img.className = 'live-image-preview'
          img.src = image.kind === 'markdown' ? image.src : `blob:vault/${image.src}`
          img.alt = image.alt || image.src
          wrap.append(img)
          line.append(wrap)
        }
        return line
      }),
    )
  }

  flat(position: ImagePosition) {
    let flat = 0
    for (let i = 0; i < position.line; i++) flat += this.lines[i].length + 1
    return flat + position.offset
  }

  position(flat: number): ImagePosition {
    let rest = flat
    for (let line = 0; line < this.lines.length; line++) {
      if (rest <= this.lines[line].length) return { line, offset: rest }
      rest -= this.lines[line].length + 1
    }
    return { line: this.lines.length - 1, offset: this.lines[this.lines.length - 1].length }
  }

  caret(line: number, offset: number) {
    this.anchor = { line, offset }
    this.head = { line, offset }
  }

  host(): ImageHost {
    return {
      root: this.root,
      wrapper: this.wrapper,
      getLines: () => this.lines,
      getCaret: () => (this.anchor.line === this.head.line && this.anchor.offset === this.head.offset ? { ...this.head } : null),
      getSelection: () => ({ anchor: { ...this.anchor }, head: { ...this.head } }),
      select: (from, to) => {
        this.anchor = { ...from }
        this.head = { ...to }
      },
      applyEdit: (edit) => {
        this.edits.push(edit)
        this.lines = applyEdit(this.lines.join('\n'), edit).split('\n')
        this.anchor = this.position(edit.anchor)
        this.head = this.position(edit.head)
        this.render()
      },
      positionOfImageElement: (el) => imageElementPosition(el, this.lines),
      isActive: () => this.active,
    }
  }

  text() {
    return this.lines.join('\n')
  }

  selected() {
    return [...this.root.querySelectorAll(`.${IMAGE_SELECTED}`)]
  }

  wraps() {
    return [...this.root.querySelectorAll<HTMLElement>('.live-image-preview-wrap')]
  }

  destroy() {
    this.wrapper.remove()
  }
}

const key = (k: string, init: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

function clipboardEvent(type: 'copy' | 'cut') {
  const data = new Map<string, string>()
  const event = {
    type,
    clipboardData: { setData: (format: string, value: string) => data.set(format, value), getData: (format: string) => data.get(format) ?? '' },
    prevented: false,
    preventDefault() {
      event.prevented = true
    },
  }
  return { event: event as unknown as ClipboardEvent & { prevented: boolean }, data }
}

describe('ImageController', () => {
  let editor: FakeEditor
  let controller: ImageController

  const setup = (text: string) => {
    editor = new FakeEditor(text)
    controller = new ImageController(editor.host())
  }
  const clickImage = (index = 0) => {
    const img = editor.wraps()[index].querySelector('img')!
    const event = new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true })
    img.dispatchEvent(event)
    return event
  }

  beforeEach(() => setup('intro\nhola ![[foto.png|300]] adiós\n![gato](https://x.org/g.png)'))
  afterEach(() => {
    controller.destroy()
    editor.destroy()
    document.querySelectorAll('.veloxmd-lightbox').forEach((node) => node.remove())
  })

  it('imageElementPosition mapea la vista previa a su imagen', () => {
    const [first, second] = editor.wraps()
    expect(imageElementPosition(first, editor.lines)).toEqual({ line: 1, from: 5, to: 22 })
    expect(imageElementPosition(second, editor.lines)).toEqual({ line: 2, from: 0, to: editor.lines[2].length })
    expect(imageElementPosition(document.createElement('span'), editor.lines)).toBeNull()
  })

  it('clic selecciona la imagen, pone el cursor en su inicio y marca la clase', () => {
    const event = clickImage()
    expect(event.defaultPrevented).toBe(true)
    expect(controller.isSelected()).toBe(true)
    expect(controller.selectedImage()).toEqual({ line: 1, from: 5, to: 22 })
    expect(editor.head).toEqual({ line: 1, offset: 5 })
    expect(editor.selected()).toEqual([editor.wraps()[0]])
    expect(editor.root.classList.contains(IMAGE_SELECTING)).toBe(true)
  })

  it('el clic no llega al mousedown del editor', () => {
    const editorMouseDown = vi.fn()
    editor.root.addEventListener('mousedown', editorMouseDown)
    clickImage()
    expect(editorMouseDown).not.toHaveBeenCalled()
  })

  it('segundo clic abre el visor con todas las imágenes', () => {
    clickImage()
    clickImage()
    const box = document.querySelector('.veloxmd-lightbox')!
    expect(box).toBeTruthy()
    expect(controller.isLightboxOpen()).toBe(true)
    expect(box.querySelector('.veloxmd-lightbox-title')?.textContent).toBe('foto.png')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(box.querySelector('.veloxmd-lightbox-title')?.textContent).toBe('gato')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(controller.isLightboxOpen()).toBe(false)
    expect(controller.isSelected()).toBe(true)
  })

  it('Espacio amplía la seleccionada', () => {
    clickImage()
    expect(controller.handleKey(key(' '))).toBe(true)
    expect(document.querySelector('.veloxmd-lightbox')).toBeTruthy()
    expect(controller.handleKey(key('Delete'))).toBe(false)
  })

  it('clic fuera de una imagen la deselecciona', () => {
    clickImage()
    editor.root.querySelector('.live-line')!.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }))
    expect(controller.isSelected()).toBe(false)
    expect(editor.selected()).toEqual([])
    expect(editor.root.classList.contains(IMAGE_SELECTING)).toBe(false)
  })

  it('Esc deselecciona', () => {
    clickImage()
    const event = key('Escape')
    expect(controller.handleKey(event)).toBe(true)
    expect(event.defaultPrevented).toBe(true)
    expect(controller.isSelected()).toBe(false)
  })

  it('Supr y Retroceso la borran', () => {
    clickImage()
    expect(controller.handleKey(key('Delete'))).toBe(true)
    expect(editor.lines[1]).toBe('hola  adiós')
    expect(controller.isSelected()).toBe(false)
    clickImage()
    expect(controller.handleKey(key('Backspace'))).toBe(true)
    expect(editor.lines[2]).toBe('')
  })

  it('+, = y - cambian el ancho de 25 en 25 y sigue seleccionada', () => {
    clickImage()
    controller.handleKey(key('+'))
    expect(editor.lines[1]).toBe('hola ![[foto.png|325]] adiós')
    expect(controller.selectedImage()).toEqual({ line: 1, from: 5, to: 22 })
    expect(editor.selected()).toHaveLength(1)
    expect(editor.root.querySelector('.veloxmd-image-size')?.textContent).toBe('325px')
    controller.handleKey(key('='))
    controller.handleKey(key('-'))
    controller.handleKey(key('-'))
    expect(editor.lines[1]).toBe('hola ![[foto.png|300]] adiós')
  })

  it('0 quita el ancho', () => {
    clickImage()
    controller.handleKey(key('0'))
    expect(editor.lines[1]).toBe('hola ![[foto.png]] adiós')
    expect(controller.selectedImage()).toEqual({ line: 1, from: 5, to: 18 })
  })

  it('sin ancho escrito parte del dibujado', () => {
    controller.destroy()
    editor.destroy()
    setup('![g](https://x.org/g.png)')
    const img = editor.wraps()[0].querySelector('img')!
    Object.defineProperty(img, 'clientWidth', { value: 412, configurable: true })
    clickImage()
    controller.handleKey(key('-'))
    expect(editor.lines[0]).toBe('![g|400](https://x.org/g.png)')
  })

  it('Enter selecciona la ruta para editarla; Enter dentro vuelve a seleccionarla', () => {
    clickImage()
    expect(controller.handleKey(key('Enter'))).toBe(true)
    expect(editor.edits).toEqual([])
    expect(editor.anchor).toEqual({ line: 1, offset: 8 })
    expect(editor.head).toEqual({ line: 1, offset: 16 })
    expect(controller.isSelected()).toBe(false)
    expect(controller.isEditing()).toBe(true)
    expect(controller.handleKey(key('Enter'))).toBe(true)
    expect(controller.isSelected()).toBe(true)
    expect(controller.isEditing()).toBe(false)
  })

  it('editando, Enter en el borde es un salto de línea normal', () => {
    clickImage()
    controller.handleKey(key('Enter'))
    editor.caret(1, 22)
    expect(controller.handleKey(key('Enter'))).toBe(false)
  })

  it('editando, Esc vuelve a seleccionar y salir del tramo termina la edición', () => {
    clickImage()
    controller.handleKey(key('Tab'))
    expect(controller.isEditing()).toBe(true)
    expect(controller.handleKey(key('Escape'))).toBe(true)
    expect(controller.isSelected()).toBe(true)
    controller.handleKey(key('Enter'))
    editor.caret(0, 1)
    expect(controller.isEditing()).toBe(false)
  })

  it('Tab prepara el texto alternativo (insertando el separador si falta)', () => {
    clickImage()
    expect(controller.handleKey(key('Tab'))).toBe(true)
    expect(editor.lines[1]).toBe('hola ![[foto.png||300]] adiós')
    expect(editor.head).toEqual({ line: 1, offset: 17 })
    expect(controller.isEditing()).toBe(true)
  })

  it('Tab con alt existente lo selecciona', () => {
    clickImage(1)
    controller.handleKey(key('Tab'))
    expect(editor.anchor).toEqual({ line: 2, offset: 2 })
    expect(editor.head).toEqual({ line: 2, offset: 6 })
  })

  it('las flechas pegadas a una imagen la seleccionan y luego salen por su lado', () => {
    editor.caret(1, 5)
    expect(controller.handleKey(key('ArrowRight'))).toBe(true)
    expect(controller.selectedImage()).toEqual({ line: 1, from: 5, to: 22 })
    expect(controller.handleKey(key('ArrowRight'))).toBe(true)
    expect(editor.head).toEqual({ line: 1, offset: 22 })
    expect(controller.isSelected()).toBe(false)
    expect(controller.handleKey(key('ArrowLeft'))).toBe(true)
    expect(controller.isSelected()).toBe(true)
    expect(controller.handleKey(key('ArrowLeft'))).toBe(true)
    expect(editor.head).toEqual({ line: 1, offset: 5 })
  })

  it('con el cursor dentro de la imagen la flecha la salta', () => {
    editor.caret(1, 10)
    expect(controller.handleKey(key('ArrowRight'))).toBe(true)
    expect(editor.head).toEqual({ line: 1, offset: 22 })
    editor.caret(1, 10)
    expect(controller.handleKey(key('ArrowLeft'))).toBe(true)
    expect(editor.head).toEqual({ line: 1, offset: 5 })
  })

  it('editando la ruta, las flechas se mueven libres dentro', () => {
    clickImage()
    controller.handleKey(key('Enter'))
    editor.caret(1, 10)
    expect(controller.handleKey(key('ArrowRight'))).toBe(false)
  })

  it('flechas lejos de imágenes, Mayús o modificadores: no actúa', () => {
    editor.caret(0, 2)
    expect(controller.handleKey(key('ArrowRight'))).toBe(false)
    editor.caret(1, 5)
    expect(controller.handleKey(key('ArrowRight', { shiftKey: true }))).toBe(false)
    expect(controller.handleKey(key('ArrowRight', { ctrlKey: true }))).toBe(false)
  })

  it('una tecla de texto suelta la imagen y deja teclear', () => {
    clickImage()
    expect(controller.handleKey(key('a'))).toBe(false)
    expect(controller.isSelected()).toBe(false)
    clickImage()
    expect(controller.handleKey(key('Shift'))).toBe(false)
    expect(controller.isSelected()).toBe(true)
  })

  it('si el cursor se va (selectionchange), deja de estar seleccionada', () => {
    clickImage()
    editor.caret(0, 0)
    document.dispatchEvent(new Event('selectionchange'))
    expect(editor.selected()).toEqual([])
    expect(controller.isSelected()).toBe(false)
  })

  it('si el texto de la imagen cambia por fuera, se suelta', () => {
    clickImage()
    editor.lines[1] = 'hola ![[otra.png]] adiós'
    expect(controller.isSelected()).toBe(false)
  })

  it('handleCopy copia su Markdown; cortar además la borra', () => {
    expect(controller.handleCopy(clipboardEvent('copy').event)).toBe(false)
    clickImage()
    const copy = clipboardEvent('copy')
    expect(controller.handleCopy(copy.event)).toBe(true)
    expect(copy.event.prevented).toBe(true)
    expect(copy.data.get('text/plain')).toBe('![[foto.png|300]]')
    expect(editor.lines[1]).toBe('hola ![[foto.png|300]] adiós')
    const cut = clipboardEvent('cut')
    expect(controller.handleCopy(cut.event)).toBe(true)
    expect(cut.data.get('text/plain')).toBe('![[foto.png|300]]')
    expect(editor.lines[1]).toBe('hola  adiós')
    expect(controller.isSelected()).toBe(false)
  })

  it('la clase sobrevive a que el editor redibuje las líneas', async () => {
    clickImage()
    editor.render()
    expect(editor.selected()).toEqual([])
    await flush()
    expect(editor.selected()).toEqual([editor.wraps()[0]])
  })

  it('inactivo (modo fuente): ni clics ni teclas', () => {
    editor.active = false
    const event = clickImage()
    expect(event.defaultPrevented).toBe(false)
    expect(controller.isSelected()).toBe(false)
    editor.caret(1, 5)
    expect(controller.handleKey(key('ArrowRight'))).toBe(false)
  })

  it('clear() y destroy() limpian clases y listeners', () => {
    clickImage()
    controller.clear()
    expect(controller.isSelected()).toBe(false)
    expect(editor.root.classList.contains(IMAGE_SELECTING)).toBe(false)
    clickImage()
    controller.destroy()
    expect(editor.selected()).toEqual([])
    const event = clickImage()
    expect(event.defaultPrevented).toBe(false)
  })

  it('composición IME y teclas ya atendidas se ignoran', () => {
    clickImage()
    expect(controller.handleKey(key('Delete', { isComposing: true }))).toBe(false)
    const handled = key('Delete')
    handled.preventDefault()
    expect(controller.handleKey(handled)).toBe(false)
    expect(editor.lines[1]).toContain('![[foto.png|300]]')
  })

  it('fileName', () => {
    expect(fileName('dir/sub/foto%20a.png?x=1')).toBe('foto a.png')
    expect(fileName('data:image/png;base64,AAA')).toBe('')
    expect(fileName('C:\\a\\b.png')).toBe('b.png')
  })
})
