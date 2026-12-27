// =============================================================================
// Un bloque ```html dibujado en la nota. Su código corre en un `<iframe>`
// aislado: no ve la nota, ni la app, ni los archivos, ni internet.
//
// Para que una nota con muchos no pese, solo están en marcha los que se ven, los
// que están a punto de verse y los últimos que se vieron. Los demás guardan su
// sitio y su alto, y se vuelven a poner en marcha al acercarse.
// =============================================================================

import { docOf, winOf } from '../../dom-env.js'
import type { RenderLabels } from '../../render-hooks.js'
import { ASKED_RUN, CHANNEL, SCREEN_HEIGHT, TALLEST } from './harness.js'
import { htmlPage } from './page.js'

export interface HtmlPageOptions {
  /** Abre una dirección de fuera. Sin esto, los enlaces no llevan a ningún sitio. */
  openLink?(url: string): void
  /**
   * Una página quiere abrir una dirección: con un enlace, o su código con
   * `window.open`. `open` la abre, `ignore` no, y `block` además para todas las
   * páginas de la nota. Sin esto, solo se abre lo que alguien acaba de pulsar.
   */
  askLink?(url: string): Promise<'open' | 'ignore' | 'block'>
  /** ¿Están paradas las páginas de esta nota? Se pregunta antes de poner en marcha cada una. */
  blocked?(): boolean
  /** Se pulsó «Desbloquear» en una nota parada. */
  unblock?(): void
  /** Lleva del modo de edición, donde no corre ninguna página, al de lectura. */
  show?(): void
}

/** A qué distancia de la pantalla se pone en marcha. */
const AHEAD = '600px 0px'
/** Cuántos siguen en marcha después de dejar de verse. */
const KEPT_AWAY = 4
/** Cada cuánto se comprueba que siguen vivos, y cuánto se espera su respuesta. */
const PULSE = 2000
const SILENCE = 6000
/** Lo que tarda como mucho en llegar el aviso de que se pulsó en la página, y lo que vale. */
const TOUCH_DELAY = 50
const TOUCH_LASTS = 1000

const DRAGGING = ['pointerdown', 'pointerup', 'pointercancel', 'dragenter', 'dragleave', 'drop', 'dragend'] as const

/** Lo que medía cada bloque la última vez, para que la nota no salte al volver a él. */
const heights = new Map<string, number>()
const KEPT_HEIGHTS = 300

/** Todos los de las notas abiertas, estén en marcha o no. */
const mounted = new Set<HtmlBlock>()
/** Las notas que tienen ahora mismo una pregunta en pantalla. */
const asking = new WeakSet<HtmlPageOptions>()

const awake = new Set<HtmlBlock>()
let made = 0
let pulse: ReturnType<typeof setInterval> | undefined
let lastPulse = 0

/** Pregunta a cada página si sigue ahí. Una que no contesta está colgada. */
function takePulse(): void {
  const now = Date.now()
  // Si este mismo reloj llegó tarde (el equipo dormía), el silencio no significa nada.
  const late = now - lastPulse > PULSE * 2
  lastPulse = now
  for (const block of [...awake]) block.check(now, late)
}

function wakeUp(block: HtmlBlock): void {
  awake.add(block)
  if (pulse !== undefined) return
  lastPulse = Date.now()
  pulse = setInterval(takePulse, PULSE)
}

function fallAsleep(block: HtmlBlock): void {
  awake.delete(block)
  if (awake.size || pulse === undefined) return
  clearInterval(pulse)
  pulse = undefined
}

/** Suelta los que llevan más tiempo sin verse. */
function trim(): void {
  const away = [...awake].filter((block) => block.leftAt > 0).sort((a, b) => b.leftAt - a.leftAt)
  for (const block of away.slice(KEPT_AWAY)) block.sleep()
}

/** Cuántas páginas hay en marcha ahora mismo. */
export const awakePages = (): number => awake.size

export class HtmlBlock {
  /** Cuándo dejó de verse, o 0 si está a la vista. */
  leftAt = 0
  private frame: HTMLIFrameElement | null = null
  private observer: IntersectionObserver | null = null
  private note: HTMLElement | null = null
  private readonly notes = new Map<'said' | 'error' | 'blocked', string>()
  private readonly win: Window & typeof globalThis
  private readonly doc: Document
  private askedAt = 0
  private loadedAt = 0
  private loads = 0
  private touchedAt = 0
  /** Se pulsó «Volver a probar»: tiene más tiempo antes de darla por colgada. */
  private retried = false
  private tabbed = false
  private near = false
  private focusBefore: HTMLElement | null = null

  constructor(
    private readonly surface: HTMLElement,
    private readonly code: string,
    private readonly labels: RenderLabels,
    private readonly options: HtmlPageOptions,
  ) {
    this.win = winOf(surface)
    this.doc = docOf(surface)
    surface.classList.add('veloxmd-html-surface')
    mounted.add(this)
    this.reserve(heights.get(code) ?? 120)
    if (options.blocked?.()) this.refuse()
    if (this.win.IntersectionObserver) {
      // `scrollMargin`: la nota suele moverse dentro de su propia caja, no con la ventana.
      const near = { rootMargin: AHEAD, scrollMargin: AHEAD } as IntersectionObserverInit
      this.observer = new this.win.IntersectionObserver((entries) => this.see(entries[entries.length - 1].isIntersecting), near)
      this.observer.observe(surface)
    } else {
      this.wake()
    }
  }

  destroy(): void {
    mounted.delete(this)
    this.observer?.disconnect()
    this.sleep()
  }

  private see(near: boolean): void {
    this.near = near
    this.leftAt = near ? 0 : Date.now()
    if (near) this.wake()
    else trim()
  }

  private reserve(height: number): void {
    this.surface.style.height = `${height}px`
  }

  // --- En marcha y en reposo

  private wake(): void {
    if (this.frame || this.surface.classList.contains('is-stopped')) return
    const frame = this.doc.createElement('iframe')
    frame.className = 'veloxmd-html-frame is-loading'
    frame.name = `veloxmd-html-${++made}`
    frame.title = this.labels.htmlPage
    // Sin `allow-same-origin`: para el navegador, la página es de otro sitio.
    frame.setAttribute('sandbox', 'allow-scripts allow-forms')
    frame.referrerPolicy = 'no-referrer'
    frame.style.height = `${SCREEN_HEIGHT}px`
    frame.srcdoc = htmlPage(this.code, this.retried)
    frame.addEventListener('load', this.onLoad)
    this.frame = frame
    this.loads = this.loadedAt = this.askedAt = this.touchedAt = 0
    this.focusBefore = this.doc.activeElement as HTMLElement | null
    this.win.addEventListener('message', this.onMessage)
    this.win.addEventListener('blur', this.onBlur)
    this.doc.addEventListener('focusin', this.onFocus)
    this.doc.addEventListener('keydown', this.onKey, true)
    for (const type of DRAGGING) this.doc.addEventListener(type, this.onDrag, true)
    wakeUp(this)
    this.surface.prepend(frame)
  }

  /** Para la página y deja su sitio. */
  sleep(): void {
    fallAsleep(this)
    if (!this.frame) return
    this.win.removeEventListener('message', this.onMessage)
    this.win.removeEventListener('blur', this.onBlur)
    this.doc.removeEventListener('focusin', this.onFocus)
    this.doc.removeEventListener('keydown', this.onKey, true)
    for (const type of DRAGGING) this.doc.removeEventListener(type, this.onDrag, true)
    this.frame.remove()
    this.frame = null
    this.focusBefore = null
  }

  /** Para la página por algo que hizo, y dice por qué. */
  private stop(reason: string): void {
    this.halt(reason, this.labels.htmlRetry, () => {
      this.retried = true
      this.restart()
    })
  }

  /** Alguien bloqueó la nota: no corre ninguna de sus páginas. */
  private refuse(): void {
    this.halt(this.labels.htmlNoteBlocked, this.labels.htmlUnblock, () => {
      this.options.unblock?.()
      for (const block of mounted) if (block.options === this.options) block.restart()
    })
  }

  private restart(): void {
    this.surface.classList.remove('is-stopped')
    this.surface.replaceChildren()
    this.reserve(heights.get(this.code) ?? 120)
    if (this.near || !this.observer) this.wake()
  }

  private halt(reason: string, action: string, press: () => void): void {
    this.sleep()
    this.notes.clear()
    this.say()
    this.surface.classList.add('is-stopped')
    this.surface.style.height = ''
    const message = this.doc.createElement('p')
    message.className = 'veloxmd-html-stopped'
    message.textContent = reason
    const button = this.doc.createElement('button')
    button.type = 'button'
    button.className = 'veloxmd-visual-source-button'
    button.textContent = action
    button.addEventListener('click', press)
    message.append(' ', button)
    this.surface.replaceChildren(message)
  }

  check(now: number, late: boolean): void {
    if (!this.frame || !this.loadedAt || this.doc.hidden) {
      this.askedAt = 0
      return
    }
    if (this.askedAt && !late) {
      const asked = this.retried || this.touchedAt > 0 || this.doc.activeElement === this.frame
      if (now - this.askedAt > (asked ? ASKED_RUN : SILENCE)) this.stop(this.labels.htmlStuck)
      return
    }
    this.askedAt = now
    this.frame.contentWindow?.postMessage({ [CHANNEL]: 'ping' }, '*')
  }

  private readonly onLoad = (): void => {
    this.loadedAt = Date.now()
    // Una segunda carga es que la página se fue a otro sitio sin decirlo.
    if (++this.loads > 1) this.stop(this.labels.htmlLeft)
    else this.frame?.classList.remove('is-loading')
  }

  // --- Lo que cuenta la página. Nada de esto es de fiar: solo se mira y se acota.

  private readonly onMessage = (event: MessageEvent): void => {
    if (!this.frame) return
    const data = event.data as Record<string, unknown> | null
    if (data?.[CHANNEL] === 'gone' && data.name === this.frame.name) this.stop(this.labels.htmlLeft)
    if (!this.frame || event.source !== this.frame.contentWindow) return
    switch (data?.[CHANNEL]) {
      case 'pong':
        this.askedAt = 0
        break
      case 'touched':
        this.touchedAt = Date.now()
        break
      case 'size':
        this.resize(Number(data.height))
        break
      case 'stuck':
        this.stop(this.labels.htmlStuck)
        break
      case 'said':
        this.notes.set('said', this.labels.htmlSaid.replace('{message}', () => String(data.message).slice(0, 500)))
        this.say()
        break
      case 'error':
        this.notes.set('error', this.labels.htmlError.replace('{message}', () => String(data.message).slice(0, 200)))
        this.say()
        break
      case 'blocked':
        if (Array.isArray(data.hosts)) this.notes.set('blocked', this.labels.htmlBlocked.replace('{hosts}', data.hosts.slice(0, 5).map((host) => String(host).slice(0, 80)).join(', ')))
        this.say()
        break
      case 'link':
        if (/^(https?|mailto):/.test(String(data.url))) void this.follow(String(data.url))
        break
      case 'save':
        if (this.isInUse()) this.frame.dispatchEvent(new this.win.KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true, cancelable: true }))
        break
      case 'leave':
        if (this.isInUse()) this.focusBefore?.focus({ preventScroll: true })
        break
    }
  }

  /** La página no abre nada por su cuenta: lo decide quien lee, o al menos lo acaba de pulsar. */
  private async follow(url: string): Promise<void> {
    const { options } = this
    if (!options.askLink) {
      if (this.isInUse()) options.openLink?.(url)
      return
    }
    // De una en una: lo que pida mientras tanto se pierde.
    if (asking.has(options)) return
    asking.add(options)
    const answer = await options.askLink(url).catch(() => 'ignore').finally(() => asking.delete(options))
    if (answer === 'open') options.openLink?.(url)
    if (answer === 'block') for (const block of mounted) if (block.options === options) block.refuse()
  }

  /** ¿Se acaba de pulsar en ella? */
  private isInUse(): boolean {
    return this.doc.activeElement === this.frame && this.win.navigator.userActivation?.isActive !== false
  }

  private resize(height: number): void {
    if (!this.frame || !Number.isFinite(height)) return
    const next = Math.min(TALLEST, Math.max(1, Math.ceil(height)))
    this.frame.style.height = `${next}px`
    this.frame.classList.remove('is-loading')
    this.reserve(next)
    heights.delete(this.code)
    heights.set(this.code, next)
    if (heights.size > KEPT_HEIGHTS) heights.delete(heights.keys().next().value!)
  }

  private say(): void {
    this.note?.remove()
    this.note = null
    if (!this.notes.size) return
    this.note = this.doc.createElement('p')
    this.note.className = 'veloxmd-html-note'
    this.note.textContent = [...this.notes.values()].join(' ')
    this.surface.after(this.note)
  }

  // --- El foco y el ratón son de quien escribe

  private readonly onKey = (event: KeyboardEvent): void => {
    this.tabbed = event.key === 'Tab'
  }

  private readonly onFocus = (event: FocusEvent): void => {
    if (event.target !== this.frame) this.focusBefore = event.target as HTMLElement
  }

  /** Si la página toma el foco sin que nadie la haya pulsado, vuelve a donde estaba. */
  private readonly onBlur = (): void => {
    const before = this.focusBefore
    if (!before || before === this.doc.body || this.doc.activeElement !== this.frame || this.tabbed) return
    this.win.setTimeout(() => {
      const touched = Date.now() - this.touchedAt < TOUCH_LASTS
      if (!touched && this.frame && this.doc.activeElement === this.frame) before.focus({ preventScroll: true })
    }, TOUCH_DELAY)
  }

  /** Mientras se arrastra por la nota (al seleccionar, o una foto que se suelta), la página no se queda con el ratón. */
  private readonly onDrag = (event: Event): void => {
    if (!this.frame || event.target === this.frame) return
    // `dragleave` también salta al pasar de un elemento a otro: solo cuenta salir de la ventana.
    if (event.type === 'dragleave' && (event as DragEvent).relatedTarget) return
    this.frame.style.pointerEvents = event.type === 'pointerdown' || event.type === 'dragenter' ? 'none' : ''
  }
}
