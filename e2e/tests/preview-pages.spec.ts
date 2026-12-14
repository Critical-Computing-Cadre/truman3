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

/** What was recorded for someone, by type, oldest first. */
async function recorded(externalId: string, type: string) {
  const rows = await database.db
    .select({ payload: schema.events.payload })
    .from(schema.events)
    .innerJoin(schema.participants, eq(schema.participants.id, schema.events.participantId))
    .where(and(eq(schema.participants.externalId, externalId), eq(schema.events.type, type)))
    .orderBy(schema.events.occurredAt, schema.events.id);
  return rows.map(({ payload }) => payload as Record<string, unknown>);
}

async function joinEatSnap(page: Page, id: string) {
  await page.goto(`/join/eatsnap?PROLIFIC_PID=${id}`);
  await page.getByRole("button", { name: "I agree" }).click();
  await page.getByLabel("Username").fill(`prev${Date.now() % 1_000_000}`);
  await page.getByLabel("Name", { exact: true }).fill("Test Person");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("article").first()).toBeVisible();
}

test("Marketplace opens with its banner, an item opens with its button, and the button says it isn't open yet", async ({
  page,
}, testInfo) => {
  const id = `PREVIEW-${testInfo.project.name}-${Date.now()}`;
  // EatSnap is a classic site with site pages on, so it has Marketplace with the default items.
  await joinEatSnap(page, id);
  if (testInfo.project.name === "desktop") {
    // The tab in the top bar, which is a link to the page now, not a notice.
    await page.getByRole("banner").getByRole("link", { name: "Marketplace" }).click();
  } else {
    // A classic site on a phone has neither the tab nor the side menu, so it's opened by address.
    await page.goto("/site/marketplace?from=marketplace-tab");
  }

  await expect(page.getByRole("heading", { name: "Marketplace", level: 1 })).toBeVisible();
  await expect(page.getByRole("note")).toHaveText(
    "Marketplace is new, and we're still building it. Here's an early look.",
  );
  const items = page.getByTestId("preview-page").getByRole("link");
  await expect(items).toHaveCount(12);
  await expect
    .poll(() => recorded(id, "site_page.opened"), { timeout: 15_000 })
    .toEqual([{ page: "marketplace", kind: "preview", from: "marketplace-tab" }]);

  // An item down the list, so going back has somewhere to return to.
  const ninth = items.nth(8);
  await ninth.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(100);
  const shown = (await ninth.textContent()) ?? "";
  await ninth.click();

  // Its view has the item's title, under the page's.
  const title = page.getByRole("heading", { level: 2 });
  await expect(title).toBeVisible();
  // An item's view starts at the top.
  expect(await page.evaluate(() => window.scrollY)).toBeLessThan(before);
  expect(shown).toContain(await title.textContent());
  await page.getByRole("button", { name: "Message seller" }).click();
  await expect(page.getByText("This isn't open yet. We'll let you know when it is.")).toBeVisible();
  await expect
    .poll(() => recorded(id, "site_page.action_pressed"), { timeout: 15_000 })
    .toEqual([{ page: "marketplace", item: "default-9", action: 0, label: "Message seller" }]);
  expect(await recorded(id, "site_page.item_opened")).toEqual([
    { page: "marketplace", item: "default-9", position: 8 },
  ]);

  // Back to the same place in the list, and still the same visit: opening an item isn't leaving.
  await page.getByRole("button", { name: "Back" }).click();
  await expect(items).toHaveCount(12);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(before, -1);
  await page.goto("/");
  await expect(page.locator("article").first()).toBeVisible();
  await expect
    .poll(() => recorded(id, "site_page.left"), { timeout: 15_000 })
    .toEqual([expect.objectContaining({ page: "marketplace", kind: "preview" })]);
  expect(await recorded(id, "site_page.opened")).toHaveLength(1);
});

test("a condition that hides Marketplace has neither its tab nor its menu line", async ({
  page,
}, testInfo) => {
  await page.goto(
    `/join/site-pages-e2e?PROLIFIC_PID=NOMARKET-${testInfo.project.name}-${Date.now()}`,
  );
  await expect(page.getByText("Welcome to Commons")).toBeVisible();
  await page.goto("/");
  if (testInfo.project.name === "desktop") {
    // The other controls are there, so their being drawn isn't what's missing.
    await expect(page.getByRole("banner").getByRole("link", { name: "Video" })).toBeVisible();
    await expect(
      page.getByRole("navigation", { name: "More places" }).getByRole("link", { name: "Events" }),
    ).toBeVisible();
  }
  await expect(page.getByText("Marketplace", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Marketplace" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Marketplace" })).toHaveCount(0);
  await expect(page.locator('a[href^="/site/marketplace"]')).toHaveCount(0);
  // And its address has nothing.
  await page.goto("/site/marketplace?from=link");
  await expect(page.getByText("This page isn't available.")).toBeVisible();
});
