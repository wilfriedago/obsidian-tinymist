import { PluginSettingTab, type App, type Plugin, type SettingDefinition, type SettingDefinitionItem } from 'obsidian'

import { describeConflicts } from '../plugin/extension-claims'
import { LOG_LEVELS } from '../shared/logging'
import { isSettingKey, type TypstSettings } from './settings'

const REPOSITORY_URL = 'https://github.com/wilfriedago/obsidian-tinymist'
const FUNDING_URL = 'https://www.buymeacoffee.com/wilfriedago'

/**
 * The settings screen, defined declaratively.
 *
 * Obsidian 1.13 renders, persists, validates, and — importantly — *indexes for
 * search* a tab described through `getSettingDefinitions()`. The older
 * imperative `display()` is deprecated, and a tab that still uses it is absent
 * from the settings search users rely on to find anything.
 *
 * Settings live in the plugin's runtime rather than on `plugin.settings`, so
 * `getControlValue`/`setControlValue` are overridden to point at it. That is
 * what those hooks exist for, and it keeps the runtime the single owner of
 * settings state and of the side effects a change triggers.
 *
 * Copy follows Obsidian's style guide: sentence case, no "settings" in
 * headings, and no top-level heading naming the plugin.
 */

export interface SettingsTabHost {
	getSettings(): TypstSettings
	updateSettings(patch: Partial<TypstSettings>): Promise<void>
	/** Restarts Tinymist and resolves once it is ready or has failed. */
	restartServer(): Promise<void>
	/** Human-readable server state for the status line. */
	describeServerState(): string
	/** Detected Tinymist version, or `null` when it is not running. */
	getDetectedVersion(): string | null
	getDetectedTypstVersion(): string | null
	/** Where the executable was found, for the status line. */
	describeExecutable(): string
	/** File extensions this plugin wants that another plugin opens instead. */
	getContestedExtensions(): string[]
	/** Claims the contested extensions again, after the other plugin is disabled. */
	retryContestedExtensions(): void
}

export class TypstSettingTab extends PluginSettingTab {
	constructor(
		app: App,
		plugin: Plugin,
		private readonly host: SettingsTabHost
	) {
		super(app, plugin)
	}

	/**
	 * Reads from the runtime instead of `this.plugin.settings`.
	 *
	 * The framework passes a plain `string`, so the key is narrowed rather than
	 * asserted: an unknown one reads as `undefined` and the control falls back
	 * to its `defaultValue`.
	 */
	override getControlValue(key: string): unknown {
		return isSettingKey(key) ? this.host.getSettings()[key] : undefined
	}

	/** Writes through the runtime, so a change still triggers its side effects. */
	override async setControlValue(key: string, value: unknown): Promise<void> {
		if (!isSettingKey(key)) {
			// Nothing this plugin owns; refuse rather than write an unknown key
			// into `data.json`.
			return
		}

		await this.host.updateSettings({ [key]: value })
		// Several settings change what other rows should show or say.
		this.update()
	}

	override getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			...this.serverDefinitions(),
			this.projectGroup(),
			this.previewGroup(),
			this.editorGroup(),
			this.exportGroup(),
			this.advancedGroup(),
			this.supportGroup()
		]
	}

	/* ---------------------------------------------------------------------- */
	/* Groups                                                                 */
	/* ---------------------------------------------------------------------- */

	/** General settings sit at the top with no heading, per the style guide. */
	private serverDefinitions(): SettingDefinitionItem[] {
		return [
			{
				name: 'Tinymist executable',
				desc: 'Absolute path to the Tinymist binary. Leave empty to use the first "tinymist" found on PATH. This plugin never downloads or updates it for you.',
				aliases: ['path', 'binary', 'executable', 'language server'],
				control: {
					type: 'text',
					key: 'tinymistPath',
					placeholder: '/opt/homebrew/bin/tinymist'
				}
			},
			{
				name: 'Language server',
				desc: this.statusText(),
				aliases: ['restart', 'reload', 'version'],
				action: (_el, _index) => {
					void this.host.restartServer().finally(() => {
						this.update()
					})
				}
			},
			this.conflictDefinition()
		]
	}

	/**
	 * Shown only while another plugin holds a file type this one wants. The
	 * startup notice disappears after a few seconds; this stays until the
	 * conflict is resolved, so the explanation is still there when the user
	 * comes looking for why `.typ` files open somewhere else.
	 */
	private conflictDefinition(): SettingDefinition {
		const contested = this.host.getContestedExtensions()
		const paragraphs = describeConflicts(contested)

		return {
			name: 'File type conflict',
			desc: createFragment((fragment) => {
				for (const paragraph of paragraphs) {
					fragment.createDiv({ text: paragraph })
				}
			}),
			aliases: ['conflict', 'another plugin', 'extension', ...contested],
			visible: () => this.host.getContestedExtensions().length > 0,
			render: (setting) => {
				setting.addButton((button) =>
					button.setButtonText('Try again').onClick(() => {
						this.host.retryContestedExtensions()
						this.update()
					})
				)
			}
		}
	}

	private projectGroup(): SettingDefinitionItem {
		const isCustom = this.host.getSettings().projectRootStrategy === 'custom'

		return {
			type: 'group',
			heading: 'Project',
			items: [
				{
					name: 'Project root',
					desc: 'How the compilation root is chosen for a document. "Automatic" uses the nearest folder containing a typst.toml, and otherwise the document\'s own folder.',
					aliases: ['typst.toml', 'workspace', 'root'],
					control: {
						type: 'dropdown',
						key: 'projectRootStrategy',
						options: {
							auto: 'Automatic',
							vault: 'Always the vault root',
							custom: 'A folder I choose'
						}
					}
				},
				{
					name: 'Project folder',
					desc: 'Vault-relative folder used as the compilation root for every document.',
					// Only meaningful under the custom strategy, and hidden from
					// search when it cannot apply.
					visible: () => this.host.getSettings().projectRootStrategy === 'custom',
					searchable: isCustom,
					control: {
						type: 'folder',
						key: 'customProjectRoot',
						placeholder: 'papers/thesis'
					}
				}
			]
		}
	}

	private previewGroup(): SettingDefinitionItem {
		return {
			type: 'group',
			heading: 'Preview',
			items: [
				{
					name: 'Refresh',
					desc: 'When the preview recompiles.',
					control: {
						type: 'dropdown',
						key: 'previewRefresh',
						options: { onType: 'As you type', onSave: 'On save' }
					}
				},
				{
					name: 'Theme',
					desc: 'Default colours for the rendered page. Each preview can override this from its own toolbar.',
					aliases: ['dark', 'light', 'invert'],
					control: {
						type: 'dropdown',
						key: 'previewTheme',
						options: {
							'follow-obsidian': 'Follow the app',
							light: 'Light',
							dark: 'Dark'
						}
					}
				},
				{
					name: 'Follow the active document',
					desc: 'A new preview re-points itself at whichever Typst document you switch to. Pin a preview from its own toolbar to hold it on one document.',
					aliases: ['switch', 'pin', 'active', 'track'],
					control: { type: 'toggle', key: 'previewFollowsActiveDocument' }
				},
				{
					name: 'Render only visible pages',
					desc: 'Send and draw the pages on screen rather than the whole document. Much faster on a long document; turn it off if the preview ever renders incorrectly.',
					aliases: ['performance', 'partial', 'speed', 'large'],
					control: { type: 'toggle', key: 'previewPartialRendering' }
				},
				{
					name: 'Sync with the editor',
					desc: 'Scroll the preview to the cursor, and move the cursor when you select rendered content.',
					aliases: ['scroll', 'jump', 'navigate'],
					control: { type: 'toggle', key: 'previewSyncEnabled' }
				}
			]
		}
	}

	private editorGroup(): SettingDefinitionItem {
		return {
			type: 'group',
			heading: 'Editor',
			items: [
				{
					name: 'Show diagnostics',
					desc: 'Underline compiler errors and warnings while you edit.',
					aliases: ['errors', 'warnings', 'lint'],
					control: { type: 'toggle', key: 'showDiagnostics' }
				},
				{
					name: 'Enable the formatter',
					desc: 'Allow the "Format document" command to reformat Typst source.',
					aliases: ['format', 'typstyle'],
					control: { type: 'toggle', key: 'formatterEnabled' }
				},
				{
					name: 'Open YAML and TOML files',
					desc: 'Show .yml, .yaml, and .toml files in the vault and open them in the plugin, for Hayagriva bibliographies, typst.toml, and data a document loads. Turn this off to leave them to another plugin; that takes effect after restarting Obsidian.',
					aliases: ['hayagriva', 'yaml', 'yml', 'toml', 'bibliography', 'citations', 'data'],
					control: { type: 'toggle', key: 'openDataFiles' }
				}
			]
		}
	}

	private exportGroup(): SettingDefinitionItem {
		return {
			type: 'group',
			heading: 'Export',
			items: [
				{
					name: 'PDF folder',
					desc: 'Vault-relative folder for exported PDFs. Leave empty to write the PDF beside its source document.',
					aliases: ['pdf', 'output', 'destination'],
					control: {
						type: 'folder',
						key: 'exportFolder',
						placeholder: 'Beside the document'
					}
				},
				{
					name: 'Replace existing PDFs',
					desc: 'When off, exporting writes a numbered copy instead of overwriting a PDF that is already there.',
					aliases: ['overwrite', 'clobber'],
					control: { type: 'toggle', key: 'exportOverwrite' }
				}
			]
		}
	}

	private advancedGroup(): SettingDefinitionItem {
		return {
			type: 'group',
			heading: 'Advanced',
			items: [
				{
					name: 'Use system fonts',
					desc: 'Let Typst use the fonts installed on this computer.',
					aliases: ['fonts', 'typeface'],
					control: { type: 'toggle', key: 'systemFonts' }
				},
				{
					name: 'Logging',
					desc: 'How much the plugin writes to the developer console.',
					aliases: ['debug', 'verbose', 'console'],
					control: {
						type: 'dropdown',
						key: 'logLevel',
						options: Object.fromEntries(LOG_LEVELS.map((level) => [level, level === 'silent' ? 'Off' : capitalize(level)]))
					}
				}
			]
		}
	}

	/**
	 * Last, below everything that configures the plugin. Two static links,
	 * opened in the browser only when clicked: nothing here runs at startup,
	 * prompts, or reaches the network on its own.
	 */
	private supportGroup(): SettingDefinitionItem {
		return {
			type: 'group',
			heading: 'Support',
			items: [
				linkButton({
					name: 'Enjoying Tinymist?',
					desc: 'If Tinymist is useful to you, consider starring the project on GitHub. It helps other Obsidian and Typst users discover it.',
					aliases: ['star', 'github', 'repository'],
					button: 'Star on GitHub',
					url: REPOSITORY_URL
				}),
				linkButton({
					name: 'Support development',
					desc: "Tinymist for Obsidian is free and open source. If you'd like to support continued development, you can buy me a coffee. Thank you for using Tinymist.",
					aliases: ['donate', 'sponsor', 'funding', 'coffee'],
					button: 'Buy me a coffee',
					url: FUNDING_URL
				})
			]
		}
	}

	/** The server's state and detected versions, shown under the restart row. */
	private statusText(): string {
		const parts = [this.host.describeServerState()]

		const version = this.host.getDetectedVersion()
		if (version) {
			parts.push(`Tinymist ${version}`)
		}

		const typst = this.host.getDetectedTypstVersion()
		if (typst) {
			parts.push(`Typst ${typst}`)
		}

		parts.push(this.host.describeExecutable())
		return parts.join(' · ')
	}
}

/**
 * A row whose button opens an external page. Obsidian hands `window.open` on
 * an http(s) URL to the system browser, so no request is made from the app.
 */
function linkButton(link: { name: string; desc: string; aliases: string[]; button: string; url: string }): SettingDefinition {
	return {
		name: link.name,
		desc: link.desc,
		aliases: link.aliases,
		render: (setting) => {
			setting.addButton((button) =>
				button.setButtonText(link.button).onClick(() => {
					window.open(link.url)
				})
			)
		}
	}
}

function capitalize(value: string): string {
	return value.charAt(0).toUpperCase() + value.slice(1)
}
