import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  FoldingController,
  foldableRange,
  foldableRanges,
  foldSnapshot,
  hiddenLines,
  mapFolds,
  restoreFolds,
  validFolds,
  type FoldingHost,
} from '../src/features/folding'

const doc = (text: string) => text.split('\n')

describe('foldableRange: encabezados', () => {
  const lines = doc(['# A', 'texto', '## B', 'b1', '', '### C', 'c1', '## D', 'd1', '', '', '# E', 'e1'].join('\n'))

  it('pliega hasta el siguiente encabezado de nivel igual o superior', () => {
    expect(foldableRange(lines, 0)).toEqual({ from: 0, to: 8 })
    expect(foldableRange(lines, 2)).toEqual({ from: 2, to: 6 })
    expect(foldableRange(lines, 5)).toEqual({ from: 5, to: 6 })
    expect(foldableRange(lines, 7)).toEqual({ from: 7, to: 8 })
    expect(foldableRange(lines, 11)).toEqual({ from: 11, to: 12 })
  })

  it('deja fuera las líneas en blanco finales', () => {
    expect(foldableRange(lines, 7)?.to).toBe(8)
  })

  it('un encabezado sin contenido no es plegable', () => {
    expect(foldableRange(doc('# A\n# B\nx'), 0)).toBeNull()
    expect(foldableRange(doc('# A\n\n\n# B'), 0)).toBeNull()
    expect(foldableRange(doc('# A'), 0)).toBeNull()
  })

  it('el último encabezado llega al final del documento', () => {
    expect(foldableRange(doc('## A\nx\n# B\ny\nz\n'), 2)).toEqual({ from: 2, to: 4 })
  })

  it('exige espacio tras las almohadillas', () => {
    expect(foldableRange(doc('#tag\nx'), 0)).toBeNull()
  })

  it('ignora encabezados dentro de código', () => {
    const lines = doc('# A\n```\n# no\n```\nmás\n# B')
    expect(foldableRange(lines, 0)).toEqual({ from: 0, to: 4 })
    expect(foldableRange(lines, 2)).toBeNull()
  })

  it('fuera de rango devuelve null', () => {
    expect(foldableRange(lines, -1)).toBeNull()
    expect(foldableRange(lines, 99)).toBeNull()
  })
})

describe('foldableRange: listas por sangría', () => {
  it('pliega los hijos más sangrados', () => {
    const lines = doc('- a\n  - a1\n  - a2\n    - a2x\n- b\n- c')
    expect(foldableRange(lines, 0)).toEqual({ from: 0, to: 3 })
    expect(foldableRange(lines, 2)).toEqual({ from: 2, to: 3 })
    expect(foldableRange(lines, 1)).toBeNull()
    expect(foldableRange(lines, 4)).toBeNull()
  })

  it('salta líneas en blanco entre hijos y no las incluye al final', () => {
    const lines = doc('- a\n\n  - a1\n\n- b')
    expect(foldableRange(lines, 0)).toEqual({ from: 0, to: 2 })
  })

  it('cuenta los tabuladores hasta la siguiente parada', () => {
    const lines = doc('- a\n\t- a1\n  \t- a1x\n- b')
    expect(foldableRange(lines, 0)).toEqual({ from: 0, to: 2 })
    expect(foldableRange(lines, 1)).toBeNull()
  })

  it('una línea en blanco no es plegable', () => {
    expect(foldableRange(doc('\n  x'), 0)).toBeNull()
  })
})

describe('foldableRange: código, citas y frontmatter', () => {
  it('pliega un bloque de código hasta su valla de cierre', () => {
    const lines = doc('texto\n```js\nconst a = 1\n  indentado\n```\nfin')
    expect(foldableRange(lines, 1)).toEqual({ from: 1, to: 4 })
    expect(foldableRange(lines, 2)).toBeNull()
    expect(foldableRange(lines, 4)).toBeNull()
  })

  it('respeta el tipo y la longitud de la valla', () => {
    const lines = doc('````\n```\nno cierra\n````\n~~~\n```\n~~~')
    expect(foldableRange(lines, 0)).toEqual({ from: 0, to: 3 })
    expect(foldableRange(lines, 4)).toEqual({ from: 4, to: 6 })
  })

  it('una valla sin cerrar no se pliega', () => {
    expect(foldableRange(doc('```\na\nb'), 0)).toBeNull()
  })

  it('pliega citas y callouts de varias líneas desde su primera línea', () => {
    const lines = doc('antes\n> [!note] Título\n> uno\n> dos\ndespués\n> sola')
    expect(foldableRange(lines, 1)).toEqual({ from: 1, to: 3 })
    expect(foldableRange(lines, 2)).toBeNull()
    expect(foldableRange(lines, 5)).toBeNull()
  })

  it('pliega el frontmatter entero, cierre incluido', () => {
    const lines = doc('---\ntitle: x\ntags:\n  - a\n---\n# H\ncuerpo')
    expect(foldableRange(lines, 0)).toEqual({ from: 0, to: 4 })
    expect(foldableRange(lines, 2)).toBeNull()
    expect(foldableRange(lines, 5)).toEqual({ from: 5, to: 6 })
  })

  it('acepta ... como cierre del frontmatter', () => {
    expect(foldableRange(doc('---\na: 1\n...\nx'), 0)).toEqual({ from: 0, to: 2 })
  })

  it('un --- sin cierre no es frontmatter', () => {
    expect(foldableRange(doc('---\nhola'), 0)).toBeNull()
  })

  it('un --- que no está en la primera línea no es frontmatter', () => {
    expect(foldableRange(doc('x\n---\na\n---'), 1)).toBeNull()
  })
})

describe('foldableRanges / hiddenLines / validFolds', () => {
  const lines = doc('# A\n- a\n  - a1\n## B\nb\n# C')

  it('lista todos los tramos en orden', () => {
    expect(foldableRanges(lines)).toEqual([
      { from: 0, to: 4 },
      { from: 1, to: 2 },
      { from: 3, to: 4 },
    ])
  })

  it('calcula las líneas ocultas de unos pliegues', () => {
    expect([...hiddenLines(lines, [1, 3])].sort()).toEqual([2, 4])
    expect([...hiddenLines(lines, [0, 1])].sort()).toEqual([1, 2, 3, 4])
    expect(hiddenLines(lines, [5]).size).toBe(0)
  })

  it('validFolds descarta lo no plegable, ordena y quita repetidos', () => {
    expect(validFolds(lines, [3, 0, 3, 5, 2])).toEqual([0, 3])
  })
})

describe('mapFolds', () => {
  const base = doc('# A\na1\n# B\nb1\nb2\n# C\nc1')

  it('sin cambios, conserva los pliegues válidos', () => {
    expect(mapFolds(base, [...base], [0, 2, 5])).toEqual([0, 2, 5])
  })

  it('desplaza pliegues tras insertar líneas antes', () => {
    const next = ['intro', '', ...base]
    expect(mapFolds(base, next, [2, 5])).toEqual([4, 7])
  })

  it('desplaza pliegues tras borrar líneas antes', () => {
    const next = base.filter((_, i) => i !== 1)
    expect(mapFolds(base, next, [2, 5])).toEqual([1, 4])
  })

  it('conserva los pliegues de antes del cambio', () => {
    const next = [...base, 'nueva']
    expect(mapFolds(base, next, [0, 2])).toEqual([0, 2])
  })

  it('editar la cabecera sin cambiar el nº de líneas conserva el pliegue', () => {
    const next = [...base]
    next[2] = '# Bé'
    expect(mapFolds(base, next, [2])).toEqual([2])
  })

  it('cambiar el nivel de la cabecera conserva el pliegue con su nuevo tramo', () => {
    const next = [...base]
    next[5] = '## C'
    expect(mapFolds(base, next, [5])).toEqual([5])
  })

  it('si la cabecera deja de ser plegable, desaparece', () => {
    const next = [...base]
    next[2] = 'B'
    expect(mapFolds(base, next, [2])).toEqual([])
  })

  it('si se borra la cabecera, desaparece', () => {
    const next = base.filter((_, i) => i !== 2)
    expect(mapFolds(base, next, [2, 5])).toEqual([4])
  })

  it('si se parte la cabecera, desaparece', () => {
    const next = [...base.slice(0, 2), '# ', 'B', ...base.slice(3)]
    expect(mapFolds(base, next, [2])).toEqual([])
  })

  it('editar dentro del tramo oculto lo despliega', () => {
    const next = [...base]
    next[3] = 'b1 editada'
    expect(mapFolds(base, next, [0, 2, 5])).toEqual([0, 5])
  })

  it('insertar justo tras la cabecera lo despliega', () => {
    const next = [...base.slice(0, 3), 'nueva', ...base.slice(3)]
    expect(mapFolds(base, next, [2])).toEqual([])
  })

  it('insertar justo tras el tramo no lo toca', () => {
    const next = [...base.slice(0, 5), '', ...base.slice(5)]
    expect(mapFolds(base, next, [2, 5])).toEqual([2, 6])
  })

  it('un cambio que abarca varios pliegues despliega los que toca', () => {
    const next = [...base.slice(0, 1), 'x', 'y', 'z', ...base.slice(5)]
    expect(mapFolds(base, next, [0, 2, 5])).toEqual([4])
  })

  it('una línea nueva antes de una cabecera plegada solo la desplaza', () => {
    const lines = doc('# A\n\n# B\nb')
    const next = doc('# A\n\n\n# B\nb')
    expect(mapFolds(lines, next, [2])).toEqual([3])
  })

  it('ignora pliegues que ya no eran válidos', () => {
    expect(mapFolds(base, [...base, 'x'], [1])).toEqual([])
  })

  it('con líneas repetidas no confunde la cabecera', () => {
    const lines = doc('- a\n  - x\n- a\n  - x')
    const next = doc('nueva\n- a\n  - x\n- a\n  - x')
    expect(mapFolds(lines, next, [0, 2])).toEqual([1, 3])
  })

  it('abrir una valla de código sin cerrar quita los pliegues de debajo', () => {
    const lines = doc('texto\n# A\na')
    const next = doc('```\n# A\na')
    expect(mapFolds(lines, next, [1])).toEqual([])
  })
})

describe('foldSnapshot / restoreFolds', () => {
  const lines = doc('# A\na\n# B\nb')

  it('guarda y restaura si la nota tiene las mismas líneas', () => {
    const snapshot = foldSnapshot(lines, [2, 0, 1])
    expect(snapshot).toEqual({ folds: [0, 2], lines: 4 })
    expect(restoreFolds(lines, snapshot)).toEqual([0, 2])
  })

  it('no restaura si cambió el nº de líneas o el dato no vale', () => {
    expect(restoreFolds([...lines, 'x'], { folds: [0], lines: 4 })).toEqual([])
    expect(restoreFolds(lines, null)).toEqual([])
    expect(restoreFolds(lines, { folds: 'x' as unknown as number[], lines: 4 })).toEqual([])
    expect(restoreFolds(lines, { folds: [1.5, 0], lines: 4 })).toEqual([0])
  })
})

// -----------------------------------------------------------------------------
// Controlador sobre un DOM mínimo con la forma del LiveEditor.
// -----------------------------------------------------------------------------

interface Harness {
  root: HTMLElement
  controller: FoldingController
  changes: number[][]
  setLines(next: string[], rerender?: boolean): void
  setCaret(line: number | null): void
  classes(line: number): string[]
}

const harnesses: Harness[] = []

function renderInto(root: HTMLElement, lines: string[]): void {
  root.replaceChildren(
    ...lines.map((text) => {
      const div = document.createElement('div')
      div.className = 'live-line'
      div.textContent = text
      return div
    }),
  )
}

function mount(text: string): Harness {
  let lines = doc(text)
  let caret: number | null = null
  const root = document.createElement('div')
  root.className = 'live-editor'
  document.body.appendChild(root)
  renderInto(root, lines)
  const changes: number[][] = []
  const host: FoldingHost = {
    root,
    getLines: () => lines,
    getCaretLine: () => caret,
    onFoldsChange: (folds) => changes.push(folds),
  }
  const controller = new FoldingController(host)
  const harness: Harness = {
    root,
    controller,
    changes,
    setLines(next, rerender = true) {
      const prev = lines
      lines = next
      if (rerender) renderInto(root, lines)
      controller.afterRender(prev)
    },
    setCaret(line) {
      caret = line
    },
    classes(line) {
      return [...root.children[line].classList].filter((name) => name.startsWith('veloxmd-')).sort()
    },
  }
  harnesses.push(harness)
  return harness
}

const hiddenOf = (h: Harness) =>
  [...h.root.children].flatMap((el, i) => (el.classList.contains('veloxmd-folded-hidden') ? [i] : []))

afterEach(() => {
  for (const h of harnesses.splice(0)) h.controller.destroy()
  document.body.replaceChildren()
})

describe('FoldingController', () => {
  const text = '# A\na1\n## A2\n- x\n  - y\n# B\nb1'

  it('marca las cabeceras plegables sin tocar el texto', () => {
    const h = mount(text)
    expect(h.classes(0)).toEqual(['veloxmd-fold-header'])
    expect(h.classes(1)).toEqual([])
    expect(h.classes(3)).toEqual(['veloxmd-fold-header'])
    expect(h.root.textContent).toBe(doc(text).join(''))
  })

  it('toggle pliega y despliega la línea dada o la del cursor', () => {
    const h = mount(text)
    expect(h.controller.toggle(2)).toBe(true)
    expect(hiddenOf(h)).toEqual([3, 4])
    expect(h.classes(2)).toEqual(['veloxmd-fold-header', 'veloxmd-folded'])
    expect(h.controller.isHidden(3)).toBe(true)
    expect(h.controller.isHidden(2)).toBe(false)
    expect(h.controller.getFolds()).toEqual([2])

    h.setCaret(2)
    expect(h.controller.toggle()).toBe(true)
    expect(hiddenOf(h)).toEqual([])
    expect(h.changes).toEqual([[2], []])
  })

  it('toggle en una línea no plegable no hace nada', () => {
    const h = mount(text)
    expect(h.controller.toggle(1)).toBe(false)
    expect(h.controller.toggle()).toBe(false)
    expect(h.changes).toEqual([])
  })

  it('foldAll pliega solo el primer nivel; unfoldAll lo abre todo', () => {
    const h = mount(text)
    h.controller.foldAll()
    expect(h.controller.getFolds()).toEqual([0, 5])
    expect(hiddenOf(h)).toEqual([1, 2, 3, 4, 6])
    h.controller.unfoldAll()
    expect(h.controller.getFolds()).toEqual([])
    expect(hiddenOf(h)).toEqual([])
  })

  it('los pliegues interiores sobreviven ocultos dentro de uno exterior', () => {
    const h = mount(text)
    h.controller.toggle(3)
    h.controller.toggle(0)
    expect(hiddenOf(h)).toEqual([1, 2, 3, 4])
    h.controller.toggle(0)
    expect(hiddenOf(h)).toEqual([4])
  })

  it('foldMore/foldLess con cursor: de dentro afuera y de fuera adentro', () => {
    const h = mount(text)
    h.setCaret(4)
    h.controller.foldMore()
    expect(h.controller.getFolds()).toEqual([3])
    h.setCaret(3)
    h.controller.foldMore()
    expect(h.controller.getFolds()).toEqual([2, 3])
    h.setCaret(2)
    h.controller.foldMore()
    expect(h.controller.getFolds()).toEqual([0, 2, 3])
    h.setCaret(0)
    h.controller.foldLess()
    expect(h.controller.getFolds()).toEqual([2, 3])
    h.setCaret(2)
    h.controller.foldLess()
    expect(h.controller.getFolds()).toEqual([3])
  })

  it('foldMore/foldLess sin cursor: por niveles en todo el documento', () => {
    const h = mount(text)
    h.controller.foldMore()
    expect(h.controller.getFolds()).toEqual([3])
    h.controller.foldMore()
    expect(h.controller.getFolds()).toEqual([2, 3])
    h.controller.foldMore()
    expect(h.controller.getFolds()).toEqual([0, 2, 3, 5])
    h.controller.foldLess()
    expect(h.controller.getFolds()).toEqual([2, 3])
    h.controller.foldLess()
    expect(h.controller.getFolds()).toEqual([3])
    h.controller.foldLess()
    expect(h.controller.getFolds()).toEqual([])
  })

  it('revealLine despliega todo lo que tapa una línea', () => {
    const h = mount(text)
    h.controller.setFolds([0, 3])
    h.controller.revealLine(4)
    expect(h.controller.getFolds()).toEqual([])
    h.controller.setFolds([0, 5])
    h.controller.revealLine(1)
    expect(h.controller.getFolds()).toEqual([5])
    h.controller.revealLine(0)
    expect(h.controller.getFolds()).toEqual([5])
  })

  it('setFolds descarta lo no plegable y no avisa', () => {
    const h = mount(text)
    h.controller.setFolds([1, 5, 5, 0])
    expect(h.controller.getFolds()).toEqual([0, 5])
    expect(h.changes).toEqual([])
  })

  it('afterRender reaplica las clases a las líneas nuevas y traslada los pliegues', () => {
    const h = mount(text)
    h.controller.toggle(5)
    h.setLines(['intro', ...doc(text)])
    expect(h.controller.getFolds()).toEqual([6])
    expect(hiddenOf(h)).toEqual([7])
    expect(h.classes(6)).toEqual(['veloxmd-fold-header', 'veloxmd-folded'])
    expect(h.changes.at(-1)).toEqual([6])
  })

  it('afterRender sin cambios de texto (cambio de modo) conserva el estado y no avisa', () => {
    const h = mount(text)
    h.controller.toggle(0)
    const count = h.changes.length
    h.setLines([...doc(text)])
    expect(hiddenOf(h)).toEqual([1, 2, 3, 4])
    expect(h.changes.length).toBe(count)
  })

  it('editar dentro de lo oculto despliega', () => {
    const h = mount(text)
    h.controller.toggle(5)
    const next = doc(text)
    next[6] = 'b1 cambiada'
    h.setLines(next)
    expect(h.controller.getFolds()).toEqual([])
    expect(hiddenOf(h)).toEqual([])
  })

  it('una línea que se vuelve plegable gana la marca tras un render parcial', () => {
    const h = mount('a\nb\nc')
    expect(h.classes(0)).toEqual([])
    const next = ['# a', 'b', 'c']
    const prev = h.root.children[0]
    const fresh = document.createElement('div')
    fresh.className = 'live-line'
    fresh.textContent = next[0]
    h.root.replaceChild(fresh, prev)
    h.setLines(next, false)
    expect(h.classes(0)).toEqual(['veloxmd-fold-header'])
  })

  it('al plegar sobre el cursor, lo lleva al final de la cabecera', () => {
    const h = mount(text)
    h.root.contentEditable = 'true'
    h.setCaret(4)
    h.controller.foldAll()
    const selection = document.getSelection()!
    expect(h.root.children[0].contains(selection.anchorNode)).toBe(true)
  })

  it('un clic en el margen izquierdo de una cabecera la alterna', () => {
    const h = mount(text)
    const line = h.root.children[0] as HTMLElement
    vi.spyOn(line, 'getBoundingClientRect').mockReturnValue({
      left: 100, right: 500, top: 0, bottom: 20, width: 400, height: 20, x: 100, y: 0, toJSON() {},
    } as DOMRect)
    const press = (clientX: number) => {
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX, clientY: 10, button: 0 })
      line.dispatchEvent(event)
      return event
    }
    expect(press(150).defaultPrevented).toBe(false)
    expect(h.controller.getFolds()).toEqual([])
    const event = press(90)
    expect(event.defaultPrevented).toBe(true)
    expect(h.controller.getFolds()).toEqual([0])
    press(90)
    expect(h.controller.getFolds()).toEqual([])
    press(20)
    expect(h.controller.getFolds()).toEqual([])
  })

  it('el clic en el margen de una línea no plegable no hace nada', () => {
    const h = mount(text)
    const line = h.root.children[1] as HTMLElement
    vi.spyOn(line, 'getBoundingClientRect').mockReturnValue({
      left: 100, right: 500, top: 20, bottom: 40, width: 400, height: 20, x: 100, y: 20, toJSON() {},
    } as DOMRect)
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 90, clientY: 30, button: 0 })
    line.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })

  it('destroy quita clases y listener', () => {
    const h = mount(text)
    h.controller.toggle(0)
    h.controller.destroy()
    expect(h.root.querySelectorAll('[class*="veloxmd-"]').length).toBe(0)
  })
})
