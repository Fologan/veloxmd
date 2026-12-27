import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type EditorOptions } from '../src/editor'
import { LiveEditorPlus } from '../src/editorPlus'
import { LiveViewer } from '../src/viewer'
import { markdownToClipboardHtml } from '../src/features/comfort'
import { findMatches } from '../src/features/search/matches'
import { lineWords } from '../src/features/spelling/words'
import { textStats } from '../src/features/stats'
import { shrunkSize } from '../src/features/images/resize'

const editors: LiveEditorPlus[] = []

function create(options: EditorOptions = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const editor = new LiveEditorPlus(container, { viewMode: 'hybrid', ...options })
  editors.push(editor)
  return { container, editor, root: container.querySelector<HTMLElement>('.live-editor')! }
}

const line = (root: HTMLElement, index: number) => root.querySelector<HTMLElement>(`.live-line[data-line="${index}"]`)!

function press(root: HTMLElement, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  root.dispatchEvent(event)
  return event
}

function input(root: HTMLElement, inputType: string, data = '') {
  const event = new Event('beforeinput', { bubbles: true, cancelable: true })
  Object.assign(event, { inputType, data })
  root.dispatchEvent(event)
}

const type = (root: HTMLElement, data: string) => input(root, 'insertText', data)

function paste(root: HTMLElement, values: Record<string, string>, files: File[] = []) {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  const items = files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file }))
  Object.defineProperty(event, 'clipboardData', { value: { getData: (kind: string) => values[kind] ?? '', files, items, types: files.length ? ['Files'] : Object.keys(values) } })
  root.dispatchEvent(event)
}

/** Copia o corta lo seleccionado y devuelve lo que quedó en el portapapeles. */
function clip(root: HTMLElement, kind: 'copy' | 'cut'): Record<string, string> {
  const values: Record<string, string> = {}
  const event = new Event(kind, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', { value: { getData: (key: string) => values[key] ?? '', setData: (key: string, value: string) => { values[key] = value } } })
  root.dispatchEvent(event)
  return values
}

/** Bytes de mentira, distintos según `seed`, y sus datos `data:`. */
function bytes(size: number, seed: number): Uint8Array {
  const out = new Uint8Array(size)
  for (let i = 0; i < size; i++) out[i] = (i * 31 + seed * 17 + (i >> 8)) & 255
  return out
}

function dataUrl(content: Uint8Array, mime = 'image/png'): string {
  let binary = ''
  for (const byte of content) binary += String.fromCharCode(byte)
  return `data:${mime};base64,${btoa(binary)}`
}

async function sha(content: ArrayBuffer | Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', content as ArrayBuffer)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

const PLAYA = dataUrl(bytes(900, 1))
const MONTE = dataUrl(bytes(900, 2), 'image/webp')
const NOTE = `# Viaje\n\nMira ![La playa][playa] qué bien.\nY el ![monte][Monte].\n\n[playa]: ${PLAYA}\n[monte]: ${MONTE}`

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('una nota con sus fotos dentro', () => {
  it('se ven donde se usan y sus datos no se pintan', () => {
    const { editor, root } = create({ value: NOTE })
    const images = [...root.querySelectorAll<HTMLImageElement>('img')]
    expect(images.map((image) => image.getAttribute('src'))).toEqual([PLAYA, MONTE])
    expect(images[0].alt).toBe('La playa')
    // Ni una letra de los datos en lo que se lee, ni megas en los atributos.
    expect(root.textContent).not.toContain(PLAYA.slice(30, 60))
    for (const element of root.querySelectorAll<HTMLElement>('[data-reference-target], [data-view-key]')) {
      expect((element.dataset.referenceTarget ?? '').length).toBeLessThan(200)
      expect((element.dataset.viewKey ?? '').length).toBeLessThan(260)
    }
    // Su definición, al pie: la etiqueta y una pastilla con el tipo y el peso.
    const definition = line(root, 5)
    expect(definition.classList.contains('live-embedded-def')).toBe(true)
    expect(definition.textContent).toBe('[playa]: PNG · 900 B')
    expect(line(root, 6).querySelector('.live-embedded-data')?.textContent).toBe('WebP · 900 B')
    expect(line(root, 6).querySelector<HTMLElement>('.live-embedded-data')?.title).toBe('WebP file stored inside this note (900 B)')
    // Y el texto sigue siendo, letra por letra, el que era.
    expect(editor.getValue()).toBe(NOTE)
  })

  it('también en Markdown a la vista, sin cambiar una letra', () => {
    const { editor, root } = create({ value: NOTE, viewMode: 'source' })
    expect(root.textContent).not.toContain(PLAYA.slice(30, 60))
    expect(line(root, 5).textContent).toBe('[playa]: PNG · 900 B')
    expect(editor.getValue()).toBe(NOTE)
    editor.setViewMode('hybrid')
    expect(editor.getValue()).toBe(NOTE)
  })

  it('el visor las enseña y esconde sus definiciones', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const viewer = new LiveViewer(container)
    viewer.setValue(NOTE)
    expect([...container.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([PLAYA, MONTE])
    expect(container.querySelectorAll('.live-embedded-def')).toHaveLength(2)
    expect(container.textContent).not.toContain(PLAYA.slice(30, 60))
    viewer.destroy()
  })

  it('la etiqueta puede ir sola, sin mayúsculas que valgan, y apuntar a una dirección', () => {
    const { root } = create({ value: `![playa][] y ![PLAYA] y ![logo][web]\n\n[Playa]: ${PLAYA}\n[web]: https://x.y/logo.png` })
    expect([...root.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([PLAYA, PLAYA, 'https://x.y/logo.png'])
  })

  it('no pregunta a la app por una imagen que ya trae sus datos', () => {
    const imageUrl = vi.fn((target: string) => `app://${target}`)
    const { root } = create({ value: `![a][playa] ![[suelta.png]]\n\n[playa]: ${PLAYA}`, hooks: { imageUrl } })
    expect(imageUrl.mock.calls.map(([target]) => target)).toEqual(['suelta.png'])
    expect([...root.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual([PLAYA, 'app://suelta.png'])
  })

  it('sin definición, se queda en texto', () => {
    const { root } = create({ value: 'Mira ![La playa][playa] qué bien.' })
    expect(root.querySelector('img')).toBeNull()
    expect(line(root, 0).textContent).toBe('Mira ![La playa][playa] qué bien.')
  })

  it('una imagen con los datos a la vista también se pliega', () => {
    const text = `Antes ![pie](${PLAYA}) después`
    const { editor, root } = create({ value: `${text}\nfin`, viewMode: 'source' })
    expect(line(root, 0).textContent).toBe('Antes ![pie](PNG · 900 B) después')
    expect(editor.getValue()).toBe(`${text}\nfin`)
  })
})

describe('los datos son una sola pieza', () => {
  const end = NOTE.indexOf(PLAYA) + PLAYA.length

  it('lo que se escribe detrás no se les pega', () => {
    const { editor, root } = create({ value: PLAYA })
    editor.select(PLAYA.length)
    type(root, 'x')
    expect(editor.getValue()).toBe(`${PLAYA} x`)
    expect(editor.getSelection()).toEqual({ anchor: PLAYA.length + 2, head: PLAYA.length + 2 })
  })

  it('escribir o pegar una foto en su línea sigue la nota, sin romper ninguna imagen', async () => {
    const { editor, root } = create({ value: NOTE, saveAttachment: async (image) => ({ embed: image }) })
    const [text, data] = NOTE.split('\n\n[')
    for (const at of [end, NOTE.length, NOTE.indexOf('playa]: ') + 2]) {
      editor.setValue(NOTE)
      editor.select(at)
      type(root, 's')
      type(root, 'í')
      expect(editor.getValue()).toBe(`${text}\n\nsí\n\n[${data}`)
      expect(editor.getSelection().head).toBe(text.length + 4)
      expect(root.querySelectorAll('img')).toHaveLength(2)
    }
    editor.setValue(NOTE)
    editor.select(NOTE.length)
    paste(root, {}, [new File([bytes(900, 7) as BlobPart], 'nueva.png', { type: 'image/png' })])
    await vi.waitFor(() => expect(editor.getValue()).toContain('[nueva]: data:'))
    expect(editor.getValue()).toBe(`${text}\n\n![][nueva]\n\n[${data}\n[nueva]: ${dataUrl(bytes(900, 7))}`)
    expect(root.querySelectorAll('img')).toHaveLength(3)
    editor.undo()
    expect(editor.getValue()).toBe(NOTE)
  })

  it('Ctrl+Fin lleva al final del texto; otra vez, al de los datos', () => {
    const { editor, root } = create({ value: NOTE })
    const text = NOTE.indexOf('\n\n[playa]')
    editor.select(0)
    press(root, 'End', { ctrlKey: true })
    expect(editor.getSelection()).toEqual({ anchor: text, head: text })
    press(root, 'End', { ctrlKey: true })
    expect(editor.getSelection().head).toBe(NOTE.length)
    editor.select(0)
    press(root, 'End', { ctrlKey: true, shiftKey: true })
    expect(editor.getSelection()).toEqual({ anchor: 0, head: NOTE.length })
    editor.focusEnd()
    expect(editor.getSelection().head).toBe(text)
  })

  it('Retroceso detrás de ellos los borra enteros, y deshacer los devuelve tal cual', () => {
    const { editor, root } = create({ value: NOTE })
    editor.select(end)
    input(root, 'deleteContentBackward')
    expect(editor.getValue()).toBe(NOTE.replace(PLAYA, ''))
    expect(editor.getSelection().head).toBe(NOTE.indexOf(PLAYA))
    editor.undo()
    expect(editor.getValue()).toBe(NOTE)
  })

  it('Suprimir delante de ellos, también', () => {
    const { editor, root } = create({ value: NOTE })
    editor.select(NOTE.indexOf(PLAYA))
    input(root, 'deleteContentForward')
    expect(editor.getValue()).toBe(NOTE.replace(PLAYA, ''))
  })

  it('las flechas los cruzan de un paso', () => {
    const { editor, root } = create({ value: NOTE })
    const start = NOTE.indexOf(PLAYA)
    editor.select(start)
    press(root, 'ArrowRight')
    expect(editor.getSelection().head).toBe(end)
    press(root, 'ArrowLeft')
    expect(editor.getSelection().head).toBe(start)
    press(root, 'ArrowRight', { shiftKey: true })
    expect(editor.getSelection()).toEqual({ anchor: start, head: end })
  })
})

describe('borrar una imagen se lleva sus datos', () => {
  const use = '![La playa][playa]'
  const at = NOTE.indexOf(use)

  it('al borrar su último uso, y deshacer devuelve las dos cosas de una vez', () => {
    const { editor, root } = create({ value: NOTE })
    editor.select(at, at + use.length)
    input(root, 'deleteContentBackward')
    expect(editor.getValue()).toBe(`# Viaje\n\nMira  qué bien.\nY el ![monte][Monte].\n\n[monte]: ${MONTE}`)
    expect(editor.getSelection()).toEqual({ anchor: at, head: at })
    editor.undo()
    expect(editor.getValue()).toBe(NOTE)
    editor.redo()
    expect(editor.getValue()).not.toContain('[playa]:')
    editor.undo()
    expect(editor.getValue()).toBe(NOTE)
  })

  it('si era la única, se va también el hueco que la separaba', () => {
    const { editor, root } = create({ value: `Hola ${use}\n\n[playa]: ${PLAYA}` })
    editor.select(5, 5 + use.length)
    input(root, 'deleteContentBackward')
    expect(editor.getValue()).toBe('Hola ')
  })

  it('si la imagen se usa en otro sitio, sus datos se quedan', () => {
    const twice = NOTE.replace('qué bien.', `qué bien. ${use}`)
    const { editor, root } = create({ value: twice })
    editor.select(at, at + use.length)
    input(root, 'deleteContentBackward')
    expect(editor.getValue()).toContain(`[playa]: ${PLAYA}`)
  })

  it('escribir encima de ella cuenta como borrarla', () => {
    const { editor, root } = create({ value: NOTE })
    editor.select(at, at + use.length)
    type(root, 'x')
    expect(editor.getValue()).toBe(`# Viaje\n\nMira x qué bien.\nY el ![monte][Monte].\n\n[monte]: ${MONTE}`)
  })
})

describe('copiar, cortar y pegar con imágenes dentro', () => {
  const from = NOTE.indexOf('Mira')
  const to = NOTE.indexOf('\nY el')
  const piece = NOTE.slice(from, to)

  it('el texto va limpio; el Markdown y el HTML llevan la imagen', () => {
    const { editor, root } = create({ value: NOTE })
    editor.select(from, to)
    const copied = clip(root, 'copy')
    expect(copied['text/plain']).toBe(piece)
    expect(copied['text/markdown']).toBe(`${piece}\n\n[playa]: ${PLAYA}`)
    expect(copied['text/html']).toContain(`<img src="${PLAYA}" alt="La playa">`)
    expect(copied['text/html']).not.toContain('[playa]')
  })

  it('pegado en otra nota, llega con sus datos al final', () => {
    const source = create({ value: NOTE })
    source.editor.select(from, to)
    const copied = clip(source.root, 'copy')
    const target = create({ value: 'Otra nota\n\nfin' })
    target.editor.select(9)
    paste(target.root, copied)
    expect(target.editor.getValue()).toBe(`Otra nota${piece}\n\nfin\n\n[playa]: ${PLAYA}`)
    expect(target.editor.getSelection().head).toBe(9 + piece.length)
    expect(target.root.querySelector('img')?.getAttribute('src')).toBe(PLAYA)
    // Un solo paso de deshacer.
    target.editor.undo()
    expect(target.editor.getValue()).toBe('Otra nota\n\nfin')
  })

  it('si el pegado solo trae el texto (menú, arrastrar), las recupera igual', () => {
    const source = create({ value: NOTE })
    source.editor.select(from, to)
    const copied = clip(source.root, 'copy')
    const target = create({ value: '' })
    target.editor.focus()
    paste(target.root, { 'text/plain': copied['text/plain'].replace(/\n/g, '\r\n') })
    expect(target.editor.getValue()).toBe(`${piece}\n\n[playa]: ${PLAYA}`)
  })

  it('cortar se lleva los datos, y pegar los devuelve', () => {
    const { editor, root } = create({ value: NOTE })
    editor.select(from, to)
    const cut = clip(root, 'cut')
    expect(editor.getValue()).not.toContain('[playa]:')
    expect(cut['text/markdown']).toContain(`[playa]: ${PLAYA}`)
    paste(root, cut)
    expect(editor.getValue()).toBe(`# Viaje\n\n${piece}\nY el ![monte][Monte].\n\n[monte]: ${MONTE}\n[playa]: ${PLAYA}`)
  })

  it('en una nota que ya usa esa etiqueta para otra foto, cambia de nombre', () => {
    const source = create({ value: NOTE })
    source.editor.select(from, to)
    const copied = clip(source.root, 'copy')
    const target = create({ value: `![otra][playa]\n\n\n[playa]: ${MONTE}` })
    target.editor.select(15)
    paste(target.root, copied)
    expect(target.editor.getValue()).toBe(`![otra][playa]\n${piece.replace('[playa]', '[playa-2]')}\n\n[playa]: ${MONTE}\n[playa-2]: ${PLAYA}`)
  })

  it('copiar la nota entera y pegarla en una vacía da la misma nota', () => {
    const source = create({ value: NOTE })
    source.editor.select(0, NOTE.length)
    const copied = clip(source.root, 'copy')
    expect(copied['text/markdown']).toBe(NOTE)
    const target = create({ value: '' })
    target.editor.focus()
    paste(target.root, copied)
    expect(target.editor.getValue()).toBe(NOTE)
  })

  it('el HTML de una nota entera lleva sus imágenes y no sus datos sueltos', () => {
    const html = markdownToClipboardHtml(NOTE)
    expect(html).toContain(`<img src="${PLAYA}" alt="La playa">`)
    expect(html).toContain(`<img src="${MONTE}" alt="monte">`)
    expect(html).not.toContain('[monte]:')
    expect(html.split(PLAYA)).toHaveLength(2)
  })
})

describe('pegar o soltar una imagen dentro de la nota', () => {
  const photo = bytes(5000, 7)
  const file = (name: string, content: Uint8Array = photo, kind = 'image/png') => new File([content as BlobPart], name, { type: kind })

  it('si la app lo pide, la imagen va dentro: donde está el cursor, y sus datos al final', async () => {
    const { editor, root } = create({ value: 'uno\ndos', saveAttachment: async (image) => ({ embed: image }) })
    editor.select(3)
    paste(root, {}, [file('Playa 2024.png')])
    await vi.waitFor(() => expect(editor.getValue()).toContain('data:'))
    expect(editor.getValue()).toBe(`uno![][playa-2024]\ndos\n\n[playa-2024]: ${dataUrl(photo)}`)
    expect(editor.getSelection().head).toBe('uno![][playa-2024]'.length)
    expect(root.querySelector('img')?.getAttribute('src')).toBe(dataUrl(photo))
    editor.undo()
    expect(editor.getValue()).toBe('uno\ndos')
  })

  it('lo que queda dentro es copia exacta del archivo', async () => {
    const { editor, root } = create({ value: '', saveAttachment: async (image) => ({ embed: image }) })
    editor.focus()
    paste(root, {}, [file('foto.png')])
    await vi.waitFor(() => expect(editor.getValue()).toContain('data:'))
    let saved: File | null = null
    await editor.extractImages(async (image) => { saved = image; return 'foto.png' })
    expect(await sha(await saved!.arrayBuffer())).toBe(await sha(photo))
    expect(editor.getValue()).toBe('![[foto.png]]')
  })

  it('varias a la vez: las pegadas sin nombre se numeran y una repetida no se guarda dos veces', async () => {
    const other = bytes(4000, 9)
    const { editor, root } = create({ value: '', saveAttachment: async (image) => ({ embed: image }) })
    editor.focus()
    paste(root, {}, [file('Imagen pegada 20261227093000.png'), file('Imagen pegada 20261227093000-1.png', other), file('copia.png')])
    await vi.waitFor(() => expect(editor.getValue()).toContain('[imagen-pegada-2]:'))
    expect(editor.getValue()).toBe(`![][imagen-pegada]\n![][imagen-pegada-2]\n![][imagen-pegada]\n\n[imagen-pegada]: ${dataUrl(photo)}\n[imagen-pegada-2]: ${dataUrl(other)}`)
  })

  it('la app puede dar la imagen ya reducida, o sus datos', async () => {
    const small = bytes(700, 3)
    const { editor, root } = create({ value: '', saveAttachment: async () => ({ embed: new Blob([small as BlobPart], { type: 'image/webp' }) }) })
    editor.focus()
    paste(root, {}, [file('foto.png')])
    await vi.waitFor(() => expect(editor.getValue()).toContain('data:'))
    expect(editor.getValue()).toBe(`![][foto]\n\n[foto]: ${dataUrl(small, 'image/webp')}`)
  })
})

describe('meter las imágenes en la nota y sacarlas', () => {
  const playa = bytes(6000, 4)
  const mapa = bytes(3000, 5)
  const files: Record<string, Blob> = {
    'Playa 2024.jpg': new Blob([playa as BlobPart], { type: 'image/jpeg' }),
    'media/mapa.png': new Blob([mapa as BlobPart]),
  }
  const linked = '# Viaje\n\n![[Playa 2024.jpg|La playa|300]] y ![mapa](media/mapa.png)\n\n![[falta.png]] ![web](https://x.y/z.png)\n'

  it('ida y vuelta: los archivos que salen son idénticos a los que entraron', async () => {
    const { editor } = create({ value: linked })
    expect(await editor.embedImages(async (path) => files[path] ?? null)).toBe(2)
    const inside = editor.getValue()
    expect(inside).toBe(`# Viaje\n\n![La playa|300][playa-2024] y ![mapa][mapa]\n\n![[falta.png]] ![web](https://x.y/z.png)\n\n[playa-2024]: ${dataUrl(playa, 'image/jpeg')}\n[mapa]: ${dataUrl(mapa)}\n`)
    // Un solo paso de deshacer.
    editor.undo()
    expect(editor.getValue()).toBe(linked)
    editor.redo()
    expect(editor.getValue()).toBe(inside)

    const out = new Map<string, File>()
    expect(await editor.extractImages(async (image) => { out.set(image.name, image); return image.name === 'mapa.png' ? `media/${image.name}` : image.name })).toBe(2)
    expect([...out.keys()]).toEqual(['playa-2024.jpg', 'mapa.png'])
    expect(await sha(await out.get('playa-2024.jpg')!.arrayBuffer())).toBe(await sha(playa))
    expect(await sha(await out.get('mapa.png')!.arrayBuffer())).toBe(await sha(mapa))
    expect(out.get('playa-2024.jpg')!.type).toBe('image/jpeg')
    expect(editor.getValue()).toBe('# Viaje\n\n![[playa-2024.jpg|La playa|300]] y ![[media/mapa.png|mapa]]\n\n![[falta.png]] ![web](https://x.y/z.png)\n')
    editor.undo()
    expect(editor.getValue()).toBe(inside)
  })

  it('por defecto las pide a la app y las guarda con saveAttachment', async () => {
    const saved: string[] = []
    const { editor } = create({
      value: '![[foto.png]]',
      hooks: { imageUrl: async (target) => (target === 'foto.png' ? dataUrl(mapa) : null) },
      saveAttachment: async (image) => { saved.push(image.name); return `adjuntos/${image.name}` },
    })
    expect(await editor.embedImages()).toBe(1)
    expect(editor.getValue()).toBe(`![][foto]\n\n[foto]: ${dataUrl(mapa)}`)
    expect(editor.runCommand('editor:extract-images')).toBe(true)
    await vi.waitFor(() => expect(editor.getValue()).toBe('![[adjuntos/foto.png]]'))
    expect(saved).toEqual(['foto.png'])
  })

  it('una imagen que no llega no deja sin meter a las demás', async () => {
    const pause = setTimeout
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { editor } = create({ value: linked })
      // `falta.png` se queda esperando para siempre, como la de una bóveda que no la tiene.
      let count = -1
      void editor.embedImages((path) => (files[path] ? Promise.resolve(files[path]) : new Promise(() => {}))).then((embedded) => { count = embedded })
      // Las que llegan se leen a su ritmo; a la que no llega se le acaba el plazo.
      for (let i = 0; i < 200 && count < 0; i++) {
        await vi.advanceTimersByTimeAsync(20_000)
        await new Promise((resolve) => pause(resolve, 5))
      }
      expect(count).toBe(2)
      expect(editor.getValue()).toContain('![La playa|300][playa-2024] y ![mapa][mapa]')
      expect(editor.getValue()).toContain('![[falta.png]]')
    } finally {
      vi.useRealTimers()
    }
  })

  it('si la app no puede con ninguna, la nota no cambia', async () => {
    const { editor } = create({ value: linked })
    expect(await editor.embedImages(async () => null)).toBe(0)
    expect(await editor.extractImages(async () => null)).toBe(0)
    expect(editor.getValue()).toBe(linked)
  })
})

describe('lo que no lee los datos', () => {
  const lines = NOTE.split('\n')

  it('la búsqueda', () => {
    const inside = PLAYA.slice(40, 46)
    expect(findMatches(lines, inside)).toEqual([])
    expect(findMatches(lines, 'playa').map(({ line: at, from }) => [at, from])).toEqual([[2, 10], [2, 17], [5, 1]])
    expect(findMatches([`a ![x](${PLAYA}) data fin`], 'data|fin', { caseSensitive: false, wholeWord: false, regex: true }).map(({ from }) => from - PLAYA.length)).toEqual([9, 14])
  })

  it('la ortografía', () => {
    expect(lineWords(lines[5], 5)).toEqual([])
    expect(lineWords(lines[2], 2).map(({ word }) => word)).toEqual(['Mira', 'La', 'playa', 'qué', 'bien'])
    expect(lineWords(`Hola ![pie](${PLAYA}) mundo`, 0).map(({ word, from }) => [word, from])).toEqual([['Hola', 0], ['pie', 7], ['mundo', 14 + PLAYA.length]])
  })

  it('el contador de palabras', () => {
    expect(textStats(NOTE)).toEqual(textStats('# Viaje\n\nMira ![La playa][playa] qué bien.\nY el ![monte][Monte].\n\n'))
  })
})

describe('reducir una imagen', () => {
  it('calcula el tamaño con el lado mayor en el tope', () => {
    expect(shrunkSize(4000, 3000)).toEqual({ width: 2000, height: 1500 })
    expect(shrunkSize(1500, 6000, 2000)).toEqual({ width: 500, height: 2000 })
    expect(shrunkSize(2000, 1200)).toBeNull()
    expect(shrunkSize(300, 200)).toBeNull()
  })
})
