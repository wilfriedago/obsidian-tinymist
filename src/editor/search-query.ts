import { SearchQuery } from '@codemirror/search'
import type { EditorState } from '@codemirror/state'

/**
 * The parts of the find-and-replace panel that do not touch the DOM: turning
 * what is typed into a CodeMirror query, finding where a search should land,
 * and the text of the match counter. Kept apart from the panel so they can be
 * tested without a running Obsidian.
 */

/** What the panel's two inputs and three toggles hold. */
export interface SearchFields {
	readonly search: string
	readonly replace: string
	readonly caseSensitive: boolean
	readonly regexp: boolean
	readonly wholeWord: boolean
}

export function buildSearchQuery(fields: SearchFields): SearchQuery {
	return new SearchQuery({
		search: fields.search,
		replace: fields.replace,
		caseSensitive: fields.caseSensitive,
		regexp: fields.regexp,
		wholeWord: fields.wholeWord
	})
}

/** The same options with the search text emptied, for a panel that reopens with nothing selected. */
export function clearedSearchQuery(query: SearchQuery): SearchQuery {
	return buildSearchQuery({
		search: '',
		replace: query.replace,
		caseSensitive: query.caseSensitive,
		regexp: query.regexp,
		wholeWord: query.wholeWord
	})
}

export interface MatchRange {
	readonly from: number
	readonly to: number
}

/**
 * The first match at or after `from`, wrapping to the top of the document
 * when there is none below it.
 *
 * Starting at the selection's start rather than its end is what makes typing
 * incremental: each keystroke refines the match the caret is already on
 * instead of jumping past it, and text selected before the panel opened stays
 * the current match.
 */
export function firstMatchFrom(state: EditorState, query: SearchQuery, from: number): MatchRange | null {
	if (!query.valid) return null
	let match = query.getCursor(state, from).next()
	if (match.done) match = query.getCursor(state, 0, from).next()
	return match.done ? null : { from: match.value.from, to: match.value.to }
}

/**
 * Obsidian stops counting at 9999 matches. Counting walks the whole document
 * on every selection change, so the cap is what keeps a pathological query
 * (a single letter in a long file) from making the caret lag.
 */
export const MATCH_COUNT_LIMIT = 9999

export interface MatchPosition {
	/** 1-based index of the match the main selection sits on, or 0 when it is not on one. */
	readonly current: number
	readonly total: number
	/** There are more than `total` matches; counting stopped at the limit. */
	readonly capped: boolean
}

export function locateMatch(state: EditorState, query: SearchQuery, limit = MATCH_COUNT_LIMIT): MatchPosition {
	if (!query.valid) return { current: 0, total: 0, capped: false }
	const { from, to } = state.selection.main
	const cursor = query.getCursor(state)
	let current = 0
	let total = 0
	for (let match = cursor.next(); !match.done; match = cursor.next()) {
		if (total === limit) return { current, total, capped: true }
		total += 1
		if (match.value.from === from && match.value.to === to) current = total
	}
	return { current, total, capped: false }
}

/** "3 / 12", in the form Obsidian's own search bar uses. */
export function matchCountText({ current, total, capped }: MatchPosition): string {
	return `${current} / ${total}${capped ? '+' : ''}`
}

export type HotkeyModifier = 'Mod' | 'Ctrl' | 'Meta' | 'Alt' | 'Shift'

const MODIFIER_ORDER: readonly HotkeyModifier[] = ['Mod', 'Ctrl', 'Meta', 'Alt', 'Shift']
const MAC_SYMBOLS: Record<HotkeyModifier, string> = { Mod: '⌘', Ctrl: '⌃', Meta: '⌘', Alt: '⌥', Shift: '⇧' }
const OTHER_NAMES: Record<HotkeyModifier, string> = { Mod: 'Ctrl', Ctrl: 'Ctrl', Meta: 'Win', Alt: 'Alt', Shift: 'Shift' }

/**
 * A hotkey as Obsidian prints it in tooltips: `⇧ F3` on macOS, `Shift + F3`
 * elsewhere. Obsidian's formatter is not part of its API, so this mirrors it
 * (checked against 1.15.1), down to the modifier order.
 */
export function formatHotkey(modifiers: readonly HotkeyModifier[], key: string, isMacOS: boolean): string {
	const names = isMacOS ? MAC_SYMBOLS : OTHER_NAMES
	const parts = MODIFIER_ORDER.filter((modifier) => modifiers.includes(modifier)).map((modifier) => names[modifier])
	parts.push(key)
	return parts.join(isMacOS ? ' ' : ' + ')
}
