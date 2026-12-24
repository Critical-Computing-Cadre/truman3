import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { createDb, schema } from "@truman3/db";
import { createStorage, storageConfigFromEnv } from "@truman3/storage";
import { importStudyFolder } from "@truman3/study-import";
import { and, desc, eq } from "drizzle-orm";
import { APP_PORT } from "../playwright.config.ts";

const app = `http://localhost:${APP_PORT}`;
const STATE_FILE = path.resolve(import.meta.dirname, "../.e2e-state.json");
const { databaseUrl } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as { databaseUrl: string };
const database = createDb(databaseUrl);

test.afterAll(async () => {
  await database.close();
});

/** What a participant's world recorded of one type, newest first. */
async function recorded(externalId: string, type: string) {
  const [row] = await database.db
    .select({ worldId: schema.worldMemberships.worldId })
    .from(schema.participants)
    .innerJoin(
      schema.worldMemberships,
      eq(schema.worldMemberships.participantId, schema.participants.id),
    )
    .where(eq(schema.participants.externalId, externalId));
  const events = await database.db
    .select({ payload: schema.events.payload })
    .from(schema.events)
    .where(and(eq(schema.events.worldId, row?.worldId as string), eq(schema.events.type, type)))
    .orderBy(desc(schema.events.id));
  return events.map(({ payload }) => payload);
}

/**
 * The box that looks something up. On a wide screen it's in the top bar. A phone's top bar has no
 * room for it, so there a button in the top bar opens the search page, and its own box is used.
 */
async function topBox(page: Page) {
  const box = page.getByRole("searchbox", { name: "Search", exact: true });
  if (await box.isVisible()) {
    return box;
  }
  await page.locator('[data-bar="top"]').getByRole("link", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/\/search/);
  return page.getByRole("searchbox", { name: "Search words" });
}

test("search finds a post and records opening it", async ({ page }, testInfo) => {
  // The Forum starter has search on, and its posts have pages of their own to open. The example study doesn't (it keeps an older design).
  const imported = await importStudyFolder(
    database.db,
    createStorage(storageConfigFromEnv()),
    path.resolve(import.meta.dirname, "../../studies/starters/forum"),
    { launch: true },
  );
  expect(imported.status).not.toBe("failed");

  const stamp = Date.now() % 100000;
  const id = `SEARCH-${testInfo.project.name}-${stamp}`;
  await page.goto(`${app}/join/forum-starter?PROLIFIC_PID=${id}`);
  await page.getByRole("button", { name: "I agree" }).click();
  await page.getByLabel("Username").fill(`search_${stamp}`);
  await page.getByLabel("Name", { exact: true }).fill("Sam Searcher");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.locator("article").first()).toBeVisible();

  const box = await topBox(page);
  await box.fill("creek crossing north loop");
  await box.press("Enter");
  await expect(page).toHaveURL(/\/search\?q=creek/);

  await page.getByRole("tab", { name: "Posts" }).click();
  await expect(page).toHaveURL(/tab=posts/);
  const post = page.locator("article").filter({ hasText: "the creek crossing on the north loop" });
  await expect(post).toHaveCount(1);
  await expect(page.getByRole("tab", { name: "Communities" })).toBeVisible();

  // The search itself is recorded, with what it found.
  await expect.poll(async () => (await recorded(id, "search.submitted")).length).toBeGreaterThan(0);

  // Acting on a result refetches the page's queries, and that is not another search.
  await post.getByRole("button", { name: "Vote up" }).first().click();
  await expect(post.getByRole("button", { name: "Vote up" }).first()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.reload();
  await expect(post).toHaveCount(1);
  // Two: the search, and the switch to the Posts tab. Neither the vote nor the reload adds one.
  expect(await recorded(id, "search.submitted")).toHaveLength(2);

  await post
    .getByRole("link", { name: /creek crossing/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/p\//);
  await expect
    .poll(async () => (await recorded(id, "search.result_opened"))[0])
    .toMatchObject({ query: "creek crossing north loop", kind: "post", rank: 1 });

  // Nothing found says so.
  await page.goto(`${app}/search?q=zzzzqqqq`);
  await expect(page.getByText('No results for "zzzzqqqq"')).toBeVisible();

  // With nothing searched for, the page lists what they searched for lately, newest first.
  await page.goto(`${app}/search`);
  const recent = page.getByRole("region", { name: "Recent searches" }).getByRole("link");
  await expect(recent).toHaveText(["zzzzqqqq", "creek crossing north loop"]);
  // Only blanks in the address is the same as nothing.
  await page.goto(`${app}/search?q=%20%20`);
  await expect(recent).toHaveText(["zzzzqqqq", "creek crossing north loop"]);
  await expect(page.getByText("Search isn't working right now.")).toHaveCount(0);
});

test("a study without search keeps the old box", async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name === "phone",
    "EatSnap shows its box for show only on a wide screen.",
  );
  const id = `NOSEARCH-${testInfo.project.name}-${Date.now()}`;
  await page.goto(`${app}/join/eatsnap?PROLIFIC_PID=${id}`);
  await page.getByRole("button", { name: "I agree" }).click();
  await page.getByLabel("Username").fill(`nosearch_${Date.now() % 100000}`);
  await page.getByLabel("Name", { exact: true }).fill("Test Person");
  await page.getByLabel("Bio").fill("Just testing");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("article").first()).toBeVisible();

  // EatSnap has no hashtags, so its box is for show: pressing Enter goes nowhere new.
  const box = await topBox(page);
  await box.fill("pizza");
  await box.press("Enter");
  // The page sends what it's tracked every five seconds, so this waits for longer than that.
  await expect
    .poll(async () => await recorded(id, "decor.pressed"), { timeout: 15_000 })
    .toContainEqual(expect.objectContaining({ key: "search" }));
  await expect(page).not.toHaveURL(/\/search/);
  await expect(page).not.toHaveURL(/\/tags\//);
});
