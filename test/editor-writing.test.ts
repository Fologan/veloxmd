// Escribir de verdad en el editor: listas, código, varios cursores, pegado y
// dónde queda el cursor. `¦` es el cursor; con varios, el primero es el principal.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveEditorPlus } from '../src/editorPlus'

const editors: LiveEditorPlus[] = []

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

function open(marked: string, options: ConstructorParameters<typeof LiveEditorPlus>[1] = {}) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const parts = marked.split('¦')
  const editor = new LiveEditorPlus(container, { ...options, value: parts.join('') })
  editors.push(editor)
  const root = container.querySelector<HTMLElement>('.live-editor')!
  const carets = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('').length)
  editor.select(carets[0])
  // Los demás se ponen como con Alt+clic.
  Object.assign(editor, { extraCursors: carets.slice(1) })
  const key = (name: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init })
    root.dispatchEvent(event)
    return event
  }
  const type = (text: string) => {
    for (const data of text) {
      if (data === '\n') key('Enter')
      else root.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data, bubbles: true, cancelable: true }))
    }
  }
  const paste = (data: Record<string, string>) => {
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: { getData: (kind: string) => data[kind] ?? '', files: [], items: [], types: Object.keys(data) } })
    root.dispatchEvent(event)
  }
  return { editor, root, key, type, paste, text: () => editor.getValue() }
}

describe('Tab en listas numeradas', () => {
  it('anida bajo el de arriba y renumera; Mayús+Tab lo deshace', () => {
    const { key, type, text } = open('1. one\n2. two¦\n3. three')
    key('Tab')
    expect(text()).toBe('1. one\n   1. two\n2. three')
    key('Tab', { shiftKey: true })
    expect(text()).toBe('1. one\n2. two\n3. three')
    type('!')
    expect(text()).toBe('1. one\n2. two!\n3. three')
  })

  it('sin listas inteligentes sangra igual, pero no toca los números', () => {
    const { key, text } = open('1. one\n2. two¦\n3. three', { smartLists: false })
    key('Tab')
    expect(text()).toBe('1. one\n   2. two\n3. three')
  })

  it('es un solo paso de deshacer', () => {
    const { editor, key, text } = open('1. one\n2. two¦\n3. three')
    key('Tab')
    editor.undo()
    expect(text()).toBe('1. one\n2. two\n3. three')
  })

  it('con varios elementos seleccionados se mueven juntos', () => {
    const { editor, key, text } = open('¦1. one\n2. two\n3. three\n4. four')
    editor.select(8, 21)
    key('Tab')
    expect(text()).toBe('1. one\n   1. two\n   2. three\n2. four')
    key('Tab', { shiftKey: true })
    expect(text()).toBe('1. one\n2. two\n3. three\n4. four')
  })
})

describe('Tab en una lista dentro de una cita', () => {
  it('sangra tras el `>`', () => {
    const { key, type, text } = open('> - a\n> - b¦')
    key('Tab')
    expect(text()).toBe('> - a\n>   - b')
    type('!')
    expect(text()).toBe('> - a\n>   - b!')
    key('Tab', { shiftKey: true })
    expect(text()).toBe('> - a\n> - b!')
  })
})

describe('llaves en un bloque de código', () => {
  it('la que se cerró sola no se repite', () => {
    const { type, text } = open('```js\n¦\n```')
    type('f() {\nx;\n}')
    expect(text()).toBe('```js\nf() {\nx;\n}\n```')
  })

  it('tampoco dentro de una cita', () => {
    const { type, text } = open('> ```js\n> ¦\n> ```')
    type('f() {\nx;\n}')
    expect(text()).toBe('> ```js\n> f() {\n> x;\n> }\n> ```')
  })
})

describe('varios cursores', () => {
  it('Ctrl+B actúa en todos y lo que se escribe después también', () => {
    const { editor, key, type, text } = open('uno¦\ndos¦\n¦')
    key('b', { ctrlKey: true })
    expect(text()).toBe('**uno**\n**dos**\n****')
    type('x')
    expect(text()).toBe('**x**\n**x**\n**x**')
    editor.undo()
    editor.undo()
    expect(text()).toBe('uno\ndos\n')
  })

  it('dos cursores en la misma palabra la marcan una vez', () => {
    const { key, type, text } = open('u¦n¦o dos')
    key('b', { ctrlKey: true })
    expect(text()).toBe('**uno** dos')
    type('x')
    expect(text()).toBe('**x** dos')
  })

  it('si alguna ya es negrita, se ponen las que faltan; si lo son todas, se quitan', () => {
    const { key, text } = open('**un¦o**\ndo¦s')
    key('b', { ctrlKey: true })
    expect(text()).toBe('**uno**\n**dos**')
    key('b', { ctrlKey: true })
    expect(text()).toBe('uno\ndos')
  })

  it('el texto compuesto llega a todos, en un paso de deshacer', () => {
    const { editor, root, type, text } = open('a¦\nb¦\nc')
    root.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    const node = root.querySelector('[data-line="0"]')!.firstChild!.firstChild ?? root.querySelector('[data-line="0"]')!.firstChild!
    node.textContent = 'aかな'
    getSelection()!.setBaseAndExtent(node, 3, node, 3)
    root.dispatchEvent(new Event('compositionend', { bubbles: true }))
    expect(text()).toBe('aかな\nbかな\nc')
    type('!')
    expect(text()).toBe('aかな!\nbかな!\nc')
    editor.undo()
    editor.undo()
    expect(text()).toBe('a\nb\nc')
  })

  it('mientras se compone, las flechas y Escape no se llevan los cursores', () => {
    const { root, key, type, text } = open('a¦\nb¦')
    root.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    for (const name of ['ArrowDown', 'ArrowRight', 'Escape']) key(name, { isComposing: true })
    root.dispatchEvent(new Event('compositionend', { bubbles: true }))
    type('!')
    expect(text()).toBe('a!\nb!')
  })

  it('Enter continúa la lista de cada uno', () => {
    const { type, text } = open('- a¦\n- b¦\n\n1. c¦\n2. d\n\ntexto¦')
    type('\n')
    expect(text()).toBe('- a\n- \n- b\n- \n\n1. c\n2. \n3. d\n\ntexto\n')
    type('x')
    expect(text()).toBe('- a\n- x\n- b\n- x\n\n1. c\n2. x\n3. d\n\ntexto\nx')
  })

  it('Enter renumera una lista con dos cursores', () => {
    const { type, text } = open('1. a¦\n2. b¦\n3. c')
    type('\nx')
    expect(text()).toBe('1. a\n2. x\n3. b\n4. x\n5. c')
  })
})

describe('pegar una lista', () => {
  it('en un elemento anidado vacío queda entera en su nivel', () => {
    const { paste, type, text } = open('- a\n  - ¦')
    paste({ 'text/plain': '- x\n  - sub\n- y' })
    expect(text()).toBe('- a\n  - x\n    - sub\n  - y')
    type('!')
    expect(text()).toBe('- a\n  - x\n    - sub\n  - y!')
  })

  it('en una lista numerada sigue su cuenta', () => {
    const { paste, text } = open('1. a\n   1. b\n   2. ¦\n2. c')
    paste({ 'text/plain': '1. x\n2. y' })
    expect(text()).toBe('1. a\n   1. b\n   2. x\n   3. y\n2. c')
  })
})

describe('pegar HTML donde no hay Markdown', () => {
  const html = { 'text/html': '<p>a <b>b</b></p><pre><code>c</code></pre>', 'text/plain': 'a b\r\nc' }

  it('en un bloque de código entra el texto', () => {
    const { paste, text } = open('```\n¦\n```')
    paste(html)
    expect(text()).toBe('```\na b\nc\n```')
  })

  it('en las propiedades, también', () => {
    const { paste, text } = open('---\ntitle: ¦\n---\n')
    paste({ ...html, 'text/plain': 'a b' })
    expect(text()).toBe('---\ntitle: a b\n---\n')
  })

  it('en el código de una cita, cada línea con su `>`', () => {
    const { paste, type, text } = open('> ```\n> ¦\n> ```')
    paste(html)
    type('!')
    expect(text()).toBe('> ```\n> a b\n> c!\n> ```')
  })

  it('lo copiado de la misma cita no repite el `>`, y con varios cursores cada uno lleva el suyo', () => {
    const { paste, text } = open('> ```\n> a\n> b\n> ¦\n> ```')
    paste({ 'text/plain': 'a\n> b' })
    expect(text()).toBe('> ```\n> a\n> b\n> a\n> b\n> ```')
    const other = open('```\n¦\n```\n\n> ```\n> ¦\n> ```')
    other.paste({ 'text/plain': 'x\ny\nz' })
    expect(other.text()).toBe('```\nx\ny\nz\n```\n\n> ```\n> x\n> y\n> z\n> ```')
  })

  it('una dirección sobre código no es un enlace, ni una lista pierde su marcador', () => {
    const { editor, paste, text } = open('```\nuno ¦\n- \n```')
    editor.select(4, 7)
    paste({ 'text/plain': 'https://a.es' })
    expect(text()).toBe('```\nhttps://a.es \n- \n```')
    editor.select(20)
    paste({ 'text/plain': '- x' })
    expect(text()).toBe('```\nhttps://a.es \n- - x\n```')
  })

  it('fuera del código se convierte, como siempre', () => {
    const { paste, text } = open('¦\n\n```\n```')
    paste({ 'text/html': '<p>a <b>b</b></p>', 'text/plain': 'a b' })
    expect(text()).toBe('a **b**\n\n```\n```')
  })
})

describe('cambiar de vista sin el foco', () => {
  it('al volver, el cursor sigue donde estaba', () => {
    const { editor, root, type, text } = open('uno\ndos¦\ntres')
    const other = document.body.appendChild(document.createElement('button'))
    other.focus()
    // Un navegador, al quitar las líneas, deja la selección al principio del texto; happy-dom, no.
    const { set } = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!
    Object.defineProperty(root, 'innerHTML', {
      set(html: string) {
        set!.call(root, html)
        getSelection()!.collapse(root, 0)
      },
    })
    editor.setViewMode('hybrid')
    document.dispatchEvent(new Event('selectionchange'))
    expect(editor.getSelection()).toEqual({ anchor: 7, head: 7 })
    root.focus()
    type('!')
    expect(text()).toBe('uno\ndos!\ntres')
  })
})
