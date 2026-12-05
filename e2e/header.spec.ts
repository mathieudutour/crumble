import { expect, test } from "@playwright/test";

test("the opaque app header reaches the top while keeping its title below the safe area", async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 54 } });
  await page.goto("/#planning");
  const header = page.getByRole("banner");
  const title = header.getByRole("heading", { name: "Crumble" });
  await expect(title).toBeVisible();
  expect((await header.boundingBox())!.y).toBe(0);
  expect((await title.boundingBox())!.y).toBeGreaterThanOrEqual(54);
  expect(await header.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
});
