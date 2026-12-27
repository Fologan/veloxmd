import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveEditor, type EditorOptions } from '../src/editor'
import { LiveEditorPlus } from '../src/editorPlus'
import { labelsFor } from '../src/labels'
import { LiveViewer } from '../src/viewer'
import { editorCommands } from '../src/features/commands'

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

function type(root: HTMLElement, data: string) {
  const event = new Event('beforeinput', { bubbles: true, cancelable: true })
  Object.assign(event, { inputType: 'insertText', data })
  root.dispatchEvent(event)
}

function paste(root: HTMLElement, values: Record<string, string>, files: File[] = []) {
  const event = new Event('paste', { bubbles: true, cancelable: true })
  const items = files.map((file) => ({ kind: 'file', type: file.type, getAsFile: () => file }))
  Object.defineProperty(event, 'clipboardData', { value: { getData: (kind: string) => values[kind] ?? '', files, items, types: files.length ? ['Files'] : Object.keys(values) } })
  root.dispatchEvent(event)
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('texto y modo iniciales', () => {
  it('value y viewMode ahorran las llamadas de después', () => {
    const onChange = vi.fn()
    const { editor, root } = create({ value: '# Hola\n\n**a**', onChange })
    expect(editor.getValue()).toBe('# Hola\n\n**a**')
    expect(editor.getViewMode()).toBe('hybrid')
    expect(root.classList.contains('hybrid-mode')).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('con los dos, la nota se dibuja una sola vez', () => {
    const renderLine = vi.spyOn(LiveEditorPlus.prototype as unknown as { renderLine(line: unknown, index: number): HTMLElement }, 'renderLine')
    create({ value: 'uno\ndos\ntres' })
    expect(renderLine.mock.calls.filter(([, index]) => index === 2)).toHaveLength(1)
    renderLine.mockRestore()
  })

  it('también en el editor básico', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const editor = new LiveEditor(container, { value: 'uno' })
    expect(editor.getValue()).toBe('uno')
    expect(editor.getViewMode()).toBe('source')
    editor.destroy()
  })
})

describe('idiomas', () => {
  it('los dos idiomas tienen los mismos textos, todos con algo', () => {
    const keys = (value: object, path = ''): string[] =>
      Object.entries(value).flatMap(([key, item]) => (typeof item === 'string' ? [`${path}${key}`] : keys(item, `${path}${key}.`)))
    const en = labelsFor('en')
    const es = labelsFor('es')
    expect(keys(es).sort()).toEqual(keys(en).sort())
    for (const labels of [en, es]) for (const section of Object.values(labels)) for (const text of Object.values(section)) expect(text).not.toBe('')
  })

  it('en inglés si no se dice, en español con locale, y la app cambia lo que quiera', () => {
    expect(create().root.getAttribute('aria-label')).toBe('Markdown editor')
    const { root, container } = create({ locale: 'es', toolbar: true, labels: { general: { placeholder: 'Escribe…' } } })
    expect(root.getAttribute('aria-label')).toBe('Editor de Markdown')
    expect(root.dataset.placeholder).toBe('Escribe…')
    expect(container.querySelector<HTMLElement>('[data-action="bold"]')!.title).toContain('Negrita')
  })

  it('el visor también', () => {
    const container = document.createElement('div')
    const viewer = new LiveViewer(container, { locale: 'es' })
    viewer.setValue('```js\na\n```')
    expect(container.textContent).toContain('Copiar')
    viewer.destroy()
  })

  it('la lista de comandos tiene un nombre por idioma', () => {
    const [en, es] = [editorCommands(), editorCommands('es')]
    expect(en.map(({ id }) => id)).toEqual(es.map(({ id }) => id))
    expect(new Set(en.map(({ id }) => id)).size).toBe(en.length)
    expect(en.find(({ id }) => id === 'editor:unindent-list')).toMatchObject({ name: 'Unindent', shortcut: 'Shift+Tab' })
    expect(es.find(({ id }) => id === 'editor:unindent-list')).toMatchObject({ name: 'Quitar sangría', shortcut: 'Mayús+Tab' })
  })
})

describe('ajustes en marcha', () => {
  it('solo lectura: ni teclas, ni pegar, ni comandos cambian el texto; buscar sí funciona', () => {
    const { editor, root } = create({ value: 'uno', editable: false })
    editor.focus()
    type(root, 'x')
    press(root, 'Enter')
    paste(root, { 'text/plain': 'x' })
    editor.runCommand('editor:toggle-bold')
    editor.runCommand('editor:insert-table')
    expect(editor.getValue()).toBe('uno')
    expect(root.getAttribute('aria-readonly')).toBe('true')
    press(root, 'f', { ctrlKey: true })
    expect(editor.isSearchOpen()).toBe(true)
    editor.setOptions({ editable: true })
    editor.select(3)
    type(root, 'x')
    expect(editor.getValue()).toBe('unox')
  })

  it('cambia solo lo que se nombra', () => {
    const { editor } = create({ autoPairBrackets: false })
    editor.setOptions({ smartLists: false })
    expect(editor.getSettings()).toMatchObject({ autoPairBrackets: false, smartLists: false, editable: true, spellcheck: true })
  })

  it('cada corchete y cada marca se puede dejar de cerrar', () => {
    const { editor, root } = create({ value: '' })
    type(root, '(')
    expect(editor.getValue()).toBe('()')
    editor.setText('')
    editor.setOptions({ autoPairBrackets: false })
    type(root, '(')
    expect(editor.getValue()).toBe('(')
  })

  it('la ortografía se apaga y se enciende sin perder el corrector', async () => {
    const check = vi.fn(async () => [])
    const { editor, root } = create({ value: 'ola', spellChecker: { check, suggest: async () => [], add: async () => {} } as never })
    editor.runCommand('editor:toggle-spellcheck')
    expect(editor.getSettings().spellcheck).toBe(false)
    editor.runCommand('editor:toggle-spellcheck')
    expect(editor.getSettings().spellcheck).toBe(true)
    expect(root.isConnected).toBe(true)
  })
})

describe('corrector del navegador', () => {
  it('se enciende, se apaga con el ajuste y deja su menú con Mayús', () => {
    const { editor, root } = create({ value: 'ola', spellChecker: 'browser' })
    expect(root.spellcheck).toBe(true)
    editor.setOptions({ spellcheck: false })
    expect(root.spellcheck).toBe(false)
    editor.setOptions({ spellcheck: true, spellChecker: null })
    expect(root.spellcheck).toBe(false)
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, shiftKey: true })
    line(root, 0).dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })
})

describe('documentos', () => {
  it('cada nota guarda su historial y su cursor', () => {
    const { editor, root } = create()
    editor.open('nota a', 'a')
    editor.select(6)
    type(root, '!')
    editor.open('nota b', 'b')
    editor.runCommand('editor:undo')
    expect(editor.getValue()).toBe('nota b')
    editor.open('nota a!', 'a')
    expect(editor.getSelection()).toEqual({ anchor: 7, head: 7 })
    editor.runCommand('editor:undo')
    expect(editor.getValue()).toBe('nota a')
  })

  it('setText avisa menos que open y el cursor acompaña al texto', () => {
    const { editor } = create({ value: 'uno\ndos' })
    editor.select(6)
    editor.setText('nuevo\nuno\ndos', { keepSelection: true })
    expect(editor.getSelection()).toEqual({ anchor: 12, head: 12 })
    editor.setText('nuevo\nuno\n- dos', { keepSelection: true })
    expect(editor.getSelection()).toEqual({ anchor: 14, head: 14 })
  })
})

describe('comandos', () => {
  it('los de la app van antes; si devuelven false, sigue el editor', () => {
    const own = vi.fn(() => false as const)
    const extra = vi.fn()
    const { editor } = create({ value: 'hola', commands: { 'editor:toggle-bold': own, 'app:exportar': extra } })
    editor.select(0, 4)
    expect(editor.runCommand('editor:toggle-bold')).toBe(true)
    expect(own).toHaveBeenCalled()
    expect(editor.getValue()).toBe('**hola**')
    expect(editor.runCommand('app:exportar')).toBe(true)
    expect(editor.runCommand('no:existe')).toBe(false)
    expect(editor.runCommand('toString')).toBe(false)
  })

  it('las acciones de tabla, desde cualquier sitio', () => {
    const { editor } = create({ value: '| a | b |\n| --- | --- |\n| 1 | 2 |' })
    editor.select(2)
    expect(editor.runCommand('editor:table-row-after')).toBe(true)
    expect(editor.getValue().split('\n')).toHaveLength(4)
    editor.open('texto')
    expect(editor.runCommand('editor:table-row-after')).toBe(false)
  })

  it('insertar un desplegable en una línea vacía, con el título en su idioma', () => {
    const { editor } = create({ locale: 'es', value: '' })
    editor.runCommand('editor:insert-details')
    expect(editor.getValue()).toBe('<details>\n<summary>Título</summary>\n\n</details>')
    expect(editor.getSelection()).toEqual({ anchor: 19, head: 25 })
    editor.open('')
    editor.runCommand('editor:insert-callout')
    expect(editor.getValue()).toBe('> [!NOTE] Título\n> Contenido')
  })

  it('resaltar con color: pone, cambia y quita', () => {
    const { editor } = create({ value: 'uno dos' })
    editor.select(0, 3)
    editor.runCommand('editor:toggle-highlight-red')
    expect(editor.getValue()).toBe('==🔴uno== dos')
    editor.runCommand('editor:toggle-highlight-blue')
    expect(editor.getValue()).toBe('==🔵uno== dos')
    editor.runCommand('editor:toggle-highlight-blue')
    expect(editor.getValue()).toBe('uno dos')
  })

  it('vista en vivo y código', () => {
    const { editor } = create()
    editor.runCommand('editor:toggle-source')
    expect(editor.getViewMode()).toBe('source')
    editor.runCommand('editor:toggle-source')
    expect(editor.getViewMode()).toBe('hybrid')
  })

  it('seguir el enlace del cursor', () => {
    const { editor } = create({ value: 'ver [[Nota]]' })
    const open = vi.fn()
    editor.setLinkHandlers({ open })
    editor.select(7)
    expect(editor.runCommand('editor:open-link-in-new-split')).toBe(true)
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ target: 'Nota' }), { newTab: false, split: true })
    editor.select(0)
    expect(editor.runCommand('editor:follow-link')).toBe(false)
  })

  it('Ctrl+F busca, F3 sigue y Mayús+F3 vuelve', () => {
    const { editor, root } = create({ value: 'a b a b a' })
    editor.select(0, 1)
    press(root, 'f', { ctrlKey: true })
    press(root, 'F3')
    expect(editor.getSelection()).toEqual({ anchor: 4, head: 5 })
    press(root, 'F3', { shiftKey: true })
    expect(editor.getSelection()).toEqual({ anchor: 0, head: 1 })
  })
})

describe('adjuntos', () => {
  const file = (name: string, kind: string) => new File(['x'], name, { type: kind })

  it('pega varios archivos; lo escrito mientras se guardan no se pierde ni los mueve', async () => {
    let done!: () => void
    const ready = new Promise<void>((resolve) => { done = resolve })
    const { editor, root } = create({ value: 'uno\ndos', saveAttachment: async ({ name }) => { await ready; return `media/${name}` } })
    editor.select(3)
    paste(root, {}, [file('foto.png', 'image/png'), file('doc.pdf', 'application/pdf')])
    editor.select(0)
    type(root, '>')
    done()
    await vi.waitFor(() => expect(editor.getValue()).toContain('doc.pdf'))
    expect(editor.getValue()).toBe('>uno![[media/foto.png]]\n[[media/doc.pdf]]\ndos')
    expect(editor.getSelection()).toEqual({ anchor: 1, head: 1 })
  })

  it('la app puede dar el Markdown ya hecho', async () => {
    const { editor, root } = create({ value: '', saveAttachment: async () => ({ markdown: '![foto](a%20b.png)' }) })
    editor.focus()
    paste(root, {}, [file('foto.png', 'image/png')])
    await vi.waitFor(() => expect(editor.getValue()).toBe('![foto](a%20b.png)'))
  })
})

describe('menús de la app', () => {
  it('renderMenu recibe los elementos con su id y el menú propio no se abre', async () => {
    const renderMenu = vi.fn(() => ({ close() {} }))
    const { editor } = create({ value: 'hola', renderMenu })
    editor.select(1)
    vi.spyOn(editor as unknown as { caretTarget(): object }, 'caretTarget').mockReturnValue({ rect: { left: 5, bottom: 9 } })
    expect(editor.runCommand('editor:set-heading')).toBe(true)
    await vi.waitFor(() => expect(renderMenu).toHaveBeenCalled())
    const [items] = renderMenu.mock.calls[0] as unknown as [Array<{ id: string; title: string; run(): void }>]
    expect(items.map(({ id }) => id)).toEqual(['heading1', 'heading2', 'heading3', 'heading4', 'heading5', 'heading6', 'noHeading'])
    items[1].run()
    expect(editor.getValue()).toBe('## hola')
    expect(document.querySelector('.veloxmd-context-menu')).toBeNull()
  })

  it('clic derecho en la cabecera de las propiedades', () => {
    const onPropertiesMenu = vi.fn()
    const { editor, root } = create({ value: '---\na: 1\n---\n\ntexto', onPropertiesMenu })
    editor.select(16)
    const heading = root.querySelector('.live-properties-heading')!
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    heading.dispatchEvent(event)
    expect(onPropertiesMenu).toHaveBeenCalledWith(event)
    expect(event.defaultPrevented).toBe(true)
    line(root, 4).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(onPropertiesMenu).toHaveBeenCalledTimes(1)
  })
})
