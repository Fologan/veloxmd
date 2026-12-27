import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LINK_MIME,
  LinkController,
  PREVIEW_DELAY_MS,
  droppedLinkText,
  isExternalTarget,
  linkAt,
  linkDragData,
  linksIn,
  linkWithSubpath,
  readLinkDrag,
  splitHref,
  wikilinkParts,
  type LinkHandlers,
  type LinkHost,
  type LinkPosition,
} from '../src/features/links'

const pick = (line: string, column: number) => {
  const link = linkAt(line, column)
  return link && { kind: link.kind, target: link.target, subpath: link.subpath, label: link.label, from: link.from, to: link.to, external: link.external }
}

describe('linkAt: wikilinks y embeds', () => {
  it('wikilink simple con sus bordes', () => {
    const line = 'ver [[Nota]] aquí'
    expect(pick(line, 6)).toEqual({ kind: 'wikilink', target: 'Nota', subpath: '', label: 'Nota', from: 4, to: 12, external: false })
    expect(linkAt(line, 4)?.target).toBe('Nota')
    expect(linkAt(line, 12)?.target).toBe('Nota')
    expect(linkAt(line, 3)).toBeNull()
    expect(linkAt(line, 13)).toBeNull()
  })

  it('encabezado, bloque y alias', () => {
    expect(pick('[[Nota#Título|alias]]', 3)).toMatchObject({ target: 'Nota', subpath: '#Título', label: 'alias' })
    expect(pick('[[Nota#^abc123]]', 3)).toMatchObject({ target: 'Nota', subpath: '#^abc123', label: 'Nota > ^abc123' })
    expect(pick('[[#Sección]]', 3)).toMatchObject({ target: '', subpath: '#Sección', label: 'Sección' })
    expect(pick('[[a/b/Nota#H1#H2]]', 3)).toMatchObject({ target: 'a/b/Nota', subpath: '#H1#H2', label: 'a/b/Nota > H1 > H2' })
  })

  it('alias escapado en tablas y espacios', () => {
    expect(pick('| [[Nota\\|alias]] |', 4)).toMatchObject({ target: 'Nota', label: 'alias' })
    expect(pick('[[  Nota con espacios  ]]', 5)).toMatchObject({ target: 'Nota con espacios' })
  })

  it('embed', () => {
    expect(pick('![[imagen.png|300]]', 2)).toMatchObject({ kind: 'embed', target: 'imagen.png', label: '300', from: 0, to: 19 })
  })

  it('no son wikilinks: vacío, sin cierre, con [[ dentro', () => {
    expect(linkAt('[[]]', 1)).toBeNull()
    expect(linkAt('[[   ]]', 2)).toBeNull()
    expect(linkAt('[[sin cierre', 3)).toBeNull()
    expect(linksIn('[[a [[b]]').map((l) => l.target)).toEqual(['b'])
  })

  it('termina en el primer ]]', () => {
    expect(linksIn('[[a]]b]]')).toHaveLength(1)
    expect(linksIn('[[a]][[b]]').map((l) => [l.target, l.from, l.to])).toEqual([['a', 0, 5], ['b', 5, 10]])
  })

  it('entre dos enlaces pegados gana el que empieza en la columna', () => {
    expect(linkAt('[[a]][[b]]', 5)?.target).toBe('b')
    expect(linkAt('[[a]] [[b]]', 5)?.target).toBe('a')
  })

  it('raw es el Markdown exacto', () => {
    expect(linkAt('x ![[a#b|c]] y', 4)?.raw).toBe('![[a#b|c]]')
  })
})

describe('linkAt: enlaces Markdown', () => {
  it('enlace interno con subpath codificado', () => {
    expect(pick('[texto](Mi%20nota.md#Un%20t%C3%ADtulo)', 2)).toEqual({
      kind: 'markdown', target: 'Mi nota.md', subpath: '#Un título', label: 'texto', from: 0, to: 38, external: false,
    })
  })

  it('destino entre <…> con espacios', () => {
    expect(pick('[a](<Mi nota.md#Sec>)', 1)).toMatchObject({ target: 'Mi nota.md', subpath: '#Sec' })
  })

  it('título y paréntesis equilibrados', () => {
    expect(pick('[a](https://es.wikipedia.org/wiki/Foo_(bar) "título")', 1)).toMatchObject({
      target: 'https://es.wikipedia.org/wiki/Foo_(bar)', external: true, subpath: '',
    })
    expect(pick("[a](nota.md 'tít')", 1)).toMatchObject({ target: 'nota.md' })
    expect(pick('[a](nota.md (tít))', 1)).toMatchObject({ target: 'nota.md' })
  })

  it('solo encabezado', () => {
    expect(pick('[ir](#Arriba)', 1)).toMatchObject({ target: '', subpath: '#Arriba', external: false })
  })

  it('externos: esquemas y www', () => {
    expect(pick('[m](mailto:a@b.c)', 1)).toMatchObject({ external: true, target: 'mailto:a@b.c' })
    expect(pick('[w](www.ejemplo.com)', 1)).toMatchObject({ external: true })
    expect(pick('[o](obsidian://open?vault=x)', 1)).toMatchObject({ external: true })
    expect(pick('[f](C:\\notas\\a.md)', 1)).toMatchObject({ external: false })
  })

  it('el externo conserva su # en el destino', () => {
    expect(pick('[a](https://x.com/p#sec)', 1)).toMatchObject({ target: 'https://x.com/p#sec', subpath: '' })
  })

  it('imagen Markdown como embed', () => {
    expect(pick('![alt](img/foto.png)', 3)).toMatchObject({ kind: 'embed', target: 'img/foto.png', label: 'alt' })
  })

  it('corchetes anidados en el texto', () => {
    expect(pick('[a [b] c](x.md)', 2)).toMatchObject({ label: 'a [b] c', target: 'x.md', to: 15 })
  })

  it('no son enlaces: sin paréntesis, escapados, notas al pie, sin cierre', () => {
    expect(linkAt('[a] (b)', 1)).toBeNull()
    expect(linkAt('\\[a](b)', 2)).toBeNull()
    expect(linkAt('[^1](x)', 1)).toBeNull()
    expect(linkAt('[a](b', 1)).toBeNull()
    expect(linkAt('[a](b "t)', 1)).toBeNull()
  })
})

describe('linkAt: URLs', () => {
  it('autolink <https://…>', () => {
    expect(pick('ir a <https://ejemplo.com/a?b=1> ya', 8)).toEqual({
      kind: 'autolink', target: 'https://ejemplo.com/a?b=1', subpath: '', label: 'https://ejemplo.com/a?b=1', from: 5, to: 32, external: true,
    })
  })

  it('autolink de correo', () => {
    expect(pick('<ana@correo.es>', 3)).toMatchObject({ kind: 'autolink', target: 'mailto:ana@correo.es', label: 'ana@correo.es' })
  })

  it('no son autolinks: HTML, espacios, sin esquema', () => {
    expect(linkAt('<span>', 2)).toBeNull()
    expect(linkAt('<https://a b>', 3)).toBeNull()
    expect(linkAt('<a:b>', 2)).toBeNull()
  })

  it('URL suelta', () => {
    expect(pick('mira https://ejemplo.com/ruta?x=1#a y', 10)).toEqual({
      kind: 'url', target: 'https://ejemplo.com/ruta?x=1#a', subpath: '', label: 'https://ejemplo.com/ruta?x=1#a', from: 5, to: 35, external: true,
    })
  })

  it('www. se abre con https', () => {
    expect(pick('www.ejemplo.com', 0)).toMatchObject({ target: 'https://www.ejemplo.com', label: 'www.ejemplo.com' })
  })

  it('quita la puntuación final y el ) sin pareja', () => {
    expect(linkAt('Ver https://a.com/x.', 6)?.target).toBe('https://a.com/x')
    expect(linkAt('(ver https://a.com/x)', 7)?.target).toBe('https://a.com/x')
    expect(linkAt('https://a.com/f_(b)', 3)?.target).toBe('https://a.com/f_(b)')
    expect(linkAt('¿https://a.com?', 3)).toBeNull()
    expect(linkAt('"https://a.com"', 3)).toBeNull()
    expect(linkAt('**https://a.com**', 4)?.target).toBe('https://a.com')
    expect(linkAt('https://a.com&amp;', 3)?.target).toBe('https://a.com')
  })

  it('exige un límite antes y un dominio válido', () => {
    expect(linkAt('xhttps://a.com', 3)).toBeNull()
    expect(linkAt('https://', 3)).toBeNull()
    expect(linkAt('www.', 1)).toBeNull()
    expect(linkAt('https://a_b.c_d', 3)).toBeNull()
  })

  it('una URL dentro de un enlace Markdown es del enlace', () => {
    const links = linksIn('[https://a.com](https://b.com)')
    expect(links).toHaveLength(1)
    expect(links[0]).toMatchObject({ kind: 'markdown', target: 'https://b.com', label: 'https://a.com' })
  })
})

describe('linkAt: código en línea', () => {
  it('lo que va en `…` no es enlace', () => {
    expect(linkAt('`[[Nota]]`', 3)).toBeNull()
    expect(linkAt('`` `https://a.com` ``', 6)).toBeNull()
    expect(linkAt('`x` [[Nota]]', 6)?.target).toBe('Nota')
  })

  it('una comilla sin cierre no tapa el resto', () => {
    expect(linkAt('` [[Nota]]', 4)?.target).toBe('Nota')
  })
})

describe('splitHref y linkWithSubpath', () => {
  it('splitHref', () => {
    expect(splitHref('a/b#c')).toEqual({ linkpath: 'a/b', subpath: '#c' })
    expect(splitHref('nota')).toEqual({ linkpath: 'nota', subpath: '' })
    expect(splitHref('#^b')).toEqual({ linkpath: '', subpath: '#^b' })
  })

  it('linkWithSubpath en wikilinks', () => {
    expect(linkWithSubpath('[[Nota]]', '#Título')).toBe('[[Nota#Título]]')
    expect(linkWithSubpath('[[Nota|alias]]', '#^b')).toBe('[[Nota#^b|alias]]')
    expect(linkWithSubpath('![[img.png]]', '#x')).toBe('![[img.png#x]]')
    expect(linkWithSubpath('[[Nota]]', '')).toBe('[[Nota]]')
  })

  it('linkWithSubpath en Markdown', () => {
    expect(linkWithSubpath('[Nota](Nota.md)', '#Un título')).toBe('[Nota](Nota.md#Un%20título)')
    expect(linkWithSubpath('[Nota](<Mi nota.md>)', '#Un título')).toBe('[Nota](<Mi nota.md#Un título>)')
    expect(linkWithSubpath('texto', '#x')).toBe('texto')
  })

  it('isExternalTarget y wikilinkParts', () => {
    expect(isExternalTarget('https://a')).toBe(true)
    expect(isExternalTarget('C:/a')).toBe(false)
    expect(isExternalTarget('nota.md')).toBe(false)
    expect(wikilinkParts(' a#b | c ')).toEqual({ href: 'a#b', display: 'a > b', alias: 'c' })
    expect(wikilinkParts('|x')).toEqual({ href: '|x', display: '|x', alias: null })
  })
})

describe('datos de arrastre', () => {
  it('interno: tipo propio y destino con subpath', () => {
    const link = linkAt('[[Nota#Sec|a]]', 2)!
    const data = new Map(linkDragData(link))
    expect(data.get('text/plain')).toBe('Nota#Sec')
    expect(data.has('text/uri-list')).toBe(false)
    expect(readLinkDrag({ getData: (t: string) => data.get(t) ?? '' })).toMatchObject({ kind: 'wikilink', target: 'Nota', subpath: '#Sec', raw: '[[Nota#Sec|a]]' })
  })

  it('externo: URL en text/plain y text/uri-list', () => {
    const data = new Map(linkDragData(linkAt('https://a.com', 2)!))
    expect(data.get('text/plain')).toBe('https://a.com')
    expect(data.get('text/uri-list')).toBe('https://a.com')
  })

  it('readLinkDrag rechaza basura', () => {
    expect(readLinkDrag({ getData: () => '' })).toBeNull()
    expect(readLinkDrag({ getData: () => '{roto' })).toBeNull()
    expect(readLinkDrag({ getData: () => '{"target":1}' })).toBeNull()
    expect(readLinkDrag(null)).toBeNull()
  })

  it('droppedLinkText', () => {
    expect(droppedLinkText(linkAt('https://a.com', 1)!)).toBe('<https://a.com>')
    expect(droppedLinkText(linkAt('[x](y.md)', 1)!)).toBe('[x](y.md)')
  })
})

// -----------------------------------------------------------------------------
// Controller con happy-dom
// -----------------------------------------------------------------------------

/** Cada línea mide 20 px de alto y cada carácter 10 px de ancho. */
function setup(lines: string[], handlers: LinkHandlers = {}, caret: LinkPosition | null = null) {
  const wrapper = document.createElement('div')
  const root = document.createElement('div')
  root.contentEditable = 'true'
  wrapper.appendChild(root)
  document.body.appendChild(wrapper)
  for (const [i, text] of lines.entries()) {
    const line = document.createElement('div')
    line.className = 'live-line'
    line.dataset.line = String(i)
    line.textContent = text
    root.appendChild(line)
  }
  const inserted: Array<[LinkPosition, string]> = []
  const state = { caret }
  const host: LinkHost = {
    root,
    wrapper,
    getLines: () => lines,
    getCaret: () => state.caret,
    positionFromPoint: (x, y) => {
      const line = Math.floor(y / 20)
      if (line < 0 || line >= lines.length) return null
      return { line, offset: Math.min(lines[line].length, Math.round(x / 10)) }
    },
    insertText: (at, text) => inserted.push([at, text]),
  }
  const controller = new LinkController(host, handlers)
  return { root, wrapper, host, controller, inserted, state }
}

const at = (line: number, offset: number) => ({ clientX: offset * 10 + 3, clientY: line * 20 + 5 })

function mouse(target: EventTarget, type: string, init: MouseEventInit) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init })
  target.dispatchEvent(event)
  return event
}

function fakeTransfer(data: Record<string, string> = {}, files: File[] = []) {
  const store = new Map(Object.entries(data))
  return {
    get types() {
      return [...store.keys(), ...(files.length ? ['Files'] : [])]
    },
    files,
    dropEffect: 'none',
    effectAllowed: 'all',
    getData: (type: string) => store.get(type) ?? '',
    setData: (type: string, value: string) => void store.set(type, value),
    clearData: () => store.clear(),
    store,
  }
}

function drag(target: EventTarget, type: string, transfer: ReturnType<typeof fakeTransfer>, init: MouseEventInit = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init }) as unknown as DragEvent
  Object.defineProperty(event, 'dataTransfer', { value: transfer })
  target.dispatchEvent(event)
  return event
}

describe('LinkController: abrir', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('Ctrl+clic abre sin dejar pasar el mousedown', () => {
    const open = vi.fn()
    const { root, controller } = setup(['ver [[Nota#Sec]] ya'], { open })
    const behind = vi.fn()
    root.addEventListener('mousedown', behind)
    const line = root.children[0]
    const down = mouse(line, 'mousedown', { ...at(0, 6), ctrlKey: true })
    expect(down.defaultPrevented).toBe(true)
    expect(behind).not.toHaveBeenCalled()
    mouse(line, 'click', { ...at(0, 6), ctrlKey: true })
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ target: 'Nota', subpath: '#Sec' }), { newTab: false, split: false })
    controller.destroy()
  })

  it('Ctrl+Mayús+clic en pestaña nueva y Ctrl+Alt+clic al lado', () => {
    const open = vi.fn()
    const { root } = setup(['[[A]]'], { open })
    const line = root.children[0]
    mouse(line, 'mousedown', { ...at(0, 2), ctrlKey: true, shiftKey: true })
    mouse(line, 'click', { ...at(0, 2), ctrlKey: true, shiftKey: true })
    mouse(line, 'mousedown', { ...at(0, 2), metaKey: true, altKey: true })
    mouse(line, 'click', { ...at(0, 2), metaKey: true, altKey: true })
    expect(open.mock.calls.map((c) => c[1])).toEqual([{ newTab: true, split: false }, { newTab: false, split: true }])
  })

  it('clic sin Ctrl no abre ni se intercepta', () => {
    const open = vi.fn()
    const { root } = setup(['[[A]]'], { open })
    const down = mouse(root.children[0], 'mousedown', at(0, 2))
    mouse(root.children[0], 'click', at(0, 2))
    expect(down.defaultPrevented).toBe(false)
    expect(open).not.toHaveBeenCalled()
  })

  it('Ctrl+clic fuera de un enlace no hace nada', () => {
    const open = vi.fn()
    const { root } = setup(['texto [[A]]'], { open })
    const down = mouse(root.children[0], 'mousedown', { ...at(0, 1), ctrlKey: true })
    mouse(root.children[0], 'click', { ...at(0, 1), ctrlKey: true })
    expect(down.defaultPrevented).toBe(false)
    expect(open).not.toHaveBeenCalled()
  })

  it('los externos van a openExternal', () => {
    const open = vi.fn()
    const openExternal = vi.fn()
    const { root } = setup(['ir a https://a.com/x'], { open, openExternal })
    mouse(root.children[0], 'mousedown', { ...at(0, 8), ctrlKey: true })
    mouse(root.children[0], 'click', { ...at(0, 8), ctrlKey: true })
    expect(openExternal).toHaveBeenCalledWith('https://a.com/x')
    expect(open).not.toHaveBeenCalled()
  })

  it('sin openExternal el externo cae en open', () => {
    const open = vi.fn()
    const { controller } = setup(['<https://a.com>'], { open })
    controller.follow(linkAt('<https://a.com>', 3)!)
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ external: true }), { newTab: false, split: false })
  })

  it('handleKey: Alt+Enter, Ctrl+Enter, Ctrl+Alt+Enter', () => {
    const open = vi.fn()
    const { controller, state } = setup(['texto [[A]]'], { open }, { line: 0, offset: 8 })
    const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, ...init })
    const alt = key({ altKey: true })
    expect(controller.handleKey(alt)).toBe(true)
    expect(alt.defaultPrevented).toBe(true)
    expect(controller.handleKey(key({ ctrlKey: true }))).toBe(true)
    expect(controller.handleKey(key({ ctrlKey: true, altKey: true }))).toBe(true)
    expect(open.mock.calls.map((c) => c[1])).toEqual([
      { newTab: false, split: false },
      { newTab: true, split: false },
      { newTab: false, split: true },
    ])
    expect(controller.handleKey(key({}))).toBe(false)
    expect(controller.handleKey(new KeyboardEvent('keydown', { key: 'a', altKey: true }))).toBe(false)
    state.caret = { line: 0, offset: 2 }
    expect(controller.handleKey(key({ altKey: true }))).toBe(false)
    state.caret = null
    expect(controller.handleKey(key({ ctrlKey: true }))).toBe(false)
    expect(open).toHaveBeenCalledTimes(3)
  })
})

describe('LinkController: mano y vista previa', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('con Ctrl sobre un enlace el cursor es mano', () => {
    const { root } = setup(['texto [[A]]'])
    const line = root.children[0]
    mouse(line, 'mousemove', { ...at(0, 8), ctrlKey: true })
    expect(root.classList.contains('veloxmd-links-hand')).toBe(true)
    mouse(line, 'mousemove', { ...at(0, 1), ctrlKey: true })
    expect(root.classList.contains('veloxmd-links-hand')).toBe(false)
    mouse(line, 'mousemove', at(0, 8))
    expect(root.classList.contains('veloxmd-links-hand')).toBe(false)
  })

  it('pulsar y soltar Ctrl con el ratón quieto', () => {
    const { root } = setup(['https://a.com'])
    mouse(root.children[0], 'mousemove', at(0, 3))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true }))
    expect(root.classList.contains('veloxmd-links-hand')).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' }))
    expect(root.classList.contains('veloxmd-links-hand')).toBe(false)
  })

  it('pide la vista previa tras el retardo y la cierra al salir', () => {
    const close = vi.fn()
    const preview = vi.fn(() => close)
    const { root } = setup(['texto [[A#B]] fin'], { preview })
    const line = root.children[0]
    mouse(line, 'mousemove', { ...at(0, 8), ctrlKey: true })
    vi.advanceTimersByTime(PREVIEW_DELAY_MS - 10)
    expect(preview).not.toHaveBeenCalled()
    mouse(line, 'mousemove', { ...at(0, 9), ctrlKey: true })
    vi.advanceTimersByTime(20)
    expect(preview).toHaveBeenCalledTimes(1)
    expect(preview.mock.calls[0][0]).toMatchObject({ target: 'A', subpath: '#B' })
    expect(preview.mock.calls[0][1]).toBeInstanceOf(DOMRect)
    mouse(line, 'mousemove', { ...at(0, 1), ctrlKey: true })
    expect(close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(PREVIEW_DELAY_MS)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('no pide vista previa de externos ni si se sale antes', () => {
    const preview = vi.fn()
    const { root } = setup(['https://a.com [[A]]'], { preview })
    const line = root.children[0]
    mouse(line, 'mousemove', { ...at(0, 3), ctrlKey: true })
    vi.advanceTimersByTime(PREVIEW_DELAY_MS * 2)
    mouse(line, 'mousemove', { ...at(0, 16), ctrlKey: true })
    vi.advanceTimersByTime(100)
    mouse(line, 'mousemove', at(0, 16))
    vi.advanceTimersByTime(PREVIEW_DELAY_MS * 2)
    expect(preview).not.toHaveBeenCalled()
  })

  it('entrar en la tarjeta .veloxmd-link-preview la mantiene abierta', () => {
    const close = vi.fn()
    const card = document.createElement('div')
    card.className = 'veloxmd-link-preview'
    const { root } = setup(['[[A]]'], {
      preview: () => {
        document.body.appendChild(card)
        return close
      },
    })
    mouse(root.children[0], 'mousemove', { ...at(0, 2), ctrlKey: true })
    vi.advanceTimersByTime(PREVIEW_DELAY_MS)
    root.dispatchEvent(new MouseEvent('mouseleave'))
    mouse(card, 'mousemove', { clientX: 500, clientY: 500 })
    vi.advanceTimersByTime(PREVIEW_DELAY_MS * 2)
    expect(close).not.toHaveBeenCalled()
    mouse(document.body, 'mousemove', { clientX: 900, clientY: 900 })
    vi.advanceTimersByTime(PREVIEW_DELAY_MS)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('Escape y abrir el enlace cierran la vista previa', () => {
    const close = vi.fn()
    const { root, controller } = setup(['[[A]]'], { preview: () => close, open: () => {} })
    mouse(root.children[0], 'mousemove', { ...at(0, 2), ctrlKey: true })
    vi.advanceTimersByTime(PREVIEW_DELAY_MS)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(close).toHaveBeenCalledTimes(1)
    controller.destroy()
  })
})

describe('LinkController: arrastrar y soltar', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  function withRenderedLink(text: string, caret: LinkPosition | null = null, handlers: LinkHandlers = {}) {
    const ctx = setup([text, 'otra línea'], handlers, caret)
    const span = document.createElement('span')
    span.className = 'live-reference live-reference-target'
    span.textContent = 'A'
    ctx.root.children[0].appendChild(span)
    return { ...ctx, span }
  }

  it('dragstart de un enlace pintado pone text/plain y el tipo propio', () => {
    const { span } = withRenderedLink('x [[A#B]]')
    mouse(span, 'mousedown', at(0, 4))
    expect(span.draggable).toBe(true)
    // Sin esto el navegador no arrastra nada dentro de un texto editable.
    expect(span.contentEditable).toBe('false')
    expect(span.dataset.raw).toBe('A')
    const transfer = fakeTransfer({ 'text/html': '<b>x</b>' })
    drag(span, 'dragstart', transfer)
    expect(transfer.store.get('text/plain')).toBe('A#B')
    expect(transfer.store.has('text/html')).toBe(false)
    expect(JSON.parse(transfer.store.get(LINK_MIME)!)).toMatchObject({ target: 'A', subpath: '#B', raw: '[[A#B]]' })
    expect(transfer.effectAllowed).toBe('copyLink')
    drag(span, 'dragend', transfer)
    expect(span.hasAttribute('draggable')).toBe(false)
    expect(span.hasAttribute('contenteditable')).toBe(false)
  })

  it('un clic sin arrastrar deja el enlace como estaba', () => {
    const { span } = withRenderedLink('x [[A]]')
    mouse(span, 'mousedown', at(0, 4))
    mouse(span, 'mouseup', at(0, 4))
    expect(span.hasAttribute('contenteditable')).toBe(false)
    expect(span.dataset.raw).toBeUndefined()
  })

  it('en la línea del cursor el enlace no se arrastra (es para editar)', () => {
    const { span } = withRenderedLink('x [[A]]', { line: 0, offset: 0 })
    mouse(span, 'mousedown', at(0, 4))
    expect(span.hasAttribute('draggable')).toBe(false)
    const transfer = fakeTransfer({ 'text/plain': 'sel' })
    drag(span, 'dragstart', transfer)
    expect(transfer.store.get('text/plain')).toBe('sel')
  })

  it('dragover muestra la raya y soltar un enlace propio lo inserta', async () => {
    const { root, wrapper, inserted } = setup(['uno', 'dos'])
    const transfer = fakeTransfer({ [LINK_MIME]: JSON.stringify(linkAt('[[A]]', 1)) })
    const over = drag(root.children[1], 'dragover', transfer, at(1, 2))
    expect(over.defaultPrevented).toBe(true)
    expect(wrapper.querySelector('.veloxmd-link-drop-cursor')).not.toBeNull()
    const drop = drag(root.children[1], 'drop', transfer, at(1, 2))
    expect(drop.defaultPrevented).toBe(true)
    expect(wrapper.querySelector('.veloxmd-link-drop-cursor')).toBeNull()
    await Promise.resolve()
    await Promise.resolve()
    expect(inserted).toEqual([[{ line: 1, offset: 2 }, '[[A]]']])
  })

  it('dropLink permite reescribir el enlace soltado', async () => {
    const dropLink = vi.fn(async () => '[[otra/ruta/A]]')
    const { root, inserted } = setup(['uno'], { dropLink })
    const transfer = fakeTransfer({ [LINK_MIME]: JSON.stringify(linkAt('[[A]]', 1)) })
    drag(root.children[0], 'drop', transfer, at(0, 1))
    await vi.waitFor(() => expect(inserted).toEqual([[{ line: 0, offset: 1 }, '[[otra/ruta/A]]']]))
    expect(dropLink).toHaveBeenCalledWith(expect.objectContaining({ target: 'A' }), { line: 0, offset: 1 }, null)
  })

  it('un enlace arrastrado dice de qué nota salió', async () => {
    const dropLink = vi.fn(async () => null)
    const { root } = setup(['uno'], { dropLink })
    const data = Object.fromEntries(linkDragData(linkAt('[[A]]', 1)!, 'carpeta/origen.md'))
    drag(root.children[0], 'drop', fakeTransfer(data), at(0, 1))
    await vi.waitFor(() => expect(dropLink).toHaveBeenCalledWith(expect.objectContaining({ target: 'A' }), { line: 0, offset: 1 }, 'carpeta/origen.md'))
  })

  it('la app puede admitir sus propios tipos de arrastre', async () => {
    const dropData = vi.fn(async (data: DataTransfer) => `[[${data.getData('text/x-app-path')}]]`)
    const { root, inserted } = setup(['uno'], { dropTypes: ['text/x-app-path'], dropData })
    drag(root.children[0], 'drop', fakeTransfer({ 'text/x-app-path': 'Nota' }), at(0, 3))
    await vi.waitFor(() => expect(inserted).toEqual([[{ line: 0, offset: 3 }, '[[Nota]]']]))
  })

  it('soltar archivos llama a dropFiles e inserta su texto', async () => {
    const file = new File(['x'], 'foto.png', { type: 'image/png' })
    const dropFiles = vi.fn(async () => '![[foto.png]]')
    const { root, inserted } = setup(['uno'], { dropFiles })
    const transfer = fakeTransfer({}, [file])
    expect(drag(root.children[0], 'dragover', transfer, at(0, 3)).defaultPrevented).toBe(true)
    drag(root.children[0], 'drop', transfer, at(0, 3))
    await vi.waitFor(() => expect(inserted).toEqual([[{ line: 0, offset: 3 }, '![[foto.png]]']]))
    expect(dropFiles).toHaveBeenCalledWith([file], { line: 0, offset: 3 })
  })

  it('sin dropFiles, los mete el editor en el punto donde caen', () => {
    const file = new File(['x'], 'foto.png', { type: 'image/png' })
    const { root, host, inserted } = setup(['uno'])
    host.insertFiles = vi.fn(async () => {})
    const drop = drag(root.children[0], 'drop', fakeTransfer({}, [file]), at(0, 3))
    expect(drop.defaultPrevented).toBe(true)
    expect(host.insertFiles).toHaveBeenCalledWith([file], { x: at(0, 3).clientX, y: at(0, 3).clientY })
    expect(inserted).toEqual([])
  })

  it('dropFiles que devuelve null no inserta', async () => {
    const dropFiles = vi.fn(async () => null)
    const { root, inserted } = setup(['uno'], { dropFiles })
    drag(root.children[0], 'drop', fakeTransfer({}, [new File(['x'], 'a.txt')]), at(0, 1))
    await vi.waitFor(() => expect(dropFiles).toHaveBeenCalled())
    await Promise.resolve()
    expect(inserted).toEqual([])
  })

  it('sin handler de archivos o con texto suelto no se intercepta', () => {
    const { root, wrapper } = setup(['uno'])
    const files = fakeTransfer({}, [new File(['x'], 'a.txt')])
    expect(drag(root.children[0], 'dragover', files, at(0, 1)).defaultPrevented).toBe(false)
    expect(drag(root.children[0], 'drop', fakeTransfer({ 'text/plain': 'hola' }), at(0, 1)).defaultPrevented).toBe(false)
    expect(wrapper.querySelector('.veloxmd-link-drop-cursor')).toBeNull()
  })

  it('dragleave fuera del editor quita la raya', () => {
    const { root, wrapper } = setup(['uno'])
    const transfer = fakeTransfer({ [LINK_MIME]: '{}' })
    drag(root.children[0], 'dragover', transfer, at(0, 1))
    const leave = new MouseEvent('dragleave', { bubbles: true, relatedTarget: document.body })
    root.dispatchEvent(leave)
    expect(wrapper.querySelector('.veloxmd-link-drop-cursor')).toBeNull()
  })

  it('dropPathsAt para arrastres de Tauri', async () => {
    const dropPaths = vi.fn(async (paths: string[]) => paths.map((p) => `[[${p}]]`).join(' '))
    const { controller, inserted } = setup(['uno', 'dos'], { dropPaths })
    const { clientX, clientY } = at(1, 1)
    expect(await controller.dropPathsAt(['a.md', 'b.md'], clientX, clientY)).toBe(true)
    expect(inserted).toEqual([[{ line: 1, offset: 1 }, '[[a.md]] [[b.md]]']])
    expect(await controller.dropPathsAt([], clientX, clientY)).toBe(false)
  })

  it('destroy quita los oyentes', () => {
    const open = vi.fn()
    const { root, controller } = setup(['[[A]]'], { open })
    controller.destroy()
    mouse(root.children[0], 'mousedown', { ...at(0, 2), ctrlKey: true })
    mouse(root.children[0], 'click', { ...at(0, 2), ctrlKey: true })
    expect(open).not.toHaveBeenCalled()
  })

  it('setHandlers cambia los handlers en caliente', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { controller } = setup(['[[A]]'], { open: first })
    controller.setHandlers({ open: second })
    controller.follow(linkAt('[[A]]', 2)!)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalled()
  })
})
