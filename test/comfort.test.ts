import { afterEach, describe, expect, it } from 'vitest'
import {
  activeLineOf,
  ComfortController,
  DEFAULT_COMFORT_OPTIONS,
  findSelectionMatches,
  indentColumns,
  indentLevels,
  indentUnit,
  inlineCodeSpans,
  markdownToClipboardHtml,
  matchBracket,
  normalizeTabSize,
  numberHeight,
  renderInline,
  selectedWord,
  type ComfortHost,
  type ComfortSelection,
} from '../src/features/comfort'
import { paintedCount } from '../src/features/comfort/dom'
import { OWN_HTML } from '../src/features/clipboard'

const caret = (line: number, offset: number): ComfortSelection => ({ anchor: { line, offset }, head: { line, offset } })
const select = (line: number, from: number, to: number): ComfortSelection => ({ anchor: { line, offset: from }, head: { line, offset: to } })

describe('línea activa', () => {
  it('solo con la selección vacía', () => {
    expect(activeLineOf(caret(3, 2))).toBe(3)
    expect(activeLineOf(select(3, 0, 2))).toBeNull()
    expect(activeLineOf(null)).toBeNull()
  })
})

describe('coincidencias de la selección', () => {
  const lines = ['hola mundo hola', 'holanda hola_x hola', 'dijo hola.']

  it('solo con una palabra completa seleccionada', () => {
    expect(selectedWord(lines, select(0, 0, 4))).toMatchObject({ word: 'hola', line: 0, from: 0, to: 4 })
    expect(selectedWord(lines, select(0, 4, 0))).toMatchObject({ word: 'hola' })
    expect(selectedWord(lines, select(0, 0, 3))).toBeNull()
    expect(selectedWord(lines, select(0, 0, 5))).toBeNull()
    expect(selectedWord(lines, caret(0, 2))).toBeNull()
    expect(selectedWord(lines, { anchor: { line: 0, offset: 0 }, head: { line: 1, offset: 2 } })).toBeNull()
  })

  it('las demás apariciones como palabra completa, sin la propia', () => {
    expect(findSelectionMatches(lines, select(0, 0, 4))).toEqual([
      { line: 0, from: 11, to: 15 },
      { line: 1, from: 15, to: 19 },
      { line: 2, from: 5, to: 9 },
    ])
  })

  it('distingue mayúsculas, admite tildes y respeta el límite', () => {
    expect(findSelectionMatches(['Árbol árbol árbol'], select(0, 6, 11))).toEqual([{ line: 0, from: 12, to: 17 }])
    const many = Array.from({ length: 50 }, () => 'x x x')
    expect(findSelectionMatches(many, select(0, 0, 1), 10)).toHaveLength(10)
  })
})

describe('pareja de corchetes', () => {
  it('mira antes del cursor y luego después', () => {
    expect(matchBracket(['(a)'], 0, 1)).toEqual({ start: { line: 0, from: 0, to: 1 }, end: { line: 0, from: 2, to: 3 }, matched: true })
    expect(matchBracket(['(a)'], 0, 2)).toMatchObject({ start: { from: 2 }, end: { from: 0 }, matched: true })
    expect(matchBracket(['x (a)'], 0, 2)).toMatchObject({ start: { from: 2 }, end: { from: 4 } })
    expect(matchBracket(['abc'], 0, 1)).toBeNull()
  })

  it('anida y cruza líneas', () => {
    expect(matchBracket(['f({', '  [1, (2)]', '})'], 0, 3)).toMatchObject({ start: { from: 2 }, end: { line: 2, from: 0 }, matched: true })
    expect(matchBracket(['f({', '  [1, (2)]', '})'], 2, 2)).toMatchObject({ start: { line: 2, from: 1 }, end: { line: 0, from: 1 } })
  })

  it('sin pareja, o con una de otro tipo', () => {
    expect(matchBracket(['(abc'], 0, 1)).toEqual({ start: { line: 0, from: 0, to: 1 }, end: null, matched: false })
    expect(matchBracket(['(abc]'], 0, 1)).toMatchObject({ end: { from: 4 }, matched: false })
  })

  it('respeta el código en línea y los bloques de código', () => {
    expect(matchBracket(['(a `)` b)'], 0, 1)).toMatchObject({ end: { from: 8 }, matched: true })
    expect(matchBracket(['`(x)` )'], 0, 2)).toMatchObject({ end: { from: 3 }, matched: true })
    expect(matchBracket(['(', '```', ')', '```', ')'], 0, 1)).toMatchObject({ end: { line: 4 } })
    expect(matchBracket(['(', '```', '(', ')', '```'], 2, 1)).toMatchObject({ end: { line: 3 }, matched: true })
  })

  it('inlineCodeSpans ignora comillas sin cerrar y escapadas', () => {
    expect(inlineCodeSpans('a `b` ``c`d`` e')).toEqual([[2, 5], [6, 13]])
    expect(inlineCodeSpans('a ` b')).toEqual([])
    expect(inlineCodeSpans('\\`a`')).toEqual([])
  })
})

describe('guías de sangría y ajustes', () => {
  it('columnas y niveles con espacios y tabuladores', () => {
    expect(indentColumns('    x', 4)).toBe(4)
    expect(indentColumns('\t  x', 4)).toBe(6)
    expect(indentColumns('  \tx', 4)).toBe(4)
    expect(indentColumns('     ', 4)).toBe(0)
    expect(indentLevels('\t\tx', 4)).toBe(2)
    expect(indentLevels('   x', 4)).toBe(0)
  })

  it('indentUnit y tabSize', () => {
    expect(indentUnit(true, 4)).toBe('\t')
    expect(indentUnit(false, 2)).toBe('  ')
    expect(indentUnit(false, 99)).toBe('    ')
    expect(normalizeTabSize(8)).toBe(8)
    expect(normalizeTabSize(0)).toBe(4)
    expect(normalizeTabSize(2.5)).toBe(4)
  })

  it('altura del número: la de la línea si es de una fila', () => {
    expect(numberHeight(30, 29.6)).toBe(30)
    expect(numberHeight(90, 29.6)).toBe(29.6)
  })
})

describe('copiar con formato', () => {
  it('lleva la marca de Zafiro delante', () => {
    expect(markdownToClipboardHtml('hola').startsWith(OWN_HTML)).toBe(true)
  })

  it('encabezados, párrafos con saltos y separadores', () => {
    const html = markdownToClipboardHtml('# Título\n\nuna\ndos\n\n---')
    expect(html).toBe(`${OWN_HTML}<h1>Título</h1><p>una<br>dos</p><hr>`)
  })

  it('formato en línea, escapando el HTML', () => {
    expect(renderInline('**n** *c* ~~t~~ ==r== <b>x</b>')).toBe(
      '<strong>n</strong> <em>c</em> <del>t</del> <mark style="background: #fff3a3;">r</mark> &lt;b&gt;x&lt;/b&gt;',
    )
    expect(renderInline('***ambas*** y __n__ y _c_ pero snake_case_x')).toBe(
      '<strong><em>ambas</em></strong> y <strong>n</strong> y <em>c</em> pero snake_case_x',
    )
    expect(renderInline('<u>sub</u>')).toBe('<u>sub</u>')
  })

  it('código en línea sin procesar su interior', () => {
    expect(renderInline('usa `**x** <y>`')).toMatch(/^usa <code style="[^"]+">\*\*x\*\* &lt;y&gt;<\/code>$/)
  })

  it('enlaces, imágenes, enlaces wiki y URLs', () => {
    expect(renderInline('[**web**](https://a.com "T")')).toBe('<a href="https://a.com" title="T"><strong>web</strong></a>')
    expect(renderInline('![gato](img/g.png)')).toBe('<img src="img/g.png" alt="gato">')
    expect(renderInline('[[carpeta/Nota]] [[Nota|alias]] [[Nota#Sec]]')).toBe('Nota alias Nota &gt; Sec')
    expect(renderInline('ver https://x.com/a.')).toBe('ver <a href="https://x.com/a">https://x.com/a</a>.')
    expect(renderInline('[a](javascript:"x)')).not.toContain('"x')
  })

  it('listas anidadas, ordenadas y de tareas', () => {
    const html = markdownToClipboardHtml('- uno\n  - dentro\n- [x] hecha\n\n3. tres\n4. cuatro')
    expect(html).toBe(`${OWN_HTML}<ul><li>uno<ul><li>dentro</li></ul></li><li>☑ hecha</li></ul><ol start="3"><li>tres</li><li>cuatro</li></ol>`)
  })

  it('citas, callouts y bloques de código', () => {
    expect(markdownToClipboardHtml('> cita\n> **sigue**')).toMatch(/<blockquote style="[^"]+"><p>cita<br><strong>sigue<\/strong><\/p><\/blockquote>$/)
    expect(markdownToClipboardHtml('> [!warning] Ojo\n> texto')).toMatch(/<p><strong>Ojo<\/strong><\/p><p>texto<\/p>/)
    expect(markdownToClipboardHtml('```js\nif (a < b) {}\n```')).toMatch(/<pre style="[^"]+"><code>if \(a &lt; b\) \{\}<\/code><\/pre>$/)
  })

  it('tablas con alineación y sin frontmatter', () => {
    const html = markdownToClipboardHtml('---\ntitle: x\n---\n| A | B |\n| :-- | --: |\n| 1 | `a|b` |')
    expect(html).not.toContain('title')
    expect(html).toContain('<table')
    expect(html).toMatch(/<th style="[^"]+ text-align: left;">A<\/th>/)
    expect(html).toMatch(/<td style="[^"]+ text-align: right;"><code[^>]*>a\|b<\/code><\/td>/)
  })
})

// -----------------------------------------------------------------------------
// Controlador con un DOM falso: un `.live-line` por línea
// -----------------------------------------------------------------------------

interface FakeHost extends ComfortHost {
  lines: string[]
  selection: ComfortSelection | null
  render(): void
}

function fakeHost(lines: string[]): FakeHost {
  const wrapper = document.createElement('div')
  wrapper.className = 'veloxmd-wrapper'
  const root = document.createElement('div')
  root.className = 'live-editor'
  wrapper.appendChild(root)
  document.body.appendChild(wrapper)
  const host: FakeHost = {
    root,
    wrapper,
    lines,
    selection: null,
    getLines: () => host.lines,
    getSelection: () => host.selection,
    render() {
      root.replaceChildren(
        ...host.lines.map((text, index) => {
          const el = document.createElement('div')
          el.className = 'live-line'
          el.dataset.line = String(index)
          el.textContent = text
          return el
        }),
      )
    },
  }
  host.render()
  return host
}

describe('ComfortController', () => {
  const controllers: ComfortController[] = []
  const make = (host: ComfortHost, options?: Parameters<typeof ComfortController.prototype.setOptions>[0]) => {
    const controller = new ComfortController(host, options)
    controllers.push(controller)
    return controller
  }
  const line = (host: FakeHost, index: number) => host.root.children[index] as HTMLElement

  afterEach(() => {
    for (const controller of controllers.splice(0)) controller.destroy()
    document.body.replaceChildren()
  })

  it('valores por defecto como Obsidian', () => {
    expect(DEFAULT_COMFORT_OPTIONS).toMatchObject({ activeLine: true, indentGuides: true, lineNumbers: false, readableLineLength: true, useTab: true, tabSize: 4 })
  })

  it('marca la línea activa y la mueve con el cursor', () => {
    const host = fakeHost(['a', 'b', 'c'])
    host.selection = caret(1, 0)
    const controller = make(host)
    expect(line(host, 1).classList.contains('veloxmd-active-line')).toBe(true)
    host.selection = caret(2, 0)
    controller.onSelectionChange()
    expect(host.root.querySelectorAll('.veloxmd-active-line')).toHaveLength(1)
    expect(line(host, 2).classList.contains('veloxmd-active-line')).toBe(true)
    host.selection = select(2, 0, 1)
    controller.onSelectionChange()
    expect(host.root.querySelectorAll('.veloxmd-active-line')).toHaveLength(0)
  })

  it('vuelve a marcar tras un render que recrea las líneas', () => {
    const host = fakeHost(['a', 'b'])
    host.selection = caret(0, 0)
    const controller = make(host)
    host.render()
    controller.afterRender()
    expect(line(host, 0).classList.contains('veloxmd-active-line')).toBe(true)
  })

  it('guías: variable con los niveles en cada línea sangrada', () => {
    const host = fakeHost(['raíz', '\thijo', '\t\tnieto', '  poco'])
    make(host)
    expect(line(host, 0).classList.contains('veloxmd-indent-guides')).toBe(false)
    expect(line(host, 1).style.getPropertyValue('--veloxmd-indent-levels')).toBe('1')
    expect(line(host, 2).style.getPropertyValue('--veloxmd-indent-levels')).toBe('2')
    expect(line(host, 3).classList.contains('veloxmd-indent-guides')).toBe(false)
    expect(host.root.style.getPropertyValue('--veloxmd-indent-step')).not.toBe('')
    expect(line(host, 1).textContent).toBe('\thijo')
  })

  it('setOptions apaga y enciende guías, ancho legible y tab-size', () => {
    const host = fakeHost(['\tx'])
    const controller = make(host)
    expect(host.root.classList.contains('veloxmd-readable')).toBe(true)
    expect(host.root.style.getPropertyValue('--veloxmd-tab-size')).toBe('4')
    controller.setOptions({ indentGuides: false, readableLineLength: 820, tabSize: 2, useTab: false })
    expect(line(host, 0).classList.contains('veloxmd-indent-guides')).toBe(false)
    expect(host.root.style.getPropertyValue('--veloxmd-readable-width')).toBe('820px')
    expect(host.root.style.getPropertyValue('--veloxmd-tab-size')).toBe('2')
    expect(controller.getIndentUnit()).toBe('  ')
    controller.setOptions({ readableLineLength: false })
    expect(host.root.classList.contains('veloxmd-readable')).toBe(false)
  })

  it('números de línea: gutter aparte, sin las líneas plegadas', () => {
    const host = fakeHost(['uno', 'dos', 'tres'])
    host.selection = caret(2, 0)
    const controller = make(host, { lineNumbers: true })
    const gutter = host.wrapper.querySelector('.veloxmd-line-numbers')!
    expect(gutter).not.toBeNull()
    expect(host.root.contains(gutter)).toBe(false)
    expect(host.wrapper.classList.contains('veloxmd-with-line-numbers')).toBe(true)
    expect([...gutter.children].map((el) => el.textContent)).toEqual(['1', '2', '3'])
    expect(gutter.querySelector('.is-active')!.textContent).toBe('3')

    line(host, 1).classList.add('veloxmd-folded-hidden')
    controller.afterRender()
    expect([...gutter.children].map((el) => el.textContent)).toEqual(['1', '3'])

    controller.setOptions({ lineNumbers: false })
    expect(host.wrapper.querySelector('.veloxmd-line-numbers')).toBeNull()
    expect(host.wrapper.classList.contains('veloxmd-with-line-numbers')).toBe(false)
  })

  it('pinta coincidencias y corchetes con highlights (sin tocar el DOM)', () => {
    const host = fakeHost(['foo bar foo', 'f(foo)'])
    host.selection = select(0, 0, 3)
    const controller = make(host)
    expect(paintedCount('veloxmd-selection-match', controller)).toBe(2)
    host.selection = caret(1, 2)
    controller.onSelectionChange()
    expect(paintedCount('veloxmd-selection-match', controller)).toBe(0)
    expect(paintedCount('veloxmd-bracket-match', controller)).toBe(2)
    host.lines = ['f(foo']
    host.selection = caret(0, 2)
    host.render()
    controller.afterRender()
    expect(paintedCount('veloxmd-bracket-match', controller)).toBe(0)
    expect(paintedCount('veloxmd-bracket-nomatch', controller)).toBe(1)
    expect(host.root.innerHTML).toBe('<div class="live-line veloxmd-active-line" data-line="0">f(foo</div>')
  })

  it('las opciones apagan cada pintado', () => {
    const host = fakeHost(['foo foo (x)'])
    host.selection = select(0, 0, 3)
    const controller = make(host, { selectionMatches: false, bracketMatching: false, activeLine: false })
    expect(paintedCount('veloxmd-selection-match', controller)).toBe(0)
    host.selection = caret(0, 8)
    controller.onSelectionChange()
    expect(paintedCount('veloxmd-bracket-match', controller)).toBe(0)
    expect(host.root.querySelector('.veloxmd-active-line')).toBeNull()
  })

  it('destroy lo deja todo como estaba', () => {
    const host = fakeHost(['\tx (y)'])
    host.selection = caret(0, 3)
    const controller = make(host, { lineNumbers: true })
    controller.destroy()
    expect(host.root.querySelector('.veloxmd-active-line, .veloxmd-indent-guides')).toBeNull()
    expect(host.wrapper.querySelector('.veloxmd-line-numbers')).toBeNull()
    expect(host.root.classList.contains('veloxmd-readable')).toBe(false)
    expect(host.root.getAttribute('style') ?? '').toBe('')
    expect(paintedCount('veloxmd-bracket-match', controller)).toBe(0)
    controller.afterRender()
    expect(host.root.querySelector('.veloxmd-active-line')).toBeNull()
  })
})
