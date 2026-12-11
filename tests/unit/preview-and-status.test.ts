import { describe, expect, it } from 'vite-plus/test'

import { hoverText, prepareHover, stripSnippetPlaceholders } from '../../src/editor/language-features'
import { describeWordCount, presentStatus } from '../../src/plugin/status-bar'
import { PreviewController, taskIdFor } from '../../src/preview/preview-controller'
import { previewReconnect, shouldRetargetPreview } from '../../src/preview/typst-preview-view'
import { LogSink, Logger } from '../../src/shared/logging'
import { TinymistClient, type ClientTransport } from '../../src/typst/tinymist/client'
import { JSONRPC_VERSION, TINYMIST_COMMAND, type RequestMessage } from '../../src/typst/tinymist/protocol'

/** A client that answers `executeCommand` from a scripted table. */
function scriptedClient(responses: Record<string, unknown>, commands: string[] = Object.values(TINYMIST_COMMAND)) {
	const requests: RequestMessage[] = []
	const transport: ClientTransport = {
		send: (message) => {
			if (!('id' in message) || !('method' in message)) {
				return
			}
			const request = message
			requests.push(request)
			const command = (request.params as { command: string }).command
			queueMicrotask(() =>
				client.handleMessage({
					jsonrpc: JSONRPC_VERSION,
					id: request.id,
					result: responses[command] ?? null
				})
			)
		}
	}
	const sink = new LogSink()
	sink.setLevel('silent')
	const client = new TinymistClient(transport, new Logger(sink, 'test'))
	// Pretend the initialize handshake advertised these commands.
	;(client as unknown as { capabilities: unknown }).capabilities = {
		executeCommandProvider: { commands }
	}
	return { client, requests }
}

function isCommand(request: RequestMessage, command: string): boolean {
	return (request.params as { command?: string } | undefined)?.command === command
}

function controller() {
	const sink = new LogSink()
	sink.setLevel('silent')
	return new PreviewController(new Logger(sink, 'preview'))
}

describe('taskIdFor', () => {
	it('is stable for the same path', () => {
		expect(taskIdFor('papers/main.typ')).toBe(taskIdFor('papers/main.typ'))
	})

	it('distinguishes identical basenames in different folders', () => {
		expect(taskIdFor('a/main.typ')).not.toBe(taskIdFor('b/main.typ'))
	})

	it('is safe to pass as a CLI argument', () => {
		const id = taskIdFor('papers/a b/résumé.typ')
		expect(id).toMatch(/^obsidian-[0-9a-f]{8}$/)
	})

	it('never collides with the reserved id', () => {
		expect(taskIdFor('primary')).not.toBe('primary')
	})
})

describe('PreviewController', () => {
	const startResult = { dataPlanePort: 51285, staticServerPort: 51285, isPrimary: true }
	const options = { refreshOnType: true, partialRendering: true, invertColors: 'never' as const }

	it('starts a task and exposes a loopback URL', async () => {
		const { client } = scriptedClient({ [TINYMIST_COMMAND.startPreview]: startResult })
		const session = await controller().start(client, 'a.typ', '/v/a.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'never' as const
		})
		expect(session.url).toBe('http://127.0.0.1:51285/')
		expect(session.isPrimary).toBe(true)
	})

	it('reuses a running task instead of starting a second one', async () => {
		const { client, requests } = scriptedClient({
			[TINYMIST_COMMAND.startPreview]: startResult
		})
		const c = controller()
		const first = await c.start(client, 'a.typ', '/v/a.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'never' as const
		})
		const second = await c.start(client, 'a.typ', '/v/a.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'never' as const
		})
		expect(second).toBe(first)
		expect(requests).toHaveLength(1)
	})

	it('collapses concurrent starts of the same document into one task', async () => {
		const { client, requests } = scriptedClient({
			[TINYMIST_COMMAND.startPreview]: startResult
		})
		const c = controller()
		const [a, b] = await Promise.all([
			c.start(client, 'a.typ', '/v/a.typ', {
				refreshOnType: true,
				partialRendering: true,
				invertColors: 'never' as const
			}),
			c.start(client, 'a.typ', '/v/a.typ', {
				refreshOnType: true,
				partialRendering: true,
				invertColors: 'never' as const
			})
		])
		expect(a).toBe(b)
		expect(requests).toHaveLength(1)
	})

	it('marks the second document as not primary', async () => {
		const { client, requests } = scriptedClient({
			[TINYMIST_COMMAND.startPreview]: startResult
		})
		const c = controller()
		await c.start(client, 'a.typ', '/v/a.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'never' as const
		})
		await c.start(client, 'b.typ', '/v/b.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'never' as const
		})

		const second = requests[1] as RequestMessage
		const [args] = (second.params as { arguments: string[][] }).arguments
		expect(args).toContain('--not-primary')
	})

	it('reports a missing port rather than building a broken URL', async () => {
		const { client } = scriptedClient({ [TINYMIST_COMMAND.startPreview]: { isPrimary: true } })
		await expect(
			controller().start(client, 'a.typ', '/v/a.typ', {
				refreshOnType: true,
				partialRendering: true,
				invertColors: 'never' as const
			})
		).rejects.toMatchObject({ code: 'preview-unavailable' })
	})

	it('refuses when the server does not advertise the preview command', async () => {
		const { client } = scriptedClient({}, ['tinymist.exportPdf'])
		await expect(
			controller().start(client, 'a.typ', '/v/a.typ', {
				refreshOnType: true,
				partialRendering: true,
				invertColors: 'never' as const
			})
		).rejects.toMatchObject({ code: 'preview-unavailable' })
	})

	it('kills the task on stop and forgets it', async () => {
		const { client, requests } = scriptedClient({
			[TINYMIST_COMMAND.startPreview]: startResult
		})
		const c = controller()
		await c.start(client, 'a.typ', '/v/a.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'never' as const
		})
		await c.stop(client, 'a.typ')

		expect(requests.at(-1)?.params).toMatchObject({ command: TINYMIST_COMMAND.killPreview })
		expect(c.getSession('a.typ')).toBeNull()
		expect(c.activeCount).toBe(0)
	})

	it('forgets a task the server says is gone', async () => {
		const { client } = scriptedClient({ [TINYMIST_COMMAND.startPreview]: startResult })
		const c = controller()
		const session = await c.start(client, 'a.typ', '/v/a.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'never' as const
		})
		expect(c.vaultPathForTask(session.taskId)).toBe('a.typ')
		// The runtime re-pins after a primary task goes, so it needs to know which it was.
		expect(c.forgetTask(session.taskId)).toMatchObject({ vaultPath: 'a.typ', isPrimary: true })
		expect(c.getSession('a.typ')).toBeNull()
		expect(c.holdsCompiler()).toBe(false)
		expect(c.forgetTask(session.taskId)).toBeNull()
	})

	it('does not scroll a document that has no preview', async () => {
		const { client, requests } = scriptedClient({})
		await controller().scrollToSource(client, 'a.typ', '/v/a.typ', 3, 4)
		expect(requests).toHaveLength(0)
	})

	it('sends the cursor position for a document that has one', async () => {
		const { client, requests } = scriptedClient({
			[TINYMIST_COMMAND.startPreview]: startResult
		})
		const c = controller()
		await c.start(client, 'a.typ', '/v/a.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'never' as const
		})
		await c.scrollToSource(client, 'a.typ', '/v/a.typ', 3, 4)

		expect(requests.at(-1)?.params).toMatchObject({
			command: TINYMIST_COMMAND.scrollPreview,
			arguments: [expect.any(String), { event: 'panelScrollTo', filepath: '/v/a.typ', line: 3, character: 4 }]
		})
	})

	it('restarts the task when the theme changes, and not otherwise', async () => {
		const { client, requests } = scriptedClient({
			[TINYMIST_COMMAND.startPreview]: startResult
		})
		const c = controller()

		const light = await c.start(client, 'a.typ', '/v/a.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'never'
		})
		expect(light.invertColors).toBe('never')

		// Same strategy: the running task is reused.
		await c.start(client, 'a.typ', '/v/a.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'never'
		})
		expect(requests.filter((r) => isCommand(r, TINYMIST_COMMAND.startPreview))).toHaveLength(1)

		// Different strategy: colour inversion is fixed at task start, so the
		// old task has to be killed and a new one started.
		const dark = await c.start(client, 'a.typ', '/v/a.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'always'
		})
		expect(dark.invertColors).toBe('always')
		expect(requests.filter((r) => isCommand(r, TINYMIST_COMMAND.startPreview))).toHaveLength(2)
		expect(requests.filter((r) => isCommand(r, TINYMIST_COMMAND.killPreview))).toHaveLength(1)

		const last = requests.at(-1) as RequestMessage
		const [restartArgs] = (last.params as { arguments: string[][] }).arguments
		expect((restartArgs ?? []).join(' ')).toContain('--invert-colors always')
	})

	it('tracks whether the task has rendered anything yet', async () => {
		const { client } = scriptedClient({ [TINYMIST_COMMAND.startPreview]: startResult })
		const c = controller()
		const starting = c.start(client, 'main.typ', '/v/main.typ', options)
		// The task's first compile can report before the start command replies.
		expect(c.renderState('main.typ')).toBe('pending')
		expect(c.noteCompile('main.typ', false)).toBe(true)
		await starting

		expect(c.renderState('main.typ')).toBe('failing')
		expect(c.noteCompile('main.typ', false)).toBe(false)
		expect(c.noteCompile('main.typ', true)).toBe(true)
		expect(c.renderState('main.typ')).toBe('rendered')
		// A later failure leaves the last good render on screen.
		expect(c.noteCompile('main.typ', false)).toBe(false)
		expect(c.renderState('main.typ')).toBe('rendered')

		await c.stop(client, 'main.typ')
		expect(c.renderState('main.typ')).toBeNull()
		expect(c.noteCompile('main.typ', true)).toBe(false)
	})

	it("names the task that holds the language server's compiler", async () => {
		const c = controller()
		expect(c.primarySession()).toBeNull()
		const { client } = scriptedClient({ [TINYMIST_COMMAND.startPreview]: startResult })
		await c.start(client, 'a.typ', '/v/a.typ', options)
		const other = scriptedClient({
			[TINYMIST_COMMAND.startPreview]: { ...startResult, isPrimary: false }
		})
		await c.start(other.client, 'b.typ', '/v/b.typ', options)
		expect(c.primarySession()?.vaultPath).toBe('a.typ')
		await c.stop(client, 'a.typ')
		expect(c.primarySession()).toBeNull()
	})

	it('holds the compiler while a primary task is still starting', async () => {
		const c = controller()
		const { client } = scriptedClient({ [TINYMIST_COMMAND.startPreview]: startResult })
		const starting = c.start(client, 'a.typ', '/v/a.typ', options)
		// No session yet, but the start may already have reached Tinymist.
		expect(c.primarySession()).toBeNull()
		expect(c.holdsCompiler()).toBe(true)
		await starting
		expect(c.holdsCompiler()).toBe(true)
		await c.stop(client, 'a.typ')
		expect(c.holdsCompiler()).toBe(false)
	})

	it('lets go of the compiler when a primary task fails to start', async () => {
		const c = controller()
		const { client } = scriptedClient({ [TINYMIST_COMMAND.startPreview]: {} })
		await expect(c.start(client, 'a.typ', '/v/a.typ', options)).rejects.toThrow()
		expect(c.holdsCompiler()).toBe(false)
	})

	it('does not count a second task as holding the compiler', async () => {
		const c = controller()
		const { client } = scriptedClient({ [TINYMIST_COMMAND.startPreview]: startResult })
		await c.start(client, 'a.typ', '/v/a.typ', options)
		const other = scriptedClient({
			[TINYMIST_COMMAND.startPreview]: { ...startResult, isPrimary: false }
		})
		const starting = c.start(other.client, 'b.typ', '/v/b.typ', options)
		await c.stop(client, 'a.typ')
		expect(c.holdsCompiler()).toBe(false)
		await starting
		expect(c.holdsCompiler()).toBe(false)
	})

	it('scrolls the previewed document to a position in the file the caret is in', async () => {
		const { client, requests } = scriptedClient({
			[TINYMIST_COMMAND.startPreview]: startResult
		})
		const c = controller()
		await c.start(client, 'thesis/main.typ', '/v/thesis/main.typ', options)
		await c.scrollToSource(client, 'thesis/main.typ', '/v/thesis/chapters/intro.typ', 3, 1)
		const scroll = requests.find((request) => isCommand(request, TINYMIST_COMMAND.scrollPreview))
		expect((scroll?.params as { arguments: unknown[] } | undefined)?.arguments).toEqual([
			taskIdFor('thesis/main.typ'),
			{
				event: 'panelScrollTo',
				filepath: '/v/thesis/chapters/intro.typ',
				line: 3,
				character: 1
			}
		])
	})

	it('tolerates stopping with no client, as after a crash', async () => {
		const { client } = scriptedClient({ [TINYMIST_COMMAND.startPreview]: startResult })
		const c = controller()
		await c.start(client, 'a.typ', '/v/a.typ', {
			refreshOnType: true,
			partialRendering: true,
			invertColors: 'never' as const
		})
		await expect(c.stop(null, 'a.typ')).resolves.toBeUndefined()
		expect(c.activeCount).toBe(0)
	})
})

describe('presentStatus', () => {
	const clean = { errors: 0, warnings: 0, total: 0 }
	const count = { words: 61, chars: 407, spaces: 60, cjkChars: 0 }

	it('shows the server state before anything else', () => {
		expect(
			presentStatus({
				serverState: 'crashed',
				compilePhase: 'success',
				diagnostics: clean,
				hasActiveDocument: true,
				wordCount: null
			})
		).toMatchObject({ text: 'Typst: disconnected', modifier: 'error' })
	})

	it('shows compiling while a compile is in flight', () => {
		expect(
			presentStatus({
				serverState: 'ready',
				compilePhase: 'compiling',
				diagnostics: clean,
				hasActiveDocument: true,
				wordCount: null
			})
		).toMatchObject({ text: 'Typst: compiling', modifier: 'busy' })
	})

	it('counts errors and warnings in words', () => {
		expect(
			presentStatus({
				serverState: 'ready',
				compilePhase: 'error',
				diagnostics: { errors: 1, warnings: 2, total: 3 },
				hasActiveDocument: true,
				wordCount: null
			}).text
		).toBe('Typst: 1 error, 2 warnings')
	})

	it('does not say ready when the document fails on an error in another file', () => {
		// A chapter compiled through its main document can be clean itself.
		expect(
			presentStatus({
				serverState: 'ready',
				compilePhase: 'error',
				diagnostics: clean,
				hasActiveDocument: true,
				wordCount: null
			})
		).toMatchObject({ text: 'Typst: does not compile', modifier: 'error' })
	})

	it('says ready when the document is clean', () => {
		expect(
			presentStatus({
				serverState: 'ready',
				compilePhase: 'success',
				diagnostics: clean,
				hasActiveDocument: true,
				wordCount: null
			})
		).toMatchObject({ text: 'Typst: ready', modifier: 'ok' })
	})

	it('shows the word count of the active document', () => {
		expect(
			presentStatus({
				serverState: 'ready',
				compilePhase: 'success',
				diagnostics: clean,
				hasActiveDocument: true,
				wordCount: count
			}).wordCount
		).toBe('61 words · 407 chars · 60 spaces · 0 CJK chars')
	})

	it('keeps the last word count while compiling or failing', () => {
		for (const compilePhase of ['compiling', 'error'] as const) {
			expect(
				presentStatus({
					serverState: 'ready',
					compilePhase,
					diagnostics: { errors: 1, warnings: 0, total: 1 },
					hasActiveDocument: true,
					wordCount: count
				}).wordCount
			).toBe('61 words · 407 chars · 60 spaces · 0 CJK chars')
		}
	})

	it('shows no word count without an active document, a count, or a running server', () => {
		const base = { compilePhase: 'success', diagnostics: clean } as const
		expect(
			presentStatus({
				...base,
				serverState: 'ready',
				hasActiveDocument: false,
				wordCount: count
			}).wordCount
		).toBe('')
		expect(
			presentStatus({
				...base,
				serverState: 'ready',
				hasActiveDocument: true,
				wordCount: null
			}).wordCount
		).toBe('')
		expect(
			presentStatus({
				...base,
				serverState: 'crashed',
				hasActiveDocument: true,
				wordCount: count
			}).wordCount
		).toBe('')
	})
})

describe('describeWordCount', () => {
	it('uses the singular for one', () => {
		expect(describeWordCount({ words: 1, chars: 1, spaces: 1, cjkChars: 1 })).toBe('1 word · 1 char · 1 space · 1 CJK char')
	})

	it('groups thousands', () => {
		expect(describeWordCount({ words: 12345, chars: 67890, spaces: 1000, cjkChars: 0 })).toBe(
			'12,345 words · 67,890 chars · 1,000 spaces · 0 CJK chars'
		)
	})
})

describe('snippet and hover conversion', () => {
	it('renders snippet placeholders as plain text', () => {
		expect(stripSnippetPlaceholders('figure(${1:body})$0')).toBe('figure(body)')
		expect(stripSnippetPlaceholders('text(${1|a,b|})')).toBe('text(a)')
		expect(stripSnippetPlaceholders('cost: \\$5')).toBe('cost: $5')
	})

	it('flattens the several shapes hover contents can take', () => {
		expect(hoverText({ contents: 'plain' })).toBe('plain')
		expect(hoverText({ contents: { kind: 'markdown', value: 'md' } })).toBe('md')
		expect(hoverText({ contents: ['a', { kind: 'markdown', value: 'b' }] })).toBe('a\nb')
		expect(hoverText(null)).toBe('')
	})
})

describe('prepareHover', () => {
	const file = 'file:///vault/project/assets/diagram.svg'
	const encoded = encodeURIComponent(JSON.stringify([file]))
	// A path hover, as Tinymist 0.15.8 writes it.
	const pathHover = `A \`Image\` file.\n\n---\n\n[Open in Tab](command:tinymist.openInternal?${encoded}) | [Open Externally](command:tinymist.openExternal?${encoded})`

	it('turns the command links of a path hover into the file to open', () => {
		expect(prepareHover(pathHover)).toEqual({ markdown: 'A `Image` file.', linkedFile: file })
	})

	it('leaves ordinary links and rules alone', () => {
		const docs =
			'```typc\nlet image(source: [image]);\n```\n\n---\n\nA raster or vector graphic.\n\n---\n\n[Open docs](https://typst.app/docs/reference/visualize/image/)'
		expect(prepareHover(docs)).toEqual({ markdown: docs, linkedFile: null })
	})

	it('keeps only the label of a command link it does not know', () => {
		expect(prepareHover('See [the outline](command:tinymist.showOutline?%5B%5D) for more.')).toEqual({
			markdown: 'See the outline for more.',
			linkedFile: null
		})
	})

	it('offers no file when the arguments are not a file URI', () => {
		expect(prepareHover('A file.\n\n[Open in Tab](command:tinymist.openInternal?%5B42%5D)').linkedFile).toBeNull()
		expect(prepareHover('A file.\n\n[Open in Tab](command:tinymist.openInternal?%ZZ)').linkedFile).toBeNull()
	})
})

describe('shouldRetargetPreview', () => {
	const following = { vaultPath: 'a.typ', pinned: false }

	it('re-points a following preview at the document being edited', () => {
		expect(shouldRetargetPreview(following, 'b.typ', false)).toBe(true)
	})

	it('leaves a pinned preview alone', () => {
		expect(shouldRetargetPreview({ vaultPath: 'a.typ', pinned: true }, 'b.typ', false)).toBe(false)
	})

	it('does nothing when the preview already shows that document', () => {
		expect(shouldRetargetPreview(following, 'a.typ', false)).toBe(false)
	})

	it('fills an idle preview rather than leaving it empty', () => {
		expect(shouldRetargetPreview({ vaultPath: null, pinned: false }, 'a.typ', false)).toBe(true)
	})

	// A leaf restored from a workspace saved before pinning existed, and one
	// Obsidian has deferred, both arrive without a stored choice.
	it('falls back to the setting when the leaf has no stored choice', () => {
		expect(shouldRetargetPreview({ vaultPath: 'a.typ' }, 'b.typ', false)).toBe(true)
		expect(shouldRetargetPreview({ vaultPath: 'a.typ' }, 'b.typ', true)).toBe(false)
		expect(shouldRetargetPreview(undefined, 'b.typ', false)).toBe(true)
		expect(shouldRetargetPreview(undefined, 'b.typ', true)).toBe(false)
	})
})

describe('previewReconnect', () => {
	it("points the frame at the new task's websocket, in the shape Tinymist's frontend expects", () => {
		expect(previewReconnect('http://127.0.0.1:4100', 'http://127.0.0.1:4200/').message).toEqual({
			type: 'reconnect',
			url: 'ws://127.0.0.1:4200/',
			mode: 'Doc',
			isContentPreview: false
		})
	})

	it('posts only to the origin the page was loaded from', () => {
		expect(previewReconnect('http://127.0.0.1:4100', 'http://127.0.0.1:4200/').targetOrigin).toBe('http://127.0.0.1:4100')
	})

	it('keeps the first origin through repeated reconnects', () => {
		// The page is never reloaded, so a second theme change still posts to it.
		const first = previewReconnect('http://127.0.0.1:4100', 'http://127.0.0.1:4200/')
		const second = previewReconnect('http://127.0.0.1:4100', 'http://127.0.0.1:4300/')
		expect(second.targetOrigin).toBe(first.targetOrigin)
		expect(second.message['url']).toBe('ws://127.0.0.1:4300/')
	})

	it('uses a secure websocket for a secure page', () => {
		expect(previewReconnect('https://127.0.0.1:4100', 'https://127.0.0.1:4200/').message['url']).toBe('wss://127.0.0.1:4200/')
	})
})
