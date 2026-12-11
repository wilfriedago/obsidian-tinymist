# Unresolved technical risks

Open questions and known weak points, with what is currently true and what would
settle each one. Ordered roughly by how much they could cost.

---

## R1. Plugin name reuses an upstream project name

**Severity: was high, now locked in and unresolvable cheaply**

**Update, 2026-09-18:** the plugin is published as `tinymist`. The `id` is now
permanent — the directory keys installs on it — so the cheap window for a
rename has closed. What remains possible is changing the _display name_ while
keeping the id, if the Tinymist maintainers ever object. The README and
`THIRD_PARTY_NOTICES.md` state the plugin is unofficial and unaffiliated.

The plugin is named `tinymist` / "Tinymist", which is the name of the upstream
project it drives. Obsidian's trademark rule concerns the _Obsidian_ mark, which
this does not touch, and the `id` is free in the community directory. But:

- A reviewer may read the name as implying an official relationship.
- The upstream authors have their own interest in the name, and the VS Code
  extension already ships under it.
- If the plugin is ever renamed after release, the `id` **cannot** change —
  Obsidian treats it as a stable key.

**Currently mitigated by:** an explicit unaffiliated statement in the README and
in `THIRD_PARTY_NOTICES.md`.

**Settled by:** asking the Tinymist maintainers for their view, and/or choosing a
distinct name before the first release. `typst-studio` and `typst-workbench` were
both verified free.

---

## R2. Tinymist's command surface is not a stable public API

**Severity: high**

The plugin depends on `tinymist.doStartPreview`, `tinymist.doKillPreview`,
`tinymist.scrollPreview`, `tinymist.exportPdf`, and the
`tinymist/preview/scrollSource` notification. Upstream marks several of these as
_internal_ commands, intended for its own VS Code extension. Nothing promises
their names, arguments, or return shapes across versions.

Two flags have already been observed to differ from what the source suggested:
`--refresh-style` takes kebab-case values, and `exportPdf` needs a filesystem
path rather than a URI.

**Currently mitigated by:**

- Every command name and argument shape is confined to
  `typst/tinymist/protocol.ts` and `config.ts`.
- The client checks `executeCommandProvider.commands` before using a command, so
  a removed command degrades to "this build does not provide it" rather than an
  unhandled rejection.
- The integration suite exercises each one against a real binary, so CI catches
  a breaking change rather than users doing so.
- A minimum supported version (0.13.0) is enforced at startup.

**Not yet settled:** there is no upper version bound. A future Tinymist could
break the plugin on a user's machine after an unrelated `brew upgrade`. Worth
adding a tested-up-to version and a warning above it.

---

## R3. Only one plugin can own `.typ`

**Severity: was medium, now addressed**

`registerExtensions(['typ'], …)` is global. If another Typst plugin (Typstian,
for instance) is enabled in the same vault, only one of them can open `.typ`
files. Typstian's own README warns about the same thing from the other side.

**What Obsidian actually does**, read from `ViewRegistry` in Obsidian 1.15.1:
the _first_ plugin to register an extension keeps it, and every later call
throws `Attempting to register an existing file extension "typ"`, after
checking all the extensions passed and before writing any. Nothing is
overridden and nothing is half-claimed. Disabling a plugin unregisters its
extensions, so the next claim succeeds.

Until this was addressed, `.typ` was the one extension claimed without a guard,
so when the other plugin loaded first the throw escaped `onload`. Obsidian
showed "Failed to load plugin tinymist" and nothing else: no settings tab, no
commands, no hint of why. When this plugin loaded first, the other one failed
the same way instead.

**Addressed by:** every extension, `.typ` included, is claimed on its own and
guarded. A conflict now costs only that extension. On load, and again when
**Open YAML and TOML files** is turned on, a single notice names each
extension another plugin holds and what to do: disable the other plugin, or,
for `.yml`, `.yaml`, and `.toml`, turn the setting off. The settings tab shows
the same explanation for as long as the conflict lasts, with a **Try again**
button that claims the extensions again once the other plugin is disabled.
Unrelated setting changes do not repeat the notice.

The detection uses only the public `registerExtensions`; the throw is the
signal. Obsidian's undocumented `app.viewRegistry` could say which view type
holds an extension, but a view type is not something a user can act on, so
the notice says "another plugin" rather than naming it.

**Not covered:** a plugin that loads _after_ this one and forcibly unregisters
`.typ` before claiming it. Seeing that needs the undocumented
`extensions-updated` event, and no Typst plugin is known to do it.

---

## R4. Tinymist can panic on unexpected paths

**Severity: medium**

Observed during research:

```
$ tinymist compile /tmp/src.typ pdf/out.pdf
thread 'main' panicked at crates/tinymist-world/src/entry.rs:243:26:
entry path must be a valid virtual path: Escapes
```

A panic in the LSP process is a crash, not an error response.

**Currently mitigated by:** the plugin only ever passes absolute paths that lie
inside the vault; the crash handler restarts with backoff and re-announces open
buffers from editor text, so a panic costs a reconnect rather than data.

**Not yet settled:** whether a `.typ` file that imports something outside the
vault, or a symlinked vault, can reach the same panic. Needs a deliberate
adversarial pass over path handling.

---

## R5. The preview iframe is isolated by origin alone

**Severity: medium**

The preview runs untrusted rendered content in an iframe pointed at
`http://127.0.0.1:<port>`. Isolation rests on the same-origin policy, since a
`sandbox` attribute without `allow-same-origin` would break the frontend's
`sessionStorage` use.

That is a real boundary — the frame cannot reach Obsidian's DOM, APIs, or vault.
But it is a _single_ boundary, and Electron's handling of loopback origins is
worth confirming rather than assuming.

**Also unverified:** the preview server binds `127.0.0.1` on an ephemeral port
with no authentication. Any local process can connect to it and read the rendered
document while a preview is open. For a single-user desktop machine this matches
what the VS Code extension does, but it should be stated, and it is a genuine
consideration on shared machines.

**Settled by:** testing the frame's reach inside a real Electron renderer, and
asking upstream whether the data plane can require a token.

---

## R6. `{ write: false }` still writes, and the behaviour is undocumented

**Severity: low, but brittle**

Export depends on two observed behaviours that no documentation promises:
`exportPdf` returns base64 bytes when `write` is false, and it writes to
`outputPath` regardless. The plugin pins `outputPath` to a staging directory to
keep that write harmless.

If a future version stopped returning `data`, export would fail cleanly (the code
raises "returned no PDF data"), but it would fail.

**Settled by:** an upstream question about whether a write-free export is
supported, or switching to reading the staged file from disk.

---

## R7. The automated suite cannot reach the user interface

**Severity: medium, and demonstrated**

The plugin now runs in real vaults, so the original form of this risk — "never
executed inside Obsidian" — is closed. What it revealed is worth keeping in its
place, because it is the more durable problem.

**Every defect found since publication was found by a person using the plugin,
and none by the test suite**, which stood at 174 tests when the first of them
shipped:

| Defect                             | Why no test caught it                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------- |
| Tinymist not detected              | Tests run from a terminal, which has the full `PATH`. A desktop launch does not.         |
| Preview clicks did nothing         | The wiring was right; the server needed a configuration flag to use that channel at all. |
| Source and preview looped          | Both directions were tested separately. Nothing exercised them together.                 |
| Formatting deleted the file header | The formatter's edit range was assumed rather than observed.                             |
| Selection unreadable in dark mode  | Styling, which nothing asserts.                                                          |

Each now has a regression test, and the first four are covered against a real
Tinymist. The pattern behind them is the risk: anything that only manifests
inside Obsidian's runtime, or that depends on what a real binary does rather
than what its source suggests, is invisible here.

**Reduced by:** integration tests that reconstruct the awkward environment (a
GUI-launch `PATH`, the preview's own websocket) rather than the convenient one.

**Settled by:** the manual pass in [testing.md](./testing.md), which remains
the only coverage for the editor view, workspace behaviour, and styling.

---

## R11. The preview frontend floods the developer console

**Severity: low, and not fixable from this plugin**

Tinymist's preview frontend (`typst-preview` 0.8.0-rc3) logs on every render:

```
(index):6045 batch 1 messages
(index):6067 recv diff-v1 1388
(index):1485 render_in_window with partial rendering disabled 0 0 1e+33 1e+33
(index):523 parse 0.20 ms, rerender 2.20 ms, total 2.40 ms
```

Typing produces a few of these per keystroke, which buries anything else in the
console. It also emits a wasm-bindgen deprecation warning on every load.

**None of it comes from this plugin.** The lines are prefixed `(index)` and
originate from `http://127.0.0.1:<port>`, the preview server's own page; this
plugin's own logging is prefixed `[tinymist:…]` and is off below `warn` by
default.

**Why it cannot be fixed here:** the preview runs in a cross-origin iframe,
which is deliberate — that origin boundary is what stops rendered documents
reaching Obsidian's DOM and APIs
([architecture](./architecture/overview.md#preview-isolation)). A parent page
cannot reach into a cross-origin frame to silence its console.

The one technique that would work — fetching the preview HTML, patching out the
logging, and serving it from a blob or `srcdoc` — would place the frame in
Obsidian's _own_ origin and destroy that isolation. Quieter logs are not worth
the trade.

**Settled by:** an upstream change. Filter the console on `[tinymist:` in the
meantime to see only this plugin's output.

## R12. Changing the preview theme reloads the preview

**Severity: low, inherent to the isolation boundary**

Switching between light and dark restarts the preview task, so the frontend
reloads: a fresh WebSocket, a fresh WebAssembly init, and the document renders
again. It is visible, and on a large document it is slow.

Colour inversion is fixed when a preview task starts — it is the
`--invert-colors` CLI argument — and Tinymist's `ControlPlaneMessage` enum has
no message for changing it afterwards. The frontend _can_ toggle it live, but
only through its own `t` keypress handler, which a parent page cannot reach
across the origin boundary.

**Rejected alternative:** a CSS `filter: invert()` on the iframe element would
be instant and needs no restart, but it inverts photographs and figures along
with the text. Tinymist treats images separately for exactly that reason, so
the restart buys correct rendering.

**Settled by:** an upstream control-plane message for the invert-colors
strategy, which would let the plugin switch themes without restarting anything.

## R8. Formatting replaced the whole document — fixed, and it was worse than rated

**Severity: was critical, now resolved**

This was filed as "low", on the assumption that Tinymist's formatter returns a
whole-document edit. It does not. It returns a single edit whose range starts at
the first line it wants to change:

```
range: start {line: 2, character: 6} -> end {line: 11, character: 10}
```

Replacing the buffer with that edit's text therefore deleted everything above
the first change — for a Typst document, usually the `#import` and `#show`
header. A user hit this and lost a file's header.

Fixed in 0.1.7: edits are applied as ranged CodeMirror changes, so nothing
outside a range is touched, the selection is mapped through, and the whole
format is one undo step. Overlapping edits are refused rather than applied
partially, and the document is re-checked after the request so a keystroke
arriving mid-flight cannot make the edits land in the wrong place.

**The lesson worth keeping:** the original severity came from reasoning about
what the formatter "should" return instead of asking it. The integration suite
now asserts the range is _not_ whole-document, so if that ever changes the test
says so.

---

## R9. No incremental document sync — measured, and not the bottleneck

**Severity: low, and now evidenced**

`DocumentSession.change` sends full document text on every debounced change.
This was filed as a probable inefficiency to fix later. Measured on a real
Tinymist, it is not where the time goes.

A 316-page document (66 KB of source, 6,003 lines):

| Stage                       | Cost       | Already incremental?                |
| --------------------------- | ---------- | ----------------------------------- |
| Typst compile, cold         | 854 ms     | —                                   |
| Typst compile, per edit     | 0–25 ms    | **yes**, Typst memoizes             |
| Preview transport, per edit | ~9 KB      | **yes**, `diff-v1` deltas           |
| Initial preview payload     | **1.1 MB** | **no** — fixed by partial rendering |
| `didChange`                 | full text  | no                                  |

Typst's incremental compilation makes an edit cost tens of milliseconds even on
316 pages, and the preview protocol already sends deltas. Sending the full text
costs bytes through a local pipe, not user-visible time.

Tinymist does advertise `textDocumentSync.change: 2` (Incremental), so the
option exists. But a mistake in range conversion desynchronizes the editor from
the compiler, which produces wrong diagnostics and a wrong preview — a bad
failure mode traded for a cost that does not currently register.

**Settled by:** a document large enough for full-text sync to show up in a
measurement. Not yet observed.

---

## R10. Settings changes require a restart

**Severity: low, but it is a UX rough edge**

Tinymist reads most of its configuration at initialize time, so changing the
executable path, project strategy, fonts, or formatter restarts the server. The
plugin does this automatically rather than pretending the change applied. On a
large project the restart is visible.

**Settled by:** checking which keys `workspace/didChangeConfiguration` genuinely
applies live, and restarting only for the rest.
