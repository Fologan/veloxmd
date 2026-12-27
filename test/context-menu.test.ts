import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildEditorMenu as build,
  codeRanges,
  ContextMenuController,
  deleteFootnoteEdit,
  EDITOR_COMMAND_IDS,
  EDITOR_COMMANDS,
  headingOf,
  openMenu,
  selectedTextOf,
  tokenAt,
  type ContextMenuHost,
  type MenuContext,
  type MenuEntry,
  type MenuEnv,
  type MenuItem,
  type TableAction,
} from '../src/features/context-menu'
import { applyEdit } from '../src/features/typing'
import { labelsFor } from '../src/labels'
import { learnSpelling, resetSpelling, SpellingController } from '../src/features/spelling'

const SPANISH = labelsFor('es').contextMenu
const buildEditorMenu = (context: MenuContext, env: MenuEnv, labels = SPANISH) => build(context, env, labels)

// -----------------------------------------------------------------------------
// tokenAt
// -----------------------------------------------------------------------------

describe('tokenAt', () => {
  it('wikilink: destino, alias, embed y tramo de edición', () => {
    const line = 'ver [[Nota|alias]] y ![[img.png]]'
    expect(tokenAt(line, 6)).toEqual({ type: 'wikilink', from: 4, to: 18, text: 'alias', target: 'Nota', edit: { from: 6, to: 16 } })
    expect(tokenAt(line, 4)?.type).toBe('wikilink')
    expect(tokenAt(line, 18)?.type).toBe('wikilink')
    expect(tokenAt(line, 3)).toBeNull()
    const embed = tokenAt(line, 25)!
    expect(embed).toMatchObject({ type: 'wikilink', target: 'img.png', text: 'img.png', from: 21, edit: { from: 24, to: 31 } })
  })

  it('wikilink con encabezado y escape final', () => {
    expect(tokenAt('[[Nota#Sección]]', 3)?.target).toBe('Nota#Sección')
    expect(tokenAt('[[Nota\\|x]]', 3)?.target).toBe('Nota')
  })

  it('enlace Markdown externo e interno', () => {
    const line = 'un [sitio](https://ejemplo.com/a) aquí'
    expect(tokenAt(line, 5)).toEqual({
      type: 'link', from: 3, to: 33, text: 'sitio', target: 'https://ejemplo.com/a', edit: { from: 11, to: 32 },
    })
    const internal = tokenAt('[mi nota](Mi%20nota.md)', 2)!
    expect(internal).toMatchObject({ type: 'link', text: 'mi nota', target: 'Mi nota.md', edit: { from: 10, to: 22 } })
  })

  it('enlace con <url>, título, paréntesis y corchetes en el texto', () => {
    expect(tokenAt('[a](<mi nota.md>)', 1)).toMatchObject({ target: 'mi nota.md', edit: { from: 5, to: 15 } })
    expect(tokenAt('[a](https://x.com "título")', 1)).toMatchObject({ target: 'https://x.com', edit: { from: 4, to: 17 } })
    expect(tokenAt('[w](https://es.wikipedia.org/wiki/A_(b))', 1)?.target).toBe('https://es.wikipedia.org/wiki/A_(b)')
    expect(tokenAt('[ver [1]](n.md)', 1)).toMatchObject({ text: 'ver [1]', target: 'n.md' })
    expect(tokenAt('![alt](foto.png)', 3)).toMatchObject({ type: 'link', target: 'foto.png' })
    expect(tokenAt('[x](%E0%A4%A)', 1)?.target).toBe('%E0%A4%A')
  })

  it('URL suelta, www y autoenlace', () => {
    expect(tokenAt('mira https://x.com/a, vale', 8)).toMatchObject({ type: 'url', from: 5, to: 20, text: 'https://x.com/a', target: 'https://x.com/a' })
    expect(tokenAt('en www.x.com.', 5)).toMatchObject({ type: 'url', text: 'www.x.com', target: 'https://www.x.com' })
    expect(tokenAt('<mailto:a@b.c>', 3)).toMatchObject({ type: 'url', target: 'mailto:a@b.c', edit: { from: 1, to: 13 } })
    expect(tokenAt('(https://x.com)', 4)?.text).toBe('https://x.com')
  })

  it('tags: no números, no el # del encabezado, sí tras paréntesis', () => {
    expect(tokenAt('hola #idea/sub fin', 7)).toEqual({ type: 'tag', from: 5, to: 14, text: '#idea/sub', edit: { from: 6, to: 14 } })
    expect(tokenAt('issue #123', 8)).toBeNull()
    expect(tokenAt('(#tag)', 2)?.text).toBe('#tag')
    expect(tokenAt('a#no', 2)).toBeNull()
    expect(tokenAt('## Título #tag', 12)?.type).toBe('tag')
    expect(tokenAt('## Título #tag', 1)?.type).toBe('heading')
    expect(tokenAt('#tag', 1)?.type).toBe('tag')
  })

  it('referencia de nota al pie (no la definición)', () => {
    expect(tokenAt('texto[^nota] sigue', 7)).toEqual({ type: 'footnote', from: 5, to: 12, text: 'nota', edit: { from: 7, to: 11 } })
    expect(tokenAt('[^nota]: definición', 3)).toBeNull()
  })

  it('id de bloque al final de la línea', () => {
    expect(tokenAt('Párrafo ^abc-1', 10)).toEqual({ type: 'blockid', from: 8, to: 14, text: 'abc-1', edit: { from: 9, to: 14 } })
    expect(tokenAt('Párrafo ^abc-1 más', 10)).toBeNull()
  })

  it('encabezado cuando no hay nada más', () => {
    expect(tokenAt('## Mi título ##', 5)).toEqual({ type: 'heading', from: 0, to: 15, text: 'Mi título', edit: { from: 3, to: 12 } })
    expect(tokenAt('> # En cita', 6)).toMatchObject({ type: 'heading', text: 'En cita', edit: { from: 4, to: 11 } })
    expect(tokenAt('## [[Nota]]', 5)?.type).toBe('wikilink')
    expect(tokenAt('#######', 2)).toBeNull()
  })

  it('dentro de código o math en línea no hay nada', () => {
    expect(tokenAt('`[[Nota]]` y [[Otra]]', 3)).toBeNull()
    expect(tokenAt('`[[Nota]]` y [[Otra]]', 15)?.target).toBe('Otra')
    expect(tokenAt('``a ` [[x]]`` b', 7)).toBeNull()
    expect(tokenAt('$#x$ y #y', 2)).toBeNull()
    expect(tokenAt('`https://x.com`', 5)).toBeNull()
  })

  it('codeRanges y headingOf', () => {
    expect(codeRanges('a `b` c $x$ d')).toEqual([{ from: 2, to: 5 }, { from: 8, to: 11 }])
    expect(codeRanges('cuesta $5 y $6')).toEqual([])
    expect(codeRanges('\\`no`')).toEqual([])
    expect(headingOf('### Hola')).toEqual({ level: 3, title: 'Hola', edit: { from: 4, to: 8 } })
    expect(headingOf('#Hola')).toBeNull()
    expect(headingOf('texto')).toBeNull()
  })

  it('texto sin nada', () => {
    expect(tokenAt('', 0)).toBeNull()
    expect(tokenAt('solo texto', 3)).toBeNull()
  })
})

// -----------------------------------------------------------------------------
// deleteFootnoteEdit
// -----------------------------------------------------------------------------

describe('deleteFootnoteEdit', () => {
  const run = (lines: string[], id: string) => {
    const edit = deleteFootnoteEdit(lines, id)
    return edit ? { doc: applyEdit(lines.join('\n'), edit), caret: edit.head } : null
  }

  it('quita las referencias y la definición con su salto de línea', () => {
    const lines = ['Uno[^a] y dos[^b].', 'Otra[^a].', '', '[^a]: nota a', '[^b]: nota b']
    expect(run(lines, 'a')).toEqual({ doc: 'Uno y dos[^b].\nOtra.\n\n[^b]: nota b', caret: 3 })
  })

  it('se lleva las líneas de continuación sangradas', () => {
    const lines = ['x[^n]', '[^n]: primera', '    segunda', '  tercera', 'fin']
    expect(run(lines, 'n')?.doc).toBe('x\nfin')
  })

  it('definición en la primera línea', () => {
    expect(run(['[^1]: def', 'texto[^1]'], '1')?.doc).toBe('texto')
  })

  it('ids con caracteres de regex y sin definición', () => {
    expect(run(['a[^x.y] b[^xzy]'], 'x.y')?.doc).toBe('a b[^xzy]')
    expect(deleteFootnoteEdit(['nada'], 'q')).toBeNull()
  })

  it('no toma una definición dentro de un bloque de código', () => {
    expect(run(['a[^c]', '```', '[^c]: no', '```', '[^c]: sí'], 'c')?.doc).toBe('a\n```\n[^c]: no\n```')
  })
})

// -----------------------------------------------------------------------------
// buildEditorMenu
// -----------------------------------------------------------------------------

function fakeEnv(overrides: Partial<MenuEnv> = {}) {
  const calls: unknown[][] = []
  const spy = (name: string) => (...args: unknown[]) => {
    calls.push([name, ...args])
  }
  const env: MenuEnv = {
    exec: spy('exec'),
    replaceWord: spy('replaceWord'),
    addWord: spy('addWord'),
    openLink: spy('openLink'),
    openExternal: spy('openExternal'),
    copyText: spy('copyText'),
    select: spy('select'),
    search: spy('search'),
    renameHeading: spy('renameHeading'),
    deleteFootnote: spy('deleteFootnote'),
    cut: spy('cut'),
    copy: spy('copy'),
    paste: spy('paste'),
    pastePlain: spy('pastePlain'),
    selectAll: spy('selectAll'),
    ...overrides,
  }
  return { env, calls }
}

function context(lines: string[], line: number, offset: number, extra: Partial<MenuContext> = {}): MenuContext {
  const at = { line, offset }
  const selection = extra.selection ?? { anchor: at, head: at }
  return { lines, at, selection, selectedText: selectedTextOf(lines, selection), spelling: null, ...extra }
}

const titles = (items: MenuEntry[]) => items.map((item) => (item === '-' ? '-' : item.title))
const find = (items: MenuEntry[], title: string): MenuItem => {
  const item = items.find((entry): entry is MenuItem => entry !== '-' && entry.title === title)
  if (!item) throw new Error(`sin «${title}» en ${titles(items).join(', ')}`)
  return item
}

describe('buildEditorMenu', () => {
  it('menú básico en texto normal, en el orden de Obsidian', () => {
    const { env } = fakeEnv()
    expect(titles(buildEditorMenu(context(['hola'], 0, 2), env))).toEqual([
      'Añadir enlace', 'Añadir enlace externo', '-',
      'Formato', '-', 'Párrafo', '-', 'Insertar', '-',
      'Cortar', 'Copiar', 'Pegar', 'Pegar como texto plano', 'Seleccionar todo',
    ])
  })

  it('sin selección no se puede cortar, copiar ni limpiar formato', () => {
    const { env } = fakeEnv()
    const items = buildEditorMenu(context(['hola'], 0, 2), env)
    expect(find(items, 'Cortar').disabled).toBe(true)
    expect(find(items, 'Copiar').disabled).toBe(true)
    expect(find(find(items, 'Formato').submenu!, 'Limpiar formato').disabled).toBe(true)
  })

  it('ortografía: sugerencias (máx. 6), sustituir y añadir al diccionario', () => {
    const { env, calls } = fakeEnv()
    const spelling = { word: 'kasa', suggestions: ['casa', 'masa', 'gasa', 'pasa', 'tasa', 'rasa', 'basa'], line: 0, from: 0, to: 4 }
    const items = buildEditorMenu(context(['kasa'], 0, 2, { spelling }), env)
    expect(titles(items).slice(0, 9)).toEqual(['casa', 'masa', 'gasa', 'pasa', 'tasa', 'rasa', '-', 'Añadir al diccionario', '-'])
    find(items, 'masa').run!()
    find(items, 'Añadir al diccionario').run!()
    expect(calls).toEqual([['replaceWord', 'masa', spelling], ['addWord', 'kasa']])
  })

  it('ortografía sin sugerencias', () => {
    const { env } = fakeEnv()
    const items = buildEditorMenu(context(['kasa'], 0, 2, { spelling: { word: 'kasa', suggestions: [] } }), env)
    expect(find(items, 'Sin sugerencias').disabled).toBe(true)
  })

  it('wikilink: abrir, pestaña nueva, editar; sin formato', () => {
    const { env, calls } = fakeEnv()
    const items = buildEditorMenu(context(['ver [[Nota|alias]]'], 0, 8), env)
    expect(titles(items)).toEqual([
      'Abrir', 'Abrir en pestaña nueva', '-', 'Añadir enlace', 'Añadir enlace externo', '-', 'Editar enlace', '-',
      'Párrafo', '-', 'Insertar', '-', 'Cortar', 'Copiar', 'Pegar', 'Pegar como texto plano', 'Seleccionar todo',
    ])
    find(items, 'Abrir en pestaña nueva').run!()
    find(items, 'Editar enlace').run!()
    expect(calls).toEqual([['openLink', 'Nota', { newTab: true }], ['select', 0, 6, 0, 16]])
  })

  it('enlace a una nota que no existe: crear', () => {
    const { env, calls } = fakeEnv({ linkExists: () => false })
    const items = buildEditorMenu(context(['[[Nueva]]'], 0, 3), env)
    expect(titles(items)).toContain('Crear esta nota')
    expect(titles(items)).not.toContain('Abrir')
    find(items, 'Crear esta nota').run!()
    expect(calls).toEqual([['openLink', 'Nueva', { newTab: false }]])
  })

  it('sin openLink no hay acciones de abrir', () => {
    const { env } = fakeEnv({ openLink: undefined })
    const items = buildEditorMenu(context(['[[Nota]]'], 0, 3), env)
    expect(titles(items)).not.toContain('Abrir')
    expect(titles(items)).toContain('Editar enlace')
  })

  it('enlace externo: navegador, copiar URL (en info, tras el portapapeles) y editar', () => {
    const { env, calls } = fakeEnv()
    const items = buildEditorMenu(context(['[web](https://x.com)'], 0, 2), env)
    const list = titles(items)
    expect(list[0]).toBe('Abrir en el navegador')
    expect(list.slice(-2)).toEqual(['-', 'Copiar URL'])
    find(items, 'Abrir en el navegador').run!()
    find(items, 'Copiar URL').run!()
    find(items, 'Editar enlace').run!()
    expect(calls).toEqual([['openExternal', 'https://x.com'], ['copyText', 'https://x.com'], ['select', 0, 6, 0, 19]])
  })

  it('URL suelta sin openExternal: solo copiar y editar', () => {
    const { env } = fakeEnv({ openExternal: undefined })
    const items = buildEditorMenu(context(['www.x.com'], 0, 3), env)
    expect(titles(items)).not.toContain('Abrir en el navegador')
    expect(titles(items)).toContain('Copiar URL')
  })

  it('tag: editar tag', () => {
    const { env, calls } = fakeEnv()
    const items = buildEditorMenu(context(['a #tag'], 0, 4), env)
    find(items, 'Editar etiqueta').run!()
    expect(calls).toEqual([['select', 0, 3, 0, 6]])
    expect(titles(items)).not.toContain('Formato')
  })

  it('nota al pie: borrar la referencia y su definición (al final)', () => {
    const { env, calls } = fakeEnv()
    const lines = ['x[^1]', '[^1]: def']
    const items = buildEditorMenu(context(lines, 0, 3), env)
    expect(titles(items).at(-1)).toBe('Borrar la referencia y su nota al pie')
    find(items, 'Borrar la referencia y su nota al pie').run!()
    const edit = calls[0][1] as Parameters<MenuEnv['deleteFootnote']>[0]
    expect(calls[0][0]).toBe('deleteFootnote')
    expect(applyEdit(lines.join('\n'), edit)).toBe('x')
  })

  it('id de bloque: renombrar solo si la app lo da', () => {
    const { env } = fakeEnv()
    expect(titles(buildEditorMenu(context(['p ^id'], 0, 3), env))).not.toContain('Renombrar id de bloque…')
    const withRename = fakeEnv({ renameBlock: vi.fn() })
    const items = buildEditorMenu(context(['p ^id'], 0, 3), withRename.env)
    find(items, 'Renombrar id de bloque…').run!()
    expect(withRename.env.renameBlock).toHaveBeenCalledWith(0, 'id')
  })

  it('buscar la selección (recortada) y añadir enlace desactivado si es multilínea', () => {
    const { env, calls } = fakeEnv()
    const lines = ['una frase bastante larga para recortar', 'otra']
    const one = buildEditorMenu(context(lines, 0, 2, { selection: { anchor: { line: 0, offset: 0 }, head: { line: 0, offset: 38 } } }), env)
    const search = one.find((item) => item !== '-' && item.title.startsWith('Buscar')) as MenuItem
    expect(search.title).toBe('Buscar «una frase bastante larga …»')
    search.run!()
    expect(calls).toEqual([['search', 'una frase bastante larga para recortar']])
    expect(find(one, 'Añadir enlace').disabled).toBe(false)
    expect(find(one, 'Cortar').disabled).toBe(false)
    const two = buildEditorMenu(context(lines, 0, 2, { selection: { anchor: { line: 0, offset: 0 }, head: { line: 1, offset: 2 } } }), env)
    expect(find(two, 'Añadir enlace').disabled).toBe(true)
    expect(find(two, 'Añadir enlace externo').disabled).toBe(true)
  })

  it('sin search no hay «Buscar»', () => {
    const { env } = fakeEnv({ search: undefined })
    const items = buildEditorMenu(context(['abc'], 0, 1, { selection: { anchor: { line: 0, offset: 0 }, head: { line: 0, offset: 3 } } }), env)
    expect(titles(items).some((title) => title.startsWith('Buscar'))).toBe(false)
  })

  it('encabezado: renombrar (al final) y el formato sigue disponible', () => {
    const { env, calls } = fakeEnv()
    const items = buildEditorMenu(context(['', '## Título'], 1, 5), env)
    expect(titles(items).at(-1)).toBe('Renombrar encabezado…')
    expect(titles(items)).toContain('Formato')
    find(items, 'Renombrar encabezado…').run!()
    expect(calls).toEqual([['renameHeading', 1]])
    expect(find(find(items, 'Párrafo').submenu!, 'Encabezado 2').checked).toBe(true)
    expect(find(find(items, 'Párrafo').submenu!, 'Sin encabezado').checked).toBe(false)
  })

  it('dentro de un bloque de código no hay enlaces ni encabezados', () => {
    const { env } = fakeEnv()
    const items = buildEditorMenu(context(['```', '# [[x]]', '```'], 1, 4), env)
    expect(titles(items)).not.toContain('Abrir')
    expect(titles(items)).not.toContain('Renombrar encabezado…')
  })

  it('Formato: orden, checks de lo activo y comandos', () => {
    const { env, calls } = fakeEnv()
    const items = buildEditorMenu(context(['a **negrita** y ==res=='], 0, 6), env)
    const format = find(items, 'Formato').submenu!
    expect(titles(format)).toEqual(['Negrita', 'Cursiva', 'Subrayado', 'Tachado', 'Resaltado', '-', 'Código', 'Fórmula', 'Comentario', '-', 'Limpiar formato'])
    expect(find(format, 'Negrita').checked).toBe(true)
    expect(find(format, 'Cursiva').checked).toBe(false)
    expect(find(format, 'Resaltado').checked).toBe(false)
    find(format, 'Negrita').run!()
    find(format, 'Fórmula').run!()
    find(format, 'Comentario').run!()
    expect(calls).toEqual([['exec', 'editor:toggle-bold'], ['exec', 'editor:toggle-inline-math'], ['exec', 'editor:toggle-comments']])
    const highlight = buildEditorMenu(context(['a **negrita** y ==res=='], 0, 19), env)
    expect(find(find(highlight, 'Formato').submenu!, 'Resaltado').checked).toBe(true)
  })

  it('Resaltado: un submenú de colores con el actual marcado', () => {
    const { env, calls } = fakeEnv()
    const highlight = find(find(buildEditorMenu(context(['==🔴 rojo=='], 0, 5), env), 'Formato').submenu!, 'Resaltado')
    const colors = highlight.submenu!.filter((entry): entry is MenuItem => entry !== '-')
    expect(colors.filter((item) => item.checked).map((item) => item.id)).toEqual(['red'])
    colors.find((item) => item.id === 'blue')!.run!()
    expect(calls).toEqual([['exec', 'editor:toggle-highlight-blue']])
  })

  it('cada elemento trae un id fijo, sea cual sea el idioma', () => {
    const { env } = fakeEnv()
    const ids = (labels = SPANISH) => buildEditorMenu(context(['ver [[Nota]]'], 0, 8), env, labels).map((entry) => (entry === '-' ? '-' : entry.id))
    expect(ids()).toContain('openInNewTab')
    expect(ids()).toEqual(ids(labelsFor('en').contextMenu))
  })

  it('Formato con selección: varios activos a la vez', () => {
    const { env } = fakeEnv()
    const lines = ['~~**ambos**~~']
    const items = buildEditorMenu(context(lines, 0, 5, { selection: { anchor: { line: 0, offset: 4 }, head: { line: 0, offset: 9 } } }), env)
    const format = find(items, 'Formato').submenu!
    expect(find(format, 'Negrita').checked).toBe(true)
    expect(find(format, 'Tachado').checked).toBe(true)
    expect(find(format, 'Cursiva').checked).toBe(false)
    expect(find(format, 'Limpiar formato').disabled).toBe(false)
  })

  it('Párrafo e Insertar: orden y comandos', () => {
    const { env, calls } = fakeEnv()
    const items = buildEditorMenu(context(['texto'], 0, 1), env)
    const paragraph = find(items, 'Párrafo').submenu!
    expect(titles(paragraph)).toEqual([
      'Lista de viñetas', 'Lista numerada', 'Lista de tareas', '-',
      'Encabezado 1', 'Encabezado 2', 'Encabezado 3', 'Encabezado 4', 'Encabezado 5', 'Encabezado 6', 'Sin encabezado', '-', 'Cita',
    ])
    expect(find(paragraph, 'Sin encabezado').checked).toBe(true)
    const insert = find(items, 'Insertar').submenu!
    expect(titles(insert)).toEqual(['Nota al pie', 'Tabla', 'Aviso', 'Línea horizontal', '-', 'Bloque de código', 'Bloque de fórmula'])
    for (const item of [...paragraph, ...insert]) if (item !== '-') item.run!()
    expect(calls.map((call) => call[1])).toEqual([
      'editor:toggle-bullet-list', 'editor:toggle-numbered-list', 'editor:toggle-checklist-status',
      'editor:set-heading-1', 'editor:set-heading-2', 'editor:set-heading-3', 'editor:set-heading-4',
      'editor:set-heading-5', 'editor:set-heading-6', 'editor:set-heading-0', 'editor:toggle-blockquote',
      'editor:insert-footnote', 'editor:insert-table', 'editor:insert-callout', 'editor:insert-horizontal-rule',
      'editor:insert-codeblock', 'editor:insert-mathblock',
    ])
    expect(calls.every((call) => EDITOR_COMMAND_IDS.includes(call[1] as never))).toBe(true)
  })

  it('encabezados mezclados: ninguno marcado', () => {
    const { env } = fakeEnv()
    const lines = ['# a', '## b']
    const items = buildEditorMenu(context(lines, 0, 1, { selection: { anchor: { line: 0, offset: 0 }, head: { line: 1, offset: 2 } } }), env)
    expect(find(items, 'Párrafo').submenu!.some((item) => item !== '-' && item.checked)).toBe(false)
  })

  it('tabla: Fila y Columna con can/run; Párrafo e Insertar desactivados', () => {
    const ran: TableAction[] = []
    const table = { can: (action: TableAction) => action !== 'row-up', run: (action: TableAction) => void ran.push(action) }
    const { env } = fakeEnv({ table })
    const items = buildEditorMenu(context(['| a |'], 0, 2), env)
    expect(titles(items)).toEqual([
      'Añadir enlace', 'Añadir enlace externo', '-', 'Formato', '-', 'Párrafo', '-', 'Insertar', '-', 'Fila', 'Columna', '-',
      'Cortar', 'Copiar', 'Pegar', 'Pegar como texto plano', 'Seleccionar todo',
    ])
    expect(find(items, 'Párrafo').disabled).toBe(true)
    expect(find(items, 'Insertar').disabled).toBe(true)
    const row = find(items, 'Fila').submenu!
    expect(titles(row)).toEqual(['Añadir fila encima', 'Añadir fila debajo', '-', 'Subir fila', 'Bajar fila', '-', 'Duplicar fila', 'Borrar fila'])
    expect(find(row, 'Subir fila').disabled).toBe(true)
    const column = find(items, 'Columna').submenu!
    expect(titles(column).filter((t) => t !== '-')).toHaveLength(11)
    find(column, 'Ordenar de la Z a la A').run!()
    find(column, 'Centrar').run!()
    expect(ran).toEqual(['sort-desc', 'col-align-center'])
  })

  it('portapapeles', () => {
    const { env, calls } = fakeEnv()
    const items = buildEditorMenu(context(['abc'], 0, 1, { selection: { anchor: { line: 0, offset: 0 }, head: { line: 0, offset: 3 } } }), env)
    for (const title of ['Cortar', 'Copiar', 'Pegar', 'Pegar como texto plano', 'Seleccionar todo']) find(items, title).run!()
    expect(calls.map((call) => call[0])).toEqual(['cut', 'copy', 'paste', 'pastePlain', 'selectAll'])
  })

  it('labels configurables', () => {
    const { env } = fakeEnv()
    const labels = { ...SPANISH, paste: 'Paste', heading: 'Heading {level}', search: 'Find "{text}"' }
    const items = buildEditorMenu(context(['abc'], 0, 1, { selection: { anchor: { line: 0, offset: 0 }, head: { line: 0, offset: 3 } } }), env, labels)
    expect(titles(items)).toContain('Paste')
    expect(titles(items)).toContain('Find "abc"')
    expect(titles(find(items, 'Párrafo').submenu!)).toContain('Heading 3')
  })
})

describe('EDITOR_COMMANDS', () => {
  const run = (id: (typeof EDITOR_COMMAND_IDS)[number], doc: string, anchor: number, head = anchor) => {
    const edit = EDITOR_COMMANDS[id]({ doc, anchor, head })
    return edit ? applyEdit(doc, edit) : doc
  }

  it('cada id tiene comando', () => {
    expect(Object.keys(EDITOR_COMMANDS).sort()).toEqual([...EDITOR_COMMAND_IDS].sort())
  })

  it('aplican los comandos de typing', () => {
    expect(run('editor:toggle-bold', 'hola', 0, 4)).toBe('**hola**')
    expect(run('editor:toggle-highlight', 'hola', 0, 4)).toBe('==hola==')
    expect(run('editor:set-heading-2', 'hola', 1)).toBe('## hola')
    expect(run('editor:set-heading-0', '## hola', 1)).toBe('hola')
    expect(run('editor:toggle-numbered-list', 'a\nb', 0, 3)).toBe('1. a\n2. b')
    expect(run('editor:insert-codeblock', '', 0)).toContain('```')
    expect(run('editor:insert-mathblock', '', 0)).toContain('$$')
  })
})

// -----------------------------------------------------------------------------
// Vista
// -----------------------------------------------------------------------------

describe('openMenu', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    document.body.replaceChildren()
    vi.useRealTimers()
  })

  const key = (name: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }))
  const panels = () => [...document.querySelectorAll('.veloxmd-context-menu')]
  const active = () => document.querySelector('.veloxmd-context-menu-item.active .veloxmd-context-menu-title')?.textContent

  function setup() {
    const ran: string[] = []
    const items: MenuEntry[] = [
      '-',
      { title: 'Uno', run: () => ran.push('uno') },
      { title: 'Desactivado', disabled: true, run: () => ran.push('no') },
      '-',
      '-',
      {
        title: 'Sub',
        submenu: [
          { title: 'Hijo A', checked: true, run: () => ran.push('a') },
          '-',
          { title: 'Hijo B', run: () => ran.push('b') },
        ],
      },
      '-',
    ]
    const handle = openMenu(items, 30, 40, document.body)
    vi.runAllTimers()
    return { ran, handle }
  }

  it('pinta elementos, separadores sobrantes fuera, check y flecha', () => {
    setup()
    const menu = panels()[0] as HTMLElement
    expect(menu.style.left).toBe('30px')
    expect(menu.style.top).toBe('40px')
    expect([...menu.children].map((node) => node.className)).toEqual([
      'veloxmd-context-menu-item', 'veloxmd-context-menu-item disabled', 'veloxmd-context-menu-separator', 'veloxmd-context-menu-item',
    ])
    expect(menu.querySelector('.disabled')?.getAttribute('aria-disabled')).toBe('true')
    expect(menu.children[3].querySelector('.veloxmd-context-menu-arrow')?.textContent).toBe('›')
  })

  it('clic ejecuta y cierra; desactivado no hace nada', () => {
    const { ran } = setup()
    ;(document.querySelectorAll('.veloxmd-context-menu-item')[1] as HTMLElement).click()
    expect(ran).toEqual([])
    expect(panels()).toHaveLength(1)
    ;(document.querySelectorAll('.veloxmd-context-menu-item')[0] as HTMLElement).click()
    expect(ran).toEqual(['uno'])
    expect(panels()).toHaveLength(0)
  })

  it('teclado: flechas saltan desactivados, → abre el submenú, ← lo cierra, Enter ejecuta', () => {
    const { ran } = setup()
    key('ArrowDown')
    expect(active()).toBe('Uno')
    key('ArrowDown')
    expect(active()).toBe('Sub')
    key('ArrowDown')
    expect(active()).toBe('Uno')
    key('ArrowUp')
    expect(active()).toBe('Sub')
    key('ArrowRight')
    expect(panels()).toHaveLength(2)
    expect(panels()[1].classList.contains('veloxmd-context-submenu')).toBe(true)
    expect(panels()[1].querySelector('.active .veloxmd-context-menu-title')?.textContent).toBe('Hijo A')
    expect(panels()[1].querySelector('.veloxmd-context-menu-check')?.textContent).toBe('✓')
    key('ArrowLeft')
    expect(panels()).toHaveLength(1)
    key('ArrowRight')
    key('ArrowDown')
    key('Enter')
    expect(ran).toEqual(['b'])
    expect(panels()).toHaveLength(0)
  })

  it('pasar el ratón abre el submenú y cerrarlo al pasar a otro', () => {
    setup()
    const buttons = document.querySelectorAll('.veloxmd-context-menu-item')
    buttons[2].dispatchEvent(new MouseEvent('mouseenter'))
    expect(panels()).toHaveLength(2)
    buttons[0].dispatchEvent(new MouseEvent('mouseenter'))
    expect(panels()).toHaveLength(1)
  })

  it('Escape y clic fuera cierran; abrir otro cierra el anterior', () => {
    setup()
    key('Escape')
    expect(panels()).toHaveLength(0)
    setup()
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(panels()).toHaveLength(0)
    setup()
    setup()
    expect(panels()).toHaveLength(1)
  })

  it('no cabe a la derecha: se pega al borde', () => {
    const items: MenuEntry[] = [{ title: 'x' }]
    const original = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function () {
      return { left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100, x: 0, y: 0, toJSON() {} } as DOMRect
    }
    try {
      openMenu(items, window.innerWidth - 50, window.innerHeight - 10, document.body)
      const menu = panels()[0] as HTMLElement
      expect(menu.style.left).toBe(`${window.innerWidth - 208}px`)
      expect(menu.style.top).toBe(`${window.innerHeight - 108}px`)
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original
    }
  })
})

// -----------------------------------------------------------------------------
// Controlador
// -----------------------------------------------------------------------------

describe('ContextMenuController', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    document.body.replaceChildren()
    vi.useRealTimers()
  })

  function setup(selection: { anchor: { line: number; offset: number }; head: { line: number; offset: number } } | null, spelling = false) {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const caret: number[][] = []
    const host: ContextMenuHost = {
      root,
      getLines: () => ['hola kasa', '[[Nota]]'],
      positionFromPoint: (x) => (x < 0 ? null : { line: x >= 100 ? 1 : 0, offset: x % 100 }),
      getSelection: () => selection,
      setCaret: (line, offset) => void caret.push([line, offset]),
      spellingAt: spelling ? async (line, offset) => (line === 0 && offset >= 5 ? { word: 'kasa', from: 5, to: 9, suggestions: ['casa'] } : null) : undefined,
    }
    const { env, calls } = fakeEnv()
    const controller = new ContextMenuController(host, env, SPANISH)
    return { root, caret, calls, controller }
  }

  const rightClick = (root: HTMLElement, x: number) => {
    const event = new MouseEvent('contextmenu', { clientX: x, clientY: 10, bubbles: true, cancelable: true })
    root.dispatchEvent(event)
    return event
  }
  const menuTitles = () => [...document.querySelectorAll('.veloxmd-context-menu .veloxmd-context-menu-title')].map((node) => node.textContent)

  it('clic fuera de la selección: mueve el cursor y abre el menú', async () => {
    const { root, caret } = setup({ anchor: { line: 0, offset: 0 }, head: { line: 0, offset: 2 } })
    const event = rightClick(root, 104)
    expect(event.defaultPrevented).toBe(true)
    await vi.runAllTimersAsync()
    expect(caret).toEqual([[1, 4]])
    expect(menuTitles().slice(0, 2)).toEqual(['Abrir', 'Abrir en pestaña nueva'])
  })

  it('clic dentro de la selección: la conserva', async () => {
    const { root, caret } = setup({ anchor: { line: 0, offset: 0 }, head: { line: 0, offset: 4 } })
    rightClick(root, 2)
    await vi.runAllTimersAsync()
    expect(caret).toEqual([])
    expect(menuTitles()).toContain('Buscar «hola»')
  })

  it('sugerencias de ortografía y sustituir', async () => {
    const { root, calls } = setup(null, true)
    rightClick(root, 6)
    await vi.runAllTimersAsync()
    expect(menuTitles().slice(0, 2)).toEqual(['casa', 'Añadir al diccionario'])
    ;(document.querySelector('.veloxmd-context-menu-item') as HTMLElement).click()
    expect(calls[0]).toEqual(['replaceWord', 'casa', { word: 'kasa', from: 5, to: 9, suggestions: ['casa'], line: 0 }])
  })

  it('fuera del texto deja el menú nativo; destroy deja de escuchar', async () => {
    const { root, controller } = setup(null)
    expect(rightClick(root, -1).defaultPrevented).toBe(false)
    controller.destroy()
    expect(rightClick(root, 3).defaultPrevented).toBe(false)
  })

  it('tableAt añade Fila y Columna', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const { env } = fakeEnv()
    new ContextMenuController(
      {
        root,
        getLines: () => ['| a |'],
        positionFromPoint: () => ({ line: 0, offset: 2 }),
        getSelection: () => null,
        setCaret: () => {},
        tableAt: () => ({ can: () => true, run: () => {} }),
      },
      env,
      SPANISH,
    )
    rightClick(root, 2)
    await vi.runAllTimersAsync()
    expect(menuTitles()).toContain('Fila')
    expect(menuTitles()).toContain('Columna')
  })

  it('open() sin posición usa el cursor (tecla Menú)', async () => {
    const { controller } = setup({ anchor: { line: 1, offset: 3 }, head: { line: 1, offset: 3 } })
    await controller.open(10, 10)
    expect(menuTitles()[0]).toBe('Abrir')
  })
})

// -----------------------------------------------------------------------------
// SpellingController.spellingAt
// -----------------------------------------------------------------------------

describe('SpellingController.spellingAt', () => {
  afterEach(() => {
    resetSpelling()
    document.body.replaceChildren()
  })

  function setup(lines: string[], bad: string[]) {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const added: string[] = []
    const checked: string[][] = []
    const controller = new SpellingController(
      { root, wrapper: root, getLines: () => lines, getCaret: () => null, replaceInLine: () => {} },
      {
        check: async (words) => {
          checked.push(words)
          return words.filter((word) => bad.includes(word))
        },
        suggest: async (word) => [word.replace('k', 'c')],
        addWord: async (word) => void added.push(word),
      },
      undefined,
      { contextMenu: false },
    )
    return { root, controller, added, checked }
  }

  it('devuelve la falta con su tramo y sugerencias; null si está bien', async () => {
    const { controller } = setup(['una kasa bonita'], ['kasa'])
    expect(await controller.spellingAt(0, 6)).toEqual({ word: 'kasa', from: 4, to: 8, suggestions: ['casa'] })
    expect(await controller.spellingAt(0, 10)).toBeNull()
    expect(await controller.spellingAt(0, 3)).toBeNull()
    expect((await controller.spellingAt(0, 4))?.word).toBe('kasa')
    expect(await controller.spellingAt(5, 0)).toBeNull()
    controller.destroy()
  })

  it('usa lo ya sabido y salta código', async () => {
    learnSpelling(['kasa'], true)
    const { controller, checked } = setup(['```', 'kasa', '```', 'kasa'], [])
    expect(await controller.spellingAt(1, 1)).toBeNull()
    expect((await controller.spellingAt(3, 1))?.word).toBe('kasa')
    expect(checked.flat()).not.toContain('kasa')
    controller.destroy()
  })

  it('addWord la da por buena', async () => {
    const { controller, added } = setup(['kasa'], ['kasa'])
    expect(await controller.spellingAt(0, 1)).not.toBeNull()
    controller.addWord('kasa')
    expect(await controller.spellingAt(0, 1)).toBeNull()
    await Promise.resolve()
    expect(added).toEqual(['kasa'])
    controller.destroy()
  })

  it('con contextMenu: false no abre su menú propio', async () => {
    learnSpelling(['kasa'], true)
    const { root, controller } = setup(['kasa'], ['kasa'])
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    root.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(document.querySelector('.veloxmd-spell-menu')).toBeNull()
    controller.destroy()
  })
})

describe('aspecto del menú', () => {
  it('cuelga de la página pero lleva los colores y la letra del editor', () => {
    const editor = document.createElement('div')
    editor.style.setProperty('--veloxmd-popup-bg', '#101010')
    editor.style.setProperty('--veloxmd-ui-font', 'Inter')
    document.body.appendChild(editor)
    const menu = openMenu([{ id: 'a', title: 'A', run() {} }], 0, 0, document.body, editor)
    const root = document.querySelector<HTMLElement>('.veloxmd-context-menu-root')!
    expect(root.style.getPropertyValue('--veloxmd-popup-bg')).toBe('#101010')
    expect(root.style.getPropertyValue('--veloxmd-ui-font')).toBe('Inter')
    menu.close()
    editor.remove()
  })
})
