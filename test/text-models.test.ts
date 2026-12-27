import { describe, expect, it } from 'vitest'
import { calloutBase, calloutTitle, parseCallout } from '../src/features/callouts'
import { highlightLine, languageName, type CodeState } from '../src/features/code'
import { detailsRange, findDetails } from '../src/features/details'
import { footnoteTexts } from '../src/features/footnotes'
import { countWords, textStats } from '../src/features/stats'
import { toggleTaskLine } from '../src/features/tasks'
import { parseLiveDocumentPlus } from '../src/parse-block-plus'

const parse = (text: string) => parseLiveDocumentPlus(text.split('\n'))

describe('contar palabras', () => {
  it('números, guiones, apóstrofos y chino', () => {
    expect(countWords("uno e-mail don't 1.234,5 — ... 你好")).toBe(6)
    expect(countWords('')).toBe(0)
  })

  it('el frontmatter no cuenta, salvo en una selección', () => {
    const note = '---\ntags: a\n---\nhola tú'
    expect(textStats(note)).toEqual({ words: 2, characters: 7 })
    expect(textStats(note, { selection: true }).characters).toBe(note.length)
    expect(textStats('---\nsin cerrar').words).toBe(2)
  })
})

describe('avisos', () => {
  it('lee el tipo, el pliegue, los datos y el largo de la marca', () => {
    expect(parseCallout('[!WARNING]- Ojo')).toEqual({ type: 'warning', fold: '-', data: '', length: 12 })
    expect(parseCallout('[!mi tipo|ancho]')).toMatchObject({ type: 'mi-tipo', fold: '', data: 'ancho' })
    expect(parseCallout('[!nota]pegado')).toBeNull()
    expect(parseCallout('texto [!note]')).toBeNull()
  })

  it('título y familia', () => {
    expect(calloutTitle('mi-tipo')).toBe('Mi tipo')
    expect([calloutBase('caution'), calloutBase('faq'), calloutBase('inventado')]).toEqual(['warning', 'question', 'note'])
  })
})

describe('colorear código', () => {
  const paint = (code: string, language: string) => {
    let state: CodeState | null = null
    return code.split('\n').map((line) => {
      const result = highlightLine(line, language, state)
      state = result.state
      expect(result.segments.map(({ text }) => text).join('')).toBe(line)
      return result.segments.filter(({ token }) => token).map(({ text, token }) => `${token}:${text}`)
    })
  }

  it('el nombre del lenguaje', () => {
    expect(['js title="x"', '{.Python}', 'c++', '', undefined].map(languageName)).toEqual(['js', 'python', 'c++', '', ''])
  })

  it('palabras clave, cadenas, números y comentarios', () => {
    const [line] = paint('const a = "x" + 12 // fin', 'js')
    expect(line).toEqual(expect.arrayContaining(['keyword:const', 'string:"x"', 'number:12', 'comment:// fin']))
  })

  it('un comentario o una cadena siguen en la línea siguiente', () => {
    expect(paint('/* uno\ndos */ let a', 'js')).toEqual([['comment:/* uno'], expect.arrayContaining(['comment:dos */', 'keyword:let'])])
    expect(paint('a = """uno\ndos"""', 'py')[1]).toEqual(['string:dos"""'])
  })

  it('un lenguaje desconocido se queda como está', () => {
    expect(paint('let a = 1', 'inventado')).toEqual([[]])
  })

  it('no pierde un carácter en ningún lenguaje', () => {
    const code = 'a <b c="d\\"">/* x */ #e { f: "g" } \'h\' `i ${j}` -- k\n\t// l @m $n %o 0x1F 1e-3 """p\n- q: [r]\n[s]\n+t\n-u\n\\'
    for (const language of ['js', 'ts', 'py', 'rust', 'go', 'java', 'c', 'cpp', 'cs', 'php', 'ruby', 'sh', 'ps1', 'sql', 'html', 'xml', 'css', 'scss', 'json', 'yaml', 'toml', 'ini', 'diff', 'md', 'lua', 'kotlin', 'swift']) paint(code, language)
  })
})

describe('desplegables, notas al pie y tareas', () => {
  const nested = '<details>\n<summary>A</summary>\n<details>\n<summary>B</summary>\nx\n</details>\n</details>\n<details>\nsin cerrar'

  it('empareja los desplegables anidados y deja los que están a medias', () => {
    const parsed = parse(nested)
    expect(findDetails(parsed)).toEqual([{ open: 0, summary: 1, close: 6 }, { open: 2, summary: 3, close: 5 }])
    expect(detailsRange(parsed, 6)).toEqual([0, 7])
    expect(detailsRange(parsed, 3)).toEqual([2, 6])
    expect(detailsRange(parsed, 7)).toEqual([7, 8])
  })

  it('el texto de cada nota; la primera gana', () => {
    expect([...footnoteTexts(parse('a[^1]\n\n[^1]: **uno**\n[^Dos]: dos\n[^1]: otra'))]).toEqual([['1', 'uno'], ['dos', 'dos']])
  })

  it('cambia una casilla sin tocar el resto', () => {
    const toggle = (text: string) => toggleTaskLine(parse(text)[0])
    expect(toggle('- [ ] a [ ]')).toBe('- [x] a [ ]')
    expect(toggle('> 1. [x] a')).toBe('> 1. [ ] a')
    expect(toggle('- [-] a')).toBe('- [ ] a')
    expect(toggle('- a')).toBeNull()
  })
})
