import { Notice, TFile, type App, type Plugin, type TFolder, type WorkspaceLeaf } from 'obsidian'

import { DataFileEditorView, DATA_FILE_EDITOR_VIEW_TYPE } from '../editor/data-file-editor-view'
import { requestFormattingEdits } from '../editor/language-features'
import { SourceEditorView } from '../editor/source-editor-view'
import { TypstEditorView, TYPST_EDITOR_VIEW_TYPE } from '../editor/typst-editor-view'
import { TypstOutlineView, TYPST_OUTLINE_VIEW_TYPE } from '../outline/typst-outline-view'
import { resolveDesktopHost, type DesktopHost } from '../platform/desktop'
import { PreviewController, type PreviewSession } from '../preview/preview-controller'
import {
	TypstPreviewView,
	TYPST_PREVIEW_VIEW_TYPE,
	shouldRetargetPreview,
	type PreviewThemeOverride,
	type PreviewViewState
} from '../preview/typst-preview-view'
import { DEFAULT_SETTINGS, migrateSettings, type TypstSettings } from '../settings/settings'
import { TypstError, asTypstError } from '../shared/errors'
import { LogSink, Logger } from '../shared/logging'
import { extensionOf, fileUriToAbsolutePath, absoluteToVaultPath, type VaultPath } from '../shared/paths'
import { PdfExporter, announceExport } from '../typst/compiler/export'
import { DiagnosticsStore } from '../typst/diagnostics/store'
import { DocumentSession } from '../typst/documents/session'
import { requestOutline, type OutlineHeading } from '../typst/outline/outline'
import { resolveMainDocument, type MainDocumentSource } from '../typst/project/main-document'
import { describeProject, resolveProject, vaultFileSystem, type TypstProject } from '../typst/project/project'
import type { TinymistClient } from '../typst/tinymist/client'
import type { InvertColorsStrategy, TinymistInitOptions } from '../typst/tinymist/config'
import { TinymistManager, type TinymistState } from '../typst/tinymist/manager'
import {
	TINYMIST_COMMAND,
	TINYMIST_NOTIFICATION,
	type CompileStatusParams,
	type WordsCount,
	type PreviewJumpInfo,
	type PublishDiagnosticsParams,
	type ShowDocumentParams
} from '../typst/tinymist/protocol'
import { compileStatusNames, describeCompileProblem, shouldPinMain } from './compile-target'
import { BIBLATEX_EXTENSION, DATA_EXTENSIONS, HAYAGRIVA_EXTENSIONS, TYPST_EXTENSION } from './constants'
import { ExtensionClaims, describeConflicts } from './extension-claims'
import { openLinkedFile, type LinkedFilePlacement } from './linked-files'
import { createFile, defaultNewFileFolder, isFolder, reopenOutsideMarkdown, restoreTypedExtension } from './new-file'
import { StatusBarItem, type CompilePhase } from './status-bar'

/**
 * Where a newly opened preview goes: beside the editor, or in its place.
 *
 * `here` exists for narrow windows, where a split leaves neither pane usable.
 */
export type PreviewLocation = 'split' | 'here'

/**
 * Wires the subsystems together and owns their lifetimes.
 *
 * `main.ts` composes; this coordinates. Every resource acquired here is
 * released in {@link unload}, which is what makes disabling the plugin leave
 * Obsidian exactly as it was found.
 */
export class TypstRuntime {
	private settings: TypstSettings = { ...DEFAULT_SETTINGS }

	private readonly logSink = new LogSink()
	private readonly logger: Logger
	private readonly diagnostics = new DiagnosticsStore()
	private readonly previews = new PreviewController(new Logger(this.logSink, 'preview'))

	private host: DesktopHost | null = null
	private session: DocumentSession | null = null
	private manager: TinymistManager | null = null
	private exporter: PdfExporter | null = null
	private statusBar: StatusBarItem | null = null

	private compilePhase: CompilePhase = 'idle'
	private wordCount: WordsCount | null = null
	/** Path of the document the latest compile status was for, as Tinymist reports it. */
	private compiledPath: string | null = null
	/** Each document's main document, as last worked out. See {@link mainDocumentFor}. */
	private readonly mainDocuments = new Map<VaultPath, VaultPath>()
	/**
	 * The document last sent with `tinymist.pinMain`. `undefined` means not
	 * known, as with a new client or once a primary preview has taken the
	 * compiler, so the next sync pins whatever it finds.
	 */
	private pinnedMain: VaultPath | undefined = undefined
	/** Serializes pins, so a slow one cannot land after a newer one. */
	private pinning: Promise<void> = Promise.resolve()
	private startupError: TypstError | null = null
	/** Disposers for notification subscriptions bound to the current client. */
	private clientSubscriptions: (() => void)[] = []
	/**
	 * The document outline views show: the Typst editor the user was last in.
	 * Kept here rather than read off the workspace when needed, because by the
	 * time an outline asks, the focus is usually on the outline itself.
	 */
	private outlineTarget: VaultPath | null = null
	/** Extensions this plugin opens, as opposed to ones another plugin got first. */
	private readonly extensions: ExtensionClaims
	/** Conflicts found since the last notice, so one notice covers all of them. */
	private unannouncedConflicts: string[] = []
	/** Files created as Markdown and renamed to the extension typed for them. */
	private readonly retypedFiles = new WeakSet<TFile>()

	constructor(
		private readonly app: App,
		private readonly plugin: Plugin
	) {
		this.logger = new Logger(this.logSink, 'plugin')
		this.extensions = new ExtensionClaims((extensions, viewType) => {
			this.plugin.registerExtensions(extensions, viewType)
		})
	}

	/* ---------------------------------------------------------------------- */
	/* Lifecycle                                                              */
	/* ---------------------------------------------------------------------- */

	async load(): Promise<void> {
		this.settings = migrateSettings(await this.plugin.loadData())
		this.logSink.setLevel(this.settings.logLevel)

		try {
			this.host = resolveDesktopHost(this.app)
		} catch (error) {
			// Mobile or a non-filesystem vault: the plugin stays inert rather
			// than registering views it cannot serve.
			this.startupError = asTypstError(error, 'platform-unsupported')
			this.logger.error('Tinymist cannot run here', this.startupError.message)
			return
		}

		this.session = new DocumentSession(this.host.vaultBasePath, this.logger.child('documents'))
		this.exporter = new PdfExporter(this.app.vault, this.logger.child('export'))
		this.manager = this.createManager(this.host)

		this.registerViews()
		this.registerWorkspaceEvents()
		this.announceConflicts()

		this.diagnostics.onChange((vaultPath) => {
			this.forEachSourceView((view) => {
				if (view.vaultPath === vaultPath) {
					view.refreshDiagnostics()
				}
			})
			this.updateStatusBar()
			this.forEachPreviewView((view) => view.refreshCompileProblem())
		})
	}

	/**
	 * Synchronous teardown. Obsidian does not await `onunload`, so anything
	 * that must not outlive the plugin is torn down without awaiting.
	 */
	unload(): void {
		this.disposeClientSubscriptions()
		this.session?.closeAll()
		this.previews.forgetAll()
		this.diagnostics.clearAll()
		// Kills the child process outright; a graceful handshake would not
		// finish before Obsidian tears the plugin down.
		this.manager?.unload()
		this.manager = null
		this.session = null
		this.statusBar?.detach()
		this.statusBar = null
	}

	/* ---------------------------------------------------------------------- */
	/* Registration                                                           */
	/* ---------------------------------------------------------------------- */

	attachStatusBar(element: HTMLElement): void {
		this.statusBar = new StatusBarItem(element)
		this.plugin.registerDomEvent(element, 'click', () => {
			void this.onStatusBarClicked()
		})
		this.updateStatusBar()
	}

	private registerViews(): void {
		// What every editor needs to keep Tinymist in step with its buffer.
		const documentSync = {
			getDiagnostics: (vaultPath: VaultPath) => (this.settings.showDiagnostics ? this.diagnostics.get(vaultPath) : []),
			onDocumentChanged: (vaultPath: VaultPath, text: string) => {
				this.session?.change(vaultPath, text)
				this.forEachOutline((view) => view.documentChanged(vaultPath))
			},
			onDocumentClosed: (vaultPath: VaultPath) => {
				this.session?.close(vaultPath)
				this.diagnostics.clear(vaultPath)
				if (this.outlineTarget === vaultPath) {
					this.setOutlineTarget(null)
				}
			}
		}

		this.plugin.registerView(TYPST_EDITOR_VIEW_TYPE, (leaf: WorkspaceLeaf) => {
			const view: TypstEditorView = new TypstEditorView(leaf, {
				...documentSync,
				logger: this.logger.child('editor'),
				getClient: () => this.manager?.getClient() ?? null,
				// This editor's own document, not the active one: a path hovered
				// in a split that is not focused must resolve against its own file.
				getDocumentUri: () => (view.vaultPath && this.session ? this.session.uriFor(view.vaultPath) : null),
				openLinkedFile: (uri, newTab) => {
					void this.openLinkedFile(uri, newTab ? 'tab' : leaf).catch((error: unknown) => {
						this.reportError(error)
					})
				},
				onDocumentOpened: (vaultPath, text) => {
					void this.onDocumentOpened(vaultPath, text)
				},
				onCursorMoved: (vaultPath, line, character) => {
					void this.onCursorMoved(vaultPath, line, character)
				},
				onTogglePreviewRequested: (vaultPath) => {
					void this.togglePreview(vaultPath).catch((error: unknown) => {
						this.reportError(error)
					})
				},
				onShowPreviewHereRequested: (vaultPath) => {
					void this.openPreview(vaultPath, 'here').catch((error: unknown) => {
						this.reportError(error)
					})
				}
			})
			return view
		})

		this.plugin.registerView(
			TYPST_PREVIEW_VIEW_TYPE,
			(leaf: WorkspaceLeaf) =>
				new TypstPreviewView(leaf, {
					logger: this.logger.child('preview'),
					resolvePreviewUrl: (vaultPath, themeOverride) => this.resolvePreviewUrl(vaultPath, themeOverride),
					releasePreview: (vaultPath, requester) => {
						this.releasePreview(vaultPath, requester)
					},
					previewStartsPinned: () => !this.settings.previewFollowsActiveDocument,
					openSource: (vaultPath) => this.openSource(vaultPath),
					describeCompileProblem: (vaultPath) => this.describeCompileProblem(vaultPath)
				})
		)

		this.plugin.registerView(
			TYPST_OUTLINE_VIEW_TYPE,
			(leaf: WorkspaceLeaf) =>
				new TypstOutlineView(leaf, {
					logger: this.logger.child('outline'),
					currentDocument: () => this.outlineTarget,
					requestOutline: (vaultPath) => this.requestOutline(vaultPath),
					revealHeading: (vaultPath, heading) => this.revealHeading(vaultPath, heading)
				})
		)

		this.plugin.registerView(
			DATA_FILE_EDITOR_VIEW_TYPE,
			(leaf: WorkspaceLeaf) =>
				new DataFileEditorView(leaf, {
					...documentSync,
					logger: this.logger.child('data-file'),
					// Registered, but without starting the server: a bibliography
					// or data file on its own gives Tinymist nothing to compile.
					// The session replays it once a document that reads it starts one.
					onDocumentOpened: (vaultPath, text) => {
						this.session?.open(vaultPath, text)
					}
				})
		)

		// Obsidian's own PDF view keeps `.pdf`, so an exported PDF opens exactly
		// like any other PDF in the vault.
		this.claimExtension(TYPST_EXTENSION, TYPST_EDITOR_VIEW_TYPE)
		this.claimExtension(BIBLATEX_EXTENSION, DATA_FILE_EDITOR_VIEW_TYPE)
		if (this.settings.openDataFiles) {
			this.claimDataFiles()
		}
	}

	private claimDataFiles(): void {
		for (const extension of DATA_EXTENSIONS) {
			this.claimExtension(extension, DATA_FILE_EDITOR_VIEW_TYPE)
		}
	}

	/**
	 * Claims an extension that another plugin may already have.
	 *
	 * Every claim is guarded, `.typ` included. Obsidian throws on a second
	 * claim, and an unguarded `.typ` claim used to abort loading the whole
	 * plugin with nothing but "Failed to load plugin" to show for it. Losing
	 * an extension now costs only that extension, and the user is told which.
	 */
	private claimExtension(extension: string, viewType: string): void {
		const { outcome, reason } = this.extensions.claim(extension, viewType)
		if (outcome === 'contested') {
			this.logger.warn(`Another plugin already opens .${extension} files; leaving them to it`, reason)
			this.unannouncedConflicts.push(extension)
		}
	}

	/** One notice for every conflict found since the last one, and none when there is none. */
	private announceConflicts(): void {
		const paragraphs = describeConflicts(this.unannouncedConflicts)
		this.unannouncedConflicts = []
		if (paragraphs.length > 0) {
			new Notice(paragraphs.join('\n\n'), 20_000)
		}
	}

	/** True when files with this extension open in one of this plugin's editors. */
	ownsExtension(extension: string): boolean {
		return this.extensions.owns(extension)
	}

	/** Extensions this plugin wants that another plugin opens instead. */
	getContestedExtensions(): string[] {
		return this.extensions.contestedExtensions()
	}

	/**
	 * Asks for each contested extension again, once the user has disabled the
	 * plugin that held it. Obsidian drops a plugin's extensions when it is
	 * disabled, so this needs no restart. A conflict that remains is not
	 * announced again: the settings row this is called from still shows it.
	 */
	retryContestedExtensions(): void {
		// Set only once the views are registered, i.e. on a platform the
		// plugin can serve at all.
		if (!this.session) {
			return
		}
		for (const extension of this.extensions.contestedExtensions()) {
			this.claimExtension(extension, extension === TYPST_EXTENSION ? TYPST_EDITOR_VIEW_TYPE : DATA_FILE_EDITOR_VIEW_TYPE)
		}
		this.unannouncedConflicts = []
	}

	private registerWorkspaceEvents(): void {
		// A click on a preview's tab moves the focus into the rendered document,
		// in the main window and in any popout window opened later.
		this.plugin.registerDomEvent(activeDocument, 'click', (event) => this.onTabHeaderClick(event))
		this.plugin.registerEvent(
			this.app.workspace.on('window-open', (win) => {
				this.plugin.registerDomEvent(win.doc, 'click', (event) => this.onTabHeaderClick(event))
			})
		)

		this.plugin.registerEvent(
			this.app.workspace.on('active-leaf-change', (leaf) => {
				this.updateStatusBar()
				void this.syncFollowingPreviews()
				this.syncPinnedMain()
				this.syncOutlineTarget(leaf)
			})
		)

		// `active-leaf-change` covers switching tabs; `file-open` covers the
		// same tab being pointed at another file, which does not change leaf.
		this.plugin.registerEvent(
			this.app.workspace.on('file-open', (file) => {
				void this.syncFollowingPreviews()
				this.syncPinnedMain()
				this.syncOutlineTarget(this.app.workspace.getMostRecentLeaf())
				// The tab Obsidian opens for a renamed file can finish loading
				// after the rename did, too late for the reopen that follows it.
				if (file && this.retypedFiles.has(file)) {
					void reopenOutsideMarkdown(this.app, file)
				}
			})
		)

		// `create` also fires once for every file while the vault loads; the
		// API's advice for skipping that is to register once the layout is ready.
		this.app.workspace.onLayoutReady(() => {
			this.plugin.registerEvent(
				this.app.vault.on('create', (file) => {
					if (file instanceof TFile) {
						void this.onFileCreated(file)
					}
				})
			)
		})

		// Obsidian's "New note" only ever makes Markdown, and its dropdown is
		// not extensible, so this is the supported way to offer a Typst file
		// where a user looks for one: the folder's context menu.
		this.plugin.registerEvent(
			this.app.workspace.on('file-menu', (menu, target) => {
				if (!isFolder(target)) {
					return
				}
				menu.addItem((item) => {
					item.setTitle('New Typst file')
						.setIcon('file-type')
						// The same section Obsidian puts its own "New note" and
						// "New folder" entries in, so this lands beside them
						// rather than at the bottom of the menu.
						.setSection('action-primary')
						.onClick(() => {
							void this.createFileIn(target)
						})
				})
				if (this.ownsExtension(BIBLATEX_EXTENSION)) {
					menu.addItem((item) => {
						item.setTitle('New BibLaTeX file')
							.setIcon('book-marked')
							.setSection('action-primary')
							.onClick(() => {
								void this.createFileIn(target, BIBLATEX_EXTENSION)
							})
					})
				}
				const hayagriva = HAYAGRIVA_EXTENSIONS[0]
				if (this.ownsExtension(hayagriva)) {
					menu.addItem((item) => {
						item.setTitle('New Hayagriva file')
							.setIcon('book-marked')
							.setSection('action-primary')
							.onClick(() => {
								void this.createFileIn(target, hayagriva)
							})
					})
				}
			})
		)

		this.plugin.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				if (file instanceof TFile) {
					this.onFileRenamed(oldPath, file.path)
					this.onProjectFilesChanged()
				}
			})
		)

		this.plugin.registerEvent(
			this.app.vault.on('delete', (file) => {
				if (file instanceof TFile) {
					this.session?.close(file.path)
					this.diagnostics.clear(file.path)
					this.onProjectFilesChanged()
				}
			})
		)
	}

	/** Turns `paper.typ.md`, made by Obsidian's quick switcher, into `paper.typ`. */
	private async onFileCreated(file: TFile): Promise<void> {
		try {
			if (await restoreTypedExtension(this.app, file, (extension) => this.ownsExtension(extension))) {
				this.retypedFiles.add(file)
			}
		} catch (error) {
			this.reportError(error)
		}
	}

	/**
	 * A rename can change the extension, so the old path decides. Renaming an
	 * open `refs.bib` to `refs.txt` has to close it: otherwise Tinymist keeps
	 * the buffer and citing documents compile against a file that is gone.
	 */
	private onFileRenamed(oldPath: VaultPath, newPath: VaultPath): void {
		if (!this.ownsExtension(extensionOf(oldPath))) {
			return
		}
		if (this.ownsExtension(extensionOf(newPath))) {
			this.session?.rename(oldPath, newPath)
		} else {
			this.session?.close(oldPath)
		}
		if (this.outlineTarget === oldPath) {
			this.setOutlineTarget(extensionOf(newPath) === TYPST_EXTENSION ? newPath : null)
		}
		// Tinymist does not retract diagnostics for a URI it stops seeing.
		this.diagnostics.clear(oldPath)
	}

	/**
	 * A rename or delete can change any document's main document, or remove
	 * the pinned one. The pin is forgotten as well as the cache: Obsidian
	 * fires no `file-open` for a rename, so nothing else would replace a pin
	 * on a path that no longer exists, and the focused document would go
	 * undiagnosed until focus moved.
	 */
	private onProjectFilesChanged(): void {
		this.mainDocuments.clear()
		this.pinnedMain = undefined
		this.syncPinnedMain()
	}

	private createManager(host: DesktopHost): TinymistManager {
		return new TinymistManager({
			host,
			logger: this.logger.child('tinymist'),
			getInitOptions: (): TinymistInitOptions => ({
				executablePath: this.settings.tinymistPath,
				projectRootStrategy: this.settings.projectRootStrategy,
				customProjectRoot: this.settings.customProjectRoot,
				vaultBasePath: host.vaultBasePath,
				formatterEnabled: this.settings.formatterEnabled,
				logLevel: this.settings.logLevel,
				systemFonts: this.settings.systemFonts,
				fontPaths: [],
				exportStagingDirectory: this.stagingDirectory
			}),
			onClientReady: (client) => this.bindClient(client),
			onClientGone: () => {
				this.disposeClientSubscriptions()
				this.session?.detach()
				this.previews.forgetAll()
				this.pinnedMain = undefined
			}
		})
	}

	/**
	 * Where Tinymist stages exported files before the plugin writes them into
	 * the vault. Inside the plugin's own config folder, so nothing lands in the
	 * user's notes and nothing is written outside the vault.
	 */
	private get stagingDirectory(): string {
		const host = this.host
		if (!host) {
			return ''
		}
		return `${host.vaultBasePath.replace(/\/+$/, '')}/${this.app.vault.configDir}/plugins/tinymist/.staging`
	}

	private bindClient(client: TinymistClient): void {
		this.disposeClientSubscriptions()
		// A new server has counted nothing yet.
		this.wordCount = null

		this.clientSubscriptions.push(
			client.onNotification('textDocument/publishDiagnostics', (params) => {
				this.onDiagnostics(params as PublishDiagnosticsParams)
			}),
			client.onNotification(TINYMIST_NOTIFICATION.compileStatus, (params) => {
				this.onCompileStatus(params as CompileStatusParams)
			}),
			client.onNotification(TINYMIST_NOTIFICATION.previewScrollSource, (params) => {
				void this.onPreviewScrollSource(params as PreviewJumpInfo)
			}),
			client.onNotification(TINYMIST_NOTIFICATION.previewDispose, (params) => {
				const taskId = (params as { taskId?: string } | undefined)?.taskId
				if (taskId && this.previews.forgetTask(taskId)?.isPrimary) {
					this.releaseCompiler()
				}
			})
		)

		this.session?.attach(client)
		this.pinnedMain = undefined
		this.compiledPath = null
		this.syncPinnedMain()
		this.updateStatusBar()
		// After `attach`, so the documents are open on the new server before
		// their outline is asked for.
		this.forEachOutline((view) => {
			void view.refresh()
		})
	}

	private disposeClientSubscriptions(): void {
		for (const dispose of this.clientSubscriptions) {
			dispose()
		}
		this.clientSubscriptions = []
	}

	/* ---------------------------------------------------------------------- */
	/* Notification handling                                                  */
	/* ---------------------------------------------------------------------- */

	private onDiagnostics(params: PublishDiagnosticsParams): void {
		const vaultPath = this.vaultPathForUri(params.uri)
		if (vaultPath === null) {
			// A document outside the vault, e.g. a Typst package source that an
			// import pulled in. Not ours to report on.
			return
		}
		this.diagnostics.set(vaultPath, params.diagnostics)
	}

	private onCompileStatus(params: CompileStatusParams): void {
		this.compiledPath = params.path
		if (params.status !== 'compiling') {
			for (const previewed of this.previews.trackedPaths()) {
				if (
					this.compileStatusNames(previewed, params.path) &&
					this.previews.noteCompile(previewed, params.status === 'compileSuccess')
				) {
					this.forEachPreviewView((view) => {
						if (view.getPreviewedPath() === previewed) {
							view.refreshCompileProblem()
						}
					})
				}
			}
		}
		switch (params.status) {
			case 'compiling':
				this.compilePhase = 'compiling'
				break
			case 'compileSuccess':
				this.compilePhase = 'success'
				break
			case 'compileError':
				this.compilePhase = 'error'
				break
		}
		if (params.wordsCount) {
			this.wordCount = params.wordsCount
		}
		this.updateStatusBar()
	}

	/** Preview to source: Tinymist asks us to reveal a location. */
	private async onPreviewScrollSource(jump: PreviewJumpInfo): Promise<void> {
		if (!jump.start) {
			return
		}
		const [line, character] = jump.start
		await this.revealSource(jump.filepath, line, character)
	}

	/**
	 * Answers `window/showDocument`. Tinymist uses it for the same
	 * preview-to-source jump when the custom notification is not enabled.
	 */
	private async handleShowDocument(params: ShowDocumentParams): Promise<{ success: boolean }> {
		// `external: true` asks for a browser. The plugin does not open
		// external URLs, so it declines rather than pretending it worked.
		if (params.external) {
			return { success: false }
		}

		const absolute = fileUriToAbsolutePath(params.uri)
		if (absolute === null) {
			return { success: false }
		}

		const start = params.selection?.start
		const revealed = await this.revealSource(absolute, start?.line ?? 0, start?.character ?? 0)
		return { success: revealed }
	}

	/**
	 * Puts the cursor at a source location, opening the document first if it is
	 * not already on screen. Shared by both preview-to-source paths.
	 */
	private async revealSource(absolutePath: string, line: number, character: number): Promise<boolean> {
		if (!this.settings.previewSyncEnabled) {
			return false
		}

		const host = this.host
		if (!host) {
			return false
		}

		// A location outside the vault is not ours to open. Tinymist can report
		// one when a document imports from a Typst package.
		const vaultPath = absoluteToVaultPath(host.vaultBasePath, absolutePath)
		if (vaultPath === null) {
			this.logger.debug('Ignoring a source jump outside the vault')
			return false
		}

		return await this.revealInEditor(vaultPath, line, character, 'preview')
	}

	/**
	 * Puts the caret at a position in a document's editor, opening the
	 * document first if no tab shows it.
	 */
	private async revealInEditor(vaultPath: VaultPath, line: number, character: number, origin: 'preview' | 'outline'): Promise<boolean> {
		const open = this.findEditorFor(vaultPath)
		if (open) {
			// From the outline the sidebar has the focus, and the editor's tab
			// may not be the one in front.
			if (origin === 'outline') {
				this.app.workspace.setActiveLeaf(open.leaf, { focus: true })
			}
			open.revealPosition(line, character, origin)
			return true
		}

		await this.openSource(vaultPath)
		const opened = this.findEditorFor(vaultPath)
		opened?.revealPosition(line, character, origin)
		return opened !== null
	}

	/** Source to preview: the caret moved, so nudge the rendered page. */
	private async onCursorMoved(vaultPath: VaultPath, line: number, character: number): Promise<void> {
		if (!this.settings.previewSyncEnabled) {
			return
		}
		const client = this.manager?.getClient()
		const session = this.session
		const previewed = this.knownMainDocumentFor(vaultPath)
		if (!client || !session || !this.previews.getSession(previewed)) {
			return
		}
		await this.previews.scrollToSource(client, previewed, session.absolutePathFor(vaultPath), line, character)
	}

	private async onDocumentOpened(vaultPath: VaultPath, text: string): Promise<void> {
		const session = this.session
		if (!session) {
			return
		}

		// Register the buffer first so nothing is lost if the server is slow.
		session.open(vaultPath, text)
		this.updateStatusBar()
		if (this.activeEditor()?.vaultPath === vaultPath) {
			this.setOutlineTarget(vaultPath)
		}

		try {
			await this.ensureServer()
		} catch (error) {
			this.reportError(error)
			return
		}
		this.syncPinnedMain()
	}

	/* ---------------------------------------------------------------------- */
	/* Operations used by commands                                            */
	/* ---------------------------------------------------------------------- */

	async ensureServer(): Promise<TinymistClient> {
		if (this.startupError) {
			throw this.startupError
		}
		const manager = this.manager
		if (!manager) {
			throw new TypstError('tinymist-not-configured', 'The plugin is not initialized.')
		}
		return await manager.ensureStarted()
	}

	async restartServer(): Promise<void> {
		try {
			await this.manager?.restart()
			new Notice('Tinymist restarted')
		} catch (error) {
			this.reportError(error)
		}
	}

	/**
	 * Opens (or focuses) the preview for a document.
	 *
	 * What is previewed is the document's main document, so a chapter shows as
	 * part of the whole and renders with its citations resolved.
	 *
	 * A preview that is already open wins over the requested location: one
	 * Tinymist task serves one document, and a second frame on the same server
	 * would show the same page twice for no gain.
	 */
	async openPreview(documentPath: VaultPath, location: PreviewLocation = 'split'): Promise<void> {
		const vaultPath = await this.mainDocumentFor(documentPath)
		const existing = this.findPreviewFor(vaultPath)
		if (existing) {
			await this.app.workspace.revealLeaf(existing.leaf)
			return
		}

		const leaf = location === 'here' ? this.app.workspace.getLeaf(false) : this.previewSplitLeaf()
		await leaf.setViewState({
			type: TYPST_PREVIEW_VIEW_TYPE,
			active: true,
			state: { vaultPath }
		})
		await this.app.workspace.revealLeaf(leaf)
	}

	/**
	 * A leaf to split a preview into, reusing an idle one before making a new
	 * one so previewing several documents does not pile up tabs.
	 */
	private previewSplitLeaf(): WorkspaceLeaf {
		const idle = this.app.workspace
			.getLeavesOfType(TYPST_PREVIEW_VIEW_TYPE)
			.find((leaf) => leaf.view instanceof TypstPreviewView && !leaf.view.getPreviewedPath())
		return idle ?? this.app.workspace.getLeaf('split', 'vertical')
	}

	/**
	 * Re-points every unpinned preview at the document being edited, or at its
	 * main document. Moving between chapters of one project therefore leaves
	 * the preview where it is, rather than restarting it.
	 *
	 * Reads each leaf's stored state rather than its view: Obsidian defers the
	 * views of leaves that are not visible, so a background preview has no view
	 * object to ask and would otherwise come back showing a document the reader
	 * left long ago.
	 */
	private async syncFollowingPreviews(): Promise<void> {
		const editingPath = this.activeEditor()?.vaultPath
		if (!editingPath) {
			// The focus is on a preview, a Markdown note, or nothing at all.
			// None of those mean "stop showing what I was just editing".
			return
		}
		const activePath = await this.mainDocumentFor(editingPath)
		if (this.activeEditor()?.vaultPath !== editingPath) {
			// The reader moved on while the project was being read; the event
			// for where they went does this instead.
			return
		}

		const pinnedByDefault = !this.settings.previewFollowsActiveDocument
		for (const leaf of this.app.workspace.getLeavesOfType(TYPST_PREVIEW_VIEW_TYPE)) {
			const current = leaf.getViewState()
			const state = current.state as PreviewViewState | undefined
			if (!shouldRetargetPreview(state, activePath, pinnedByDefault)) {
				continue
			}

			void leaf
				.setViewState({
					...current,
					// The resolved pin is written back, so the leaf stops
					// depending on a setting the user may change later.
					state: { ...state, vaultPath: activePath, pinned: false }
				})
				.catch((error: unknown) => {
					this.logger.debug('Re-pointing a preview failed', error)
				})
		}
	}

	/**
	 * Stops a document's preview task unless another preview still shows it.
	 *
	 * Tasks are keyed by document and leaves are not: a pinned preview and a
	 * following one can land on the same file, and whichever leaves first must
	 * not take the other's server with it.
	 *
	 * Read from stored state, for the same reason {@link syncFollowingPreviews}
	 * does: a deferred leaf has no view to ask, and treating it as "not showing
	 * this document" would kill the server it is about to want back. The
	 * requester is excluded by leaf rather than by path, because its own stored
	 * state may still name the document it is in the middle of leaving.
	 */
	private releasePreview(vaultPath: VaultPath, requester: TypstPreviewView): void {
		const stillShown = this.app.workspace
			.getLeavesOfType(TYPST_PREVIEW_VIEW_TYPE)
			.some((leaf) => leaf !== requester.leaf && (leaf.getViewState().state as PreviewViewState | undefined)?.vaultPath === vaultPath)
		if (stillShown) {
			return
		}
		void this.stopPreview(vaultPath)
	}

	private async stopPreview(vaultPath: VaultPath): Promise<void> {
		const wasPrimary = this.previews.getSession(vaultPath)?.isPrimary === true
		await this.previews.stop(this.manager?.getClient() ?? null, vaultPath)
		if (wasPrimary) {
			this.releaseCompiler()
		}
	}

	/**
	 * After a primary preview ends, whether stopped here or disposed by
	 * Tinymist. The compiler stays locked on that task's document until
	 * something pins it elsewhere (verified against 0.15.8), so without a new
	 * pin an edit to any other file would go undiagnosed.
	 */
	private releaseCompiler(): void {
		this.pinnedMain = undefined
		this.syncPinnedMain()
	}

	/**
	 * The preview "Focus preview" acts on: the active one, or else the one
	 * showing the document being edited (or its main document). `null` when neither has a rendered
	 * document to focus.
	 */
	previewToFocus(): TypstPreviewView | null {
		const active = this.app.workspace.getActiveViewOfType(TypstPreviewView)
		const vaultPath = this.activeEditor()?.vaultPath
		// A chapter's preview shows its main document, so look it up by that.
		const preview = active ?? (vaultPath ? this.findPreviewFor(this.knownMainDocumentFor(vaultPath)) : null)
		return preview?.hasFrame() ? preview : null
	}

	/**
	 * Focuses a preview's document when its tab is clicked, so its keys work
	 * without running **Focus preview** first.
	 *
	 * Only a click on the tab: switching to the preview from the keyboard, or
	 * by any other route, leaves the focus in Obsidian, where its hotkeys still
	 * work. Keys pressed in the frame never reach Obsidian. Tab headers are not
	 * part of Obsidian's API, so they are recognised by the classes Obsidian and
	 * every theme style them by.
	 */
	private onTabHeaderClick(event: MouseEvent): void {
		if (event.button !== 0) {
			return
		}
		const node = event.targetNode
		const target = node?.instanceOf(HTMLElement) ? node : null
		const header = target?.closest('.workspace-tab-header')
		if (!header || target?.closest('.workspace-tab-header-inner-close-button')) {
			return
		}
		// After Obsidian has handled the click, which activates the tab and
		// focuses it.
		window.setTimeout(() => {
			const preview = this.app.workspace.getActiveViewOfType(TypstPreviewView)
			// The clicked tab is the active one, and in the same tab group.
			if (preview?.hasFrame() && header.closest('.workspace-tabs')?.contains(preview.containerEl)) {
				preview.focusFrame()
			}
		}, 0)
	}

	async focusPreview(preview: TypstPreviewView): Promise<void> {
		// Revealed first: activating the leaf afterwards would take the focus
		// back out of the frame.
		await this.app.workspace.revealLeaf(preview.leaf)
		preview.focusFrame()
	}

	async togglePreview(documentPath: VaultPath): Promise<void> {
		const vaultPath = await this.mainDocumentFor(documentPath)
		const existing = this.findPreviewFor(vaultPath)
		if (existing) {
			existing.leaf.detach()
			return
		}
		await this.openPreview(vaultPath)
	}

	private async resolvePreviewUrl(vaultPath: VaultPath, themeOverride: PreviewThemeOverride): Promise<string> {
		const client = await this.ensureServer()
		const session = this.session
		if (!session) {
			throw new TypstError('preview-unavailable', 'The plugin is not initialized.')
		}

		// The document has to be known to the server before it can be previewed,
		// otherwise unsaved text would not be reflected.
		if (!session.isOpen(vaultPath)) {
			const file = this.app.vault.getAbstractFileByPath(vaultPath)
			if (file instanceof TFile) {
				session.open(vaultPath, await this.app.vault.cachedRead(file))
			}
		}

		let preview: PreviewSession
		try {
			preview = await this.previews.start(client, vaultPath, session.absolutePathFor(vaultPath), {
				refreshOnType: this.settings.previewRefresh === 'onType',
				partialRendering: this.settings.previewPartialRendering,
				invertColors: this.resolveInvertColors(themeOverride)
			})
		} catch (error) {
			// Pins were held back while it was starting, and a start that failed
			// part way may still have moved the compiler.
			this.releaseCompiler()
			throw error
		}
		if (preview.isPrimary) {
			// Starting it moved the compiler onto this document, whatever was
			// pinned before.
			this.pinnedMain = undefined
		}
		return preview.url
	}

	/**
	 * Why a preview's frame is empty, when the reason is that its document has
	 * never compiled since the preview started.
	 */
	private describeCompileProblem(vaultPath: VaultPath): string | null {
		if (this.previews.renderState(vaultPath) !== 'failing') {
			return null
		}
		const root = this.projectFor(vaultPath).root
		const { errors } = this.diagnostics.summarizeWhere((path) => root.length === 0 || path.startsWith(`${root}/`))
		return describeCompileProblem(root, errors)
	}

	/**
	 * The file Tinymist should compile for a document: its project's entry
	 * point when that includes the document, and the document itself
	 * otherwise. See `typst/project/main-document.ts`.
	 */
	private async mainDocumentFor(vaultPath: VaultPath): Promise<VaultPath> {
		let main = vaultPath
		try {
			main = await resolveMainDocument(this.mainDocumentSource(), vaultPath, this.projectFor(vaultPath))
		} catch (error) {
			this.logger.debug('Working out the main document failed', error)
		}
		const known = this.knownMainDocumentFor(vaultPath)
		this.mainDocuments.set(vaultPath, main)
		if (known !== main) {
			if (main !== vaultPath) {
				this.logger.debug('Compiling through the main document', `${vaultPath} -> ${main}`)
			}
			// The status bar may have judged this document by itself, before
			// its main document was known, and a pin that does not change
			// triggers no compile that would correct it.
			this.updateStatusBar()
		}
		return main
	}

	/** {@link mainDocumentFor} without reading anything, for hot paths such as caret moves. */
	private knownMainDocumentFor(vaultPath: VaultPath): VaultPath {
		return this.mainDocuments.get(vaultPath) ?? vaultPath
	}

	private mainDocumentSource(): MainDocumentSource {
		const vault = this.app.vault
		return {
			exists: (vaultPath) => vault.getAbstractFileByPath(vaultPath) !== null,
			read: async (vaultPath) => {
				// An open buffer first: an `#include` typed into `main.typ` a
				// moment ago counts before it is saved, as it does for Tinymist.
				const open = this.session?.textOf(vaultPath) ?? null
				if (open !== null) {
					return open
				}
				const file = vault.getFileByPath(vaultPath)
				return file ? await vault.cachedRead(file) : null
			}
		}
	}

	/**
	 * Points Tinymist's compiler at the active document's main document, so a
	 * chapter is diagnosed as part of the whole document rather than alone.
	 *
	 * The active document is pinned even when it is its own main document.
	 * Unpinned, Tinymist compiles whichever document was last opened or edited,
	 * which is not necessarily the one on screen.
	 */
	private syncPinnedMain(): void {
		this.pinning = this.pinning
			.then(() => this.applyPinnedMain())
			.catch((error: unknown) => {
				this.logger.debug('Pinning the main document failed', error)
			})
	}

	private async applyPinnedMain(): Promise<void> {
		const activePath = this.activeEditor()?.vaultPath
		// No document in focus means nothing new to compile. See
		// `shouldPinMain` for the rest.
		if (!activePath || this.previews.holdsCompiler()) {
			return
		}
		const main = await this.mainDocumentFor(activePath)
		const client = this.manager?.getClient()
		const session = this.session
		if (!client || !session || !client.supportsCommand(TINYMIST_COMMAND.pinMain)) {
			return
		}
		// Decided only now: a preview can start while the project is being read.
		if (!shouldPinMain(main, this.pinnedMain, this.previews.holdsCompiler())) {
			return
		}
		await client.executeCommand(TINYMIST_COMMAND.pinMain, [session.absolutePathFor(main)], 10_000)
		this.pinnedMain = main
	}

	/**
	 * Turns a per-preview override, or the setting when there is none, into the
	 * strategy Tinymist takes. A dark page is produced by inverting, which is
	 * why "dark" maps to `always`.
	 */
	private resolveInvertColors(themeOverride: PreviewThemeOverride): InvertColorsStrategy {
		const theme = themeOverride ?? this.settings.previewTheme
		switch (theme) {
			case 'light':
				return 'never'
			case 'dark':
				return 'always'
			case 'follow-obsidian':
			default:
				return this.isDarkMode() ? 'always' : 'never'
		}
	}

	async exportPdf(vaultPath: VaultPath): Promise<void> {
		const exporter = this.exporter
		const session = this.session
		if (!exporter || !session) {
			return
		}

		try {
			const client = await this.ensureServer()
			const notice = new Notice('Exporting PDF…', 0)
			try {
				const outcome = await exporter.export(
					client,
					{
						sourceVaultPath: vaultPath,
						sourceAbsolutePath: session.absolutePathFor(vaultPath)
					},
					{
						exportFolder: this.settings.exportFolder,
						overwrite: this.settings.exportOverwrite
					}
				)
				announceExport(outcome)
			} finally {
				notice.hide()
			}
		} catch (error) {
			this.reportError(error)
		}
	}

	async formatDocument(view: TypstEditorView): Promise<void> {
		const vaultPath = view.vaultPath
		const session = this.session
		if (!vaultPath || !session) {
			return
		}
		if (!this.settings.formatterEnabled) {
			new Notice('The typst formatter is turned off in settings')
			return
		}

		try {
			const client = await this.ensureServer()

			// The edits' positions describe the document as it is now, so a
			// keystroke arriving while the request is in flight would make them
			// land in the wrong place. Snapshotting is cheaper than trying to
			// rebase them, and formatting is quick enough that a user rarely
			// notices the refusal.
			const before = view.getViewData()
			const edits = await requestFormattingEdits(client, session.uriFor(vaultPath))

			if (edits.length === 0) {
				new Notice('Nothing to reformat')
				return
			}

			if (view.getViewData() !== before) {
				new Notice('Document changed while formatting; nothing was applied')
				return
			}

			if (!view.applyTextEdits(edits)) {
				new Notice('The formatter returned edits that could not be applied')
			}
		} catch (error) {
			this.reportError(error)
		}
	}

	/**
	 * Shows the Typst outline in the right sidebar, where Obsidian's own
	 * Outline goes, reusing the leaf when one is already open.
	 */
	async openOutline(): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(TYPST_OUTLINE_VIEW_TYPE)[0]
		if (existing) {
			await this.app.workspace.revealLeaf(existing)
			return
		}
		const leaf = this.app.workspace.getRightLeaf(false)
		if (!leaf) {
			return
		}
		await leaf.setViewState({ type: TYPST_OUTLINE_VIEW_TYPE, active: true })
		await this.app.workspace.revealLeaf(leaf)
	}

	/** Reveals the source document for a preview, reusing an open tab. */
	async openSource(vaultPath: VaultPath): Promise<void> {
		const file = this.app.vault.getFileByPath(vaultPath)
		if (!file) {
			new Notice('That typst document is no longer in the vault')
			return
		}

		const open = this.findEditorFor(vaultPath)
		if (open) {
			await this.app.workspace.revealLeaf(open.leaf)
			open.focusEditor()
			return
		}

		await this.app.workspace.getLeaf(false).openFile(file)
	}

	/** Opens a file a Typst document links to, as resolved by Tinymist. */
	async openLinkedFile(uri: string, placement: LinkedFilePlacement): Promise<void> {
		const host = this.host
		if (!host) {
			return
		}
		await openLinkedFile(this.app, host.vaultBasePath, uri, placement)
	}

	/** Creates an empty file in a folder and opens it. */
	async createFileIn(folder: TFolder, extension: string = TYPST_EXTENSION): Promise<void> {
		try {
			await createFile(this.app, folder, extension)
		} catch (error) {
			this.reportError(error)
		}
	}

	/**
	 * Creates a file where Obsidian would put a new note, honouring the user's
	 * "Default location for new notes" setting.
	 */
	async createFileInDefaultFolder(extension: string = TYPST_EXTENSION): Promise<void> {
		await this.createFileIn(defaultNewFileFolder(this.app), extension)
	}

	/**
	 * Describes the project a document belongs to, and the main document it
	 * compiles through when that is another file, for the command palette.
	 */
	async describeProjectFor(vaultPath: VaultPath): Promise<string> {
		const root = `Project root: ${describeProject(this.projectFor(vaultPath))}`
		const main = await this.mainDocumentFor(vaultPath)
		return main === vaultPath ? root : `${root}\nCompiled as part of: ${main}`
	}

	private projectFor(vaultPath: VaultPath): TypstProject {
		return resolveProject(vaultFileSystem(this.app.vault), vaultPath, {
			strategy: this.settings.projectRootStrategy,
			customRoot: this.settings.customProjectRoot
		})
	}

	private compileStatusNames(vaultPath: VaultPath, reportedPath: string): boolean {
		return compileStatusNames(this.projectFor(vaultPath).root, vaultPath, reportedPath)
	}

	/* ---------------------------------------------------------------------- */
	/* Settings                                                               */
	/* ---------------------------------------------------------------------- */

	getSettings(): TypstSettings {
		return this.settings
	}

	async updateSettings(patch: Partial<TypstSettings>): Promise<void> {
		const restartKeys: (keyof TypstSettings)[] = [
			'tinymistPath',
			'projectRootStrategy',
			'customProjectRoot',
			'systemFonts',
			'formatterEnabled'
		]
		const needsRestart = restartKeys.some((key) => key in patch && patch[key] !== this.settings[key])

		// Normalized rather than merged raw. The settings framework hands values
		// back as `unknown`, so running the result through the same validation
		// that guards `loadData` keeps `data.json` valid no matter who wrote to
		// it, instead of leaving a bad value to be corrected on next load.
		this.settings = migrateSettings({ ...this.settings, ...patch })
		await this.plugin.saveData(this.settings)
		this.logSink.setLevel(this.settings.logLevel)

		if ('showDiagnostics' in patch) {
			this.forEachSourceView((view) => view.refreshDiagnostics())
		}

		// Claiming takes effect at once. Obsidian has no public way to hand an
		// extension back, so turning this off waits for the next start, which
		// the setting's description says. `session` is set only once the views
		// are registered, i.e. on a platform the plugin can serve at all.
		if (this.settings.openDataFiles && this.session) {
			// Runs on every settings change, which retries a contested data
			// extension each time; only a newly found conflict is announced.
			this.claimDataFiles()
			this.announceConflicts()
		} else if (!this.settings.openDataFiles) {
			// The user has chosen to leave these to the other plugin, so the
			// conflict is no longer one. Turning it back on announces it again.
			this.extensions.forget(DATA_EXTENSIONS)
		}

		// Tinymist reads most of this at initialize time, so a restart is the
		// honest way to apply it rather than pretending it took effect.
		if (needsRestart && this.manager?.getState().kind === 'ready') {
			await this.manager.restart()
		}
	}

	describeServerState(): string {
		const state: TinymistState | undefined = this.manager?.getState()
		if (this.startupError) {
			return this.startupError.headline
		}
		switch (state?.kind) {
			case 'ready':
				return 'Running'
			case 'starting':
				return 'Starting'
			case 'crashed':
				return 'Stopped unexpectedly'
			case 'failed':
				return state.error.headline
			default:
				return 'Not running'
		}
	}

	getDetectedVersion(): string | null {
		return this.manager?.getVersion()?.raw ?? null
	}

	getDetectedTypstVersion(): string | null {
		return this.manager?.getTypstVersion() ?? null
	}

	describeExecutable(): string {
		const state = this.manager?.getState()
		if (state?.kind === 'ready') {
			return `${state.executable.path} (${state.executable.source === 'path' ? 'found on PATH' : 'configured'})`
		}
		return this.settings.tinymistPath || 'not resolved yet'
	}

	/* ---------------------------------------------------------------------- */
	/* Helpers                                                                */
	/* ---------------------------------------------------------------------- */

	/** The active Typst editor, or `null` when the focus is elsewhere. */
	activeEditor(): TypstEditorView | null {
		const view = this.app.workspace.getActiveViewOfType(TypstEditorView)
		return view ?? null
	}

	private vaultPathForUri(uri: string): VaultPath | null {
		const host = this.host
		if (!host) {
			return null
		}
		const absolute = fileUriToAbsolutePath(uri)
		return absolute === null ? null : absoluteToVaultPath(host.vaultBasePath, absolute)
	}

	private findEditorFor(vaultPath: VaultPath): TypstEditorView | null {
		for (const leaf of this.app.workspace.getLeavesOfType(TYPST_EDITOR_VIEW_TYPE)) {
			// Deferred views mean `leaf.view` is not necessarily our class yet.
			if (leaf.view instanceof TypstEditorView && leaf.view.vaultPath === vaultPath) {
				return leaf.view
			}
		}
		return null
	}

	private findPreviewFor(vaultPath: VaultPath): TypstPreviewView | null {
		for (const leaf of this.app.workspace.getLeavesOfType(TYPST_PREVIEW_VIEW_TYPE)) {
			if (leaf.view instanceof TypstPreviewView && leaf.view.getPreviewedPath() === vaultPath) {
				return leaf.view
			}
		}
		return null
	}

	private forEachPreviewView(callback: (view: TypstPreviewView) => void): void {
		for (const leaf of this.app.workspace.getLeavesOfType(TYPST_PREVIEW_VIEW_TYPE)) {
			if (leaf.view instanceof TypstPreviewView) {
				callback(leaf.view)
			}
		}
	}

	/* ---------------------------------------------------------------------- */
	/* Outline                                                                */
	/* ---------------------------------------------------------------------- */

	/**
	 * Decides what the outline shows after the focus moves, the way Obsidian's
	 * Outline does for notes: a Typst editor is followed, and any other file
	 * in the main area clears it. Focus moving to a sidebar, the outline
	 * itself included, or to a Typst preview changes nothing, so the outline
	 * can be used without losing the document it is showing.
	 */
	private syncOutlineTarget(leaf: WorkspaceLeaf | null): void {
		const view = leaf?.view
		if (view instanceof TypstEditorView) {
			this.setOutlineTarget(view.vaultPath)
			return
		}
		if (!leaf || leaf.getRoot() !== this.app.workspace.rootSplit || view instanceof TypstPreviewView) {
			return
		}
		this.setOutlineTarget(null)
	}

	private setOutlineTarget(vaultPath: VaultPath | null): void {
		this.outlineTarget = vaultPath
		this.forEachOutline((view) => view.follow(vaultPath))
	}

	private async requestOutline(vaultPath: VaultPath): Promise<OutlineHeading[] | null> {
		const client = this.manager?.getClient()
		const session = this.session
		if (!client || !session) {
			return null
		}
		return await requestOutline(client, session.uriFor(vaultPath))
	}

	private async revealHeading(vaultPath: VaultPath, heading: OutlineHeading): Promise<void> {
		try {
			await this.revealInEditor(vaultPath, heading.position.line, heading.position.character, 'outline')
		} catch (error) {
			this.reportError(error)
		}
	}

	/** Every outline view that has been constructed; a deferred one reads the target when it opens. */
	private forEachOutline(callback: (view: TypstOutlineView) => void): void {
		for (const leaf of this.app.workspace.getLeavesOfType(TYPST_OUTLINE_VIEW_TYPE)) {
			if (leaf.view instanceof TypstOutlineView) {
				callback(leaf.view)
			}
		}
	}

	/** Every open editor Tinymist is kept in step with, data files included. */
	private forEachSourceView(callback: (view: SourceEditorView) => void): void {
		for (const viewType of [TYPST_EDITOR_VIEW_TYPE, DATA_FILE_EDITOR_VIEW_TYPE]) {
			for (const leaf of this.app.workspace.getLeavesOfType(viewType)) {
				// The concrete classes rather than `SourceEditorView`: narrowing
				// to a generic class gives `SourceEditorView<any>`.
				const view = leaf.view
				if (view instanceof TypstEditorView || view instanceof DataFileEditorView) {
					callback(view)
				}
			}
		}
	}

	private isDarkMode(): boolean {
		// `activeDocument` so the theme is read from the window the user is
		// actually looking at, which may be a popout.
		return activeDocument.body.hasClass('theme-dark')
	}

	private updateStatusBar(): void {
		// Opening a preview focuses it, and the status bar then has to describe
		// the previewed document, not fall back to saying nothing is wrong.
		const vaultPath =
			this.activeEditor()?.vaultPath ?? this.app.workspace.getActiveViewOfType(TypstPreviewView)?.getPreviewedPath() ?? null
		// A failed compile is about this document only when it compiled this
		// document's main document; a preview pinned elsewhere compiles another.
		const compiled = this.compiledPath
		const failedHere =
			vaultPath !== null && compiled !== null && this.compileStatusNames(this.knownMainDocumentFor(vaultPath), compiled)
		const compilePhase = this.compilePhase === 'error' && !failedHere ? 'idle' : this.compilePhase

		this.statusBar?.update({
			serverState: this.startupError ? 'failed' : (this.manager?.getState().kind ?? 'stopped'),
			compilePhase,
			diagnostics: vaultPath ? this.diagnostics.summarize(vaultPath) : { errors: 0, warnings: 0, total: 0 },
			hasActiveDocument: vaultPath !== null,
			wordCount: this.wordCount
		})
	}

	private async onStatusBarClicked(): Promise<void> {
		const state = this.manager?.getState()
		if (state?.kind === 'crashed') {
			await this.restartServer()
			return
		}
		if (state?.kind === 'failed' || this.startupError) {
			const error = this.startupError ?? (state?.kind === 'failed' ? state.error : null)
			if (error) {
				new Notice(error.toUserMessage(), 10_000)
			}
		}
	}

	/** Turns any failure into one actionable notice plus a log entry. */
	reportError(error: unknown): void {
		const typstError = asTypstError(error, 'lsp-request-failed')
		this.logger.error(typstError.headline, typstError.message)
		new Notice(typstError.toUserMessage(), 10_000)
	}
}
