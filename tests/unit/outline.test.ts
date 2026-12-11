import { describe, expect, it } from 'vite-plus/test'

import { headingKey } from '../../src/outline/typst-outline-view'
import { HEADING_SYMBOL_KIND, UNTITLED_HEADING, buildOutline, type OutlineHeading } from '../../src/typst/outline/outline'

/** A `DocumentSymbol`, with only the fields the transformation reads. */
function symbol(kind: number, name: string, line: number, character: number, children?: unknown[]): Record<string, unknown> {
	const range = { start: { line, character }, end: { line, character: character + name.length } }
	return { kind, name, range, selectionRange: range, ...(children ? { children } : {}) }
}

const heading = (name: string, line: number, character: number, children?: unknown[]) =>
	symbol(HEADING_SYMBOL_KIND, name, line, character, children)

/** Title and level only, nested, so a whole tree reads at a glance. */
function shape(headings: readonly OutlineHeading[]): unknown[] {
	return headings.map((entry) =>
		entry.children.length > 0 ? [`${entry.level} ${entry.title}`, shape(entry.children)] : `${entry.level} ${entry.title}`
	)
}

describe('buildOutline', () => {
	// What Tinymist 0.15.14 answers for a document with `#let` bindings, a
	// label, skipped levels, and a heading inside a `#block`, trimmed to the
	// fields read. Variables are 13, functions 12, labels 14.
	const tinymistResult = [
		symbol(13, 'title', 0, 5),
		symbol(12, 'greet', 1, 5),
		heading('Introduction', 3, 2, [
			heading('Background *bold* and `code`', 6, 3, [symbol(13, 'inner', 7, 5), heading('Deep', 9, 4, [heading('Deeper', 10, 5)])])
		]),
		heading('Methods', 12, 2, [symbol(14, 'methods', 12, 10), heading('Inside a block', 14, 5, [heading('Skipped levels', 17, 5)])]),
		heading('Conclusion', 21, 2)
	]

	it('keeps headings and their nesting, and drops variables, functions, and labels', () => {
		expect(shape(buildOutline(tinymistResult))).toEqual([
			['1 Introduction', [['2 Background *bold* and `code`', [['3 Deep', ['4 Deeper']]]]]],
			['1 Methods', [['2 Inside a block', ['3 Skipped levels']]]],
			'1 Conclusion'
		])
	})

	it('points each heading at where its text starts', () => {
		const [introduction] = buildOutline(tinymistResult)
		expect(introduction?.position).toEqual({ line: 3, character: 2 })
		expect(introduction?.children[0]?.children[0]?.position).toEqual({ line: 9, character: 4 })
	})

	it('lifts a heading found under a symbol that is not a heading', () => {
		const result = [
			heading('Top', 0, 2),
			symbol(12, 'section', 2, 5, [heading('Inside a function', 3, 4, [heading('Below it', 5, 5)])])
		]
		expect(shape(buildOutline(result))).toEqual(['1 Top', ['1 Inside a function', ['2 Below it']]])
	})

	it('orders headings by position, whatever order they arrive in', () => {
		const result = [heading('Second', 5, 2), heading('First', 1, 2), heading('Same line, later', 1, 20)]
		expect(buildOutline(result).map((entry) => entry.title)).toEqual(['First', 'Same line, later', 'Second'])
	})

	it('collapses whitespace in titles, and names an empty heading', () => {
		const result = [heading('  A   heading\n split  ', 0, 2), heading('   ', 1, 2)]
		expect(buildOutline(result).map((entry) => entry.title)).toEqual(['A heading split', UNTITLED_HEADING])
	})

	it('returns no headings for an empty or missing result', () => {
		expect(buildOutline([])).toEqual([])
		expect(buildOutline(null)).toEqual([])
		expect(buildOutline(undefined)).toEqual([])
		expect(buildOutline({ items: [] })).toEqual([])
	})

	it('skips entries that are not well-formed symbols', () => {
		const result = [
			null,
			'heading',
			{ kind: HEADING_SYMBOL_KIND, name: 'No range' },
			{
				kind: HEADING_SYMBOL_KIND,
				name: 'Negative',
				range: { start: { line: -1, character: 0 } }
			},
			{
				kind: HEADING_SYMBOL_KIND,
				name: 'Fractional',
				range: { start: { line: 1.5, character: 0 } }
			},
			{ name: 'No kind', range: { start: { line: 0, character: 0 } } },
			heading('Kept', 4, 2, [{ kind: HEADING_SYMBOL_KIND }])
		]
		expect(shape(buildOutline(result))).toEqual(['1 Kept'])
	})

	it('reads the flat SymbolInformation form as one level', () => {
		const location = (line: number) => ({
			uri: 'file:///doc.typ',
			range: { start: { line, character: 2 }, end: { line, character: 9 } }
		})
		const result = [
			{ kind: HEADING_SYMBOL_KIND, name: 'One', location: location(0) },
			{ kind: 13, name: 'variable', location: location(1) },
			{ kind: HEADING_SYMBOL_KIND, name: 'Two', location: location(4) }
		]
		const outline = buildOutline(result)
		expect(shape(outline)).toEqual(['1 One', '1 Two'])
		expect(outline[1]?.position).toEqual({ line: 4, character: 2 })
	})
})

describe('headingKey', () => {
	it('tells apart siblings with the same title, and the same title under different parents', () => {
		const keys = [headingKey('', 'Notes', 0), headingKey('', 'Notes', 1), headingKey(headingKey('', 'A', 0), 'Notes', 0)]
		expect(new Set(keys).size).toBe(3)
	})
})
