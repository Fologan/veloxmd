// =============================================================================
// Toolbar — VeloxMD editor toolbar (config-driven, zero per-button listeners)
// =============================================================================

import { listenOutside } from './dom-env.js'
import { TABLE_DEFAULT_TEMPLATE } from './features/tables/line.js'
import { DEFAULT_TOOLBAR_LABELS, type ToolbarLabels } from './toolbar-labels.js'

// [acción, contenido, atajo, grupo] — el grupo decide dónde van los separadores.
// El nombre de cada botón sale de `ToolbarLabels[acción]`.
type BtnCfg = [keyof ToolbarLabels, string, string, number]

const BUTTONS: BtnCfg[] = [
  ['undo',         '↩',          'Ctrl+Z',   1],
  ['redo',         '↪',          'Ctrl+Y',   1],
  ['heading',      'H▾',         '',         2], // dropdown trigger
  ['bold',         '<b>B</b>',   'Ctrl+B',   3],
  ['italic',       '<i>I</i>',   'Ctrl+I', 3],
  ['underline',    '<u>U</u>',   'Ctrl+U', 3],
  ['strikethrough','<s>S</s>',   'Ctrl+Shift+X', 3],
  ['highlight',    '🖍',          'Ctrl+Shift+M', 3],
  ['code-inline',  '&lt;/&gt;', 'Ctrl+E',     3],
  ['link',         '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 13a5 5 0 0 0 8 1l4-4a1 1 0 0 0-7-7l-2 2m3 6a5 5 0 0 0-8-1l-4 4a1 1 0 0 0 7 7l2-2"></path></svg>', 'Ctrl+K', 4],
  ['image',        '🖼',          '',           4],
  ['table',        '⊞',          '',           4],
  ['hr',           '—',          'Ctrl+Shift+H', 4],
  ['ul',           '•',          'Ctrl+Shift+U',     5],
  ['ol',           '1.',         'Ctrl+Shift+O',   5],
  ['task',         '☐',          '',       5],
  ['blockquote',   '❝',          'Ctrl+Shift+Q',      6],
  ['code-block',   '{}',         'Ctrl+Shift+K',      6],
  ['details',      '▶',          '',         6],
  ['superscript',  'X²',         '',     7],
  ['subscript',    'X₂',         '',       7],
  ['math',         '∑',          '',            7],
  ['footnote',     '¹',          '',        7],
]

const GROUPS: Record<number, keyof ToolbarLabels> = {
  1: 'history', 2: 'headings', 3: 'inline', 4: 'insert', 5: 'lists', 6: 'blocks', 7: 'advanced',
}

const HEADING_LEVELS = [0, 1, 2, 3, 4, 5, 6]

const ACTIONS: Record<string, (e: any, labels: ToolbarLabels) => void> = {
  undo:          e => e.undo(),
  redo:          e => e.redo(),
  bold:          (e, labels) => e.toggleInline('**', '**', labels.text),
  italic:        (e, labels) => e.toggleInline('*', '*', labels.text),
  underline:     (e, labels) => e.toggleInline('<u>', '</u>', labels.text),
  strikethrough: (e, labels) => e.toggleInline('~~', '~~', labels.text),
  highlight:     (e, labels) => e.toggleInline('<mark>', '</mark>', labels.text),
  'code-inline': (e, labels) => e.toggleInline('`', '`', labels.text),
  link:          e => e.runCommand('editor:insert-link'),
  image:         e => e.runCommand('editor:insert-image'),
  // Dibujada con líneas solo si el editor las mantiene alineadas.
  table:         e => e.insertTable(e.getSettings().tables === 'text' ? undefined : TABLE_DEFAULT_TEMPLATE),
  hr:            e => e.runCommand('editor:insert-horizontal-rule'),
  ul:            e => e.toggleBlock('- '),
  ol:            e => e.toggleBlock('1. '),
  task:          e => e.toggleBlock('- [ ] '),
  blockquote:    e => e.toggleBlock('> '),
  'code-block':  e => e.runCommand('editor:insert-codeblock'),
  details:       e => e.runCommand('editor:insert-details'),
  superscript:   (e, labels) => e.toggleInline('^', '^', labels.text),
  subscript:     (e, labels) => e.toggleInline('~', '~', labels.text),
  math:          (e, labels) => e.toggleInline('$', '$', labels.expression),
  footnote:      e => e.runCommand('editor:insert-footnote'),
  ...Object.fromEntries(
    HEADING_LEVELS.map((level) => [`heading-${level}`, (e: any) => e.toggleBlock(level === 0 ? '' : '#'.repeat(level) + ' ')])
  ),
}

/** Los que hacen un bloque: no caben en la celda de una tabla. */
const BLOCKS = ['heading', ...HEADING_LEVELS.map((level) => `heading-${level}`), 'hr', 'ul', 'ol', 'task', 'blockquote', 'code-block', 'details']

export class Toolbar {
  private blocksAllowed = true
  private bar: HTMLElement
  private overflow: HTMLElement
  private overflowMenu: HTMLElement
  private ro: ResizeObserver
  private offOutside: () => void
  private offEscape: () => void

  constructor(private editor: any, wrapper: HTMLElement, private readonly labels: ToolbarLabels = DEFAULT_TOOLBAR_LABELS) {
    // Build toolbar HTML in one shot
    let groupHtml = ''
    let curGroup = 0
    for (const [action, label, shortcut, group] of BUTTONS) {
      const title = shortcut ? `${labels[action]} (${shortcut})` : labels[action]
      if (group !== curGroup) {
        if (curGroup) groupHtml += '</div><div class="veloxmd-toolbar-separator" role="separator"></div>'
        groupHtml += `<div class="veloxmd-toolbar-group" role="group" aria-label="${labels[GROUPS[group]]}">`
        curGroup = group
      }
      if (action === 'heading') {
        const items = HEADING_LEVELS.map((level) => `<button role="menuitem" data-action="heading-${level}">${level === 0 ? labels.normalText : `${labels.heading} ${level}`}</button>`).join('')
        groupHtml += `<div class="veloxmd-toolbar-dropdown">
          <button class="veloxmd-toolbar-btn" data-action="heading" title="${title}" aria-haspopup="true" aria-expanded="false" aria-label="${title}">${label}</button>
          <div class="veloxmd-toolbar-dropdown-menu" role="menu">${items}</div>
        </div>`
      } else {
        groupHtml += `<button class="veloxmd-toolbar-btn" data-action="${action}" title="${title}" aria-label="${title}">${label}</button>`
      }
    }
    groupHtml += '</div>'

    // Overflow button + menu (hidden until needed)
    const overflowHtml = `<div class="veloxmd-toolbar-group veloxmd-toolbar-overflow" style="display:none">
      <div class="veloxmd-toolbar-dropdown">
        <button class="veloxmd-toolbar-btn" data-action="overflow" title="${labels.more}" aria-label="${labels.more}" aria-haspopup="true" aria-expanded="false">⋯</button>
        <div class="veloxmd-toolbar-dropdown-menu veloxmd-toolbar-overflow-menu" role="menu"></div>
      </div>
    </div>`

    const bar = document.createElement('div')
    bar.className = 'veloxmd-toolbar'
    bar.setAttribute('role', 'toolbar')
    bar.setAttribute('aria-label', labels.toolbar)
    bar.innerHTML = groupHtml + overflowHtml
    wrapper.insertBefore(bar, editor.root)

    this.bar = bar
    this.overflow = bar.querySelector('.veloxmd-toolbar-overflow')!
    this.overflowMenu = bar.querySelector('.veloxmd-toolbar-overflow-menu')!

    // Single delegated mousedown handler — preventDefault keeps editor focus
    bar.addEventListener('mousedown', this.onMouseDown)

    // Close dropdowns on outside click
    this.offOutside = listenOutside(editor.root, 'document', 'mousedown', (e) => {
      if (!bar.contains(e.target as Node)) this.closeAll()
    }, true)
    this.offEscape = listenOutside<KeyboardEvent>(editor.root, 'document', 'keydown', (e) => {
      if (e.key !== 'Escape' || !bar.querySelector('.veloxmd-toolbar-dropdown.open')) return
      e.preventDefault()
      this.closeAll()
    }, true)

    // Responsive overflow
    this.ro = new ResizeObserver(() => this.updateOverflow())
    this.ro.observe(bar)
    requestAnimationFrame(() => this.updateOverflow())
  }

  destroy(): void {
    this.ro.disconnect()
    this.offOutside()
    this.offEscape()
    this.bar.remove()
  }

  getElement(): HTMLElement {
    return this.bar
  }

  /** Enciende o apaga los botones que hacen un bloque, según quepa donde está el cursor. */
  allowBlocks(allowed: boolean): void {
    if (allowed === this.blocksAllowed) return
    this.blocksAllowed = allowed
    if (!allowed) this.closeAll()
    // También los que están en el menú «⋯», que son copias.
    for (const button of this.bar.querySelectorAll<HTMLElement>('[data-action]')) {
      if (!BLOCKS.includes(button.dataset.action!)) continue
      if (allowed) button.removeAttribute('aria-disabled')
      else button.setAttribute('aria-disabled', 'true')
    }
  }

  // ---------------------------------------------------------------------------

  private onMouseDown = (e: MouseEvent) => {
    const btn = (e.target as Element).closest('[data-action]') as HTMLElement | null
    if (!btn || e.button !== 0) return
    e.preventDefault()
    if (btn.getAttribute('aria-disabled') === 'true') return

    const action = btn.dataset.action!

    // Heading trigger: toggle dropdown
    if (action === 'heading') {
      const dd = btn.closest('.veloxmd-toolbar-dropdown')!
      const isOpen = dd.classList.contains('open')
      this.closeAll()
      if (!isOpen) {
        dd.classList.add('open')
        btn.setAttribute('aria-expanded', 'true')
      }
      return
    }

    // Overflow trigger: toggle overflow menu
    if (action === 'overflow') {
      const dd = btn.closest('.veloxmd-toolbar-dropdown')!
      const isOpen = dd.classList.contains('open')
      this.closeAll()
      if (!isOpen) {
        dd.classList.add('open')
        btn.setAttribute('aria-expanded', 'true')
      }
      return
    }

    this.closeAll()

    const fn = ACTIONS[action]
    if (fn) fn(this.editor, this.labels)
    this.editor.root.focus()
  }

  private closeAll() {
    this.bar.querySelectorAll('.veloxmd-toolbar-dropdown.open').forEach(d => {
      d.classList.remove('open')
      const trigger = d.querySelector('[aria-expanded]')
      trigger?.setAttribute('aria-expanded', 'false')
    })
  }

  // Move overflowing buttons into the "⋯" menu
  private updateOverflow() {
    const bar = this.bar
    // Restore all hidden buttons first
    bar.querySelectorAll<HTMLElement>('.veloxmd-toolbar-btn[data-hidden]').forEach(b => {
      b.removeAttribute('data-hidden')
      b.style.display = ''
      const grp = b.closest('.veloxmd-toolbar-group') as HTMLElement
      if (grp && !grp.classList.contains('veloxmd-toolbar-overflow')) grp.style.display = ''
      const sep = grp?.previousElementSibling as HTMLElement
      if (sep?.classList.contains('veloxmd-toolbar-separator')) sep.style.display = ''
    })
    this.overflowMenu.innerHTML = ''
    this.overflow.style.display = 'none'

    const barRight = bar.getBoundingClientRect().right
    // Reserve space for overflow button (approx 36px)
    const threshold = barRight - 40

    // Collect dropdown containers and direct buttons per group
    const allItems = Array.from(
      bar.querySelectorAll<HTMLElement>(
        '.veloxmd-toolbar-group:not(.veloxmd-toolbar-overflow) > .veloxmd-toolbar-btn, ' +
        '.veloxmd-toolbar-group:not(.veloxmd-toolbar-overflow) > .veloxmd-toolbar-dropdown'
      )
    )

    const overflowItems: HTMLElement[] = []
    for (const item of allItems) {
      const rect = item.getBoundingClientRect()
      if (rect.right > threshold) {
        overflowItems.push(item)
        // Hide original; clone into overflow menu
        const trigger = item.querySelector<HTMLElement>('.veloxmd-toolbar-btn') ?? (item as HTMLElement)
        trigger.setAttribute('data-hidden', '1')
        trigger.style.display = 'none'
        const clone = trigger.cloneNode(true) as HTMLElement
        clone.removeAttribute('data-hidden')
        clone.style.display = ''
        clone.setAttribute('role', 'menuitem')
        this.overflowMenu.appendChild(clone)
      }
    }

    if (overflowItems.length) {
      this.overflow.style.display = ''
    }

    // Hide separator if entire group is hidden
    bar.querySelectorAll<HTMLElement>('.veloxmd-toolbar-group:not(.veloxmd-toolbar-overflow)').forEach(grp => {
      const visible = grp.querySelectorAll<HTMLElement>('.veloxmd-toolbar-btn:not([data-hidden])')
      if (visible.length === 0) {
        grp.style.display = 'none'
        const sep = grp.previousElementSibling as HTMLElement
        if (sep?.classList.contains('veloxmd-toolbar-separator')) sep.style.display = 'none'
      }
    })
  }
}
