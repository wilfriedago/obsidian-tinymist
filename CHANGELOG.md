# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [semantic versioning](https://semver.org/) in the `x.y.z`
form Obsidian requires. Entries are written by hand under _Unreleased_; each
release turns them into its section and its GitHub release notes.

## [0.7.0](https://github.com/wilfriedago/obsidian-tinymist/compare/0.6.0...0.7.0) (2026-12-11)


### Added

* add a document outline for Typst files ([#78](https://github.com/wilfriedago/obsidian-tinymist/issues/78)) ([660fe6a](https://github.com/wilfriedago/obsidian-tinymist/commit/660fe6aa447433c26d3f039549a6b91e00a2cf51)), closes [#29](https://github.com/wilfriedago/obsidian-tinymist/issues/29)
* add a Focus preview command for reading the preview from the keyboard ([#77](https://github.com/wilfriedago/obsidian-tinymist/issues/77)) ([6ce06d4](https://github.com/wilfriedago/obsidian-tinymist/commit/6ce06d4cb79adccc927fcfcd73533044e7ef350e)), closes [#35](https://github.com/wilfriedago/obsidian-tinymist/issues/35)
* build the find panel from Obsidian's own search-bar markup ([#80](https://github.com/wilfriedago/obsidian-tinymist/issues/80)) ([61f1566](https://github.com/wilfriedago/obsidian-tinymist/commit/61f1566e38e69ebeb517e360f98369007517358a))
* create Typst and data files from the quick switcher ([#74](https://github.com/wilfriedago/obsidian-tinymist/issues/74)) ([bf42da3](https://github.com/wilfriedago/obsidian-tinymist/commit/bf42da366a8e1cc758f928377778e1d065f71606)), closes [#64](https://github.com/wilfriedago/obsidian-tinymist/issues/64)
* explain when another plugin already opens .typ ([#76](https://github.com/wilfriedago/obsidian-tinymist/issues/76)) ([1d2793c](https://github.com/wilfriedago/obsidian-tinymist/commit/1d2793cb66d330993c071746c8f81d5b7bf1e4ef)), closes [#31](https://github.com/wilfriedago/obsidian-tinymist/issues/31)
* float the find widget and add a replace toggle ([#82](https://github.com/wilfriedago/obsidian-tinymist/issues/82)) ([ff3a67c](https://github.com/wilfriedago/obsidian-tinymist/commit/ff3a67cdfa16edbc50d4984ab574168470232002))
* focus the preview when its tab is clicked ([#83](https://github.com/wilfriedago/obsidian-tinymist/issues/83)) ([d92f5d6](https://github.com/wilfriedago/obsidian-tinymist/commit/d92f5d6ca467124d684832ff2b773c7db7a2bdba))
* highlight whole-word occurrences of the selection ([#81](https://github.com/wilfriedago/obsidian-tinymist/issues/81)) ([19eeae0](https://github.com/wilfriedago/obsidian-tinymist/commit/19eeae0f19827a1fb4d69834ce158f65588031a4))
* open a linked file with Mod-click, in a new tab with Mod-Shift-click ([#44](https://github.com/wilfriedago/obsidian-tinymist/issues/44)) ([41c5e8e](https://github.com/wilfriedago/obsidian-tinymist/commit/41c5e8e97de9693c47f42289d7dd1da55aa0ff20))


### Fixed

* compile and preview chapters through the project's main document ([#45](https://github.com/wilfriedago/obsidian-tinymist/issues/45)) ([25be7be](https://github.com/wilfriedago/obsidian-tinymist/commit/25be7beb84e0838dfc76bdf5051372190d265f0b))
* keep the preview's place when its theme changes ([#72](https://github.com/wilfriedago/obsidian-tinymist/issues/72)) ([cc4e6a4](https://github.com/wilfriedago/obsidian-tinymist/commit/cc4e6a43295be96769e9f51d469ca1114597d781))
* keep Tinymist's executable and project root inside the vault ([#43](https://github.com/wilfriedago/obsidian-tinymist/issues/43)) ([4f078cf](https://github.com/wilfriedago/obsidian-tinymist/commit/4f078cf3d18b3e97707a22fc2de3483d5a383176))
* render hovers as Markdown, and offer Open in new tab for paths ([#71](https://github.com/wilfriedago/obsidian-tinymist/issues/71)) ([5c8838b](https://github.com/wilfriedago/obsidian-tinymist/commit/5c8838b0a5d808fa37397ce15e51e583bee8b526)), closes [#33](https://github.com/wilfriedago/obsidian-tinymist/issues/33)

## [Unreleased]

### Added

- **Mod-click a path to open the file it names.** Cmd-click on macOS, or
  Ctrl-click elsewhere, on the path in `image(…)`, `#include`, `#import`,
  `#bibliography(…)`, `read(…)`, or `yaml(…)` opens that file in place of the
  document; add Shift to open it in a new tab. It opens in whatever view owns
  the file: the Typst editor, the data file editor, or Obsidian's image or PDF
  view. Holding the modifier underlines a path that will open, and a path
  outside the vault or to a missing file says so. **Open linked file** and
  **Open linked file in new tab** do the same from the keyboard, at the
  cursor. Tinymist resolves the paths, so they follow Typst's own rules.
  Requested in
  [#34](https://github.com/wilfriedago/obsidian-tinymist/issues/34).
- **Read the preview from the keyboard.** Clicking the preview's tab moves
  the focus into the preview, and so does **Typst: Focus preview**, from the
  preview itself or from the editor beside it. Switching to the preview from
  the keyboard leaves the focus in Obsidian, so its hotkeys keep working. In
  the preview, `j`/`k` and `h`/`l` scroll and Ctrl/Cmd `=`/`-` zoom. The arrow
  keys, Space, PageUp, and PageDown scroll it once you have clicked on the
  document's text, because Tinymist leaves them to the browser. No key turns
  the page yet. Clicking the preview's text still moves the editor's caret
  there, but no longer takes the focus out of the preview. A click outside
  the preview gives the focus back to Obsidian. Part of
  [#35](https://github.com/wilfriedago/obsidian-tinymist/issues/35).
- **Create Typst files from the quick switcher.** Type a name ending in `.typ`
  and press Enter, and you get a Typst file, open in the Typst editor, the way
  `.canvas` and `.base` already work. `.bib`, `.yml`, `.yaml`, and `.toml` work
  too, as long as the plugin opens that kind of file. Obsidian still creates
  the file as `name.typ.md` first, because the quick switcher offers no way for
  a plugin to add a file type; the plugin renames it straight away. Clicking a
  link to a `.typ` file that does not exist yet now does the same. Requested in
  [#64](https://github.com/wilfriedago/obsidian-tinymist/issues/64).
- **Tinymist explains when another plugin already opens `.typ` files.** Only
  one plugin can open a file type, and Obsidian gives it to whichever loads
  first. When that was another Typst plugin, Tinymist failed to load with
  nothing but "Failed to load plugin". It now loads, and a notice says which
  file types another plugin has and what to do: disable that plugin, or, for
  `.yml`, `.yaml`, and `.toml`, turn off **Open YAML and TOML files**. The
  same explanation stays in the settings until the conflict is gone, with a
  **Try again** button for after you disable the other plugin. The notice
  appears once, not on every settings change. Tracked in
  [#31](https://github.com/wilfriedago/obsidian-tinymist/issues/31).
- **A document outline for Typst files.** Run **Show document outline** from
  the command palette to open the headings of the Typst document you are
  editing in the right sidebar, nested by level, where Obsidian's own Outline
  sits. Click a heading, or select it with the arrow keys and press Enter, to
  move the caret there; the preview follows. The outline follows the active
  Typst document and updates as you type. Obsidian's own Outline only reads
  Markdown and has no way for a plugin to fill it, so this is a view of its
  own, built to look like it. Headings made with `#heading(...)` or brought in
  by `#include` are not listed. Requested in
  [#29](https://github.com/wilfriedago/obsidian-tinymist/issues/29).

### Changed

- **Find and replace is a floating widget drawn by your theme.** In Typst,
  bibliography, YAML, and TOML files, **Ctrl/Cmd+F** used to open CodeMirror's
  plain grey panel across the top of the editor, with text buttons and
  checkboxes that ignored the theme. It now floats over the top right of the
  text, as in a code editor, so opening it no longer pushes the text down. It
  is built from the classes of a Markdown note's search bar, so your theme,
  community themes included, draws its fields and buttons: icon buttons for
  previous, next, find all, replace, and replace all, a "3 / 12" match count,
  and the current match ringed in your accent colour. Match case, whole word,
  and regular expression are icon toggles inside the end of the search field.
  A chevron on the left shows or hides the replace row, which also opens with
  **Cmd+Option+F** on macOS and **Ctrl+H** elsewhere, as in a note. The keys
  follow a note too: Enter and Shift+Enter move between matches, Enter in the
  replace field replaces, Alt+Enter selects every match, Ctrl/Cmd+Alt+Enter
  replaces them all, and Escape closes the widget and returns to the text.
- **Selecting a word highlights its other occurrences more visibly.** Matches
  are outlined and tinted, whole words only, and ignore one-character
  selections. Dark themes also get a stronger selection to stay above them.

### Fixed

- **Hover answers for the editor it is in.** With two Typst documents side by
  side, hovering in the one without focus asked Tinymist about the focused
  one.
- **Hovers read as formatted text.** Tinymist's hovers showed their Markdown
  raw, and a path's hover ended in two long `command:` links that did nothing.
  Hovers now render the way a note does, and a path's hover offers **Open in
  new tab** instead.
- **A chapter previews as part of its document.** In a project whose
  `typst.toml` names an `entrypoint`, opening a file that the entry point
  includes or imports now compiles, diagnoses and previews it through the
  entry point. Before, the file was compiled on its own, so every citation and
  every reference to another chapter failed with "label does not exist", and the
  preview stayed blank. The preview shows the whole document and still scrolls
  to the caret in the chapter, and the word count in the status bar is the
  whole document's. A file the entry point does not reach is still compiled
  on its own.
- **A preview that cannot render says why.** When a document fails to compile
  before the preview has shown anything, the pane says so and how many errors
  there are, instead of staying blank.
- **The status bar no longer says _ready_ for a document that does not
  compile.** It also describes the previewed document while the preview has
  focus, rather than reporting no problems.
- **Closing a preview no longer stops diagnostics for other files.** Tinymist
  kept compiling the closed preview's document until another preview started,
  whether the preview was closed in Obsidian or ended by Tinymist.
- **Changing a preview's theme keeps your place.** Stepping the theme button
  used to reload the preview and return you to the first page. The preview now
  switches to the new theme in place and stays on the page you were reading.

### Security

- **A `tinymist.exe` in the vault can no longer stand in for Tinymist on
  Windows.** Tinymist was started with the vault as its working directory,
  and Windows looks there before `PATH` for a program named without a path.
  A `tinymist.exe` or `tinymist.com` at the vault's root, put there by
  anything that syncs files into it, would have run in place of the real one.
  Tinymist now starts from the same directory as the check that vets it.
- **The custom project root stays inside the vault.** A `..` in the
  configured folder, which only a hand-edited or synced `data.json` can
  carry, made Typst's root a folder outside the vault, so a document could
  read files from anywhere it pointed. It is now contained like every other
  path from settings.

## [0.6.0](https://github.com/wilfriedago/obsidian-tinymist/compare/0.5.1...0.6.0) (2026-10-15)

### Added

- **A word count in the status bar.** While a Typst document is open, the
  status bar shows its words, characters, spaces, and CJK characters, counted
  by Tinymist from the compiled document, so markup and code are left out. CJK
  characters are counted apart from words, so the figure means something for
  Chinese and Japanese. The count follows each compile, and the last one stays
  while a compile is running or has errors. Obsidian's own word count and
  backlinks, which only understand Markdown, are hidden while a Typst document
  is active. Requested in
  [#27](https://github.com/wilfriedago/obsidian-tinymist/issues/27).

## [0.5.1](https://github.com/wilfriedago/obsidian-tinymist/compare/0.5.0...0.5.1) (2026-10-06)

### Added

- **A Support group at the bottom of the settings.** Two buttons — **Star on
  GitHub** and **Buy me a coffee** — that open in your browser when clicked,
  and do nothing otherwise: no popups, no startup notices, no network
  requests. The manifest also declares the funding link, so Obsidian shows it
  beside the plugin.

## [0.5.0](https://github.com/wilfriedago/obsidian-tinymist/compare/0.4.0...0.5.0) (2026-10-05)

### Added

- **BibLaTeX bibliographies open in Obsidian.** `.bib` files were not
  registered, so Obsidian hid them and could not open them, even though Typst
  read them fine. They now open in an editor of their own, highlighted, and
  **New BibLaTeX file** is offered beside **New Typst file**. An open
  bibliography is kept in step with Tinymist, so a citing document compiles
  against unsaved edits and a parse error is underlined in the bibliography
  itself. If another plugin already opens `.bib` files, it keeps them.
  Requested in
  [#11](https://github.com/wilfriedago/obsidian-tinymist/issues/11).
- **YAML and TOML files open in Obsidian, Hayagriva bibliographies
  included.** `.yml`, `.yaml`, and `.toml` were hidden like `.bib`. They now
  open in the same editor, highlighted, and a document that reads one — a
  Hayagriva bibliography, `typst.toml`, or data loaded with `yaml()` or
  `toml()` — compiles against unsaved edits. **New Hayagriva file** joins the
  menu. This claims every such file in the vault, so **Editor → Open YAML and
  TOML files** can hand them to another plugin instead.
- **Read the preview from the keyboard.** **Typst: Focus preview** moves the
  focus into the preview, where `j`/`k` and `h`/`l` scroll and Ctrl/Cmd `=`/`-`
  zoom. Tab, or a click outside it, gives the focus back to Obsidian. Arrow
  keys are not answered yet: Tinymist's preview ignores them outside slide
  mode. Part of
  [#35](https://github.com/wilfriedago/obsidian-tinymist/issues/35).

### Changed

- **A new file opens ready to be named.** `Untitled` is selected in the tab
  title, as it is for a new note or canvas, or asked for in a dialog when the
  tab title bar is hidden. Typst and bibliography tabs can also be renamed from
  their title now; before, it was read-only.

### Fixed

- **Ctrl/Cmd+F opens the search bar in Typst, bibliography, and data files.**
  Obsidian's own find hotkeys took the key first and only act on Markdown
  notes, so nothing happened. **Ctrl/Cmd+Alt+F** opens the same bar with the
  cursor in the replace field. Thanks to
  [@pcastro93](https://github.com/pcastro93) in
  [#22](https://github.com/wilfriedago/obsidian-tinymist/pull/22).
- **A stray `@` no longer breaks BibTeX highlighting.** The BibTeX tokenizer
  now handles it correctly, so the rest of the file stays highlighted. Fixed in
  [#38](https://github.com/wilfriedago/obsidian-tinymist/issues/38).
- **The ready-status icon now matches the ready state.** `presentStatus` now
  uses the correct icon for that status.

## [0.4.0](https://github.com/wilfriedago/obsidian-tinymist/compare/0.3.1...0.4.0) - 2026-09-22

### Added

- **The preview renders only the pages on screen.** Tinymist supports this and
  the plugin was not asking for it, so every preview sent and drew the whole
  document. On a 316-page document that was 1.1 MB of payload before anything
  appeared. Matches the default in Tinymist's own VS Code extension, and can be
  turned off under **Preview → Render only visible pages** if a document ever
  draws incorrectly.

### Fixed

- External edits now update the preview while the source tab is open, without
  triggering another save. Reloads no longer enter undo history, so Undo cannot
  restore the old document over an external edit. Thanks to
  [@jas-ho](https://github.com/jas-ho) in
  [#10](https://github.com/wilfriedago/obsidian-tinymist/pull/10).

## [0.3.1](https://github.com/wilfriedago/obsidian-tinymist/compare/0.3.0...0.3.1) - 2026-09-22

### Fixed

- Removed an `await` on `requestSaveLayout`, which is a debouncer rather than a
  promise, so awaiting it did nothing. No behaviour changes: the layout was
  already being saved on Obsidian's own schedule.

## [0.3.0](https://github.com/wilfriedago/obsidian-tinymist/compare/0.2.1...0.3.0) - 2026-09-22

### Added

- **The preview follows the document you are editing.** Switching to another
  `.typ` file re-points an open preview at it, instead of leaving it showing
  the file it was opened with. Turn it off under **Preview → Follow the active
  document**, which sets what a _new_ preview does.
- **A pin, per preview.** The pin in a preview's toolbar holds it on one
  document while you edit others — the counterpart to following, for people
  who keep one main file on screen. The choice is remembered per leaf and
  survives a restart.
- **The preview can take over the editor's tab.** A second button in the
  `.typ` tab header, and the **Typst: Open preview in this tab** command, show
  the preview in place of the editor rather than beside it, which is the only
  way it fits on a narrow window. The preview's **Open source** button goes
  back. A preview of that document that is already open is revealed instead,
  since one Tinymist task serves one document.

### Fixed

- A preview that changed document left the previous one's Tinymist server
  running. Re-pointing now releases the old task, and a task is only stopped
  once no preview is showing it — so two previews on the same document no
  longer take each other's server down.
- A preview's theme choice is now written to the workspace when it is made,
  rather than whenever Obsidian next happened to save the layout.

Reported in [#7](https://github.com/wilfriedago/obsidian-tinymist/issues/7).

## [0.2.1](https://github.com/wilfriedago/obsidian-tinymist/compare/0.2.0...0.2.1) - 2026-09-18

### Fixed

- The preview no longer reloads itself when nothing about it changed. Obsidian
  can call `onOpen` and `setState` in either order and both trigger a render,
  so the frame was being torn down and rebuilt against the same URL —
  re-downloading the preview frontend and re-initializing its WebAssembly for
  nothing. Renders are now serialized and skipped when the URL is unchanged.
- Switching the preview theme now says **Reloading…** while it happens, instead
  of going blank without explanation.

## [0.2.0](https://github.com/wilfriedago/obsidian-tinymist/compare/0.1.7...0.2.0) - 2026-09-18

### Added

- **Create a Typst file from the file explorer.** Right-click a folder and
  choose **New Typst file**, or run **Typst: Create new Typst file**, which
  puts it wherever your "Default location for new notes" setting points.
  Obsidian's own **New note** always makes Markdown and its dropdown cannot be
  extended, so until now a `.typ` file had to be created some other way.

## [0.1.7](https://github.com/wilfriedago/obsidian-tinymist/compare/0.1.6...0.1.7) - 2026-09-18

### Fixed

- **Formatting no longer destroys the top of the file.** Tinymist's formatter
  returns a single edit whose range starts at the first line it wants to
  change, not at the start of the document. The plugin treated that edit's text
  as the whole formatted document, which deleted everything above it — for a
  Typst file, usually the `#import` and `#show` header.

  Edits are now applied as ranged changes, so nothing outside a range is
  touched, the caret is mapped through, and a format is a single undo step.
  Overlapping edits are refused rather than partially applied, and the document
  is re-checked after the request so a keystroke arriving mid-flight cannot make
  the edits land in the wrong place.

- **Selected text is readable in dark mode.** CodeMirror's base theme styles the
  focused selection five classes deep and hard-codes a pale lavender, and it
  picks light-vs-dark from its own flag rather than Obsidian's — so in a dark
  vault that lavender sat behind light text. The plugin's rules now match that
  specificity and derive the colour from Obsidian's accent, at an alpha that
  tints rather than covers, in both light and dark mode.

  `--tinymist-selection` is exposed for themes and snippets to override.

## [0.1.6](https://github.com/wilfriedago/obsidian-tinymist/compare/0.1.5...0.1.6) - 2026-09-18

### Fixed

- **Clicking the preview now moves the cursor.** Tinymist only sends
  `tinymist/preview/scrollSource` when the client sets
  `customizedShowDocument`; otherwise it sends a standard
  `window/showDocument` request instead. The plugin set neither, so it handled
  a notification that was never sent and answered the request with "method not
  found". It now sets the option _and_ handles the standard request, so the
  jump works either way.
- **Source and preview no longer echo each other.** Answering a preview click
  moved the cursor, the cursor move was reported back to the preview, and the
  preview scrolled again. The selection change the plugin makes is now marked
  as its own, so only the user's caret moves reach the preview.

### Changed

- Removed a redundant type assertion in the PDF decoder, and pinned the
  pooled-buffer behaviour it relies on with tests: Node allocates small buffers
  from a shared pool, so the exact byte range has to be copied out rather than
  the whole backing store handed to the vault.

## [0.1.5](https://github.com/wilfriedago/obsidian-tinymist/compare/0.1.4...0.1.5) - 2026-09-17

### Fixed

- **Tinymist is found automatically again.** An app launched from Finder, the
  Dock, or a desktop shortcut does not inherit the shell's `PATH`; on macOS it
  gets `/usr/bin:/bin:/usr/sbin:/sbin`, which does not include Homebrew's
  `/opt/homebrew/bin`. A `tinymist` that worked in a terminal was therefore
  invisible to the plugin, and had to be configured by hand.

  The plugin now also searches the directories package managers install into
  (Homebrew, MacPorts, Cargo, `~/.local/bin`, Snap, Flatpak, scoop, winget).
  They are appended, so anything already on `PATH` keeps priority, and no shell
  is run to discover them.

- The "not found" message now names this cause instead of implying Tinymist is
  not installed, and reports the `PATH` that was searched.

## [0.1.4](https://github.com/wilfriedago/obsidian-tinymist/compare/0.1.3...0.1.4) - 2026-09-17

### Removed

- **All filesystem access.** The plugin no longer imports any Node filesystem
  module; `node:child_process` is the only Node module in the bundle. The
  `stat`/`access` checks and the hand-written `PATH` walk are gone: `spawn`
  resolves a bare command through `PATH` itself, and `tinymist probe` validates
  a configured path better than a permission bit does, because it confirms the
  program really is Tinymist. This also fixes executable lookup on Windows,
  where the old code had to special-case `PATHEXT`.
- **Runtime base64 calls.** `atob` is replaced by `Buffer.from(base64,
  'base64')`, which decodes in one pass instead of a per-character loop.

### Changed

- A failed startup now distinguishes "no such file", "exists but could not be
  run", and "ran but failed", so the message says what to do about it.

## [0.1.3](https://github.com/wilfriedago/obsidian-tinymist/compare/0.1.2...0.1.3) - 2026-09-17

### Changed

- Settings keys arriving from Obsidian's settings framework are now narrowed
  with a type guard instead of an assertion. An unrecognized key is refused
  rather than written into `data.json`, and because the guard checks _own_
  properties it is not fooled by `toString`, `constructor`, or `__proto__`.
- Settings writes are normalized through the same validation that guards
  `loadData`, so a bad value cannot reach storage at all rather than being
  corrected on the next load.

## [0.1.2](https://github.com/wilfriedago/obsidian-tinymist/compare/0.1.1...0.1.2) - 2026-09-17

### Changed

- **The settings tab is now declarative.** It implements
  `getSettingDefinitions()` instead of `display()`, so every setting appears in
  Obsidian's settings search. Values are still owned by the plugin runtime, via
  the `getControlValue`/`setControlValue` hooks that exist for exactly that.
- **`minAppVersion` is now `1.13.0`**, which the declarative settings API
  requires. The plugin had no released user base on older versions, so the
  migration guide's preferred path applied.
- **Timers go through `window`.** Every `setTimeout`/`setInterval` in the
  Tinymist adapter now uses `window.*`, for popout window compatibility. The
  lint exemption that had been hiding this was removed rather than widened; the
  Node test host supplies a `window` instead.

## [0.1.1](https://github.com/wilfriedago/obsidian-tinymist/compare/0.1.0...0.1.1) - 2026-09-17

### Fixed

- `authorUrl` now points at the author's profile rather than the plugin's own
  repository, as the community directory requires. `validate:manifest` fails
  the build on a repository URL so it cannot regress.

### Changed

- Narrowed the plugin's filesystem surface. The unused temporary-directory
  helpers were removed from the platform layer, leaving only the `stat` and
  `access` metadata checks needed to validate the Tinymist executable. The
  plugin now has no ability to read file contents, or to write or delete
  anything, outside Obsidian's Vault API.
- The README now states precisely what the plugin does outside the vault, and
  why: one `spawn` of the configured executable, never through a shell, and
  read-only metadata checks.

## [0.1.0] - 2026-09-17

### Added

- Typst source editor for `.typ` files, built on Obsidian's own CodeMirror 6
  instance, with syntax highlighting, diagnostics, completion, hover, search,
  folding, and bracket matching.
- Tinymist adapter: executable resolution, version detection, process
  lifecycle, LSP client, crash detection with backed-off restart, and graceful
  shutdown that escalates to a forced kill.
- Typst preview as an Obsidian workspace leaf, rendered by Tinymist's own
  preview server in an isolated loopback iframe, reachable from a button in the
  editor's tab header as well as from the command palette.
- Source ↔ preview synchronisation in both directions, using Tinymist's
  existing span mapping.
- PDF export into the vault through Obsidian's Vault API, with a configurable
  destination and a non-clobbering default.
- Project root detection mirroring Tinymist's own resolver, with automatic,
  vault, and custom strategies.
- Per-preview theme control: follow the app, light, or dark, from a floating
  toolbar over the rendered page.
- Status-bar indicator for server and compile state.
- Settings tab covering the executable, project strategy, preview behaviour,
  diagnostics, export destination, fonts, and logging.
- Level-gated structured logging that never records document contents.
- 174 tests, 13 of which drive a real Tinymist executable.
- Development vault fixtures under `test-vault/`.

### Notes

- Requires Tinymist 0.13.0 or newer, installed separately.
- Desktop only.
