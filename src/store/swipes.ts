import type { Household, WeeklyChoice } from "../shared/household";

/** A swipe made on this phone, kept for undo. */
export interface Swipe {
  week: string;
  id: string;
  choice: WeeklyChoice;
}

export const isSwipe = (value: unknown): value is Swipe =>
  !!value &&
  typeof (value as Swipe).week === "string" &&
  typeof (value as Swipe).id === "string" &&
  ((value as Swipe).choice === "liked" || (value as Swipe).choice === "passed");

/**
 * This phone's latest swipe in the selected week that still stands. Other weeks keep their own undo history.
 */
export function popUndo(
  swipes: readonly Swipe[],
  state: Pick<Household, "week" | "weeklyChoices" | "discarded">,
): { swipes: Swipe[]; undo?: Swipe } {
  const choices = state.weeklyChoices[state.week];
  const rest = swipes.filter(
    (swipe) => swipe.week !== state.week || (choices?.[swipe.id] === swipe.choice && !state.discarded.includes(swipe.id)),
  );
  const index = rest.findLastIndex((swipe) => swipe.week === state.week);
  if (index >= 0) {
    const [undo] = rest.splice(index, 1);
    return { swipes: rest, undo };
  }
  return { swipes: rest };
}
