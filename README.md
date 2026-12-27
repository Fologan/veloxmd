# VeloxMD

A Markdown editor that renders **in place, as you type**. No split view: the line you are on shows its Markdown, everything else shows the result.

- Vanilla TypeScript, **zero dependencies**. Works with any framework, or none.
- Your text is never rewritten: what you get from `getValue()` is exactly what was typed.
- Tables, folding, multiple cursors, search, `[[wikilinks]]`, callouts, properties, images, right-to-left text.
- Fast: about 5 ms per key in a normal note, and still usable at 1 MB.

[Demo](https://veloxmd.vercel.app) · [Changelog](CHANGELOG.md)

## Install

```bash
npm install veloxmd
```

```ts
import { LiveEditorPlus } from 'veloxmd'
import 'veloxmd/styles.css'

const editor = new LiveEditorPlus(document.getElementById('editor')!, {
  value: '# Hello **world**',
  viewMode: 'hybrid',
  toolbar: true,
  onChange: (markdown) => save(markdown),
})
```

Call `editor.destroy()` when you are done with it.

### React

```tsx
import { useEffect, useRef } from 'react'
import { LiveEditorPlus } from 'veloxmd'
import 'veloxmd/styles.css'

export function MarkdownEditor({ initial, onChange }: { initial: string; onChange(text: string): void }) {
  const holder = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const editor = new LiveEditorPlus(holder.current!, { value: initial, viewMode: 'hybrid', onChange })
    return () => editor.destroy()
  }, [])
  return <div ref={holder} />
}
```

### Read-only view

```ts
import { LiveViewer } from 'veloxmd'

const viewer = new LiveViewer(document.getElementById('preview')!)
viewer.setValue('# Document')
```

## Views

| View | How | What you see |
| --- | --- | --- |
| `hybrid` | `LiveEditorPlus` | The result, with the Markdown of the line you are editing |
| `source` | `LiveEditorPlus` | Markdown, lightly styled |
| static | `LiveViewer` | The result, not editable |

Switch at any time with `editor.setViewMode('source')`; the cursor and the scroll stay where they were.

## Options

Everything is optional.

| Option | Default | |
| --- | --- | --- |
| `value` | `''` | Initial text |
| `viewMode` | `'source'` | `'hybrid'` or `'source'` |
| `toolbar` | `false` | Formatting toolbar |
| `locale` | `'en'` | `'en'` or `'es'` |
| `labels` | | Change single texts, e.g. `{ general: { placeholder: 'Write…' } }` |
| `onChange(text)` | | The text changed |
| `onStats(stats)` | | Words and characters, once typing stops |
| `editable` | `true` | `false` to only read, select and copy |
| `direction` | `'ltr'` | `'rtl'` for Arabic, Hebrew… |
| `smartLists`, `autoPairBrackets`, `autoPairMarkdown`, `convertHtml`, `foldHeadings`, `foldIndent` | `true` | Typing and folding behavior |
| `comfort` | | `lineNumbers`, `readableLineLength`, `indentGuides`, `activeLine`, `tabSize`, `useTab`… |
| `spellChecker` | | `'browser'`, or an object with `check`, `suggest` and `addWord` |
| `contextMenu` | `true` | Right-click menu |

Change most of them later: `editor.setOptions({ editable: false, comfort: { lineNumbers: true } })`.

With `spellChecker: 'browser'`, Shift + right-click opens the browser's menu with its suggestions.

## Connect it to your app

The editor knows nothing about your files. You tell it what it needs:

```ts
const editor = new LiveEditorPlus(element, {
  viewMode: 'hybrid',

  // Draw what only your app can resolve.
  hooks: {
    imageUrl: async (target) => `/files/${encodeURIComponent(target)}`,
    renderMath: (holder, tex, display) => { holder.innerHTML = renderTex(tex, display) },
    renderEmbed: (holder, { target }) => { holder.textContent = `Note: ${target}` },
    renderBlock: (holder, { language, content }) => drawDiagram(holder, language, content),
  },

  // Suggestions for [[…]] and #…
  completionSource: {
    notes: async (query) => findNotes(query).map((note) => ({ title: note.title, path: note.path })),
    headings: async (note, query) => findHeadings(note, query),
    tags: async (query) => findTags(query),
  },

  // Pasted or dropped files: store them and return their path.
  saveAttachment: async (file) => upload(file),
})

editor.setLinkHandlers({
  open: (link, { newTab }) => openNote(link.target + link.subpath, newTab),
  openExternal: (url) => window.open(url, '_blank', 'noopener'),
})
```

If something your hooks draw changes outside the note, call `editor.refreshViews()`.

### Several documents, one editor

```ts
editor.open(text, 'notes/today.md')
```

Each key keeps its own undo history, cursor and folds.

### Commands

```ts
import { editorCommands } from 'veloxmd'

editorCommands() // [{ id: 'editor:toggle-bold', name: 'Bold', shortcut: 'Ctrl+B' }, …]
editor.runCommand('editor:toggle-bold')
```

Build your own toolbar, menu or palette with them. Pass `commands: { 'app:export': () => exportNote() }` to add yours.

### Main methods

`getValue` · `setValue` · `open` · `setText` · `insert` · `edit` · `select` · `getSelection` · `focus` · `coordsAt` · `runCommand` · `setViewMode` · `setOptions` · `openSearch` · `foldAll` · `unfoldAll` · `getStats` · `refreshViews` · `moveTo` · `destroy`

Everything is typed; your editor's autocompletion is the full reference.

## Theming

Override the CSS variables on `:root` or any container, and add `data-theme="dark"` to an ancestor for the dark theme:

```css
:root {
  --veloxmd-accent: #7c3aed;
  --veloxmd-text: #1f2328;
  --veloxmd-surface: #f6f8fa;
  --veloxmd-readable-width: 760px;
}
```

## Development

```bash
npm install
npm run dev      # demo
npm test
npm run build
```

`src/` and `test/` are synced from the app where VeloxMD is developed, so accepted pull requests are applied there first and come back with the next release.

To release, push a tag that matches the version in `package.json` (`v0.2.0`). GitHub Actions tests it and publishes it to npm.

## License

[MIT](LICENSE) © Fologan
