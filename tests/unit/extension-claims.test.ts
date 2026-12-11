import type { App, Plugin } from 'obsidian'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { ExtensionClaims, describeConflicts } from '../../src/plugin/extension-claims'
import { TypstRuntime } from '../../src/plugin/runtime'
import { Notice } from '../helpers/obsidian-stub'

/**
 * A bibliography is a secondary feature, and another plugin may already open
 * `.bib` files. Obsidian throws on a second claim; that must cost this plugin
 * the `.bib` editor, not its whole load.
 */
describe('claiming a contested extension', () => {
	function runtimeWith(registerExtensions: (extensions: string[], viewType: string) => void) {
		const plugin = { registerExtensions } as unknown as Plugin
		const runtime = new TypstRuntime({} as App, plugin)
		const claim = (extension: string) =>
			(runtime as unknown as { claimExtension(e: string, v: string): void }).claimExtension(extension, 'typst-bibliography')
		return { runtime, claim }
	}

	it('owns the extension when the claim succeeds', () => {
		const register = vi.fn()
		const { runtime, claim } = runtimeWith(register)
		claim('bib')
		expect(register).toHaveBeenCalledWith(['bib'], 'typst-bibliography')
		expect(runtime.ownsExtension('bib')).toBe(true)
	})

	it('survives another plugin having it first', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => undefined)
		const { runtime, claim } = runtimeWith(() => {
			throw new Error('Attempting to register an existing file extension')
		})
		expect(() => claim('bib')).not.toThrow()
		expect(runtime.ownsExtension('bib')).toBe(false)
	})

	it('claims each data extension independently', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => undefined)
		const { runtime } = runtimeWith(([extension]) => {
			if (extension === 'yaml') {
				throw new Error('Attempting to register an existing file extension')
			}
		})
		;(runtime as unknown as { claimDataFiles(): void }).claimDataFiles()
		expect(runtime.ownsExtension('yml')).toBe(true)
		expect(runtime.ownsExtension('yaml')).toBe(false)
		expect(runtime.ownsExtension('toml')).toBe(true)
	})

	it('does not claim a data extension twice when the setting is toggled again', () => {
		const register = vi.fn()
		const { runtime } = runtimeWith(register)
		const claimAll = () => (runtime as unknown as { claimDataFiles(): void }).claimDataFiles()
		claimAll()
		claimAll()
		expect(register).toHaveBeenCalledTimes(3)
	})
})

/** What Obsidian's `ViewRegistry` throws for an extension another plugin holds. */
function takenBy(...taken: string[]) {
	const held = new Set(taken)
	return vi.fn(([extension]: string[], _viewType: string) => {
		if (extension !== undefined && held.has(extension)) {
			throw new Error(`Attempting to register an existing file extension "${extension}"`)
		}
	})
}

describe('ExtensionClaims', () => {
	it('reports a conflict the first time only, so a retry does not announce it again', () => {
		const claims = new ExtensionClaims(takenBy('typ'))
		const first = claims.claim('typ', 'typst-source')
		expect(first.outcome).toBe('contested')
		expect(first.reason).toContain('existing file extension "typ"')
		expect(claims.claim('typ', 'typst-source').outcome).toBe('still-contested')
		expect(claims.owns('typ')).toBe(false)
		expect(claims.contestedExtensions()).toEqual(['typ'])
	})

	it('claims an extension once the other plugin lets go of it', () => {
		const register = takenBy('typ')
		const claims = new ExtensionClaims(register)
		claims.claim('typ', 'typst-source')
		register.mockImplementation(() => undefined)
		expect(claims.claim('typ', 'typst-source').outcome).toBe('claimed')
		expect(claims.owns('typ')).toBe(true)
		expect(claims.contestedExtensions()).toEqual([])
	})

	it('never registers an extension it already owns, which Obsidian would refuse', () => {
		const register = vi.fn()
		const claims = new ExtensionClaims(register)
		claims.claim('bib', 'typst-data-file')
		expect(claims.claim('bib', 'typst-data-file').outcome).toBe('claimed')
		expect(register).toHaveBeenCalledTimes(1)
	})

	it('announces a forgotten conflict again, as a new change', () => {
		const claims = new ExtensionClaims(takenBy('yml'))
		claims.claim('yml', 'typst-data-file')
		claims.forget(['yml', 'yaml', 'toml'])
		expect(claims.contestedExtensions()).toEqual([])
		expect(claims.claim('yml', 'typst-data-file').outcome).toBe('contested')
	})
})

describe('describeConflicts', () => {
	it('says nothing when there is no conflict', () => {
		expect(describeConflicts([])).toEqual([])
	})

	it('names .typ and points at the other plugin, since no setting here can help', () => {
		const [paragraph, ...rest] = describeConflicts(['typ'])
		expect(rest).toEqual([])
		expect(paragraph).toContain('.typ')
		expect(paragraph).toContain('Disable the other plugin')
		expect(paragraph).not.toContain('Open YAML and TOML files')
	})

	it('offers the setting for data files, and names each one', () => {
		const [paragraph] = describeConflicts(['yml', 'yaml', 'toml'])
		expect(paragraph).toContain('.yml, .yaml, and .toml files')
		expect(paragraph).toContain('turn off Open YAML and TOML files')
		expect(describeConflicts(['yaml'])[0]).toContain('.yaml files')
		expect(describeConflicts(['yml', 'toml'])[0]).toContain('.yml and .toml files')
	})

	it('gives one paragraph per kind of file', () => {
		const paragraphs = describeConflicts(['bib', 'typ', 'toml'])
		expect(paragraphs).toHaveLength(3)
		expect(paragraphs[0]).toContain('.typ')
		expect(paragraphs[1]).toContain('.bib')
		expect(paragraphs[2]).toContain('.toml')
	})
})

/**
 * `.typ` used to be claimed unguarded, so a second Typst plugin loaded first
 * made Obsidian throw out of `onload` and show only "Failed to load plugin".
 */
describe('a runtime that loses an extension', () => {
	function runtimeWith(register: (extensions: string[], viewType: string) => void) {
		const plugin = {
			registerExtensions: register,
			registerView: vi.fn(),
			saveData: vi.fn(async () => undefined)
		} as unknown as Plugin
		const runtime = new TypstRuntime({} as App, plugin)
		const internals = runtime as unknown as {
			session: object | null
			claimExtension(extension: string, viewType: string): void
			claimDataFiles(): void
			registerViews(): void
			announceConflicts(): void
		}
		// Only checked for presence: it marks a platform the plugin can serve.
		internals.session = {}
		return { runtime, internals }
	}

	beforeEach(() => {
		vi.spyOn(console, 'warn').mockImplementation(() => undefined)
		Notice.shown.length = 0
	})

	it('survives losing .typ, and says so in one notice with the other conflicts', () => {
		const { runtime, internals } = runtimeWith(takenBy('typ', 'yml'))
		expect(() => internals.registerViews()).not.toThrow()
		internals.announceConflicts()

		expect(runtime.ownsExtension('typ')).toBe(false)
		expect(runtime.ownsExtension('bib')).toBe(true)
		expect(runtime.ownsExtension('yaml')).toBe(true)
		expect(runtime.getContestedExtensions()).toEqual(['typ', 'yml'])
		expect(Notice.shown).toHaveLength(1)
		expect(Notice.shown[0]).toContain('.typ')
		expect(Notice.shown[0]).toContain('.yml')
	})

	it('does not repeat the notice when an unrelated setting changes', async () => {
		const { runtime, internals } = runtimeWith(takenBy('toml'))
		internals.claimDataFiles()
		internals.announceConflicts()
		await runtime.updateSettings({ exportOverwrite: true })
		await runtime.updateSettings({ exportOverwrite: false })
		expect(Notice.shown).toHaveLength(1)
	})

	it('announces again after the data files setting is turned off and on', async () => {
		const { runtime, internals } = runtimeWith(takenBy('toml'))
		internals.claimDataFiles()
		internals.announceConflicts()

		await runtime.updateSettings({ openDataFiles: false })
		expect(runtime.getContestedExtensions()).toEqual([])

		await runtime.updateSettings({ openDataFiles: true })
		expect(runtime.getContestedExtensions()).toEqual(['toml'])
		expect(Notice.shown).toHaveLength(2)
	})

	it('takes the extension on retry once the other plugin is disabled, without a notice', () => {
		const register = takenBy('typ')
		const { runtime, internals } = runtimeWith(register)
		internals.claimExtension('typ', 'typst-source')
		internals.announceConflicts()

		runtime.retryContestedExtensions()
		expect(runtime.ownsExtension('typ')).toBe(false)

		register.mockImplementation(() => undefined)
		runtime.retryContestedExtensions()
		expect(runtime.ownsExtension('typ')).toBe(true)
		expect(runtime.getContestedExtensions()).toEqual([])
		expect(register).toHaveBeenLastCalledWith(['typ'], 'typst-source')
		expect(Notice.shown).toHaveLength(1)
	})
})
