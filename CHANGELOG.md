# Changelog

## 0.3.2

### Added

- **Tables as text** (`tables: 'text'`): going into a table changes nothing, and typing changes only what is typed, so the cursor, undo and other editors of the same note keep their place. Tab, Enter, Home, End and the arrows go from cell to cell, and long rows wrap. The default, `'aligned'`, lines up the columns on every change, as before.

### Changed

- **Tab in lists** nests an item with the exact indentation its parent needs (three spaces under `1. `, four under `10. `) and gives it the number of its new place; the ones after it follow. Shift+Tab does the reverse. Several selected items move together. With `smartLists` off the numbers stay as they are.
- With several cursors, bold, italic and the other formats act on all of them, and Enter continues the list of each one. If only some have the format, it is added where it is missing.
- A letter typed with some cells chosen in a drawn table takes their place. It used to do nothing.
- In a table cell, the toolbar's block buttons (headings, lists, quotes…) are off, and `/` opens no menu.
- For classes that extend the editor: the third argument of the protected `applyTextEdit` is now an object, `{ repeated, command, replaced, pasted }`.
- After replacing from the search panel the focus stays there, so Enter goes on with the next match. Ctrl+Z in the panel undoes the last replacement.

### Fixed

- **No table loses a cell.** Cells beyond those of the header were deleted by a click in the table, or by its menu, handles and `+` buttons. A table in a list also lost its indentation.
- Typing, deleting, cutting, pasting or replacing over several cells broke the table. Now they are emptied, and their bars and the dashes stay. "Replace all" leaves the dashes alone too.
- Choosing cells in a drawn table left the keyboard dead, with a `NotFoundError`.
- A selection from a table to the text above lost the end that was in the table.
- Bold or a link over several cells joined them. Each cell gets its own.
- Half of a `\|` could be deleted.
- A picture pasted in a cell wrote its data there, and a click in a table with one froze the editor.
- Typing over a chosen word in a cell mixed the new text with the old one.
- Words composed in a cell, as phones and IMEs do, came out with their letters repeated.
- Several cursors in tables wrote in the wrong place, or only one of them did.
- On phones, the first letter typed on an empty line came out twice.
- A row wider than the page could not be scrolled while typing in it.
- Tables pasted from HTML with `rowspan` moved values under another heading.
- A table inserted right next to another one joined it.
- Tab in a list inside a quote put the spaces before the `>`. Numbered lists inside a quote are now renumbered too.
- In a code block, typing the `}` that had been closed for you some lines above wrote a second one.
- Enter in a code block inside a quote lost the `>`.
- Text composed with an IME (Japanese, Chinese, Korean) only reached the first cursor, and choosing a suggestion with the arrows dropped the others.
- A list pasted on an empty nested item was split between two levels.
- Pasting formatted text in code, note properties or an HTML block wrote Markdown there. The plain text goes in now, and inside a quote every line gets its `>`.
- Changing the view while the focus was elsewhere lost the cursor: coming back with Tab wrote on the first line.
- The demo link and the package homepage opened a site that is not ours. They open [FastMD](https://fastmd.fologan.com) now.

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
