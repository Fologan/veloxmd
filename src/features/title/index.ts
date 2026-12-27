// =============================================================================
// Título de la nota encima de su texto. Se edita ahí mismo: Enter, ↓ o salir
// del campo renombran; Escape lo deja como estaba.
// =============================================================================

export interface TitleOptions {
  /** El nombre de la nota, o `null` para no enseñar título. */
  text(): string | null
  /** Le pusieron otro nombre. Si no se puede, basta con llamar a `editor.refreshTitle()`. */
  rename(name: string): void
  /** Nombre accesible del campo. Por defecto, el del idioma del editor. */
  label?: string
  /** ¿Subraya las faltas el corrector del sistema? Por defecto, no. */
  spellcheck?: boolean
}

export class InlineTitle {
  private readonly input: HTMLInputElement
  private name = ''

  constructor(private readonly options: TitleOptions, before: HTMLElement, private readonly focusText: () => void) {
    const input = before.ownerDocument.createElement('input')
    input.type = 'text'
    input.className = 'veloxmd-title'
    if (options.label) input.setAttribute('aria-label', options.label)
    input.spellcheck = options.spellcheck === true
    input.addEventListener('keydown', (event) => this.onKeyDown(event))
    input.addEventListener('blur', () => this.commit())
    this.input = input
    before.before(input)
    this.refresh()
  }

  refresh(): void {
    const name = this.options.text()
    this.name = name ?? ''
    this.input.value = this.name
    this.input.hidden = name === null
  }

  destroy(): void {
    this.input.remove()
  }

  private onKeyDown(event: KeyboardEvent): void {
    event.stopPropagation()
    if (event.isComposing) return
    if (event.key === 'Escape') this.input.value = this.name
    else if (event.key !== 'Enter' && event.key !== 'ArrowDown') return
    event.preventDefault()
    this.focusText()
  }

  private commit(): void {
    const name = this.input.value.trim()
    if (!name || name === this.name) this.input.value = this.name
    else this.options.rename(name)
  }
}
