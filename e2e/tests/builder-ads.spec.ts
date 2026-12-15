import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { ADMIN_PORT } from "../playwright.config.ts";

// A researcher writes why an ad is shown in the builder, on a post and on a pre-roll, and a
// participant sees it in the label's sheet once the draft is saved as a version (ADR 132).

const STATE_FILE = path.resolve(import.meta.dirname, "../.e2e-state.json");
const { otherLabEmail, otherLabPassword } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as {
  otherLabEmail: string;
  otherLabPassword: string;
};
const ADMIN = `http://localhost:${ADMIN_PORT}`;

/** Signs in and starts a study from a starter's sample content. */
async function startStudy(page: Page, title: string, kind: string) {
  await page.goto(ADMIN);
  await page.getByLabel("Email").fill(otherLabEmail);
  await page.getByLabel("Password").fill(otherLabPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "New study" }).click();
  await page.getByLabel("Title").fill(title);
  await page.getByRole("radio", { name: kind, exact: true }).check();
  await page.getByRole("radio", { name: /Sample content/ }).check();
  await page.getByRole("radio", { name: /^Uniform/ }).check();
  await page.getByRole("button", { name: "Start the study" }).click();
  await expect(page.locator("article").first()).toBeVisible();
}

/** Saves the draft as a version, and opens a test participant of it. */
async function saveAndTry(page: Page, title: string) {
  await page.getByRole("button", { name: "Save as new version" }).click();
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByRole("heading", { name: "Studies" })).toBeVisible();
  const study = page.getByRole("listitem").filter({ hasText: title }).first();
  await study.getByRole("button", { name: "Try as a participant" }).click();
  const [participant] = await Promise.all([
    page.waitForEvent("popup"),
    study.getByRole("link", { name: "Open as a test participant" }).click(),
  ]);
  const agree = participant.getByRole("button", { name: "I agree" });
  const username = participant.getByLabel("Username");
  const feed = participant.locator('a[href^="/u/"]');
  for (let step = 0; step < 6; step++) {
    await agree.or(username).or(feed).filter({ visible: true }).first().waitFor();
    if (await agree.isVisible()) {
      await agree.click();
      await agree.waitFor({ state: "hidden" });
    } else if (await username.isVisible()) {
      await username.fill(`adsb${Date.now() % 100000}`);
      await participant.getByLabel("Name", { exact: true }).fill("Ads Builder");
      await participant.getByRole("button", { name: "Save and continue" }).click();
      await username.waitFor({ state: "hidden" });
    } else {
      break;
    }
  }
  return participant;
}

test("a researcher writes why a post's ad is shown, and only an ad has the field", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Runs once.");
  test.setTimeout(120_000);
  const title = `Builder ads ${Date.now() % 1_000_000}`;
  await startStudy(page, title, "Classic");

  // A post that isn't an ad has no field for it.
  const plain = page.locator("article").filter({ hasNotText: "Sponsored" }).first();
  await plain.getByText("Details").first().click();
  await expect(plain.getByLabel("Ad label")).toBeVisible();
  await expect(plain.getByLabel("Why this ad")).toHaveCount(0);

  // An ad has one, with the starter's words in it, which the researcher changes.
  const ad = page.locator("article").filter({ hasText: "Sweet corn is in" }).first();
  await ad.getByText("Details").first().click();
  const why = ad.getByLabel("Why this ad");
  await expect(why).toHaveValue(/Alder Creek Market paid/);
  await why.fill("Alder Creek Market chose to show this to people in your area.");
  await why.blur();
  await expect(why).toHaveValue(/chose to show this/);
  await page.screenshot({ path: testInfo.outputPath("builder-post.png"), fullPage: true });

  // Taking the label off makes it an ordinary post, and its words go with it.
  const label = ad.getByLabel("Ad label");
  await label.fill("");
  await label.blur();
  await expect(ad.getByLabel("Why this ad")).toHaveCount(0);
  await label.fill("Sponsored");
  await label.blur();
  await expect(ad.getByLabel("Why this ad")).toHaveValue("");
  await ad
    .getByLabel("Why this ad")
    .fill("Alder Creek Market chose to show this to people in your area.");
  await ad.getByLabel("Why this ad").blur();

  const participant = await saveAndTry(page, title);
  const sponsored = participant.getByTestId("ad-label").first();
  await sponsored.scrollIntoViewIfNeeded();
  await participant.getByRole("button", { name: "Sponsored" }).first().click();
  const sheet = participant.getByRole("dialog", { name: "Why am I seeing this ad?" });
  await expect(sheet).toContainText(
    "Alder Creek Market chose to show this to people in your area.",
  );
  await participant.close();
});

test("a researcher writes why a pre-roll is shown, and a participant reads it", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Runs once.");
  test.setTimeout(180_000);
  const title = `Builder pre-roll ${Date.now() % 1_000_000}`;
  await startStudy(page, title, "Video platform");

  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const platform = page.getByRole("region", { name: "Study and platform" });
  const coffee = platform.getByRole("listitem", { name: "Ad coffee" });
  // The starter's other ad has words of its own, and this one doesn't.
  await expect(coffee.getByLabel("Why this ad (optional)")).toHaveValue("");
  await expect(
    platform.getByRole("listitem", { name: "Ad phone" }).getByLabel("Why this ad (optional)"),
  ).toHaveValue(/Zephyr Talk paid/);
  // What's typed is trimmed as it's left, so spaces alone leave the ad without words of its own.
  const coffeeWhy = coffee.getByLabel("Why this ad (optional)");
  await coffeeWhy.fill("   ");
  await coffeeWhy.blur();
  await expect(coffeeWhy).toHaveValue("");
  await coffeeWhy.fill("  Hollowbean Coffee paid to show this before videos on {site}.  ");
  await coffeeWhy.blur();
  await expect(coffeeWhy).toHaveValue(
    "Hollowbean Coffee paid to show this before videos on {site}.",
  );
  await platform.getByRole("button", { name: "Save changes" }).click();
  await expect(platform.getByRole("button", { name: "Save changes" })).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("builder-preroll.png"), fullPage: true });

  await page.getByRole("link", { name: "Feed", exact: true }).click();
  const participant = await saveAndTry(page, title);
  // The second video they open has an ad first.
  await participant.getByRole("article").first().getByRole("link").first().click();
  await expect(participant.locator("article video")).toBeVisible();
  await participant.getByRole("region", { name: "Up next" }).getByRole("link").first().click();
  const shown = participant.getByRole("region", { name: "Ad from Hollowbean Coffee" });
  await expect(shown).toBeVisible();
  await shown.getByRole("button", { name: "Ad", exact: true }).click();
  const sheet = participant.getByRole("dialog", { name: "Why am I seeing this ad?" });
  await expect(sheet).toContainText("Hollowbean Coffee paid to show this before videos on");
  await expect(sheet).not.toContainText("{site}");
  await participant.close();
});
