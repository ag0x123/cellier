import type { Recipe } from '@cellier/shared'

/**
 * The recipes that ship with this checkout, read at build time from `recipes/`.
 *
 * They are data, not code: nothing here is executed, and every string from one is put on
 * the page through `textContent`. An imported recipe from elsewhere is treated exactly
 * the same way, with a community badge on it.
 */
const bundled = import.meta.glob<Recipe>('../../recipes/**/*.json', { eager: true, import: 'default' })

export function builtInRecipes(): Recipe[] {
  return Object.entries(bundled)
    .filter(([path]) => !path.endsWith('schema.json'))
    .map(([, recipe]) => recipe)
    .sort((a, b) => (a.status === b.status ? a.title.localeCompare(b.title) : a.status === 'verified' ? -1 : 1))
}

export class RecipeImportError extends Error {}

/** Parse a recipe someone pasted in. Shape-checked, then forced to `community`. */
export function importRecipe(json: string): Recipe {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new RecipeImportError('that is not JSON')
  }
  const r = parsed as Recipe
  if (typeof r?.id !== 'string' || typeof r?.title !== 'string') {
    throw new RecipeImportError('a recipe needs an id and a title')
  }
  if (!Array.isArray(r.chains) || r.chains.length === 0) {
    throw new RecipeImportError('a recipe needs at least one chain')
  }
  for (const chain of r.chains) {
    if (!Number.isInteger(chain.chainId)) throw new RecipeImportError('every chain needs a chainId')
    if (!Array.isArray(chain.allow)) throw new RecipeImportError('every chain needs an allow list')
    if (!Array.isArray(chain.caps) || chain.caps.length === 0) {
      // A recipe with no cap compiles to a policy the vault refuses every call under,
      // which looks like a broken deployment rather than a broken recipe.
      throw new RecipeImportError(`chain ${chain.chainId} has no daily cap`)
    }
  }
  // Nobody has checked this file. Whatever it claims about itself, it is community.
  return { ...r, status: 'community', params: r.params ?? [] }
}
