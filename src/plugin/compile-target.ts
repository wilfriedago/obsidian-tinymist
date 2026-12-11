import type { VaultPath } from '../shared/paths'

/**
 * The decisions about which document Tinymist's compiler is on, kept apart
 * from the runtime so they can be tested without a workspace.
 */

/**
 * Whether to send `tinymist.pinMain` for the active document's main document.
 *
 * Not while a primary preview holds the compiler, or is starting to: a pin
 * would change what that preview renders. Not when that document is already
 * pinned either, since a pin makes Tinymist compile again.
 */
export function shouldPinMain(main: VaultPath, pinned: VaultPath | undefined, previewHoldsCompiler: boolean): boolean {
	return !previewHoldsCompiler && main !== pinned
}

/**
 * Whether a `tinymist/compileStatus` path names a document. Tinymist reports
 * it relative to the project root, as `/main.typ` for `papers/thesis/main.typ`
 * (verified against 0.15.8).
 */
export function compileStatusNames(projectRoot: VaultPath, vaultPath: VaultPath, reportedPath: string): boolean {
	const relative = projectRoot.length > 0 && vaultPath.startsWith(`${projectRoot}/`) ? vaultPath.slice(projectRoot.length + 1) : vaultPath
	return reportedPath.replace(/\\/g, '/') === `/${relative}`
}

/**
 * What a preview says when its document has failed every compile since it
 * started.
 *
 * The count is the project's errors, since a main document usually fails on
 * an error in one of the chapters it includes. With the vault root as the
 * project root, that count would take in every document in the vault, so
 * there is none.
 */
export function describeCompileProblem(projectRoot: VaultPath, projectErrors: number): string {
	const count = projectRoot.length > 0 && projectErrors > 0 ? `: ${projectErrors} ${projectErrors === 1 ? 'error' : 'errors'}` : ''
	return `This document doesn't compile yet${count}. See the editor for details.`
}
