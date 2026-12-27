import { describe, expect, it } from 'vitest'
import {
  deleteText, groupAt, indentLines, lineRangeAt, moveByChar, moveByGroup, newlineAndIndent, type DeleteUnit,
} from '../src/features/typing/motion'
import type { TextEdit, TextState } from '../src/features/typing'

/** `|` es el cursor; `<` y `>` encierran una selección. */
function parse(text: string): TextState {
  if (!text.includes('|')) {
    const from = text.indexOf('<')
    const to = text.indexOf('>') - 1
    return { doc: text.replace(/[<>]/g, ''), anchor: from, head: to }
  }
  const at = text.indexOf('|')
  return { doc: text.replace('|', ''), anchor: at, head: at }
}

function show(state: TextState, edit: TextEdit | null): string | null {
  if (!edit) return null
  let doc = state.doc
  for (const { from, to, insert } of [...edit.changes].reverse()) doc = doc.slice(0, from) + insert + doc.slice(to)
  const [from, to] = [Math.min(edit.anchor, edit.head), Math.max(edit.anchor, edit.head)]
  return from === to ? `${doc.slice(0, from)}|${doc.slice(from)}` : `${doc.slice(0, from)}<${doc.slice(from, to)}>${doc.slice(to)}`
}

const erase = (text: string, direction: -1 | 1, unit: DeleteUnit = 'character') => show(parse(text), deleteText(parse(text), direction, unit))

describe('moverse', () => {
  it('un emoji, una familia o una letra con acento suelto son un solo paso', () => {
    for (const char of ['😀', '👨‍👩‍👧', '🇲🇽', 'e\u0301', '👍🏽']) {
      expect(moveByChar(`a${char}b`, 1, 1)).toBe(1 + char.length)
      expect(moveByChar(`a${char}b`, 1 + char.length, -1)).toBe(1)
    }
  })

  it('por palabras, cruzando el salto de línea', () => {
    const doc = 'uno dos.\n\ntres'
    expect([0, 3, 7, 8].map((pos) => moveByGroup(doc, pos, 1))).toEqual([3, 7, 8, 14])
    expect([14, 10, 7].map((pos) => moveByGroup(doc, pos, -1))).toEqual([10, 7, 4])
    expect(moveByGroup(doc, doc.length, 1)).toBe(doc.length)
  })

  it('doble y triple clic', () => {
    expect(groupAt('uno, dos', 1)).toEqual({ from: 0, to: 3 })
    expect(groupAt('uno, dos', 3, 1)).toEqual({ from: 3, to: 4 })
    expect(groupAt('uno, dos', 3, -1)).toEqual({ from: 0, to: 3 })
    expect(groupAt('a\n\nb', 2)).toEqual({ from: 2, to: 2 })
    expect(lineRangeAt('uno\ndos', 1)).toEqual({ from: 0, to: 4 })
    expect(lineRangeAt('uno\ndos', 5)).toEqual({ from: 4, to: 7 })
  })
})

describe('borrar', () => {
  it('por caracteres, por niveles de sangría y entre líneas', () => {
    expect(erase('a👨‍👩‍👧|b', -1)).toBe('a|b')
    expect(erase('    |x', -1)).toBe('  |x')
    expect(erase('   |x', -1)).toBe('  |x')
    expect(erase('\t\t|x', -1)).toBe('\t|x')
    expect(erase('uno\n|dos', -1)).toBe('uno|dos')
    expect(erase('uno|\ndos', 1)).toBe('uno|dos')
    expect(erase('|', -1)).toBeNull()
    expect(erase('|', 1)).toBeNull()
  })

  it('por palabras, sin salirse de la línea', () => {
    expect(erase('uno dos|', -1, 'word')).toBe('uno |')
    expect(erase('uno dos |', -1, 'word')).toBe('uno |')
    expect(erase('uno| dos tres', 1, 'word')).toBe('uno| tres')
    expect(erase('uno\ndos|', -1, 'word')).toBe('uno\n|')
    expect(erase('uno\n|dos', -1, 'word')).toBe('uno|dos')
  })

  it('hasta el borde de la línea; en el borde, la une con la vecina', () => {
    expect(erase('uno\ndos| tres', -1, 'line')).toBe('uno\n| tres')
    expect(erase('uno\ndos| tres', 1, 'line')).toBe('uno\ndos|')
    expect(erase('uno\n|dos', -1, 'line')).toBe('uno|dos')
  })

  it('con selección, solo la selección', () => {
    for (const unit of ['character', 'word', 'line'] as const) expect(erase('u<no\nd>os', -1, unit)).toBe('u|os')
  })
})

describe('Enter y sangría', () => {
  const enter = (text: string) => show(parse(text), newlineAndIndent(parse(text), '  '))
  const indent = (text: string, reverse = false) => show(parse(text), indentLines(parse(text), reverse, '  '))

  it('conserva la sangría y se come el espacio de la derecha', () => {
    expect(enter('  uno| dos')).toBe('  uno\n  |dos')
    expect(enter('  |')).toBe('\n  |')
    expect(enter('{|}')).toBe('{\n  |\n}')
    expect(enter('u<no d>os')).toBe('u\n|os')
  })

  it('sangra las líneas de la selección, sin tocar las vacías', () => {
    expect(indent('<uno\n\ndos>')).toBe('<  uno\n\n  dos>'.replace('<  ', '  <'))
    expect(indent('  u|no', true)).toBe('u|no')
    expect(indent('uno|', true)).toBeNull()
  })
})
