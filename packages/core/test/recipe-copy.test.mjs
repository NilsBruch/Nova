// Duplicating a recipe: what the copy starts with, and what it leaves behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setupWindow, loadCoreFile } from "./harness.mjs";

setupWindow();
loadCoreFile("core.js");
loadCoreFile("domains/equipment.js");
loadCoreFile("domains/bean.js");
loadCoreFile("domains/mapping.js");
const NSXCore = window.NSXCore;

const source = {
  id: "r1", favorite: "Morning Coffee", rating: 4, lastUsed: 123, pinned: true,
  coffeeRoaster: "Mokuska", coffeeName: "Brazil Gold", beanId: "bean-1",
  beanBatchId: "bag-1", roastDate: "2026-11-04",
  grinderId: "g-1", grinderModel: "Niche", grinderSetting: "10",
  targetDoseWeight: 18, targetYield: 36, groupTemp: 93, stopAtWeight: false,
  profileTitle: "Adaptive v2", selectedProfileId: "p-1",
  volumeCalibration: { factor: 1.2, offset: 4, samples: [1.2], offsets: [4] },
  dye: { basketId: "b-1", basketName: "IMS 58", equipmentIds: ["e-1"], equipmentNames: ["Acaia Pearl"] },
};

test("a copy carries the identity, the dial-in and the DYE fields", () => {
  const c = NSXCore.recipeCopyFields(source);
  assert.equal(c.beanId, "bean-1");
  assert.equal(c.grinderId, "g-1");
  assert.equal(c.selectedProfileId, "p-1");
  assert.equal(c.grinderSetting, "10");
  assert.equal(c.targetDoseWeight, 18);
  assert.equal(c.targetYield, 36);
  assert.equal(c.groupTemp, 93);
  assert.equal(c.stopAtWeight, false);
  assert.equal(c.dye.basketName, "IMS 58");
  assert.deepEqual(c.dye.equipmentNames, ["Acaia Pearl"]);
});

test("a copy leaves behind the id, favourite, rating, bag and calibration", () => {
  const c = NSXCore.recipeCopyFields(source);
  for (const k of ["id", "favorite", "rating", "lastUsed", "pinned", "beanBatchId", "roastDate", "volumeCalibration"]) {
    assert.equal(k in c, false, k);
  }
});

test("the copy's DYE fields are its own, not shared with the source", () => {
  const c = NSXCore.recipeCopyFields(source);
  c.dye.equipmentNames.push("WDT");
  assert.deepEqual(source.dye.equipmentNames, ["Acaia Pearl"]);
});

test("a sparse recipe copies to safe defaults", () => {
  const c = NSXCore.recipeCopyFields({});
  assert.equal(c.coffeeName, "—");
  assert.equal(c.targetDoseWeight, 0);
  assert.equal(c.stopAtWeight, true);
});

test("the candidate applies the one change and keeps the rest", () => {
  const bean = { id: "bean-2", roaster: "Tesy", name: "ygt" };
  const c = NSXCore.recipeCopyCandidate(source, { bean });
  assert.deepEqual([c.beanId, c.coffeeRoaster, c.coffeeName], ["bean-2", "Tesy", "ygt"]);
  assert.deepEqual([c.grinderId, c.profileTitle, c.grinderSetting], ["g-1", "Adaptive v2", "10"]);
  const g = NSXCore.recipeCopyCandidate(source, { grinder: { id: "g-2", model: "EK43" } });
  assert.deepEqual([g.grinderId, g.grinderModel, g.beanId], ["g-2", "EK43", "bean-1"]);
});

test("a candidate that already exists is found before anything is created", () => {
  const existing = { id: "r2", coffeeRoaster: "Tesy", coffeeName: "ygt", beanId: "bean-2", grinderId: "g-1", grinderModel: "Niche", profileTitle: "Adaptive v2" };
  const c = NSXCore.recipeCopyCandidate(source, { bean: { id: "bean-2", roaster: "Tesy", name: "ygt" } });
  assert.equal(NSXCore.findMatchingRecipe([source, existing], c)?.id, "r2");
  const fresh = NSXCore.recipeCopyCandidate(source, { bean: { id: "bean-3", roaster: "Tesy", name: "Other" } });
  assert.equal(NSXCore.findMatchingRecipe([source, existing], fresh), null);
});
