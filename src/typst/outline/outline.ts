import type { TinymistClient } from '../tinymist/client'
import type { DocumentSymbol, Position } from '../tinymist/protocol'

/**
 * A Typst document's headings, read from Tinymist's `textDocument/documentSymbol`.
 *
 * Tinymist also pushes `tinymist/documentOutline`, and that is deliberately not
 * the source. It is sent by the preview, only while a preview frontend is
 * connected, and its entries carry a page position (`page_no`, `x`, `y`) and an
 * opaque span id rather than a source location. An editor outline needs the
 * line a heading is on, and needs it with no preview open, which the document
 * symbols give directly (verified against Tinymist 0.15.14).
 *
 * The cost is that document symbols are syntactic and per file: a heading made
 * by calling `#heading(...)` is not reported, nor is one in a file brought in
 * with `#include`. Both are absent from a caret-moving outline of the file
 * being edited anyway, since neither has a line in it to move to.
 */

/** One heading, with the headings nested under it. */
export interface OutlineHeading {
	/** The heading's source text, markup included, whitespace collapsed. */
	readonly title: string
	/** Nesting depth, starting at 1. Typst's own level can skip; this does not. */
	readonly level: number
	/** Where the heading's text starts, zero-based, in UTF-16 code units. */
	readonly position: Position
	readonly children: readonly OutlineHeading[]
}

/**
 * The LSP `SymbolKind` Tinymist gives a heading: `Namespace`. Variables,
 * functions, and labels come back as 13, 12, and 14 in the same tree, nested
 * under the heading they follow, and are not part of an outline.
 */
export const HEADING_SYMBOL_KIND = 3

/** Shown for a heading with no text, such as a bare `=` still being typed. */
export const UNTITLED_HEADING = 'Untitled heading'

/**
 * Turns a `textDocument/documentSymbol` result into a heading tree.
 *
 * Takes `unknown` because the result is whatever came over the wire: an entry
 * that is not a well-formed symbol is dropped rather than trusted. Tinymist
 * already nests a heading's subheadings under it, so the nesting is kept, with
 * one correction: a heading found under a symbol that is not a heading is
 * lifted to that symbol's level, so it is not lost with its parent.
 *
 * The flat `SymbolInformation[]` form has no nesting to keep. The client
 * advertises hierarchical support, so Tinymist does not send it, but if it
 * did, its headings would come back as one level rather than not at all.
 */
export function buildOutline(result: unknown): OutlineHeading[] {
	if (!Array.isArray(result)) {
		return []
	}
	return collect(result, 1)
}

function collect(symbols: readonly unknown[], level: number): OutlineHeading[] {
	const headings: OutlineHeading[] = []
	for (const symbol of symbols) {
		if (!isRecord(symbol) || typeof symbol.kind !== 'number') {
			continue
		}
		const children = Array.isArray(symbol.children) ? (symbol.children as unknown[]) : []
		if (symbol.kind !== HEADING_SYMBOL_KIND) {
			headings.push(...collect(children, level))
			continue
		}
		const position = startOf(symbol)
		if (position === null) {
			continue
		}
		headings.push({
			title: titleOf(symbol.name),
			level,
			position,
			children: collect(children, level + 1)
		})
	}
	return headings.sort((a, b) => a.position.line - b.position.line || a.position.character - b.position.character)
}

/** `range` for a `DocumentSymbol`, `location.range` for a `SymbolInformation`. */
function startOf(symbol: Record<string, unknown>): Position | null {
	const range = isRecord(symbol.location) ? symbol.location.range : symbol.range
	if (!isRecord(range) || !isRecord(range.start)) {
		return null
	}
	const { line, character } = range.start
	if (!isCount(line) || !isCount(character)) {
		return null
	}
	return { line, character }
}

function titleOf(name: unknown): string {
	const title = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : ''
	return title === '' ? UNTITLED_HEADING : title
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null
}

function isCount(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

/**
 * Asks Tinymist for a document's headings.
 *
 * Returns `null` when the server does not offer document symbols, so the
 * caller can say so instead of showing an outline that is merely empty.
 */
export async function requestOutline(client: TinymistClient, uri: string): Promise<OutlineHeading[] | null> {
	if (!client.supportsCapability('documentSymbolProvider')) {
		return null
	}
	const result = await client.request<DocumentSymbol[] | null>('textDocument/documentSymbol', { textDocument: { uri } }, 8_000)
	return buildOutline(result)
}
