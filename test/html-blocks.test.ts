import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LiveEditorPlus } from '../src/editorPlus.js'
import { awakePages } from '../src/features/html/index.js'
import { htmlFences, mapHtmlFences } from '../src/features/html/fences.js'
import { guardLoops } from '../src/features/html/loop-guard.js'
import { htmlPage } from '../src/features/html/page.js'
import { LiveViewer } from '../src/viewer.js'

describe('freno de bucles', () => {
  const guarded = (code: string) => guardLoops(code).replaceAll('__veloxmdTick', 'T')

  it('frena while, do…while y for', () => {
    expect(guarded('while (a) b()')).toBe('while (T(),a) b()')
    expect(guarded('do { x++ } while(x < 3)')).toBe('do { x++ } while(T(),x < 3)')
    expect(guarded('for (let i = 0; i < n; i++) {}')).toBe('for (let i = 0;T(), i < n; i++) {}')
    expect(guarded('for (;;) {}')).toBe('for (;T();) {}')
    expect(guarded('for (; /* nada */ ;) {}')).toBe('for (;T() /* nada */ ;) {}')
  })

  it('deja los que tienen fin: for…of y for…in', () => {
    for (const code of ['for (const a of b) c(a)', 'for (const k in o) {}', 'for await (const a of b) {}']) expect(guarded(code)).toBe(code)
  })

  it('no confunde con código lo que no lo es', () => {
    for (const code of [
      '"while (x)"', "'for (;;)'", '`while (x)`', '// while (x)', '/* for (;;) */', '/while (x)/.test(s)', 'return /for (;;)/', 'a.while (x)', 'const s = "\\"while (x)"', '[/[/]while (x)/]',
    ]) expect(guarded(code)).toBe(code)
  })

  it('entra en las plantillas y sale de ellas', () => {
    expect(guarded('`a ${(() => { while (x) {} })()} while (y)`; while (z) {}')).toBe('`a ${(() => { while (T(),x) {} })()} while (y)`; while (T(),z) {}')
  })

  it('los bucles dentro de la cabecera de un for también', () => {
    expect(guarded('for (let i = (() => { for (;;) break })(); i < 1; i++) while (q) r()'))
      .toBe('for (let i = (() => { for (;T();) break })();T(), i < 1; i++) while (T(),q) r()')
  })

  it('el código sigue haciendo lo mismo', () => {
    const code = 'let s = 0; for (let i = 0, j = 9; i < j; i++, j--) { let k = 3; do { s += i / 2 / 1 } while (k--); while (k < 5) k++ } return s'
    const run = (text: string) => new Function('__veloxmdTick', text)(() => true)
    expect(run(guardLoops(code))).toBe(run(code))
  })
})

describe('la página de un bloque', () => {
  it('va con todo dentro: sin nada de internet', () => {
    expect(htmlPage('<p>hola</p>')).toContain(`content="default-src 'none';`)
    expect(htmlPage('<p>hola</p>')).toMatch(/<p>hola<\/p>$/)
  })

  it('frena el código, pero no toca los datos ni las plantillas', () => {
    const page = htmlPage('<script>while(a);</script><script type="module">while(b);</script><script type="application/json">{"t":"while (c)"}</script>')
    expect(page).toContain('while(__veloxmdTick(),a)')
    expect(page).toContain('while(__veloxmdTick(),b)')
    expect(page).toContain('"while (c)"')
  })

  it('el alto de la ventana es fijo: el bloque crece con su contenido', () => {
    const page = htmlPage('<style>a{height:100vh;width:50vw}</style><b style="min-height:.5dvh">90vh</b>')
    expect(page).toContain('a{height:calc(var(--veloxmd-vh, 6px) * 100);width:50vw}')
    expect(page).toContain('style="min-height:calc(var(--veloxmd-vh, 6px) * 0.5)"')
    expect(page).toContain('>90vh<')
  })

  it('una condición no admite variables, y `:fullscreen` es lo que marca la nota', () => {
    const page = htmlPage('<style>@media (min-height:50vh) and (width>1px){a:fullscreen{top:1vh}}#a:not(:-webkit-full-screen){--alto-100vh:1}</style>')
    expect(page).toContain('@media (min-height:300px) and (width>1px){a[data-veloxmd-full]{top:calc(var(--veloxmd-vh, 6px) * 1)}}#a:not([data-veloxmd-full]){--alto-100vh:1}')
  })

  it('no toca «vh» dentro de una foto, un texto o un comentario', () => {
    const css = '/* don\'t 5vh */ a{background:url(data:image/webp;base64,AA/8vh+7VH=) 0 -10vh;content:"9vh"} b{background:url("data:x,3vh")}'
    const page = htmlPage(`<style>${css}</style><i style="background:url('data:x,3vh');top:10vh"></i>`)
    expect(page).toContain(`<style>${css.replace('-10vh', 'calc(var(--veloxmd-vh, 6px) * -10)')}</style><i style="background:url('data:x,3vh');top:calc(var(--veloxmd-vh, 6px) * 10)"></i>`)
  })
})

describe('los bloques HTML de una nota', () => {
  const lines = ['```html', '<b>uno</b>', '```', '````md', '```html', 'ejemplo', '```', '````', '~~~html Paleta', 'dos', 'líneas', '~~~', '```html código', 'x', '```', '```html', 'sin cerrar']

  it('encuentra los que se dibujan', () => {
    expect(htmlFences(lines)).toEqual([{ line: 0, code: '<b>uno</b>' }, { line: 8, code: 'dos\nlíneas' }])
  })

  it('cambia la cabecera y nada más', () => {
    const text = mapHtmlFences(lines.join('\n'), (info, code) => (code.startsWith('dos') ? `${info} #xywh=1,2,3,4` : null))
    expect(text).toBe(lines.join('\n').replace('~~~html Paleta', '~~~html Paleta #xywh=1,2,3,4'))
  })
})

describe('dibujados en la nota', () => {
  const NOTE = 'Antes\n\n```html\n<b>hola</b>\n```\n\n```html código\n<i>x</i>\n```\n\nDespués'
  const open: Array<{ destroy(): void }> = []
  let watchers: Array<{ see(near: boolean): void; stop: ReturnType<typeof vi.fn> }> = []

  beforeEach(() => {
    watchers = []
    vi.stubGlobal('IntersectionObserver', class {
      disconnect = vi.fn()
      constructor(told: (entries: Array<{ isIntersecting: boolean }>) => void) {
        watchers.push({ see: (near) => told([{ isIntersecting: near }]), stop: this.disconnect })
      }
      observe() {}
    })
  })

  afterEach(() => {
    open.splice(0).forEach((view) => view.destroy())
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  const mount = (View: typeof LiveViewer | typeof LiveEditorPlus, htmlPages?: object) => {
    const container = document.createElement('div')
    document.body.append(container)
    const view = new View(container, { hooks: { htmlPages } } as never)
    open.push(view)
    view.setValue(NOTE)
    if (view instanceof LiveEditorPlus) view.setViewMode('hybrid')
    return container
  }

  it('sin pedirlo, un ```html es código', () => {
    expect(mount(LiveViewer).querySelector('.veloxmd-html-surface')).toBeNull()
  })

  it('al leer: aislado, y en marcha solo cuando se acerca', () => {
    const container = mount(LiveViewer, {})
    expect(container.querySelectorAll('.veloxmd-html-surface')).toHaveLength(1)
    expect(container.querySelector('iframe')).toBeNull()
    watchers.at(-1)!.see(true)
    const frame = container.querySelector('iframe')!
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-forms')
    expect(frame.srcdoc).toContain('<b>hola</b>')
  })

  it('al editar: una tarjeta, y nada en marcha', () => {
    const show = vi.fn()
    const container = mount(LiveEditorPlus, { show })
    expect(container.querySelector('.veloxmd-html-surface, iframe')).toBeNull()
    expect(container.querySelector('.veloxmd-html-card-name')!.textContent).toBe('HTML block')
    container.querySelector<HTMLButtonElement>('.veloxmd-html-card button')!.click()
    expect(show).toHaveBeenCalledOnce()
  })

  describe('quiere abrir una página', () => {
    /** Lo que diría la página de un bloque en marcha. */
    const says = (container: HTMLElement, data: object) => window.dispatchEvent(Object.assign(new Event('message'), {
      data: { veloxmdPage: 'link', ...data }, source: container.querySelector('iframe')!.contentWindow,
    }))
    const start = (htmlPages: object) => {
      const container = mount(LiveViewer, htmlPages)
      watchers.at(-1)!.see(true)
      return container
    }
    const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

    it('sin quien pregunte, no se abre si nadie pulsó', async () => {
      const openLink = vi.fn()
      says(start({ openLink }), { url: 'https://example.com/' })
      await settled()
      expect(openLink).not.toHaveBeenCalled()
    })

    it('se pregunta de una en una, y se abre solo con un sí', async () => {
      const openLink = vi.fn()
      const answers: Array<(answer: string) => void> = []
      const askLink = vi.fn(() => new Promise((resolve) => answers.push(resolve)))
      const container = start({ openLink, askLink })
      says(container, { url: 'https://example.com/1' })
      says(container, { url: 'https://example.com/2' })
      says(container, { url: 'file:///C:/x' })
      expect(askLink.mock.calls).toEqual([['https://example.com/1']])
      answers[0]('open')
      await settled()
      says(container, { url: 'https://example.com/3' })
      answers[1]('ignore')
      await settled()
      expect(openLink.mock.calls).toEqual([['https://example.com/1']])
      expect(container.querySelector('iframe')).not.toBeNull()
    })

    it('bloquear para la nota hasta que se desbloquea', async () => {
      let blocked = false
      const options = { blocked: () => blocked, unblock: () => { blocked = false }, askLink: async () => { blocked = true; return 'block' } }
      const container = start(options)
      says(container, { url: 'https://example.com/' })
      await settled()
      expect(container.querySelector('iframe')).toBeNull()
      expect(container.querySelector('.veloxmd-html-stopped')!.textContent).toContain('You blocked')
      // Al volver a abrirla sigue parada.
      const again = start(options)
      expect(again.querySelector('iframe')).toBeNull()
      again.querySelector<HTMLButtonElement>('.veloxmd-html-stopped button')!.click()
      expect(again.querySelector('iframe')).not.toBeNull()
      expect(again.querySelector('.veloxmd-html-stopped')).toBeNull()
    })
  })

  it('al cerrar la nota no queda nada en marcha', async () => {
    const container = mount(LiveViewer, {})
    watchers.at(-1)!.see(true)
    expect(awakePages()).toBe(1)
    open.splice(0).forEach((view) => view.destroy())
    await Promise.resolve()
    expect(awakePages()).toBe(0)
    expect(container.querySelector('iframe')).toBeNull()
    expect(watchers.at(-1)!.stop).toHaveBeenCalled()
  })
})
