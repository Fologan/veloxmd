import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  codeLines,
  CompletionController,
  detectCompletion,
  documentHeadings,
  documentTags,
  footnoteDefinitions,
  fuzzyFilter,
  fuzzyScore,
  inCodeBlock,
  inInlineCode,
  documentAliases,
  documentBlocks,
  newBlockId,
  nextFootnoteId,
  slashItems,
  type CompletionHost,
  type CompletionSource,
  type SlashContext,
} from '../src/features/completion'

/** Contexto con el cursor donde está el último `|` del texto. */
const at = (marked: string, inCode?: boolean) => {
  const column = marked.lastIndexOf('|')
  const text = marked.slice(0, column) + marked.slice(column + 1)
  return detectCompletion(text, column, { inCode })
}

describe('detectCompletion — enlaces', () => {
  it('[[ abre notas con from tras los corchetes', () => {
    expect(at('ver [[No|')).toEqual({ kind: 'note', from: 6, to: 8, query: 'No', embed: false, suffix: ']]' })
    expect(at('[[|')).toMatchObject({ kind: 'note', from: 2, to: 2, query: '' })
  })

  it('![[ marca incrustado', () => {
    expect(at('![[img|')).toMatchObject({ kind: 'note', embed: true, query: 'img' })
  })

  it('si ya hay ]] los incluye en el rango y sigue añadiéndolos', () => {
    expect(at('[[No|]] y')).toMatchObject({ from: 2, to: 6, suffix: ']]' })
    expect(at('[[No|ta]] y')).toMatchObject({ from: 2, to: 8, query: 'No', suffix: ']]' })
  })

  it('si sigue un |alias, sustituye solo el destino y no añade ]]', () => {
    expect(detectCompletion('[[Nota|alias]]', 4)).toMatchObject({ kind: 'note', from: 2, to: 6, suffix: '' })
  })

  it('[[nota# abre encabezados de esa nota', () => {
    expect(at('[[Mi nota#Intro|')).toEqual({
      kind: 'heading', from: 10, to: 15, query: 'Intro', note: 'Mi nota', embed: false, suffix: ']]',
    })
  })

  it('[[# son encabezados del propio documento', () => {
    expect(at('[[#|')).toMatchObject({ kind: 'heading', note: '', query: '', from: 3 })
  })

  it('[[## y [[^^ buscan en toda la bóveda y sustituyen desde los signos', () => {
    expect(at('[[##tit|')).toEqual({ kind: 'heading', from: 2, to: 7, query: 'tit', note: '', everywhere: true, embed: false, suffix: ']]' })
    expect(at('![[^^bl|]]')).toMatchObject({ kind: 'block', from: 3, to: 9, query: 'bl', everywhere: true, embed: true })
  })

  it('== recién abierto ofrece colores', () => {
    expect(at('ver ==|')).toEqual({ kind: 'color', from: 6, to: 6, query: '' })
    expect(at('ver ==|==')).toMatchObject({ kind: 'color', from: 6 })
    expect(at('==ya hecho==|')).toBeNull()
    expect(at('===|')).toBeNull()
    expect(at('==|texto==')).toBeNull()
    expect(at('a ==|', true)).toBeNull()
  })

  it('no dispara con ^ tras un encabezado', () => {
    expect(at('[[Nota#Intro^x|')).toBeNull()
  })

  it('tras | abre alias con la nota del enlace', () => {
    expect(at('[[Nota|al|')).toEqual({ kind: 'alias', from: 7, to: 9, query: 'al', note: 'Nota', target: 'Nota', suffix: ']]' })
    expect(at('[[Nota|al #tag|')).toMatchObject({ kind: 'alias', query: 'al #tag' })
    expect(at('[[Nota#Sec||')).toMatchObject({ kind: 'alias', note: 'Nota', target: 'Nota#Sec', query: '' })
    expect(at('[[#Sec||')).toMatchObject({ kind: 'alias', note: '' })
  })

  it('alias con ]] ya escritos los incluye en el rango', () => {
    expect(at('[[Nota|a|b]] y')).toMatchObject({ kind: 'alias', from: 7, to: 11, query: 'a' })
  })

  it('[[nota^ y [[nota#^ abren bloques; [[^ y [[#^ los del documento', () => {
    expect(at('[[Nota^bl|')).toEqual({ kind: 'block', from: 2, to: 9, query: 'bl', note: 'Nota', embed: false, suffix: ']]' })
    expect(at('[[Nota#^bl|')).toMatchObject({ kind: 'block', from: 2, note: 'Nota', query: 'bl' })
    expect(at('[[^|')).toMatchObject({ kind: 'block', note: '', query: '' })
    expect(at('![[#^x|]]')).toMatchObject({ kind: 'block', note: '', query: 'x', embed: true, to: 8 })
  })

  it('un enlace cerrado antes del cursor no cuenta', () => {
    expect(at('[[Nota]] y |')).toBeNull()
  })
})

describe('detectCompletion — notas al pie', () => {
  it('[^ abre notas al pie', () => {
    expect(at('texto[^|')).toEqual({ kind: 'footnote', from: 7, to: 7, query: '', suffix: ']' })
    expect(at('texto[^ab|')).toMatchObject({ query: 'ab', from: 7, to: 9 })
  })

  it('incluye el ] existente en el rango', () => {
    expect(at('texto[^a|b] más')).toMatchObject({ from: 7, to: 10, query: 'a' })
  })

  it('no confunde [[^ ni ][^', () => {
    expect(at('x][^|')).toBeNull()
  })
})

describe('detectCompletion — comandos /', () => {
  it('al inicio de línea', () => {
    expect(at('/|')).toEqual({ kind: 'slash', from: 0, to: 1, query: '', atLineStart: true })
    expect(at('  /tab|')).toMatchObject({ kind: 'slash', from: 2, query: 'tab', atLineStart: true })
  })

  it('tras un espacio, no al inicio', () => {
    expect(at('hola /h1|')).toMatchObject({ kind: 'slash', from: 5, query: 'h1', atLineStart: false })
  })

  it('no en rutas ni URLs', () => {
    expect(at('carpeta/sub|')).toBeNull()
    expect(at('https://x.com/a|')).toBeNull()
    expect(at('/a/b|')).toBeNull()
  })

  it('un espacio tras la consulta cierra el contexto', () => {
    expect(at('/h1 |')).toBeNull()
  })
})

describe('detectCompletion — etiquetas', () => {
  it('#etiqueta tras espacio, paréntesis o al inicio', () => {
    expect(at('hola #pro|')).toEqual({ kind: 'tag', from: 6, to: 9, query: 'pro' })
    expect(at('(#pro|')).toMatchObject({ kind: 'tag', query: 'pro' })
    expect(at('#pro|')).toMatchObject({ kind: 'tag', from: 1 })
  })

  it('admite etiquetas anidadas y con acentos', () => {
    expect(at('#área/sub|')).toMatchObject({ query: 'área/sub' })
  })

  it('el resto de la etiqueta tras el cursor entra en el rango', () => {
    expect(at('#pr|oyecto y')).toMatchObject({ from: 1, to: 9, query: 'pr' })
  })

  it('no con # solo (encabezado), ni pegado a una palabra', () => {
    expect(at('#|')).toBeNull()
    expect(at('# Tit|')).toBeNull()
    expect(at('hola#tag|')).toBeNull()
    expect(at('color #ff.|')).toBeNull()
  })
})

describe('detectCompletion — código', () => {
  it('no dispara dentro de código en línea', () => {
    expect(at('usa `[[x|`')).toBeNull()
    expect(at('`#tag|`')).toBeNull()
    expect(at('``a ` /x|``')).toBeNull()
  })

  it('un tramo abierto sin cerrar cuenta como código', () => {
    expect(at('`[[nota|')).toBeNull()
  })

  it('sí dispara después de un tramo de código cerrado', () => {
    expect(at('`code` [[no|')).toMatchObject({ kind: 'note', query: 'no' })
  })

  it('una comilla escapada no abre código', () => {
    expect(at('\\` #tag|')).toMatchObject({ kind: 'tag' })
  })

  it('inCode lo apaga todo', () => {
    expect(at('[[nota|', true)).toBeNull()
  })

  it('inInlineCode', () => {
    expect(inInlineCode('a `b` c', 3)).toBe(true)
    expect(inInlineCode('a `b` c', 5)).toBe(false)
    expect(inInlineCode('a `b` c', 2)).toBe(false)
  })
})

describe('bloques de código', () => {
  const lines = ['---', 'tags: x', '---', 'texto', '```js', '#no', '```', '$$', 'x^2', '$$', '$$a$$', 'fin', '~~~~', '~~~', 'dentro', '~~~~']

  it('marca frontmatter, vallas y fórmulas', () => {
    expect([...codeLines(lines)].sort((a, b) => a - b)).toEqual([0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 12, 13, 14, 15])
  })

  it('una valla más corta no cierra', () => {
    expect(inCodeBlock(lines, 14)).toBe(true)
    expect(inCodeBlock(lines, 11)).toBe(false)
    expect(inCodeBlock(lines, 3)).toBe(false)
  })
})

describe('lo que se saca del documento', () => {
  const lines = [
    '# Uno',
    'texto #tag1 y `#nocode` (#tag2) #123',
    '```',
    '## No',
    '#dentro',
    '```',
    '### Tres ###',
    '#tag1 repetida',
    '[^a]: Primera nota',
    '[^b]:',
    '[^a]: repetida',
    'ref [^7] y [^2]',
  ]

  it('encabezados fuera de código', () => {
    expect(documentHeadings(lines)).toEqual([{ text: 'Uno', level: 1 }, { text: 'Tres', level: 3 }])
  })

  it('etiquetas sin código, sin números y sin repetir', () => {
    expect(documentTags(lines)).toEqual(['tag1', 'tag2'])
  })

  it('definiciones de notas al pie', () => {
    expect(footnoteDefinitions(lines)).toEqual([{ id: 'a', text: 'Primera nota' }, { id: 'b', text: '' }])
  })

  it('siguiente id numérico libre', () => {
    expect(nextFootnoteId(lines)).toBe('8')
    expect(nextFootnoteId([])).toBe('1')
  })
})

describe('filtrado difuso', () => {
  it('prefijo > inicio de palabra > subcadena > subsecuencia', () => {
    const p = fuzzyScore('Tabla', 'ta')!
    const w = fuzzyScore('Mi tarea', 'ta')!
    const s = fuzzyScore('Cita', 'ta')!
    const q = fuzzyScore('Título alto', 'ta')!
    expect(p).toBeGreaterThan(w)
    expect(w).toBeGreaterThan(s)
    expect(s).toBeGreaterThan(q)
  })

  it('ignora mayúsculas y tildes', () => {
    expect(fuzzyScore('Fórmula', 'FORM')).not.toBeNull()
    expect(fuzzyScore('formula', 'fórm')).not.toBeNull()
  })

  it('null si no es subsecuencia', () => {
    expect(fuzzyScore('abc', 'acb')).toBeNull()
  })

  it('ordena, respeta el orden a igualdad y limita', () => {
    const items = Array.from({ length: 30 }, (_, i) => `nota ${i}`)
    expect(fuzzyFilter(items, '', (x) => x)).toHaveLength(20)
    expect(fuzzyFilter(['xab', 'ab', 'zzz', 'a-b'], 'ab', (x) => x)).toEqual(['ab', 'xab', 'a-b'])
  })
})

describe('comandos /', () => {
  const slash = (query: string, atLineStart = true): SlashContext => ({ kind: 'slash', from: 0, to: query.length + 1, query, atLineStart })

  it('sin consulta, todos los comandos', () => {
    const labels = slashItems(slash(''), [''], 0).map((item) => item.label)
    expect(labels).toEqual([
      'Heading 1', 'Heading 2', 'Heading 3', 'Bulleted list', 'Numbered list', 'Task', 'Quote',
      'Code block', 'Table', 'Divider', 'Callout', 'Footnote', 'Formula',
    ])
  })

  it('filtra por etiqueta y palabras clave', () => {
    expect(slashItems(slash('h2'), [''], 0)[0]).toMatchObject({ label: 'Heading 2', apply: '## ' })
    expect(slashItems(slash('tabla'), [''], 0)[0].label).toBe('Table')
  })

  it('bloque de código y fórmula dejan el cursor dentro', () => {
    expect(slashItems(slash('code'), [''], 0)[0]).toMatchObject({ apply: '```\n\n```', cursor: 3 })
    expect(slashItems(slash('formula'), [''], 0)[0]).toMatchObject({ apply: '$$\n\n$$', cursor: 3 })
  })

  it('a mitad de línea, los de bloque empiezan en línea nueva y los en línea no', () => {
    const items = slashItems(slash('', false), ['hola /'], 0)
    expect(items.find((item) => item.label === 'Quote')!.apply).toBe('\n> ')
    expect(items.find((item) => item.label === 'Code block')!).toMatchObject({ apply: '\n```\n\n```', cursor: 4 })
    expect(items.find((item) => item.label === 'Footnote')!.apply).toBe('[^1]')
  })

  it('el separador deja línea en blanco si la anterior tiene texto', () => {
    const find = (lines: string[], line: number) => slashItems(slash('divider'), lines, line)[0].apply
    expect(find(['texto', '/divider'], 1)).toBe('\n---\n')
    expect(find(['', '/divider'], 1)).toBe('---\n')
  })

  it('etiquetas configurables', () => {
    const items = slashItems(slash('tit'), [''], 0, { ...defaultsWith({ heading1: 'Título 1' }) })
    expect(items[0].label).toBe('Título 1')
  })
})

function defaultsWith(partial: Record<string, string>) {
  return {
    heading1: 'Heading 1', heading2: 'Heading 2', heading3: 'Heading 3', bulletList: 'Bulleted list',
    numberedList: 'Numbered list', task: 'Task', quote: 'Quote', codeBlock: 'Code block', table: 'Table',
    separator: 'Divider', callout: 'Callout', footnote: 'Footnote', formula: 'Formula', ...partial,
  }
}

// -----------------------------------------------------------------------------
// Controlador con un host falso
// -----------------------------------------------------------------------------

interface FakeHost extends CompletionHost {
  lines: string[]
  caret: { line: number; offset: number } | null
  type(text: string): void
}

function fakeHost(initial: string[]): FakeHost {
  const wrapper = document.createElement('div')
  const root = document.createElement('div')
  root.tabIndex = 0
  wrapper.appendChild(root)
  document.body.appendChild(wrapper)
  const host: FakeHost = {
    root,
    wrapper,
    lines: initial.slice(),
    caret: { line: initial.length - 1, offset: initial[initial.length - 1].length },
    getLines: () => host.lines,
    getCaret: () => host.caret,
    caretRect: () => ({ left: 20, top: 40, bottom: 60, right: 20, width: 0, height: 20, x: 20, y: 40 }) as DOMRect,
    replaceInLine(line, from, to, text, cursor) {
      const flat = host.lines.join('\n')
      const start = host.lines.slice(0, line).reduce((sum, l) => sum + l.length + 1, 0)
      const next = flat.slice(0, start + from) + text + flat.slice(start + to)
      host.lines = next.split('\n')
      const target = start + from + cursor
      const before = next.slice(0, target).split('\n')
      host.caret = { line: before.length - 1, offset: before[before.length - 1].length }
    },
    type(text) {
      const caret = host.caret!
      const l = host.lines[caret.line]
      host.lines[caret.line] = l.slice(0, caret.offset) + text + l.slice(caret.offset)
      host.caret = { line: caret.line, offset: caret.offset + text.length }
    },
  }
  return host
}

const key = (k: string, init: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key: k, cancelable: true, ...init })
const menuLabels = () => [...document.querySelectorAll('.veloxmd-completion-label')].map((el) => el.textContent)

describe('CompletionController', () => {
  const controllers: CompletionController[] = []
  const make = (host: CompletionHost, source?: CompletionSource, labels?: Record<string, string>) => {
    const controller = new CompletionController(host, source, labels)
    controllers.push(controller)
    return controller
  }

  afterEach(() => {
    for (const controller of controllers.splice(0)) controller.destroy()
    document.body.replaceChildren()
  })

  it('/ abre el menú, ↓ mueve y Enter aplica', () => {
    const host = fakeHost([''])
    const controller = make(host)
    host.type('/')
    controller.onTextInput()
    expect(controller.isOpen()).toBe(true)
    expect(menuLabels()[0]).toBe('Heading 1')
    const menu = host.wrapper.querySelector('.veloxmd-completion') as HTMLElement
    expect(menu.style.top).toBe('64px')
    expect(menu.style.left).toBe('20px')

    const down = key('ArrowDown')
    expect(controller.handleKey(down)).toBe(true)
    expect(down.defaultPrevented).toBe(true)
    expect(controller.getActiveIndex()).toBe(1)
    expect(host.wrapper.querySelectorAll('.is-active')).toHaveLength(1)

    expect(controller.handleKey(key('Enter'))).toBe(true)
    expect(host.lines).toEqual(['## '])
    expect(host.caret).toEqual({ line: 0, offset: 3 })
    expect(controller.isOpen()).toBe(false)
  })

  it('↑ desde el primero va al último', () => {
    const host = fakeHost([''])
    const controller = make(host)
    host.type('/')
    controller.onTextInput()
    controller.handleKey(key('ArrowUp'))
    expect(controller.getActiveIndex()).toBe(controller.getItems().length - 1)
  })

  it('filtra al seguir escribiendo y aplica con cursor interno', () => {
    const host = fakeHost(['hola'])
    host.caret = null
    const controller = make(host)
    host.caret = { line: 0, offset: 4 }
    host.type(' /cod')
    controller.onTextInput()
    expect(menuLabels()[0]).toBe('Code block')
    controller.handleKey(key('Tab'))
    expect(host.lines).toEqual(['hola ', '```', '', '```'])
    expect(host.caret).toEqual({ line: 1, offset: 3 })
  })

  it('las teclas no se consumen con el menú cerrado ni con modificadores', () => {
    const host = fakeHost([''])
    const controller = make(host)
    expect(controller.handleKey(key('ArrowDown'))).toBe(false)
    host.type('/')
    controller.onTextInput()
    expect(controller.handleKey(key('Enter', { shiftKey: true }))).toBe(false)
    expect(controller.handleKey(key('a'))).toBe(false)
  })

  it('Esc cierra', () => {
    const host = fakeHost([''])
    const controller = make(host)
    host.type('/')
    controller.onTextInput()
    expect(controller.handleKey(key('Escape'))).toBe(true)
    expect(controller.isOpen()).toBe(false)
    expect(host.wrapper.querySelector('.veloxmd-completion')).toBeNull()
  })

  it('sin coincidencias se cierra', () => {
    const host = fakeHost([''])
    const controller = make(host)
    host.type('/zzzzqq')
    controller.onTextInput()
    expect(controller.isOpen()).toBe(false)
  })

  it('clic en un ítem lo aplica', () => {
    const host = fakeHost([''])
    const controller = make(host)
    host.type('/quote')
    controller.onTextInput()
    const item = host.wrapper.querySelector('.veloxmd-completion-item') as HTMLElement
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    item.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    item.click()
    expect(host.lines).toEqual(['> '])
  })

  it('[[ pide notas a la app y cierra el enlace', async () => {
    const host = fakeHost(['ver '])
    const notes = vi.fn(async (query: string) => [{ title: 'Proyecto', path: 'a/Proyecto.md' }, { title: `Otra ${query}` }])
    const controller = make(host, { notes })
    host.type('[[pro')
    controller.onTextInput()
    await vi.waitFor(() => expect(controller.isOpen()).toBe(true))
    expect(notes).toHaveBeenCalledWith('pro')
    expect(menuLabels()).toEqual(['Proyecto', 'Otra pro'])
    expect(host.wrapper.querySelector('.veloxmd-completion-detail')!.textContent).toBe('a/Proyecto.md')
    controller.handleKey(key('Enter'))
    expect(host.lines).toEqual(['ver [[Proyecto]]'])
    expect(host.caret).toEqual({ line: 0, offset: 16 })
  })

  it('con ]] ya escritos no los duplica', async () => {
    const host = fakeHost(['[[]]'])
    host.caret = { line: 0, offset: 2 }
    const controller = make(host, { notes: async () => [{ title: 'Nota' }] })
    host.type('N')
    controller.onTextInput()
    await vi.waitFor(() => expect(controller.isOpen()).toBe(true))
    controller.handleKey(key('Enter'))
    expect(host.lines).toEqual(['[[Nota]]'])
    expect(host.caret).toEqual({ line: 0, offset: 8 })
  })

  it('ignora respuestas viejas', async () => {
    const host = fakeHost([''])
    const resolvers = new Map<string, (value: Array<{ title: string }>) => void>()
    const controller = make(host, {
      notes: (query) => new Promise((resolve) => resolvers.set(query, resolve)),
    })
    host.type('[[a')
    controller.onTextInput()
    host.type('b')
    controller.onTextInput()
    resolvers.get('ab')!([{ title: 'Nueva ab' }])
    await vi.waitFor(() => expect(controller.isOpen()).toBe(true))
    resolvers.get('a')!([{ title: 'Vieja a' }])
    await Promise.resolve()
    await Promise.resolve()
    expect(menuLabels()).toEqual(['Nueva ab'])
  })

  it('una fuente que falla no rompe nada', async () => {
    const host = fakeHost([''])
    const controller = make(host, { notes: async () => { throw new Error('x') } })
    host.type('[[a')
    controller.onTextInput()
    await Promise.resolve()
    await Promise.resolve()
    expect(controller.isOpen()).toBe(false)
  })

  it('[[# sugiere los encabezados del documento sin la app', () => {
    const host = fakeHost(['# Intro', '## Detalles', ''])
    const controller = make(host)
    host.type('[[#det')
    controller.onTextInput()
    expect(menuLabels()).toEqual(['Detalles'])
    controller.handleKey(key('Enter'))
    expect(host.lines[2]).toBe('[[#Detalles]]')
  })

  it('[[nota# pide encabezados a la app', async () => {
    const host = fakeHost([''])
    const headings = vi.fn(async () => ['Uno', 'Dos'])
    const controller = make(host, { headings })
    host.type('[[Otra#')
    controller.onTextInput()
    await vi.waitFor(() => expect(controller.isOpen()).toBe(true))
    expect(headings).toHaveBeenCalledWith('Otra', '')
    controller.handleKey(key('ArrowDown'))
    controller.handleKey(key('Enter'))
    expect(host.lines).toEqual(['[[Otra#Dos]]'])
  })

  it('[^ sugiere las notas al pie definidas', () => {
    const host = fakeHost(['[^uno]: Primera', '[^dos]: Segunda', 'texto '])
    const controller = make(host)
    host.type('[^d')
    controller.onTextInput()
    expect(menuLabels()).toEqual(['dos'])
    controller.handleKey(key('Enter'))
    expect(host.lines[2]).toBe('texto [^dos]')
  })

  it('# junta etiquetas del documento y de la app, sin repetir ni sugerir la que se escribe', async () => {
    const host = fakeHost(['#proyecto #casa', ''])
    const controller = make(host, { tags: async () => ['#proyecto', 'programa'] })
    host.type('#pro')
    controller.onTextInput()
    expect(menuLabels()).toEqual(['#proyecto'])
    await vi.waitFor(() => expect(menuLabels()).toEqual(['#proyecto', '#programa']))
    controller.handleKey(key('ArrowDown'))
    controller.handleKey(key('Enter'))
    expect(host.lines[1]).toBe('#programa')
  })

  it('no abre dentro de un bloque de código', () => {
    const host = fakeHost(['```', ''])
    const controller = make(host)
    host.type('/')
    controller.onTextInput()
    expect(controller.isOpen()).toBe(false)
  })

  it('se cierra si el cursor sale del contexto', () => {
    const host = fakeHost(['texto', ''])
    const controller = make(host)
    host.type('/')
    controller.onTextInput()
    expect(controller.isOpen()).toBe(true)
    host.caret = { line: 0, offset: 2 }
    document.dispatchEvent(new Event('selectionchange'))
    expect(controller.isOpen()).toBe(false)
  })

  it('sigue abierto si el cursor se mueve dentro del contexto', () => {
    const host = fakeHost([''])
    const controller = make(host)
    host.type('/ta')
    controller.onTextInput()
    host.caret = { line: 0, offset: 2 }
    document.dispatchEvent(new Event('selectionchange'))
    expect(controller.isOpen()).toBe(true)
  })

  it('se cierra al perder el foco y con selección', () => {
    const host = fakeHost([''])
    const controller = make(host)
    host.type('/')
    controller.onTextInput()
    host.root.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    expect(controller.isOpen()).toBe(false)
    controller.onTextInput()
    expect(controller.isOpen()).toBe(true)
    host.caret = null
    controller.onTextInput()
    expect(controller.isOpen()).toBe(false)
  })

  it('etiquetas configurables en el controlador', () => {
    const host = fakeHost([''])
    const controller = make(host, undefined, { heading1: 'Título 1' })
    host.type('/')
    controller.onTextInput()
    expect(menuLabels()[0]).toBe('Título 1')
  })

  it('destroy quita el menú y deja de escuchar', () => {
    const host = fakeHost([''])
    const controller = make(host)
    host.type('/')
    controller.onTextInput()
    controller.destroy()
    expect(host.wrapper.querySelector('.veloxmd-completion')).toBeNull()
    controller.onTextInput()
    expect(controller.isOpen()).toBe(false)
  })

  it('[[nota| sugiere el título y los alias de la app; aplica cerrando el enlace', async () => {
    const host = fakeHost([''])
    const aliases = vi.fn(async () => ['Proyecto X', 'PX'])
    const controller = make(host, { aliases })
    host.type('[[carpeta/Proyecto|')
    controller.onTextInput()
    expect(menuLabels()).toEqual(['Proyecto'])
    await vi.waitFor(() => expect(menuLabels()).toEqual(['Proyecto', 'Proyecto X', 'PX']))
    expect(aliases).toHaveBeenCalledWith('carpeta/Proyecto')
    controller.handleKey(key('ArrowDown'))
    controller.handleKey(key('Enter'))
    expect(host.lines).toEqual(['[[carpeta/Proyecto|Proyecto X]]'])
    expect(host.caret).toEqual({ line: 0, offset: 31 })
  })

  it('[[#sec| sugiere el encabezado y los alias del frontmatter', () => {
    const host = fakeHost(['---', 'aliases: [Mi nota]', '---', ''])
    const controller = make(host)
    host.type('[[#Intro|')
    controller.onTextInput()
    expect(menuLabels()).toEqual(['Mi nota', 'Intro'])
  })

  it('[[^ sugiere bloques del documento y al elegir uno sin id lo escribe en su línea', () => {
    const host = fakeHost(['Primer párrafo', 'que sigue', '', '- tarea uno ^abc123', '', ''])
    const controller = make(host)
    host.type('[[^')
    controller.onTextInput()
    expect(menuLabels()).toEqual(['Primer párrafo que sigue', 'tarea uno'])
    const items = controller.getItems()
    expect(items[1]).toMatchObject({ apply: '#^abc123]]', detail: '^abc123' })
    expect(items[1].onApply).toBeUndefined()
    const id = /^#\^([0-9a-f]{6})\]\]$/.exec(items[0].apply)![1]
    controller.handleKey(key('Enter'))
    expect(host.lines[5]).toBe(`[[#^${id}]]`)
    expect(host.lines[1]).toBe(`que sigue ^${id}`)
    expect(host.caret).toEqual({ line: 5, offset: 12 })
  })

  it('con insertText el id se escribe sin mover el cursor', () => {
    const host = fakeHost(['Un párrafo', '', ''])
    const insertText = vi.fn((line: number, offset: number, text: string) => {
      host.lines[line] = host.lines[line].slice(0, offset) + text + host.lines[line].slice(offset)
    })
    host.insertText = insertText
    const replace = vi.spyOn(host, 'replaceInLine')
    const controller = make(host)
    host.type('[[^pá')
    controller.onTextInput()
    controller.handleKey(key('Enter'))
    expect(replace).toHaveBeenCalledTimes(1)
    expect(insertText).toHaveBeenCalledWith(0, 10, expect.stringMatching(/^ \^[0-9a-f]{6}$/))
  })

  it('no escribe el id si la línea del bloque cambió', () => {
    const host = fakeHost(['Un párrafo', ''])
    const controller = make(host)
    host.type('[[^')
    controller.onTextInput()
    host.lines[0] = 'otro texto'
    controller.handleKey(key('Enter'))
    expect(host.lines[0]).toBe('otro texto')
  })

  it('[[nota^ pide bloques a la app; sin id llama a addBlockId o escribe en su línea', async () => {
    const host = fakeHost(['texto del bloque', ''])
    const addBlockId = vi.fn()
    const blocks = vi.fn(async () => [{ text: 'Ajeno' }, { text: 'Con id', id: 'x1' }, { text: 'texto del bloque', line: 0 }])
    const controller = make(host, { blocks, addBlockId })
    host.type('[[Otra^')
    controller.onTextInput()
    await vi.waitFor(() => expect(controller.isOpen()).toBe(true))
    expect(blocks).toHaveBeenCalledWith('Otra', '')
    expect(menuLabels()).toEqual(['Ajeno', 'Con id', 'texto del bloque'])
    expect(controller.getItems()[1].apply).toBe('Otra#^x1]]')
    controller.handleKey(key('Enter'))
    const id = /#\^([0-9a-f]{6})\]\]/.exec(host.lines[1])![1]
    expect(addBlockId).toHaveBeenCalledWith('Otra', { text: 'Ajeno' }, id)

    host.lines[1] = ''
    host.caret = { line: 1, offset: 0 }
    host.type('[[Otra^')
    controller.onTextInput()
    await vi.waitFor(() => expect(controller.isOpen()).toBe(true))
    controller.handleKey(key('ArrowUp'))
    controller.handleKey(key('Enter'))
    const second = /#\^([0-9a-f]{6})\]\]/.exec(host.lines[1])![1]
    expect(host.lines[0]).toBe(`texto del bloque ^${second}`)
  })

  it('el id de un bloque de código va en su propia línea, tras una en blanco', () => {
    const host = fakeHost(['```', 'código', '```', 'sigue', ''])
    const controller = make(host)
    host.type('[[^cód')
    controller.onTextInput()
    controller.handleKey(key('Enter'))
    const id = /#\^([0-9a-f]{6})/.exec(host.lines.join('\n'))![1]
    expect(host.lines).toEqual(['```', 'código', '```', '', `^${id}`, '', 'sigue', `[[#^${id}]]`])
  })

  it('[[## y [[^^ piden a la app y escriben el enlace a su nota', async () => {
    const host = fakeHost([''])
    const allHeadings = vi.fn(async () => [{ heading: 'Plan', level: 2, path: 'ideas/Uno.md', link: async () => 'ideas/Uno' }])
    const addBlockId = vi.fn()
    const allBlocks = vi.fn(async () => [{ text: 'Un bloque', path: 'dos.md', link: 'dos' }])
    const controller = make(host, { allHeadings, allBlocks, addBlockId })
    host.type('[[##pl')
    controller.onTextInput()
    await vi.waitFor(() => expect(controller.isOpen()).toBe(true))
    expect(allHeadings).toHaveBeenCalledWith('pl')
    expect(controller.getItems()[0].detail).toBe('ideas/Uno.md · H2')
    controller.handleKey(key('Enter'))
    await vi.waitFor(() => expect(host.lines[0]).toBe('[[ideas/Uno#Plan]]'))

    host.lines[0] = ''
    host.caret = { line: 0, offset: 0 }
    host.type('[[^^')
    controller.onTextInput()
    await vi.waitFor(() => expect(controller.isOpen()).toBe(true))
    controller.handleKey(key('Enter'))
    const id = /^\[\[dos#\^([0-9a-f]{6})\]\]$/.exec(host.lines[0])![1]
    expect(addBlockId).toHaveBeenCalledWith('dos.md', expect.objectContaining({ text: 'Un bloque' }), id)
  })

  it('una nota puede ofrecerse por su alias, con otra ruta o como enlace Markdown', async () => {
    const host = fakeHost([''])
    const controller = make(host, {
      notes: async () => [
        { title: 'Apodo', link: 'carpeta/Nota', alias: true },
        { title: 'Otra', markdown: () => '[Otra](otra%20nota.md)' },
      ],
    })
    host.type('[[')
    controller.onTextInput()
    await vi.waitFor(() => expect(controller.isOpen()).toBe(true))
    controller.handleKey(key('Enter'))
    expect(host.lines[0]).toBe('[[carpeta/Nota|Apodo]]')

    host.lines[0] = 'ver '
    host.caret = { line: 0, offset: 4 }
    host.type('![[')
    controller.onTextInput()
    await vi.waitFor(() => expect(controller.isOpen()).toBe(true))
    controller.handleKey(key('ArrowDown'))
    controller.handleKey(key('Enter'))
    expect(host.lines[0]).toBe('ver ![Otra](otra%20nota.md)')
  })

  it('si la línea cambió mientras la app contestaba, no se escribe nada', async () => {
    const host = fakeHost([''])
    let answer!: (link: string) => void
    const controller = make(host, { notes: async () => [{ title: 'A', link: () => new Promise<string>((resolve) => { answer = resolve }) }] })
    host.type('[[')
    controller.onTextInput()
    await vi.waitFor(() => expect(controller.isOpen()).toBe(true))
    controller.handleKey(key('Enter'))
    host.type('x')
    answer('A')
    await Promise.resolve()
    await Promise.resolve()
    expect(host.lines[0]).toBe('[[x')
  })

  it('/ suma los comandos de la app; null lo apaga', () => {
    const host = fakeHost([''])
    const run = vi.fn()
    const controller = make(host, { commands: () => [{ title: 'Exportar nota', detail: 'Ctrl+E', run }] })
    host.type('/export')
    controller.onTextInput()
    expect(menuLabels()).toEqual(['Exportar nota'])
    controller.handleKey(key('Enter'))
    expect(host.lines[0]).toBe('')
    expect(run).toHaveBeenCalledTimes(1)

    const off = make(host, { commands: () => null })
    host.type('/')
    off.onTextInput()
    expect(off.isOpen()).toBe(false)
  })

  it('== ofrece colores y escribe su símbolo', () => {
    const host = fakeHost([''])
    const controller = make(host)
    host.type('==')
    controller.onTextInput()
    expect(menuLabels()).toHaveLength(7)
    controller.handleKey(key('ArrowDown'))
    controller.handleKey(key('Enter'))
    expect(host.lines[0]).toBe('==🔴')
  })
})

describe('alias y bloques del documento', () => {
  it('documentAliases lee aliases y alias en línea o en lista', () => {
    expect(documentAliases(['---', 'aliases: [Uno, "Dos"]', 'alias: Tres', '---'])).toEqual(['Uno', 'Dos', 'Tres'])
    expect(documentAliases(['---', 'aliases:', '  - A', "  - 'B'", 'tags: x', '---'])).toEqual(['A', 'B'])
    expect(documentAliases(['aliases: [x]'])).toEqual([])
  })

  it('documentBlocks: todo lo enlazable; citas, tablas, código y encabezados llevan el id aparte', () => {
    const lines = [
      '# Título', 'línea uno', 'línea dos ^p1', '', '- [ ] tarea', '1. paso', '> cita', '> sigue', '',
      '```js', 'const a = 1', '', 'b()', '```', '| a | b |', '| - | - |', '| c | d |', '', '^tabla',
    ]
    expect(documentBlocks(lines)).toEqual([
      { text: 'Título', line: 0, separate: true },
      { text: 'línea uno línea dos', id: 'p1', line: 2 },
      { text: 'tarea', line: 4 },
      { text: 'paso', line: 5 },
      { text: 'cita sigue', line: 7, separate: true },
      { text: 'const a = 1 b()', line: 13, separate: true },
      { text: 'a b c d', id: 'tabla', line: 16, separate: true },
    ])
    expect(documentBlocks(['a', 'b'], 1)).toEqual([{ text: 'a', line: 0 }])
    expect(documentBlocks(['---', 'title: x', '---', 'cuerpo'])).toEqual([{ text: 'cuerpo', line: 3 }])
    expect(documentBlocks(['```', 'uno', '```', '```', 'dos', '```']).map((block) => block.text)).toEqual(['uno', 'dos'])
  })

  it('newBlockId: seis hexadecimales sin chocar con los existentes', () => {
    expect(newBlockId()).toMatch(/^[0-9a-f]{6}$/)
    const values = [0, 0, 0, 0, 0, 0, 0.99, 0.99, 0.99, 0.99, 0.99, 0.99]
    let i = 0
    expect(newBlockId(['000000'], () => values[i++])).toBe('ffffff')
  })
})
