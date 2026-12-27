import type { LiveLine } from '../../types.js'

/** La línea con su casilla cambiada: `[ ]` ↔ `[x]`; cualquier otro estado vuelve a `[ ]`. `null` si no es una tarea. */
export function toggleTaskLine(line: LiveLine | undefined): string | null {
  let at = 0
  for (const segment of line?.segments ?? []) {
    if (segment.kind === 'task-checkbox') {
      return line!.raw.slice(0, at) + (segment.text === ' ' ? 'x' : ' ') + line!.raw.slice(at + segment.text.length)
    }
    at += segment.text.length
  }
  return null
}
