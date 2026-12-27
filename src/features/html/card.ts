// =============================================================================
// Un bloque ```html mientras se edita la nota: su título y cómo verlo. El código
// de una página solo corre en modo de lectura.
// =============================================================================

import { docOf, winOf } from '../../dom-env.js'
import type { RenderLabels } from '../../render-hooks.js'
import type { HtmlPageOptions } from './blocks.js'

const TITLE = /<title\b[^>]*>[^<]*<\/title>/i

export function htmlPageCard(surface: HTMLElement, code: string, labels: RenderLabels, options: HtmlPageOptions): void {
  const doc = docOf(surface)
  const [title] = TITLE.exec(code) ?? []
  const name = doc.createElement('span')
  name.className = 'veloxmd-html-card-name'
  // El navegador lee el título sin poner en marcha nada: `&amp;` es «&».
  name.textContent = (title && new (winOf(surface).DOMParser)().parseFromString(title, 'text/html').title.trim()) || labels.htmlPage
  surface.classList.add('veloxmd-html-card')
  surface.append(name)
  if (!options.show) return
  const show = doc.createElement('button')
  show.type = 'button'
  show.className = 'veloxmd-visual-source-button'
  show.textContent = labels.htmlShow
  // Sin esto, el cursor entra en el bloque a mitad del clic y la tarjeta se va.
  show.addEventListener('mousedown', (event) => event.preventDefault())
  show.addEventListener('click', () => options.show?.())
  surface.append(show)
}
