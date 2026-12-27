import { targetStamp } from '../../reference-definitions.js'
import type { LiveSegment } from '../../types.js'

const SIZE = /^\s*\d+(?:\s*x\s*\d+)?\s*$/

export function createReferenceNode(segment: LiveSegment): HTMLElement | null {
  if (!segment.reference) return null

  const element = document.createElement('span')
  const roleClass = segment.kind === 'reference-label'
    ? 'live-reference-label'
    : segment.kind === 'reference-target'
      ? 'live-reference-target'
      : segment.kind === 'image-alt'
        ? 'live-image-alt'
        : 'live-link-text'
  element.className = `live-reference ${roleClass}`
  if (segment.reference.embed) element.classList.add('live-embed-reference')
  // En `![[foto.png|100]]` lo que va tras la barra es su ancho, no su nombre.
  const sized = segment.reference.embed && SIZE.test(segment.reference.label ?? '')
  if (segment.kind === 'reference-label' && sized) element.classList.add('live-size-label')
  if (segment.reference.label && segment.kind === 'reference-target' && !sized) {
    element.classList.add('has-label')
  }
  element.textContent = segment.text
  // Los datos de una imagen incrustada pesan megas: en el DOM va solo su firma.
  element.dataset.referenceTarget = targetStamp(segment.reference.target)
  element.dataset.referenceSyntax = segment.reference.syntax
  element.dataset.referenceEmbed = String(segment.reference.embed)
  if (segment.reference.label) element.dataset.referenceLabel = segment.reference.label
  return element
}
