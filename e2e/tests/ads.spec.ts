import { readFileSync } from "node:fs";
import path from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { createDb, schema } from "@truman3/db";
import { and, eq } from "drizzle-orm";
import { ADMIN_PORT, APP_PORT } from "../playwright.config.ts";

// "Why am I seeing this ad?" (ADR 132): an ad's label opens a sheet, on a post and on a pre-roll,
// at phone and desktop widths.

const STATE_FILE = path.resolve(import.meta.dirname, "../.e2e-state.json");
const { databaseUrl, otherLabEmail, otherLabPassword } = JSON.parse(
  readFileSync(STATE_FILE, "utf8"),
) as Record<string, string>;
const database = createDb(databaseUrl as string);
const ADMIN = `http://localhost:${ADMIN_PORT}`;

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

/** A researcher starts a study from a starter with its sample content, and opens it. Returns its slug. */
async function launchStarter(browser: Browser, title: string, kind: string) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.goto(ADMIN);
  await page.getByLabel("Email").fill(otherLabEmail as string);
  await page.getByLabel("Password").fill(otherLabPassword as string);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "New study" }).click();
  await page.getByLabel("Title").fill(title);
  await page.getByRole("radio", { name: kind, exact: true }).check();
  await page.getByRole("radio", { name: /Sample content/ }).check();
  await page.getByRole("radio", { name: /^Uniform/ }).check();
  await page.getByRole("button", { name: "Start the study" }).click();
  await expect(page.locator("article").first()).toBeVisible();
  await page.getByRole("button", { name: "Save as new version" }).click();
  await page.getByRole("button", { name: "Save version" }).click();
  const study = page.getByRole("listitem").filter({ hasText: title }).first();
  await study.getByRole("button", { name: "Launch", exact: true }).click();
  const launching = page.getByRole("dialog", { name: /Launch version/ });
  await launching.getByLabel(/only a test/).check();
  await launching.getByRole("button", { name: "Launch it" }).click();
  await expect(study.getByText("Open to participants")).toBeVisible();
  const slug = (await study.getByText(/\/join\//).textContent())?.match(/\/join\/([^\s?]+)/)?.[1];
  await context.close();
  return slug as string;
}

async function join(page: Page, slug: string, id: string, stamp: number) {
  await page.goto(`http://localhost:${APP_PORT}/join/${slug}?PROLIFIC_PID=${id}`);
  await page.getByRole("button", { name: "I agree" }).click();
  await page.getByLabel("Username").fill(`ads_${stamp}`);
  await page.getByLabel("Name", { exact: true }).fill("Ads Person");
  await page.getByRole("button", { name: "Save and continue" }).click();
}

test("a post's ad label explains the ad, leads to Ad preferences, and is recorded", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const stamp = Date.now() % 1_000_000;
  const slug = await launchStarter(browser, `Ads classic ${stamp}`, "Classic");
  const id = `ADS-CLASSIC-${testInfo.project.name}-${stamp}`;
  await join(page, slug, id, stamp);

  const label = page.getByTestId("ad-label").first();
  await label.scrollIntoViewIfNeeded();
  await expect(label).toHaveText("Sponsored");
  await expect(label).toHaveAccessibleName("Sponsored");
  await expect(label).toHaveAccessibleDescription("Why am I seeing this ad?");
  await label.focus();
  await page.getByRole("button", { name: "Sponsored" }).first().click();

  const sheet = page.getByRole("dialog", { name: "Why am I seeing this ad?" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("This ad is from");
  // This ad has words of its own in the starter, which take the place of the page's.
  await expect(sheet).toContainText("Alder Creek Market paid Commons to show this post.");
  await expect(sheet).not.toContainText("Businesses pay");
  await page.screenshot({ path: testInfo.outputPath("sheet.png") });

  // Escape closes it, and focus goes back to the label.
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sponsored" }).first()).toBeFocused();

  // Again, to Ad preferences.
  await page.getByRole("button", { name: "Sponsored" }).first().click();
  await sheet.getByRole("link", { name: "Ad preferences" }).click();
  await expect(page.getByRole("heading", { name: "Ad preferences", level: 1 })).toBeVisible();
  const topic = page.getByRole("switch", { name: "Food and drink" });
  await expect(topic).toHaveAttribute("aria-checked", "true");
  const saved = page.waitForResponse((response) => response.url().includes("/api/site/"));
  await topic.click();
  expect((await saved).status()).toBe(204);
  await expect(topic).toHaveAttribute("aria-checked", "false");
  await page.screenshot({ path: testInfo.outputPath("preferences.png") });

  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.getByTestId("ad-label").first()).toBeVisible();

  await expect
    .poll(() => recorded(id, "ad.why_opened"), { timeout: 15_000 })
    .toMatchObject([{ kind: "post" }, { kind: "post" }]);
  await expect
    .poll(() => recorded(id, "site_page.opened"), { timeout: 15_000 })
    .toContainEqual({ page: "ad-preferences", kind: "settings", from: "ad-why" });
  await expect
    .poll(() => recorded(id, "site_page.setting_changed"), { timeout: 15_000 })
    .toMatchObject([{ page: "ad-preferences", from: true, to: false }]);
});

test("a pre-roll's label explains the ad, and the ad and its skip countdown wait", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
  const stamp = Date.now() % 1_000_000;
  const slug = await launchStarter(browser, `Ads video ${stamp}`, "Video platform");
  const id = `ADS-VIDEO-${testInfo.project.name}-${stamp}`;
  await join(page, slug, id, stamp);

  // The second video they open has an ad first (every: 2 in the sample).
  await page.getByRole("article").first().getByRole("link").first().click();
  await expect(page.locator("article video")).toBeVisible();
  await page.getByRole("region", { name: "Up next" }).getByRole("link").first().click();
  const ad = page.getByRole("region", { name: "Ad from Hollowbean Coffee" });
  await expect(ad).toBeVisible();
  const video = ad.locator("video");
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => !element.paused))
    .toBe(true);

  await ad.getByRole("button", { name: "Ad", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Why am I seeing this ad?" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText("This ad is from Hollowbean Coffee.");
  // This one has no words of its own, so it says what the page does.
  await expect(sheet).toContainText("Businesses pay");
  await page.screenshot({ path: testInfo.outputPath("preroll-sheet.png") });
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(true);
  const countdown = ad.getByRole("button", { name: /Skip/ });
  const before = await countdown.textContent();
  const at = await video.evaluate((element: HTMLVideoElement) => element.currentTime);
  await page.waitForTimeout(2_000);
  expect(await countdown.textContent()).toBe(before);
  expect(await video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBe(at);

  // Closing resumes it.
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => !element.paused))
    .toBe(true);
  await ad.getByRole("button", { name: "Skip ad ›" }).click({ timeout: 10_000 });
  await expect(ad).toHaveCount(0);

  await expect
    .poll(() => recorded(id, "ad.why_opened"), { timeout: 15_000 })
    .toEqual([{ ad: "coffee", kind: "preroll" }]);
  await expect
    .poll(() => recorded(id, "preroll.watched"), { timeout: 15_000 })
    .toMatchObject([{ ad: "coffee" }]);
});
