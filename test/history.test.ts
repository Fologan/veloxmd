import { describe, expect, it } from 'vitest'
import { DocumentMemory } from '../src/document-memory'
import { History, lineDiff, type EditKind, type HistorySelection } from '../src/history'

const at = (line: number, offset: number): HistorySelection => ({ anchor: { line, offset }, focus: { line, offset } })

/** Un editor mínimo: aplica cada texto y lo apunta en el historial. */
function session(text: string, selection = at(0, text.length)) {
  const history = new History()
  let [lines, caret, now] = [text.split('\n'), selection, 1000]
  return {
    history,
    text: () => lines.join('\n'),
    caret: () => caret,
    edit(next: string, after: HistorySelection, kind: EditKind = 'type', wait = 50) {
      now += wait
      history.record(lines, next.split('\n'), { before: caret, after }, kind, now)
      lines = next.split('\n')
      caret = after
    },
    move(next: HistorySelection) { caret = next },
    step(which: 'undo' | 'redo') {
      const result = history[which](lines)
      if (!result) return false
      lines = result.lines
      caret = result.selection!
      return true
    },
  }
}

describe('lineDiff', () => {
  it('solo el tramo que cambia', () => {
    expect(lineDiff(['a', 'b', 'c'], ['a', 'x', 'y', 'c'])).toEqual({ at: 1, removed: ['b'], inserted: ['x', 'y'] })
    expect(lineDiff(['a', 'a'], ['a', 'a', 'a'])).toEqual({ at: 2, removed: [], inserted: ['a'] })
    expect(lineDiff(['a'], ['a'])).toBeNull()
  })
})

describe('History', () => {
  it('lo tecleado seguido es un solo paso, y deshacer devuelve el cursor', () => {
    const s = session('')
    s.edit('h', at(0, 1))
    s.edit('ho', at(0, 2))
    s.edit('hola', at(0, 4))
    s.step('undo')
    expect([s.text(), s.caret()]).toEqual(['', at(0, 0)])
    s.step('redo')
    expect([s.text(), s.caret()]).toEqual(['hola', at(0, 4)])
  })

  it('una pausa, mover el cursor u otra acción abren un paso nuevo', () => {
    const s = session('')
    s.edit('a', at(0, 1))
    s.edit('ab', at(0, 2), 'type', 900)
    s.move(at(0, 0))
    s.edit('xab', at(0, 1))
    s.edit('**xab**', at(0, 3), 'other')
    s.edit('**xyab**', at(0, 4))
    for (const text of ['**xab**', 'xab', 'ab', 'a', '']) {
      s.step('undo')
      expect(s.text()).toBe(text)
    }
    expect(s.step('undo')).toBe(false)
  })

  it('Enter abre un paso al que se une lo que se escribe detrás', () => {
    const s = session('uno')
    s.edit('uno\n', at(1, 0), 'newline')
    s.edit('uno\nd', at(1, 1))
    s.edit('uno\ndo', at(1, 2))
    s.step('undo')
    expect(s.text()).toBe('uno')
    expect(s.history.canUndo()).toBe(false)
  })

  it('escribir después de deshacer olvida lo que se podía rehacer', () => {
    const s = session('')
    s.edit('a', at(0, 1))
    s.step('undo')
    s.edit('b', at(0, 1))
    expect(s.history.canRedo()).toBe(false)
  })

  it('un arreglo automático se deshace junto con lo que lo provocó', () => {
    const s = session('| a |')
    s.edit('| ab |', at(0, 4), 'other')
    s.history.amend(['| ab |'], ['| ab  |'], { after: null })
    expect(s.history.undo(['| ab  |'])!.lines).toEqual(['| a |'])
    expect(s.history.canUndo()).toBe(false)
  })

  it('escribir y borrar lo mismo no deja un paso vacío', () => {
    const s = session('')
    s.edit('a', at(0, 1))
    s.edit('', at(0, 0), 'delete')
    expect(s.history.canUndo()).toBe(false)
  })
})

describe('DocumentMemory', () => {
  const state = (text: string) => ({ text, history: 0, selection: null })

  it('solo vuelve si el texto es el mismo, y olvida el documento más antiguo', () => {
    const memory = new DocumentMemory<number>()
    memory.keep('a', state('a'))
    expect(memory.recall('a', 'a')).toEqual(state('a'))
    expect(memory.recall('a', 'cambiado fuera')).toBeNull()
    for (let i = 0; i < 20; i++) memory.keep(String(i), state(''))
    expect(memory.recall('a', 'a')).toBeNull()
    expect(memory.recall('0', '')).not.toBeNull()
  })
})
