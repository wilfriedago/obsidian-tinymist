# Testing

## What runs automatically

```sh
pnpm test              # everything
pnpm test:unit         # no Tinymist needed
pnpm test:integration  # drives a real Tinymist
```

**305 tests across 25 files.**

### Unit tests — `tests/unit`

Need nothing installed. `obsidian` ships type declarations only, so a small
stand-in in `tests/helpers/obsidian-stub.ts` is aliased in for the units that
touch the app.

| File                         | Covers                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `paths.test.ts`              | Vault ↔ absolute ↔ `file:` URI conversion, Windows drive letters, non-ASCII and spaces, and that `..` cannot escape the vault         |
| `protocol.test.ts`           | `Content-Length` framing: split chunks, several messages per chunk, a cut inside a multi-byte character, malformed headers and bodies |
| `tinymist-config.test.ts`    | Executable resolution order, initialization options, and preview argument construction                                                |
| `project.test.ts`            | Project root detection across all three strategies, nested manifests, and sibling projects                                            |
| `settings.test.ts`           | Migration, type validation, and rejection of out-of-range values                                                                      |
| `client.test.ts`             | Request/response correlation, out-of-order replies, timeouts, server-to-client requests, capability reporting, disposal               |
| `process.test.ts`            | Spawn failure, stream reassembly, crash vs. requested exit, SIGTERM → SIGKILL escalation, kill-without-handshake                      |
| `version.test.ts`            | Version parsing including the empty-version build, and the minimum-version check                                                      |
| `diagnostics.test.ts`        | LSP → CodeMirror position mapping, clamping stale positions, severity mapping, the diagnostics store                                  |
| `session.test.ts`            | Document identity, version counters, rename, and replay after a restart                                                               |
| `preview-and-status.test.ts` | Task ids, preview lifecycle, status-bar wording, snippet and hover conversion                                                         |
| `focus-preview.test.ts`      | Which preview **Focus preview** acts on, when it is hidden, and that the leaf is revealed before the frame takes focus                |
| `search-query.test.ts`       | The find panel's query from its fields, incremental matching with wrap-around, the "3 / 12" count and its cap, hotkey labels          |

### Integration tests — `tests/integration`

Drive a **real** `tinymist lsp` and assert against its actual responses. They
skip themselves when no executable is on `PATH`, unless `TINYMIST_REQUIRED=1`,
which CI sets so a broken install cannot masquerade as a pass. The first test in
the file prints the detected versions for the same reason.

Verified against Tinymist 0.15.8 / Typst 0.15.1:

- version detection, initialize handshake, capability and command advertisement
- diagnostics published for a broken document
- a clean compile reported through `compileStatus` and **not** through an empty
  diagnostics array
- completion, hover, document symbols, formatting
- the paths `links.typ` names, through `textDocument/documentLink`, and an
  `#import` path through `textDocument/definition`, which the links leave out
- PDF export returning real `%PDF-` bytes, staged outside the vault
- a `file:` URI rejected as the export entry — pinned as an expected failure, so
  the plugin can never regress to passing one
- a preview server started, answering HTTP 200 on loopback, and killed
- a clean restart

These exist because reading Tinymist's source was **not** sufficient: three of
the plugin's assumptions were wrong until a real binary corrected them (see
[research.md](./architecture/research.md)).

### Fixtures — `test-vault/`

A throwaway vault. Never point the plugin at a real one during development.

| Path                                | Covers                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------- |
| `basic.typ`                         | Valid document; the happy path                                                  |
| `errors.typ`                        | Semantic errors; diagnostics must appear                                        |
| `syntax-error.typ`                  | A parse error, which Typst reports alone                                        |
| `imports.typ`, `imports/shared.typ` | Multi-file resolution with no `typst.toml`                                      |
| `links.typ`                         | A path of every kind Mod-click follows                                          |
| `project/`                          | `typst.toml`, template, bibliography, image asset — per-project root detection  |
| `project/chapters/background.typ`   | A chapter that compiles only through `project/main.typ`                         |
| `hayagriva/`                        | A document citing a Hayagriva `.yml` bibliography                               |
| `outline.typ`                       | Nested headings, a skipped level, a heading in a block, and non-heading symbols |
| `pdf/existing.pdf`                  | A PDF predating the plugin; must open in Obsidian's own viewer                  |

Each fixture's behaviour was confirmed with the real compiler.

---

## The manual pass

Automated tests cannot exercise Obsidian's UI. **None of this has been done
yet** — it is the gate before a release, and the reason
[R7](./risks.md#r7-unverified-inside-a-running-obsidian) is open.

### Setup

```sh
pnpm install
pnpm build

# `dist/` is the whole plugin folder, so one symlink is enough and every
# rebuild is picked up without re-copying anything.
mkdir -p test-vault/.obsidian/plugins
ln -sfn "$PWD/dist" test-vault/.obsidian/plugins/tinymist
```

Open `test-vault/` as a vault, then enable **Tinymist** under
**Settings → Community plugins**. `pnpm dev` rebuilds on change; reload Obsidian
with **Ctrl/Cmd+R** to pick it up.

### Checklist

Each line is pass/fail, with the acceptance criterion it comes from.

**Creating**

- [ ] Right-clicking a folder in the file explorer offers **New Typst file**, next to **New note**.
- [ ] It creates `Untitled.typ` in that folder and opens it in the Typst editor, with `Untitled` selected in the tab title.
- [ ] Typing a name and pressing Enter renames the file and puts the caret in the editor; Escape keeps `Untitled` and does the same.
- [ ] With **Appearance → Show tab title bar** off, creating a file opens Obsidian's rename dialog instead.
- [ ] An existing `.typ` or `.bib` can be renamed by clicking its tab title, and the preview follows the new name.
- [ ] Doing it again creates `Untitled 1.typ` rather than failing.
- [ ] **Typst: Create new Typst file** puts the file where the "Default location for new notes" setting points.
- [ ] The same menu offers **New BibLaTeX file**, which creates `Untitled.bib` and opens it in the data file editor.
- [ ] **Typst: Create new BibLaTeX file** is offered in the command palette.
- [ ] With another plugin that registers `.bib` enabled first, the plugin still loads, `.typ` still opens, and neither the menu entry nor the command is offered.
- [ ] In the quick switcher, typing `draft.typ` and pressing Enter creates `draft.typ` (not `draft.typ.md`) and opens it in the Typst editor, not a Markdown one. `refs.bib`, `refs.yml`, and `typst.toml` do the same in the data file editor.
- [ ] With **Open YAML and TOML files** off and Obsidian restarted, `refs.yml` typed in the quick switcher stays `refs.yml.md`, a Markdown note.
- [ ] With `draft.typ` already in the vault, typing `draft.typ` in the quick switcher opens it rather than creating anything, and a Markdown note named `notes.typ.md` with content in it is never renamed, including when Obsidian restarts.
- [ ] With another Typst plugin that registers `.typ` enabled first (Typstian, or the other `obsidian-tinymist`), Tinymist still loads, one notice names `.typ` and says to disable the other plugin, and **Settings → Tinymist** shows **File type conflict**. Disabling the other plugin and pressing **Try again** hides the row, and `.typ` files then open in the Typst editor. Changing an unrelated setting does not show the notice again.

**Editing**

- [ ] Clicking `basic.typ` in the file explorer opens the Typst editor, not a Markdown view.
- [ ] Typst syntax is highlighted.
- [ ] The status bar reaches **Typst: ready**.
- [ ] Opening `errors.typ` underlines the error and the status bar shows the count.
- [ ] The status bar shows the word count of `basic.typ`, and it changes as you add words.
- [ ] Obsidian's own word count and backlinks are hidden while `basic.typ` is active, and come back on a Markdown note.
- [ ] Hovering the underline shows the compiler message.
- [ ] Fixing the error clears the underline.
- [ ] Typing `#fig` offers completions from Tinymist.
- [ ] Hovering a built-in function shows its signature and documentation as formatted text: code blocks, headings, and links, with no raw Markdown. A long one scrolls.
- [ ] **Typst: Format document** reformats the buffer.
- [ ] Formatting `unformatted.typ` keeps its `#import` line. (A partial-range edit used to delete everything above the first change.)
- [ ] Undo after formatting restores the document in one step.
- [ ] Selecting text is readable in dark mode, and tinted with the theme's accent colour in both modes.
- [ ] Edits persist: switch tabs and back, then reopen the vault.

_Find and replace_

Open `basic.typ` beside a Markdown note, and compare each step with the note's
own **Cmd/Ctrl+F**. Do it in the default light theme, the default dark theme,
and one community theme (Minimal, or Catppuccin).

- [ ] **Cmd/Ctrl+F** opens a widget floating at the top right of the text, drawn as a popover: the theme's background, border, and shadow, the note's search field and icons, and no grey CodeMirror strip or native buttons. The text does not move down.
- [ ] Clicking the text to the left of the widget places the caret there; nothing invisible blocks it.
- [ ] Narrowing the pane shrinks the search field; the widget never runs past the left edge.
- [ ] The chevron shows and hides the replace row, points right when hidden and down when shown, and moves the focus to the row it opens. The replace field is as wide as the search field, with its buttons under the count.
- [ ] Going to a match near the top of the text scrolls it below the widget, not under it.
- [ ] With text selected, it opens with that text in the field, selected; with nothing selected, the field is empty.
- [ ] The count reads `No results` while the field is empty. Typing moves to the nearest match as you type, and the count reads `1 / N` like the note's.
- [ ] The current match has the note's accent ring; the other matches are not tinted.
- [ ] Enter and **F3** go to the next match, Shift+Enter and **Shift+F3** to the previous, and **Cmd/Ctrl+G** does too, from the field or from the text, without opening the graph.
- [ ] The match case, regular expression, and whole word toggles change the matches and the count, look pressed when on, and say so to a screen reader.
- [ ] **Cmd+Option+F** on macOS, **Ctrl+H** elsewhere, opens it with the replace row showing and the chevron pointing down; **Cmd/Ctrl+F** hides the row again.
- [ ] Enter in the replace field replaces the current match and moves on; with the field empty, it only moves on.
- [ ] **Alt+Enter** selects every match; **Cmd/Ctrl+Alt+Enter** in the replace field replaces them all, and one Undo restores them.
- [ ] Every button shows the note's tooltip, with its hotkey on a second line.
- [ ] Tab reaches every field and button in order, each with a visible focus ring, and Enter or Space presses a focused button.
- [ ] Escape, from the field or a button, closes the bar and puts the caret back in the text, on the last match.
- [ ] With the bar open and the caret in the text, Escape still closes an open completion list first.
- [ ] The same bar opens in `project/bibliography.bib`, `hayagriva/references.yml`, and `project/typst.toml`.

_Linked files_ — in `links.typ`

- [ ] Holding Cmd (macOS) or Ctrl (elsewhere) over each path underlines it; releasing the key, or moving off the path, removes the underline.
- [ ] Mod-click on `"project/assets/diagram.svg"` opens the image in place of `links.typ`, in Obsidian's image view; Back returns to `links.typ`.
- [ ] Mod-Shift-click on it opens a new tab and leaves `links.typ` open.
- [ ] `"imports/shared.typ"` in the `#import` line, and in `#include`, opens in the Typst editor.
- [ ] `"hayagriva/references.yml"` opens in the data file editor, and `"README.md"` as a note.
- [ ] Changing a path to `"missing.png"` and Mod-clicking it shows a notice naming the missing file; `"../../outside.png"` says it cannot be resolved.
- [ ] Mod-click outside a string still adds a cursor, as CodeMirror does.
- [ ] With the cursor in a path, **Typst: Open linked file** and **Typst: Open linked file in new tab** do what the clicks do; with it elsewhere, neither is offered.
- [ ] With `links.typ` and `basic.typ` side by side, a Mod-hover in the one without focus underlines its own paths.
- [ ] Hovering a path shows its file type and an **Open in new tab** link, which opens the file in a new tab; no `command:` link is shown.

**Preview**

- [ ] With source and preview tabs open, append text from an external editor twice. Both tabs update without typing in Obsidian.
- [ ] After those external edits, press Undo, then type and save. Both additions remain on disk.
- [ ] The **book** button in the Typst editor's tab header opens the preview in a split.
- [ ] Pressing it again closes the preview.
- [ ] The **eye** button shows the preview in the editor's own tab instead, and the preview's **Open source** button goes back.
- [ ] **Typst: Open preview** opens a preview in a split, as a normal leaf.
- [ ] **Typst: Open preview in this tab** does the same as the eye button.
- [ ] The document renders.
- [ ] Typing updates the preview without saving.
- [ ] The preview leaf can be moved, split, and resized like any other.
- [ ] Closing the preview tab stops its server (`pgrep -f "tinymist"`).
- [ ] Reopening it works.
- [ ] Moving the cursor scrolls the preview to match.
- [ ] Clicking rendered content moves the cursor in the source, and the focus stays in the preview: `j` and `k` still scroll it.
- [ ] After a preview click, the preview does **not** scroll again on its own (no sync loop).
- [ ] Moving the caret afterwards still scrolls the preview, so suppression is not sticky.
- [ ] In dark mode the page follows the theme.
- [ ] The preview toolbar floats over the top-right of the page and dims when the pointer is elsewhere.
- [ ] The theme button steps follow-the-app → light → dark → follow-the-app, and the page changes each time.
- [ ] In `long.typ`, scrolled to page 8, each step of the theme button recolours the pages and leaves the preview on page 8.
- [ ] Two previews can hold different themes at once.
- [ ] A preview's theme survives closing and reopening the vault.
- [ ] Two `.typ` files can be previewed at once, each showing its own document.
- [ ] From the editor, **Typst: Focus preview** activates the preview beside it, and `j`, `k`, `h`, and `l` then scroll it without a click.
- [ ] Run from the preview tab itself, it does the same.
- [ ] After it, a click outside the preview gives the focus back, and Obsidian's hotkeys work again.
- [ ] In `basic.typ`, one Tab also leaves the preview. In `long.typ`, Tab first steps through its links.
- [ ] Clicking the tab of `long.typ`'s preview, whether it was active or not, focuses it: `j` and `k` scroll it straight away.
- [ ] Clicking the tab's close button, dragging the tab, or switching to the preview with Ctrl+Tab does not focus it, and Obsidian's hotkeys still work.
- [ ] Clicking the tab of an editor or a note does not focus a preview, even one in the same tab group.
- [ ] Focusing the preview from its tab or the command, Up/Down, Space, and PageUp/PageDown do not scroll it yet (see the README).
- [ ] After a click on text in `long.typ`'s preview, Up/Down, Space, and PageUp/PageDown scroll it. A click on the margin between pages is not enough.
- [ ] The command is not offered when no preview is rendering, or when the preview shows a message instead of a document.

_Following the active document_

- [ ] With a preview open, switching to another `.typ` file re-points it, and the tab header renames to match.
- [ ] Switching to a Markdown note or clicking into the preview leaves it showing the last Typst document.
- [ ] The **pin** button holds the preview on its document while you switch files, and is coloured while pinned.
- [ ] Unpinning does not retarget on its own; the next document switch does.
- [ ] A pinned preview survives closing and reopening the vault.
- [ ] Turning **Follow the active document** off makes the _next_ preview start pinned, and leaves open ones as they are.
- [ ] Pin one preview and let another follow, both on the same document: moving the follower off it leaves the pinned one rendering (`pgrep -f "tinymist"` still shows its server).
- [ ] Switching documents ten times leaves one preview server behind, not ten.
- [ ] Switching away _while a preview is still starting_ also leaves one: flip between two documents as fast as the status line will let you, then count with `pgrep -f "tinymist"`.

**Outline**

- [ ] With `outline.typ` open, **Typst: Show document outline** opens **Typst outline** in the right sidebar, beside Obsidian's own Outline.
- [ ] It lists Introduction › Background with \*markup\* › Deep › Deeper, Methods › Inside a block › A skipped level, and Conclusion, nested in that shape. `#let` names, the `<methods>` label, and the `#heading(...)` call are not listed.
- [ ] Clicking a heading puts the caret on it in the editor, scrolls it into view, and focuses the editor; with a preview open, the preview scrolls to it too.
- [ ] Clicking the arrow beside a heading folds and unfolds it without moving the caret.
- [ ] Adding `== New section` updates the outline within about half a second of the last key, without saving and without taking focus from the editor.
- [ ] A fold survives typing elsewhere in the document.
- [ ] Switching to `basic.typ` shows its outline; switching to a Markdown note shows "Open a Typst document to see its outline."; clicking into the outline or a preview keeps the last Typst document.
- [ ] Renaming `outline.typ` while it is shown keeps the outline.
- [ ] A document with no headings says "No headings in this document."
- [ ] Keyboard: Tab reaches the tree as one stop; Up/Down move, Home/End jump, Right unfolds then steps in, Left folds then steps out, Enter and Space jump to the heading. The focused heading has a visible ring.
- [ ] The tree's indentation, guides, hover, and fold arrows match Obsidian's Outline in a light and a dark theme.
- [ ] The outline restores after restarting Obsidian, and shows the active document once one is focused.
- [ ] After `pkill -f "tinymist lsp"`, the outline keeps its headings, and updates again once Tinymist is back.

**Projects**

- [ ] `project/main.typ` compiles: the template, bibliography, and `assets/diagram.svg` all resolve.
- [ ] `project/bibliography.bib` shows in the file explorer and opens in the data file editor, with the book icon in its tab and entry types, keys, fields, and values highlighted in the theme's code colors, in light and dark themes.
- [ ] With `main.typ` previewed beside it, adding an entry to the `.bib` and citing it updates the preview before the `.bib` is saved.
- [ ] Deleting a closing brace in the `.bib` underlines the error in the `.bib`; restoring it clears the underline.
- [ ] Renaming the `.bib` while it is open keeps the preview compiling once `main.typ` points at the new name.
- [ ] In a fresh vault, `hayagriva/references.yml` and `project/typst.toml` show in the file explorer and open in the data file editor, highlighted, and **New Hayagriva file** creates `Untitled.yml`.
- [ ] With **Open YAML and TOML files** off and Obsidian restarted, neither shows or opens in the plugin, and **New Hayagriva file** is not offered; turning it back on opens them straight away, without a restart.
- [ ] Renaming an open `.bib` to `.yml` switches its highlighting without reopening it.
- [ ] With `project/main.typ` reading `toml("typst.toml")` and previewed, an unsaved edit to `typst.toml` reaches the preview.
- [ ] With `hayagriva/main.typ` previewed, citing a key added to the unsaved `references.yml` updates the preview.
- [ ] **Typst: Show project root** reports `project (typst.toml)`.
- [ ] For `project/chapters/background.typ` it also reports `Compiled as part of: project/main.typ`.
- [ ] `project/chapters/background.typ` shows no diagnostics: its citation and its reference to `main.typ` resolve.
- [ ] Previewing it shows the whole of `project/main.typ`, titled `Preview: main.typ`, and moving the caret in the chapter scrolls the preview to it.
- [ ] Switching between `main.typ` and the chapter leaves a following preview where it is, without reloading.
- [ ] A new `project/scratch.typ` that nothing includes previews on its own, and an error typed into it is underlined.
- [ ] Typing an undefined reference into the chapter while the preview is closed, then opening the preview, shows _This document doesn't compile yet: 1 error_ instead of a blank pane, and the status bar says **Typst: 1 error**. Fixing it renders the document and removes the message.
- [ ] With the preview focused, the status bar describes the previewed document; with an error in the chapter, it says **Typst: does not compile**, not **ready**.
- [ ] After closing a preview, an error typed into another document is underlined.
- [ ] With the chapter focused and `main.typ` passing, the status bar shows the word count of the whole document.
- [ ] With an error in `main.typ` and a second chapter added to `main.typ`'s includes, focusing that chapter says **Typst: does not compile** straight away, not **ready**.
- [ ] Renaming `project/main.typ` while the chapter is focused makes the chapter compile on its own straight away: its citation is underlined without switching tabs. Renaming it back and focusing the chapter again clears it.
- [ ] Renaming the focused `basic.typ` and then typing an error into it underlines the error.
- [ ] With a preview of `basic.typ` and the chapter both open, restarting Obsidian with the chapter focused restores the preview showing `basic.typ`, not `main.typ`.
- [ ] For `basic.typ` it reports the file's own folder.
- [ ] Setting the strategy to "Always the vault root" changes the answer and restarts the server.
- [ ] With the strategy on "A folder I choose" and `customProjectRoot` edited to `../../outside` in `data.json`, **Typst: Show project root** reports `outside` inside the vault, not a folder beside it.

**PDF — the conflict check**

- [ ] **Typst: Export PDF** writes `basic.pdf` next to the source.
- [ ] It appears in the file explorer immediately.
- [ ] Clicking it opens **Obsidian's own PDF viewer**.
- [ ] Exporting again with "Replace existing PDFs" off writes `basic-1.pdf`.
- [ ] With it on, the existing PDF is replaced.
- [ ] Setting a PDF folder writes there instead, creating the folder.
- [ ] **Opening `pdf/existing.pdf` uses Obsidian's native viewer and does not involve this plugin at all.**

**Failure and recovery**

- [ ] With a bad executable path set, the status bar shows **Typst: unavailable** and clicking it explains why.
- [ ] Clearing the path recovers via PATH.
- [ ] On Windows, with the executable left as `tinymist` and a copy of some other program saved as `tinymist.exe` at the vault's root, the real Tinymist still starts and the status bar reaches **Typst: ready**.
- [ ] `pkill -f "tinymist lsp"` → the status bar shows **Typst: disconnected**, the plugin restarts it, and editing resumes.
- [ ] Unsaved edits survive that restart.
- [ ] **Typst: Restart language server** works from the palette and from settings.

**Shutdown**

- [ ] Disabling the plugin leaves no `tinymist` process (`pgrep -f tinymist`).
- [ ] No leftover views or console errors.
- [ ] Re-enabling works.
- [ ] Quitting Obsidian with a preview open leaves no process behind.

**Workspace**

- [ ] A `.typ` editor and its preview both restore after restarting Obsidian.
- [ ] Popping a Typst editor out into its own window works.
- [ ] Three `.typ` files open at once stay independent.

### External editing limits

Keep the source tab open when editing externally; preview-only reloads are not covered by this fix. Avoid simultaneous writes from Obsidian and another editor. Obsidian's save path does not provide an atomic check against disk changes.

External reloads do not enter undo history. Recover unwanted external changes from version control or backups. Cursor and history mapping preserve unchanged text outside the replaced span; multiple separated edits are treated as one span. Reloads during IME composition have not been verified.

### Before reporting a problem

Set **Logging** to `debug` in the plugin settings, reproduce, then read the
developer console (**Ctrl/Cmd+Shift+I**). Plugin lines are prefixed
`[tinymist:…]`. Document contents are never logged.
