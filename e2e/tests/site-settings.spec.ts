import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { createDb, schema } from "@truman3/db";
import { and, eq } from "drizzle-orm";

const STATE_FILE = path.resolve(import.meta.dirname, "../.e2e-state.json");
const { databaseUrl } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as { databaseUrl: string };
const database = createDb(databaseUrl);

const DAY = 24 * 60 * 60 * 1000;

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

/** Moves their world's start back, so the study's time runs out. */
async function passTime(externalId: string, ms: number) {
  const [participant] = await database.db
    .select({ worldId: schema.worldMemberships.worldId })
    .from(schema.participants)
    .innerJoin(
      schema.worldMemberships,
      eq(schema.worldMemberships.participantId, schema.participants.id),
    )
    .where(eq(schema.participants.externalId, externalId));
  const worldId = participant?.worldId ?? "";
  const [world] = await database.db
    .select({ startedAt: schema.worlds.startedAt })
    .from(schema.worlds)
    .where(eq(schema.worlds.id, worldId));
  await database.db
    .update(schema.worlds)
    .set({ startedAt: new Date((world?.startedAt.getTime() ?? 0) - ms) })
    .where(eq(schema.worlds.id, worldId));
}

async function joinEatSnap(page: Page, id: string) {
  await page.goto(`/join/eatsnap?PROLIFIC_PID=${id}`);
  await page.getByRole("button", { name: "I agree" }).click();
  await page.getByLabel("Username").fill(`sets${Date.now() % 1_000_000}`);
  await page.getByLabel("Name", { exact: true }).fill("Test Person");
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator("article").first()).toBeVisible();
}

test("a settings page remembers a switch, records it, and the study's end says it changed nothing", async ({
  page,
}, testInfo) => {
  const id = `SETTINGS-${testInfo.project.name}-${Date.now()}`;
  await joinEatSnap(page, id);
  await page.goto("/settings");

  // EatSnap is a classic site: its settings page has that kind of site's title and sections, under
  // the lines that open real pages.
  await expect(page.getByRole("heading", { name: "Settings & privacy", level: 1 })).toBeVisible();
  const real = page.getByRole("list", { name: "Your settings" });
  await expect(real.getByRole("link", { name: "Edit profile" })).toBeVisible();
  const headings = page.getByRole("heading", { level: 2 });
  await expect(headings).toHaveText([
    "Audience and visibility",
    "Your activity",
    "Notifications",
    "Preferences",
  ]);
  const profileBox = await real.getByRole("link", { name: "Edit profile" }).boundingBox();
  const firstSection = await headings.first().boundingBox();
  expect(firstSection?.y).toBeGreaterThan(profileBox?.y ?? Number.POSITIVE_INFINITY);
  // None of the lines that were only for show; Help and About are at the end.
  await expect(page.locator("[data-decor^=settings-]")).toHaveCount(0);
  const more = page.getByRole("list", { name: "More settings" });
  await expect(more.getByRole("link")).toHaveText(["Help", "About EatSnap.Love"]);

  await page
    .getByRole("list", { name: "Notifications" })
    .getByRole("link", { name: "Notifications" })
    .click();
  await expect(page.getByRole("heading", { name: "Notifications", level: 1 })).toBeVisible();
  const comments = page.getByRole("switch", { name: "Comments" });
  await expect(comments).toHaveAttribute("aria-checked", "true");
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === "PUT" &&
      response.url().endsWith("/site/notifications/settings/comments"),
  );
  await comments.click();
  await expect(comments).toHaveAttribute("aria-checked", "false");
  expect((await saved).status()).toBe(204);
  await expect
    .poll(() => recorded(id, "site_page.opened"), { timeout: 15_000 })
    .toEqual([{ page: "notifications", kind: "settings", from: "settings" }]);

  // Back, and in again: it's still off, and it came from the server, not just this page.
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByRole("heading", { name: "Settings & privacy", level: 1 })).toBeVisible();
  await expect
    .poll(async () => (await recorded(id, "site_page.left"))[0], { timeout: 15_000 })
    .toMatchObject({ page: "notifications", kind: "settings" });
  await page.reload();
  await page
    .getByRole("list", { name: "Notifications" })
    .getByRole("link", { name: "Notifications" })
    .click();
  await expect(page.getByRole("switch", { name: "Comments" })).toHaveAttribute(
    "aria-checked",
    "false",
  );
  expect(await recorded(id, "site_page.setting_changed")).toEqual([
    { page: "notifications", setting: "comments", from: true, to: false },
  ]);

  // A choice, on another page.
  await page.goto("/settings");
  await page.getByRole("link", { name: "Display" }).click();
  await page.getByRole("combobox", { name: "Text size" }).selectOption("Large");
  await expect.poll(async () => (await recorded(id, "site_page.setting_changed")).length).toBe(2);
  expect((await recorded(id, "site_page.setting_changed"))[1]).toEqual({
    page: "display",
    setting: "text-size",
    from: "Medium",
    to: "Large",
  });

  // When the study's time is up, the next thing they see says the settings were part of the study.
  // That's the exit message in eatsnap as it's saved, or a page after the feed in the version
  // settings.spec launches (its exit sends them away), so this works whichever runs first.
  await passTime(id, 3 * DAY);
  await page.goto("/");
  await expect(
    page.getByText(
      "Some settings on EatSnap.Love, such as Audience, Your activity, Notifications, Display and Language, were part of the study and didn't change anything on the site, for you or anyone else.",
    ),
  ).toBeVisible();
  await expect(page.locator("article")).toHaveCount(0);
});

test("a switch that doesn't save goes back, and says so", async ({ page }, testInfo) => {
  const id = `SETTINGS-FAIL-${testInfo.project.name}-${Date.now()}`;
  await joinEatSnap(page, id);
  await page.route("**/api/site/*/settings/*", (route) =>
    route.fulfill({ status: 500, body: "{}" }),
  );
  await page.goto("/site/notifications?from=settings");
  const comments = page.getByRole("switch", { name: "Comments" });
  await expect(comments).toHaveAttribute("aria-checked", "true");
  await comments.click();
  await expect(page.getByRole("alert")).toHaveText("That didn't save. Try again.");
  await expect(comments).toHaveAttribute("aria-checked", "true");
  expect(await recorded(id, "site_page.setting_changed")).toEqual([]);
});
