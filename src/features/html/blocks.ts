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

/** Desde este alto, el bloque lleva debajo su botón de pantalla completa. Uno pequeño no gana nada con él. */
const WORTH_FULL = 400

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
  const away = [...awake].filter((block) => block.leftAt > 0 && !block.isFull).sort((a, b) => b.leftAt - a.leftAt)
  for (const block of away.slice(KEPT_AWAY)) block.sleep()
}

/** Cuántas páginas hay en marcha ahora mismo. */
export const awakePages = (): number => awake.size

const FULL_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg>'

export class HtmlBlock {
  /** Cuándo dejó de verse, o 0 si está a la vista. */
  leftAt = 0
  private frame: HTMLIFrameElement | null = null
  private observer: IntersectionObserver | null = null
  /** Debajo de la página: lo que dijo o le faltó, y el botón de pantalla completa. */
  private foot: HTMLElement | null = null
  private exit: HTMLElement | null = null
  /** A pantalla completa: de verdad, o llenando la ventana donde el navegador no la da. */
  private full: 'screen' | 'window' | null = null
  private height = 0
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
    this.foot?.remove()
  }

  get isFull(): boolean {
    return this.full !== null
  }

  private see(near: boolean): void {
    this.near = near
    this.leftAt = near ? 0 : Date.now()
    if (near) this.wake()
    else trim()
  }

  private reserve(height: number): void {
    this.height = height
    this.surface.style.height = `${height}px`
    this.offer()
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
    void this.shrink()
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
    this.offer()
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
    if (this.full) this.tellFull()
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
      case 'full':
        if (!data.on) void this.shrink()
        else if (this.full) this.tellFull()
        else if (this.isInUse()) void this.fill()
        else this.tellFull()
        break
      case 'save':
        if (this.isInUse()) this.frame.dispatchEvent(new this.win.KeyboardEvent('keydown', { key: 's', code: 'KeyS', ctrlKey: true, bubbles: true, cancelable: true }))
        break
      case 'leave':
        if (this.full) void this.shrink()
        else if (this.isInUse()) this.focusBefore?.focus({ preventScroll: true })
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
    // La pregunta es de la app: a pantalla completa quedaría tapada, y sin el foco.
    if (this.full) await this.shrink()
    const answer = await options.askLink(url).catch(() => 'ignore').finally(() => asking.delete(options))
    if (answer === 'open') options.openLink?.(url)
    if (answer === 'block') for (const block of mounted) if (block.options === options) block.refuse()
  }

  /** ¿Se acaba de pulsar en ella? */
  private isInUse(): boolean {
    return this.doc.activeElement === this.frame && this.win.navigator.userActivation?.isActive !== false
  }

  private resize(height: number): void {
    if (!this.frame || this.full || !Number.isFinite(height)) return
    const next = Math.min(TALLEST, Math.max(1, Math.ceil(height)))
    this.frame.style.height = `${next}px`
    this.frame.classList.remove('is-loading')
    this.reserve(next)
    heights.delete(this.code)
    heights.set(this.code, next)
    if (heights.size > KEPT_HEIGHTS) heights.delete(heights.keys().next().value!)
  }

  // --- Debajo de la página

  /** Pone `part` debajo de la página, o la quita. */
  private under(name: string, make: (() => HTMLElement) | null): void {
    this.foot?.querySelector(`.${name}`)?.remove()
    if (make) {
      this.foot ??= Object.assign(this.doc.createElement('div'), { className: 'veloxmd-html-foot' })
      const part = make()
      part.classList.add(name)
      this.foot.append(part)
      if (!this.foot.isConnected) this.surface.after(this.foot)
    } else if (!this.foot?.hasChildNodes()) {
      this.foot?.remove()
    }
  }

  private say(): void {
    this.under('veloxmd-html-note', this.notes.size ? () => Object.assign(this.doc.createElement('p'), { textContent: [...this.notes.values()].join(' ') }) : null)
  }

  /** El botón de pantalla completa, si el bloque es grande y está en marcha. */
  private offer(): void {
    const worth = this.height >= WORTH_FULL && !this.surface.classList.contains('is-stopped')
    if (worth === !!this.foot?.querySelector('.veloxmd-html-full')) return
    this.under('veloxmd-html-full', worth ? () => {
      const button = this.doc.createElement('button')
      button.type = 'button'
      button.innerHTML = FULL_ICON
      button.append(this.labels.htmlFull)
      button.addEventListener('click', () => void this.fill())
      return button
    } : null)
  }

  // --- Pantalla completa. Se agranda el bloque sin moverlo de sitio: un marco que se mueve
  // vuelve a cargar. La salida es de la nota y va encima, para que la página no pueda esconderla.

  private async fill(): Promise<void> {
    this.wake()
    const { surface, doc, frame } = this
    if (this.full || !frame) return
    this.full = 'window'
    this.touchedAt = Date.now()
    this.exit = Object.assign(doc.createElement('button'), { type: 'button', className: 'veloxmd-html-exit', textContent: '✕', title: this.labels.htmlFullExit })
    this.exit.setAttribute('aria-label', this.labels.htmlFullExit)
    this.exit.addEventListener('click', () => void this.shrink())
    surface.append(this.exit)
    surface.classList.add('is-full')
    doc.addEventListener('fullscreenchange', this.onScreen)
    if (doc.fullscreenEnabled) {
      await surface.requestFullscreen({ navigationUI: 'hide' }).then(() => { if (this.full) this.full = 'screen' }, () => {})
      // Se paró, o ya se salió, mientras se abría.
      if (!this.full || this.frame !== frame) {
        if (doc.fullscreenElement === surface) void doc.exitFullscreen().catch(() => {})
        return
      }
    }
    // Donde el navegador no la da (un iPhone), llena la ventana, por encima de todo lo demás.
    if (this.full === 'window' && surface.showPopover) {
      surface.popover = 'manual'
      surface.showPopover()
    }
    this.touchedAt = Date.now()
    if (doc.activeElement !== frame) frame.focus({ preventScroll: true })
    this.tellFull()
  }

  /** Vuelve a su sitio en la nota. Acaba cuando el navegador ya salió de la pantalla completa. */
  private shrink(): Promise<void> {
    if (!this.full) return Promise.resolve()
    const { surface, doc } = this
    this.full = null
    this.touchedAt = Date.now()
    doc.removeEventListener('fullscreenchange', this.onScreen)
    const left = doc.fullscreenElement === surface ? doc.exitFullscreen().catch(() => {}) : Promise.resolve()
    if (surface.popover) {
      surface.hidePopover()
      surface.popover = null
    }
    surface.classList.remove('is-full')
    const pressed = doc.activeElement === this.exit
    this.exit?.remove()
    this.exit = null
    if (pressed) this.frame?.focus({ preventScroll: true })
    this.tellFull()
    surface.scrollIntoView?.({ block: 'nearest' })
    return left
  }

  /** Le dice a la página cómo está, y el alto que tiene en la nota. */
  private tellFull(): void {
    this.frame?.contentWindow?.postMessage({ [CHANNEL]: 'full', on: this.isFull, height: this.height }, '*')
  }

  /** Se salió con la tecla o el gesto del navegador. */
  private readonly onScreen = (): void => {
    if (this.full === 'screen' && this.doc.fullscreenElement !== this.surface) void this.shrink()
  }

  // --- El foco y el ratón son de quien escribe

  private readonly onKey = (event: KeyboardEvent): void => {
    this.tabbed = event.key === 'Tab'
    if (event.key !== 'Escape' || !this.full) return
    event.preventDefault()
    event.stopPropagation()
    void this.shrink()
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
