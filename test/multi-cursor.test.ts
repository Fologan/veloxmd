import { describe, expect, it } from 'vitest'
import { applyEdit, multiCursorEdit } from '../src/features/typing'

function run(doc: string, carets: number[], op: Parameters<typeof multiCursorEdit>[2]) {
  const result = multiCursorEdit(doc, carets.map((pos) => ({ anchor: pos, head: pos })), op)
  return { doc: applyEdit(doc, { changes: result.changes, anchor: 0, head: 0 }), carets: result.carets }
}

describe('varios cursores', () => {
  it('escribe en todos', () => {
    expect(run('ab\ncd\nef', [1, 4, 7], { kind: 'insert', text: 'X' })).toEqual({ doc: 'aXb\ncXd\neXf', carets: [2, 6, 10] })
  })
  it('borra hacia atrás en todos', () => {
    expect(run('ab\ncd', [2, 5], { kind: 'deleteBackward' })).toEqual({ doc: 'a\nc', carets: [1, 3] })
  })
  it('borra hacia delante en todos', () => {
    expect(run('ab\ncd', [0, 3], { kind: 'deleteForward' })).toEqual({ doc: 'b\nd', carets: [0, 2] })
  })
  it('Enter en todos', () => {
    expect(run('a b', [1, 3], { kind: 'insert', text: '\n' })).toEqual({ doc: 'a\n b\n', carets: [2, 5] })
  })
  it('cursores que se encuentran se funden', () => {
    expect(run('abc', [1, 2], { kind: 'deleteBackward' }).doc).toBe('c')
  })
  it('respeta los emoji', () => {
    expect(run('a😀\nb😀', [3, 7], { kind: 'deleteBackward' }).doc).toBe('a\nb')
  })
  it('el orden de entrada se conserva', () => {
    expect(run('ab\ncd', [4, 1], { kind: 'insert', text: '-' }).carets).toEqual([6, 2])
  })
})

import { allOccurrences, nextOccurrence, wordRangeAt } from '../src/features/typing'

describe('apariciones', () => {
  it('palabra bajo el cursor', () => {
    expect(wordRangeAt('hola mundo', 6)).toEqual({ from: 5, to: 10 })
    expect(wordRangeAt('a  b', 2)).toBeNull()
  })
  it('siguiente aparición, dando la vuelta', () => {
    const doc = 'gato y gato y gato'
    expect(nextOccurrence(doc, 'gato', 4, [{ from: 0, to: 4 }])).toEqual({ from: 7, to: 11 })
    expect(nextOccurrence(doc, 'gato', 18, [{ from: 7, to: 11 }, { from: 14, to: 18 }])).toEqual({ from: 0, to: 4 })
  })
  it('palabra completa no coge trozos', () => {
    expect(nextOccurrence('gato gatos gato', 'gato', 4, [{ from: 0, to: 4 }], true)).toEqual({ from: 11, to: 15 })
  })
  it('todas', () => {
    expect(allOccurrences('ab ab ab', 'ab').map((r) => r.from)).toEqual([0, 3, 6])
  })
})
