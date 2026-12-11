import type { App, Plugin, WorkspaceLeaf } from 'obsidian'
import { describe, expect, it, vi } from 'vite-plus/test'

import { TypstEditorView } from '../../src/editor/typst-editor-view'
import { registerCommands } from '../../src/plugin/commands'
import { TypstRuntime } from '../../src/plugin/runtime'
import { TYPST_PREVIEW_VIEW_TYPE, TypstPreviewView, type TypstPreviewHost } from '../../src/preview/typst-preview-view'

/**
 * Keys pressed in the preview reach Tinymist's frontend only once its frame has
 * focus, and Obsidian cannot hand them over any other way. **Focus preview**
 * is how the reader gets there, so it has to find the right preview, and must
 * not offer itself when there is no rendered document to receive the keys.
 */
describe('Focus preview', () => {
	function preview(vaultPath: string, rendered: boolean) {
		const leaf = {} as WorkspaceLeaf
		const view = new TypstPreviewView(leaf, {
			previewStartsPinned: () => false
		} as unknown as TypstPreviewHost)
		// The stub's ItemView does not keep its leaf, as Obsidian's does.
		;(view as { leaf: WorkspaceLeaf }).leaf = leaf
		leaf.view = view
		const frame = { focus: vi.fn() }
		const internals = view as unknown as { vaultPath: string; frame: typeof frame | null }
		internals.vaultPath = vaultPath
		internals.frame = rendered ? frame : null
		return { view, leaf, frame }
	}

	function runtimeWith(options: { activePreview?: TypstPreviewView; activeEditorPath?: string; previews?: TypstPreviewView[] }) {
		const calls: string[] = []
		const editor = options.activeEditorPath === undefined ? null : { vaultPath: options.activeEditorPath }
		const app = {
			workspace: {
				getActiveViewOfType: (type: unknown) => {
					if (type === TypstPreviewView) return options.activePreview ?? null
					if (type === TypstEditorView) return editor
					return null
				},
				getLeavesOfType: (type: string) =>
					type === TYPST_PREVIEW_VIEW_TYPE ? (options.previews ?? []).map((view) => view.leaf) : [],
				revealLeaf: vi.fn(async () => {
					calls.push('reveal')
				})
			}
		}
		const plugin = { registerExtensions: vi.fn() } as unknown as Plugin
		const runtime = new TypstRuntime(app as unknown as App, plugin)
		return { runtime, app, calls }
	}

	it('focuses the active preview', () => {
		const shown = preview('long.typ', true)
		const { runtime } = runtimeWith({ activePreview: shown.view, previews: [shown.view] })
		expect(runtime.previewToFocus()).toBe(shown.view)
	})

	it('from the editor, focuses the preview of the document being edited', () => {
		const other = preview('basic.typ', true)
		const own = preview('long.typ', true)
		const { runtime } = runtimeWith({
			activeEditorPath: 'long.typ',
			previews: [other.view, own.view]
		})
		expect(runtime.previewToFocus()).toBe(own.view)
	})

	it('is not offered from an editor whose document has no preview', () => {
		const other = preview('basic.typ', true)
		const { runtime } = runtimeWith({ activeEditorPath: 'long.typ', previews: [other.view] })
		expect(runtime.previewToFocus()).toBeNull()
	})

	it('is not offered when the preview shows a message rather than a document', () => {
		const message = preview('errors.typ', false)
		const { runtime } = runtimeWith({ activePreview: message.view, previews: [message.view] })
		expect(runtime.previewToFocus()).toBeNull()

		const fromEditor = runtimeWith({
			activeEditorPath: 'errors.typ',
			previews: [message.view]
		})
		expect(fromEditor.runtime.previewToFocus()).toBeNull()
	})

	it('is not offered with neither a preview nor a Typst editor active', () => {
		const shown = preview('long.typ', true)
		const { runtime } = runtimeWith({ previews: [shown.view] })
		expect(runtime.previewToFocus()).toBeNull()
	})

	it('reveals the leaf before focusing the frame, since activating it afterwards would take the focus back', async () => {
		const shown = preview('long.typ', true)
		const { runtime, app, calls } = runtimeWith({
			activeEditorPath: 'long.typ',
			previews: [shown.view]
		})
		shown.frame.focus.mockImplementation(() => calls.push('focus'))

		await runtime.focusPreview(shown.view)

		expect(app.workspace.revealLeaf).toHaveBeenCalledWith(shown.leaf)
		expect(calls).toEqual(['reveal', 'focus'])
	})

	it('is a palette command that is hidden, not failing, when there is nothing to focus', () => {
		const shown = preview('long.typ', true)
		type Command = { id: string; checkCallback?: (checking: boolean) => boolean }
		const commands = new Map<string, Command>()
		const plugin = {
			addCommand: (command: Command) => commands.set(command.id, command)
		} as unknown as Plugin

		const withPreview = runtimeWith({ activeEditorPath: 'long.typ', previews: [shown.view] })
		const focus = vi.spyOn(withPreview.runtime, 'focusPreview').mockResolvedValue()
		registerCommands(plugin, withPreview.runtime)
		const command = commands.get('focus-preview')
		expect(command?.checkCallback?.(true)).toBe(true)
		expect(focus).not.toHaveBeenCalled()
		expect(command?.checkCallback?.(false)).toBe(true)
		expect(focus).toHaveBeenCalledWith(shown.view)

		const without = runtimeWith({ activeEditorPath: 'long.typ' })
		registerCommands(plugin, without.runtime)
		expect(commands.get('focus-preview')?.checkCallback?.(true)).toBe(false)
	})
})
