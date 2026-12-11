import { ItemView, setIcon, type WorkspaceLeaf } from 'obsidian'

import type { Logger } from '../shared/logging'
import type { VaultPath } from '../shared/paths'
import type { OutlineHeading } from '../typst/outline/outline'

export const TYPST_OUTLINE_VIEW_TYPE = 'typst-outline'

/**
 * The headings of the Typst document being edited, in a sidebar leaf.
 *
 * This is a view of the plugin's own because Obsidian's Outline cannot be fed
 * one. Its public API has no outline surface at all, and the headings it shows
 * come from `MetadataCache`, which a plugin can read but not write and which
 * Obsidian fills only by parsing Markdown.
 *
 * It follows the active Typst editor the way Obsidian's Outline follows the
 * active note: the runtime decides which document that is and calls
 * {@link follow}, and edits arrive through {@link documentChanged}.
 *
 * The tree is built with Obsidian's own `tree-item` classes, which is what
 * makes it look like the core Outline in any theme, and follows the WAI-ARIA
 * tree pattern for the keyboard: one tab stop, arrows to move and fold, Enter
 * to jump.
 */

export interface TypstOutlineHost {
	/** The document to show when the view opens, or `null` for none. */
	currentDocument(): VaultPath | null
	/** The document's headings, or `null` while Tinymist cannot answer. */
	requestOutline(vaultPath: VaultPath): Promise<OutlineHeading[] | null>
	/** Puts the caret on a heading and scrolls it into view. */
	revealHeading(vaultPath: VaultPath, heading: OutlineHeading): Promise<void>
	readonly logger: Logger
}

/**
 * How long edits settle before the outline asks again. The editor already
 * holds its text back 150 ms before Tinymist sees it, so a heading typed in one
 * burst is asked about once, about half a second after the last key.
 */
const REFRESH_DEBOUNCE_MS = 300

/**
 * A heading's identity across refreshes, so a folded heading stays folded
 * while the document is edited around it. Built from titles rather than
 * positions, which change with every line typed above them; the occurrence
 * count tells apart two siblings with the same title.
 */
export function headingKey(parentKey: string, title: string, occurrence: number): string {
	return `${parentKey}/${occurrence}:${title}`
}

export class TypstOutlineView extends ItemView {
	private vaultPath: VaultPath | null = null
	private headings: readonly OutlineHeading[] = []
	private readonly collapsed = new Set<string>()
	/** The item that takes the tree's single tab stop. */
	private focusKey: string | null = null
	private treeEl: HTMLElement | null = null
	/** The heading each shown item stands for, by its `data-key`. */
	private readonly headingsByKey = new Map<string, OutlineHeading>()
	private refreshTimer: number | null = null
	/** Drops answers that arrive after a newer request was sent. */
	private generation = 0

	constructor(
		leaf: WorkspaceLeaf,
		private readonly host: TypstOutlineHost
	) {
		super(leaf)
		this.navigation = false
	}

	override getViewType(): string {
		return TYPST_OUTLINE_VIEW_TYPE
	}

	override getIcon(): string {
		return 'list-tree'
	}

	override getDisplayText(): string {
		return 'Typst outline'
	}

	override async onOpen(): Promise<void> {
		this.contentEl.empty()
		this.contentEl.addClass('tinymist-outline')
		// Delegated, and registered once: the tree is rebuilt on every refresh,
		// and a listener registered per item would outlive its element until
		// the view closed.
		this.registerDomEvent(this.contentEl, 'click', (event) => {
			this.onClick(event)
		})
		this.registerDomEvent(this.contentEl, 'keydown', (event) => {
			this.onKeyDown(event)
		})
		this.vaultPath = this.host.currentDocument()
		await this.refresh()
	}

	override async onClose(): Promise<void> {
		this.cancelRefresh()
		this.generation += 1
		this.treeEl = null
		this.contentEl.empty()
	}

	/* ---------------------------------------------------------------------- */
	/* Driven by the runtime                                                  */
	/* ---------------------------------------------------------------------- */

	/** Shows another document's outline, or none. */
	follow(vaultPath: VaultPath | null): void {
		if (vaultPath === this.vaultPath) {
			return
		}
		this.vaultPath = vaultPath
		this.headings = []
		this.collapsed.clear()
		this.focusKey = null
		this.cancelRefresh()
		void this.refresh()
	}

	/** The document's text changed; ask again once typing settles. */
	documentChanged(vaultPath: VaultPath): void {
		if (vaultPath !== this.vaultPath) {
			return
		}
		this.cancelRefresh()
		this.refreshTimer = window.setTimeout(() => {
			this.refreshTimer = null
			void this.refresh()
		}, REFRESH_DEBOUNCE_MS)
	}

	/** Asks Tinymist for the headings now, and redraws. */
	async refresh(): Promise<void> {
		const vaultPath = this.vaultPath
		const generation = ++this.generation
		if (vaultPath === null) {
			this.headings = []
			this.renderMessage('Open a Typst document to see its outline.')
			return
		}

		let headings: OutlineHeading[] | null
		try {
			headings = await this.host.requestOutline(vaultPath)
		} catch (error) {
			if (generation !== this.generation) {
				return
			}
			this.host.logger.debug('Outline request failed', error)
			// A failed refresh keeps the last good outline: it is far more
			// useful mid-edit than an error that the next keystroke clears.
			if (this.headings.length === 0) {
				this.renderMessage('Tinymist could not read the outline.')
			}
			return
		}

		if (generation !== this.generation) {
			return
		}
		if (headings === null) {
			if (this.headings.length === 0) {
				this.renderMessage('Waiting for Tinymist…')
			}
			return
		}
		this.headings = headings
		this.render()
	}

	/* ---------------------------------------------------------------------- */
	/* Rendering                                                              */
	/* ---------------------------------------------------------------------- */

	private renderMessage(message: string): void {
		this.treeEl = null
		this.contentEl.empty()
		this.contentEl.createDiv({ cls: 'pane-empty', text: message })
	}

	private render(): void {
		if (this.headings.length === 0) {
			this.renderMessage('No headings in this document.')
			return
		}

		// Redrawing must not pull focus out of the editor while the user types,
		// but must keep it on the same heading when it was already in the tree.
		const hadFocus = this.treeEl?.contains(this.treeEl.ownerDocument.activeElement) ?? false

		this.contentEl.empty()
		const name = this.vaultPath?.slice(this.vaultPath.lastIndexOf('/') + 1) ?? ''
		const tree = this.contentEl.createDiv({
			cls: 'tinymist-outline-tree',
			attr: { role: 'tree', 'aria-label': `Outline of ${name}` }
		})
		this.treeEl = tree
		this.headingsByKey.clear()
		this.renderLevel(tree, this.headings, '')

		const items = this.items()
		const target = items.find((item) => item.dataset.key === this.focusKey) ?? items[0]
		if (target) {
			this.setTabStop(target)
			if (hadFocus) {
				target.focus()
			}
		}
	}

	private renderLevel(parent: HTMLElement, headings: readonly OutlineHeading[], parentKey: string): void {
		const seen = new Map<string, number>()
		headings.forEach((heading, index) => {
			const occurrence = seen.get(heading.title) ?? 0
			seen.set(heading.title, occurrence + 1)
			const key = headingKey(parentKey, heading.title, occurrence)
			const hasChildren = heading.children.length > 0
			const isCollapsed = hasChildren && this.collapsed.has(key)

			const itemEl = parent.createDiv({ cls: 'tree-item', attr: { role: 'none' } })
			itemEl.toggleClass('is-collapsed', isCollapsed)

			const selfEl = itemEl.createDiv({
				cls: 'tree-item-self is-clickable tinymist-outline-item',
				attr: {
					role: 'treeitem',
					tabindex: '-1',
					'aria-level': String(heading.level),
					'aria-setsize': String(headings.length),
					'aria-posinset': String(index + 1),
					'data-key': key
				}
			})
			if (hasChildren) {
				selfEl.addClass('mod-collapsible')
				selfEl.setAttr('aria-expanded', String(!isCollapsed))
				// Only a pointer target: the keyboard folds with the arrows, so
				// a second tab stop per heading would only get in the way.
				const toggle = selfEl.createDiv({ cls: 'tree-item-icon collapse-icon', attr: { 'aria-hidden': 'true' } })
				toggle.toggleClass('is-collapsed', isCollapsed)
				setIcon(toggle, 'right-triangle')
			}
			selfEl.createDiv({ cls: 'tree-item-inner', text: heading.title })
			this.headingsByKey.set(key, heading)

			if (hasChildren && !isCollapsed) {
				const childrenEl = itemEl.createDiv({ cls: 'tree-item-children', attr: { role: 'none' } })
				this.renderLevel(childrenEl, heading.children, key)
			}
		})
	}

	/* ---------------------------------------------------------------------- */
	/* Interaction                                                            */
	/* ---------------------------------------------------------------------- */

	private activate(itemEl: HTMLElement): void {
		const heading = this.headingsByKey.get(itemEl.dataset.key ?? '')
		const vaultPath = this.vaultPath
		this.setTabStop(itemEl)
		if (heading && vaultPath) {
			void this.host.revealHeading(vaultPath, heading)
		}
	}

	private onClick(event: MouseEvent): void {
		const target = eventElement(event)
		const itemEl = target?.closest<HTMLElement>('[role="treeitem"]')
		if (!target || !itemEl) {
			return
		}
		if (target.closest('.collapse-icon')) {
			this.setCollapsed(itemEl.dataset.key ?? '', itemEl.getAttr('aria-expanded') === 'true')
			return
		}
		this.activate(itemEl)
	}

	private setCollapsed(key: string, collapsed: boolean): void {
		if (collapsed) {
			this.collapsed.add(key)
		} else {
			this.collapsed.delete(key)
		}
		this.focusKey = key
		this.render()
	}

	/** Every heading currently shown, in reading order. */
	private items(): HTMLElement[] {
		return this.treeEl ? Array.from(this.treeEl.querySelectorAll<HTMLElement>('[role="treeitem"]')) : []
	}

	private setTabStop(itemEl: HTMLElement): void {
		for (const item of this.items()) {
			item.setAttr('tabindex', item === itemEl ? '0' : '-1')
		}
		this.focusKey = itemEl.dataset.key ?? null
	}

	private moveFocus(itemEl: HTMLElement | undefined): void {
		if (itemEl) {
			this.setTabStop(itemEl)
			itemEl.focus()
		}
	}

	private onKeyDown(event: KeyboardEvent): void {
		const items = this.items()
		const current = eventElement(event)?.closest<HTMLElement>('[role="treeitem"]') ?? null
		if (!current) {
			return
		}
		const index = items.indexOf(current)
		const key = current.dataset.key ?? ''
		const expanded = current.getAttr('aria-expanded')

		switch (event.key) {
			case 'ArrowDown':
				this.moveFocus(items[index + 1])
				break
			case 'ArrowUp':
				this.moveFocus(items[index - 1])
				break
			case 'Home':
				this.moveFocus(items[0])
				break
			case 'End':
				this.moveFocus(items[items.length - 1])
				break
			case 'ArrowRight':
				if (expanded === 'false') {
					this.setCollapsed(key, false)
				} else if (expanded === 'true') {
					this.moveFocus(items[index + 1])
				}
				break
			case 'ArrowLeft':
				if (expanded === 'true') {
					this.setCollapsed(key, true)
				} else {
					this.moveFocus(this.parentOf(current))
				}
				break
			case 'Enter':
			case ' ':
				this.activate(current)
				break
			default:
				return
		}
		event.preventDefault()
	}

	private parentOf(itemEl: HTMLElement): HTMLElement | undefined {
		const parentItem = itemEl.parentElement?.parentElement?.closest('.tree-item')
		return parentItem?.querySelector<HTMLElement>(':scope > [role="treeitem"]') ?? undefined
	}

	private cancelRefresh(): void {
		if (this.refreshTimer !== null) {
			window.clearTimeout(this.refreshTimer)
			this.refreshTimer = null
		}
	}
}

/**
 * The element an event happened on. Obsidian's `instanceOf` rather than
 * `instanceof`, which is false for an element in a popout window, since that
 * window has a constructor of its own.
 */
function eventElement(event: UIEvent): HTMLElement | null {
	const node = event.targetNode
	return node?.instanceOf(HTMLElement) ? node : null
}
