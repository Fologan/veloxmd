# Changelog

## 0.3.1

### Added

- **Full screen for HTML blocks**: a block 400 px tall or more gets a button below it, and its page can ask with the usual `requestFullscreen()` when someone presses in it. `:fullscreen`, `fullscreenchange` and `document.exitFullscreen()` work as expected. The way out belongs to the note and always stays on top. Where the browser has no full screen for pages, as on an iPhone, the block fills the window.
- Labels `htmlFull` and `htmlFullExit`.

### Changed

- In full screen, `innerHeight` and `vh` are those of the screen. In the note they stay fixed at 600 px, as before.

## 0.3.0

A note can now travel as a single picture.

### Added

- **Notes in a PNG**: `writeNotePng` saves a note and its images in one ordinary PNG. The images are its pixels, at full size, and the Markdown travels inside as readable text. `readNotePng` opens it again, and `hasNotePng` says if a picture carries a note.
- **Smaller PNGs, on your terms**: nothing is compressed unless you ask. `prepareNotePng` tells the weight and shows a before/after sample of any `quality` or `maxSide` before writing.
- **HTML blocks** (`hooks.htmlPages`): a ```` ```html ```` block is drawn as a page, with its CSS and JavaScript, while reading. Each one is isolated: no internet, no access to the note or the app. Endless loops are stopped, links ask first, and a whole note can be blocked.
- **Images inside the note**: `saveAttachment` can return `{ embed: file }` to keep the picture in the Markdown itself. The editor draws it and folds its data away.
- `visibleText`, `htmlFences`, `awakePages` and `pagePicture`.

### Changed

- An editor created with `value` and `viewMode` draws the note once instead of twice, so long notes open sooner.
- Completion and spelling menus are no longer cut off by what surrounds the note.
- The caret stays clear of bars placed over the note: set `scroll-padding` on the scrolling element.

### Fixed

- Column alignment in tables was ignored in the read-only view.
- The toolbar's "⋯" button never showed up, and Escape did not close its menus.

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
