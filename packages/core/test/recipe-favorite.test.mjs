// Favourites: a name ("Morning Coffee") a recipe carries. One name belongs to
// one recipe at a time, names used before are offered again, and the name is
// no part of the recipe's identity.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setupWindow, loadCoreFile } from "./harness.mjs";

setupWindow();
loadCoreFile("core.js");
loadCoreFile("domains/bean.js");
loadCoreFile("domains/mapping.js");
const NSXCore = window.NSXCore;

test("a typed name is trimmed and its inner whitespace collapsed", () => {
  assert.equal(NSXCore.normalizeFavoriteName("  Morning   Coffee \n"), "Morning Coffee");
});

test("an empty or blank name means not a favourite", () => {
  for (const v of ["", "   ", null, undefined]) assert.equal(NSXCore.normalizeFavoriteName(v), null);
});

test("a name is capped at 40 characters, with no trailing space left by the cut", () => {
  const got = NSXCore.normalizeFavoriteName("Sunday ".repeat(10));
  assert.ok(got.length <= 40);
  assert.equal(got, got.trim());
});

test("recipeFavorite reads an entry's favourite name, or null", () => {
  assert.equal(NSXCore.recipeFavorite({ favorite: " Morning Coffee " }), "Morning Coffee");
  assert.equal(NSXCore.recipeFavorite({}), null);
  assert.equal(NSXCore.recipeFavorite(null), null);
});

test("assigning a name moves it: the recipe that had it is no longer a favourite", () => {
  const list = [
    { id: "old", favorite: "Morning Coffee" },
    { id: "new" },
    { id: "guests", favorite: "Guests" },
  ];
  const got = NSXCore.assignFavorite(list, "new", "morning coffee");
  assert.equal(got.find((r) => r.id === "new").favorite, "morning coffee");
  assert.equal(got.find((r) => r.id === "old").favorite, null);
  // Untouched entries are the same objects.
  assert.equal(got.find((r) => r.id === "guests"), list[2]);
});

test("assigning null removes a recipe's favourite and touches nothing else", () => {
  const list = [{ id: "a", favorite: "Morning Coffee" }, { id: "b", favorite: "Guests" }];
  const got = NSXCore.assignFavorite(list, "a", "  ");
  assert.equal(got[0].favorite, null);
  assert.equal(got[1], list[1]);
});

test("favoriteHolder finds the other recipe carrying a name, case-insensitively", () => {
  const list = [{ id: "a", favorite: "Morning Coffee" }, { id: "b" }];
  assert.equal(NSXCore.favoriteHolder(list, "MORNING COFFEE", "b").id, "a");
  assert.equal(NSXCore.favoriteHolder(list, "Morning Coffee", "a"), null);
  assert.equal(NSXCore.favoriteHolder(list, "Guests"), null);
});

test("suggestions: names in use first, then earlier ones, each once", () => {
  const list = [{ id: "a", favorite: "Morning Coffee" }, { id: "b" }];
  assert.deepEqual(
    NSXCore.favoriteSuggestions(list, ["Guests", "morning coffee", "", "Weekend"]),
    ["Morning Coffee", "Guests", "Weekend"],
  );
  assert.deepEqual(NSXCore.favoriteSuggestions([], null), []);
});

test("the favourite name is not part of a recipe's identity", () => {
  const base = { coffeeRoaster: "Mokuska", coffeeName: "Brazil Gold", grinderModel: "Niche", profileTitle: "Adaptive v2" };
  assert.equal(NSXCore.isSameRecipe({ ...base, favorite: "Morning Coffee" }, { ...base }), true);
});
