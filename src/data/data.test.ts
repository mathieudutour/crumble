import { describe, expect, it } from "vitest";
import { FIXED_MEALS, MEALS } from "./meals";
import { RECIPES } from "./recipes";
import { SEASONS } from "./seasons";

const ALL = [...MEALS, ...Object.values(FIXED_MEALS)];

describe("data", () => {
  it("gives every meal a recipe, and every recipe a meal", () => {
    expect(ALL.filter((m) => !RECIPES[m.id]?.length).map((m) => m.id)).toEqual(
      [],
    );
    expect(
      Object.keys(RECIPES).filter((id) => !ALL.some((m) => m.id === id)),
    ).toEqual([]);
  });

  it("only lists seasons for known meals, with valid months", () => {
    for (const [id, months] of Object.entries(SEASONS)) {
      expect(
        MEALS.some((m) => m.id === id),
        id,
      ).toBe(true);
      expect(
        months.every((m) => Number.isInteger(m) && m >= 1 && m <= 12),
        id,
      ).toBe(true);
    }
  });

  it("marks every quiche as a lunch", () => {
    expect(MEALS.filter((m) => m.quiche && m.type !== "lunch")).toEqual([]);
  });

  it("keeps recipe steps measurable, with no vague amounts", () => {
    const vague =
      /\b(un peu|un filet|une noix|quelques|à volonté|si tu aimes|à hauteur|recouvre)\b|sel, poivre/i;
    const found = Object.entries(RECIPES).flatMap(([id, steps]) =>
      steps.filter((step) => vague.test(step)).map((step) => `${id}: ${step}`),
    );
    expect(found).toEqual([]);
  });

  it("leaves utensil sizes out of recipe steps", () => {
    const sized =
      /\b(cocotte|casserole|poêle|sauteuse|plat|moule|marmite|faitout|wok|ramequins?\}?)\b[^.,;:]{0,25}?\b\d+(,\d+)? ?(cm|L)\b(?!\})/;
    const found = Object.entries(RECIPES).flatMap(([id, steps]) =>
      steps
        .filter((step) => sized.test(step.replace(/\{[^}]*\}/g, "")))
        .map((step) => `${id}: ${step}`),
    );
    expect(found).toEqual([]);
  });
});
