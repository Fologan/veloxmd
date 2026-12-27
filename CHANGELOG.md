# Changelog

## 0.2.0

The editor was rebuilt around one idea: write like in a good notes app, and see the result on the same line.

### Added

- **Editing**: smart lists (continue, indent, move with children, renumber), auto-pairing, multiple cursors, duplicate/move/delete lines, word and line deletion, copy whole lines, double/triple-click selection, drag selected text.
- **93 commands** through `editor.runCommand(id)`, listed with their name and shortcut by `editorCommands(locale)`.
- **Search and replace** (Ctrl+F, Ctrl+H, F3).
- **Folding** of headings, lists and note properties, with per-document storage.
- **Completion** for `[[notes]]`, headings, blocks, aliases, `#tags`, footnotes, highlight colors and a `/` menu.
- **Context menu**, with your own look through `renderMenu`.
- **Rendering**: callouts, note properties, colored code, highlights with color, footnotes, nested and combined formatting, bare URLs.
- **`hooks`** so the app draws images, math, embedded notes and diagrams.
- **Tables**: select, move, sort and align rows and columns; paste from spreadsheets.
- **Images**: paste, drop, resize, open full screen.
- **Paste**: HTML from Word, Google Docs or the web becomes Markdown.
- **Documents**: `open(text, key)` keeps undo history, cursor and folds per document.
- **Settings while running** with `setOptions`: read-only, right-to-left, spelling, line numbers, readable width…
- **English and Spanish** (`locale`), and any text can be changed with `labels`.
- **Spelling**: bring your own `spellChecker`, or use the browser's with `spellChecker: 'browser'`.
- `value` and `viewMode` options.

### Changed

- Typing in a 1 MB note takes tens of milliseconds instead of hundreds.
- All built-in texts are in English unless you pass `locale: 'es'`.

### Removed

- `HybridController`: use `LiveEditorPlus` with `viewMode: 'hybrid'`.
