import { BIBLATEX_EXTENSION, DATA_EXTENSIONS, TYPST_EXTENSION } from './constants'

/** What happened when the plugin asked Obsidian for an extension. */
export type ClaimOutcome =
	/** This plugin opens the extension, now or from an earlier claim. */
	| 'claimed'
	/** Another plugin has it, and this is the first time that was seen. */
	| 'contested'
	/** Another plugin still has it; the user has already been told. */
	| 'still-contested'

/**
 * Which file extensions this plugin opens, and which another plugin got first.
 *
 * Obsidian keeps a single view type per extension. Its `registerExtensions`
 * throws `Attempting to register an existing file extension "typ"` when any
 * of the extensions is already taken, and checks them all before writing any,
 * so nothing is half-claimed (read from `ViewRegistry` in Obsidian 1.15.1).
 * The first plugin to load keeps the extension and every later one fails.
 *
 * The public API has no way to ask who holds an extension, so the throw is
 * the signal: it is the only reason that call throws. Asking first through
 * `app.viewRegistry` would also name the other plugin's view type, but that
 * object is undocumented and a view type is not something a user can act on.
 */
export class ExtensionClaims {
	private readonly claimed = new Set<string>()
	/** Kept until the extension is claimed or no longer wanted, so a retry does not announce it twice. */
	private readonly contested = new Set<string>()

	constructor(private readonly register: (extensions: string[], viewType: string) => void) {}

	/**
	 * Claims one extension on its own, so losing one keeps the others.
	 *
	 * Safe to call again: an owned extension is not registered twice, which
	 * Obsidian would refuse, and a contested one is simply tried again.
	 */
	claim(extension: string, viewType: string): { outcome: ClaimOutcome; reason?: string } {
		if (this.claimed.has(extension)) {
			return { outcome: 'claimed' }
		}
		try {
			this.register([extension], viewType)
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error)
			if (this.contested.has(extension)) {
				return { outcome: 'still-contested', reason }
			}
			this.contested.add(extension)
			return { outcome: 'contested', reason }
		}
		this.claimed.add(extension)
		this.contested.delete(extension)
		return { outcome: 'claimed' }
	}

	/** True when files with this extension open in one of this plugin's views. */
	owns(extension: string): boolean {
		return this.claimed.has(extension)
	}

	/**
	 * Stops reporting a conflict over extensions the plugin no longer wants,
	 * after the setting that claimed them is turned off. Turning it back on
	 * then counts as a new change, and announces the conflict again.
	 */
	forget(extensions: readonly string[]): void {
		for (const extension of extensions) {
			this.contested.delete(extension)
		}
	}

	/** Extensions another plugin holds and this one still wants, in claim order. */
	contestedExtensions(): string[] {
		return [...this.contested]
	}
}

/**
 * Explains a conflict over these extensions and what to do about it, one
 * paragraph per kind of file, for a notice and the settings tab. Empty when
 * there is nothing to explain.
 *
 * The advice differs by extension because the fix does. `.typ` is the whole
 * plugin, so the only fix is the other plugin. `.bib` has no setting here.
 * The data extensions have one, and turning it off is often the right answer,
 * since a plugin that edits YAML has a better claim to `.yml` than this one.
 */
export function describeConflicts(extensions: readonly string[]): string[] {
	const typst = extensions.filter((extension) => extension === TYPST_EXTENSION)
	const bibliography = extensions.filter((extension) => extension === BIBLATEX_EXTENSION)
	const data = extensions.filter((extension) => (DATA_EXTENSIONS as readonly string[]).includes(extension))

	const paragraphs: string[] = []
	if (typst.length > 0) {
		paragraphs.push(
			'Another plugin already opens .typ files, so Tinymist cannot edit or preview them. ' +
				'Disable the other plugin under Community plugins, then choose Try again in the Tinymist settings, or restart Obsidian.'
		)
	}
	if (bibliography.length > 0) {
		paragraphs.push(
			'Another plugin already opens .bib files, so they open there instead. Typst still reads them. ' +
				'To edit them in Tinymist, disable that plugin.'
		)
	}
	if (data.length > 0) {
		paragraphs.push(
			`Another plugin already opens ${listExtensions(data)} files, so they open there instead. Typst still reads them. ` +
				'To edit them in Tinymist, disable that plugin; to leave them to it, turn off Open YAML and TOML files in the Tinymist settings.'
		)
	}
	return paragraphs
}

/** `.yml`, `.yml and .toml`, `.yml, .yaml, and .toml`. */
function listExtensions(extensions: readonly string[]): string {
	const dotted = extensions.map((extension) => `.${extension}`)
	if (dotted.length <= 2) {
		return dotted.join(' and ')
	}
	return `${dotted.slice(0, -1).join(', ')}, and ${dotted[dotted.length - 1]}`
}
