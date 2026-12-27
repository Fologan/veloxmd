// =============================================================================
// Desplazamiento que acompaña al cursor.
//
// - `safe`: al moverse con el teclado o pulsar Enter, el cursor se mantiene en
//   la zona cómoda de lectura (ni pegado arriba ni abajo).
// - `visible`: al teclear o borrar, la vista solo se mueve si el cursor se sale.
// - `none`: con el ratón nunca se mueve: el texto se queda donde se pulsó.
// Se mide el cursor, no su línea: un párrafo más alto que la ventana no engaña.
// =============================================================================

import { docOf, winOf } from './dom-env.js'

export type ScrollMode = 'safe' | 'visible' | 'none'

const TOP_MIN_MARGIN = 32
const TOP_MAX_MARGIN = 220
const TOP_RATIO = 0.28
const BOTTOM_MIN_MARGIN = 72
const BOTTOM_MAX_MARGIN = 160
const BOTTOM_RATIO = 0.18
const EDGE_PX = 4
const ANIMATION_MS = 180
const SNAP_PX = 1
const SCROLLABLE_OVERFLOW = /auto|scroll|overlay/

export interface CaretBox {
  top: number
  bottom: number
}

export interface CaretTarget {
  /** Elemento de la línea: desde él se busca el contenedor que desplaza. */
  line: HTMLElement
  box: CaretBox
}

export function scrollContainerFor(element: HTMLElement): HTMLElement | null {
  let current = element.parentElement
  while (current) {
    const style = winOf(current).getComputedStyle(current)
    if (SCROLLABLE_OVERFLOW.test(style.overflowY) && current.scrollHeight > current.clientHeight) return current
    current = current.parentElement
  }
  return docOf(element).scrollingElement as HTMLElement | null
}

/**
 * Lo que el anfitrión tapa de `scroller` por arriba y por abajo: su `scroll-padding`
 * de CSS. Ahí flotan sus propias barras, y el cursor no puede quedar debajo.
 */
function coveredEdges(scroller: HTMLElement): CaretBox {
  const { scrollPaddingTop, scrollPaddingBottom } = winOf(scroller).getComputedStyle(scroller)
  const px = (value = '') => (parseFloat(value) || 0) * (value.endsWith('%') ? scroller.clientHeight / 100 : 1)
  return { top: px(scrollPaddingTop), bottom: px(scrollPaddingBottom) }
}

/** Dónde empieza lo que se ve de `element`: lo recortan la ventana y los contenedores que no dejan salirse. */
export function visibleTop(element: HTMLElement): number {
  let top = 0
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent === docOf(element).scrollingElement || parent === docOf(element).body) continue
    if (winOf(parent).getComputedStyle(parent).overflowY !== 'visible') top = Math.max(top, parent.getBoundingClientRect().top + coveredEdges(parent).top)
  }
  return top
}

export class CaretScroller {
  private frame: number | null = null
  private animation: number | null = null

  constructor(
    private readonly target: () => CaretTarget | null,
    private readonly view: () => Window,
  ) {}

  queue(mode: ScrollMode): void {
    if (this.frame !== null) this.view().cancelAnimationFrame(this.frame)
    this.frame = null
    if (mode === 'none') return
    this.frame = this.view().requestAnimationFrame(() => {
      this.frame = null
      this.scroll(mode)
    })
  }

  /** Deja la vista quieta: olvida lo pendiente y para la animación. */
  stop(): void {
    if (this.frame !== null) this.view().cancelAnimationFrame(this.frame)
    this.frame = null
    this.stopAnimation()
  }

  private stopAnimation(): void {
    if (this.animation !== null) this.view().cancelAnimationFrame(this.animation)
    this.animation = null
  }

  private scroll(mode: ScrollMode): void {
    const target = this.target()
    const scroller = target ? scrollContainerFor(target.line) : null
    if (!target || !scroller) return

    const view = this.viewBox(scroller)
    const height = Math.max(0, view.bottom - view.top)
    const { box } = target
    if (mode === 'visible' && box.top >= view.top + EDGE_PX && box.bottom <= view.bottom - EDGE_PX) return

    const top = view.top + Math.max(TOP_MIN_MARGIN, Math.min(TOP_MAX_MARGIN, height * TOP_RATIO))
    const bottom = view.bottom - Math.max(BOTTOM_MIN_MARGIN, Math.min(BOTTOM_MAX_MARGIN, height * BOTTOM_RATIO))
    let next = scroller.scrollTop
    if (box.bottom > bottom) next += box.bottom - bottom
    else if (box.top < top) next -= top - box.top
    this.animate(scroller, next)
  }

  /** La parte visible del contenedor, sin lo que el anfitrión tapa; si desplaza la página, la ventana. */
  private viewBox(scroller: HTMLElement): CaretBox {
    const covered = coveredEdges(scroller)
    if (scroller === docOf(scroller).scrollingElement) return { top: covered.top, bottom: winOf(scroller).innerHeight - covered.bottom }
    const rect = scroller.getBoundingClientRect()
    return { top: rect.top + covered.top, bottom: rect.top + rect.height - covered.bottom }
  }

  private animate(scroller: HTMLElement, targetTop: number): void {
    const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    const startTop = scroller.scrollTop
    const nextTop = Math.max(0, Math.min(maxTop, targetTop))
    const delta = nextTop - startTop
    this.stopAnimation()
    if (Math.abs(delta) <= SNAP_PX) {
      scroller.scrollTop = nextTop
      return
    }

    let startTime: number | null = null
    const step = (now: number) => {
      if (startTime === null) startTime = now
      const progress = Math.min(1, Math.max(0, now - startTime) / ANIMATION_MS)
      scroller.scrollTop = startTop + delta * (1 - Math.pow(1 - progress, 3))
      if (progress < 1) {
        this.animation = this.view().requestAnimationFrame(step)
        return
      }
      this.animation = null
      scroller.scrollTop = nextTop
    }
    this.animation = this.view().requestAnimationFrame(step)
  }
}
