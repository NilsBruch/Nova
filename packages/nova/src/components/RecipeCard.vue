<script setup>
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import { grinders, singleGrinder, formatGrinderLabel, recipeRoasterName, recipeCoffeeName, recipeProfileTitle } from '../composables/useCore.js';
import { recipeKitNames } from '../composables/useRecipeKit.js';
import StarRating from './StarRating.vue';
import { RECIPE_RATING } from '../composables/useRecipe.js';
import { fmtTemp } from '../composables/useUnits.js';

/**
 * One recipe card's markup, lifted out of RecipeOverlay.vue so RecipeBrowser.vue
 * (the coffee page's graph layout) renders the identical card design instead of
 * a second copy that would drift from it. Pointer/press handlers are the
 * caller's own concern — they land on this component's single root element
 * (.rp-card) via Vue's normal attribute fallthrough, so RecipeOverlay's
 * long-press-for-menu gesture works unchanged with no props for it here.
 */
const props = defineProps({
  /**
   * Keep the kit row's height even when this recipe has no kit.
   *
   * Only the horizontal strip asks for it. There every card is stretched to
   * the tallest, and .rp-profile is bottom-anchored (margin-top: auto), so a
   * card without chips let its profile fall all the way to the floor while
   * the card beside it had one held up by its chips. Reserving the row costs
   * nothing there — the card is already that tall.
   *
   * The vertical lists do NOT pass it: a card with no kit is simply shorter
   * there, which is the whole reason the row stopped being reserved.
   */
  reserveKit: { type: Boolean, default: false },
  entry: { type: Object, required: true },
  current: { type: Boolean, default: false },
  /**
   * Identity, plus the kit: roaster, coffee, one line of grinder · profile,
   * and the kit chips when there are any — no settings rows. For the graph layout's list (RecipeBrowser.vue),
   * where the SELECTED recipe's dose / grind / yield / temperature are shown
   * large and editable right beside it, so repeating them on every card was
   * noise; and a recipe IS bean + grinder + profile, so that is what tells
   * two cards apart. The classic overlay keeps the full card: there it's a
   * picker shown over the page, with the dials hidden behind it.
   */
  compact: { type: Boolean, default: false },
});
const { t } = useI18n();

function grinderDisplay(entry) {
  const model = entry.grinderModel;
  if (!model || model === '—') return model;
  const g = grinders.value.find((x) => x.id === entry.grinderId) ?? grinders.value.find((x) => x.model === model);
  return g ? formatGrinderLabel(g) : model;
}
// Compact card: a grinder line only when it says something — there is a
// choice of grinders AND this recipe names one (an older recipe may name none;
// a line reading "—" is noise).
const showGrinderLine = computed(() => {
  const model = props.entry.grinderModel;
  return !singleGrinder.value && !!model && model !== '—';
});
const num = (v, digits = 1) => (Number.isFinite(Number(v)) ? Number(v).toFixed(digits) : '—');
const ratio = (entry) => window.NSXCore.calcRatio(Number(entry.targetDoseWeight) || 0, Number(entry.targetYield) || 0);
/**
 * The kit this recipe brews with — its basket, then each piece of equipment,
 * in the order they were picked. Resolved through the library by id, so a
 * renamed basket reads by its new name here (see useRecipeKit).
 *
 * This slot used to hold free-text tags. Kit is what people were mostly
 * writing there, and it now has a real home — with an identity that survives
 * a rename, fields of its own, and a second app that reads it.
 */
const kit = computed(() => recipeKitNames(props.entry));
// The favourite name this recipe carries, or null (core's recipeFavorite).
const favorite = computed(() => window.NSXCore.recipeFavorite(props.entry));

/**
 * The ACTIVE compact card slides its kit row back and forth when the chips
 * don't fit, so every one of them is seen in turn. Only that one card: a list
 * where every card drifts pulls the eye off the one you're reading (why the
 * slide was once removed, see .rp-kit). Driven through scrollLeft, not a
 * transform, so a drag by hand still works; touching the row pauses it, and
 * it resumes a few seconds after letting go. Off with reduced motion.
 */
const kitEl = ref(null);
const KIT_SPEED = 25;    // px per second
const KIT_HOLD = 1500;   // ms at each end
const KIT_RESUME = 3000; // ms after the finger lifts
let kitRaf = 0, kitPos = 0, kitDir = 1, kitLast = 0, kitHoldUntil = 0, kitUserUntil = 0;
function kitStep(ts) {
  kitRaf = requestAnimationFrame(kitStep);
  const el = kitEl.value;
  const dt = kitLast ? ts - kitLast : 0;
  kitLast = ts;
  if (!el) return;
  // While (or just after) a finger moved it, follow it rather than fight it.
  if (ts < kitUserUntil) { kitPos = el.scrollLeft; return; }
  const max = el.scrollWidth - el.clientWidth;
  if (max <= 0 || ts < kitHoldUntil) return;
  // A float of our own: scrollLeft rounds, and at this speed one frame moves
  // less than a pixel, which rounding would swallow.
  kitPos += kitDir * KIT_SPEED * dt / 1000;
  if (kitPos >= max) { kitPos = max; kitDir = -1; kitHoldUntil = ts + KIT_HOLD; }
  else if (kitPos <= 0) { kitPos = 0; kitDir = 1; kitHoldUntil = ts + KIT_HOLD; }
  el.scrollLeft = kitPos;
}
function stopKitSlide() {
  cancelAnimationFrame(kitRaf);
  kitRaf = 0;
  if (kitEl.value) kitEl.value.scrollLeft = 0;
}
const slideKit = computed(() => props.compact && props.current && kit.value.length > 0);
watch(slideKit, (on) => {
  stopKitSlide();
  if (!on || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  kitPos = 0; kitDir = 1; kitLast = 0; kitUserUntil = 0;
  kitHoldUntil = performance.now() + KIT_HOLD;
  kitRaf = requestAnimationFrame(kitStep);
}, { immediate: true });
onBeforeUnmount(stopKitSlide);
function kitTouched() { kitUserUntil = Infinity; }
function kitReleased() { kitUserUntil = performance.now() + KIT_RESUME; }

</script>

<template>
  <div class="rp-card" :class="{ current, compact, favorite: !!favorite }">
    <!-- A favourite ("Morning Coffee") carries its name in orange and an
         orange frame (.rp-card.favorite). In the coffee page's compact list
         the name sits above the frame, like a slot's label; on the big cards
         it leads inside, on a line of its own. -->
    <div v-if="favorite" class="rp-title">
      <span class="rp-title-text">{{ favorite }}</span>
    </div>
    <div class="rp-head">
      <!-- The roaster's line carries the rating at its right edge, as one
           star plus the number ("4.5"). It lives INSIDE the line rather than
           above it because .rp-head is a COLUMN — a sibling would take a row
           of its own and make a rated card taller than its neighbours. Putting the rating here instead of
           beside the coffee name gives the name the whole width back; five
           stars beside it cropped every name to a few letters. -->
      <span class="rp-roaster">
        <span class="rp-roaster-text">{{ recipeRoasterName(entry) }}</span>
        <StarRating
          v-if="RECIPE_RATING && Number(entry.rating) > 0"
          class="rp-rating"
          :model-value="Number(entry.rating)"
          readonly
          compact
          :size="15"
        />
      </span>
      <span class="rp-name">{{ recipeCoffeeName(entry) }}</span>
    </div>
    <!-- Compact: the rest of the identity, one line each — the profile, then
         the grinder (only when there is a choice of grinders). Separate lines
         so neither is cut for the other: grinder names run long
         ("Mahlkönig EK43 (SSP Brew)"). -->
    <span v-if="compact && showGrinderLine" class="rp-ident">{{ recipeProfileTitle(entry) }}</span>
    <!-- The LAST line carries the kit chips on its right, filling the card's
         otherwise empty right half: the grinder line when there is one to show
         (showGrinderLine), else the profile line. -->
    <div v-if="compact" class="rp-foot">
      <span class="rp-ident" :class="{ 'rp-ident-grinder': showGrinderLine }">{{ showGrinderLine ? grinderDisplay(entry) : recipeProfileTitle(entry) }}</span>
      <div
        v-if="kit.length"
        ref="kitEl"
        class="rp-kit"
        @pointerdown="kitTouched"
        @pointerup="kitReleased"
        @pointercancel="kitReleased"
      >
        <span v-for="name in kit" :key="name" class="rp-kit-chip">{{ name }}</span>
      </div>
    </div>
    <div v-if="!compact" class="rp-rows">
      <div v-if="!singleGrinder" class="rp-row-duo">
        <div class="rp-row">
          <span class="rp-label">{{ t('recipePicker.lGrinder') }}</span>
          <span class="rp-val">{{ grinderDisplay(entry) }}</span>
        </div>
        <div class="rp-row">
          <span class="rp-label">{{ t('recipePicker.lGrind') }}</span>
          <span class="rp-val">{{ entry.grinderSetting }}</span>
        </div>
      </div>
      <div v-else class="rp-row">
        <span class="rp-label">{{ t('recipePicker.lGrind') }}</span>
        <span class="rp-val">{{ entry.grinderSetting }}</span>
      </div>
      <div class="rp-row-duo">
        <div class="rp-row">
          <span class="rp-label">{{ t('recipePicker.lBeverage') }}</span>
          <span class="rp-val">{{ num(entry.targetDoseWeight) }} → {{ num(entry.targetYield) }} g <span class="rp-ratio">({{ ratio(entry) }})</span></span>
        </div>
        <div class="rp-row">
          <span class="rp-label">{{ t('recipePicker.lTemp') }}</span>
          <span class="rp-val">{{ fmtTemp(entry.groupTemp) }}</span>
        </div>
      </div>
    </div>
    <div v-if="!compact" class="rp-row rp-profile">
      <span class="rp-label">{{ t('recipePicker.lProfile') }}</span>
      <!-- Plain .rp-val, not a pill: the profile is one of the card's FACTS,
           like the grinder or the dose, so it's read the same way. The pill it
           used to be made it look like a control, and put a third shape on a
           card that already carries label/value pairs and (accented) kit
           chips. -->
      <span class="rp-val">{{ recipeProfileTitle(entry) }}</span>
    </div>
    <!-- Only rendered when there IS kit: the row used to render empty so
         every card matched height either way, which bought that evenness
         with a band of nothing under most of them. A card with kit simply
         being taller reads fine. -->
    <!-- One line, scrolled by hand when there is more kit than card. Not
         wrapped: a card that grows a line for its third chip changes height,
         and these sit in a list whose even heights are what you scan down.
         Not ellipsised either — "Decent 18g, RD…" hides exactly the part that
         tells two recipes on the same basket apart. -->
    <!-- (Compact cards carry their kit on the grinder line above.) -->
    <div v-if="!compact && (kit.length || reserveKit)" class="rp-kit">
      <span v-for="name in kit" :key="name" class="rp-kit-chip">{{ name }}</span>
      <!-- A real chip, just invisible: it reserves EXACTLY a chip's height,
           whatever that becomes, instead of a magic number here that has to be
           kept in step with .rp-kit-chip's padding and font size. -->
      <span v-if="!kit.length" class="rp-kit-chip rp-kit-ghost" aria-hidden="true">—</span>
    </div>
  </div>
</template>
