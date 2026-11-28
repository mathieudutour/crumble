import { describe, expect, it } from "vitest";
import { popUndo, type Swipe } from "./swipes";

const WEEK = "2026-11-16";
const NEXT = "2026-11-23";
const a: Swipe = { week: WEEK, id: "a", choice: "liked" };
const b: Swipe = { week: WEEK, id: "b", choice: "passed" };
const next: Swipe = { ...a, week: NEXT };

describe("popUndo", () => {
  it("undoes this phone's latest swipe in the selected week", () => {
    const { undo, swipes } = popUndo([a, b, next], {
      week: WEEK,
      weeklyChoices: { [WEEK]: { a: "liked", b: "passed" }, [NEXT]: { a: "liked" } },
      discarded: [],
    });
    expect(undo).toEqual(b);
    expect(swipes).toEqual([a, next]);
  });

  it("skips a swipe the other person overrode, instead of undoing their decision", () => {
    // This phone kept "b", the other phone passed on it right after.
    const { undo } = popUndo([a, { ...b, choice: "liked" }], {
      week: WEEK,
      weeklyChoices: { [WEEK]: { a: "liked", b: "passed" } },
      discarded: [],
    });
    expect(undo).toEqual(a);
  });

  it("does nothing when no swipe still stands", () => {
    expect(popUndo([a], { week: WEEK, weeklyChoices: {}, discarded: [] })).toEqual({ swipes: [] });
  });
});
