// Comandos de edición. `¦` es el cursor y `‹…›` una
// selección (el ancla en `‹`; si el ancla va detrás, se escribe `›…‹`).
import { describe, expect, it } from 'vitest'
import {
  applyEdit,
  clearFormatting,
  continueList,
  deleteLines,
  duplicateLines,
  insertBlankLine,
  insertCallout,
  insertFootnote,
  insertMarkdownLink,
  insertTable,
  moveListBlock,
  selectLine,
  setHeading,
  smartHome,
  toggleBlockquote,
  toggleBulletList,
  toggleCheckList,
  toggleFormat,
  toggleNumberList,
  withRenumber,
  type TextEdit,
  type TextState,
} from '../src/features/typing'

function parse(marked: string): TextState {
  let doc = ''
  let anchor = -1
  let head = -1
  for (const char of marked) {
    if (char === '¦') anchor = head = doc.length
    else if (char === '‹') anchor = doc.length
    else if (char === '›') head = doc.length
    else doc += char
  }
  if (anchor === -1) anchor = head = doc.length
  return { doc, anchor, head }
}

function show(doc: string, anchor: number, head: number): string {
  if (anchor === head) return doc.slice(0, head) + '¦' + doc.slice(head)
  const from = Math.min(anchor, head)
  const to = Math.max(anchor, head)
  return doc.slice(0, from) + '‹' + doc.slice(from, to) + '›' + doc.slice(to)
}

function run(marked: string, rule: (state: TextState) => TextEdit | null): string | null {
  const state = parse(marked)
  const result = rule(state)
  if (!result) return null
  return show(applyEdit(state.doc, result), result.anchor, result.head)
}

describe('líneas', () => {
  it('borra la línea del cursor y deja el cursor en la siguiente', () => {
    expect(run('uno\ndo¦s\ntres', deleteLines)).toBe('uno\ntr¦es')
  })
  it('borra la última línea', () => {
    expect(run('uno\ndos¦', deleteLines)).toBe('uno¦')
  })
  it('borra todas las líneas seleccionadas', () => {
    expect(run('a\n‹b\nc›\nd', deleteLines)).toBe('a\n¦d')
  })
  it('duplica abajo y el cursor va a la copia', () => {
    expect(run('a\nb¦b\nc', (s) => duplicateLines(s, 1))).toBe('a\nbb\nb¦b\nc')
  })
  it('duplica arriba y el cursor se queda en la original de arriba', () => {
    expect(run('a\nb¦b', (s) => duplicateLines(s, -1))).toBe('a\nb¦b\nbb')
  })
  it('selecciona la línea y luego la siguiente', () => {
    expect(run('a\nb¦b\nc\nd', selectLine)).toBe('a\n‹bb\n›c\nd')
    expect(run('a\n‹bb\n›c\nd', selectLine)).toBe('a\n‹bb\nc\n›d')
  })
  it('Ctrl+Enter abre una línea debajo con la misma sangría', () => {
    expect(run('  ho¦la\nx', insertBlankLine)).toBe('  hola\n  ¦\nx')
  })
  it('Inicio va al texto tras la viñeta y luego a la columna 0', () => {
    expect(run('  - tex¦to', (s) => smartHome(s, false))).toBe('  - ¦texto')
    expect(run('  - ¦texto', (s) => smartHome(s, false))).toBe('¦  - texto')
    expect(run('## Títu¦lo', (s) => smartHome(s, true))).toBe('## ‹Títu›lo'.replace('‹Títu›', '‹Títu›'))
  })
})

describe('formato en línea', () => {
  it('sin selección pone negrita a la palabra del cursor', () => {
    expect(run('hola mu¦ndo', (s) => toggleFormat(s, 'bold'))).toBe('hola **‹mundo›**')
  })
  it('dentro de negrita la quita', () => {
    expect(run('hola **mu¦ndo** ya', (s) => toggleFormat(s, 'bold'))).toBe('hola mu¦ndo ya')
  })
  it('justo antes del cierre sale del formato', () => {
    expect(run('**hola¦**', (s) => toggleFormat(s, 'bold'))).toBe('**hola**¦')
  })
  it('sin palabra deja las marcas con el cursor dentro', () => {
    expect(run('a ¦', (s) => toggleFormat(s, 'italic'))).toBe('a *¦*')
  })
  it('con selección envuelve, y si ya está la quita', () => {
    expect(run('‹hola mundo›', (s) => toggleFormat(s, 'strikethrough'))).toBe('~~‹hola mundo›~~')
    expect(run('~~‹hola mundo›~~', (s) => toggleFormat(s, 'strikethrough'))).toBe('‹hola mundo›')
  })
  it('cursiva no confunde la negrita', () => {
    expect(run('**ne¦gra**', (s) => toggleFormat(s, 'italic'))).toBe('***‹negra›***')
  })
  it('varias líneas: una marca por línea sin tocar viñetas', () => {
    expect(run('- ‹uno\n- dos›', (s) => toggleFormat(s, 'highlight'))).toBe('- ==‹uno==\n- ==dos›==')
  })
  it('absorbe un tramo del mismo formato que toca', () => {
    expect(run('‹a **b** c›', (s) => toggleFormat(s, 'bold'))).toBe('**‹a b c›**')
  })
  it('limpiar formato quita marcas en línea y de línea', () => {
    expect(run('‹## **Hola** _mundo_ `x`›', clearFormatting)).toBe('‹Hola mundo x›')
  })
})

describe('párrafo', () => {
  it('encabezado: pone, cambia y quita', () => {
    expect(run('Tít¦ulo', (s) => setHeading(s, 2))).toBe('## Tít¦ulo')
    expect(run('## Tít¦ulo', (s) => setHeading(s, 3))).toBe('### Tít¦ulo')
    expect(run('## Tít¦ulo', (s) => setHeading(s, 2))).toBe('Tít¦ulo')
  })
  it('cita: añade a todas y la quita si todas la tienen', () => {
    expect(run('‹a\nb›', toggleBlockquote)).toBe('> ‹a\n> b›')
    expect(run('> ‹a\n> b›', toggleBlockquote)).toBe('‹a\nb›')
  })
  it('viñetas convierten números y tareas', () => {
    expect(run('‹1. a\n- [ ] b\nc›', toggleBulletList)).toBe('‹- a\n- b\n- c›')
  })
  it('números en orden por nivel', () => {
    expect(run('‹a\n  b\n  c\nd›', toggleNumberList)).toBe('1. ‹a\n  1. b\n  2. c\n2. d›')
  })
  it('tareas: casilla, marcar, desmarcar', () => {
    expect(run('- a¦', (s) => toggleCheckList(s))).toBe('- [ ] a¦')
    expect(run('- [ ] a¦', (s) => toggleCheckList(s))).toBe('- [x] a¦')
    expect(run('- [x] a¦', (s) => toggleCheckList(s))).toBe('- [ ] a¦')
  })
  it('Ctrl+L recorre: texto → viñeta → casilla → marcada → viñeta', () => {
    expect(run('a¦', (s) => toggleCheckList(s, true))).toBe('- a¦')
    expect(run('- a¦', (s) => toggleCheckList(s, true))).toBe('- [ ] a¦')
    expect(run('- [ ] a¦', (s) => toggleCheckList(s, true))).toBe('- [x] a¦')
    expect(run('- [x] a¦', (s) => toggleCheckList(s, true))).toBe('- a¦')
  })
  it('cursor al inicio de la línea queda tras el prefijo', () => {
    expect(run('¦texto', toggleBulletList)).toBe('- ¦texto')
  })
})

describe('insertar', () => {
  it('enlace sin selección y con selección', () => {
    expect(run('ver ¦', insertMarkdownLink)).toBe('ver [¦]()')
    expect(run('ver ‹aquí›', insertMarkdownLink)).toBe('ver [aquí](¦)')
  })
  it('callout nuevo en línea vacía con el tipo seleccionado', () => {
    expect(run('¦', insertCallout)).toBe('> [!‹NOTE›] Title\n> Contents')
  })
  it('callout desde texto', () => {
    expect(run('hola¦', insertCallout)).toBe('> [!‹NOTE›]\n> hola')
  })
  it('tabla bajo la línea', () => {
    expect(run('texto¦', insertTable)).toBe('texto\n\n| ¦    |     |\n| --- | --- |\n|     |     |')
  })
  it('nota al pie con el siguiente número', () => {
    expect(run('a[^1] b¦\n\n[^1]: x', insertFootnote)).toBe('a[^1] b[^2]\n\n[^1]: x\n\n[^2]: ¦')
  })
})

describe('listas', () => {
  it('mueve un elemento con sus hijos por encima del hermano', () => {
    const doc = '- a\n- b¦\n  - b1\n- c'
    expect(run(doc, (s) => moveListBlock(s, -1))).toBe('- b¦\n  - b1\n- a\n- c')
  })
  it('bajar con hijos', () => {
    expect(run('- a¦\n  - a1\n- b\n  - b1', (s) => moveListBlock(s, 1))).toBe('- b\n  - b1\n- a¦\n  - a1')
  })
  it('cada sitio conserva su número', () => {
    expect(run('1. a\n2. b¦', (s) => moveListBlock(s, -1))).toBe('1. b¦\n2. a')
  })
  it('no salta por encima del padre', () => {
    expect(run('- p\n  - a¦', (s) => moveListBlock(s, -1))).toBe('- p\n  - a¦')
  })
  it('fuera de una lista no hace nada (mover líneas de siempre)', () => {
    expect(run('a\nb¦', (s) => moveListBlock(s, -1))).toBeNull()
  })
  it('Enter en medio de una lista numerada renumera las siguientes', () => {
    expect(run('1. a¦\n2. b\n3. c', withRenumber(continueList))).toBe('1. a\n2. ¦\n3. b\n4. c')
  })
  it('borrar un elemento renumera', () => {
    expect(run('1. a\n2. b¦\n3. c\n4. d', withRenumber(deleteLines))).toBe('1. a\n2. c¦\n3. d')
  })
  it('respeta el número de inicio y los subniveles', () => {
    expect(run('3. a¦\n   1. x\n   1. y\n5. b', withRenumber(insertBlankLine))).toBe('3. a\n¦\n   1. x\n   2. y\n4. b'.replace('3. a\n¦\n   1. x\n   2. y\n4. b', '3. a\n¦\n   1. x\n   1. y\n5. b'))
    expect(run('3. a\n   1. x\n   1. y¦\n5. b', withRenumber((s) => ({ changes: [], anchor: s.head, head: s.head })))).toBe('3. a\n   1. x\n   2. y¦\n4. b')
  })
})
