// =============================================================================
// Freno de bucles. Un `while` o un `for` que no acaba congela la página que lo
// tiene y, en algunos navegadores, también la nota. Aquí se le añade a cada uno
// una llamada que cuenta el tiempo y lo corta. Puro: de código a código.
//
// No es un analizador de JavaScript: solo sabe saltarse textos, comentarios y
// expresiones regulares para no confundirlos con código.
// =============================================================================

/** La función que llama cada vuelta. La pone `harness.ts`, y devuelve `true` o lanza un error. */
export const TICK = '__veloxmdTick'

/** Tras estas palabras, `/` empieza una expresión regular; tras otro nombre, divide. */
const BEFORE_REGEX = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'instanceof', 'do', 'else', 'yield', 'await'])

const WORD = /[\p{L}\p{N}_$]/u
const VALUE = 'x'

export function guardLoops(code: string): string {
  const cuts: Array<{ at: number; text: string }> = []
  /** Lo que está abierto: `for` es el paréntesis de un `for` que aún no llegó a su condición. */
  const open: Array<'(' | '[' | '{' | '`' | 'for'> = []
  let i = 0
  let last = ''
  let loop: 'while' | 'for' | null = null

  /** El primer sitio desde `from` que no es espacio ni comentario. */
  const next = (from: number): number => {
    for (let at = from; ; ) {
      while (at < code.length && /\s/.test(code[at])) at++
      if (code.startsWith('//', at)) at = lineEnd(at)
      else if (code.startsWith('/*', at)) at = blockEnd(at)
      else return at
    }
  }
  const lineEnd = (at: number) => { const end = code.indexOf('\n', at); return end < 0 ? code.length : end }
  const blockEnd = (at: number) => { const end = code.indexOf('*/', at + 2); return end < 0 ? code.length : end + 2 }

  const quoted = (at: number): number => {
    const quote = code[at]
    for (at++; at < code.length && code[at] !== quote && code[at] !== '\n'; at++) if (code[at] === '\\') at++
    return at + 1
  }
  const regex = (at: number): number => {
    let inClass = false
    for (at++; at < code.length && code[at] !== '\n'; at++) {
      if (code[at] === '\\') at++
      else if (code[at] === '[') inClass = true
      else if (code[at] === ']') inClass = false
      else if (code[at] === '/' && !inClass) break
    }
    return at + 1
  }
  /** Sigue una plantilla hasta que acaba o hasta que se abre un `${`. */
  const template = (at: number): number => {
    for (; at < code.length; at++) {
      if (code[at] === '\\') at++
      else if (code[at] === '`') return at + 1
      else if (code.startsWith('${', at)) {
        open.push('`')
        return at + 2
      }
    }
    return at
  }

  while ((i = next(i)) < code.length) {
    const c = code[i]
    if (c === '"' || c === "'") {
      i = quoted(i)
      last = VALUE
    } else if (c === '`') {
      const depth = open.length
      i = template(i + 1)
      last = open.length > depth ? '{' : VALUE
    } else if (c === '/' && (WORD.test(last[0] ?? '') ? BEFORE_REGEX.has(last) : !')]}'.includes(last || '('))) {
      i = regex(i)
      last = VALUE
    } else if (WORD.test(c)) {
      const start = i
      while (i < code.length && WORD.test(code[i])) i++
      const word = code.slice(start, i)
      const property = last === '.' || last === '#'
      if (!property && (word === 'while' || word === 'for')) loop = word
      else if (!(loop === 'for' && word === 'await')) loop = null
      last = property ? VALUE : word
    } else {
      i++
      if (c === '(') {
        open.push(loop === 'for' ? 'for' : '(')
        if (loop === 'while') cuts.push({ at: i, text: `${TICK}(),` })
      } else if (c === '[' || c === '{') {
        open.push(c)
      } else if (c === ')' || c === ']' || c === '}') {
        if (open.pop() === '`') {
          const depth = open.length
          i = template(i)
          last = open.length > depth ? '{' : VALUE
          loop = null
          continue
        }
      } else if (c === ';' && open[open.length - 1] === 'for') {
        open[open.length - 1] = '('
        cuts.push({ at: i, text: code[next(i)] === ';' ? `${TICK}()` : `${TICK}(),` })
      }
      loop = null
      last = c
    }
  }

  let out = ''
  let from = 0
  for (const { at, text } of cuts) {
    out += code.slice(from, at) + text
    from = at
  }
  return out + code.slice(from)
}
