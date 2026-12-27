// =============================================================================
// Avisos de Obsidian: `> [!tipo|datos]± Título` — puro, sin DOM.
// =============================================================================

const CALLOUT = /^\[!([^\]]+)\]([+-]?)(?:\s+|$)/

export interface CalloutHeader {
  type: string
  fold: '' | '+' | '-'
  /** Lo que va tras la barra (`[!note|wide]`). */
  data: string
  /** Largo de la marca, con el espacio que la sigue. */
  length: number
}

/** El aviso con el que empieza `text` (la primera línea de una cita, sin su `>`), o `null`. */
export function parseCallout(text: string): CalloutHeader | null {
  const match = CALLOUT.exec(text)
  if (!match) return null
  const bar = match[1].indexOf('|')
  const name = bar === -1 ? match[1] : match[1].slice(0, bar)
  return {
    type: name.trim().toLowerCase().replace(/\s+/g, '-'),
    fold: match[2] as CalloutHeader['fold'],
    data: bar === -1 ? '' : match[1].slice(bar + 1),
    length: match[0].length,
  }
}

/** Título de un aviso que no lo trae: su tipo con la primera letra en mayúscula. */
export function calloutTitle(type: string): string {
  const text = type.trim().replace(/-/g, ' ').toLowerCase()
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const ALIASES: Readonly<Record<string, string>> = {
  note: 'note',
  abstract: 'abstract', summary: 'abstract', tldr: 'abstract',
  info: 'info',
  todo: 'todo',
  tip: 'tip', hint: 'tip', important: 'tip',
  success: 'success', check: 'success', done: 'success',
  question: 'question', help: 'question', faq: 'question',
  warning: 'warning', caution: 'warning', attention: 'warning',
  failure: 'failure', fail: 'failure', missing: 'failure',
  danger: 'danger', error: 'danger',
  bug: 'bug',
  example: 'example',
  quote: 'quote', cite: 'quote',
}

/** Tipo del que toma color e icono: sus sinónimos comparten uno; los inventados usan el de nota. */
export function calloutBase(type: string): string {
  return ALIASES[type] ?? 'note'
}
