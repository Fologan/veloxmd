import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chunking } from '../src/chunks'
import type { EditorOptions } from '../src/editor'
import { LiveEditorPlus } from '../src/editorPlus'
import { lineElement, lineIndexOf } from '../src/line-index'
import { LiveViewer } from '../src/viewer'

const cleanups: Array<() => void> = []

function create(value: string, options: EditorOptions = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const editor = new LiveEditorPlus(container, { viewMode: 'hybrid', value, ...options })
  cleanups.push(() => editor.destroy())
  return { container, editor, root: container.querySelector<HTMLElement>('.live-editor')! }
}

function view(value: string, options: ConstructorParameters<typeof LiveViewer>[1] = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const viewer = new LiveViewer(container, options)
  viewer.setValue(value)
  cleanups.push(() => viewer.destroy())
  return { container, viewer }
}

const line = (root: HTMLElement, index: number) => root.querySelector<HTMLElement>(`.live-line[data-line="${index}"]`)!

function type(root: HTMLElement, data: string) {
  const event = new Event('beforeinput', { bubbles: true, cancelable: true })
  Object.assign(event, { inputType: 'insertText', data })
  root.dispatchEvent(event)
}

function press(target: HTMLElement, key: string, init: KeyboardEventInit = {}) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('lo que dibuja la app', () => {
  it('una imagen se pide una vez, sigue ahí al teclear y se limpia al quitarla', async () => {
    const imageUrl = vi.fn(async (target: string) => `app://${target}`)
    const { editor, root } = create('![[foto.png|80]]\ntexto', { hooks: { imageUrl } })
    editor.focus()
    editor.select(17)
    const img = () => root.querySelector<HTMLImageElement>('img.live-image-preview')
    await vi.waitFor(() => expect(img()?.getAttribute('src')).toBe('app://foto.png'))
    expect(img()!.style.width).toBe('80px')
    const first = img()
    type(root, 'x')
    editor.setViewMode('hybrid')
    expect(img()).toBe(first)
    expect(imageUrl).toHaveBeenCalledTimes(1)
    editor.refreshViews()
    expect(imageUrl).toHaveBeenCalledTimes(2)
    expect(editor.getValue()).toBe('![[foto.png|80]]\nxtexto')
  })

  it('una imagen que no está enseña su nombre', () => {
    const { root } = create('texto\n![alt](no.png)', { hooks: { imageUrl: () => null } })
    expect(root.querySelector('.live-view.is-broken')!.textContent).toBe('alt')
  })

  it('fórmulas, notas incrustadas y diagramas, con su limpieza', async () => {
    const clean = vi.fn()
    const hooks = {
      renderMath: vi.fn((holder: HTMLElement, tex: string, display: boolean) => { holder.textContent = `[${tex}|${display}]`; return clean }),
      renderEmbed: vi.fn((holder: HTMLElement, { target }: { target: string }) => target === 'Otra' ? void (holder.textContent = `<${target}>`) : false as const),
      renderBlock: vi.fn((holder: HTMLElement, { language, content }: { language: string; content: string }) => { holder.textContent = `${language}:${content}` }),
    }
    const { editor, root } = create('fin\n$x^2$ ![[Otra]] ![[Nada]]\n\n$$\ny\n$$\n\n```mermaid\ngraph TD\n```', { hooks })
    await vi.waitFor(() => expect(hooks.renderBlock).toHaveBeenCalled())
    expect(line(root, 1).querySelector('.live-math-view')!.textContent).toBe('[x^2|false]')
    expect(line(root, 1).querySelector('.live-embed-view')!.textContent).toBe('<Otra>')
    expect(line(root, 1).querySelectorAll('.live-embed-view')).toHaveLength(1)
    expect(hooks.renderMath).toHaveBeenCalledWith(expect.anything(), 'y', true)
    expect(root.textContent).toContain('mermaid:graph TD')
    editor.setText('fin')
    await vi.waitFor(() => expect(clean).toHaveBeenCalledTimes(2))
  })

  it('un fallo de la app no rompe el editor', () => {
    const { editor, root } = create('fin\n$x$', { hooks: { renderMath: () => { throw new Error('fórmula mala') } } })
    expect(root.querySelector('.live-view.is-broken')!.textContent).toBe('fórmula mala')
    expect(editor.getValue()).toBe('fin\n$x$')
  })
})

describe('notas muy largas', () => {
  const size = { ...chunking }
  beforeEach(() => { chunking.from = 30; chunking.lines = 10 })
  afterEach(() => { Object.assign(chunking, size) })

  it('se agrupan sin perder el orden, y dejan de estarlo al encoger', () => {
    const text = Array.from({ length: 60 }, (_, i) => (i % 2 ? '' : `línea ${i}`)).join('\n')
    const { editor, root } = create(text)
    expect(root.querySelectorAll(':scope > .live-chunk').length).toBeGreaterThan(3)
    expect([...root.querySelectorAll<HTMLElement>('.live-line')].map(({ dataset }) => Number(dataset.line))).toEqual(Array.from({ length: 60 }, (_, i) => i))
    expect(lineIndexOf(root, lineElement(root, 44)!.firstChild)).toBe(44)
    editor.focus()
    editor.select(text.indexOf('línea 40'))
    type(root, '# ')
    expect(editor.getValue()).toBe(text.replace('línea 40', '# línea 40'))
    editor.setText('uno')
    expect(root.querySelector('.live-chunk')).toBeNull()
  })

  it('un trozo no parte una tabla ni un bloque de código', () => {
    const code = ['```js', ...Array.from({ length: 25 }, (_, i) => `a${i}`), '```']
    const { root } = create(['', ...code, '', ...Array.from({ length: 20 }, () => 'x\n').join('').split('\n')].join('\n'))
    expect(line(root, 1).parentElement).toBe(line(root, 27).parentElement)
  })
})

describe('título, sentido y modos', () => {
  it('el título se renombra con Enter y vuelve con Escape', () => {
    const rename = vi.fn()
    let name = 'Mi nota'
    const { container, editor } = create('texto', { title: { text: () => name, rename }, locale: 'es' })
    const title = container.querySelector<HTMLInputElement>('.veloxmd-title')!
    expect([title.value, title.getAttribute('aria-label')]).toEqual(['Mi nota', 'Título de la nota'])
    title.focus()
    title.value = 'Otra'
    press(title, 'Escape')
    expect(rename).not.toHaveBeenCalled()
    title.focus()
    title.value = ' Otra '
    press(title, 'Enter')
    expect(rename).toHaveBeenCalledWith('Otra')
    expect(document.activeElement).toBe(container.querySelector('.live-editor'))
    name = 'Otra'
    editor.refreshTitle()
    expect(title.value).toBe('Otra')
  })

  it('de derecha a izquierda, y vuelta', () => {
    const { container, editor } = create('شكرا', { direction: 'rtl' })
    const wrapper = container.querySelector<HTMLElement>('.veloxmd-wrapper')!
    expect(wrapper.dir).toBe('rtl')
    editor.setOptions({ direction: 'ltr' })
    expect(wrapper.dir).not.toBe('rtl')
  })

  it('en código se ve el texto tal cual; en vivo, dibujado', () => {
    const { editor, root } = create('fin\n**a** ==b==\n- [ ] c')
    expect(line(root, 1).querySelector('strong, .live-bold')).not.toBeNull()
    editor.setViewMode('source')
    expect(root.classList.contains('source-mode')).toBe(true)
    expect([...root.querySelectorAll('.live-line')].map(({ textContent }) => textContent)).toEqual(['fin', '**a** ==b==', '- [ ] c'])
  })
})

describe('avisos y desplegables', () => {
  it('un aviso plegado se abre con su título, y el texto no cambia', () => {
    const text = 'fin\n\n> [!note]- Título\n> dentro'
    const { editor, root } = create(text)
    const hidden = () => line(root, 3).classList.contains('live-callout-hidden')
    expect(hidden()).toBe(true)
    line(root, 2).querySelector<HTMLElement>('.live-callout-fold')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(hidden()).toBe(false)
    expect(editor.getValue()).toBe(text)
  })

  it('la casilla se marca con un clic, y se deshace', () => {
    const { editor, root } = create('fin\n- [ ] a')
    line(root, 1).querySelector<HTMLElement>('.live-checkbox')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
    expect(editor.getValue()).toBe('fin\n- [x] a')
    editor.runCommand('editor:undo')
    expect(editor.getValue()).toBe('fin\n- [ ] a')
  })
})

describe('visor', () => {
  it('no se edita, pero las casillas se marcan si la app lo pide', () => {
    const onChange = vi.fn()
    const { container, viewer } = view('- [ ] a', { onChange })
    container.querySelector<HTMLElement>('.live-checkbox')!.click()
    expect(viewer.getValue()).toBe('- [x] a')
    expect(onChange).toHaveBeenCalledWith('- [x] a')
    const fixed = view('- [ ] a')
    fixed.container.querySelector<HTMLElement>('.live-checkbox')!.click()
    expect(fixed.viewer.getValue()).toBe('- [ ] a')
  })

  it('desplegables de verdad, notas al pie y lo que dibuja la app', async () => {
    const imageUrl = vi.fn(() => 'app://a.png')
    const { container, viewer } = view('<details>\n<summary>Más</summary>\n\ndentro\n\n</details>\n\na[^1]\n\n[^1]: nota\n\n![[a.png]]', { hooks: { imageUrl } })
    const details = container.querySelector('details')!
    expect(details.querySelector('summary')!.textContent).toBe('Más')
    expect(details.textContent).toContain('dentro')
    expect(container.querySelector<HTMLElement>('.live-footnote-ref')!.title).toBe('nota')
    expect(container.querySelector<HTMLImageElement>('img')!.getAttribute('src')).toBe('app://a.png')
    viewer.refreshViews()
    expect(imageUrl).toHaveBeenCalledTimes(2)
  })
})
