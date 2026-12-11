import {
	type SearchQuery,
	closeSearchPanel,
	findNext,
	findPrevious,
	getSearchQuery,
	openSearchPanel,
	replaceAll,
	replaceNext,
	search,
	searchPanelOpen,
	selectMatches,
	setSearchQuery
} from '@codemirror/search'
import { EditorSelection, type Extension, StateEffect } from '@codemirror/state'
import { EditorView, type Panel, type ViewUpdate } from '@codemirror/view'

import { type KeymapEventHandler, Platform, type Scope, setIcon, setTooltip } from 'obsidian'

import {
	type HotkeyModifier,
	buildSearchQuery,
	clearedSearchQuery,
	firstMatchFrom,
	formatHotkey,
	locateMatch,
	matchCountText
} from './search-query'

/**
 * Find and replace for the plugin's own editors, built from the markup of
 * Obsidian's in-note search bar.
 *
 * A Markdown note's bar is not reachable from here: it belongs to Obsidian's
 * Markdown editor, and its classes are not an API. What is reachable is the
 * stylesheet. Obsidian and every theme style `.document-search-container` and
 * its children, so a panel with the same structure and class names is drawn
 * as a note's bar is, in whatever theme is active, without a palette of our
 * own. Only CodeMirror's search engine is kept: the query, the match
 * highlighting, and the next/previous/replace commands.
 *
 * The structure mirrors Obsidian 1.15.1:
 *
 *   div.document-search-container[.mod-replace-mode]
 *     div.document-search
 *       div.search-input-container.document-search-input
 *         input[type=text]
 *         div.document-search-count            "3 / 12"
 *       div.document-search-buttons             previous, next, find all
 *       div.clickable-icon.document-search-close-button
 *     div.document-replace                      shown in replace mode only
 *       input.document-replace-input
 *       div.document-replace-buttons            replace, replace all
 *
 * Where it departs from that, deliberately:
 *
 * - Match case, regular expression, and whole word have no place in
 *   Obsidian's bar, which only searches literally. They are icon toggles in
 *   one more `.document-search-buttons` group, the way Obsidian's global
 *   search presents its own match-case option.
 * - The close control is a `<button>` rather than a `<div>`, so the keyboard
 *   reaches it, and both inputs carry an accessible name.
 * - Tab moves through every control in order. Obsidian's bar traps Tab to
 *   swap between its two inputs, which leaves its buttons unreachable from
 *   the keyboard.
 */

export interface SearchPanelHost {
	/**
	 * The view's scope. The panel's keys are added to it while the panel is
	 * open, so they reach the panel ahead of Obsidian's own hotkeys (Mod+G
	 * opens the graph otherwise), whether the focus is in the panel or in the
	 * text, the way they do in a note.
	 */
	readonly scope: Scope | null
}

/** Shows or hides the replace row. Dispatched by {@link showSearch}. */
const showReplace = StateEffect.define<boolean>()

export function obsidianSearch(host: SearchPanelHost): Extension {
	return search({
		top: true,
		createPanel: (view) => new ObsidianSearchPanel(view, host),
		// Obsidian centers every match it moves to.
		scrollToMatch: (range) => EditorView.scrollIntoView(range, { y: 'center' })
	})
}

/**
 * Opens the panel, or brings the focus back to it, as Mod+F and Mod+H do in a
 * note: the selection becomes the search text, `replace` decides whether the
 * replace row shows, and the search field is focused either way.
 */
export function showSearch(view: EditorView, replace: boolean): void {
	const wasOpen = searchPanelOpen(view.state)
	// Fills the search text from the selection, and keeps the previous query
	// when nothing is selected.
	openSearchPanel(view)
	const effects: StateEffect<unknown>[] = [showReplace.of(replace && !view.state.readOnly)]
	// Obsidian's bar opens empty when nothing is selected, rather than with
	// the last search; the toggles are kept.
	if (!wasOpen && view.state.selection.main.empty) {
		effects.push(setSearchQuery.of(clearedSearchQuery(getSearchQuery(view.state))))
	}
	view.dispatch({ effects })
	const input = view.dom.querySelector<HTMLInputElement>('.document-search-container input[main-field]')
	input?.focus()
	input?.select()
}

type Toggle = 'caseSensitive' | 'regexp' | 'wholeWord'

interface Hotkey {
	readonly modifiers: readonly HotkeyModifier[]
	readonly key: string
}

const FIND_NEXT: Hotkey = { modifiers: [], key: 'F3' }
const FIND_PREVIOUS: Hotkey = { modifiers: ['Shift'], key: 'F3' }
const FIND_ALL: Hotkey = { modifiers: ['Alt'], key: 'Enter' }
const REPLACE: Hotkey = { modifiers: [], key: 'Enter' }
const REPLACE_ALL: Hotkey = { modifiers: ['Mod', 'Alt'], key: 'Enter' }

/** The keys the panel answers, as Obsidian's bar registers them. */
const PANEL_KEYS: readonly Hotkey[] = [
	{ modifiers: [], key: 'Escape' },
	FIND_NEXT,
	FIND_PREVIOUS,
	{ modifiers: ['Mod'], key: 'G' },
	{ modifiers: ['Mod', 'Shift'], key: 'G' },
	{ modifiers: [], key: 'Enter' },
	{ modifiers: ['Shift'], key: 'Enter' },
	FIND_ALL,
	REPLACE_ALL
]

class ObsidianSearchPanel implements Panel {
	readonly dom: HTMLElement
	readonly top = true

	private query: SearchQuery
	private readonly searchInput: HTMLInputElement
	private readonly replaceInput: HTMLInputElement
	private readonly countEl: HTMLElement
	private readonly toggles: Record<Toggle, HTMLButtonElement>
	private readonly keyHandlers: KeymapEventHandler[]

	constructor(
		private readonly view: EditorView,
		private readonly host: SearchPanelHost
	) {
		this.query = getSearchQuery(view.state)

		// Obsidian's global `createDiv` builds against the active document, so
		// the panel is correct in a popout window too.
		this.dom = createDiv({ cls: 'document-search-container' })

		const searchRow = this.dom.createDiv({ cls: 'document-search' })
		const field = searchRow.createDiv({ cls: 'search-input-container document-search-input' })
		this.searchInput = field.createEl('input', {
			type: 'text',
			attr: { placeholder: 'Find...', 'aria-label': 'Find', 'main-field': 'true', spellcheck: 'false' }
		})
		this.countEl = field.createDiv({ cls: 'document-search-count' })

		const options = searchRow.createDiv({ cls: 'document-search-buttons tinymist-search-options' })
		this.toggles = {
			caseSensitive: this.toggleButton(options, 'caseSensitive', 'uppercase-lowercase-a', 'Match case'),
			regexp: this.toggleButton(options, 'regexp', 'lucide-regex', 'Use regular expression'),
			wholeWord: this.toggleButton(options, 'wholeWord', 'lucide-whole-word', 'Match whole word')
		}

		const navigation = searchRow.createDiv({ cls: 'document-search-buttons' })
		this.iconButton(navigation, 'lucide-arrow-up', 'Previous', FIND_PREVIOUS, () => findPrevious(view))
		this.iconButton(navigation, 'lucide-arrow-down', 'Next', FIND_NEXT, () => findNext(view))
		this.iconButton(navigation, 'lucide-text-select', 'Find all', FIND_ALL, () => selectMatches(view))
		this.iconButton(searchRow, 'lucide-x', 'Exit search', null, () => closeSearchPanel(view), 'document-search-close-button')

		const replaceRow = this.dom.createDiv({ cls: 'document-replace' })
		this.replaceInput = replaceRow.createEl('input', {
			type: 'text',
			cls: 'document-replace-input',
			attr: { placeholder: 'Replace...', 'aria-label': 'Replace', spellcheck: 'false' }
		})
		const replaceButtons = replaceRow.createDiv({ cls: 'document-replace-buttons' })
		this.iconButton(replaceButtons, 'lucide-replace', 'Replace', REPLACE, () => replaceNext(view))
		this.iconButton(replaceButtons, 'lucide-replace-all', 'Replace all', REPLACE_ALL, () => replaceAll(view))

		this.searchInput.addEventListener('input', () => {
			this.commit()
			this.selectFromCaret()
		})
		this.replaceInput.addEventListener('input', () => this.commit())
		// Normally the view scope gets these first (see `SearchPanelHost`).
		// This catches them if it is not the active scope, and does nothing for
		// a key the scope already handled, since that one stops propagating.
		this.dom.addEventListener('keydown', (event) => {
			if (this.handleKey(event)) event.preventDefault()
		})

		const scope = host.scope
		// `false` tells Obsidian the key was handled; `undefined` lets it on to
		// the editor, so Enter in the text still types a newline.
		this.keyHandlers = scope
			? PANEL_KEYS.map(({ modifiers, key }) =>
					scope.register([...modifiers], key, (event) => (this.handleKey(event) ? false : undefined))
				)
			: []

		this.setQuery(this.query)
	}

	mount(): void {
		this.refreshCount()
		this.searchInput.focus()
		this.searchInput.select()
	}

	update(update: ViewUpdate): void {
		let queryChanged = false
		for (const transaction of update.transactions) {
			for (const effect of transaction.effects) {
				if (effect.is(setSearchQuery)) {
					queryChanged = true
					if (!effect.value.eq(this.query)) this.setQuery(effect.value)
				} else if (effect.is(showReplace)) {
					this.dom.toggleClass('mod-replace-mode', effect.value)
				}
			}
		}
		if (queryChanged || update.docChanged || update.selectionSet) this.refreshCount()
	}

	destroy(): void {
		for (const handler of this.keyHandlers) this.host.scope?.unregister(handler)
	}

	/* ---------------------------------------------------------------------- */

	private iconButton(
		parent: HTMLElement,
		icon: string,
		label: string,
		hotkey: Hotkey | null,
		run: () => void,
		cls = 'document-search-button'
	): HTMLButtonElement {
		const button = parent.createEl('button', { cls: `clickable-icon ${cls}`, attr: { type: 'button' } })
		setIcon(button, icon)
		// Obsidian's own tooltip: the action, then its hotkey on a second line.
		const shortcut = hotkey ? `\n${formatHotkey(hotkey.modifiers, hotkey.key, Platform.isMacOS)}` : ''
		setTooltip(button, label + shortcut, { placement: 'top' })
		// Clicking a button leaves the focus where it was, in the search field
		// or in the text, as in Obsidian's bar.
		button.addEventListener('mousedown', (event) => event.preventDefault())
		button.addEventListener('click', (event) => {
			event.preventDefault()
			run()
		})
		return button
	}

	private toggleButton(parent: HTMLElement, option: Toggle, icon: string, label: string): HTMLButtonElement {
		return this.iconButton(parent, icon, label, null, () => {
			this.setToggle(option, !this.isOn(option))
			this.commit()
			this.selectFromCaret()
		})
	}

	private isOn(option: Toggle): boolean {
		return this.toggles[option].getAttribute('aria-pressed') === 'true'
	}

	private setToggle(option: Toggle, on: boolean): void {
		const button = this.toggles[option]
		button.toggleClass('is-active', on)
		button.setAttribute('aria-pressed', String(on))
	}

	private setQuery(query: SearchQuery): void {
		this.query = query
		this.searchInput.value = query.search
		this.replaceInput.value = query.replace
		this.setToggle('caseSensitive', query.caseSensitive)
		this.setToggle('regexp', query.regexp)
		this.setToggle('wholeWord', query.wholeWord)
	}

	private commit(): void {
		const query = buildSearchQuery({
			search: this.searchInput.value,
			replace: this.replaceInput.value,
			caseSensitive: this.isOn('caseSensitive'),
			regexp: this.isOn('regexp'),
			wholeWord: this.isOn('wholeWord')
		})
		if (query.eq(this.query)) return
		this.query = query
		this.view.dispatch({ effects: setSearchQuery.of(query) })
	}

	/** Moves to the nearest match as the query changes, as a note's search does while typing. */
	private selectFromCaret(): void {
		const { state } = this.view
		const match = firstMatchFrom(state, this.query, state.selection.main.from)
		if (!match) return
		const range = EditorSelection.range(match.from, match.to)
		this.view.dispatch({
			selection: EditorSelection.create([range]),
			effects: EditorView.scrollIntoView(range, { y: 'center' }),
			userEvent: 'select.search'
		})
	}

	private refreshCount(): void {
		const text = this.searchInput.value
		const position = locateMatch(this.view.state, this.query)
		this.countEl.toggle(text !== '')
		this.countEl.setText(matchCountText(position))
		// The class Obsidian's bar sets. Whether it shows is up to the theme:
		// Obsidian's own stylesheet tints only the replace field with it.
		this.searchInput.toggleClass('mod-no-match', text !== '' && position.total === 0)
		this.searchInput.setAttribute('aria-invalid', String(text !== '' && !this.query.valid))
	}

	/**
	 * The panel's keys, as Obsidian's bar binds them. Returns whether the key
	 * was handled.
	 */
	private handleKey(event: KeyboardEvent): boolean {
		if (event.isComposing) return false
		const mod = Platform.isMacOS ? event.metaKey : event.ctrlKey
		const focused = this.dom.ownerDocument.activeElement
		const inField = focused === this.searchInput || focused === this.replaceInput
		// In the text, Escape and F3 are left to CodeMirror, whose keymap does
		// the same once an open completion popup has had its turn at Escape.
		const inPanel = this.dom.contains(focused)

		switch (event.key) {
			case 'Escape':
				return inPanel && closeSearchPanel(this.view)
			case 'F3':
				if (!inPanel) return false
				;(event.shiftKey ? findPrevious : findNext)(this.view)
				return true
			case 'g':
			case 'G':
				// Wherever the focus is: Obsidian would open the graph otherwise.
				if (!mod || event.altKey) return false
				;(event.shiftKey ? findPrevious : findNext)(this.view)
				return true
			case 'Enter':
				// Enter on a focused button presses it; in the text, it is a newline.
				if (!inField) return false
				if (mod && event.altKey) {
					if (this.dom.hasClass('mod-replace-mode')) replaceAll(this.view)
				} else if (event.altKey) {
					selectMatches(this.view)
				} else if (event.shiftKey) {
					findPrevious(this.view)
				} else if (focused === this.replaceInput && this.replaceInput.value !== '') {
					replaceNext(this.view)
				} else {
					// As in a note, Enter with nothing to replace with moves on
					// rather than deleting the match.
					findNext(this.view)
				}
				return true
			default:
				return false
		}
	}
}
