import { describe, expect, it } from 'vitest'
import { DocumentParser, parseLiveDocumentPlus } from '../src/parse-block-plus.js'

const PIECES = [
  '', '', '', '   ', '# Título **uno**', 'texto con *énfasis', 'cierra* aquí [a][ref]', '- uno', '  - dos', '    sigue', '      código', '10. diez', '1) [ ] tarea',
  '```js', '```', '~~~', 'const a = `x`', '$$', 'x^2', '$$ y', '%%', 'oculto %%', '<!--', '-->', '---', '===', 'title: Hola', '> cita', '> [!tip]- Aviso', '> ```', '> - lista',
  '| a | b |', '|---|---|', '| 1 | 2 |', '<details>', '<summary>x</summary>', '</details>', '<div>', '</div>', '[ref]: https://x.com', '[otra]: y', '[^1]: nota', '    código', '\t- tab',
]

function random(seed: number): (n: number) => number {
  let x = (seed * 2654435761) >>> 0 || 1
  return (n) => {
    x ^= x << 13; x >>>= 0
    x ^= x >>> 17
    x ^= x << 5; x >>>= 0
    return x % n
  }
}

describe('análisis por partes', () => {
  it('da lo mismo que analizar la nota entera, edición tras edición', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const pick = random(seed)
      const piece = () => PIECES[pick(PIECES.length)]
      const parser = new DocumentParser()
      let lines = Array.from({ length: 5 + pick(40) }, piece)
      if (pick(4) === 0) lines.unshift('---')
      parser.parse(lines)
      for (let step = 0; step < 25; step++) {
        const at = pick(lines.length + 1)
        const removed = pick(3)
        const inserted = Array.from({ length: pick(3) }, piece)
        lines = [...lines.slice(0, at), ...inserted, ...lines.slice(at + removed)]
        if (lines.length === 0) lines = ['']
        expect(parser.parse(lines), `semilla ${seed}, paso ${step}\n${lines.join('\n')}`).toEqual(parseLiveDocumentPlus(lines))
      }
    }
  })

  it('no rehace lo que está lejos del cambio', () => {
    const lines = Array.from({ length: 900 }, (_, i) => (i % 3 === 2 ? '' : `párrafo **${i}**`))
    const parser = new DocumentParser()
    const before = parser.parse(lines)
    const next = [...lines]
    next[450] = 'otro texto'
    next.splice(451, 0, 'y una línea más')
    const after = parser.parse(next)
    expect(after[10]).toBe(before[10])
    expect(after[800]).toBe(before[799])
    expect(after[450]).not.toBe(before[450])
  })
})
