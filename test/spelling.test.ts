import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveEditorPlus } from '../src/editorPlus'
import { documentWords, lineWords, resetSpelling, skippedLines } from '../src/features/spelling'

const words = (text: string) => lineWords(text, 0).map((item) => item.word)

describe('palabras revisables', () => {
  it('saca palabras con tildes, eñes y apóstrofos', () => {
    expect(words('Mañana hago el deploy, don’t worry')).toEqual(['Mañana', 'hago', 'el', 'deploy', 'don’t', 'worry'])
  })

  it('salta código, URLs, destinos de enlace, etiquetas y #tags', () => {
    expect(words('usa `npm instal` en https://exmple.com/pagna')).toEqual(['usa', 'en'])
    expect(words('[mi texto](http://x.com/ruta) y <span class="raro">')).toEqual(['mi', 'texto'])
    expect(words('ver [[Nota rara|texto visible]] #etiqeta')).toEqual(['ver', 'texto', 'visible'])
  })

  it('salta identificadores, correos y rutas', () => {
    expect(words('mi_variable correo@dominio.com C:/ruta/archivo v2beta')).toEqual([])
  })

  it('salta frontmatter y bloques de código', () => {
    const lines = ['---', 'titulo: algo', '---', 'Texto bueno', '```', 'codigo maloo', '```', 'fin']
    expect([...skippedLines(lines)].sort((a, b) => a - b)).toEqual([0, 1, 2, 4, 5, 6])
    expect(documentWords(lines).map((item) => item.word)).toEqual(['Texto', 'bueno', 'fin'])
  })
})

describe('LiveEditor con corrector', () => {
  const editors: LiveEditorPlus[] = []

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    resetSpelling()
  })

  afterEach(() => {
    for (const editor of editors.splice(0)) editor.destroy()
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function setup(bad: string[], ready = true) {
    const asked: string[][] = []
    const added: string[] = []
    let isReady = ready
    const checker = {
      check: async (list: string[]) => {
        asked.push(list)
        return isReady ? list.filter((word) => bad.includes(word)) : null
      },
      suggest: async () => ['casa'],
      addWord: async (word: string) => {
        added.push(word)
      },
    }
    const container = document.createElement('div')
    document.body.appendChild(container)
    const editor = new LiveEditorPlus(container, { spellChecker: checker })
    editors.push(editor)
    const controller = (editor as unknown as { spelling: { getMisspelled(): { word: string }[] } }).spelling
    return { editor, asked, added, controller, setReady: (value: boolean) => (isReady = value) }
  }

  it('marca las faltas y pregunta cada palabra una sola vez', async () => {
    const { editor, asked, controller } = setup(['kasa'])
    editor.setValue('una kasa y otra kasa')
    window.getSelection()?.removeAllRanges()
    await vi.advanceTimersByTimeAsync(300)
    expect(controller.getMisspelled().map((item) => item.word)).toEqual(['kasa', 'kasa'])
    expect(asked.flat().filter((word) => word === 'kasa')).toHaveLength(1)
  })

  it('si el corrector aún carga, vuelve a preguntar más tarde', async () => {
    const { editor, controller, setReady } = setup(['kasa'], false)
    editor.setValue('kasa')
    window.getSelection()?.removeAllRanges()
    await vi.advanceTimersByTimeAsync(300)
    expect(controller.getMisspelled()).toEqual([])
    setReady(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(controller.getMisspelled().map((item) => item.word)).toEqual(['kasa'])
  })
})
