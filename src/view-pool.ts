// =============================================================================
// Los dibujos de la app (una imagen, una fórmula, una nota incrustada) se
// guardan al repintar su línea y se vuelven a usar si siguen haciendo falta:
// así no parpadean ni se cargan otra vez con cada tecla.
// =============================================================================

import { disposeView } from './render-plus.js'

export class ViewPool {
  private readonly views = new Map<string, HTMLElement[]>()

  /** Saca de `container` sus dibujos y los guarda. */
  collect(container: ParentNode): void {
    for (const view of Array.from(container.querySelectorAll<HTMLElement>('.live-view'))) {
      const key = view.dataset.viewKey ?? ''
      const same = this.views.get(key)
      if (same) same.push(view)
      else this.views.set(key, [view])
      view.remove()
    }
  }

  readonly take = (key: string): HTMLElement | null => this.views.get(key)?.shift() ?? null

  /** Los que nadie volvió a pedir ya no están. */
  dispose(): void {
    for (const views of this.views.values()) for (const view of views) disposeView(view)
    this.views.clear()
  }
}
