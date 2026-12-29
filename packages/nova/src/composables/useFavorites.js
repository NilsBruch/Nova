/**
 * The favourite entries of every recipe hold menu — the coffee page's list
 * (RecipeBrowser), the Diary's recipe rows (DiaryView, the phone's DiaryTab
 * and RecipesTab) and the phone's recipe screen (RecipeDetail) — so they all
 * offer and do the same thing.
 *
 * A favourite is a name a recipe carries ("Morning Coffee"); one name, one
 * recipe — see core's assignFavorite. Making a favourite asks for the name,
 * offering the ones used before, and asks before taking a name off the
 * recipe that has it.
 */
import i18n from '../i18n/index.js';
import { recipes, setRecipeFavorite, favoriteNamesUsed } from './useRecipe.js';
import { recipeRoasterName, recipeCoffeeName } from './useCore.js';
import { openTextField, openConfirm } from './useModals.js';

const t = (...a) => i18n.global.t(...a);

/** The chooser options for `entry`: add, or rename + remove. */
export function favoriteMenuOptions(entry) {
  return window.NSXCore.recipeFavorite(entry)
    ? [['favorite', t('favorite.rename')], ['unfavorite', t('favorite.remove')]]
    : [['favorite', t('favorite.add')]];
}

/** Runs a chooser result from favoriteMenuOptions; true when it was one of them. */
export async function handleFavoriteChoice(choice, entry) {
  if (choice === 'favorite') { await editFavorite(entry); return true; }
  if (choice === 'unfavorite') { await setRecipeFavorite(entry, null); return true; }
  return false;
}

/** Asks for the favourite name of `entry` and gives it (moving it if taken). */
export async function editFavorite(entry) {
  const { NSXCore } = window;
  const current = NSXCore.recipeFavorite(entry);
  const v = await openTextField({
    title: t('favorite.nameTitle'),
    value: current ?? '',
    placeholder: t('favorite.namePlaceholder'),
    suggestions: NSXCore.favoriteSuggestions(recipes.value, favoriteNamesUsed())
      .filter((n) => n !== current),
  });
  if (v == null) return; // cancelled
  const name = NSXCore.normalizeFavoriteName(v);
  if (name === current) return;
  const holder = name ? NSXCore.favoriteHolder(recipes.value, name, entry.id) : null;
  if (holder) {
    const ok = await openConfirm({
      title: t('favorite.moveTitle', { name }),
      message: `${recipeRoasterName(holder)} – ${recipeCoffeeName(holder)}`,
      confirmLabel: t('favorite.move'),
    });
    if (!ok) return;
  }
  await setRecipeFavorite(entry, name);
}
