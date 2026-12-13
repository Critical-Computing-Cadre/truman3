import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { createDb, schema } from "@truman3/db";
import { and, eq } from "drizzle-orm";

const STATE_FILE = path.resolve(import.meta.dirname, "../.e2e-state.json");
const { databaseUrl } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as { databaseUrl: string };
const database = createDb(databaseUrl);

test.afterAll(async () => {
  await database.close();
});

/** What someone's browser reported about a page, by type, oldest first. */
async function reported(externalId: string, type: string) {
  const rows = await database.db
    .select({ payload: schema.events.payload })
    .from(schema.events)
    .innerJoin(schema.participants, eq(schema.participants.id, schema.events.participantId))
    .where(and(eq(schema.participants.externalId, externalId), eq(schema.events.type, type)))
    // In the order they happened: without this, the database may return them in any order.
    .orderBy(schema.events.occurredAt, schema.events.id);
  return rows.map(({ payload }) => payload as Record<string, unknown>);
}

async function joinEatSnap(page: Page, id: string) {
  await page.goto(`/join/eatsnap?PROLIFIC_PID=${id}`);
  await page.getByRole("button", { name: "I agree" }).click();
  await page.getByLabel("Username").fill(`pages${Date.now() % 1_000_000}`);
  await page.getByLabel("Name", { exact: true }).fill("Test Person");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("article").first()).toBeVisible();
}

test("Help on the settings page opens the Help page, and opening and leaving it are recorded", async ({
  page,
}, testInfo) => {
  const id = `PAGES-${testInfo.project.name}-${Date.now()}`;
  await joinEatSnap(page, id);
  await page.goto("/settings");
  const more = page.getByRole("list", { name: "More settings" });
  await expect(page.getByRole("link", { name: "About EatSnap.Love" })).toBeVisible();

  await more.getByRole("link", { name: "Help" }).click();
  await expect(page.getByRole("heading", { name: "Help", level: 1 })).toBeVisible();
  await expect(page.getByTestId("site-page")).toContainText("Need a hand with EatSnap.Love?");
  await expect
    .poll(() => reported(id, "site_page.opened"), { timeout: 15_000 })
    .toEqual([{ page: "help", kind: "written", from: "settings-help" }]);

  // Long enough on the page that the time recorded can't round to nothing.
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect
    .poll(async () => (await reported(id, "site_page.left"))[0], { timeout: 15_000 })
    .toMatchObject({ page: "help", kind: "written", scrolled: expect.any(Number) });
  const [left] = await reported(id, "site_page.left");
  expect(left?.ms).toBeGreaterThan(0);

  // The cover story is a line on the settings page too.
  await page.getByRole("link", { name: "About EatSnap.Love" }).click();
  await expect(page.getByRole("heading", { name: "About EatSnap.Love", level: 1 })).toBeVisible();
  await expect
    .poll(async () => (await reported(id, "site_page.opened")).map(({ from }) => from))
    .toEqual(["settings-help", "settings"]);

  // Leaving for another site and coming back through the browser's back-forward cache is leaving,
  // then a new opening of the same page.
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await expect
    .poll(async () => (await reported(id, "site_page.opened")).map(({ page }) => page), {
      timeout: 15_000,
    })
    .toEqual(["help", "about", "about"]);
  expect((await reported(id, "site_page.left")).map(({ page }) => page)).toEqual(["help", "about"]);
});

test("a condition that hides About has no About line on its settings page", async ({
  page,
}, testInfo) => {
  await page.goto(`/join/site-pages-e2e?PROLIFIC_PID=QUIET-${testInfo.project.name}-${Date.now()}`);
  await expect(page.getByText("Welcome to Commons")).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Help" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /^About/ })).toHaveCount(0);
  // Nothing else on the page leads to it either.
  await expect(page.locator('a[href^="/site/about"]')).toHaveCount(0);
});
