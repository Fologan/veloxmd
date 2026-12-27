// =============================================================================
// Lo que se recuerda de cada documento abierto en el mismo editor: su historial
// de deshacer y su selección, para volver a él como se dejó.
// =============================================================================

import type { HistorySelection } from './history.js'

/** Documentos de los que se guarda el historial; el más antiguo se olvida. */
const MAX_DOCUMENTS = 20

export interface DocumentState<H> {
  text: string
  history: H
  selection: HistorySelection | null
}

export class DocumentMemory<H> {
  private readonly states = new Map<string, DocumentState<H>>()

  keep(key: string, state: DocumentState<H>): void {
    this.states.delete(key)
    this.states.set(key, state)
    if (this.states.size > MAX_DOCUMENTS) this.states.delete(this.states.keys().next().value!)
  }

  /** Lo guardado con `key`, solo si el texto sigue siendo el mismo. */
  recall(key: string, text: string): DocumentState<H> | null {
    const state = this.states.get(key)
    return state?.text === text ? state : null
  }
}
