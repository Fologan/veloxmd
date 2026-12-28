import { labelsFor } from '../src/labels'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  compileQuery,
  escapeRegExp,
  expandReplacement,
  findMatches,
  isValidQuery,
  replacementFor,
  SEARCH_HIGHLIGHT,
  SEARCH_HIGHLIGHT_CURRENT,
  SearchController,
  type SearchHost,
  type SearchOptions,
  type SearchPosition,
} from '../src/features/search'

const opts = (partial: Partial<SearchOptions> = {}): SearchOptions => ({
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  ...partial,
})
const spans = (lines: string[], query: string, options?: Partial<SearchOptions>) =>
  findMatches(lines, query, opts(options)).map((m) => `${m.line}:${m.from}-${m.to}`)

describe('findMatches', () => {
  it('consulta vacía no da nada', () => {
    expect(findMatches(['abc'], '', opts())).toEqual([])
  })

  it('literal, sin distinguir mayúsculas por defecto, en orden de documento', () => {
    expect(spans(['Hola hola', 'HOLA'], 'hola')).toEqual(['0:0-4', '0:5-9', '1:0-4'])
  })

  it('distingue mayúsculas si se pide', () => {
    expect(spans(['Hola hola', 'HOLA'], 'hola', { caseSensitive: true })).toEqual(['0:5-9'])
  })

  it('ignora mayúsculas con tildes y eñes', () => {
    expect(spans(['ÑANDÚ ñandú'], 'ñandú')).toEqual(['0:0-5', '0:6-11'])
  })

  it('el texto literal no se interpreta como regex', () => {
    expect(spans(['a.b axb (x) [y] $1 \\d'], 'a.b')).toEqual(['0:0-3'])
    expect(spans(['(x) [y]'], '(x)')).toEqual(['0:0-3'])
    expect(spans(['precio $1 \\d'], '$1')).toEqual(['0:7-9'])
    expect(spans(['precio $1 \\d'], '\\d')).toEqual(['0:10-12'])
  })

  it('no solapa coincidencias', () => {
    expect(spans(['aaaa'], 'aa')).toEqual(['0:0-2', '0:2-4'])
  })

  it('palabra completa respeta letras Unicode y guiones bajos', () => {
    expect(spans(['casa casas encasa casa_x casa.'], 'casa', { wholeWord: true })).toEqual(['0:0-4', '0:25-29'])
    expect(spans(['año añoso', 'mañana año'], 'año', { wholeWord: true })).toEqual(['0:0-3', '1:7-10'])
  })

  it('palabra completa sigue buscando tras un descarte que se solapa', () => {
    expect(spans(['aab ab'], 'ab', { wholeWord: true })).toEqual(['0:4-6'])
  })

  it('regex con grupos, clases y alternancia', () => {
    expect(spans(['foo1 bar22 baz'], '[a-z]+\\d+', { regex: true })).toEqual(['0:0-4', '0:5-10'])
    expect(spans(['gato perro pez'], 'gato|pez', { regex: true })).toEqual(['0:0-4', '0:11-14'])
  })

  it('^ y $ anclan por línea', () => {
    const lines = ['uno dos', 'dos uno', 'uno']
    expect(spans(lines, '^uno', { regex: true })).toEqual(['0:0-3', '2:0-3'])
    expect(spans(lines, 'uno$', { regex: true })).toEqual(['1:4-7', '2:0-3'])
  })

  it('salta coincidencias vacías sin colgarse', () => {
    expect(spans(['abc', ''], '^', { regex: true })).toEqual([])
    expect(spans(['xaxx'], 'x*', { regex: true })).toEqual(['0:0-1', '0:2-4'])
  })

  it('regex inválida da lista vacía', () => {
    expect(findMatches(['abc'], '(abc', opts({ regex: true }))).toEqual([])
    expect(isValidQuery('(abc', opts({ regex: true }))).toBe(false)
    expect(isValidQuery('(abc', opts())).toBe(true)
    expect(compileQuery('[', opts({ regex: true }))).toBeNull()
  })

  it('acepta escapes laxos sin bandera u', () => {
    expect(spans(['a-b'], 'a\\-b', { regex: true })).toEqual(['0:0-3'])
  })

  it('regex con palabra completa', () => {
    expect(spans(['cat category cats cat'], 'cats?', { regex: true, wholeWord: true })).toEqual(['0:0-3', '0:13-17', '0:18-21'])
  })

  it('regex con lookbehind usa el contexto de la línea', () => {
    expect(spans(['$10 y 20'], '(?<=\\$)\\d+', { regex: true })).toEqual(['0:1-3'])
  })

  it('respeta el tope', () => {
    expect(findMatches(['a a a a'], 'a', opts(), 2)).toHaveLength(2)
  })

  it('escapeRegExp produce una regex que encuentra el texto tal cual', () => {
    const text = 'a.b*c+(d)[e]{f}|g^h$i\\j/k?'
    expect(new RegExp(escapeRegExp(text), 'u').exec(`xx${text}yy`)?.index).toBe(2)
  })
})

describe('reemplazo', () => {
  const exec = (pattern: RegExp, text: string) => pattern.exec(text) as RegExpExecArray

  it('expande $&, $1, $$, $<nombre>, $` y $\'', () => {
    const found = exec(/(?<k>\w+)=(\w+)/, 'a: key=val;')
    expect(expandReplacement('$2=$1', found)).toBe('val=key')
    expect(expandReplacement('[$&]', found)).toBe('[key=val]')
    expect(expandReplacement('$$1', found)).toBe('$1')
    expect(expandReplacement('<$<k>>', found)).toBe('<key>')
    expect(expandReplacement('$`|$\'', found)).toBe('a: |;')
  })

  it('grupos inexistentes quedan literales y $10 cae a $1 + "0"', () => {
    const found = exec(/(a)/, 'a')
    expect(expandReplacement('$3', found)).toBe('$3')
    expect(expandReplacement('$10', found)).toBe('a0')
    expect(expandReplacement('$<x>', found)).toBe('$<x>')
  })

  it('coincide con String.prototype.replace', () => {
    const pattern = /(\d+)-(\d+)/
    const text = 'x 12-34 y'
    for (const template of ['$2-$1', '$&!', '$$', '$0', '$`', "$'", '$12']) {
      const found = exec(pattern, text)
      expect(text.slice(0, found.index) + expandReplacement(template, found) + text.slice(found.index + found[0].length)).toBe(
        text.replace(pattern, template),
      )
    }
  })

  it('replacementFor: literal no expande $; regex sí, por coincidencia', () => {
    const lines = ['fecha 2024-01 y 2025-12']
    const regex = opts({ regex: true })
    const [first, second] = findMatches(lines, '(\\d+)-(\\d+)', regex)
    expect(replacementFor(lines, first, '(\\d+)-(\\d+)', regex, '$2/$1')).toBe('01/2024')
    expect(replacementFor(lines, second, '(\\d+)-(\\d+)', regex, '$2/$1')).toBe('12/2025')
    const [literal] = findMatches(lines, '2024', opts())
    expect(replacementFor(lines, literal, '2024', opts(), '$&')).toBe('$&')
  })
})

// -----------------------------------------------------------------------------
// Panel con un host de pruebas
// -----------------------------------------------------------------------------

class FakeHighlight {
  ranges: Range[]
  constructor(...ranges: Range[]) {
    this.ranges = ranges
  }
}

function makeHost(initial: string[]) {
  const wrapper = document.createElement('div')
  wrapper.className = 'veloxmd-wrapper'
  const root = document.createElement('div')
  root.className = 'live-editor'
  wrapper.appendChild(root)
  document.body.appendChild(wrapper)
  let lines = [...initial]
  let selection: { anchor: SearchPosition; head: SearchPosition } | null = null
  const undoStack: string[][] = []
  const render = () => {
    root.replaceChildren(
      ...lines.map((text, index) => {
        const el = document.createElement('div')
        el.className = 'live-line'
        el.dataset.line = String(index)
        el.textContent = text
        return el
      }),
    )
  }
  render()
  const host: SearchHost & {
    setLines(next: string[]): void
    setSelection(anchor: SearchPosition, head?: SearchPosition): void
    clearSelection(): void
    undo(): void
    undoStack: string[][]
    focused: number
  } = {
    root,
    wrapper,
    getLines: () => lines,
    getSelection: () => selection,
    select: vi.fn((from: SearchPosition, to: SearchPosition) => {
      selection = { anchor: from, head: to }
    }),
    replaceRanges: vi.fn((ranges) => {
      undoStack.push([...lines])
      const sorted = [...ranges].sort((a, b) => b.from.line - a.from.line || b.from.offset - a.from.offset)
      const next = [...lines]
      for (const range of sorted) {
        const text = next[range.from.line]
        next[range.from.line] = text.slice(0, range.from.offset) + range.text + text.slice(range.to.offset)
      }
      lines = next
      render()
    }),
    focusEditor: vi.fn(() => {
      host.focused++
    }),
    setLines(next) {
      lines = [...next]
      render()
    },
    setSelection(anchor, head = anchor) {
      selection = { anchor, head }
    },
    clearSelection() {
      selection = null
    },
    undo() {
      lines = undoStack.pop() ?? lines
      render()
    },
    undoStack,
    focused: 0,
  }
  return host
}

describe('SearchController', () => {
  const registry = new Map<string, FakeHighlight>()
  const controllers: SearchController[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    registry.clear()
    vi.stubGlobal('CSS', { highlights: registry })
    vi.stubGlobal('Highlight', FakeHighlight)
  })

  afterEach(() => {
    for (const controller of controllers.splice(0)) controller.destroy()
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function setup(lines: string[]) {
    const host = makeHost(lines)
    const controller = new SearchController(host, labelsFor('es').search)
    controllers.push(controller)
    const panel = () => host.wrapper.querySelector<HTMLElement>('.veloxmd-search')
    const inputs = () => panel()!.querySelectorAll<HTMLInputElement>('.veloxmd-search-input')
    const count = () => panel()!.querySelector('.veloxmd-search-count')!.textContent
    const type = (value: string, which = 0) => {
      const input = inputs()[which]
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const key = (init: KeyboardEventInit, which = 0) =>
      inputs()[which].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }))
    const click = (selector: string) => panel()!.querySelector<HTMLButtonElement>(selector)!.click()
    const painted = (name: string) => (registry.get(name)?.ranges ?? []).map((range) => range.toString())
    return { host, controller, panel, inputs, count, type, key, click, painted }
  }

  it('abre arriba en el wrapper, enfoca la búsqueda y cierra devolviendo el foco', () => {
    const { host, controller, panel, inputs, key } = setup(['uno'])
    controller.open()
    expect(controller.isOpen()).toBe(true)
    expect(panel()?.parentElement).toBe(host.wrapper)
    expect(document.activeElement).toBe(inputs()[0])
    expect(panel()!.querySelector<HTMLElement>('.veloxmd-search-replace-row')!.hidden).toBe(true)
    key({ key: 'Escape' })
    expect(controller.isOpen()).toBe(false)
    expect(panel()).toBeNull()
    expect(host.focused).toBe(1)
  })

  it('usa el texto seleccionado de una línea como búsqueda', () => {
    const { host, controller, inputs, count } = setup(['hola mundo', 'mundo'])
    host.setSelection({ line: 0, offset: 5 }, { line: 0, offset: 10 })
    controller.open()
    expect(inputs()[0].value).toBe('mundo')
    expect(count()).toBe('1 de 2')
  })

  it('no usa selecciones de varias líneas', () => {
    const { host, controller, inputs } = setup(['hola', 'mundo'])
    host.setSelection({ line: 0, offset: 1 }, { line: 1, offset: 2 })
    controller.open({ query: undefined })
    expect(inputs()[0].value).toBe('')
  })

  it('cuenta, pinta todas y la actual por separado', () => {
    const { controller, type, count, painted } = setup(['gato perro gato', 'otro gato'])
    controller.open()
    type('gato')
    expect(count()).toBe('1 de 3')
    expect(painted(SEARCH_HIGHLIGHT_CURRENT)).toEqual(['gato'])
    expect(painted(SEARCH_HIGHLIGHT)).toHaveLength(2)
    type('nada')
    expect(count()).toBe('Sin resultados')
    expect(registry.has(SEARCH_HIGHLIGHT)).toBe(false)
    expect(registry.has(SEARCH_HIGHLIGHT_CURRENT)).toBe(false)
    type('')
    expect(count()).toBe('')
  })

  it('la actual es la primera desde el cursor', () => {
    const { host, controller, type, count } = setup(['a', 'a', 'a'])
    host.setSelection({ line: 1, offset: 1 })
    controller.open()
    type('a')
    expect(count()).toBe('3 de 3')
  })

  it('Enter selecciona y avanza con vuelta; Mayús+Enter retrocede', () => {
    const { host, controller, type, key, count, inputs } = setup(['x a', 'a x a'])
    controller.open()
    type('a')
    key({ key: 'Enter' })
    expect(host.select).toHaveBeenLastCalledWith({ line: 0, offset: 2 }, { line: 0, offset: 3 })
    expect(count()).toBe('1 de 3')
    key({ key: 'Enter' })
    expect(host.select).toHaveBeenLastCalledWith({ line: 1, offset: 0 }, { line: 1, offset: 1 })
    key({ key: 'Enter' })
    key({ key: 'Enter' })
    expect(count()).toBe('1 de 3')
    key({ key: 'Enter', shiftKey: true })
    expect(count()).toBe('3 de 3')
    expect(host.select).toHaveBeenLastCalledWith({ line: 1, offset: 4 }, { line: 1, offset: 5 })
    expect(document.activeElement).toBe(inputs()[0])
  })

  it('Mayús+Enter sin selección previa va a la anterior al cursor', () => {
    const { host, controller, type, key, count } = setup(['a a a'])
    host.setSelection({ line: 0, offset: 3 })
    controller.open()
    type('a')
    expect(count()).toBe('3 de 3')
    key({ key: 'Enter', shiftKey: true })
    expect(count()).toBe('2 de 3')
  })

  it('los botones ↑ ↓ navegan', () => {
    const { controller, type, click, count } = setup(['b b b'])
    controller.open()
    type('b')
    click('.veloxmd-search-next')
    click('.veloxmd-search-next')
    expect(count()).toBe('2 de 3')
    click('.veloxmd-search-prev')
    expect(count()).toBe('1 de 3')
  })

  it('funciona sin selección del host', () => {
    const { host, controller, type, key, count } = setup(['c c'])
    host.getSelection = () => null
    controller.open()
    type('c')
    key({ key: 'Enter' })
    expect(count()).toBe('1 de 2')
    key({ key: 'Enter' })
    expect(count()).toBe('2 de 2')
  })

  it('alterna mayúsculas, palabra completa y regex (botones y Alt+letra)', () => {
    const { controller, type, click, key, count, panel } = setup(['Casa casa casas'])
    controller.open()
    type('casa')
    expect(count()).toBe('1 de 3')
    click('.veloxmd-search-toggle[title^="Distinguir"]')
    expect(count()).toBe('1 de 2')
    expect(panel()!.querySelector('.veloxmd-search-toggle[aria-pressed="true"]')).not.toBeNull()
    key({ key: 'w', altKey: true })
    expect(count()).toBe('1 de 1')
    key({ key: 'c', altKey: true })
    key({ key: 'w', altKey: true })
    key({ key: 'r', altKey: true })
    type('cas+a?s')
    expect(controller.getState().options).toEqual({ caseSensitive: false, wholeWord: false, regex: true })
    expect(count()).toBe('1 de 1')
  })

  it('regex inválida: sin resultados y estado de error', () => {
    const { controller, type, count, panel, inputs } = setup(['(abc'])
    controller.open()
    controller.setOptions({ regex: true })
    type('(abc')
    expect(count()).toBe('Expresión no válida')
    expect(panel()!.classList.contains('is-invalid')).toBe(true)
    expect(inputs()[0].getAttribute('aria-invalid')).toBe('true')
    expect(controller.getState()).toMatchObject({ invalid: true, matches: [] })
    type('\\(abc')
    expect(count()).toBe('1 de 1')
    expect(panel()!.classList.contains('is-invalid')).toBe(false)
  })

  it('con regex activa, la selección se escapa al abrir', () => {
    const { host, controller, inputs, count } = setup(['a.b axb'])
    controller.setOptions({ regex: true })
    host.setSelection({ line: 0, offset: 0 }, { line: 0, offset: 3 })
    controller.open()
    expect(inputs()[0].value).toBe('a\\.b')
    expect(count()).toBe('1 de 1')
  })

  it('open({ replace: true }) muestra la fila de reemplazar; el botón la alterna', () => {
    const { controller, panel, click } = setup(['x'])
    controller.open({ replace: true, query: 'x' })
    const row = panel()!.querySelector<HTMLElement>('.veloxmd-search-replace-row')!
    expect(row.hidden).toBe(false)
    click('.veloxmd-search-expand')
    expect(row.hidden).toBe(true)
  })

  it('reemplazar uno cambia la actual y pasa a la siguiente (Enter en reemplazar)', () => {
    const { host, controller, type, key, count } = setup(['a a', 'a'])
    controller.open({ replace: true })
    type('a')
    type('bb', 1)
    key({ key: 'Enter' }, 1)
    expect(host.getLines()).toEqual(['bb a', 'a'])
    expect(host.select).toHaveBeenLastCalledWith({ line: 0, offset: 3 }, { line: 0, offset: 4 })
    expect(count()).toBe('1 de 2')
    key({ key: 'Enter' }, 1)
    key({ key: 'Enter' }, 1)
    expect(host.getLines()).toEqual(['bb bb', 'bb'])
    expect(count()).toBe('Sin resultados')
    expect(host.replaceRanges).toHaveBeenCalledTimes(3)
  })

  it('reemplazar uno no entra en bucle si el reemplazo contiene la búsqueda', () => {
    const { host, controller, type, click } = setup(['a a'])
    controller.open({ replace: true })
    type('a')
    type('aa', 1)
    click('.veloxmd-search-replace-one')
    click('.veloxmd-search-replace-one')
    expect(host.getLines()).toEqual(['aa aa'])
  })

  it('reemplazar todas: una sola operación (un paso de deshacer)', () => {
    const { host, controller, type, click, count } = setup(['uno dos uno', 'tres uno'])
    controller.open({ replace: true })
    type('uno')
    type('1', 1)
    click('.veloxmd-search-replace-all')
    expect(host.replaceRanges).toHaveBeenCalledTimes(1)
    expect(host.getLines()).toEqual(['1 dos 1', 'tres 1'])
    expect(count()).toBe('Sin resultados')
    host.undo()
    expect(host.getLines()).toEqual(['uno dos uno', 'tres uno'])
  })

  it('reemplazar todas con regex y grupos (Ctrl+Enter)', () => {
    const { host, controller, type, key } = setup(['2024-01 y 2025-12', 'nada'])
    controller.open({ replace: true })
    controller.setOptions({ regex: true })
    type('(\\d+)-(\\d+)')
    type('$2/$1 [$&]', 1)
    key({ key: 'Enter', ctrlKey: true }, 1)
    expect(host.getLines()).toEqual(['01/2024 [2024-01] y 12/2025 [2025-12]', 'nada'])
    expect(host.replaceRanges).toHaveBeenCalledTimes(1)
  })

  it('reemplazar deja el foco en el panel, y Ctrl+Z deshace ahí lo reemplazado', () => {
    const { host, controller, inputs, type, key } = setup(['a a a'])
    const { replaceRanges, select } = host
    // Como en el navegador: poner la selección en el texto se lleva allí el foco.
    host.root.tabIndex = 0
    host.replaceRanges = (ranges) => { replaceRanges(ranges); host.root.focus() }
    host.select = (from, to) => { select(from, to); host.root.focus() }
    controller.open({ replace: true })
    type('a')
    type('b', 1)
    inputs()[1].focus()
    key({ key: 'Enter' }, 1)
    expect(document.activeElement).toBe(inputs()[1])
    key({ key: 'Enter' }, 1)
    expect(host.getLines()).toEqual(['b b a'])
    key({ key: 'Enter', ctrlKey: true }, 1)
    expect(document.activeElement).toBe(inputs()[1])
    expect(host.getLines()).toEqual(['b b b'])

    key({ key: 'z', ctrlKey: true }, 1)
    expect(host.getLines()).toEqual(['b b a'])
    key({ key: 'z', ctrlKey: true }, 1)
    key({ key: 'z', ctrlKey: true }, 1)
    expect(host.getLines()).toEqual(['a a a'])
    // Lo que se escribe en un campo lo deshace el navegador.
    const own = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })
    inputs()[1].dispatchEvent(own)
    expect(own.defaultPrevented).toBe(false)
  })

  it('reemplazar sin coincidencias no llama al host', () => {
    const { host, controller, type, click } = setup(['abc'])
    controller.open({ replace: true })
    type('zzz')
    click('.veloxmd-search-replace-one')
    click('.veloxmd-search-replace-all')
    expect(host.replaceRanges).not.toHaveBeenCalled()
  })

  it('refresh recalcula con debounce tras editar y conserva la actual', () => {
    const { host, controller, type, key, count } = setup(['a b a', 'a'])
    controller.open()
    type('a')
    key({ key: 'Enter' })
    key({ key: 'Enter' })
    expect(count()).toBe('2 de 3')
    host.setLines(['a', 'a b a', 'a'])
    controller.refresh()
    controller.refresh()
    expect(count()).toBe('2 de 3')
    vi.runAllTimers()
    expect(count()).toBe('2 de 4')
  })

  it('refresh con el panel cerrado no hace nada', () => {
    const { controller } = setup(['a'])
    controller.refresh()
    vi.runAllTimers()
    expect(registry.size).toBe(0)
  })

  it('no pinta líneas sin elemento ni líneas cuyo DOM no coincide con el modelo', () => {
    const { host, controller, type, painted } = setup(['a', 'a', 'a'])
    host.root.lastElementChild!.remove()
    host.root.children[1].textContent = 'distinto'
    controller.open()
    type('a')
    expect(painted(SEARCH_HIGHLIGHT_CURRENT)).toEqual(['a'])
    expect(painted(SEARCH_HIGHLIGHT)).toEqual([])
    expect(controller.getState().matches).toHaveLength(3)
  })

  it('mapea columnas a través de varios nodos y salta widgets no editables', () => {
    const { host, controller, type, painted } = setup(['**negrita** y fin'])
    const line = host.root.children[0]
    line.innerHTML = '<span>**</span><strong>negrita</strong><span>**</span><span contenteditable="false">[w]</span> y fin'
    controller.open()
    type('ita** y')
    expect(painted(SEARCH_HIGHLIGHT_CURRENT)).toEqual(['ita**[w] y'])
  })

  it('cerrar y destruir quitan los resaltados', () => {
    const { controller, type, panel } = setup(['a a'])
    controller.open()
    type('a')
    expect(registry.size).toBe(2)
    controller.close()
    expect(registry.size).toBe(0)
    controller.open()
    expect(registry.size).toBe(2)
    controller.destroy()
    expect(registry.size).toBe(0)
    expect(panel()).toBeNull()
  })

  it('reabrir conserva la búsqueda anterior si no hay selección', () => {
    const { controller, type, inputs } = setup(['a'])
    controller.open()
    type('a')
    controller.close()
    controller.open()
    expect(inputs()[0].value).toBe('a')
  })

  it('funciona sin CSS.highlights', () => {
    vi.unstubAllGlobals()
    vi.stubGlobal('CSS', {})
    const { controller, type, key, count, host } = setup(['a a'])
    controller.open()
    type('a')
    key({ key: 'Enter' })
    expect(count()).toBe('1 de 2')
    expect(host.select).toHaveBeenCalled()
  })

  it('etiquetas configurables', () => {
    const host = makeHost(['a a'])
    const controller = new SearchController(host, { find: 'Find…', count: '{current} of {total}', noResults: 'No results' })
    controllers.push(controller)
    controller.open({ query: 'a' })
    const input = host.wrapper.querySelector<HTMLInputElement>('.veloxmd-search-input')!
    expect(input.placeholder).toBe('Find…')
    expect(host.wrapper.querySelector('.veloxmd-search-count')!.textContent).toBe('1 of 2')
    controller.open({ query: 'z' })
    expect(host.wrapper.querySelector('.veloxmd-search-count')!.textContent).toBe('No results')
  })
})
