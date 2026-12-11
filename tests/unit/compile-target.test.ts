import { describe, expect, it } from 'vite-plus/test'

import { compileStatusNames, describeCompileProblem, shouldPinMain } from '../../src/plugin/compile-target'

describe('shouldPinMain', () => {
	it('pins a main document that is not pinned yet', () => {
		expect(shouldPinMain('thesis/main.typ', undefined, false)).toBe(true)
		expect(shouldPinMain('thesis/main.typ', 'notes/other.typ', false)).toBe(true)
	})

	it('does not pin the same document twice, which would recompile it', () => {
		// Moving between two chapters of one project.
		expect(shouldPinMain('thesis/main.typ', 'thesis/main.typ', false)).toBe(false)
	})

	it('leaves the compiler to a primary preview that holds it, or is starting to', () => {
		expect(shouldPinMain('thesis/main.typ', undefined, true)).toBe(false)
		expect(shouldPinMain('thesis/main.typ', 'notes/other.typ', true)).toBe(false)
	})
})

describe('compileStatusNames', () => {
	it('matches a path Tinymist reports relative to the project root', () => {
		expect(compileStatusNames('papers/thesis', 'papers/thesis/main.typ', '/main.typ')).toBe(true)
		expect(compileStatusNames('papers/thesis', 'papers/thesis/chapters/intro.typ', '/chapters/intro.typ')).toBe(true)
	})

	it('matches against the vault path when the root is the vault', () => {
		expect(compileStatusNames('', 'main.typ', '/main.typ')).toBe(true)
		expect(compileStatusNames('', 'papers/main.typ', '/papers/main.typ')).toBe(true)
	})

	it('accepts Windows separators', () => {
		expect(compileStatusNames('papers', 'papers/chapters/intro.typ', '\\chapters\\intro.typ')).toBe(true)
	})

	it('does not match another document', () => {
		// The pinned main document compiled, not the chapter on screen.
		expect(compileStatusNames('papers/thesis', 'papers/thesis/chapters/intro.typ', '/main.typ')).toBe(false)
		expect(compileStatusNames('papers/thesis', 'papers/thesis/main.typ', '/other.typ')).toBe(false)
	})
})

describe('describeCompileProblem', () => {
	it("counts the project's errors", () => {
		expect(describeCompileProblem('thesis', 1)).toBe("This document doesn't compile yet: 1 error. See the editor for details.")
		expect(describeCompileProblem('thesis', 47)).toBe("This document doesn't compile yet: 47 errors. See the editor for details.")
	})

	it('gives no count when there are no errors to count', () => {
		expect(describeCompileProblem('thesis', 0)).toBe("This document doesn't compile yet. See the editor for details.")
	})

	it('gives no count when the project is the whole vault', () => {
		// Stale errors from every other document would be in it.
		expect(describeCompileProblem('', 12)).toBe("This document doesn't compile yet. See the editor for details.")
	})
})
