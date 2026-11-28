// The household's shared state and the actions that change it. This runs on the phones and in the household's
// Durable Object, so it must stay pure and deterministic: no randomness, no clock, no browser APIs. Anything random
// (a shuffled deck, a drawn plan) is computed by the phone and carried in the action.

import { fitsDiet, NO_DIET, type Diet } from "../data/diet";
import type { Meal, Rating } from "../data/types";
import { builtInMeal, makeCatalogue, type MealLookup } from "../lib/catalogue";
import { avoidedIn } from "../lib/avoid";
import { applyDiners, clearSlot, moveMeal, placeMeal } from "../lib/planEdit";
import { fromIso, mondayOf, toIso } from "../lib/week";
import {
  DEFAULT_HABITS,
  defaultDiners,
  SLOT_COUNT,
  withPortions,
  type Diners,
  type Extra,
  type Habit,
  type Plan,
  type PlanSlot,
} from "../lib/planning";

export interface WeekPlan {
  slots: Plan;
  /** Inputs the plan was drawn from (see `planKey`), to flag a stale plan. */
  key: string;
  /** Ticked shopping items, by `ShoppingItem.key`. */
  checked: Record<string, boolean>;
  /**
   * Starters and desserts added to meals. A redraw keeps them. Missing from plans saved before they existed, which the
   * server and snapshots carry as stored.
   */
  extras?: Extra[];
}

export interface Settings {
  habits: Habit[];
  diet: Diet;
  /** Ingredients the household avoids (dislike or allergy): meals containing them are left out. */
  avoid: string[];
  /** Longest weekday dinner, in minutes; `null` for no limit. */
  weeknightMinutes: number | null;
}

export type WeeklyChoice = "liked" | "passed";

export interface Household {
  /** Deck order, shuffled once so the deck is stable across visits. Meals missing from it go last. */
  order: string[];
  /** Choices by Monday and dish id. A dish can be considered again in a different week. */
  weeklyChoices: Record<string, Record<string, WeeklyChoice>>;
  /** Dishes excluded from the deck and automatic planning across all weeks. */
  discarded: string[];
  /** Monday of the week being planned: this week or the next. */
  week: string;
  /** Plans by Monday. Past weeks are the household's history. */
  plans: Record<string, WeekPlan>;
  diners: Diners[];
  settings: Settings;
  /** Ingredients always at home, left off the shopping list. */
  pantry: Record<string, boolean>;
  ratings: Record<string, Rating>;
  kidsLike: Record<string, boolean>;
  customMeals: Meal[];
}

export type DinersField = keyof Diners;

/** Actions say the value they want rather than toggling, so two people acting at once never cancel each other. */
export type HouseholdAction =
  | { type: "setWeeklyChoice"; week: string; id: string; choice: WeeklyChoice | null; ifChoice?: WeeklyChoice }
  | { type: "reviewPassed"; week: string }
  | { type: "resetWeeklyChoices"; week: string }
  | { type: "setDiscarded"; id: string; value: boolean }
  | { type: "setWeek"; week: string }
  /** A freshly drawn plan. Plans of weeks before `keepFrom` are dropped from the history. */
  | { type: "setPlan"; week: string; slots: Plan; key: string; keepFrom: string }
  | { type: "placeMeal"; week: string; slot: number; mealId: string }
  | { type: "moveMeal"; week: string; from: number; to: number }
  | { type: "clearSlot"; week: string; slot: number }
  | { type: "setLock"; week: string; slot: number; locked: boolean }
  | { type: "addExtra"; week: string; slot: number; mealId: string }
  | { type: "removeExtra"; week: string; slot: number; mealId: string }
  | { type: "setChecked"; week: string; key: string; value: boolean }
  | { type: "clearChecked"; week: string }
  | { type: "setPantry"; name: string; value: boolean }
  | { type: "setDiners"; slot: number; field: DinersField; value: number }
  | { type: "resetDiners" }
  | { type: "setSettings"; settings: Partial<Settings> }
  | { type: "rate"; id: string; rating: Rating | null }
  | { type: "setKidsLike"; id: string; value: boolean }
  | { type: "saveMeal"; meal: Meal; week?: string }
  /** Deletes one of the household's own dishes, or brings a built-in dish back to its original recipe. */
  | { type: "deleteMeal"; id: string };

const MAX_DINERS = 12;

export const defaultSettings = (): Settings => ({
  habits: [...DEFAULT_HABITS],
  diet: { ...NO_DIET },
  avoid: [],
  weeknightMinutes: 45,
});

export const freshHousehold = (order: string[], week: string): Household => ({
  order,
  weeklyChoices: {},
  discarded: [],
  week,
  plans: {},
  diners: defaultDiners(),
  settings: defaultSettings(),
  pantry: {},
  ratings: {},
  kidsLike: {},
  customMeals: [],
});

// ---------- Validation (stored data and data from other phones are untrusted) ----------

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";
const strings = (value: unknown) => (Array.isArray(value) ? value.filter(isString) : []);
const flags = (value: unknown): Record<string, boolean> =>
  isObject(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, true] => entry[1] === true)) : {};
const isSlotIndex = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < SLOT_COUNT;
const isWeek = (value: unknown): value is string => isString(value) && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isMonday = (value: unknown): value is string => {
  if (!isWeek(value)) return false;
  const date = fromIso(value);
  return date.getDay() === 1 && toIso(date) === value;
};
const isWeeklyChoice = (value: unknown): value is WeeklyChoice => value === "liked" || value === "passed";
const canSwipe = (meal: Meal | undefined) => !!meal && meal.type !== "fixed" && !meal.course;

export function isMeal(value: unknown): value is Meal {
  return (
    isObject(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isString(value.emoji) &&
    isString(value.time) &&
    ["dinner", "lunch", "either", "fixed"].includes(value.type as string) &&
    Array.isArray(value.ingredients) &&
    value.ingredients.every((i) => Array.isArray(i) && isString(i[0]) && typeof i[1] === "number" && isString(i[2])) &&
    Array.isArray(value.months) &&
    value.months.every((m) => Number.isInteger(m))
  );
}

function isSlot(value: unknown): value is PlanSlot {
  if (!isObject(value)) return false;
  switch (value.kind) {
    case "none":
    case "free":
      return true;
    case "cook":
      return isString(value.mealId) && typeof value.portions === "number" && typeof value.factor === "number";
    case "leftovers":
      return isString(value.mealId) && isSlotIndex(value.from);
    default:
      return false;
  }
}

/**
 * A dish the household saved: their own dish, or their version of a built-in one (same id). A built-in dish keeps its
 * kind (a habit-only dish stays one); their own dishes can't be habit-only.
 */
function asHouseholdMeal(value: unknown): Meal | undefined {
  if (!isMeal(value)) return undefined;
  const original = builtInMeal(value.id);
  if (original) {
    const type = original.type === "fixed" ? "fixed" : value.type === "fixed" ? original.type : value.type;
    return { ...value, type, course: undefined, custom: undefined, edited: true };
  }
  const course = value.course === "entree" || value.course === "dessert" ? value.course : undefined;
  return value.type === "fixed" ? undefined : { ...value, course, custom: true, edited: undefined };
}

const isPlan = (value: unknown): value is Plan =>
  Array.isArray(value) && value.length === SLOT_COUNT && value.every(isSlot);

/** Starters and desserts that still exist, each once per meal. */
const cleanExtras = (value: unknown, lookup: MealLookup): Extra[] => {
  const extras: Extra[] = [];
  for (const e of Array.isArray(value) ? value : [])
    if (
      isObject(e) &&
      isSlotIndex(e.slot) &&
      isString(e.mealId) &&
      lookup(e.mealId)?.course &&
      !extras.some((x) => x.slot === e.slot && x.mealId === e.mealId)
    )
      extras.push({ slot: e.slot, mealId: e.mealId });
  return extras;
};

/** Slots pointing at meals that no longer exist become free. */
const cleanSlots = (slots: Plan, lookup: MealLookup): Plan =>
  slots.map((slot) => ("mealId" in slot && !lookup(slot.mealId) ? { kind: "free" } : slot));

function normalizeSettings(value: unknown, lookup: MealLookup): Settings {
  const settings = isObject(value) ? value : {};
  const habits = Array.isArray(settings.habits)
    ? settings.habits.filter(
        (h): h is Habit => isObject(h) && isSlotIndex(h.slot) && isString(h.mealId) && !!lookup(h.mealId),
      )
    : [...DEFAULT_HABITS];
  return {
    habits,
    diet: { ...NO_DIET, ...(isObject(settings.diet) ? flags(settings.diet) : {}) },
    avoid: strings(settings.avoid),
    weeknightMinutes:
      settings.weeknightMinutes === null || typeof settings.weeknightMinutes === "number"
        ? settings.weeknightMinutes
        : 45,
  };
}

/** A valid household from stored or received data, with defaults for anything missing or malformed. */
export function normalizeHousehold(value: unknown, fallbackWeek: string): Household {
  const stored = isObject(value) ? value : {};
  const customMeals = Array.isArray(stored.customMeals)
    ? stored.customMeals.flatMap((m) => {
        const meal = asHouseholdMeal(m);
        return meal ? [meal] : [];
      })
    : [];
  const lookup = makeCatalogue(customMeals).get;
  const known = (ids: unknown) => strings(ids).filter((id) => lookup(id));
  // Global swipes saved before weekly choices had no week attached. Keep the saved plans and start weekly choices fresh.
  const weeklyChoices: Household["weeklyChoices"] = {};
  for (const [week, choices] of Object.entries(isObject(stored.weeklyChoices) ? stored.weeklyChoices : {})) {
    if (!isMonday(week) || !isObject(choices)) continue;
    const valid = Object.entries(choices).filter(
      (entry): entry is [string, WeeklyChoice] => canSwipe(lookup(entry[0])) && isWeeklyChoice(entry[1]),
    );
    if (valid.length) weeklyChoices[week] = Object.fromEntries(valid);
  }
  const plans: Record<string, WeekPlan> = {};
  for (const [week, plan] of Object.entries(isObject(stored.plans) ? stored.plans : {})) {
    if (!isWeek(week) || !isObject(plan) || !isPlan(plan.slots)) continue;
    plans[week] = {
      slots: cleanSlots(plan.slots, lookup),
      key: isString(plan.key) ? plan.key : "",
      checked: flags(plan.checked),
      extras: cleanExtras(plan.extras, lookup),
    };
  }
  const diners = Array.isArray(stored.diners) && stored.diners.length === SLOT_COUNT ? stored.diners : [];
  return {
    order: known(stored.order),
    weeklyChoices,
    discarded: [...new Set(strings(stored.discarded).filter((id) => canSwipe(lookup(id))))],
    // Weeks always start on a Monday, whatever was stored.
    week: mondayOf(fromIso(isWeek(stored.week) ? stored.week : fallbackWeek)),
    plans,
    diners:
      diners.every((d) => isObject(d) && Number.isInteger(d.adults) && Number.isInteger(d.kids)) && diners.length
        ? (diners as Diners[])
        : defaultDiners(),
    settings: normalizeSettings(stored.settings, lookup),
    pantry: flags(stored.pantry),
    ratings: isObject(stored.ratings)
      ? (Object.fromEntries(Object.entries(stored.ratings).filter(([, r]) => r === 1 || r === -1)) as Record<
          string,
          Rating
        >)
      : {},
    kidsLike: flags(stored.kidsLike),
    customMeals,
  };
}

const ACTION_TYPES = new Set<HouseholdAction["type"]>([
  "setWeeklyChoice",
  "reviewPassed",
  "resetWeeklyChoices",
  "setDiscarded",
  "setWeek",
  "setPlan",
  "placeMeal",
  "moveMeal",
  "clearSlot",
  "setLock",
  "addExtra",
  "removeExtra",
  "setChecked",
  "clearChecked",
  "setPantry",
  "setDiners",
  "resetDiners",
  "setSettings",
  "rate",
  "setKidsLike",
  "saveMeal",
  "deleteMeal",
]);

/** Shape check for actions received from another phone. The reducer also ignores values it can't apply. */
export function isHouseholdAction(value: unknown): value is HouseholdAction {
  return isObject(value) && ACTION_TYPES.has(value.type as HouseholdAction["type"]);
}

// ---------- Reducer ----------

const without = (ids: string[], id: string) => ids.filter((x) => x !== id);
const withoutKey = <T>(record: Record<string, T>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
const setFlag = (record: Record<string, boolean>, key: string, value: boolean) =>
  value ? { ...record, [key]: true } : withoutKey(record, key);

function withWeeklyChoices(state: Household, week: string, choices: Record<string, WeeklyChoice>): Household {
  return {
    ...state,
    weeklyChoices: Object.keys(choices).length
      ? { ...state.weeklyChoices, [week]: choices }
      : withoutKey(state.weeklyChoices, week),
  };
}

function removeDishChoices(weeklyChoices: Household["weeklyChoices"], id: string): Household["weeklyChoices"] {
  return Object.fromEntries(
    Object.entries(weeklyChoices)
      .map(([week, choices]) => [week, withoutKey(choices, id)] as const)
      .filter(([, choices]) => Object.keys(choices).length),
  );
}

function updatePlan(state: Household, week: string, update: (plan: WeekPlan) => WeekPlan): Household {
  const plan = state.plans[week];
  return plan ? { ...state, plans: { ...state.plans, [week]: update(plan) } } : state;
}

/** New diners, with the plan being made adjusted to them rather than left out of date. */
function withDiners(state: Household, diners: Diners[]): Household {
  const lookup = makeCatalogue(state.customMeals).get;
  const habitFor = (slot: number) => {
    const habit = state.settings.habits.find((h) => h.slot === slot);
    const meal = habit && !state.discarded.includes(habit.mealId) && lookup(habit.mealId);
    return meal && fitsDiet(meal, state.settings.diet) && !avoidedIn(meal, state.settings.avoid).length ? meal : undefined;
  };
  const next = { ...state, diners };
  return updatePlan(next, state.week, (plan) => ({ ...plan, slots: applyDiners(plan.slots, diners, lookup, habitFor) }));
}

export function householdReducer(state: Household, action: HouseholdAction): Household {
  const lookup = () => makeCatalogue(state.customMeals).get;
  switch (action.type) {
    case "setWeeklyChoice": {
      const { week, id, choice, ifChoice } = action;
      if (!isMonday(week) || !isString(id) || !canSwipe(lookup()(id)) || state.discarded.includes(id)) return state;
      if (choice !== null && !isWeeklyChoice(choice)) return state;
      const choices = state.weeklyChoices[week] ?? {};
      if (ifChoice !== undefined && ifChoice !== choices[id]) return state;
      return withWeeklyChoices(state, week, choice === null ? withoutKey(choices, id) : { ...choices, [id]: choice });
    }
    case "reviewPassed": {
      if (!isMonday(action.week) || !state.weeklyChoices[action.week]) return state;
      const choices = Object.entries(state.weeklyChoices[action.week]!).filter(([, choice]) => choice === "liked");
      return withWeeklyChoices(state, action.week, Object.fromEntries(choices));
    }
    case "resetWeeklyChoices":
      return isMonday(action.week) ? withWeeklyChoices(state, action.week, {}) : state;
    case "setDiscarded": {
      const { id, value } = action;
      if (!isString(id) || typeof value !== "boolean" || !canSwipe(lookup()(id))) return state;
      if (state.discarded.includes(id) === value) return state;
      return { ...state, discarded: value ? [...state.discarded, id] : without(state.discarded, id) };
    }
    case "setWeek":
      return isMonday(action.week) ? { ...state, week: action.week } : state;
    case "setPlan": {
      if (!isWeek(action.week) || !isPlan(action.slots)) return state;
      const kept = Object.entries(state.plans).filter(([week]) => !isWeek(action.keepFrom) || week >= action.keepFrom);
      return {
        ...state,
        weeklyChoices: isWeek(action.keepFrom)
          ? Object.fromEntries(Object.entries(state.weeklyChoices).filter(([week]) => week >= action.keepFrom))
          : state.weeklyChoices,
        plans: {
          ...Object.fromEntries(kept),
          [action.week]: {
            slots: action.slots,
            key: isString(action.key) ? action.key : "",
            checked: {},
            extras: state.plans[action.week]?.extras ?? [],
          },
        },
      };
    }
    case "placeMeal": {
      const meal = lookup()(action.mealId);
      if (!meal || !isSlotIndex(action.slot)) return state;
      return updatePlan(state, action.week, (plan) => ({
        ...plan,
        slots: placeMeal(plan.slots, action.slot, meal, state.diners, lookup()),
      }));
    }
    case "moveMeal":
      if (!isSlotIndex(action.from) || !isSlotIndex(action.to)) return state;
      return updatePlan(state, action.week, (plan) => ({
        ...plan,
        slots: moveMeal(plan.slots, action.from, action.to, state.diners, lookup()),
      }));
    case "clearSlot":
      if (!isSlotIndex(action.slot)) return state;
      return updatePlan(state, action.week, (plan) => ({
        ...plan,
        slots: clearSlot(plan.slots, action.slot, state.diners, lookup()),
      }));
    case "setLock":
      return updatePlan(state, action.week, (plan) => ({
        ...plan,
        slots: plan.slots.map((slot, i) =>
          i === action.slot && slot.kind === "cook" ? { ...slot, locked: action.locked === true } : slot,
        ),
      }));
    case "addExtra":
    case "removeExtra": {
      if (!isSlotIndex(action.slot) || !lookup()(action.mealId)?.course) return state;
      const same = (e: Extra) => e.slot === action.slot && e.mealId === action.mealId;
      return updatePlan(state, action.week, (plan) => ({
        ...plan,
        extras: [
          ...(plan.extras ?? []).filter((e) => !same(e)),
          ...(action.type === "addExtra" ? [{ slot: action.slot, mealId: action.mealId }] : []),
        ],
      }));
    }
    case "setChecked":
      if (!isString(action.key)) return state;
      return updatePlan(state, action.week, (plan) => ({
        ...plan,
        checked: setFlag(plan.checked, action.key, action.value === true),
      }));
    case "clearChecked":
      return updatePlan(state, action.week, (plan) => ({ ...plan, checked: {} }));
    case "setPantry":
      return isString(action.name)
        ? { ...state, pantry: setFlag(state.pantry, action.name, action.value === true) }
        : state;
    case "setDiners": {
      if (
        !isSlotIndex(action.slot) ||
        (action.field !== "adults" && action.field !== "kids") ||
        !Number.isFinite(action.value)
      )
        return state;
      const value = Math.max(0, Math.min(MAX_DINERS, Math.round(action.value)));
      return withDiners(
        state,
        state.diners.map((d, slot) => (slot === action.slot ? { ...d, [action.field]: value } : d)),
      );
    }
    case "resetDiners":
      return withDiners(state, defaultDiners());
    case "setSettings":
      return {
        ...state,
        settings: normalizeSettings(
          { ...state.settings, ...(isObject(action.settings) ? action.settings : {}) },
          lookup(),
        ),
      };
    case "rate":
      if (!isString(action.id)) return state;
      return {
        ...state,
        ratings:
          action.rating === 1 || action.rating === -1
            ? { ...state.ratings, [action.id]: action.rating }
            : withoutKey(state.ratings, action.id),
      };
    case "setKidsLike":
      return isString(action.id)
        ? { ...state, kidsLike: setFlag(state.kidsLike, action.id, action.value === true) }
        : state;
    case "saveMeal": {
      const meal = asHouseholdMeal(action.meal);
      if (!meal) return state;
      const customMeals = [...state.customMeals.filter((m) => m.id !== meal.id), meal];
      // Starters and desserts are never swiped nor drawn.
      if (meal.course)
        return {
          ...state,
          customMeals,
          order: without(state.order, meal.id),
          weeklyChoices: removeDishChoices(state.weeklyChoices, meal.id),
          discarded: without(state.discarded, meal.id),
        };
      // An edit (of a built-in dish, or of their own) replaces the saved version, if any.
      if (meal.edited || state.customMeals.some((m) => m.id === meal.id)) return { ...state, customMeals };
      // A main dish the household adds is kept for the week they were planning when they saved it.
      const next = {
        ...state,
        customMeals,
        order: [meal.id, ...without(state.order, meal.id)],
      };
      return isMonday(action.week)
        ? withWeeklyChoices(next, action.week, { ...state.weeklyChoices[action.week], [meal.id]: "liked" })
        : next;
    }
    case "deleteMeal": {
      if (!state.customMeals.some((m) => m.id === action.id)) return state;
      // A built-in dish isn't deleted: dropping the household's version brings back the original.
      if (builtInMeal(action.id)) return { ...state, customMeals: state.customMeals.filter((m) => m.id !== action.id) };
      const customMeals = state.customMeals.filter((m) => m.id !== action.id);
      const remaining = makeCatalogue(customMeals).get;
      const plans = Object.fromEntries(
        Object.entries(state.plans).map(([week, plan]) => [
          week,
          {
            ...plan,
            slots: withPortions(cleanSlots(plan.slots, remaining), state.diners, remaining),
            extras: (plan.extras ?? []).filter((e) => e.mealId !== action.id),
          },
        ]),
      );
      return {
        ...state,
        customMeals,
        plans,
        order: without(state.order, action.id),
        weeklyChoices: removeDishChoices(state.weeklyChoices, action.id),
        discarded: without(state.discarded, action.id),
        settings: { ...state.settings, habits: state.settings.habits.filter((h) => h.mealId !== action.id) },
      };
    }
  }
  return state;
}
