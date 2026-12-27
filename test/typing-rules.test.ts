// Reglas de tecleo. En los textos `¦` es el cursor y `‹…›`
// una selección (el ancla en `‹`).
import { describe, expect, it } from 'vitest'
import {
  applyEdit,
  autoPair,
  collapseListMarker,
  continueList,
  deletePair,
  indentListItem,
  isUrl,
  moveLines,
  newlineIndentOnly,
  normalizeTypedText,
  pasteUrl,
  skipClosing,
  wrapSelection,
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
  const edit = rule(state)
  return edit ? show(applyEdit(state.doc, edit), edit.anchor, edit.head) : null
}

describe('Enter en listas', () => {
  it('continúa viñetas con el mismo marcador', () => {
    expect(run('- uno¦', continueList)).toBe('- uno\n- ¦')
    expect(run('* uno¦', continueList)).toBe('* uno\n* ¦')
    expect(run('    + uno¦', continueList)).toBe('    + uno\n    + ¦')
  })

  it('numera el siguiente y respeta el separador', () => {
    expect(run('1. uno¦', continueList)).toBe('1. uno\n2. ¦')
    expect(run('9) uno¦', continueList)).toBe('9) uno\n10) ¦')
  })

  it('una tarea continúa con una casilla vacía', () => {
    expect(run('- [x] hecho¦', continueList)).toBe('- [x] hecho\n- [ ] ¦')
    expect(run('3. [ ] cosa¦', continueList)).toBe('3. [ ] cosa\n4. [ ] ¦')
  })

  it('en medio de un elemento lo parte en dos', () => {
    expect(run('- uno¦ dos', continueList)).toBe('- uno\n- ¦dos')
  })

  it('un elemento vacío sale de la lista', () => {
    expect(run('- uno\n- ¦', continueList)).toBe('- uno\n¦')
    expect(run('- [ ] ¦', continueList)).toBe('¦')
  })

  it('un elemento vacío con sangría baja un nivel', () => {
    expect(run('- uno\n\t- ¦', continueList)).toBe('- uno\n- ¦')
    expect(run('- uno\n    - ¦', continueList)).toBe('- uno\n- ¦')
    expect(run('- uno\n  - ¦', continueList)).toBe('- uno\n- ¦')
  })

  it('una cita continúa y una cita vacía sale', () => {
    expect(run('> uno¦', continueList)).toBe('> uno\n> ¦')
    expect(run('> uno\n> ¦', continueList)).toBe('> uno\n\n¦')
    expect(run('> - uno¦', continueList)).toBe('> - uno\n> - ¦')
    expect(run('> - ¦', continueList)).toBe('> ¦')
  })

  it('una línea de continuación hereda el marcador de su elemento', () => {
    expect(run('- uno\n  dos¦', continueList)).toBe('- uno\n  dos\n- ¦')
  })

  it('no aplica en texto normal, con selección o con el cursor en el marcador', () => {
    expect(run('hola¦', continueList)).toBe(null)
    expect(run('- ‹uno›', continueList)).toBe(null)
    expect(run('-¦ uno', continueList)).toBe(null)
  })

  it('en un bloque de código solo conserva la sangría', () => {
    expect(run('```\n  - x¦\n```', continueList)).toBe('```\n  - x\n  ¦\n```')
  })

  it('Mayús+Enter alinea con el texto del elemento', () => {
    expect(run('- uno¦', newlineIndentOnly)).toBe('- uno\n  ¦')
    expect(run('10. uno¦', newlineIndentOnly)).toBe('10. uno\n    ¦')
    expect(run('> cita¦', newlineIndentOnly)).toBe('> cita\n> ¦')
    expect(run('hola¦', newlineIndentOnly)).toBe(null)
  })
})

describe('Tab en listas', () => {
  it('sangra y quita sangría a la línea entera', () => {
    expect(run('- un¦o', (s) => indentListItem(s, false))).toBe('  - un¦o')
    expect(run('  - un¦o', (s) => indentListItem(s, true))).toBe('- un¦o')
    expect(run('- un¦o', (s) => indentListItem(s, true))).toBe(null)
  })

  it('fuera de una lista no aplica', () => {
    expect(run('hola¦', (s) => indentListItem(s, false))).toBe(null)
  })
})

describe('mover líneas', () => {
  it('sube y baja la línea del cursor', () => {
    expect(run('uno\ndos¦\ntres', (s) => moveLines(s, -1))).toBe('dos¦\nuno\ntres')
    expect(run('uno¦\ndos\ntres', (s) => moveLines(s, 1))).toBe('dos\nuno¦\ntres')
  })

  it('mueve todas las líneas de la selección', () => {
    expect(run('a\n‹b\nc›\nd', (s) => moveLines(s, 1))).toBe('a\nd\n‹b\nc›')
  })

  it('en el borde no hace nada', () => {
    expect(run('uno¦\ndos', (s) => moveLines(s, -1))).toBe(null)
    expect(run('uno\ndos¦', (s) => moveLines(s, 1))).toBe(null)
  })
})

describe('pares automáticos', () => {
  const typed = (marked: string, char: string) => run(marked, (s) => autoPair(s, char))

  it('cierra corchetes y comillas con espacio o fin detrás', () => {
    expect(typed('hola ¦', '(')).toBe('hola (¦)')
    expect(typed('¦', '[')).toBe('[¦]')
    expect(typed('di ¦', '"')).toBe('di "¦"')
  })

  it('no cierra pegado a texto ni comillas tras una letra', () => {
    expect(typed('¦hola', '(')).toBe(null)
    expect(typed('hola¦', '"')).toBe(null)
    expect(typed('don¦', "'")).toBe(null)
  })

  it('escribir el cierre que ya está solo lo salta', () => {
    expect(run('(hola¦)', (s) => skipClosing(s, ')'))).toBe('(hola)¦')
    expect(run('hola¦)', (s) => skipClosing(s, ')'))).toBe(null)
  })

  it('Retroceso entre un par vacío borra los dos', () => {
    expect(run('a (¦) b', deletePair)).toBe('a ¦ b')
    expect(run('a (x¦) b', deletePair)).toBe(null)
  })

  it('con selección, los marcadores envuelven', () => {
    expect(run('‹hola›', (s) => wrapSelection(s, '*'))).toBe('*‹hola›*')
    expect(run('‹hola›', (s) => wrapSelection(s, '['))).toBe('[‹hola›]')
    expect(run('‹hola›', (s) => wrapSelection(s, '='))).toBe('=‹hola›=')
    expect(run('hola¦', (s) => wrapSelection(s, '='))).toBe(null)
    expect(run('‹hola›', (s) => wrapSelection(s, 'x'))).toBe(null)
    expect(run('‹a\nb›', (s) => wrapSelection(s, '*'))).toBe('*‹a\nb›*')
  })
})

describe('pegar', () => {
  it('reconoce una URL', () => {
    expect(isUrl('https://example.com/a?b=1')).toBe(true)
    expect(isUrl('hola mundo')).toBe(false)
    expect(isUrl('example.com')).toBe(false)
  })

  it('una URL sobre una selección crea un enlace', () => {
    expect(run('ver ‹esto›', (s) => pasteUrl(s, 'https://x.com'))).toBe('ver [esto](https://x.com)¦')
    expect(run('ver ¦', (s) => pasteUrl(s, 'https://x.com'))).toBe(null)
    expect(run('ver ‹esto›', (s) => pasteUrl(s, 'texto'))).toBe(null)
  })

  it('pegar un elemento de lista tras un marcador vacío no duplica el marcador', () => {
    expect(run('- ¦', (s) => collapseListMarker(s, '- algo'))).toBe('- algo¦')
    expect(run('- [ ] ¦', (s) => collapseListMarker(s, '- [x] hecho'))).toBe('- [x] hecho¦')
    expect(run('hola ¦', (s) => collapseListMarker(s, '- algo'))).toBe(null)
  })
})

describe('texto del navegador', () => {
  it('los espacios duros pasan a espacios normales', () => {
    expect(normalizeTypedText('Hola   ')).toBe('Hola   ')
    expect(normalizeTypedText('a\r\nb')).toBe('a\nb')
  })
})
