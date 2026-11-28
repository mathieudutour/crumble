import { expect, test } from "@playwright/test";
import { finger, makePlan } from "./helpers";

test("a dish is kept by swiping its card right, or with the arrow keys", async ({ page }) => {
  await page.goto("/");
  const undo = page.getByRole("button", { name: "Annuler" });
  await expect(undo).toBeDisabled();
  const card = page.locator(".card").last();
  const box = (await card.boundingBox())!;
  const touch = await finger(page);
  await touch.drag(
    { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    { x: box.x + box.width + 120, y: box.y + box.height / 2 },
  );
  await expect(undo).toBeEnabled();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".card")).not.toHaveCount(0);
});

test("keeping enough dishes makes the week's plan and its shopping list", async ({ page }) => {
  await makePlan(page);
  await expect(page.locator(".day")).toHaveCount(7);
  await page.locator(".cta", { hasText: "Voir la liste de courses" }).click();
  await expect(page).toHaveURL(/#courses$/);
  await expect.poll(() => page.locator(".item").count()).toBeGreaterThan(5);
});

test("a passed dish returns next week and a discarded dish stays hidden until restored", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-17T12:00:00+01:00"));
  await page.addInitScript(() => {
    if (!localStorage.getItem("crumble/v1")) {
      localStorage.setItem("crumble/v1", JSON.stringify({
        household: { order: ["tartiflette", "poulet", "cabillaud"], week: "2026-11-16" },
      }));
    }
  });
  await page.goto("/");
  const top = page.locator('.card[aria-hidden="false"] h3');
  const passed = await top.innerText();
  await page.getByRole("button", { name: "Passer cette semaine" }).click();
  await expect(top).not.toHaveText(passed);
  const discarded = await top.innerText();
  await page.getByRole("button", { name: "Écarter définitivement" }).click();
  await expect(top).not.toHaveText(discarded);
  const third = await top.innerText();

  await page.getByRole("button", { name: "Semaine suivante" }).click();
  await expect(top).toHaveText(passed);
  await page.getByRole("button", { name: "Garder" }).click();
  await expect(top).toHaveText(third);
  await page.reload();
  await expect(top).toHaveText(third);
  await page.getByRole("button", { name: "Semaine précédente" }).click();
  await expect(top).toHaveText(third);
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(top).toHaveText(passed);
  await page.getByRole("button", { name: "Semaine suivante" }).click();
  await expect(top).toHaveText(third);

  await page.getByRole("link", { name: "Recettes" }).click();
  await page.getByRole("searchbox").fill(discarded);
  await page.getByRole("button", { name: `Réintégrer ${discarded}` }).click();
  await page.getByRole("link", { name: "Choisir" }).click();
  await expect(top).toHaveText(discarded);
});
