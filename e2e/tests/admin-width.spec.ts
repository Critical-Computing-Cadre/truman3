import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ADMIN_PORT } from "../playwright.config.ts";

const state = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../.e2e-state.json"), "utf8"),
) as { otherLabEmail: string; otherLabPassword: string };

// A table or a hidden label that's wider than the screen makes the whole page scroll sideways on a
// phone, and then buttons sit where a finger doesn't expect them. A wide table should scroll inside
// its own card.
test("the lab's pages are never wider than the screen", async ({ page }) => {
  await page.goto(`http://localhost:${ADMIN_PORT}`);
  await page.getByLabel("Email").fill(state.otherLabEmail);
  await page.getByLabel("Password").fill(state.otherLabPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  for (const name of ["Studies", "Your lab", "Access for agents"]) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    const { screen, content } = await page.evaluate(() => ({
      screen: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
    }));
    expect(content, `${name} is wider than the screen`).toBeLessThanOrEqual(screen);
  }
});

// With posts in it, a study's menus list them, and a long one used to widen the page. The first
// check of this used an empty draft, so it missed it.
test("a study's pages with something in them fit the screen, and a finger", async ({
  page,
}, testInfo) => {
  await page.goto(`http://localhost:${ADMIN_PORT}`);
  await page.getByLabel("Email").fill(state.otherLabEmail);
  await page.getByLabel("Password").fill(state.otherLabPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "New study" }).click();
  await page.getByLabel("Title").fill(`Widths ${testInfo.project.name} ${Date.now() % 1_000_000}`);
  await page.getByRole("radio", { name: "Forum", exact: true }).check();
  await page.getByRole("radio", { name: /Sample content/ }).check();
  await page.getByRole("radio", { name: /^Uniform/ }).check();
  await page.getByRole("button", { name: "Start the study" }).click();
  await expect(page.getByRole("button", { name: "Save as new version" })).toBeVisible();

  for (const name of ["Feed", "Cast", "Spaces", "Site pages", "Moderation", "Settings"]) {
    await page.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForLoadState("networkidle");
    // One landmark for the page itself, which a screen reader can jump to.
    await expect(page.getByRole("main")).toHaveCount(1);
    const { screen, content, narrow } = await page.evaluate(() => ({
      screen: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
      narrow: [...document.querySelectorAll("input[type=checkbox], input[type=radio]")]
        .map((input) => input.getBoundingClientRect().width)
        .filter((width) => width > 0 && width < 24).length,
    }));
    expect(content, `${name} is wider than the screen`).toBeLessThanOrEqual(screen);
    if (testInfo.project.name === "phone") {
      expect(narrow, `${name} has checkboxes too small to press`).toBe(0);
    }
  }
});
