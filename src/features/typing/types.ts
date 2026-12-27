/** Texto completo y selección en offsets planos (`anchor` puede ir tras `head`). */
export interface TextState {
  doc: string
  anchor: number
  head: number
}

/** Un cambio sobre el texto original: sustituye `[from, to)` por `insert`. */
export interface TextChange {
  from: number
  to: number
  insert: string
}

/** Resultado de una regla: cambios (sin solaparse) y la selección final. */
export interface TextEdit {
  changes: TextChange[]
  anchor: number
  head: number
}
