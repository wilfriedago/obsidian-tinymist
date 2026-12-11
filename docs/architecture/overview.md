# Architecture

The shape of the system, and why each boundary is where it is. The evidence
behind these decisions is in [research.md](./research.md).

## The one-sentence version

Obsidian owns the workspace, the vault, and the editor surface; Tinymist owns
Typst. The plugin is the adapter between them, and it is built so Tinymist can
be upgraded or swapped without the Obsidian code noticing.

```
                        Obsidian
                            │
          ┌─────────────────┼─────────────────┐
          │                 │                 │
   TypstEditorView    TypstRuntime     TypstPreviewView
   (TextFileView)     (coordination)      (ItemView)
          │                 │                 │
          └─────────────────┼─────────────────┘
                            │
                  ┌─────────┴─────────┐
                  │                   │
          DocumentSession      PreviewController
          DiagnosticsStore     PdfExporter
                  │                   │
                  └─────────┬─────────┘
                            │
                     TinymistManager        ← the only thing that knows
                            │                 a process exists
                     TinymistClient          ← LSP semantics
                            │
                     TinymistProcess         ← bytes and signals
                            │
                       DesktopHost           ← the only Node/Electron code
                            │
                        tinymist lsp
```

Nothing above `TinymistManager` calls `spawn`, constructs a CLI flag, or knows
a port number. A view asks for a URL; the controller below it deals in commands.

## Layers

| Layer        | Modules                                                                                    | Knows about                                     |
| ------------ | ------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| Entry        | `main.ts`                                                                                  | Composition only — no behaviour                 |
| Coordination | `plugin/runtime.ts`, `plugin/commands.ts`, `plugin/status-bar.ts`                          | Obsidian and the subsystems below               |
| Editor       | `editor/*`                                                                                 | CodeMirror 6, LSP request shapes                |
| Preview      | `preview/*`                                                                                | A URL and a task lifetime                       |
| Outline      | `outline/*`                                                                                | A heading tree and the document it belongs to   |
| Domain       | `typst/documents`, `typst/diagnostics`, `typst/project`, `typst/compiler`, `typst/outline` | Vault paths, LSP payloads                       |
| Adapter      | `typst/tinymist/*`                                                                         | Tinymist's process, protocol, and flags         |
| Platform     | `platform/desktop.ts`                                                                      | Node and Electron (one module: `child_process`) |
| Shared       | `shared/*`                                                                                 | Nothing above it                                |

`shared/paths.ts` is pure and takes the vault's base directory as an argument,
which is what lets every path conversion be unit-tested without a live vault.

## Decisions worth explaining

### The `.typ` editor is its own CodeMirror view

`registerEditorExtension()` attaches extensions to Obsidian's **Markdown**
editors, globally, and there is no supported way to scope it to another file
type. A `.typ` file is not Markdown. The supported route is `registerView` +
`registerExtensions` with `TextFileView` as the base, which is how Obsidian's
own non-Markdown editors are built.

This is not "a second editor" in the sense the guidelines warn about: the
CodeMirror packages are build **externals**, so the view is constructed from
Obsidian's own CodeMirror instance. Bundling a second copy would be the actual
mistake, and the build is configured to make it impossible.

The honest costs: Obsidian's find bar does not reach a custom `TextFileView`
(CodeMirror's own search panel is registered instead), and Markdown features
such as backlinks and the outline do not apply to `.typ` files. The outline
has a stand-in, described below.

### The project root is Tinymist's decision, not ours

Tinymist resolves a document's root as: `rootPath` → workspace roots →
nearest `typst.toml` → the file's own folder. **Workspace roots outrank
`typst.toml`.** Declaring the vault as the workspace root would therefore
flatten every paper in the vault into one project and make every `typst.toml`
inert.

So the default strategy, `auto`, sends **no** root and lets Tinymist discover
per file. `typst/project/project.ts` mirrors the same walk, but only to _report_
the answer in the UI — it never overrides the compiler.

The other strategies exist for the cases where a user genuinely wants them:
`vault` (one project, absolute `/` imports reach anywhere in the vault) and
`custom` (a fixed folder).

### Export round-trips through the plugin

`tinymist.exportPdf` writes to its globally configured `outputPath` even when
called with `{ write: false }`, and `outputPath` cannot be varied per call
without a racy configuration change. So:

1. `outputPath` is pinned once, at initialize, to a plugin-owned staging
   directory under `.obsidian/plugins/tinymist/.staging`.
2. Export asks for the document with `{ write: false }` and takes the returned
   base64 bytes.
3. The plugin writes the real file through `Vault.createBinary` /
   `modifyBinary`.

The vault therefore only ever receives a file the plugin deliberately placed, at
a path the user's settings chose, with the user's overwrite policy applied — and
Obsidian indexes it immediately, so it behaves like any other PDF.

Exports are queued, because the staging path is shared.

### Preview isolation

The preview is an `<iframe>` pointed at Tinymist's loopback server
(`http://127.0.0.1:<port>/`). The frontend derives its own websocket address
from `window.location`, so that single URL wires up both channels.

That origin is not Obsidian's `app://obsidian.md`, so the **same-origin policy
alone** prevents rendered document content from reaching Obsidian's DOM, its
APIs, or the vault. No document-derived markup is ever inserted into Obsidian's
own page; the only text the plugin writes into its own DOM goes through
`textContent`.

There is deliberately **no** `sandbox` attribute. Without `allow-same-origin` the
frame would get an opaque origin, and the preview frontend's `sessionStorage`
access would throw — trading working isolation for a broken preview. Cross-origin
already provides the isolation that matters here.

### The platform layer spawns, and does nothing else

`platform/desktop.ts` imports exactly one Node module, `node:child_process`,
and exposes exactly one capability: spawn a command.

It used to import `node:fs` as well, to check whether a candidate path was an
executable file and to walk `PATH` by hand. Both turned out to be unnecessary.
`spawn` resolves a bare command name through `PATH` itself, on every platform,
and running `tinymist probe` validates the binary far better than a permission
bit does — it confirms the program is actually Tinymist rather than merely
executable. Removing the filesystem import means the plugin cannot read, write,
or delete anything outside Obsidian's Vault API, rather than being trusted not
to.

### Finding the executable without running a shell

A desktop app started from Finder or the Dock inherits the system default
`PATH`, not the shell's, so Homebrew's `/opt/homebrew/bin` is absent and a
perfectly good `tinymist` is invisible.

The common workaround is to run the user's login shell and read `PATH` back out
of it. This plugin does not: executing a shell profile is a far larger
capability than launching one known program, and the platform layer's whole
premise is that it never runs a shell. Instead `buildSearchPath` appends the
handful of directories package managers actually install into. It is a pure
function, so the behaviour is unit-tested per platform, and an integration test
reproduces the GUI environment against a real binary.

Appended, never prepended: the user's own `PATH` keeps priority, so this can
only ever find something that would otherwise not be found at all.

### Two-way sync has to break its own loop

Source-to-preview and preview-to-source are both wanted, and together they are
a feedback loop: a preview click moves the caret, and a caret move scrolls the
preview.

The caret move the plugin makes in response to the preview carries a CodeMirror
`Annotation`, and the update listener ignores annotated transactions. An
annotation is exact, where a "recently jumped" timer would still misfire under
load, and it does not persist into the user's next caret move.

Which direction Tinymist uses to report a click depends on the client:
`customizedShowDocument` selects the `tinymist/preview/scrollSource`
notification, and without it Tinymist sends a standard `window/showDocument`
request. The plugin sets the option and handles both, so neither a
configuration change nor a future default can silently disable the feature.

### The outline is a view of its own

Obsidian's Outline cannot show a Typst document's headings. Its public API
(`obsidian.d.ts`, 1.13.1) does not mention an outline at all, and the headings
it lists are `CachedMetadata.headings` from `MetadataCache`, which plugins can
read (`getFileCache`, `getCache`) but have no way to write, and which Obsidian
fills only by parsing Markdown. Reaching the core view any other way means
patching Obsidian's internals, which is fragile across releases and not
something a community plugin should do.

So `TypstOutlineView` is a sidebar leaf built with Obsidian's own `tree-item`
classes, which makes it look like the core Outline in any theme. The runtime
decides which document it shows, the way the Outline follows the active note:
a Typst editor coming into focus is followed, another file in the main area
clears it, and focus moving to a sidebar or a preview changes nothing.

The headings come from `textDocument/documentSymbol`, not from the
`tinymist/documentOutline` notification. That notification is sent by a
preview, only while its frontend is connected, and locates each heading by page
and coordinates rather than by source line. Document symbols need no preview
and carry the line, which is what moving the caret needs. They are syntactic
and per file, so `#heading(...)` calls and `#include`d files are not listed.

### Crash handling is a state machine, not a retry loop

`TinymistManager` holds one of `stopped | starting | ready | failed | crashed`.
An unexpected exit fails every in-flight request (so nothing hangs), marks the
state `crashed`, and schedules a restart on a 1s → 2s → 5s → 10s backoff. After
four consecutive crashes it stops trying and leaves the user a status-bar action,
because a binary that dies instantly should not be restarted forever.

`DocumentSession` keeps the text it last sent for each open document, so after a
restart every buffer is re-announced **from the editor's text**, not from disk.
A crash therefore cannot silently discard unsaved edits.

### Shutdown is graceful first, forced second

`stop()` runs the LSP `shutdown`/`exit` handshake, waits, then `SIGTERM`, then
`SIGKILL`. `onunload()` cannot await anything, so it calls `killNow()` and
sends `SIGKILL` directly: an orphaned Tinymist outliving Obsidian is worse than
an ungraceful exit. Both paths are covered by tests.

### Settings are declarative

The settings tab describes its rows through `getSettingDefinitions()` rather
than building DOM in `display()`. Obsidian then renders, persists, validates
and — the reason it matters — _indexes them for settings search_. A tab still
using `display()` is invisible to that search, and the method is deprecated as
of 1.13.0, which is why `minAppVersion` is `1.13.0`.

Settings state lives in `TypstRuntime`, not on `plugin.settings`, so the tab
overrides `getControlValue`/`setControlValue` to point at it. That keeps the
runtime the single owner of both the values and the side effects a change
triggers, such as restarting Tinymist.

## Tooling

- **Package manager:** pnpm.
- **Toolchain:** [Vite+](https://viteplus.dev)'s `vp` formats, lints, type
  checks, tests and builds, all configured in `vite.config.ts`.
- **Bundler:** `vp pack` (tsdown), producing a single CommonJS bundle at
  `dist/main.js` and the stylesheet at `dist/styles.css` from `src/styles.css`,
  both minified in production. `dist/` is never cleaned, because the test
  vault keeps the plugin's `data.json` and Hot Reload's marker there. The build also copies `manifest.json`, which stays at the
  repository root where Obsidian reads it, so `dist/` _is_ the installable
  plugin folder and can be symlinked straight into a vault. The CodeMirror,
  Lezer, `obsidian`, `electron` and Node builtin modules are externals;
  `codemirror-lang-typst` and `@codemirror/legacy-modes` are bundled.
- **Linting:** Oxlint (`pnpm lint`, `vp lint`) is the only linter. It runs
  type-aware: its correctness and suspicious rule sets, typescript-eslint's
  `no-unsafe-*` rules on `src/` (the ones Obsidian's review reports most), _and_ the `eslint-plugin-obsidianmd`
  review rules, loaded through oxlint's `jsPlugins` support (which is ESLint v9
  compatible) from `scripts/oxlint-obsidianmd.mjs`.
  - Eight obsidianmd rules call `getParserServices()` and need the type
    checker, which oxlint's JS plugin host does not provide:
    `prefer-instanceof`, `prefer-create-el`, `no-unsupported-api`,
    `no-view-references-in-plugin`, `no-plugin-as-component`,
    `prefer-file-manager-trash-file`, `no-await-chainable`, and
    `no-misused-promises`. The module builds a TypeScript program from
    `tsconfig.json` with the TypeScript 6 compiler the plugin resolves, and
    hands those rules the parser services `@typescript-eslint/parser` would
    have, including the map back from TypeScript nodes to ESTree nodes that
    `no-misused-promises` uses. They run on `src/` only.
  - The plugin takes TypeScript as a peer, and TypeScript 7 has no classic
    compiler API, so `.pnpmfile.cjs` turns that peer (and `typescript-eslint`)
    into dependencies on TypeScript 6. The project's own compiler stays on 7.
  - The module imports the plugin's rules directly rather than its index,
    because the index also builds ESLint presets that load `typescript-eslint`,
    which refuses to run alongside TypeScript 7.
  - `unicorn/no-array-sort` is off: its fix is `toSorted()`, which is ES2023,
    and the build targets ES2022 to match Obsidian's runtime.
  - `no-new` is off: Obsidian's `Notice` is constructed for its side effect.
  - `ui/sentence-case` is a warning, not an error: it lowercases proper nouns
    and acronyms ("Typst", "PDF", "PATH") that Obsidian's own style guide says
    to capitalize correctly.
- **Tests:** Vitest, through `vp test`. `tests/unit` needs nothing installed; `tests/integration`
  drives a real Tinymist and skips itself when none is present, unless
  `TINYMIST_REQUIRED=1`.

## Where to add things

| To add                     | Start in                                                |
| -------------------------- | ------------------------------------------------------- |
| A command                  | `plugin/commands.ts`                                    |
| A setting                  | `settings/settings.ts`, then `settings/settings-tab.ts` |
| An LSP feature             | `editor/language-features.ts`                           |
| A Tinymist command or flag | `typst/tinymist/protocol.ts` and `config.ts`            |
| Anything touching Node     | `platform/desktop.ts`, and nowhere else                 |
