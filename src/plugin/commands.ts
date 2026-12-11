import { Notice, type Plugin } from 'obsidian'

import { TypstEditorView } from '../editor/typst-editor-view'
import { BIBLATEX_EXTENSION, HAYAGRIVA_EXTENSIONS } from './constants'
import type { TypstRuntime } from './runtime'

/**
 * User-facing commands.
 *
 * IDs are stable and deliberately unprefixed: Obsidian already prefixes them
 * with the plugin id, so adding it here would produce `tinymist:tinymist-…`.
 * None of them declare a default hotkey, which would collide with whatever the
 * user has already bound.
 *
 * Commands that need an open Typst document use `checkCallback`, so they are
 * hidden in the palette rather than failing when the document is not there.
 */
export function registerCommands(plugin: Plugin, runtime: TypstRuntime): void {
	const withActiveDocument =
		(run: (view: TypstEditorView, vaultPath: string) => void | Promise<void>) =>
		(checking: boolean): boolean => {
			const view = runtime.activeEditor()
			const vaultPath = view?.vaultPath
			if (!view || !vaultPath) {
				return false
			}
			if (!checking) {
				void run(view, vaultPath)
			}
			return true
		}

	plugin.addCommand({
		id: 'open-preview',
		name: 'Open preview',
		checkCallback: withActiveDocument((_view, vaultPath) => runtime.openPreview(vaultPath))
	})

	plugin.addCommand({
		id: 'toggle-preview',
		name: 'Toggle preview',
		checkCallback: withActiveDocument((_view, vaultPath) => runtime.togglePreview(vaultPath))
	})

	// The preview replaces the editor in its own tab rather than splitting it,
	// which is the only way it fits on a narrow window.
	plugin.addCommand({
		id: 'open-preview-here',
		name: 'Open preview in this tab',
		checkCallback: withActiveDocument((_view, vaultPath) => runtime.openPreview(vaultPath, 'here'))
	})

	// Keys pressed in the preview's frame never reach Obsidian, so moving the
	// focus there is left to the reader rather than done on every tab switch:
	// by clicking the preview's tab (see `TypstRuntime.onTabHeaderClick`) or,
	// from the keyboard, with this command.
	plugin.addCommand({
		id: 'focus-preview',
		name: 'Focus preview',
		checkCallback: (checking) => {
			const preview = runtime.previewToFocus()
			if (!preview) {
				return false
			}
			if (!checking) {
				void runtime.focusPreview(preview)
			}
			return true
		}
	})

	plugin.addCommand({
		id: 'export-pdf',
		name: 'Export PDF',
		checkCallback: withActiveDocument((_view, vaultPath) => runtime.exportPdf(vaultPath))
	})

	plugin.addCommand({
		id: 'format-document',
		name: 'Format document',
		checkCallback: withActiveDocument((view) => runtime.formatDocument(view))
	})

	// What Mod-click and Mod-Shift-click on a path do, from the keyboard.
	// Offered only while the cursor is in a string, where every path is.
	plugin.addCommand({
		id: 'open-linked-file',
		name: 'Open linked file',
		checkCallback: (checking) => runtime.activeEditor()?.followLinkAtCursor('here', checking) ?? false
	})

	plugin.addCommand({
		id: 'open-linked-file-in-new-tab',
		name: 'Open linked file in new tab',
		checkCallback: (checking) => runtime.activeEditor()?.followLinkAtCursor('tab', checking) ?? false
	})

	plugin.addCommand({
		id: 'show-project',
		name: 'Show project root',
		checkCallback: withActiveDocument(async (_view, vaultPath) => {
			new Notice(await runtime.describeProjectFor(vaultPath))
		})
	})

	// Unconditional, like Obsidian's own "Show outline": the view says when
	// there is no Typst document to outline, and follows the next one opened.
	plugin.addCommand({
		id: 'show-outline',
		name: 'Show document outline',
		callback: () => {
			void runtime.openOutline()
		}
	})

	// Deliberately unconditional: the point of this command is to make a Typst
	// file when there is not one open yet.
	plugin.addCommand({
		id: 'create-file',
		name: 'Create new Typst file',
		callback: () => {
			void runtime.createFileInDefaultFolder()
		}
	})

	// Offered only while `.bib` files open here; when another plugin has them,
	// a new one would open somewhere this plugin cannot see it.
	plugin.addCommand({
		id: 'create-bibliography',
		name: 'Create new BibLaTeX file',
		checkCallback: (checking) => {
			if (!runtime.ownsExtension(BIBLATEX_EXTENSION)) {
				return false
			}
			if (!checking) {
				void runtime.createFileInDefaultFolder(BIBLATEX_EXTENSION)
			}
			return true
		}
	})

	plugin.addCommand({
		id: 'create-hayagriva',
		name: 'Create new Hayagriva file',
		checkCallback: (checking) => {
			const extension = HAYAGRIVA_EXTENSIONS[0]
			if (!runtime.ownsExtension(extension)) {
				return false
			}
			if (!checking) {
				void runtime.createFileInDefaultFolder(extension)
			}
			return true
		}
	})

	plugin.addCommand({
		id: 'restart-server',
		name: 'Restart language server',
		callback: () => {
			void runtime.restartServer()
		}
	})
}
