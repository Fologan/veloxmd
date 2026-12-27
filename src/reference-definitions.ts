// =============================================================================
// Definiciones de enlace (`[etiqueta]: destino "título"`), puras.
//
// Un enlace o una imagen las usa por su etiqueta: `[texto][etiqueta]`,
// `![pie][etiqueta]`. El destino puede ser una dirección, una ruta o los datos
// mismos de una imagen (`data:image/png;base64,…`), de varios megas: nada de
// aquí recorre el destino más de lo imprescindible.
// =============================================================================

/** Hasta el destino, sin entrar en él: puede medir megas. */
const DEFINITION_HEAD = /^(\s{0,3}\[)([^\]^][^\]]*)(\]:\s*)(?=\S)/

/** Cómo se compara una etiqueta: sin espacios alrededor ni mayúsculas. */
export const referenceKey = (label: string): string => label.trim().toLowerCase()

/** ¿Puede esta línea definir un enlace? Barato, para no mirar las demás. */
export const mayDefineReference = (raw: string): boolean => raw.includes(']:')

/** Las cuatro piezas de una línea que define un enlace: `[`, la etiqueta, `]: ` y el resto. */
export function referenceDefinitionParts(raw: string): [string, string, string, string] | null {
  if (!mayDefineReference(raw)) return null
  const match = DEFINITION_HEAD.exec(raw)
  return match ? [match[1], match[2], match[3], raw.slice(match[0].length)] : null
}

export interface ReferenceDefinition {
  /** La etiqueta tal como está escrita. */
  label: string
  /** El destino, sin `<>` ni título. */
  target: string
  /** Columnas del destino en la línea. */
  from: number
  to: number
}

/** Hasta dónde llega un destino sin `<>` que empieza en `from`: el primer espacio. */
function destinationEnd(text: string, from: number): number {
  const space = text.indexOf(' ', from)
  const tab = text.indexOf('\t', from)
  if (space === -1) return tab === -1 ? text.length : tab
  return tab === -1 ? space : Math.min(space, tab)
}

/** La definición que escribe una línea, o `null`. */
export function parseReferenceDefinition(raw: string): ReferenceDefinition | null {
  if (!mayDefineReference(raw)) return null
  const match = DEFINITION_HEAD.exec(raw)
  if (!match) return null
  const start = match[0].length
  if (raw[start] === '<') {
    const close = raw.indexOf('>', start + 1)
    if (close > start) return { label: match[2], target: raw.slice(start + 1, close), from: start + 1, to: close }
  }
  const end = destinationEnd(raw, start)
  return { label: match[2], target: raw.slice(start, end), from: start, to: end }
}

/** Destino de cada etiqueta definida en la nota. Si se repite, vale la primera. */
export function definedReferences(lines: readonly string[]): Map<string, string> {
  const found = new Map<string, string>()
  for (const raw of lines) {
    const definition = parseReferenceDefinition(raw)
    if (!definition) continue
    const key = referenceKey(definition.label)
    if (!found.has(key)) found.set(key, definition.target)
  }
  return found
}

export function sameReferences(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  if (a === b) return true
  if (a.size !== b.size) return false
  for (const [key, target] of a) if (b.get(key) !== target) return false
  return true
}

const STAMP_LIMIT = 256
const STAMP_SAMPLES = 24

/**
 * Lo justo de un destino para saber si es el mismo sin cargar con megas: los
 * cortos van enteros; de los largos, el largo, el principio, el final y unas
 * muestras repartidas.
 */
export function targetStamp(target: string): string {
  if (target.length <= STAMP_LIMIT) return target
  const step = Math.floor(target.length / STAMP_SAMPLES)
  let sample = ''
  for (let i = step; i < target.length; i += step) sample += target[i]
  return `${target.slice(0, 48)}…${target.length}:${sample}:${target.slice(-24)}`
}
