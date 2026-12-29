<script setup>
/**
 * The coffee page's graph layout (skinSettings.coffeeGraph): recipe cards on
 * the left; the selected one's shot stepper, graph and dose/grind/output/temp
 * card on the right (holding a card deletes it — see confirmDeleteRecipe;
 * everything else is on Edit Recipe). Selecting a card here IS loading the recipe onto the machine
 * — same as RecipeOverlay.vue's cards — but the push is debounced (see selectRecipe/schedulePushForRecipe in
 * useRecipe.js) so flicking through several cards to compare their graphs
 * pushes once, not once per tap.
 *
 * The graph's shot stepper deliberately does NOT reuse useLiveShot.js's
 * historyShots/historyIndex/phase — those exist to drive the globally-mounted
 * full-screen LiveShotOverlay (loadHistoryForCurrentRecipe sets phase to
 * 'history', which OPENS that overlay), and are also written by the Diary's
 * drill-down and the post-shot review. Sharing them here would mean a Diary
 * click repoints this page, a finished shot resets its index, and a stepper
 * tap here kills the review's auto-close timer. This component owns its own
 * small, disposable slice of that same shape instead.
 */
import { computed, onMounted, ref, watch, onBeforeUnmount, nextTick } from 'vue';
import { useI18n } from 'vue-i18n';
import { loadRecipeChecked, offerExistingRecipe } from '../composables/useBeanActions.js';
import { RECIPE_RATING, recipe, recipes, refreshRecipes, selectRecipe, schedulePushForRecipe, deleteRecipe, volumeCalibrationForShot, createDuplicate, currentRecipeShots, loadRecipeShots, recipeShotsKey } from '../composables/useRecipe.js';
import { openHistoryAt } from '../composables/useLiveShot.js';
import { shots, loadShots, formatDateParts, recipeCoffeeName, recipeRoasterName, grinders, singleGrinder, formatGrinderLabel } from '../composables/useCore.js';
import { showToast } from '../composables/useToast.js';
import { skinSettings } from '../composables/useSettings.js';
import { openConfirm, openChooser } from '../composables/useModals.js';
import { favoriteMenuOptions, handleFavoriteChoice } from '../composables/useFavorites.js';
import { useLongPress } from '../composables/useLongPress.js';
import { useRecipeList } from '../composables/useRecipeList.js';
import { formatClock } from '../utils/clock.js';
import RecipeCard from './RecipeCard.vue';
import RecipeSettingsCard from './RecipeSettingsCard.vue';
import ShotStripChart from './ShotStripChart.vue';
import { dispTemp, tempUnitLabel } from '../composables/useUnits.js';

// pick-bean/pick-grinder/pick-profile: same three EspressoView already binds
// for RecipeOverlay's identity bubbles (showBeanChooser/pickGrinder/
// showProfilePicker) — reused here for the card long-press menu's Change
// bean/grinder/profile, since this layout drops the identity bubbles
// entirely (the card list is already how you switch bean+profile combos).
// `duplicate` { source, change }: the coffee page opens the wizard for a copy
// with a new bean or profile (RecipePicker's copyFrom) — see openDuplicate.
const emit = defineEmits(['edit-profile', 'open-roast', 'pick-bean', 'pick-grinder', 'pick-profile', 'duplicate']);
const { t } = useI18n();
const { NSXCore } = window;

// Same reason RecipeOverlay.vue's onMounted has: shots are what date/sort a
// recipe, and the recipe library itself may not have been fetched yet if the
// Diary was never opened this session.
onMounted(() => {
  refreshRecipes();
  if (!shots.value.length) loadShots(200).catch(() => { /* unsorted list is still usable */ });
  // The loaded recipe's own history may never have been fetched — the
  // identity watcher in useRecipe.js only fires on a CHANGE, and arriving on
  // this page with the boot-time recipe still loaded isn't one.
  if (recipeShotsKey.value !== NSXCore.getRecipeIdentityKey(recipe)) loadRecipeShots();
});

// No sort/search UI on this screen — always sorted by use (useRecipeList's
// own default sortMode), and with no way to set a query, listedRecipes and
// its old query-filtered visibleRecipes are the same list; only the former
// is needed now.
const { isCurrent, isFinished, listedRecipes } = useRecipeList();

// The list fills its column, however tall the screen. The bottom fade says
// "there's more" — so it shows only while cards are hidden below, and goes
// once you reach the end, where it would only dim the last card.
const scrollEl = ref(null);
const moreBelow = ref(false);
function updateMoreBelow() {
  const el = scrollEl.value;
  moreBelow.value = !!el && el.scrollTop + el.clientHeight < el.scrollHeight - 2;
}
// The box changes size with the screen, its content with the cards (members,
// order, a card's kit row) — both can show or hide what's below.
let resizeObs = null;
onMounted(() => {
  resizeObs = new ResizeObserver(updateMoreBelow);
  resizeObs.observe(scrollEl.value);
  nextTick(updateMoreBelow);
});
onBeforeUnmount(() => resizeObs?.disconnect());
watch(listedRecipes, () => nextTick(updateMoreBelow));

/**
 * Reshuffle animation: when the order changes (a pin or unpin, a shot moving
 * a recipe up), each card slides from where it was to where it now is,
 * instead of the list jumping. A FLIP done by hand rather than Vue's
 * TransitionGroup: the list sits under a CSS zoom (.rp-list-scroll), and
 * TransitionGroup measures on screen but moves in the zoomed units, so every
 * slide would start 10% off. offsetTop is in the cards' own units, the same
 * ones the transform moves in (.rp-list-scroll is their offsetParent).
 * Off with reduced motion.
 */
/** The favourites are a section of their own at the top of the list (their
 *  labels need room the other cards don't): the first card after them opens
 *  the rest of the list with a little more space and a divider. */
function startsAfterFavorites(i) {
  const list = listedRecipes.value;
  return i > 0 && !!NSXCore.recipeFavorite(list[i - 1]) && !NSXCore.recipeFavorite(list[i]);
}

const cardEls = new Map(); // recipe id -> card element
function cardRef(id, comp) {
  const el = comp?.$el;
  if (el) cardEls.set(id, el);
  else cardEls.delete(id);
}
const listOrder = () => listedRecipes.value.map((r) => r.id).join('|');
let tops = null;
watch(listOrder, () => {
  tops = new Map([...cardEls].map(([id, el]) => [id, el.offsetTop]));
}, { flush: 'pre' });
watch(listOrder, () => {
  const before = tops;
  tops = null;
  if (!before || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const moved = [];
  for (const [id, el] of cardEls) {
    const was = before.get(id);
    if (was == null) continue;
    const dy = was - el.offsetTop;
    if (Math.abs(dy) < 1) continue;
    el.style.transition = 'none';
    el.style.transform = `translateY(${dy}px)`;
    moved.push(el);
  }
  if (!moved.length) return;
  void scrollEl.value?.offsetHeight; // commit the start positions before animating
  for (const el of moved) {
    el.style.transition = 'transform 0.42s cubic-bezier(0.2, 0.8, 0.2, 1)';
    el.style.transform = '';
    el.addEventListener('transitionend', () => { el.style.transition = ''; }, { once: true });
  }
}, { flush: 'post' });

async function pick(entry) {
  if (isCurrent(entry)) return;
  if (!(await loadRecipeChecked(entry, { push: false }))) return;
  schedulePushForRecipe(entry);
}

/**
 * Press-and-hold on a card opens the same menu as the phone's recipe list
 * (RecipesTab.vue): Pin to the top / Unpin, then Delete (which still asks).
 * Pinning is how a favourite — "Morning Coffee" for someone who rarely uses
 * the machine — stays the first card, whatever was brewed since. Everything
 * else about a recipe lives on the Edit Recipe page (RecipeDyeModal).
 */
async function openCardMenu(entry) {
  const choice = await openChooser({
    title: NSXCore.recipeFavorite(entry) || `${recipeRoasterName(entry)} – ${recipeCoffeeName(entry)}`,
    options: [...favoriteMenuOptions(entry), ['duplicate', t('recipeCopy.duplicate')], ['delete', t('common.delete')]],
  });
  if (await handleFavoriteChoice(choice, entry)) return;
  if (choice === 'duplicate') await openDuplicate(entry);
  else if (choice === 'delete') await confirmDeleteRecipe(entry);
}

/**
 * Duplicate: everything stays the source's except the one thing chosen here.
 * In Nova a recipe IS bean + grinder + profile, so one of those must differ —
 * a copy with only another grind or yield would be the same recipe twice
 * (and claim the same shots); that is what turning the dials is for. A new
 * bean or profile goes through the wizard (the coffee page hosts it, via
 * `duplicate`); another grinder is one question, answered right here.
 */
async function openDuplicate(entry) {
  const change = await openChooser({
    title: t('recipeCopy.whatDiffers'),
    options: [
      ['bean', t('recipeCopy.newBean')],
      ...(singleGrinder.value ? [] : [['grinder', t('recipeCopy.newGrinder')]]),
      ['profile', t('recipeCopy.newProfile')],
    ],
  });
  if (!change) return;
  if (change !== 'grinder') { emit('duplicate', { source: entry, change }); return; }
  const grinderId = await openChooser({
    title: t('recipePicker.chooseGrinder'),
    options: grinders.value.filter((g) => g.id !== entry.grinderId).map((g) => [g.id, formatGrinderLabel(g)]),
  });
  const grinder = grinders.value.find((g) => g.id === grinderId);
  if (!grinder) return;
  // That grinder may already have this bean + profile: offer that recipe
  // (its bag reopened if all are closed) instead of creating anything.
  const existing = NSXCore.findMatchingRecipe(recipes.value, NSXCore.recipeCopyCandidate(entry, { grinder }));
  if (existing) {
    if (await offerExistingRecipe(existing)) showToast(t('recipePicker.existingLoaded'));
    return;
  }
  const { existed } = await createDuplicate(entry, { grinder });
  showToast(t(existed ? 'recipePicker.existingLoaded' : 'recipeCopy.created'));
}

async function confirmDeleteRecipe(entry) {
  const ok = await openConfirm({
    title: t('diary.deleteRecipeConfirm'),
    message: `${recipeRoasterName(entry)} – ${recipeCoffeeName(entry)}`,
    confirmLabel: t('common.delete'),
    danger: true,
  });
  if (ok) await deleteRecipe(entry.id);
}

const cardPress = useLongPress({ tap: pick, hold: openCardMenu });

// ── This recipe's shots, newest-first — independent of useLiveShot.js ──
// The expert plot brings its own legend (toggles, not a caption), so the
// .glabel below is hidden when it's on — same rule as LiveShotOverlay's.
const expertGraph = computed(() => skinSettings.graphMode === 'expert');

// The recipe's FULL history (gateway-queried, see useRecipe.js's
// currentRecipeShots) — not the newest-200 reference list, which made a
// recipe that hadn't been brewed in a while look like it never had been.
const graphShots = currentRecipeShots;
const graphIndex = ref(0); // 0 = newest
const graphShot = ref(null); // full detail (incl. measurements), fetched below
let reqId = 0; // guards against a slower, older fetch landing after a newer one

watch([graphIndex, graphShots], async ([idx, list]) => {
  const target = list[idx];
  if (!target) { graphShot.value = null; return; }
  const my = ++reqId;
  try {
    const full = await NSXCore.getShotDetails(target.id);
    if (my !== reqId) return; // a newer tap/step already moved on
    graphShot.value = full;
  } catch (err) {
    if (my !== reqId) return;
    console.warn('[Nova] Failed to load shot details:', err?.message || err);
    graphShot.value = null;
  }
}, { immediate: true });

// New shot (or a recipe switch) -> jump to the newest; a deletion elsewhere
// that shrinks the list -> clamp back onto the new last index.
watch(graphShots, (list, prev) => {
  if (list[0]?.id !== prev?.[0]?.id) graphIndex.value = 0;
  else if (graphIndex.value >= list.length) graphIndex.value = Math.max(0, list.length - 1);
});

const canOlder = computed(() => graphIndex.value < graphShots.value.length - 1);
const canNewer = computed(() => graphIndex.value > 0);
function olderShot() { if (canOlder.value) graphIndex.value += 1; }
function newerShot() { if (canNewer.value) graphIndex.value -= 1; }

// Bounces the WHOLE stepper pill (not just the label button) on a press of
// the label — :active on the outer .date-nav would do this for free in a
// browser new enough for it to bubble the way :has() does, but this tablet's
// WebView (~Chromium 96) is exactly what already rules :has() out elsewhere
// in this file, so the press state is tracked explicitly instead and bound
// as a class on the parent. Only the label's own presses toggle it — the
// ‹ › stepper buttons are untouched.
const datePressed = ref(false);

// Tapping the label (not the ‹ › steppers) jumps to the full-screen shot
// review at whatever's currently shown — openHistoryAt takes an explicit
// shot list rather than reading useLiveShot's own historyShots, so this
// deliberately hands it graphShots/graphIndex's current shot without
// touching this component's own (separate, see the file header) state.
function openHistoricalReview() {
  const shot = graphShots.value[graphIndex.value];
  if (!shot) return;
  openHistoryAt(graphShots.value, shot);
}

// Kept as one computed (rather than re-normalizing per use) since both
// graphSeries below AND the scrub temperature lookup further down need it.
// Without a scale, the brown weight-flow bars are estimated from the machine's
// flow, as the live view drew them (core's estimatedWeightFlow).
const graphNormalized = computed(() => (graphShot.value
  ? NSXCore.estimatedWeightFlow(NSXCore.normalizeShotData(graphShot.value), volumeCalibrationForShot(graphShot.value))
  : null));

// Same shape ShotStripChart expects from the live series (useLiveShot.js) —
// scaleRate is normalizeShotData's name for weight-flow.
// The shown shot had no scale: its weight-flow bars are estimated (hatched).
const graphWeightEstimated = computed(() => !!graphNormalized.value?.scaleRateEstimated);

const graphSeries = computed(() => {
  const s = graphNormalized.value;
  if (!s) return { elapsed: [], pressure: [], targetPressure: [], flow: [], targetFlow: [], weightFlow: [], temperature: [] };
  // temperature/targetTemperature feed the expert plot's right-hand scale; the
  // normal one never draws them (see ShotStripChart).
  return {
    elapsed: s.elapsed, pressure: s.pressure, targetPressure: s.targetPressure,
    flow: s.flow, targetFlow: s.targetFlow, weightFlow: s.scaleRate,
    temperature: s.temperature, targetTemperature: s.targetTemperature,
  };
});

// Hold-to-scrub readout — same pattern as LiveShotOverlay.vue's own history
// screen: ShotStripChart emits the sample under the finger while held, null
// on release.
const scrub = ref(null);
watch(graphIndex, () => { scrub.value = null; });
const fmt = (v, dec = 1) => (Number.isFinite(v) ? v.toFixed(dec) : '—');

// ShotStripChart never plots or reports temperature — deliberately: "the
// strip chart is about extraction dynamics on the shared 0-12 scale" (its own
// header comment) — so its scrub payload has no temp field. Looked up here
// instead, against the same normalized data the chart renders, by nearest
// elapsed sample (the same technique ShotStripChart's own scrubAt uses
// internally, just against the temperature series instead of pressure/flow).
const scrubTemp = computed(() => {
  const s = graphNormalized.value;
  if (!scrub.value || !s?.elapsed?.length || !s.temperature?.length) return null;
  let best = 0, bestDelta = Infinity;
  for (let i = 0; i < s.elapsed.length; i++) {
    const d = Math.abs(s.elapsed[i] - scrub.value.elapsed);
    if (d < bestDelta) { bestDelta = d; best = i; }
  }
  return s.temperature[best] ?? null;
});

const stepperLabel = computed(() => {
  const listed = graphShots.value[graphIndex.value];
  if (!listed?.timestamp) return '—';
  const d = new Date(listed.timestamp);
  const { weekday, day, month } = formatDateParts(listed.timestamp);
  const time = formatClock(d);
  const secs = graphShot.value ? NSXCore.getShotDurationSeconds(graphShot.value) : null;
  const duration = secs != null ? `${secs.toFixed(1)}s` : '—.-s';
  return `${weekday} ${day}.${month}. | ${time} | ${duration}`;
});
const stepperDetail = computed(() => {
  if (!graphShot.value) return '';
  const parts = [];

  // Grind + brew temp as RECORDED WITH the shot — mapShotToWorkflow (also
  // what the Diary/NSX use) reads grinderSetting straight from workflow.context
  // and resolves the temp from the shot's own embedded profile, so this is the
  // grind/temp that shot actually ran at, not the recipe's current dial value.
  const wf = NSXCore.mapShotToWorkflow(graphShot.value);
  // Gear glyph so a bare number reads as the grind setting rather than just
  // another unlabeled figure next to dose/yield/temp — same convention NSX's
  // own shot meta line uses.
  if (wf.grinderSetting && wf.grinderSetting !== '—') parts.push(`⚙ ${wf.grinderSetting}`);

  const dose = NSXCore.resolveActualDose(graphShot.value);
  const yieldInfo = NSXCore.resolveActualYield(graphShot.value, volumeCalibrationForShot(graphShot.value));
  if (dose != null || yieldInfo?.value != null) {
    const doseStr = dose != null ? `${dose.toFixed(1)}g` : '—';
    const yieldStr = yieldInfo?.value != null ? `${yieldInfo.estimated ? '~' : ''}${yieldInfo.value.toFixed(1)}${yieldInfo.unit}` : '—';
    // calcRatio already returns the full "1:x.x" string, not just the number.
    const ratio = (dose && yieldInfo?.value) ? ` (${NSXCore.calcRatio(dose, yieldInfo.value)})` : '';
    parts.push(`${doseStr} → ${yieldStr}${ratio}`);
  }

  if (wf.profileTemp && wf.profileTemp !== '—') parts.push(wf.profileTemp);

  return parts.join(' · ');
});
</script>

<template>
  <div class="espresso-browse">
    <!-- No sort/search row above the list any more (always sorted by use) —
         the list itself runs the full column height flush to the page's
         bottom edge (see .rp-list's fade mask) — the right column reserves
         its own space for the stepper above and the settings card below the
         graph, so the list visibly reaches further down than the graph does,
         as if more recipes are queued up just out of view. -->
    <div class="browse-list">
      <!-- Lines up with the graph column's own "Coffee" title opposite. -->
      <div class="page-title browse-list-title">{{ t('espresso.recipesTitle') }}</div>
      <!-- As tall as the column; the fade shows while more cards are below
           (moreBelow). The settings sit in their own grid row, so the list's
           height never moves them. -->
      <div class="rp-list" :class="{ 'more-below': moreBelow }">
        <div ref="scrollEl" class="rp-list-scroll" @scroll.passive="updateMoreBelow">
          <RecipeCard
            v-for="(entry, i) in listedRecipes"
            :key="entry.id"
            :ref="(c) => cardRef(entry.id, c)"
            :entry="entry"
            :current="isCurrent(entry)"
            :class="{ finished: isFinished(entry), 'after-favorites': startsAfterFavorites(i) }"
            compact
            @pointerdown="cardPress.down($event, entry)"
            @pointermove="cardPress.move"
            @pointerup="cardPress.up(entry)"
            @pointercancel="cardPress.cancel"
            @pointerleave="cardPress.cancel"
          />
          <div v-if="!listedRecipes.length" class="rp-empty">{{ t('recipePicker.noRecipesYet') }}</div>
        </div>
      </div>
    </div>

    <!-- The graph column carries the page title (freed up by EspressoView
         hiding its own in graph mode — see there), the stepper, the graph,
         then the settings card — all scoped to this column's
         width rather than the full page, which is what leaves the list on
         the left free to run past it. -->
    <div class="browse-graph-col">
      <!-- The shot stepper above the plot, level with the first recipe card:
           ‹ › step through this recipe's shots; tapping the label opens the
           full-screen review at the one shown. A fixed-width pill (see
           .date-nav.browse-nav .date), so it never jitters. -->
      <div class="browse-nav-row">
        <div class="date-nav browse-nav" :class="{ 'is-pressed': datePressed }">
          <button :disabled="!canOlder" :aria-label="t('espresso.olderShot')" @click="olderShot">‹</button>
          <!-- The ‹ › buttons step through shots in place; tapping the label
               itself opens the full-screen review at whichever one is shown. -->
          <button
            class="date"
            :disabled="!graphShots.length"
            :aria-label="t('liveShot.historyTitle')"
            @click="openHistoricalReview"
            @pointerdown="datePressed = true"
            @pointerup="datePressed = false"
            @pointercancel="datePressed = false"
            @pointerleave="datePressed = false"
          >
            {{ stepperLabel }}
            <small v-if="stepperDetail" class="date-time">{{ stepperDetail }}</small>
          </button>
          <button :disabled="!canNewer" :aria-label="t('espresso.newerShot')" @click="newerShot">›</button>
        </div>
      </div>

      <div class="shot-graph">
        <ShotStripChart :series="graphSeries" mode="static" :show-targets="skinSettings.showTargets" :expert="expertGraph" :weight-estimated="graphWeightEstimated" axes @scrub="scrub = $event" />
        <!-- Hold a finger on the graph to fill each label with that point's
             value — same interaction as LiveShotOverlay's own history screen.
             Temperature isn't part of the chart itself (see scrubTemp's own
             note), but reads from the same scrubbed instant. -->
        <!-- The value REPLACES the label while scrubbing (the swatch says
             which series it is) — label plus number made the row too long. -->
        <div v-if="!expertGraph" class="glabel glabel-inset">
          <i><span class="sw" style="background:#5fb8a5"></span><b v-if="scrub">{{ fmt(scrub.pressure) }}<small>bar</small></b><template v-else>{{ t('liveShot.mPressure') }}</template></i>
          <i><span class="sw" style="background:#7fa8c9"></span><b v-if="scrub">{{ fmt(scrub.flow) }}<small>ml/s</small></b><template v-else>{{ t('liveShot.mFlow') }}</template></i>
          <i><span class="sw" :class="{ hatched: graphWeightEstimated }" style="background:#ad7648"></span><b v-if="scrub">{{ fmt(scrub.weightFlow) }}<small>g/s</small></b><template v-else>{{ t(graphWeightEstimated ? 'liveShot.mWflowEst' : 'liveShot.mWflow') }}</template></i>
          <i><span class="sw" style="background:#e8846f"></span><b v-if="scrub">{{ dispTemp(scrubTemp) }}<small>{{ tempUnitLabel }}</small></b><template v-else>{{ t('liveShot.mTemp') }}</template></i>
        </div>
        <div v-if="!graphShots.length" class="browse-graph-empty">{{ t('liveShot.noShotsYet') }}</div>
      </div>

    </div>
    <!-- The bottom row: Edit Recipe under the list, the selected recipe's
         values (with its bag and stop at weight) under the plot. See
         RecipeSettingsCard.vue. -->
    <div class="browse-settings">
      <RecipeSettingsCard
        part="actions"
        @open-roast="emit('open-roast')"
        @pick-bean="emit('pick-bean')"
        @pick-grinder="emit('pick-grinder')"
        @pick-profile="emit('pick-profile')"
      />
      <RecipeSettingsCard part="values" @open-roast="emit('open-roast')" />
    </div>
  </div>
</template>
