import { describe, expect, it } from "vitest";
import { makeCatalogue } from "../lib/catalogue";
import { defaultDiners, makePlan, slotIndex } from "../lib/planning";
import {
  freshHousehold,
  householdReducer,
  normalizeHousehold,
  type Household,
  type HouseholdAction,
} from "./household";
import { applyOnServer, receive, visibleState, type ClientSync, type Envelope, type ServerState } from "./sync";

const WEEK = "2026-11-16";
const NEXT = "2026-11-23";
const catalogue = makeCatalogue();

function household(): Household {
  const state = freshHousehold(
    catalogue.swipeable.map((m) => m.id),
    WEEK,
  );
  const slots = makePlan({
    candidates: ["poulet", "cabillaud", "risotto", "omelette", "qlorraine", "lentilles"].map(
      (id) => catalogue.get(id)!,
    ),
    diners: defaultDiners(),
    habits: [],
    preferences: { weeknightMinutes: null, recent: new Map(), ratings: {}, kidsLike: {} },
    lookup: catalogue.get,
    random: () => 0.5,
  });
  return householdReducer(state, { type: "setPlan", week: WEEK, slots, key: "", keepFrom: "2026-01-01" });
}

/** A server and two phones, with messages delivered by hand so tests control the order. */
function network() {
  let server: ServerState = { household: household(), version: 0, recent: [] };
  const phone = (): ClientSync => ({ confirmed: server.household, version: server.version, pending: [] });
  const phones = { a: phone(), b: phone() };
  let n = 0;
  return {
    phones,
    /** The phone acts locally; the action waits to be sent. */
    act(name: "a" | "b", action: HouseholdAction): Envelope {
      const envelope = { id: `${name}-${n++}`, action };
      phones[name] = { ...phones[name], pending: [...phones[name].pending, envelope] };
      return envelope;
    },
    /** The server receives an envelope and broadcasts the result to both phones. */
    deliver(envelope: Envelope) {
      const result = applyOnServer(server, envelope);
      server = result.server;
      for (const name of ["a", "b"] as const) phones[name] = receive(phones[name], result.reply).sync;
      return result.reply;
    },
    server: () => server,
  };
}

describe("sync", () => {
  it("shows a phone's own actions before the server confirms them", () => {
    const net = network();
    net.act("a", { type: "setChecked", week: WEEK, key: "Carottes|g", value: true });
    expect(visibleState(net.phones.a).plans[WEEK]!.checked).toEqual({ "Carottes|g": true });
    expect(visibleState(net.phones.b).plans[WEEK]!.checked).toEqual({});
  });

  it("brings both phones to the server's state, whatever the order", () => {
    const net = network();
    const a1 = net.act("a", { type: "setChecked", week: WEEK, key: "Carottes|g", value: true });
    const b1 = net.act("b", { type: "setChecked", week: WEEK, key: "Oignons|", value: true });
    const b2 = net.act("b", { type: "placeMeal", week: WEEK, slot: slotIndex(0, true), mealId: "hachis" });
    const a2 = net.act("a", { type: "moveMeal", week: WEEK, from: slotIndex(0, true), to: slotIndex(3, true) });
    for (const e of [b1, a1, b2, a2]) net.deliver(e);
    const final = net.server().household;
    expect(visibleState(net.phones.a)).toEqual(final);
    expect(visibleState(net.phones.b)).toEqual(final);
    expect(final.plans[WEEK]!.checked).toEqual({ "Carottes|g": true, "Oignons|": true });
    expect(final.plans[WEEK]!.slots[slotIndex(3, true)]).toMatchObject({ mealId: "hachis" });
    expect(net.phones.a.pending).toEqual([]);
  });

  it("never cancels out two people ticking the same item", () => {
    const net = network();
    const a = net.act("a", { type: "setChecked", week: WEEK, key: "Carottes|g", value: true });
    const b = net.act("b", { type: "setChecked", week: WEEK, key: "Carottes|g", value: true });
    net.deliver(a);
    net.deliver(b);
    expect(net.server().household.plans[WEEK]!.checked).toEqual({ "Carottes|g": true });
  });

  it("applies an action resent after a reconnect only once", () => {
    const net = network();
    const a = net.act("a", { type: "setWeeklyChoice", week: WEEK, id: "tartiflette", choice: "liked" });
    expect(net.deliver(a)).toMatchObject({ t: "applied" });
    expect(net.deliver(a)).toEqual({ t: "duplicate", id: a.id });
    expect(net.server().version).toBe(1);
  });

  it("applies a delayed swipe to the week it was made for", () => {
    const net = network();
    const offline = net.act("a", { type: "setWeeklyChoice", week: WEEK, id: "tartiflette", choice: "passed" });
    net.deliver(net.act("b", { type: "setWeek", week: NEXT }));
    net.deliver(net.act("b", { type: "setWeeklyChoice", week: NEXT, id: "tartiflette", choice: "liked" }));
    net.deliver(offline);
    expect(net.server().household.weeklyChoices).toEqual({
      [WEEK]: { tartiflette: "passed" },
      [NEXT]: { tartiflette: "liked" },
    });
    expect(visibleState(net.phones.a)).toEqual(visibleState(net.phones.b));
  });

  it("rejects malformed actions without touching the household", () => {
    const net = network();
    const before = net.server();
    expect(applyOnServer(before, { id: "x", action: { type: "dropTables" } }).reply).toEqual({
      t: "rejected",
      id: "x",
    });
    expect(
      applyOnServer(before, { id: "y", action: { type: "setDiners", slot: 99, field: "adults", value: 3 } }).server
        .household,
    ).toEqual(before.household);
  });

  it("asks for a snapshot when it missed a change", () => {
    const sync: ClientSync = { confirmed: household(), version: 3, pending: [] };
    expect(receive(sync, { t: "applied", version: 5, id: "z", action: { type: "reviewPassed", week: WEEK } }).resync).toBe(true);
  });
});

describe("normalizeHousehold", () => {
  it("survives garbage and keeps what is valid", () => {
    expect(normalizeHousehold("nope", WEEK).week).toBe(WEEK);
    expect(normalizeHousehold({ week: "2026-11-13" }, WEEK).week).toBe("2026-11-09"); // a Friday snaps to its Monday
    const state = normalizeHousehold(
      {
        weeklyChoices: { [WEEK]: { poulet: "liked", "not-a-meal": "liked", cabillaud: 3 } },
        diners: "x",
        settings: { weeknightMinutes: "x" },
      },
      WEEK,
    );
    expect(state.weeklyChoices).toEqual({ [WEEK]: { poulet: "liked" } });
    expect(state.diners).toHaveLength(14);
    expect(state.settings.weeknightMinutes).toBe(45);
  });

  it("keeps old plans and starts fresh when global swipes have no week", () => {
    const { weeklyChoices: _, discarded: _discarded, ...saved } = household();
    const state = normalizeHousehold({ ...saved, liked: ["poulet"], noped: ["tartiflette"] }, WEEK);
    expect(state.weeklyChoices).toEqual({});
    expect(state.discarded).toEqual([]);
    expect(state.plans).toEqual(saved.plans);
  });
});

describe("household versions of built-in dishes", () => {
  const original = makeCatalogue().get("cabillaud")!;
  const edit = { ...original, name: "Cabillaud de la maison", ingredients: [["Dos de cabillaud", 500, "g"] as const] };

  it("replace the built-in dish, in the same place, until reset", () => {
    let state = household();
    state = householdReducer(state, { type: "saveMeal", meal: edit });
    const catalogue = makeCatalogue(state.customMeals);
    expect(catalogue.get("cabillaud")).toMatchObject({ name: "Cabillaud de la maison", edited: true });
    expect(catalogue.get("cabillaud")!.custom).toBeUndefined();
    expect(catalogue.swipeable.filter((m) => m.id === "cabillaud")).toHaveLength(1);
    expect(catalogue.swipeable.findIndex((m) => m.id === "cabillaud")).toBe(makeCatalogue().swipeable.findIndex((m) => m.id === "cabillaud"));
    state = householdReducer(state, { type: "saveMeal", meal: { ...edit, name: "Cabillaud, version 2" } });
    expect(state.customMeals).toHaveLength(1);
    state = householdReducer(state, { type: "deleteMeal", id: "cabillaud" });
    expect(makeCatalogue(state.customMeals).get("cabillaud")).toEqual(original);
    expect(state.order).toContain("cabillaud");
  });

  it("keep a habit-only dish habit-only, and never let an own dish be one", () => {
    const pesto = makeCatalogue().get("pesto")!;
    let state = householdReducer(household(), { type: "saveMeal", meal: { ...pesto, type: "dinner" } });
    expect(makeCatalogue(state.customMeals).get("pesto")!.type).toBe("fixed");
    state = householdReducer(state, { type: "saveMeal", meal: { ...pesto, id: "perso-x", type: "fixed" } });
    expect(makeCatalogue(state.customMeals).get("perso-x")).toBeUndefined();
  });
});

describe("starters and desserts", () => {
  const mousse = {
    id: "perso-mousse",
    emoji: "🍫",
    name: "Mousse au chocolat",
    type: "either" as const,
    course: "dessert" as const,
    time: "20 min",
    ingredients: [["Chocolat noir", 200, "g"] as const],
    months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  };
  const reduce = (state: Household, ...actions: HouseholdAction[]) => actions.reduce(householdReducer, state);
  const dinner = slotIndex(0, true);

  it("are never swiped nor drawn", () => {
    const state = reduce(household(), { type: "saveMeal", meal: mousse });
    const own = makeCatalogue(state.customMeals);
    expect(own.get(mousse.id)?.course).toBe("dessert");
    expect(own.swipeable.some((m) => m.id === mousse.id)).toBe(false);
    expect(state.weeklyChoices).toEqual({});
  });

  it("go with a plan saved before they existed, as the server still holds it", () => {
    const saved = reduce(household(), { type: "saveMeal", meal: mousse });
    const { extras: _, ...old } = saved.plans[WEEK]!;
    const state = reduce(
      { ...saved, plans: { [WEEK]: old } },
      { type: "addExtra", week: WEEK, slot: dinner, mealId: mousse.id },
    );
    expect(state.plans[WEEK]!.extras).toEqual([{ slot: dinner, mealId: mousse.id }]);
  });

  it("go with a meal, stay through a redraw, and leave with their recipe", () => {
    let state = reduce(
      household(),
      { type: "saveMeal", meal: mousse },
      { type: "addExtra", week: WEEK, slot: dinner, mealId: mousse.id },
      { type: "addExtra", week: WEEK, slot: dinner, mealId: mousse.id },
      // A main dish isn't an extra.
      { type: "addExtra", week: WEEK, slot: dinner, mealId: "poulet" },
    );
    expect(state.plans[WEEK]!.extras).toEqual([{ slot: dinner, mealId: mousse.id }]);
    state = reduce(state, {
      type: "setPlan",
      week: WEEK,
      slots: state.plans[WEEK]!.slots,
      key: "",
      keepFrom: "2026-01-01",
    });
    expect(state.plans[WEEK]!.extras).toHaveLength(1);
    expect(normalizeHousehold(JSON.parse(JSON.stringify(state)), WEEK).plans[WEEK]!.extras).toHaveLength(1);
    state = reduce(state, { type: "deleteMeal", id: mousse.id });
    expect(state.plans[WEEK]!.extras).toEqual([]);
  });
});
