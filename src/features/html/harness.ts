// =============================================================================
// Lo primero que se ejecuta dentro de la página de un bloque HTML, antes que el
// código de la nota: dice cuánto mide, corta los bucles que no acaban, cuenta lo
// que falla y prepara su foto para el PNG. Va como texto porque corre en otro
// documento, sin acceso a este.
//
// Lo que manda es solo un aviso: quien lo recibe (`blocks.ts`) no se fía, porque
// el código de la nota podría mandar lo mismo.
// =============================================================================

import { TICK } from './loop-guard.js'

/** El alto de «ventana» que ve la página: lo que mide `100vh`, lo que dice `innerHeight`. */
export const SCREEN_HEIGHT = 600
/** Lo que vale un `vh` en la página; sin definir, el de siempre. */
export const SCREEN_UNIT = '--veloxmd-vh'
/** Lo lleva el elemento de la página que está a pantalla completa. */
export const FULL = 'data-veloxmd-full'
/** De aquí no pasa un bloque en la nota: el resto se recorre dentro de él. */
export const TALLEST = 1600

/** Nombre del campo que llevan los mensajes entre la nota y la página. */
export const CHANNEL = 'veloxmdPage'

/** Lo que puede estar la página sin soltar el turno, en milisegundos, si nadie le pidió nada. */
const LONGEST_RUN = 2000
/** Y si se lo pidieron, pulsando en ella o en «Volver a probar»: un juego puede tardar en cargar, y más en un teléfono. */
export const ASKED_RUN = 90_000
/** De un hueco entre dos vueltas no se cuenta más que esto: quizá lo ocupó otra página, no el bucle. */
const LONGEST_GAP = 100

export const harness = (asked: boolean): string => String.raw`(() => {
  const host = parent
  const send = (kind, data) => host.postMessage({ ${CHANNEL}: kind, ...data }, '*')
  const { performance, MessageChannel, getComputedStyle, XMLSerializer } = window
  const root = document.documentElement

  // --- Bucles sin fin
  let last = 0, spent = 0, turns = 0, stuck = false
  const longest = () => (${asked} || navigator.userActivation?.hasBeenActive ? ${ASKED_RUN} : ${LONGEST_RUN})
  const rest = new MessageChannel()
  rest.port1.onmessage = () => { last = spent = 0 }
  Object.defineProperty(window, '${TICK}', { value: () => {
    if (++turns & 31 && !stuck) return true
    const time = performance.now()
    if (last) spent += Math.min(time - last, ${LONGEST_GAP})
    else rest.port2.postMessage(0)
    last = time
    if (stuck || spent > longest()) {
      if (!stuck) send('stuck')
      stuck = true
      throw new Error('This loop never ends')
    }
    return true
  } })

  // --- Lo que un documento aislado no tiene: una memoria que dura lo que la página
  const storage = () => {
    const kept = new Map()
    return Object.freeze({
      getItem: (key) => kept.get(String(key)) ?? null,
      setItem: (key, value) => void kept.set(String(key), String(value)),
      removeItem: (key) => void kept.delete(String(key)),
      clear: () => kept.clear(),
      key: (i) => [...kept.keys()][i] ?? null,
      get length() { return kept.size },
    })
  }
  for (const name of ['localStorage', 'sessionStorage']) {
    try { Object.defineProperty(window, name, { value: storage() }) } catch {}
  }

  // --- Cuánto mide. El marco crece con el contenido, así que el contenido no puede crecer con el marco.
  const realHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')?.get?.bind(window) ?? (() => root.clientHeight)
  try { Object.defineProperty(window, 'innerHeight', { get: () => full ? realHeight() : ${SCREEN_HEIGHT}, set() {}, configurable: true }) } catch {}
  let full = null, shrinking
  let height = 0, resizedAt = -1000, chased = 0, rested = false, excess = 0, added = false, calm
  addEventListener('resize', () => { resizedAt = performance.now() })
  const natural = () => {
    const innerHeight = realHeight()
    let next = Math.max(root.getBoundingClientRect().height, root.scrollHeight > innerHeight ? root.scrollHeight : 0)
    // Una página pegada a la ventana (un juego, un lienzo entero) no tiene alto propio: se queda con el que hay.
    const filled = document.body && [...document.body.children].some((el) =>
      getComputedStyle(el).position === 'fixed' && el.getBoundingClientRect().height >= innerHeight * 0.9)
    return Math.ceil(filled ? Math.max(next, innerHeight) : next)
  }
  // Un texto que cambia (un marcador, un reloj) no cuenta: no es contenido nuevo.
  new MutationObserver((changes) => { added ||= changes.some((change) => [...change.addedNodes].some((node) => node.nodeType === 1)) })
    .observe(root, { childList: true, subtree: true })
  const grow = (next) => send('size', { height: height = next })
  const measure = () => {
    if (full || shrinking) return
    const next = natural()
    const isNew = added
    added = false
    if (next === height || (next > height && next - height <= excess && !isNew)) return
    // Mientras el marco crece no hay barra: su hueco estrecharía la página, y así se quedaría.
    root.style.scrollbarWidth = next > ${TALLEST} ? 'auto' : 'none'
    // Con «height: 100%» y un margen, crece justo por haber crecido, y no acabaría. Un desplegable
    // animado también crece varias veces seguidas, pero acaba: a la tercera se espera a que se calme
    // y se prueba una vez más. Si aun así crece, esa diferencia ya no se le hace caso.
    chased = next > height && performance.now() - resizedAt < 100 && !isNew ? chased + 1 : 0
    clearTimeout(calm)
    if (chased && rested) excess = next - height
    else if (chased < 3) grow(next)
    else calm = setTimeout(() => { rested = true; grow(natural()) }, 150)
    if (chased < 3 || excess) rested = false
  }
  const sizes = new ResizeObserver(measure)
  sizes.observe(root)
  addEventListener('DOMContentLoaded', () => { sizes.observe(document.body); measure() })
  addEventListener('load', () => { measure(); setTimeout(measure, 400) })

  // --- Pantalla completa. No la da el navegador, que aquí no deja, sino la nota: quien
  // lee siempre tiene a la vista cómo salir, y sirve también donde solo la tienen los vídeos.
  let wanted = null
  const tell = (el, type) => { for (const name of [type, 'webkit' + type]) el.dispatchEvent(new Event(name, { bubbles: true, composed: true })) }
  const showFull = (el) => {
    full?.removeAttribute('${FULL}')
    full = el
    full?.setAttribute('${FULL}', '')
  }
  const enter = (el) => new Promise((resolve, reject) => {
    wanted?.reject(new TypeError('Fullscreen request replaced'))
    wanted = null
    if (full) {
      if (full !== el) { showFull(el); tell(el, 'fullscreenchange') }
      return resolve()
    }
    wanted = { el, resolve, reject }
    send('full', { on: true })
  })
  const leave = () => {
    if (full) send('full', { on: false })
    return Promise.resolve()
  }
  /** Lo que contesta la nota: que ya está a pantalla completa, que dejó de estarlo o que no se puede. */
  const turn = (on, kept) => {
    const asked = wanted, before = full
    wanted = null
    if (on !== !!before) {
      showFull(on ? asked?.el ?? root : null)
      if (on) root.style.setProperty('${SCREEN_UNIT}', '1vh')
      else root.style.removeProperty('${SCREEN_UNIT}')
      if (!on) height = kept
      root.style.scrollbarWidth = on || height > ${TALLEST} ? 'auto' : 'none'
      dispatchEvent(new Event('resize'))
      tell(full ?? before, 'fullscreenchange')
      if (!on) settle()
    }
    if (!asked) return
    if (on) return asked.resolve()
    tell(asked.el, 'fullscreenerror')
    asked.reject(new TypeError('Fullscreen request denied'))
  }
  /** Al salir, el marco tarda un momento en volver a su alto: medir antes lo dejaría grande para siempre. */
  const settle = () => {
    clearTimeout(shrinking)
    const back = () => {
      clearTimeout(shrinking)
      shrinking = undefined
      removeEventListener('resize', check)
      measure()
    }
    const check = () => { if (realHeight() <= height) back() }
    shrinking = setTimeout(back, 1000)
    addEventListener('resize', check)
    check()
  }
  const define = (target, names, value) => {
    for (const name of names) try { Object.defineProperty(target, name, { ...value, configurable: true }) } catch {}
  }
  define(Element.prototype, ['requestFullscreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen'], { value() { return enter(this) }, writable: true })
  define(document, ['exitFullscreen', 'webkitExitFullscreen', 'webkitCancelFullScreen'], { value: leave, writable: true })
  define(document, ['fullscreenElement', 'webkitFullscreenElement', 'webkitCurrentFullScreenElement'], { get: () => full })
  define(document, ['fullscreenEnabled', 'webkitFullscreenEnabled'], { get: () => true })
  define(document, ['fullscreen', 'webkitIsFullScreen'], { get: () => !!full })

  // --- Lo que dice, lo que falla y lo que pide de internet
  window.alert = (message = '') => send('said', { message: String(message) })
  addEventListener('error', (event) => { if (event.message && !stuck) send('error', { message: String(event.message) }) })
  addEventListener('unhandledrejection', (event) => { if (!stuck) send('error', { message: String(event.reason?.message ?? event.reason) }) })
  const hosts = new Set()
  document.addEventListener('securitypolicyviolation', ({ blockedURI }) => {
    if (!/^(https?|wss?):/.test(blockedURI)) return
    hosts.add(new URL(blockedURI).host)
    send('blocked', { hosts: [...hosts].slice(0, 5) })
  })

  // Al irse, el navegador ya no dice de qué marco viene el aviso: lo dice su nombre.
  const name = window.name
  addEventListener('pagehide', () => send('gone', { name }))

  // --- Salir a otra página, enlaces y teclas que son de la nota, y cuándo se pulsa aquí
  /** Pide abrir una dirección de fuera; si se abre, lo decide quien lee. Una que no está entera sería de la app. */
  const leaveTo = (address) => {
    try {
      const { protocol, href } = new URL(String(address).trim().replace(/^\/\//, 'https://'))
      if (/^(https?|mailto):$/.test(protocol)) send('link', { url: href })
    } catch {}
  }
  window.open = (address = '') => { leaveTo(address); return null }
  addEventListener('pointerdown', (event) => { if (event.isTrusted) send('touched') }, true)
  addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href]')
    if (!link || event.defaultPrevented) return
    event.preventDefault()
    // «#precios» se resuelve con la dirección de la nota, y se iría a ella en vez de bajar.
    const address = link.getAttribute('href')
    const [, place] = /^#(.*)/.exec(address) ?? []
    if (place !== undefined) (document.getElementById(decodeURIComponent(place)) ?? root).scrollIntoView({ behavior: 'smooth' })
    else leaveTo(address)
  })
  addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return
    if (event.key === 'Escape') send('leave')
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') {
      event.preventDefault()
      send('save')
    }
  })

  // --- Su foto: el documento tal como se ve ahora, sin código
  const rules = () => [...document.styleSheets, ...document.adoptedStyleSheets].map((sheet) => {
    let text = ''
    try { text = [...sheet.cssRules].map((rule) => rule.cssText).join('\n') } catch {}
    return sheet.media.mediaText ? '@media ' + sheet.media.mediaText + '{' + text + '}' : text
  }).join('\n')
  const copyLook = (from, to, names) => { const look = getComputedStyle(from); for (const name of names) to.style.setProperty(name, look.getPropertyValue(name)) }

  const pixelsOf = (el) => {
    if (el.localName === 'canvas') return el.toDataURL()
    const canvas = document.createElement('canvas')
    canvas.width = el.videoWidth || el.naturalWidth
    canvas.height = el.videoHeight || el.naturalHeight
    canvas.getContext('2d').drawImage(el, 0, 0)
    return canvas.toDataURL()
  }

  const picture = () => {
    root.style.scrollbarWidth = 'none'
    const css = rules()
    const copy = root.cloneNode(true)
    const live = [...root.querySelectorAll('*')], twins = [...copy.querySelectorAll('*')]
    const twinOf = new Map(live.map((el, i) => [el, twins[i]]))
    // Una animación vuelve a empezar en la foto: se deja quieta donde va.
    for (const animation of document.getAnimations()) {
      const { target, pseudoElement } = animation.effect ?? {}
      const twin = target === root ? copy : twinOf.get(target)
      if (!twin?.style || pseudoElement) continue
      const names = new Set(animation.effect.getKeyframes().flatMap((frame) => Object.keys(frame)))
      for (const name of ['offset', 'computedOffset', 'easing', 'composite']) names.delete(name)
      copyLook(target, twin, [...names].map((name) => name.startsWith('--') ? name : name === 'cssFloat' ? 'float' : name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())))
      twin.style.setProperty('animation', 'none', 'important')
      twin.style.setProperty('transition', 'none', 'important')
    }
    live.forEach((el, i) => {
      const twin = twins[i]
      if (el.localName === 'canvas' || el.localName === 'video' || el.src?.startsWith?.('blob:')) {
        const image = document.createElement('img')
        for (const { name, value } of el.attributes) if (!/^(width|height|src|srcset)$/.test(name)) image.setAttribute(name, value)
        copyLook(el, image, ['width', 'height', 'display', 'object-fit'])
        try { image.src = pixelsOf(el) } catch {}
        twin.replaceWith(image)
      } else if (el.localName === 'a' && twin.style) {
        // Dentro de una imagen no hay enlaces, y perderían su aspecto.
        copyLook(el, twin, ['color', 'text-decoration-line'])
      } else if (el.localName === 'input') {
        if (el.type === 'checkbox' || el.type === 'radio') twin.toggleAttribute('checked', el.checked)
        else if (el.type !== 'file') twin.setAttribute('value', el.value)
      } else if (el.localName === 'textarea') twin.textContent = el.value
      else if (el.localName === 'option') twin.toggleAttribute('selected', el.selected)
    })
    for (const el of copy.querySelectorAll('script, style, link, meta, title, base, noscript, iframe, object, embed')) el.remove()
    // El fondo de una página llega hasta los bordes, también si es el de su cuerpo.
    const plain = (look) => look.backgroundImage === 'none' && /^(transparent|rgba\(.*, 0\))$/.test(look.backgroundColor)
    const own = getComputedStyle(root), body = getComputedStyle(document.body)
    if (plain(own) && !plain(body)) copy.style.background = body.background
    const tall = Math.max(root.scrollHeight, Math.ceil(root.getBoundingClientRect().height))
    copy.style.minHeight = tall + 'px'
    // Ya no es la raíz de un documento: que siga guardando dentro los márgenes de su cuerpo.
    if (own.display === 'block') copy.style.display = 'flow-root'
    return {
      css,
      width: innerWidth,
      height: natural(),
      markup: new XMLSerializer().serializeToString(copy).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ''),
    }
  }

  addEventListener('message', (event) => {
    if (event.source !== host) return
    const ask = event.data?.${CHANNEL}
    if (ask === 'ping') send('pong')
    if (ask === 'full') turn(event.data.on === true, Number(event.data.height) || height)
    if (ask === 'picture') {
      try { send('picture', picture()) } catch (error) { send('picture', { failed: String(error) }) }
    }
  })
})()`
