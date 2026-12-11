import { MarkdownView, type App, type Plugin, type TFile, type WorkspaceLeaf } from 'obsidian'
import { describe, expect, it, vi } from 'vite-plus/test'

import { intendedPath, reopenOutsideMarkdown, restoreTypedExtension } from '../../src/plugin/new-file'
import { TypstRuntime } from '../../src/plugin/runtime'

/**
 * Typing `paper.typ` into Obsidian's quick switcher creates `paper.typ.md`:
 * only core Canvas and Bases can register an extension for it to keep, and
 * not through the plugin API. The plugin renames the file once it exists.
 */
const owned = new Set(['typ', 'bib', 'yml', 'yaml', 'toml'])
const owns = (extension: string) => owned.has(extension)

describe('intendedPath', () => {
	it('drops the Markdown extension from a name typed with an owned one', () => {
		expect(intendedPath('paper.typ.md', owns)).toBe('paper.typ')
		expect(intendedPath('papers/refs.bib.md', owns)).toBe('papers/refs.bib')
		expect(intendedPath('refs.yml.md', owns)).toBe('refs.yml')
		expect(intendedPath('data.yaml.md', owns)).toBe('data.yaml')
		expect(intendedPath('typst.toml.md', owns)).toBe('typst.toml')
	})

	it('leaves an extension the plugin does not own as Markdown', () => {
		// With "Open YAML and TOML files" off, or another plugin holding `.bib`,
		// the file would land somewhere this plugin cannot open it.
		expect(intendedPath('refs.yml.md', (extension) => extension === 'typ')).toBeNull()
		expect(intendedPath('notes.txt.md', owns)).toBeNull()
	})

	it('leaves an ordinary note alone', () => {
		expect(intendedPath('paper.md', owns)).toBeNull()
		expect(intendedPath('paper.typ', owns)).toBeNull()
		expect(intendedPath('typ.md', owns)).toBeNull()
	})

	it('never makes a dotfile out of a bare extension', () => {
		expect(intendedPath('.typ.md', owns)).toBeNull()
		expect(intendedPath('papers/.typ.md', owns)).toBeNull()
	})

	it('matches the extension exactly, as Obsidian looks it up', () => {
		expect(intendedPath('paper.TYP.md', owns)).toBeNull()
	})

	it('keeps dots elsewhere in the name', () => {
		expect(intendedPath('v1.2/draft.v3.typ.md', owns)).toBe('v1.2/draft.v3.typ')
	})
})

function markdownLeafShowing(file: unknown) {
	const view = Object.assign(new MarkdownView({} as WorkspaceLeaf), { file })
	return { view, openFile: vi.fn() }
}

function appWith(options: { taken?: string[]; leaves?: { view: unknown; openFile: unknown }[] } = {}) {
	const taken = new Set(options.taken ?? [])
	const renameFile = vi.fn(async (file: { path: string; extension: string }, path: string) => {
		file.path = path
		file.extension = path.slice(path.lastIndexOf('.') + 1)
	})
	const app = {
		vault: { getAbstractFileByPath: (path: string) => (taken.has(path) ? {} : null) },
		fileManager: { renameFile },
		workspace: {
			iterateAllLeaves: (callback: (leaf: WorkspaceLeaf) => void) => {
				for (const leaf of options.leaves ?? []) {
					callback(leaf as unknown as WorkspaceLeaf)
				}
			}
		}
	} as unknown as App
	return { app, renameFile }
}

const newFile = (path: string, size = 0) =>
	({
		path,
		extension: path.slice(path.lastIndexOf('.') + 1),
		stat: { size }
	}) as unknown as TFile

describe('restoreTypedExtension', () => {
	it('renames the new file and reopens it out of the Markdown editor', async () => {
		const file = newFile('papers/paper.typ.md')
		const leaf = markdownLeafShowing(file)
		const { app, renameFile } = appWith({ leaves: [leaf] })

		await expect(restoreTypedExtension(app, file, owns)).resolves.toBe(true)

		expect(renameFile).toHaveBeenCalledExactlyOnceWith(file, 'papers/paper.typ')
		expect(leaf.openFile).toHaveBeenCalledExactlyOnceWith(file)
	})

	it('leaves a note with content alone', async () => {
		// Created by sync or by hand, not by the quick switcher.
		const { app, renameFile } = appWith()
		await expect(restoreTypedExtension(app, newFile('paper.typ.md', 12), owns)).resolves.toBe(false)
		expect(renameFile).not.toHaveBeenCalled()
	})

	it('does not overwrite a file that already has the name', async () => {
		const { app, renameFile } = appWith({ taken: ['paper.typ'] })
		await expect(restoreTypedExtension(app, newFile('paper.typ.md'), owns)).resolves.toBe(false)
		expect(renameFile).not.toHaveBeenCalled()
	})

	it('leaves a new Markdown note alone', async () => {
		const { app, renameFile } = appWith()
		await expect(restoreTypedExtension(app, newFile('Untitled.md'), owns)).resolves.toBe(false)
		expect(renameFile).not.toHaveBeenCalled()
	})
})

describe('reopenOutsideMarkdown', () => {
	it('reopens only Markdown views showing the file', async () => {
		const file = newFile('paper.typ')
		const markdown = markdownLeafShowing(file)
		const other = markdownLeafShowing(newFile('other.md'))
		// Any view that is not Markdown, such as this plugin's own editor.
		const typst = { view: { file }, openFile: vi.fn() }
		const { app } = appWith({ leaves: [markdown, other, typst] })

		await reopenOutsideMarkdown(app, file)

		expect(markdown.openFile).toHaveBeenCalledOnce()
		expect(other.openFile).not.toHaveBeenCalled()
		expect(typst.openFile).not.toHaveBeenCalled()
	})

	it('does nothing while the rename has not landed yet', async () => {
		const file = newFile('paper.typ.md')
		const markdown = markdownLeafShowing(file)
		const { app } = appWith({ leaves: [markdown] })

		await reopenOutsideMarkdown(app, file)

		expect(markdown.openFile).not.toHaveBeenCalled()
	})
})

describe('listening for new files', () => {
	it('starts only once the layout is ready, so loading the vault renames nothing', () => {
		let layoutReady: (() => void) | undefined
		const vaultOn = vi.fn()
		const app = {
			vault: { on: vaultOn },
			workspace: {
				on: vi.fn(),
				onLayoutReady: (callback: () => void) => {
					layoutReady = callback
				}
			}
		} as unknown as App
		const runtime = new TypstRuntime(app, {
			registerEvent: vi.fn(),
			registerDomEvent: vi.fn()
		} as unknown as Plugin)

		;(runtime as unknown as { registerWorkspaceEvents(): void }).registerWorkspaceEvents()
		const subscribed = () => vaultOn.mock.calls.map(([name]) => name as string)
		expect(subscribed()).not.toContain('create')

		layoutReady?.()
		expect(subscribed()).toContain('create')
	})
})
