import { SearchQuery } from '@codemirror/search'
import { EditorSelection, EditorState } from '@codemirror/state'

import { describe, expect, it } from 'vite-plus/test'

import {
	buildSearchQuery,
	clearedSearchQuery,
	firstMatchFrom,
	formatHotkey,
	locateMatch,
	matchCountText
} from '../../src/editor/search-query'

const fields = { search: 'x', replace: '', caseSensitive: false, regexp: false, wholeWord: false }

function stateWith(doc: string, anchor = 0, head = anchor): EditorState {
	return EditorState.create({ doc, selection: EditorSelection.single(anchor, head) })
}

describe('buildSearchQuery', () => {
	it('carries every field of the panel into the query', () => {
		const query = buildSearchQuery({
			search: 'a+',
			replace: 'b',
			caseSensitive: true,
			regexp: true,
			wholeWord: true
		})
		expect(
			query.eq(
				new SearchQuery({
					search: 'a+',
					replace: 'b',
					caseSensitive: true,
					regexp: true,
					wholeWord: true
				})
			)
		).toBe(true)
	})

	it('is invalid for an empty search or a broken regular expression', () => {
		expect(buildSearchQuery({ ...fields, search: '' }).valid).toBe(false)
		expect(buildSearchQuery({ ...fields, search: '(', regexp: true }).valid).toBe(false)
		expect(buildSearchQuery({ ...fields, search: '(' }).valid).toBe(true)
	})

	it('clears only the search text when the panel reopens empty', () => {
		const query = buildSearchQuery({
			search: 'old',
			replace: 'new',
			caseSensitive: true,
			regexp: false,
			wholeWord: true
		})
		const cleared = clearedSearchQuery(query)
		expect(cleared.search).toBe('')
		expect(cleared.replace).toBe('new')
		expect(cleared.caseSensitive).toBe(true)
		expect(cleared.wholeWord).toBe(true)
	})
})

describe('firstMatchFrom', () => {
	const query = buildSearchQuery({ ...fields, search: 'ab' })

	it('keeps the match the caret is on, so typing refines it', () => {
		expect(firstMatchFrom(stateWith('ab ab ab'), query, 3)).toEqual({ from: 3, to: 5 })
	})

	it('moves to the next match below the caret', () => {
		expect(firstMatchFrom(stateWith('ab ab ab'), query, 4)).toEqual({ from: 6, to: 8 })
	})

	it('wraps to the top when nothing is below', () => {
		expect(firstMatchFrom(stateWith('ab ab ab'), query, 7)).toEqual({ from: 0, to: 2 })
	})

	it('finds nothing for no match or an invalid query', () => {
		expect(firstMatchFrom(stateWith('xyz'), query, 0)).toBeNull()
		expect(firstMatchFrom(stateWith('a(b'), buildSearchQuery({ ...fields, search: '(', regexp: true }), 0)).toBeNull()
	})

	it('honours case, regular expressions, and whole words', () => {
		const doc = 'Abc abcd abc'
		expect(firstMatchFrom(stateWith(doc), buildSearchQuery({ ...fields, search: 'abc' }), 0)).toEqual({ from: 0, to: 3 })
		expect(firstMatchFrom(stateWith(doc), buildSearchQuery({ ...fields, search: 'abc', caseSensitive: true }), 0)).toEqual({
			from: 4,
			to: 7
		})
		expect(firstMatchFrom(stateWith(doc), buildSearchQuery({ ...fields, search: 'abc', wholeWord: true }), 1)).toEqual({
			from: 9,
			to: 12
		})
		expect(firstMatchFrom(stateWith(doc), buildSearchQuery({ ...fields, search: 'b.d', regexp: true }), 0)).toEqual({
			from: 5,
			to: 8
		})
	})
})

describe('locateMatch', () => {
	const query = buildSearchQuery({ ...fields, search: 'ab' })

	it('counts every match and finds which one is selected', () => {
		expect(locateMatch(stateWith('ab ab ab', 3, 5), query)).toEqual({
			current: 2,
			total: 3,
			capped: false
		})
	})

	it('reports no current match when the selection is not exactly on one', () => {
		expect(locateMatch(stateWith('ab ab ab', 3, 4), query)).toEqual({
			current: 0,
			total: 3,
			capped: false
		})
		expect(locateMatch(stateWith('ab ab ab', 2), query)).toEqual({
			current: 0,
			total: 3,
			capped: false
		})
	})

	it('stops counting at the limit', () => {
		expect(locateMatch(stateWith('ab ab ab ab'), query, 2)).toEqual({
			current: 0,
			total: 2,
			capped: true
		})
		expect(locateMatch(stateWith('ab ab'), query, 2)).toEqual({
			current: 0,
			total: 2,
			capped: false
		})
	})

	it('counts nothing for an invalid query', () => {
		expect(locateMatch(stateWith('ab'), buildSearchQuery({ ...fields, search: '' }))).toEqual({
			current: 0,
			total: 0,
			capped: false
		})
	})
})

describe('matchCountText', () => {
	it('reads like Obsidian’s counter', () => {
		expect(matchCountText({ current: 3, total: 12, capped: false })).toBe('3 / 12')
		expect(matchCountText({ current: 0, total: 0, capped: false })).toBe('0 / 0')
		expect(matchCountText({ current: 1, total: 9999, capped: true })).toBe('1 / 9999+')
	})
})

describe('formatHotkey', () => {
	it('prints macOS hotkeys with symbols, in Obsidian’s modifier order', () => {
		expect(formatHotkey(['Shift'], 'F3', true)).toBe('⇧ F3')
		expect(formatHotkey(['Alt', 'Mod'], 'Enter', true)).toBe('⌘ ⌥ Enter')
	})

	it('spells hotkeys out elsewhere', () => {
		expect(formatHotkey([], 'F3', false)).toBe('F3')
		expect(formatHotkey(['Alt', 'Mod'], 'Enter', false)).toBe('Ctrl + Alt + Enter')
	})
})
