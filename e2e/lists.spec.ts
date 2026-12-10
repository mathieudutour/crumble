import { expect, test } from "@playwright/test";
import { finger, makePlan } from "./helpers";

test.beforeEach(async ({ page }) => {
  await makePlan(page);
});

test("a planned dish is taken off with a swipe, and « Annuler » puts it back", async ({
  page,
}) => {
  const row = page.locator(".day .swipe-row").first();
  const dish = (await row.locator(".what").innerText()).trim();
  const touch = await finger(page);
  await touch.swipeLeft(row, 120);
  await row.locator(".swipe-action", { hasText: "Retirer" }).click();
  await expect(page.locator(".toast")).toContainText(`Retiré : ${dish}`);
  await page.locator(".toast button", { hasText: "Annuler" }).click();
  await expect(
    page.locator(".day .what", { hasText: dish }).first(),
  ).toBeVisible();
});

test("an empty meal's plus stays in its row and opens the dish picker", async ({
  page,
}) => {
  const planned = page.locator(".day .swipe-row").first();
  await (await finger(page)).swipeLeft(planned, 120);
  await planned.getByRole("button", { name: "Retirer" }).click();

  // The drawn plan is random (a removed batch dish can also take its leftovers along), so take any empty meal.
  const picker = page
    .locator(".day .meal")
    .getByRole("button", { name: /Choisir un plat/ })
    .first();
  await expect(picker).toBeVisible();
  const plus = await picker.locator(".thumb").boundingBox();
  const row = await picker.boundingBox();
  expect(plus!.y).toBeGreaterThanOrEqual(row!.y);
  expect(plus!.y + plus!.height).toBeLessThanOrEqual(row!.y + row!.height);
  // A click (not a raw tap at the thumb's coordinates) waits until the « Annuler » toast no longer covers the row.
  await picker.click();
  await expect(page.locator(".sheet h2")).toContainText("Que manger");
});

test("« Changer » from a swipe opens the dish picker", async ({ page }) => {
  const row = page.locator(".day .swipe-row").first();
  await (await finger(page)).swipeLeft(row, 120);
  await row.locator(".swipe-action", { hasText: "Changer" }).click();
  await expect(page.locator(".sheet")).toHaveCount(1);
  await expect(page.locator(".sheet h2")).toContainText("Que manger");
});

test("a full swipe on a shopping item moves it to « Toujours à la maison », undoably", async ({
  page,
}) => {
  await page.goto("/#courses");
  const first = page.locator(".swipe-row .item").first();
  const name = await first.locator(".nm").innerText();
  await (await finger(page)).swipeLeft(page.locator(".swipe-row").first(), 300);
  await expect(page.locator(".toast")).toContainText(
    `${name} : toujours à la maison`,
  );
  await expect(page.locator(".pantry-toggle")).toContainText("(1)");
  await page.locator(".toast button", { hasText: "Annuler" }).click();
  await expect(page.locator(".pantry-toggle")).toHaveCount(0);
});

test("ticking a shopping item sinks it", async ({ page }) => {
  await page.goto("/#courses");
  const item = page.locator(".item-check").first();
  const name = await item.locator(".nm").innerText();
  await item.click();
  await expect(page.locator(".item.done .nm", { hasText: name })).toBeVisible();
});

test("a recipe swipe passes on the dish for the week, and « Annuler » clears the choice", async ({
  page,
}) => {
  await page.goto("/#recettes");
  const row = page.locator(".swipe-row").first();
  await (await finger(page)).swipeLeft(row, 300);
  await expect(page.locator(".toast")).toContainText("Passé cette semaine");
  await expect(row).toContainText("passé cette semaine");
  await expect(
    page.getByRole("heading", { name: "Écartés définitivement (0)" }),
  ).toBeAttached();
  await page.locator(".toast button", { hasText: "Annuler" }).click();
  await expect(row).not.toContainText("passé cette semaine");
});
