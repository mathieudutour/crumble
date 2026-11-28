import { expect, test } from "@playwright/test";
import { chooseEnoughDishes, makePlan } from "./helpers";

test("the planning toast leaves the discard button tappable", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 650 });
  await chooseEnoughDishes(page);
  const discard = page.getByRole("button", { name: "Écarter définitivement" });

  const hit = await discard.evaluate((button) => {
    const toast = document.querySelector(".toast.on");
    const notice = toast?.getBoundingClientRect();
    if (!notice) return { overlapping: false, target: "no toast" };
    const buttonRect = button.getBoundingClientRect();
    scrollBy(0, buttonRect.top + buttonRect.height / 2 - (notice.top + notice.height / 2));
    const rect = button.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const target = document.elementFromPoint(x, y);
    return {
      overlapping: x >= notice.left && x <= notice.right && y >= notice.top && y <= notice.bottom,
      target: button.contains(target) ? "discard button" : target?.closest(".toast") ? "toast" : target?.tagName,
    };
  });

  expect(hit).toEqual({ overlapping: true, target: "discard button" });
});

// Every visible control must be the topmost element at its centre: a stray layer over the page can block taps.
for (const hash of ["#choisir", "#planning", "#courses", "#recettes", "#foyer"]) {
  test(`every control on ${hash} can be tapped`, async ({ page }) => {
    await makePlan(page);
    await page.goto(`/${hash}`);
    await page.waitForTimeout(300);
    const blocked = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("button, a, input, select, textarea")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.width &&
            r.height &&
            r.top >= 0 &&
            r.bottom <= innerHeight &&
            getComputedStyle(el).opacity !== "0" &&
            !el.closest(".swipe-actions")
          );
        })
        .filter((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return top && !el.contains(top) && !top.contains(el);
        })
        .map((el) =>
          (el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 40),
        ),
    );
    expect(blocked).toEqual([]);
  });
}
