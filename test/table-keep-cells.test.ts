import { describe, expect, it } from 'vitest'
import { parseLiveDocumentPlus } from '../src/parse-block-plus'
import { cellsOf, columnsOf, cutCells, emptyRow, fillRow, forCell } from '../src/features/tables/text/cells'
import { fitting, formatCells, keepCells, placeTable } from '../src/features/tables/text/keep-cells'

// Las celdas de una tabla en su texto, y las ediciones que las conservan
// (`features/tables/text/`). En los textos, `^` marca lo elegido o el cursor.

describe('las celdas de una fila', () => {
  /** Lo que dice cada celda. */
  const read = (line) => cellsOf(line).map(({ from, to }) => line.slice(from, to))

  it('las celdas de una fila, con sus barras de fuera y sin ellas', () => {
    expect(read('| Ann | 30 | Rome |')).toEqual(['Ann', '30', 'Rome'])
    expect(read('|Ann|30|Rome|')).toEqual(['Ann', '30', 'Rome'])
    expect(read('Ann | 30 | Rome')).toEqual(['Ann', '30', 'Rome'])
    expect(read('| Ann | 30')).toEqual(['Ann', '30'])
    expect(read('Ann | 30 |')).toEqual(['Ann', '30'])
    expect(read('| Ann | 30 |   ')).toEqual(['Ann', '30'])
  })

  it('las celdas de una tabla dibujada con líneas, en una cita y en una lista', () => {
    expect(read('│ Ann  │ 30 │')).toEqual(['Ann', '30'])
    expect(read('║ Ann  ║ 30 ║')).toEqual(['Ann', '30'])
    expect(read('> | Ann | 30 |')).toEqual(['Ann', '30'])
    expect(read('    | Ann | 30 |')).toEqual(['Ann', '30'])
  })

  it('una barra con `\\` delante es parte de lo que dice la celda', () => {
    expect(read('| a \\| b | c |')).toEqual(['a \\| b', 'c'])
    expect(read('| a \\\\| b |')).toEqual(['a \\\\', 'b'])
  })

  it('en una celda vacía se escribe tras su primer espacio', () => {
    expect(cellsOf('|     |  |')).toEqual([{ start: 1, end: 6, from: 2, to: 2 }, { start: 7, end: 9, from: 8, to: 8 }])
    expect(cellsOf('||')).toEqual([{ start: 1, end: 1, from: 1, to: 1 }])
  })

  it('una línea sin barras no tiene celdas', () => {
    expect(cellsOf('Ann and Bob')).toEqual([])
    expect(cellsOf('')).toEqual([])
  })

  it('una fila vacía es tan ancha como aquella de la que sale', () => {
    expect(emptyRow('| Ann | 30 |', 2)).toBe('|     |    |')
    expect(emptyRow('> | a \\| b | c |', 2)).toBe('> |        |   |')
    expect(emptyRow('│ Ann │ 30 │', 2)).toBe('│     │    │')
  })

  it('una fila vacía tiene todas sus celdas y las barras de fuera', () => {
    expect(emptyRow('Ann | 30', 2)).toBe('|    |   |')
    expect(emptyRow('| pear |', 3)).toBe('|      |     |     |')
    expect(emptyRow('| a | b | c |', 2)).toBe('|   |   |')
    expect(emptyRow('||', 1)).toBe('| |')
  })

  it('las columnas de una tabla son las de la línea de debajo del encabezado', () => {
    expect(columnsOf('| --- | :-: | --: |')).toBe(3)
    expect(columnsOf('--- | ---')).toBe(2)
    expect(columnsOf('> |---|---|')).toBe(2)
    expect(columnsOf('├────┼────┤')).toBe(2)
    expect(columnsOf('╠════╬════╣')).toBe(2)
    expect(columnsOf('---')).toBe(1)
  })

  it('las celdas que le faltan a una fila van a su final', () => {
    expect(fillRow('| pear |', 3)).toBe('| pear |     |     |')
    expect(fillRow('pear | 2', 3)).toBe('pear | 2 |     |')
    expect(fillRow('│ pear │', 2)).toBe('│ pear │     │')
    expect(fillRow('| a | b |', 2)).toBe('| a | b |')
  })

  /** Cambia lo que hay entre los dos `^`. Da la fila como queda, con `^` donde va el cursor. */
  function cut(marked, insert = '') {
    const [before, inside, rest] = marked.split('^')
    const { changes, at } = cutCells(before + inside + rest, before.length, (before + inside).length, insert)
    const row = changes.reduceRight((row, { from, to, insert }) => row.slice(0, from) + insert + row.slice(to), before + inside + rest)
    return `${row.slice(0, at + insert.length)}^${row.slice(at + insert.length)}`
  }

  it('una fila que se cambia por encima de sus barras las conserva', () => {
    expect(cut('| ^Ann | 30^ | Rome |')).toBe('| ^ |  | Rome |')
    expect(cut('| ^Ann | 30^ | Rome |', 'x')).toBe('| x^ |  | Rome |')
    expect(cut('| A^nn | 3^0 | Rome |', 'x')).toBe('| Ax^ | 0 | Rome |')
    expect(cut('| Ann^ | ^30 | Rome |', 'x')).toBe('| Annx^ | 30 | Rome |')
    expect(cut('^| Ann | 30 | Rome |^', 'x')).toBe('| x^ |  |  |')
    expect(cut('| a \\| ^b | c^ |')).toBe('| a \\| ^ |  |')
    // En una sola celda, como en cualquier otro sitio.
    expect(cut('| Ann^  ^ | 30 |')).toBe('| Ann^ | 30 |')
    expect(cut('| ^Ann^ | 30 |', 'Bob')).toBe('| Bob^ | 30 |')
  })

  it('sin las barras de fuera, una fila las gana cuando se vacía una celda del borde', () => {
    expect(cut('^Ann^ | 30')).toBe('| ^ | 30 |')
    expect(cut('^Ann | 30^')).toBe('| ^ |  |')
    expect(cut('Ann | ^30^')).toBe('Ann | ^ |')
    expect(cut('A^nn | 30^')).toBe('A^ |  |')
    // Una barra que es texto se va entera.
    expect(cut('| a \\^|^ b | 30 |')).toBe('| a ^ b | 30 |')
    expect(cut('| a ^\\^| b | 30 |')).toBe('| a ^ b | 30 |')
    expect(cut('| ^a | 30 \\^| b |')).toBe('| ^ |  b |')
    // Y la que cierra la celda no pasa a ser texto.
    expect(cut('|a^^|30|', '\\')).toBe('|a\\^ |30|')
    expect(cut('| a\\^ ^| 30 |')).toBe('| a\\^ | 30 |')
    expect(cut('| a\\\\^ ^| 30 |')).toBe('| a\\\\^| 30 |')
    expect(cutCells('Ann | 30', 6, 8, '', true)).toEqual({ changes: [{ from: 6, to: 8, insert: '' }], at: 6 })
    expect(cut('^Ann^ | 30', 'Bob')).toBe('Bob^ | 30')
  })

  it('lo que se pega en una celda es una sola pieza', () => {
    expect(forCell(' years\nand a half\n')).toBe(' years and a half')
    expect(forCell('cat log | grep error')).toBe('cat log \\| grep error')
    expect(forCell('a \\| b')).toBe('a \\| b')
    expect(forCell(' | grep error')).toBe(' \\| grep error')
    expect(forCell('-')).toBe('-')
    expect(forCell('one\n\n---\n\ntwo')).toBe('one --- two')
  })

  it('de una tabla que se pega en una celda, lo que dicen sus celdas', () => {
    expect(forCell('| 30 |\n| --- |')).toBe('30')
    expect(forCell('| a | b |\n| :-- | --: |\n| c \\| d | e |\n')).toBe('a b c \\| d e')
    expect(forCell('┌───┬───┐\n│ a │ b │\n├───┼───┤\n│ c │ d │\n└───┴───┘')).toBe('a b c d')
  })
})

describe('ediciones que conservan las celdas', () => {
  const TABLE = '| name | age |\n| --- | --- |\n| Ann | 30 |\n| Bob | 40 |\n| Cy | 5 |'
  const NOTE = `Intro\n\n${TABLE}\n\nend`

  const noteOf = (text) => {
    const lines = text.split('\n')
    const kinds = parseLiveDocumentPlus(lines).map(({ blockType }) => blockType)
    return { lines, kindOf: (line) => ({ 'table-header': 'header', 'table-separator': 'dashes', 'table-row': 'body' })[kinds[line]] }
  }

  /** Escribe `insert` sobre lo que hay entre los dos `^`. Da el texto con `^` donde queda el cursor. */
  function write(marked, insert = '', options) {
    const [before, inside, rest] = marked.split('^')
    const text = before + inside + rest
    const [from, to] = [before.length, (before + inside).length]
    const edit = { changes: [{ from, to, insert }], anchor: from + insert.length, head: from + insert.length }
    const kept = keepCells(noteOf(text), edit, options)
    if (!kept) return null
    const after = kept.changes.reduceRight((note, { from, to, insert }) => note.slice(0, from) + insert + note.slice(to), text)
    return `${after.slice(0, kept.head)}^${after.slice(kept.head)}`
  }

  /** La nota, cambiada en algunos sitios. */
  const note = (...changes) => changes.reduce((text, [from, to]) => {
    expect(text.includes(from), from).toBeTruthy()
    return text.replace(from, () => to)
  }, NOTE)

  it('sobre unas celdas de una fila, cada una da lo que se eligió de ella', () => {
    expect(write(note(['Ann | 30', '^Ann | 30^']), 'x')).toBe(note(['Ann | 30', 'x^ | ']))
    expect(write(note(['Ann | 30', 'A^nn | 3^0']))).toBe(note(['Ann | 30', 'A^ | 0']))
  })

  it('sobre unas filas, se quedan en su sitio', () => {
    expect(write(note(['Ann', 'A^nn'], ['40', '4^0']), 'x')).toBe(note(['Ann | 30 ', 'Ax^ |  '], ['Bob | 40', ' | 0']))
    // Desde el encabezado, los guiones no son celda de nadie.
    expect(write(note(['name', '^name'], ['Ann', 'Ann^']))).toBe(note(['name | age', '^ | '], ['Ann', '']))
  })

  it('las filas elegidas enteras se van', () => {
    // Se sigue en una celda de la fila de al lado.
    expect(write(note(['| Ann', '^| Ann'], ['| Cy', '^| Cy']))).toBe(note(['Ann | 30 |\n| Bob | 40 |\n| ', '^']))
    expect(write(note(['30 |', '30 |^'], ['5 |', '5 |^']))).toBe(note(['30 |\n| Bob | 40 |\n| Cy | 5 |', '30^ |']))
    // Si hay algo en su lugar, va en la primera.
    expect(write(note(['| Ann', '^| Ann'], ['| Bob', '^| Bob']), 'x')).toBe(note(['Ann | 30', 'x^ | ']))
    // El encabezado no: lo demás no sería una tabla.
    expect(write(note(['| name', '^| name'], ['| Ann', '^| Ann']))).toBe(note(['name | age', '^ | ']))
  })

  it('lo que queda justo debajo de una tabla no se convierte en otra fila', () => {
    expect(write(note(['| Cy', '^| Cy'], ['end', 'e^nd']))).toBe(note(['| Cy | 5 |\n\nend', '\n^nd']))
    expect(write(note(['| Cy', '^| Cy'], ['end', 'end^']), 'x')).toBe(note(['| Cy | 5 |\n\nend', '\nx^']))
    expect(write(note(['| Cy', '^| Cy'], ['end', 'end^']), '\nx')).toBe(note(['| Cy | 5 |\n\nend', '\nx^']))
    expect(write(note(['5 |', '5 |^'], ['end', 'e^nd']))).toBe(note(['5 |\n\nend', '5^ |\n\nnd']))
  })

  it('lo que hay debajo de una tabla se va, hasta su última fila', () => {
    expect(write(note(['5 |\n\nend', '5 |^\n^\nend']))).toBe(note(['5 |\n\nend', '5^ |\nend']))
    expect(write(note(['5 |', '5 |^'], ['end', 'end^']))).toBe(note(['5 |\n\nend', '5^ |']))
    expect(write(note(['5 |', '5 |^'], ['end', 'end^']), 'x')).toBe(note(['5 |\n\nend', '5x^ |\n']))
    expect(write('| a |\n| --- |^\n^')).toBe('| a^ |\n| --- |')
  })

  it('una tabla elegida entera se va', () => {
    expect(write(note(['| name', '^| name'], ['5 |', '5 |^']), 'x')).toBe('Intro\n\nx^\n\nend')
    expect(write(note(['Intro', '^Intro'], ['end', 'end^']))).toBe('^')
    expect(write(note(['Intro', 'In^tro'], ['end', 'e^nd']), 'x')).toBe('Inx^nd')
  })

  it('desde el texto de encima hasta dentro de una tabla', () => {
    expect(write(note(['Intro', 'In^tro'], ['30', '3^0']), 'x')).toBe(note(['Intro\n\n', 'Inx^\n'], ['name | age', ' | '], ['Ann | 30', ' | 0']))
    expect(write(note(['Intro', 'In^tro'], ['| name', '^| name']), 'x')).toBe(note(['Intro\n\n', 'Inx^\n']))
    expect(write(note(['\n| name', '^\n^| name']))).toBe(null)
  })

  it('desde dentro de una tabla hasta el texto de debajo', () => {
    expect(write(note(['40', '4^0'], ['end', 'en^d']), 'x')).toBe(note(['40', '4x^'], ['Cy | 5', ' | '], ['\n\nend', '\n\nd']))
    expect(write(note(['| Bob', '^| Bob'], ['end', 'en^d']))).toBe('Intro\n\n| name | age |\n| --- | --- |\n| Ann | 30 |\n\n^d')
  })

  it('de una tabla a otra, sigue habiendo algo entre ellas', () => {
    const two = (a, b) => `| a | b |\n| --- | --- |\n| ${a} |\n\ntext\n\n| c | d |\n| --- | --- |\n| ${b} |`
    expect(write(two('1 | 2', '3 | 4').replace('| 1', '^| 1').replace('| d |', '| d |^'))).toBe(two('^ | ', '3 | 4').replace('\n\ntext\n\n| c | d', '\n\n|  | '))
    expect(write(two('1 | ^2', '3 | 4').replace('| d', '|^ d'), 'x')).toBe(two('1 | x^', '3 | 4').replace('\n\ntext\n\n| c', '\n\n| '))
  })

  it('una o más líneas donde van las filas se quedan como vienen', () => {
    expect(write(note(['30 |', '30 |^^']), '\n|  |  |')).toBe(note(['30 |', '30 |\n|  | ^ |']))
    expect(write(note(['| Ann', '^^| Ann']), '|  |  |\n')).toBe(note(['| Ann', '|  | ^ |\n| Ann']))
    // A mano, una fila crece por su final.
    expect(write(note(['30 |', '30 |^^']), ' R')).toBe(note(['30 |', '30 | R^']))
    expect(write(note(['| Cy | 5 |', '^| Cy | 5 |^']), '\n')).toBe(note(['| Cy | 5 |', '\n^']))
    expect(write(note(['| Ann', '^| Ann'], ['40 |', '40 |^']), '| Bob | 40 |\n| Ann | 30 |')).toBe(note(['| Ann | 30 |\n| Bob | 40 |', '| Bob | 40 |\n| Ann | 30 |^']))
  })

  it('las filas pegadas no traen guiones ni líneas vacías, y tienen tantas celdas como columnas hay', () => {
    const pasted = '| Eva |\n| --- |\n| Lu | 7 |\n'
    expect(write(note(['| Ann', '^^| Ann']), pasted)).toBe(note(['| Ann', '| Eva |     |\n| Lu | 7^ |\n| Ann']))
    expect(write(note(['30 |', '30 |^^']), `\n${pasted}`)).toBe(note(['30 |', '30 |\n| Eva |     |\n| Lu | 7^ |']))
    expect(write(note(['| Bob | 40 |', '^| Bob | 40 |^']), pasted)).toBe(note(['| Bob | 40 |', '| Eva |     |\n| Lu | 7^ |']))
    // Hasta el texto de debajo, que no es otra fila.
    expect(write(note(['| Cy', '^| Cy'], ['end', '^end']), pasted)).toBe(note(['| Cy | 5 |', '| Eva |     |\n| Lu | 7^ |']))
    // Entre el encabezado y sus guiones, tampoco.
    expect(write(note(['age |', 'age |^^']), '\n| Eva | 7 |')).toBe(note(['age', 'ageEva 7^']))
    // En un encabezado no caben: son su texto.
    expect(write(note(['| name', '^^| name']), pasted)).toBe(note(['| name', '| Eva Lu 7^name']))
    // Ni en la línea de guiones, ni delante de ella.
    expect(write(note(['| ---', '^^| ---']), pasted)).toBe(note(['name', 'nameEva Lu 7^']))
    // Desde el texto de encima: otra tabla, no más filas de esta.
    expect(write(note(['Intro', '^Intro'], ['Ann', 'Ann^']), '| x |\n| - |')).toBe(`| x |\n| - |^\n\n${TABLE}\n\nend`.replace('name | age', ' | ').replace('Ann', ''))
  })

  it('un texto con su salto de línea al principio de una tabla va encima de ella', () => {
    expect(write(note(['| name', '^^| name']), 'x\n')).toBe(note(['| name', 'x\n^| name']))
    expect(write(note(['| name', '^^| name']), 'x')).toBe(note(['| name', '| x^name']))
  })

  it('lo elegido hasta el principio de una fila no se la lleva', () => {
    expect(write(note(['| --- | --- |\n', '^| --- | --- |\n^']), 'x')).toBe(note(['name', 'namex^']))
    expect(write(note(['Ann | 30 |\n', 'A^nn | 30 |\n^']), 'x')).toBe(note(['Ann | 30', 'Ax^ | ']))
  })

  it('en el texto de una celda, y fuera de las tablas, la edición es la que era', () => {
    for (const marked of [note(['Ann', '^Ann^']), note(['Ann', 'Ann^^']), note(['Intro', 'In^tro^']), note(['|\n| Bob', '^|^\n| Bob'])]) {
      const [before, inside] = marked.split('^')
      const edit = { changes: [{ from: before.length, to: (before + inside).length, insert: 'x' }], anchor: 0, head: 1 }
      if (inside === '|') edit.changes[0].insert = ''
      expect(keepCells(noteOf(marked.replaceAll('^', '')), edit)).toBe(edit)
    }
    const some = { changes: [{ from: 0, to: 0, insert: 'a' }, { from: NOTE.indexOf('Ann'), to: NOTE.indexOf('Ann') + 2, insert: 'bc' }], anchor: 0, head: 0 }
    expect(keepCells(noteOf(NOTE), some)).toBe(some)
  })

  it('entre los guiones se elige cómo se alinea una columna, y las palabras van a su encabezado', () => {
    for (const written of [':', '-', '|', '']) expect(write(note(['| --- |', '| -^-^- |']), written)).toBe(note(['| --- |', `| -${written}^- |`]))
    // Lo que dejaría de ser una tabla no hace nada.
    for (const [chosen, written] of [['| -^-^- |', ' '], ['| -^^-- |', ' '], ['| ^---^ |', ''], ['| -^^-- |', ':']]) expect(write(note(['| --- |', chosen]), written)).toBe(null)
    // Sin barras de fuera, el motor pide tres guiones.
    const bare = (line) => `a | b\n${line}\n1 | 2`
    expect(write(bare('-^-^- | ---'))).toBe(null)
    expect(write(bare('-^-^-- | ---'))).toBe(bare('-^-- | ---'))
    expect(write(bare('^^--- | ---'), ':')).toBe(bare(':^--- | ---'))
    // También admite algunos con espacios: esos se pueden cambiar.
    expect(write(bare(': ^^--- | ---'), '-')).toBe(bare(': -^--- | ---'))
    expect(write(note(['| --- | --- |', '| ^---^ | --- |']), 'x')).toBe(note(['name', 'namex^']))
    expect(write(note(['| --- | --- |', '| --- | -^^-- |']), 'x')).toBe(note(['age', 'agex^']))
    expect(write(note(['| --- |\n', '| --- |^^\n']), ' x')).toBe(note(['| --- |\n', '| --- | x^\n']))
    // Las rayas de una dibujada no son para escribir.
    const drawn = (line, name = 'a') => `┌───┬───┐\n│ ${name} │ b │\n${line}\n│ 1 │ 2 │\n└───┴───┘`
    expect(write(drawn('├─^─^─┼───┤'), 'x')).toBe(drawn('├───┼───┤', 'ax^'))
    expect(keepCells(noteOf(drawn('├───┼───┤')), { changes: [{ from: 22, to: 23, insert: '' }], anchor: 22, head: 22 })).toBe(null)
  })

  it('varios cambios a la vez: cada uno conserva las celdas, y el cursor va con el suyo', () => {
    const at = (words) => NOTE.indexOf(words)
    const run = (changes, head, options) => {
      const { changes: kept, head: caret } = keepCells(noteOf(NOTE), { changes, anchor: head, head }, options)
      const text = kept.reduceRight((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), NOTE)
      return `${text.slice(0, caret)}^${text.slice(caret)}`
    }
    // Las dos mitades de una barra que es texto son una sola cosa.
    const text = NOTE.replace('Ann', 'A\\|n')
    const bar = text.indexOf('\\')
    const cut = (...places) => {
      const changes = places.map(([from, to]) => ({ from, to, insert: '' }))
      return keepCells(noteOf(text), { changes, anchor: bar, head: bar }).changes.reduceRight((text, { from, to }) => text.slice(0, from) + text.slice(to), text)
    }
    expect(cut([bar, bar + 1])).toBe(text.replace('\\|', ''))
    expect(cut([bar, bar + 1], [bar + 1, bar + 2])).toBe(text.replace('\\|', ''))
    expect(cut([bar - 1, bar + 1], [bar + 1, bar + 3])).toBe(text.replace('A\\|n', ''))
    // Algo para cada mitad: no hay forma de saber para qué.
    expect(keepCells(noteOf(text), { changes: [{ from: bar, to: bar + 1, insert: 'x' }, { from: bar + 1, to: bar + 2, insert: 'y' }], anchor: bar, head: bar })).toBe(null)
    // Línea a línea hasta el texto de debajo: lo que queda no acaba en una fila.
    const end = NOTE.indexOf('\n\nend')
    expect(run([{ from: end, to: end + 1, insert: '' }, { from: end + 1, to: end + 2, insert: '' }], end)).toBe(note(['5 |\n\nend', '5^ |\n\nend']))
    // Dos celdas que se mueven al final de otra.
    const moved = [{ from: at('Ann'), to: at('Ann') + 8, insert: '' }, { from: at('40') + 2, to: at('40') + 2, insert: 'Ann | 30' }]
    expect(run(moved, at('40') + 2, { pasted: true })).toBe(note(['Ann | 30', ' | '], ['40', '40Ann \\| 30^']))
    // Y con el cursor delante de ellas, o detrás.
    expect(run(moved, 0, { pasted: true })).toBe(`^${note(['Ann | 30', ' | '], ['40', '40Ann \\| 30'])}`)
    expect(run(moved, NOTE.length, { pasted: true })).toBe(`${note(['Ann | 30', ' | '], ['40', '40Ann \\| 30'])}^`)
    // Un comando sabe dónde escribir, pero no qué borra.
    const rule = [{ from: at('| Ann'), to: at('| Ann'), insert: '> ' }, { from: at('Bob'), to: at('Bob') + 8, insert: '' }]
    expect(run(rule, 0, { command: true })).toBe(`^${note(['| Ann', '> | Ann'], ['Bob | 40', ' | '])}`)
  })

  it('con miles de sitios a la vez no tarda', () => {
    const text = `${TABLE}\n\n`.repeat(2000)
    const changes = [...text.matchAll(/n/g)].map(({ index }) => ({ from: index, to: index + 1, insert: 'm|m' }))
    const others = changes.map(({ from }, i) => from + 3 + i * 2)
    const started = performance.now()
    const kept = keepCells(noteOf(text), { changes, anchor: 0, head: 0, others }, { pasted: true, repeated: true })
    expect(kept.changes.length).toBe(6000)
    expect(kept.others.at(-1)).toBe(text.lastIndexOf('n') + 4 + 5999 * 3)
    expect(performance.now() - started < 3000, `${performance.now() - started} ms`).toBeTruthy()
  })

  it('el mismo cambio en muchos sitios deja los guiones en paz, y cada cursor va con su texto', () => {
    const text = 'a-b\n\n| x-y | b |\n| --- | --- |\n| 1-2 | - |\n\nend'
    const all = [...text.matchAll(/-/g)].map(({ index }) => index)
    /** What is left, with a `^` for each cursor. */
    const inAll = (places, insert, options = { repeated: true }) => {
      const changes = places.map((from) => ({ from, to: from + 1, insert }))
      const others = changes.map(({ from }, i) => from + insert.length + i * (insert.length - 1))
      const kept = keepCells(noteOf(text), { changes, anchor: others[0], head: others[0], others }, { pasted: true, ...options })
      const after = kept.changes.reduceRight((note, { from, to, insert }) => note.slice(0, from) + insert + note.slice(to), text)
      return [...new Set(kept.others)].sort((a, b) => b - a).reduce((note, at) => `${note.slice(0, at)}^${note.slice(at)}`, after)
    }
    const isInText = (at) => at < text.indexOf('| ---') || at > text.indexOf('| 1-2')
    expect(inAll(all.filter(isInText), 'to')).toBe('ato^b\n\n| xto^y | b |\n| --- | --- |\n| 1to^2 | to^ |\n\nend')
    expect(inAll(all, 'to', { replaced: true }).replaceAll('^', '')).toBe('atob\n\n| xtoy | b |\n| --- | --- |\n| 1to2 | to |\n\nend')
    expect(inAll(all, 'to').replaceAll('^', '')).toBe('atob\n\n| xtoy | b |\n| --- | --- |\n| 1to2 | to |\n\nend')
    // Las barras que llegan son texto, y los cursores van detrás.
    expect(inAll(all.filter(isInText), 'p|q')).toBe('ap|q^b\n\n| xp\\|q^y | b |\n| --- | --- |\n| 1p\\|q^2 | p\\|q^ |\n\nend')
    // Retroceso tras una barra de cada fila, salvo la de guiones: no quedaría tabla.
    const afterBars = keepCells(noteOf(NOTE), { changes: [...NOTE.matchAll(/ \| (?=\w)/g)].map(({ index }) => ({ from: index + 1, to: index + 2, insert: '' })), anchor: 0, head: 0 }, { repeated: true })
    expect(afterBars).toBe(null)
    // Quien busca una barra y la reemplaza quiere eso.
    const bars = { changes: [...NOTE.matchAll(/ \| (?=\w)/g)].map(({ index }) => ({ from: index, to: index + 3, insert: ', ' })), anchor: 0, head: 0 }
    expect(keepCells(noteOf(NOTE), bars, { pasted: true, replaced: true })).toBe(bars)
    // También en un solo sitio.
    const [dash] = all.filter((at) => !isInText(at))
    expect(keepCells(noteOf(text), { changes: [{ from: dash, to: dash + 1, insert: 'to' }], anchor: dash + 2, head: dash + 2 }, { pasted: true, repeated: true })?.changes ?? []).toEqual([])
  })

  it('un texto con tantas barras como había va a cada celda', () => {
    expect(write(note(['Ann | 30', '^Ann | 30^']), 'Eve | 41')).toBe(note(['Ann | 30', 'Eve | 41^']))
    expect(write(note(['| Ann | 30 |', '^| Ann | 30 |^']), '| Eve | 41 |')).toBe(note(['| Ann | 30 |', '| Eve | 41 |^']))
    expect(write(note(['30 |', '30^ |^']), 'x')).toBe(note(['30 |', '30x^ |']))
    // Pero no si una de ellas deja de estar entre dos celdas.
    const bare = 'a | b\n--- | ---\n^Ann |^ 30'
    expect(write(bare, '| Eve', { pasted: true })).toBe('a | b\n--- | ---\n\\| Eve^ | 30')
    // Una barra que es texto no cuenta, y con más o con menos es todo texto.
    expect(write(note(['Ann | 30', '^Ann | 30^']), 'Eve \\| 41')).toBe(note(['Ann | 30', 'Eve \\| 41^ | ']))
    expect(write(note(['Ann | 30', '^Ann | 30^']), 'a | b | c', { pasted: true })).toBe(note(['Ann | 30', 'a \\| b \\| c^ | ']))
  })

  it('una tabla pegada va en líneas propias, con el cursor en su última celda', () => {
    const place = (marked, insert) => {
      const [before, inside, rest] = marked.split('^')
      const at = (before + insert).length
      const { changes: [change], head } = placeTable((before + inside + rest).split('\n'), { changes: [{ from: before.length, to: (before + inside).length, insert }], anchor: at, head: at })
      const after = before + change.insert + rest
      expect(change.from).toBe(before.length)
      return `${after.slice(0, head)}^${after.slice(head)}`
    }
    const [table, placed] = ['| a | b |\n| --- | --- |\n| 1 | 2 |', '| a | b |\n| --- | --- |\n| 1 | 2^ |']
    expect(place('Hi\n\n^^\n\nend', table)).toBe(`Hi\n\n${placed}\n\nend`)
    expect(place('Hi\n\n^^\n\nend', `${table}\n`)).toBe(`Hi\n\n${placed}\n\n\nend`)
    expect(place('Hi ^there^ you', `${table}\n`)).toBe(`Hi \n\n${placed}\n\n you`)
    expect(place('Hi^^', table)).toBe(`Hi\n\n${placed}`)
    expect(place('^^Hi', table)).toBe(`${placed}\n\nHi`)
    expect(place('| x |\n| --- |\n^^\n| y |\n| --- |', table)).toBe(`| x |\n| --- |\n\n${placed}\n\n| y |\n| --- |`)
    // Con más texto detrás, el cursor va después de él. Y lo que no es una tabla se queda como viene.
    expect(place('Hi^^', `${table}\n\nmore`)).toBe(`Hi\n\n${table}\n\nmore^`)
    expect(place('Hi^^', 'a | b\nc | d')).toBe('Hia | b\nc | d^')
    expect(place('Hi^^', 'one')).toBe('Hione^')
  })

  it('una barra pegada es texto, también al final de una fila que ya tiene todas sus celdas', () => {
    const paste = (marked) => {
      const from = marked.indexOf('^')
      const text = marked.replace('^', '')
      const edit = { changes: [{ from, to: from, insert: 'a | b' }], anchor: from + 5, head: from + 5 }
      return keepCells(noteOf(text), edit, { pasted: true }).changes.reduceRight((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), text)
    }
    expect(paste(note(['Ann', 'Ann^']))).toBe(note(['Ann', 'Anna \\| b']))
    expect(paste(note(['30 |', '30 |^']))).toBe(note(['30 |', '30a \\| b |']))
    expect(paste(note(['| 30 |', '|^']))).toBe(note(['| 30 |', '|a | b']))
  })

  it('lo que se escribe antes de la primera barra va después de ella, y lo de una celda es una línea', () => {
    expect(write(note(['| Ann', '^^| Ann']), 'x')).toBe(note(['Ann', 'x^Ann']))
    expect(write(note(['| Ann', '^^| Ann']), 'a | b')).toBe(note(['Ann', 'a \\| b^Ann']))
    expect(write(note(['30', '30^^']), '![](a)\n![](b)')).toBe(note(['30', '30![](a) ![](b)^']))
  })

  it('una tabla sin barras de fuera, y una dibujada con líneas', () => {
    const bare = 'name | age\n--- | ---\nAnn | 30'
    expect(write(bare.replace('Ann', '^Ann^'))).toBe('name | age\n--- | ---\n| ^ | 30 |')
    expect(write(`${bare}^^`, '\n')).toBe(`${bare}\n^`)
    const drawn = '┌─────┬────┐\n│ a   │ b  │\n├─────┼────┤\n│ Ann │ 30 │\n└─────┴────┘'
    expect(write(drawn.replace('Ann │ 30', '^Ann │ 30^'), 'x')).toBe(drawn.replace('Ann │ 30', 'x^ │ '))
  })

  it('un comando escribe alrededor de una tabla, no en una de sus filas', () => {
    const at = (words) => NOTE.indexOf(words)
    /** The note after a command that writes in some places, or `null`. */
    const run = (...places) => {
      const changes = places.map(([from, insert]) => ({ from, to: from, insert }))
      const edit = fitting(noteOf(NOTE), { changes, anchor: 0, head: 0 }, { anchor: 0, head: NOTE.length })
      return edit && edit.changes.reduceRight((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), NOTE)
    }
    const eachLine = (mark) => NOTE.split('\n').flatMap((line, i, all) => (line ? [[all.slice(0, i).join('\n').length + (i ? 1 : 0), mark]] : []))
    expect(run([at('| Ann'), '# '])).toBe(null)
    expect(run([at('| Ann'), '> '])).toBe(null)
    expect(run([at('| Ann'), '```\n'], [at('\n| Bob'), '\n```'])).toBe(null)
    expect(run([at('30'), '\n\n---\n'])).toBe(null)
    // Desde el texto de encima hasta una fila: un bloque necesita sus dos extremos, y una marca también.
    expect(run([at('Intro'), '```\n'], [at('\n| Bob'), '\n```'])).toBe(null)
    expect(run([at('Intro'), '# '], [at('| Ann'), '**'], [at(' | 30'), '**'])).toBe(`# ${NOTE}`)
    expect(run([at('Intro'), '# '], [at('---'), '**'], [at('--- |\n'), '**'])).toBe(`# ${NOTE}`)
    expect(run([at('Intro'), '# '])).toBe(`# ${NOTE}`)
    expect(run([at('| name'), '```\n'], [at('\n\nend'), '\n```'])).toBe(NOTE.replace(TABLE, `\`\`\`\n${TABLE}\n\`\`\``))
    expect(run(...eachLine('> '))).toBe(NOTE.replace(/^(?=.)/gm, '> '))
    // Sobre toda la nota, lo que no es una tabla.
    expect(run(...eachLine('- '))).toBe(NOTE.replace('Intro', '- Intro').replace('end', '- end'))
    // Negrita, y una fila más.
    expect(run([at('Ann'), '**'], [at(' | 30'), '**'])).toBe(NOTE.replace('Ann', '**Ann**'))
    expect(run([at('\n| Bob'), '\n| Ann | 30 |'])).toBe(NOTE.replace('| Ann | 30 |', '| Ann | 30 |\n| Ann | 30 |'))
  })

  it('lo que un comando escribe sobre unas palabras, como un enlace, se queda en una celda', () => {
    const link = (words, insert) => {
      const from = NOTE.indexOf(words)
      const to = from + words.length
      return fitting(noteOf(NOTE), { changes: [{ from, to, insert }], anchor: to, head: to }, { anchor: from, head: to })?.changes[0].insert ?? null
    }
    expect(link('Ann', '[Ann]()')).toBe('[Ann]()')
    expect(link('end', '[end]()')).toBe('[end]()')
    expect(link('Ann | 30', '[Ann | 30]()')).toBe(null)
    expect(link('Intro\n\n| name', '[Intro name]()')).toBe(null)
    expect(link('5 |\n\nend', '[5 end]()')).toBe(null)
    expect(link('---', '[---]()')).toBe(null)
  })

  it('la negrita y las demás marcas van celda a celda', () => {
    /** As the engine: marks around what is chosen, or none if it has them. */
    const bold = ({ doc, anchor, head }) => {
      const words = doc.slice(anchor, head)
      const from = anchor + words.search(/\S/)
      const to = anchor + words.trimEnd().length
      if (!words.trim()) return null
      if (!doc.slice(from, to).startsWith('**')) return { changes: [from, to].map((at) => ({ from: at, to: at, insert: '**' })) }
      return { changes: [from, to - 2].map((at) => ({ from: at, to: at + 2, insert: '' })) }
    }
    const run = (marked) => {
      const [before, inside, rest] = marked.split('^')
      const doc = before + inside + rest
      const edit = formatCells(noteOf(doc), bold, { doc, anchor: before.length, head: (before + inside).length })
      if (edit) chosen = [edit.anchor, edit.head]
      return edit && edit.changes.reduceRight((text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to), doc)
    }
    let chosen = null
    expect(run(note(['Ann | 30 |', 'A^nn | 30 |^']))).toBe(note(['Ann | 30', 'A**nn** | **30**']))
    // Sigue elegido con sus marcas, para lo que se haga después.
    const both = run(note(['Ann | 30', '^Ann | 30^']))
    expect(both.slice(...chosen)).toBe('**Ann** | **30**')
    expect(run(`${both.slice(0, chosen[0])}^${both.slice(...chosen)}^${both.slice(chosen[1])}`)).toBe(NOTE)
    expect(NOTE.slice(...chosen)).toBe('Ann | 30')
    // Las que ya la tienen se quedan, salvo que la tengan todas.
    expect(run(note(['| Ann | 30 |', '^| **Ann** | 30 |^']))).toBe(note(['Ann | 30', '**Ann** | **30**']))
    expect(run(note(['| Ann | 30 |', '^| **Ann** | **30** |^']))).toBe(NOTE)
    // Con el texto de alrededor, pero sin los guiones.
    expect(run(`^${NOTE}^`)).toBe(NOTE.replace('name', '**name**').replace('age', '**age**').replace(/(Ann|Bob|Cy) \| (\d+)/g, '**$1** | **$2**').replace('Intro', '**Intro**').replace('end', '**end**'))
    expect(run(note(['---', '^---^']))).toBe(null)
    // En una sola celda, es lo que hace el motor.
    const edit = { changes: [{ from: 0, to: 0, insert: '**' }], anchor: 2, head: 5 }
    expect(formatCells(noteOf(NOTE), () => edit, { doc: NOTE, anchor: NOTE.indexOf('Ann'), head: NOTE.indexOf('Ann') + 3 })).toBe(edit)
  })

  it('lo elegido sigue elegido cuando una parte del comando no cabe', () => {
    const text = `one\n${TABLE}\ntwo`
    const starts = [0, 4, text.indexOf('two')]
    const edit = { changes: starts.map((from) => ({ from, to: from, insert: '- ' })), anchor: 0, head: 0 }
    expect(fitting(noteOf(text), edit, { anchor: 1, head: text.length })).toEqual({
      changes: [{ from: 0, to: 0, insert: '- ' }, { from: starts[2], to: starts[2], insert: '- ' }], anchor: 3, head: text.length + 4,
    })
  })

  /** Números al azar, siempre los mismos. */
  function dice(seed) {
    const roll = (sides) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return (seed >> 8) % sides
    }
    return { roll, pick: (list) => list[roll(list.length)] }
  }

  /** Unas líneas con tablas de cada clase entre ellas. */
  function anyLines({ roll, pick }) {
    const letters = 'abcdefghijklmnopqrstuvwxyz'
    let next = 0
    const word = () => Array.from({ length: 1 + roll(3) }, () => letters[next++ % 26]).join('')
    const drawn = () => {
      const columns = 2 + roll(2)
      const row = (say) => `│${Array.from({ length: columns }, () => ` ${say().padEnd(3)} `).join('│')}│`
      const line = ([first, between, end]) => first + Array.from({ length: columns }, () => '─────').join(between) + end
      return [line('┌┬┐'), row(word), line('├┼┤'), ...Array.from({ length: 1 + roll(3) }, () => row(word)), line('└┴┘')]
    }
    const table = () => {
      const columns = 1 + roll(3)
      const bare = columns > 1 && roll(4) === 0
      const row = (say) => {
        const cells = Array.from({ length: columns }, say).join(' | ')
        return bare ? cells : `| ${cells} |`
      }
      return [row(word), row(() => '---'), ...Array.from({ length: roll(4) }, () => row(() => (bare || roll(4) ? word() + (roll(4) ? '' : pick([' \\|', '\\|', '\\'])) : '')))]
    }
    const lines = []
    for (let i = 1 + roll(3); i > 0; i--) lines.push(...pick([() => [word()], () => [word(), ''], () => ['', word(), '']])(), ...pick([() => [], () => [...drawn(), ''], () => [...table(), ''], () => [...table(), '']])())
    return lines
  }

  /** Uno o dos cambios, de cualquier sitio a cualquier otro: no se pierde nada que no se eligiera, ni lo que se escribe. */
  it('al azar, cada tabla conserva sus celdas y el resto de la nota queda como se espera', () => {
    const { roll, pick } = dice(7)
    for (let round = 0; round < 6000; round++) {
      const lines = anyLines({ roll, pick })
      const text = lines.join('\n')
      const places = Array.from({ length: roll(3) ? 2 : 4 }, () => roll(text.length + 1)).sort((a, b) => a - b)
      const changes = []
      for (let i = 0; i < places.length; i += 2) {
        const insert = pick(['', '', 'X', 'X Y', 'X\nY', '\n', '\nX', 'X\n', '\\'])
        changes.push({ from: places[i], to: places[i + 1], insert })
      }
      const [{ from, to, insert }] = changes
      const before = noteOf(text)
      const edit = { changes, anchor: from + insert.length, head: from + insert.length }
      const kept = keepCells(before, edit)
      const after = kept ? kept.changes.reduceRight((note, change) => note.slice(0, change.from) + change.insert + note.slice(change.to), text) : text
      const says = JSON.stringify({ text, changes, after })
      if (!kept && changes.length > 1) continue

      const starts = lines.map((_, i) => lines.slice(0, i).join('\n').length + (i ? 1 : 0))
      const isInDashes = ({ from, to }) => lines.some((line, i) => before.kindOf(i) === 'dashes' && starts[i] <= from && to <= starts[i] + line.length + (from < to ? 1 : 0))
      // Las letras: las de antes, lo escrito y las de después. Desde los guiones se va al encabezado, que está encima.
      const isMoved = changes.some(isInDashes)
      const only = (piece) => (isMoved ? [...piece].sort().join('') : piece).replace(/[^a-zXY]/g, '')
      expect(only(after), says).toBe(only(changes.reduceRight((note, change) => note.slice(0, change.from) + change.insert + note.slice(change.to), text)))
      // El cursor, detrás de lo escrito.
      if (kept && insert && !isMoved) expect(only(after.slice(0, kept.head)), says).toBe(only(text.slice(0, from)) + only(insert))
      // Las columnas de cada tabla que no se eligió entera.
      const tablesOf = ({ lines, kindOf }) => {
        const found = []
        lines.forEach((line, i) => {
          if (kindOf(i) === 'header') found.push([])
          if (kindOf(i) && kindOf(i) !== 'dashes') found.at(-1).push(line)
        })
        return found
      }
      const isOnlyBar = ({ from, to, insert }) => to - from === 1 && !insert && text[from] === '|'
      const isAligned = (change) => isInDashes(change) && !change.insert
      // Otra columna, escrita a mano tras la última barra.
      const isByHand = ({ from, to }) => from === to && lines.some((line, i) => ['header', 'dashes'].includes(before.kindOf(i)) && starts[i] + line.length === from)
      if (changes.length > 1 || [isOnlyBar, isAligned, isByHand].some((is) => changes.some(is))) continue
      const expected = []
      lines.forEach((line, i) => {
        if (before.kindOf(i) !== 'header') return
        const first = before.kindOf(i - 1) === 'dashes' ? i - 1 : i
        let last = i + 1
        while (['body', 'dashes'].includes(before.kindOf(last + 1)) && before.kindOf(last + 2) !== 'header') last++
        if (!(from <= starts[first] && starts[last] + lines[last].length <= to && from < to)) expected.push(cellsOf(line).length)
      })
      const found = tablesOf(noteOf(after))
      const count = (line) => cellsOf(line).length
      expect(found.map(([header]) => count(header)), says).toEqual(expected)
      // Al final de una fila sin su última barra se sigue escribiendo a mano.
      const isWhole = (header) => (row) => count(row) === count(header) || (count(row) === count(header) - 1 && /^[^|].*\| *$/.test(row))
      if (from !== to) for (const [header, ...rows] of found) expect(rows.every(isWhole(header)), says).toBeTruthy()
    }
  })

  it('al azar, con varios cursores cada uno escribe donde está, y todas las tablas conservan sus celdas', () => {
    const { roll, pick } = dice(11)
    for (let round = 0; round < 6000; round++) {
      const text = anyLines({ roll, pick }).join('\n')
      const note = noteOf(text)
      // Algunos tienen elegido lo que hay hasta el siguiente.
      const points = [...new Set(Array.from({ length: 2 + roll(6) }, () => roll(text.length + 1)))].sort((a, b) => a - b)
      const insert = pick(['X', 'X Y', 'X|Y'])
      const changes = []
      for (let i = 0; i < points.length; i++) changes.push({ from: points[i], to: i + 1 < points.length && !roll(3) ? points[++i] : points[i], insert })
      const areChosen = changes.some(({ from, to }) => from < to)
      const isInDashes = (at) => note.kindOf(text.slice(0, at).split('\n').length - 1) === 'dashes'
      // De ahí en adelante, lo escrito va encima de ellos.
      if (changes.some(({ from, to }) => from < to && isInDashes(from))) continue
      const apply = (some, all = text) => some.reduceRight((all, { from, to, insert }) => all.slice(0, from) + insert + all.slice(to), all)
      const endOf = ({ from }, i) => from + insert.length + changes.slice(0, i).reduce((length, { from, to }) => length + insert.length - to + from, 0)
      const others = changes.map(endOf)
      const pasted = insert.includes('|') || !roll(2)
      const kept = keepCells(note, { changes: roll(2) ? changes : [...changes].reverse(), anchor: others[0], head: others[0], others }, { pasted, repeated: true })
      const says = JSON.stringify({ text, changes, kept })
      if (!kept) {
        expect(areChosen || changes.every(({ from }) => isInDashes(from)), says).toBeTruthy()
        continue
      }
      const after = apply([...kept.changes].sort((a, b) => a.from - b.from))
      // Entre los guiones, nada.
      const written = changes.filter(({ from }) => !isInDashes(from))
      const only = (piece) => piece.replace(/[^a-zXY]/g, '')
      expect(only(after), says).toBe(only(apply(written)))
      // Lo que hay antes de cada cursor: el texto de su sitio, y lo que han escrito los de antes y él.
      kept.others.filter((_, i) => !isInDashes(changes[i].from)).sort((a, b) => a - b).forEach((at, i) => {
        expect(only(after.slice(0, at)), says).toBe(only(apply(written.slice(0, i + 1), text.slice(0, written[i].to))))
      })
      const headers = (all) => all.lines.filter((_, line) => all.kindOf(line) === 'header').map((line) => cellsOf(line).length)
      // Al final del encabezado se sigue escribiendo a mano.
      const isByHand = ({ from }) => /[^\n](?=\n|$)/y.test(text.slice(from - 1)) && note.kindOf(text.slice(0, from).split('\n').length - 1) === 'header'
      if (!areChosen && !changes.some(isByHand)) expect(headers(noteOf(after)), says).toEqual(headers(note))
    }
  })
})
