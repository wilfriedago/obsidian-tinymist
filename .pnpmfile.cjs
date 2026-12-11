/**
 * `eslint-plugin-obsidianmd` drives TypeScript's classic compiler API (see
 * scripts/oxlint-obsidianmd.mjs). Since 0.5 it takes TypeScript and
 * `typescript-eslint` as peers instead of depending on a 5.x TypeScript, so
 * pnpm hands both the project's TypeScript 7, which has no such API: the rule
 * modules fail to load, and `typescript-eslint` refuses to start.
 *
 * A peer always wins over `packageExtensions` and scoped `overrides`, so this
 * hook turns both peers into dependencies, pinned to the last TypeScript that
 * has the API and the `typescript-eslint` the plugin asks for. Their own
 * TypeScript peer then resolves to that copy. The project's own compiler is
 * unaffected.
 */
const CLASSIC_TYPESCRIPT = '6.0.3'

module.exports = {
	hooks: {
		readPackage(pkg) {
			if (pkg.name === 'eslint-plugin-obsidianmd') {
				const typescriptEslint = pkg.peerDependencies?.['typescript-eslint']
				for (const name of ['typescript', 'typescript-eslint']) {
					delete pkg.peerDependencies?.[name]
					delete pkg.peerDependenciesMeta?.[name]
				}
				pkg.dependencies = {
					...pkg.dependencies,
					typescript: CLASSIC_TYPESCRIPT,
					...(typescriptEslint && { 'typescript-eslint': typescriptEslint })
				}
			}
			return pkg
		}
	}
}
