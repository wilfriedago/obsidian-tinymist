import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import type { EditorState } from '@codemirror/state'
import { hoverTooltip, type Tooltip } from '@codemirror/view'

import { Component } from 'obsidian'

import type { Logger } from '../shared/logging'
import type { TinymistClient } from '../typst/tinymist/client'
import type { CompletionItem, CompletionList, Hover, TextEdit } from '../typst/tinymist/protocol'
import { offsetToPosition, rangeToOffsets } from './positions'

/**
 * Completion and hover, answered by Tinymist rather than by a local heuristic.
 *
 * Every provider here checks the corresponding server capability first. If
 * Tinymist does not advertise it, the feature is simply absent rather than
 * silently returning nothing — which keeps the editor honest about what works.
 */

export interface LanguageFeatureContext {
	/** The live client, or `null` while Tinymist is down. */
	getClient(): TinymistClient | null
	/** Document URI for the buffer this editor is showing. */
	getDocumentUri(): string | null
	readonly logger: Logger
}

/* -------------------------------------------------------------------------- */
/* Completion                                                                 */
/* -------------------------------------------------------------------------- */

/** LSP `CompletionItemKind` -> CodeMirror's completion type vocabulary. */
const COMPLETION_KINDS: Record<number, string> = {
	1: 'text',
	2: 'method',
	3: 'function',
	4: 'function',
	5: 'property',
	6: 'variable',
	7: 'class',
	8: 'interface',
	9: 'namespace',
	10: 'property',
	11: 'variable',
	12: 'constant',
	13: 'enum',
	14: 'keyword',
	15: 'text',
	16: 'constant',
	17: 'text',
	18: 'variable',
	21: 'constant',
	22: 'class',
	23: 'variable',
	25: 'type'
}

export function createCompletionSource(context: LanguageFeatureContext) {
	return async (completionContext: CompletionContext): Promise<CompletionResult | null> => {
		const client = context.getClient()
		const uri = context.getDocumentUri()
		if (!client || !uri || !client.supportsCapability('completionProvider')) {
			return null
		}

		const position = offsetToPosition(completionContext.state.doc, completionContext.pos)

		let response: CompletionList | CompletionItem[] | null
		try {
			response = await client.request<CompletionList | CompletionItem[] | null>(
				'textDocument/completion',
				{
					textDocument: { uri },
					position,
					context: { triggerKind: completionContext.explicit ? 1 : 2 }
				},
				8_000
			)
		} catch (error) {
			context.logger.debug('Completion request failed', error)
			return null
		}

		const items = Array.isArray(response) ? response : (response?.items ?? [])
		if (items.length === 0) {
			return null
		}

		// Derive the replaced range from the first item's own edit where the
		// server provides one; it knows Typst's token boundaries better than a
		// generic word regex does.
		const explicitRange = firstEditRange(completionContext.state, items)
		const word = completionContext.matchBefore(/[\p{L}\p{N}_.#-]+/u)
		const from = explicitRange?.from ?? word?.from ?? completionContext.pos

		if (!completionContext.explicit && from === completionContext.pos && !word) {
			return null
		}

		return {
			from,
			options: items.map(toCodeMirrorCompletion),
			// Tinymist recomputes as the prefix changes; re-asking keeps
			// context-sensitive results (like field access) correct.
			validFor: /^[\p{L}\p{N}_.-]*$/u
		}
	}
}

function firstEditRange(state: EditorState, items: readonly CompletionItem[]): { from: number; to: number } | null {
	for (const item of items) {
		if (item.textEdit) {
			return rangeToOffsets(state.doc, item.textEdit.range)
		}
	}
	return null
}

function toCodeMirrorCompletion(item: CompletionItem): Completion {
	const insert = item.textEdit?.newText ?? item.insertText ?? item.label
	const isSnippet = item.insertTextFormat === 2

	return {
		label: item.label,
		...(item.kind !== undefined && COMPLETION_KINDS[item.kind] ? { type: COMPLETION_KINDS[item.kind] } : {}),
		...(item.detail ? { detail: item.detail } : {}),
		...(item.sortText ? { boost: 0 } : {}),
		// Snippet placeholders (`${1:body}`) would be inserted literally, so the
		// placeholders are stripped rather than shown as noise.
		apply: isSnippet ? stripSnippetPlaceholders(insert) : insert,
		...(documentationOf(item) ? { info: () => renderInfo(documentationOf(item)) } : {})
	}
}

function documentationOf(item: CompletionItem): string {
	const documentation = item.documentation
	if (!documentation) {
		return ''
	}
	return typeof documentation === 'string' ? documentation : documentation.value
}

function renderInfo(text: string): HTMLElement {
	// Obsidian's global `createDiv` builds a detached element against the
	// active document, so this stays correct in a popout window.
	const element = createDiv({ cls: 'tinymist-completion-info' })
	element.textContent = text
	return element
}

/**
 * Converts an LSP snippet to plain text.
 *
 * `${1:name}` becomes `name`, `$0` disappears. Implementing real snippet
 * expansion would mean reimplementing CodeMirror's snippet engine against
 * LSP's grammar; inserting readable text is the honest smaller thing.
 */
export function stripSnippetPlaceholders(snippet: string): string {
	// An escaped `\$` is a literal dollar and must not be read as a tabstop, so
	// it is parked behind a sentinel before the tabstop rules run and restored
	// afterwards. Doing the unescape last would turn `\$5` into a bare
	// backslash.
	const ESCAPED_DOLLAR = '\u0000tinymist-dollar\u0000'

	return snippet
		.replace(/\\\$/g, ESCAPED_DOLLAR)
		.replace(/\$\{\d+:([^}]*)\}/g, '$1')
		.replace(/\$\{\d+\|([^,|]*)(?:,[^|]*)?\|\}/g, '$1')
		.replace(/\$\{\d+\}/g, '')
		.replace(/\$\d+/g, '')
		.split(ESCAPED_DOLLAR)
		.join('$')
}

/* -------------------------------------------------------------------------- */
/* Hover                                                                      */
/* -------------------------------------------------------------------------- */

export interface HoverContext extends LanguageFeatureContext {
	/** Renders Markdown into `el` the way Obsidian renders a note. */
	renderMarkdown(markdown: string, el: HTMLElement, component: Component): Promise<void>
	/** Opens a file Tinymist resolved, in a new tab or in place of the document. */
	openLinkedFile(uri: string, newTab: boolean): void
}

export function createHoverExtension(context: HoverContext) {
	return hoverTooltip(async (view, pos): Promise<Tooltip | null> => {
		const client = context.getClient()
		const uri = context.getDocumentUri()
		if (!client || !uri || !client.supportsCapability('hoverProvider')) {
			return null
		}

		let hover: Hover | null
		try {
			hover = await client.request<Hover | null>(
				'textDocument/hover',
				{ textDocument: { uri }, position: offsetToPosition(view.state.doc, pos) },
				6_000
			)
		} catch (error) {
			context.logger.debug('Hover request failed', error)
			return null
		}

		const { markdown, linkedFile } = prepareHover(hoverText(hover))
		if (!markdown && !linkedFile) {
			return null
		}

		const range = hover?.range ? rangeToOffsets(view.state.doc, hover.range) : null

		return {
			pos: range?.from ?? pos,
			end: range?.to ?? pos,
			above: true,
			create: (tooltipView) => {
				const dom = createDiv({ cls: 'tinymist-hover' })
				// Obsidian's renderer, never `innerHTML`: hover content comes from
				// the document, which is untrusted input, and the renderer
				// sanitizes it the way it sanitizes a note.
				const component = new Component()
				component.load()
				if (markdown) {
					const body = dom.createDiv({ cls: 'tinymist-hover-body markdown-rendered' })
					context
						.renderMarkdown(markdown, body, component)
						.then(() => tooltipView.requestMeasure())
						.catch((error: unknown) => {
							context.logger.debug('Hover rendering failed', error)
							body.textContent = markdown
						})
				}
				if (linkedFile) {
					const action = dom.createDiv({ cls: 'tinymist-hover-actions' }).createEl('button', {
						cls: 'tinymist-hover-action',
						text: 'Open in new tab'
					})
					action.addEventListener('click', (event) => {
						event.preventDefault()
						context.openLinkedFile(linkedFile, true)
					})
				}
				return { dom, destroy: () => component.unload() }
			}
		}
	})
}

export interface PreparedHover {
	/** What is left to render once Tinymist's command links are taken out. */
	readonly markdown: string
	/** The file a path hover names, offered as an action of the plugin's own. */
	readonly linkedFile: string | null
}

/** A Markdown link to a VS Code command, `[label](command:name?args)`. */
const COMMAND_LINK = /\[([^\]]*)\]\(command:([\w.-]+)(?:\?([^)\s]*))?\)/g

/**
 * Takes out the `command:` links Tinymist writes for VS Code, which mean
 * nothing here and printed their whole percent-encoded URI.
 *
 * A path hover ends with `[Open in Tab](command:tinymist.openInternal?…) |
 * [Open Externally](command:tinymist.openExternal?…)`. The file the first one
 * names becomes {@link PreparedHover.linkedFile}; the line, and the rule above
 * it, go. Obsidian has no public API for opening a file in its system app, so
 * Open Externally is dropped. Any other command link keeps only its label.
 */
export function prepareHover(markdown: string): PreparedHover {
	let linkedFile: string | null = null
	const lines: string[] = []
	for (const line of markdown.split('\n')) {
		if (!line.includes('](command:')) {
			lines.push(line)
			continue
		}
		const rest = line.replace(COMMAND_LINK, (_link, label: string, command: string, args: string | undefined) => {
			if (command === 'tinymist.openInternal') {
				linkedFile ??= commandFileArgument(args)
				return ''
			}
			return command === 'tinymist.openExternal' ? '' : label
		})
		// What separated the links is all that is left of an actions line.
		if (rest.replace(/[\s|]/g, '') !== '') {
			lines.push(rest)
		}
	}
	// The rule Tinymist puts above the actions, now above nothing.
	while (lines.length > 0 && /^\s*(---+|\*\*\*+)?\s*$/.test(lines[lines.length - 1] ?? '')) {
		lines.pop()
	}
	return { markdown: lines.join('\n').trim(), linkedFile }
}

/** The `file:` URI a command link carries as its percent-encoded JSON arguments. */
function commandFileArgument(args: string | undefined): string | null {
	if (!args) {
		return null
	}
	try {
		const parsed: unknown = JSON.parse(decodeURIComponent(args))
		const first: unknown = Array.isArray(parsed) ? parsed[0] : parsed
		return typeof first === 'string' && first.startsWith('file:') ? first : null
	} catch {
		return null
	}
}

export function hoverText(hover: Hover | null): string {
	if (!hover) {
		return ''
	}
	const { contents } = hover
	const parts = Array.isArray(contents) ? contents : [contents]
	return parts
		.map((part) => (typeof part === 'string' ? part : part.value))
		.join('\n')
		.trim()
}

/* -------------------------------------------------------------------------- */
/* Formatting                                                                 */
/* -------------------------------------------------------------------------- */

/** Applies `textDocument/formatting` edits, or reports why it could not. */
export async function requestFormattingEdits(client: TinymistClient, uri: string): Promise<TextEdit[]> {
	if (!client.supportsCapability('documentFormattingProvider')) {
		return []
	}
	const edits = await client.request<TextEdit[] | null>('textDocument/formatting', {
		textDocument: { uri },
		options: { tabSize: 2, insertSpaces: true }
	})
	return edits ?? []
}
