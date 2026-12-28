import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveEditorPlus } from '../src/editorPlus'
import { setFlatOffset } from '../src/cursor'
import type { EditorOptions } from '../src/editor'

// Escribir en una tabla como el texto que es (`tables: 'text'`) y lo que vale
// en los dos modos: ninguna edición pierde una celda ni rompe la tabla.
//
// En los textos de prueba `^` es el cursor; con dos, el ancla y el final de lo
// seleccionado (`^…^`) o, con `!` delante, al revés (`!…^`).

class CanvasMock {
  getContext() {
    return { font: '', measureText: (text: string) => ({ width: Array.from(String(text)).length * 10 }) }
  }
}

class ResizeObserverMock {
  observe() {}
  disconnect() {}
}

let editor: LiveEditorPlus
let root: HTMLElement
let container: HTMLElement

function create(options: EditorOptions & Record<string, unknown> = {}) {
  container = document.createElement('div')
  document.body.appendChild(container)
  editor = new LiveEditorPlus(container, { viewMode: 'hybrid', tables: 'text', ...options } as EditorOptions)
  root = container.querySelector<HTMLElement>('.live-editor')!
}

const settled = () => document.dispatchEvent(new Event('selectionchange'))

/** Abre un texto con el cursor donde está `^`. */
function open(marked: string) {
  const anchor = marked.indexOf('^')
  const second = marked.indexOf('^', anchor + 1)
  editor.setValue(marked.replaceAll('^', ''))
  if (anchor < 0) return
  editor.select(anchor, second < 0 ? anchor : second - 1)
  settled()
}

/** Lo mismo, con la selección hacia arriba: el cursor queda en el primer `^`. */
function openBackwards(marked: string) {
  const head = marked.indexOf('^')
  const anchor = marked.indexOf('^', head + 1) - 1
  editor.setValue(marked.replaceAll('^', ''))
  editor.select(anchor, head)
  settled()
}

/** El texto con el cursor marcado. */
function shown(): string {
  const { anchor, head } = editor.getSelection()
  const text = editor.getValue()
  const [from, to] = [Math.min(anchor, head), Math.max(anchor, head)]
  return from === to ? `${text.slice(0, from)}^${text.slice(from)}` : `${text.slice(0, from)}^${text.slice(from, to)}^${text.slice(to)}`
}

function press(key: string, init: KeyboardEventInit = {}, target: EventTarget = root) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  settled()
  return event
}

function input(inputType: string, data: string | null = null) {
  const event = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType, data })
  root.dispatchEvent(event)
  settled()
  return event
}

const type = (text: string) => { for (const letter of text) input('insertText', letter) }

function clipboard(kind: 'copy' | 'cut' | 'paste', data: Record<string, string> = {}, target: EventTarget = root) {
  const store = new Map(Object.entries(data))
  const event = new Event(kind, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: { files: [], items: [], types: [...store.keys()], getData: (format: string) => store.get(format) ?? '', setData: (format: string, value: string) => store.set(format, value) },
  })
  target.dispatchEvent(event)
  settled()
  return store
}

const paste = (text: string) => clipboard('paste', { 'text/plain': text })
const lineEl = (line: number) => root.querySelector<HTMLElement>(`[data-line="${line}"]`)!
const overlay = () => root.querySelector<HTMLTableElement>('.veloxmd-table-overlay')
const mouse = (target: EventTarget, kind: string, init: MouseEventInit = {}) =>
  target.dispatchEvent(new MouseEvent(kind, { bubbles: true, cancelable: true, button: 0, ...init }))

beforeEach(() => {
  vi.stubGlobal('OffscreenCanvas', CanvasMock)
  vi.stubGlobal('ResizeObserver', ResizeObserverMock)
})

afterEach(() => {
  editor?.destroy()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const TABLE = '| name | age |\n| --- | --- |\n| Ann | 30 |\n| Bob | 40 |'

describe('tables: "text" — la tabla se escribe como el texto que es', () => {
  beforeEach(() => create())

  it('entrar en una tabla no la reescribe ni mueve el cursor', () => {
    open(`Intro\n\n${TABLE.replace('Ann', 'An^n')}`)
    expect(shown()).toBe(`Intro\n\n${TABLE.replace('Ann', 'An^n')}`)
    expect(overlay()).toBeNull()
  })

  it('una letra solo cambia su celda', () => {
    open(TABLE.replace('Ann', 'Ann^'))
    type('a b')
    expect(shown()).toBe(TABLE.replace('Ann', 'Anna b^'))
  })

  it('las celdas de más se quedan como están', () => {
    const text = '| Flag | Means |\n| --- | --- |\n| -v | verbose^ | since 1.2 |'
    open(text)
    type('!')
    expect(shown()).toBe(text.replace('verbose^', 'verbose!^'))
  })

  it('se puede cambiar con el editor en marcha', () => {
    editor.setOptions({ tables: 'aligned' } as never)
    open(TABLE.replace('Ann', 'Ann^'))
    expect(editor.getValue()).not.toBe(TABLE)
    editor.setOptions({ tables: 'text' } as never)
    open(TABLE.replace('Ann', 'Ann^'))
    expect(shown()).toBe(TABLE.replace('Ann', 'Ann^'))
  })

  it('lo que otra pestaña escribe en la misma tabla entra sin mover el cursor', () => {
    open(TABLE.replace('Bob', 'Bob^'))
    editor.setText(TABLE.replace('30', '31, almost 32'), { keepSelection: true })
    settled()
    expect(shown()).toBe(TABLE.replace('30', '31, almost 32').replace('Bob', 'Bob^'))
    type('!')
    expect(shown()).toBe(TABLE.replace('30', '31, almost 32').replace('Bob', 'Bob!^'))
  })

  describe('teclas', () => {
    it('Tab va de celda en celda y al final añade una fila', () => {
      open(TABLE.replace('Bob', 'Bob^'))
      press('Tab')
      expect(shown()).toBe(TABLE.replace('40', '^40^'))
      press('Tab')
      expect(shown()).toBe(`${TABLE}\n| ^    |    |`)
      press('Tab', { shiftKey: true })
      expect(shown()).toBe(`${TABLE.replace('40', '^40^')}\n|     |    |`)
    })

    it('Tab escribe las celdas que le faltan a una fila corta', () => {
      open('| a | b | c |\n| --- | --- | --- |\n| one^ |')
      press('Tab')
      type('2')
      expect(editor.getValue()).toBe('| a | b | c |\n| --- | --- | --- |\n| one | 2    |')
    })

    it('Enter añade una fila debajo, y en una vacía al final sale de la tabla', () => {
      open(TABLE.replace('Bob', 'Bob^'))
      press('Enter')
      expect(shown()).toBe(`${TABLE}\n| ^    |    |`)
      press('Enter')
      expect(shown()).toBe(`${TABLE}\n\n^`)
    })

    it('Enter al final de una fila escrita a mano sigue en la línea de abajo', () => {
      open('| a | b |\n| --- | --- |\n| 1 | 2 |^')
      press('Enter')
      expect(shown()).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |\n^')
    })

    it('Inicio, Fin y las flechas no salen de las celdas', () => {
      open(TABLE.replace('Ann', 'Ann^'))
      press('Home')
      expect(shown()).toBe(TABLE.replace('Ann', '^Ann'))
      press('End')
      press('ArrowRight')
      expect(shown()).toBe(TABLE.replace('30', '^30'))
      press('ArrowUp')
      expect(shown()).toBe(TABLE.replace('age', '^age'))
      press('ArrowDown')
      press('ArrowLeft')
      expect(shown()).toBe(TABLE.replace('Ann', 'Ann^'))
    })

    it('hay salida de una tabla que ocupa toda la nota', () => {
      open(TABLE.replace('40', '40^'))
      press('ArrowDown')
      expect(shown()).toBe(`${TABLE}\n\n^`)
      open(TABLE.replace('name', '^name'))
      press('ArrowLeft')
      expect(shown()).toBe(`^\n\n${TABLE}`)
    })

    it('borrar en el borde de una celda no se lleva su barra', () => {
      open(TABLE.replace('30', '^30'))
      press('Backspace')
      expect(shown()).toBe(TABLE.replace('30', '^30'))
      open(TABLE.replace('30', '30^'))
      press('Delete')
      expect(shown()).toBe(TABLE.replace('30', '30^'))
    })

    it('borrar junto a la tabla no mete en ella el párrafo de al lado', () => {
      open(`${TABLE}\n^end`)
      press('Backspace')
      expect(shown()).toBe(`${TABLE}\n^end`)
      open(`${TABLE}\n^\nend`)
      press('Backspace')
      expect(shown()).toBe(`${TABLE.replace('40', '40^')}\nend`)
    })

    it('Alt+flechas mueve las filas entre las demás, nunca sobre el encabezado', () => {
      open(TABLE.replace('Bob', 'Bob^'))
      press('ArrowUp', { altKey: true })
      press('ArrowUp', { altKey: true })
      expect(editor.getValue()).toBe('| name | age |\n| --- | --- |\n| Bob | 40 |\n| Ann | 30 |')
      open(TABLE.replace('name', 'name^'))
      press('ArrowDown', { altKey: true })
      expect(editor.getValue()).toBe(TABLE)
    })

    it('Ctrl+Enter añade una fila debajo, y con Mayús encima', () => {
      open(TABLE.replace('Bob', 'Bob^'))
      press('Enter', { ctrlKey: true, shiftKey: true })
      expect(editor.getValue()).toBe(TABLE.replace('| Bob', '|     |    |\n| Bob'))
    })

    it('el teclado de un móvil, que no dice qué tecla es, hace lo mismo', () => {
      open(TABLE.replace('30', '^30'))
      input('deleteContentBackward')
      expect(shown()).toBe(TABLE.replace('30', '^30'))
      input('insertParagraph')
      expect(editor.getValue()).toBe(TABLE.replace('30 |', '30 |\n|     |    |'))
    })

    it('en solo lectura no hace nada', () => {
      open(TABLE.replace('Bob', 'Bob^'))
      editor.setOptions({ editable: false })
      press('Enter')
      press('Tab')
      expect(editor.getValue()).toBe(TABLE)
    })
  })

  it('el cursor que cae junto a las barras va a la celda más cercana', () => {
    open(`${TABLE}^`)
    root.dispatchEvent(new KeyboardEvent('keyup', { key: 'End', bubbles: true }))
    expect(shown()).toBe(TABLE.replace('40', '40^'))
  })

  it('una composición del móvil sobre varias celdas las vacía una a una antes de escribir', () => {
    open(TABLE.replace('Ann | 30', '^Ann | 30^'))
    root.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    expect(editor.getValue()).toBe(TABLE.replace('Ann | 30', ' | '))
  })

  it('al componer sobre la última palabra de una celda, el espacio de antes se queda', () => {
    editor.setOptions({ tables: 'aligned' })
    open(TABLE.replace('Ann', 'one ^word^'))
    root.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    expect(shown().split('\n')[2]).toMatch(/^\| one \^ +\|/)
  })

  it('el botón de tabla escribe una de Markdown, y no la junta con la de al lado', () => {
    open(`${TABLE}\n^`)
    editor.insertTable()
    expect(editor.getValue()).toBe(`${TABLE}\n\n|     |     |\n| --- | --- |\n|     |     |`)
  })

  it('una tabla pegada en un texto va en líneas propias, con el cursor en su última celda', () => {
    open('Before^ and after')
    paste('| Pen | 3 |\n| --- | --- |\n| Ink | 5 |')
    type('0')
    expect(shown()).toBe('Before\n\n| Pen | 3 |\n| --- | --- |\n| Ink | 50^ |\n\n and after')
  })

  it('una tabla pegada en un bloque de código es código', () => {
    open('```\na = b^\n```')
    paste('| a | b |\n| --- | --- |\n| 1 | 2 |')
    expect(shown()).toBe('```\na = b| a | b |\n| --- | --- |\n| 1 | 2 |^\n```')
  })

  it('una celda no ofrece bloques al escribir `/`', () => {
    open(TABLE.replace('Ann', 'Ann^'))
    type(' /h')
    expect(container.querySelector('.veloxmd-completion')).toBeNull()
    open(`${TABLE}\n\n^`)
    type('/h')
    expect(container.querySelector('.veloxmd-completion')).not.toBeNull()
  })

  it('una fila larga sigue debajo en vez de salirse', () => {
    expect(root.classList.contains('live-tables-text')).toBe(true)
    editor.setOptions({ tables: 'aligned' } as never)
    expect(root.classList.contains('live-tables-text')).toBe(false)
  })
})

/** El texto sin el alineado: un espacio a cada lado y guiones cortos. */
const tidy = (text = editor.getValue()) => text.split('\n')
  .map((line) => line.replace(/ +/g, ' ').replace(/\| ?:?-{2,}:? ?(?=\|)/g, '| --- ').replace(/\s+$/, '')).join('\n')

describe.each(['aligned', 'text'] as const)('tables: "%s" — nada pierde celdas', (tables) => {
  beforeEach(() => create({ tables }))

  const EXTRA = '| Flag | Means |\n| --- | --- |\n| -v | verbose | since 1.2 |\n| -q | quiet |'

  it('entrar en una tabla con celdas de más las conserva', () => {
    open(EXTRA.replace('-v', '-v^'))
    expect(tidy()).toBe(EXTRA)
  })

  it('lo que se escribe sobre lo elegido en una celda ocupa su sitio', () => {
    open(TABLE.replace('Ann', 'one ^word^ here'))
    type('X')
    expect(tidy()).toBe(TABLE.replace('Ann', 'one X here'))
    press('z', { ctrlKey: true })
    expect(tidy()).toBe(TABLE.replace('Ann', 'one word here'))
    open(TABLE.replace('Ann', 'one ^word^ here'))
    type('(')
    expect(tidy()).toBe(TABLE.replace('Ann', 'one (word) here'))
  })

  it('lo que se escribe sobre varias celdas las vacía y va en la primera', () => {
    open(TABLE.replace('Ann | 30', 'A^nn | 3^0'))
    type('x')
    expect(tidy()).toBe(TABLE.replace('Ann | 30', 'Ax | 0'))
  })

  it('una palabra que se compone no se toca hasta que está entera', () => {
    open(TABLE.replace('Ann', 'Ann^'))
    const row = lineEl(2)
    // Lo que hace el navegador: escribe por su cuenta, y avisa a cada paso.
    const step = (from: string, to: string) => {
      input('insertCompositionText', to)
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      const text = (walker.nextNode(), walker.currentNode) as Text
      const at = text.data.indexOf(`Ann${from}`) + 3
      text.data = `${text.data.slice(0, at)}${to}${text.data.slice(at + from.length)}`
      document.getSelection()!.collapse(text, at + to.length)
      root.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertCompositionText', data: to }))
    }
    root.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    step('', 'か')
    step('か', 'かく')
    // El Enter que elige una sugerencia es de ella, no de la tabla.
    press('Enter', { isComposing: true })
    step('かく', '書')
    root.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    expect(tidy()).toBe(TABLE.replace('Ann', 'Ann書'))
    editor.insert('!')
    expect(tidy()).toBe(TABLE.replace('Ann', 'Ann書!'))
    press('z', { ctrlKey: true })
    press('z', { ctrlKey: true })
    expect(tidy()).toBe(TABLE)
  })

  it('las acciones del menú conservan las celdas de más', () => {
    open(EXTRA.replace('-q', '-q^'))
    expect(editor.runTableAction('row-up')).toBe(true)
    expect(tidy()).toBe('| Flag | Means |\n| --- | --- |\n| -q | quiet |\n| -v | verbose | since 1.2 |')
    expect(editor.runTableAction('sort-desc')).toBe(true)
    expect(tidy()).toContain('since 1.2')
    expect(editor.runTableAction('col-before')).toBe(true)
    expect(tidy()).toContain('| | -v | verbose | since 1.2 |')
  })

  it('las acciones del menú conservan la sangría de una lista, con el cursor en su celda', () => {
    open('1. first\n\n   | a | b |\n   | --- | --- |\n   | one^ | two |')
    expect(editor.runTableAction('col-after')).toBe(true)
    expect(editor.getValue().split('\n').slice(2).every((line) => /^ {3}\|/.test(line))).toBe(true)
    const { head } = editor.getSelection()
    editor.edit([{ from: head, to: head, insert: 'new' }])
    expect(tidy()).toBe('1. first\n\n | a | | b |\n | --- | --- | --- |\n | one | new | two |')
  })

  it('el "+" y las asas conservan las celdas de más y la sangría', () => {
    open(`- item\n\n${EXTRA.replace(/^/gm, '  ')}\n\n^end`)
    mouse(overlay()!.querySelector('.veloxmd-table-add-row')!, 'mousedown')
    expect(tidy()).toBe(`- item\n\n${EXTRA.replace(/^/gm, ' ')}\n | | |\n\nend`)
    expect(editor.getValue().split('\n')[2]).toMatch(/^ {2}\|/)
  })

  it('reemplazar todo deja los guiones del separador', () => {
    open('a - b\n\n| x - y | b |\n| --- | --- |\n| c - d | - |\n\n^')
    editor.openSearch(true)
    const [find, replace] = container.querySelectorAll<HTMLInputElement>('.veloxmd-search-input')
    find.value = '-'
    find.dispatchEvent(new Event('input', { bubbles: true }))
    replace.value = '/'
    mouse(container.querySelector('.veloxmd-search-replace-all')!, 'mousedown')
    container.querySelector<HTMLElement>('.veloxmd-search-replace-all')!.click()
    expect(tidy()).toBe('a / b\n\n| x / y | b |\n| --- | --- |\n| c / d | / |\n\n')
  })

  it('un enlace sobre dos celdas no las junta', () => {
    open(TABLE.replace('Ann | 30', '^Ann | 30^'))
    const before = tidy()
    editor.runCommand('editor:insert-link')
    expect(tidy()).toBe(before)
  })

  it('la negrita va a cada celda, y se quita de todas', () => {
    open(TABLE.replace('Ann | 30', '^Ann | 30^'))
    editor.toggleInline('**', '**', 'bold')
    expect(tidy()).toBe(TABLE.replace('Ann | 30', '**Ann** | **30**'))
    editor.toggleInline('**', '**', 'bold')
    expect(tidy()).toBe(TABLE)
  })

  it('la barra escapada `\\|` se borra entera', () => {
    open('| a | b |\n| --- | --- |\n| one\\|^two | 30 |')
    const { head } = editor.getSelection()
    editor.edit([{ from: head - 1, to: head, insert: '' }])
    expect(tidy()).toBe('| a | b |\n| --- | --- |\n| onetwo | 30 |')
  })

  it('una imagen pegada en una celda deja sus datos al final de la nota', () => {
    for (const length of [400, 40]) {
      const data = `data:image/png;base64,${'A'.repeat(length)}`
      open(`${TABLE.replace('Ann', 'Ann^')}\n\nend`)
      paste(`![][photo]\n\n[photo]: ${data}`)
      expect(tidy()).toBe(`${TABLE.replace('Ann', 'Ann![][photo]')}\n\nend\n\n[photo]: ${data}`)
    }
  })

  it('una imagen con sus datos dentro de la celda no cuelga la tabla', () => {
    const data = `data:image/png;base64,${'A'.repeat(400)}`
    open(TABLE.replace('Ann', `![](${data})`).replace('30', '30^'))
    editor.insert('1')
    expect(tidy()).toBe(TABLE.replace('Ann', `![](${data})`).replace('30', '301'))
  })

  it('un salto de línea o una barra que se pegan no parten la fila', () => {
    open(TABLE.replace('Ann', 'Ann^'))
    editor.insert(' x | y\nz')
    expect(tidy()).toBe(TABLE.replace('Ann', 'Ann x \\| y z'))
  })

  it('borrar sobre varias celdas deja sus barras', () => {
    open(TABLE.replace('age |\n| --- | --- |\n| Ann', '^age |\n| --- | --- |\n| Ann^'))
    const { anchor, head } = editor.getSelection()
    editor.edit([{ from: Math.min(anchor, head), to: Math.max(anchor, head), insert: '' }])
    expect(tidy()).toBe('| name | |\n| --- | --- |\n| | 30 |\n| Bob | 40 |')
  })

  it('un encabezado o una lista no caben en una celda', () => {
    open(`Intro\n\n${TABLE.replace('Ann', 'Ann^')}\n\nend`)
    const before = tidy()
    editor.toggleBlock('# ')
    editor.toggleBlock('- ')
    editor.runCommand('editor:insert-codeblock')
    editor.runCommand('editor:insert-horizontal-rule')
    expect(tidy()).toBe(before)
    editor.select(0, editor.getValue().length)
    settled()
    editor.toggleBlock('## ')
    expect(tidy()).toBe(before.replace('Intro', '## Intro').replace('end', '## end'))
  })
})

describe('varios cursores en una tabla', () => {
  beforeEach(() => create())

  it('cada uno escribe en su celda también si la tabla se alinea', () => {
    editor.setOptions({ tables: 'aligned' })
    open(TABLE.replace('name', 'n^ame'))
    for (let i = 0; i < 3; i++) press('ArrowDown', { ctrlKey: true, altKey: true })
    type('xy')
    expect(tidy()).toBe('| nxyame | age |\n| --- | --- |\n| Axynn | 30 |\n| Bxyob | 40 |')
  })

  it('cada uno escribe y pega en su celda, y ninguno entre los guiones', () => {
    open(TABLE.replace('name', 'n^ame'))
    for (let i = 0; i < 3; i++) press('ArrowDown', { ctrlKey: true, altKey: true })
    type('xy')
    expect(editor.getValue()).toBe('| nxyame | age |\n| --- | --- |\n| Axynn | 30 |\n| Bxyob | 40 |')
    paste('p|q')
    type('!')
    expect(editor.getValue()).toBe('| nxyp\\|q!ame | age |\n| --- | --- |\n| Axyp\\|q!nn | 30 |\n| Bxyp\\|q!ob | 40 |')
    press('Backspace')
    expect(editor.getValue()).toBe('| nxyp\\|qame | age |\n| --- | --- |\n| Axyp\\|qnn | 30 |\n| Bxyp\\|qob | 40 |')
  })
})

describe('los botones de bloque', () => {
  const button = (action: string) => container.querySelector<HTMLElement>(`.veloxmd-toolbar [data-action="${action}"]`)!

  it.each(['aligned', 'text'])('se apagan dentro de una celda (%s)', (tables) => {
    create({ tables, toolbar: true })
    open(`Intro\n\n${TABLE.replace('Ann', 'Ann^')}`)
    for (const action of ['heading', 'heading-2', 'ul', 'ol', 'task', 'blockquote', 'code-block', 'details', 'hr']) {
      expect(button(action).getAttribute('aria-disabled'), action).toBe('true')
    }
    for (const action of ['bold', 'link', 'table', 'undo']) expect(button(action).getAttribute('aria-disabled'), action).toBeNull()
    const before = editor.getValue()
    expect(mouse(button('ul'), 'mousedown')).toBe(false)
    expect(editor.getValue()).toBe(before)
    editor.select(0)
    settled()
    expect(button('ul').getAttribute('aria-disabled')).toBeNull()
    mouse(button('ul'), 'mousedown')
    expect(editor.getValue()).toMatch(/^- Intro/)
  })
})

describe('celdas elegidas de una tabla dibujada', () => {
  const cell = (index: number) => overlay()!.querySelectorAll<HTMLElement>('td')[index]
  const sink = () => root.querySelector<HTMLTextAreaElement>('.veloxmd-table-sink')!
  const chosen = () => [...root.querySelectorAll('.veloxmd-table-cell-selected')].map((el) => el.textContent)

  function choose(from: number, to: number) {
    const over = vi.fn(() => cell(to))
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: over })
    mouse(cell(from), 'mousedown')
    mouse(window, 'mousemove', { clientX: 5, clientY: 5 })
    mouse(window, 'mouseup')
    // El foco va al campo de la tabla y el navegador mueve allí la selección.
    getSelection()!.removeAllRanges()
    const range = document.createRange()
    range.selectNode(sink())
    getSelection()!.addRange(range)
    settled()
  }

  it.each(['aligned', 'text'])('siguen elegidas cuando el foco va al campo que las atiende (%s)', (tables) => {
    create({ tables })
    open(`^Intro\n\n${TABLE}\n\nend`)
    choose(0, 1)
    expect(overlay()).not.toBeNull()
    expect(chosen()).toEqual(['Ann', '30'])
  })

  it.each(['aligned', 'text'])('se deshace con Ctrl+Z (%s)', (tables) => {
    create({ tables })
    const text = `Intro\n\n${TABLE}\n\nend`
    open(`^${text}`)
    choose(0, 2)
    press('Delete', {}, sink())
    expect(editor.getValue()).not.toBe(text)
    if (tables === 'aligned') press('z', { ctrlKey: true }, sink())
    else press('z', { ctrlKey: true })
    expect(tidy()).toBe(text)
  })

  it.each(['aligned', 'text'])('una letra las sustituye: quedan vacías y el cursor en la primera (%s)', async (tables) => {
    create({ tables })
    open(`^Intro\n\n${TABLE}\n\nend`)
    choose(0, 1)
    const event = press('E', {}, sink())
    await Promise.resolve()
    expect(event.defaultPrevented).toBe(false)
    expect(editor.getValue().split('\n')[4].replace(/ +/g, ' ')).toBe('| | |')
    expect(document.activeElement).toBe(root)
    expect(shown().split('\n')[4]).toMatch(/^\| *\^ *\| +\|$/)
  })

  it.each(['aligned', 'text'])('una imagen que se pega en ellas deja sus datos al final de la nota (%s)', (tables) => {
    create({ tables })
    open(`^Intro\n\n${TABLE}\n\nend`)
    choose(0, 1)
    const data = `data:image/png;base64,${'A'.repeat(400)}`
    clipboard('paste', { 'text/plain': `![][photo]\n\n[photo]: ${data}` }, sink())
    expect(tidy()).toBe(`Intro\n\n${TABLE.replace('Ann', '![][photo]')}\n\nend\n\n[photo]: ${data}`)
  })

  it('en modo texto borrar y cortar solo vacían las celdas, sin tocar lo demás', () => {
    create()
    const text = 'Intro\n\n| a | b |\n| --- | --- |\n| Ann | 30 | extra |\n| Bob | 40 |\n\nend'
    open(`^${text}`)
    choose(0, 1)
    press('Delete', {}, sink())
    expect(editor.getValue()).toBe(text.replace('Ann | 30', ' | '))
    editor.undo()
    open(`^${text}`)
    choose(0, 1)
    const store = clipboard('cut', {}, sink())
    expect(store.get('text/plain')).toContain('Ann')
    expect(editor.getValue()).toBe(text.replace('Ann | 30', ' | '))
  })
})

describe('seleccionar hacia arriba desde una tabla', () => {
  it.each(['aligned', 'text'])('deja abierta la tabla donde acaba la selección (%s)', (tables) => {
    create({ tables })
    openBackwards(`^Intro\n\n${TABLE.replace('Bob', 'Bob^')}\n\nend`)
    expect(overlay()).toBeNull()
    expect(lineEl(5).style.display).toBe('')
    const { anchor } = editor.getSelection()
    expect(editor.getValue().slice(0, anchor)).toMatch(/Bob$/)
    editor.select(0)
    settled()
    expect(overlay()).not.toBeNull()
  })
})

describe('pegar con formato donde la nota no es Markdown', () => {
  const html = { 'text/html': '<p>let <b>a</b> = 1</p><p>b</p>', 'text/plain': 'let a = 1\nb' }

  it('en un bloque de código entra el texto, sin marcas', () => {
    create()
    open('```js\n^\n```')
    clipboard('paste', html)
    expect(editor.getValue()).toBe('```js\nlet a = 1\nb\n```')
  })

  it('en un código citado, cada línea lleva su marca', () => {
    create()
    open('> ```js\n> ^\n> ```')
    clipboard('paste', html)
    expect(editor.getValue()).toBe('> ```js\n> let a = 1\n> b\n> ```')
  })

  it('en un párrafo, con sus marcas', () => {
    create()
    open('^')
    clipboard('paste', html)
    expect(editor.getValue()).toBe('let **a** = 1\n\nb')
  })
})

describe('repintar sin el foco', () => {
  it('no deja el cursor donde lo pone el navegador: la app sigue viendo el de antes', () => {
    create()
    open('uno\n\ndos^')
    const field = document.createElement('input')
    document.body.appendChild(field)
    field.focus()
    editor.setText('cero\n\nuno\n\ndos', { keepSelection: true })
    expect(root.contains(getSelection()!.anchorNode)).toBe(false)
  })
})

describe('el cursor en una línea vacía', () => {
  it('va delante del `<br>`, donde el teclado de un móvil escribe la letra una vez', () => {
    const line = document.createElement('div')
    line.appendChild(document.createElement('br'))
    expect(setFlatOffset(line, 0)).toEqual({ node: line, offset: 0 })
  })
})
