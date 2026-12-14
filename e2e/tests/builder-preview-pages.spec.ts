import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { ADMIN_PORT } from "../playwright.config.ts";

// A researcher rewrites a preview page (Marketplace) in the builder for one condition, with items
// of the study's own, and participants get it once the draft is saved as a version (ADR 131).

const STATE_FILE = path.resolve(import.meta.dirname, "../.e2e-state.json");
const { otherLabEmail, otherLabPassword } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as {
  otherLabEmail: string;
  otherLabPassword: string;
};
const ADMIN = `http://localhost:${ADMIN_PORT}`;

/** Gets a test participant from the link to the feed, through whatever steps the study has. */
async function reachFeed(page: Page) {
  const agree = page.getByRole("button", { name: "I agree" });
  const username = page.getByLabel("Username");
  const next = page.getByRole("button", { name: "Continue" });
  // Their own profile is linked from the feed's menu, on every kind of site.
  const feed = page.locator('a[href^="/u/"]');
  for (let step = 0; step < 6; step++) {
    await agree.or(username).or(next).or(feed).filter({ visible: true }).first().waitFor();
    if (await agree.isVisible()) {
      await agree.click();
      await agree.waitFor({ state: "hidden" });
    } else if (await username.isVisible()) {
      await username.fill(`pages${Date.now() % 100000}`);
      await page.getByLabel("Name", { exact: true }).fill("Pages Person");
      await page.getByRole("button", { name: "Save and continue" }).click();
      await username.waitFor({ state: "hidden" });
    } else if (await next.isVisible()) {
      await next.click();
    } else {
      break;
    }
  }
}

/** Opens a test participant of the newest version in a condition, from the studies list. */
async function tryAs(page: Page, title: string, condition: string) {
  await page.goto(ADMIN);
  const study = page.getByRole("listitem").filter({ hasText: title }).first();
  await study.getByLabel("Condition to try in version 1").selectOption(condition);
  await study.getByRole("button", { name: "Try as a participant" }).click();
  const [participant] = await Promise.all([
    page.waitForEvent("popup"),
    study.getByRole("link", { name: "Open as a test participant" }).click(),
  ]);
  await reachFeed(participant);
  return participant;
}

/** A small valid image, so an item's picture goes through real upload and storage. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** A participant's Marketplace, opened by its address, as a classic site on a phone has no tab. */
async function marketplaceOf(participant: Page) {
  await participant.goto(
    new URL("/site/marketplace?from=marketplace-tab", participant.url()).toString(),
  );
  await expect(participant.getByRole("heading", { name: "Marketplace", level: 1 })).toBeVisible();
  return participant.getByTestId("preview-page");
}

test("a researcher rewrites Marketplace for one condition", async ({ page }, testInfo) => {
  const stamp = Date.now() % 1_000_000;
  const title = `Previews ${testInfo.project.name} ${stamp}`;

  await page.goto(ADMIN);
  await page.getByLabel("Email").fill(otherLabEmail);
  await page.getByLabel("Password").fill(otherLabPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "New study" }).click();
  await page.getByLabel("Title").fill(title);
  await page.getByRole("radio", { name: /^Classic/ }).check();
  await page.getByRole("radio", { name: /Start with nothing/ }).check();
  await page.getByRole("radio", { name: /^Uniform/ }).check();
  await page.getByRole("button", { name: "Start the study" }).click();
  await expect(page.getByRole("button", { name: "Save as new version" })).toBeVisible();

  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const conditions = page.getByRole("region", { name: "Conditions" });
  await conditions.getByRole("button", { name: "Add a condition" }).click();
  await conditions.getByRole("textbox", { name: "Name" }).last().fill("treatment");
  await conditions.getByRole("button", { name: "Save changes" }).click();
  await expect(conditions.getByRole("button", { name: "Save changes" })).toBeDisabled();

  await page.getByRole("link", { name: "Site pages", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Site pages", level: 1 })).toBeVisible();

  // Marketplace is listed under Previews, as the default.
  const previews = page.getByRole("list", { name: "Preview pages" });
  const marketplace = previews.getByRole("listitem", { name: "Marketplace" });
  await expect(marketplace).toContainText("Default");
  await expect(marketplace).toContainText("Marketplace (Top bar)");
  await marketplace.getByRole("button", { name: /^Edit/ }).click();
  const editing = page.getByRole("region", { name: "Marketplace" });
  // The test servers have no Claude key, so there's no button to draft items.
  await expect(
    editing.getByRole("button", { name: "Draft items from the cover story" }),
  ).toHaveCount(0);
  const all = editing.getByRole("tabpanel", { name: "All conditions" });
  await expect(all.getByRole("radio", { name: /Marketplace is new/ })).toBeChecked();
  await expect(all.getByText(/every condition sees the 12 default items/)).toBeVisible();

  // The treatment gets a banner of its own.
  await editing.getByRole("tab", { name: "treatment" }).click();
  const treatment = editing.getByRole("tabpanel", { name: "treatment" });
  await treatment.getByRole("radio", { name: "Not available in your area yet" }).check();
  await treatment.getByRole("button", { name: "Save changes" }).click();
  await expect(treatment.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(treatment.getByText("Different in this condition.")).toBeVisible();
  await expect(marketplace).toContainText("Changed");

  // And two items of its own, one with a picture. Each added on its tab is for the treatment.
  const items = treatment.getByRole("list", { name: "Items of your own" });
  await treatment.getByRole("button", { name: "Add an item" }).click();
  await expect(items.getByRole("listitem")).toHaveCount(1);
  const bike = items.getByRole("listitem").first();
  await bike.getByLabel("Title", { exact: true }).fill("Blue bike");
  await bike.getByLabel("Price (optional)").fill("$40");
  await bike.getByLabel("Price (optional)").blur();
  await expect(items.getByRole("listitem", { name: "Blue bike" })).toBeVisible();
  await bike.getByLabel("Item picture").setInputFiles({
    name: "bike.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await expect(bike.getByRole("button", { name: "Change picture" })).toBeVisible();
  await treatment.getByRole("button", { name: "Add an item" }).click();
  await expect(items.getByRole("listitem")).toHaveCount(2);
  const lamp = items.getByRole("listitem", { name: "New item" });
  await lamp.getByLabel("Title", { exact: true }).fill("Desk lamp");
  await lamp.getByLabel("Title", { exact: true }).blur();
  await expect(items.getByRole("listitem", { name: "Desk lamp" })).toBeVisible();
  await expect(treatment.getByText(/sees the 12 default items/)).toHaveCount(0);
  await editing.screenshot({ path: testInfo.outputPath("treatment.png") });
  // Control still sees the defaults.
  await editing.getByRole("tab", { name: "control" }).click();
  const control = editing.getByRole("tabpanel", { name: "control" });
  await expect(
    control.getByText("No items of your own show here, so control sees the 12 default items.", {
      exact: false,
    }),
  ).toBeVisible();
  await expect(control.getByText(/The default items aren't edited here/)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("marketplace.png"), fullPage: true });

  // Going back to the defaults asks first, saying how many of the study's own items it removes.
  await editing.getByRole("tab", { name: "All conditions" }).click();
  await all.getByRole("button", { name: "Use the default items" }).click();
  const asking = all.getByRole("group", { name: "Use the default items?" });
  await expect(asking).toContainText("This removes your study's own 2 items");
  await asking.getByRole("button", { name: "Keep them" }).click();
  await expect(asking).toHaveCount(0);
  await expect(
    all.getByRole("list", { name: "Items of your own" }).getByRole("listitem"),
  ).toHaveCount(2);

  await page.getByRole("link", { name: "Feed", exact: true }).click();
  await page.getByRole("button", { name: "Save as new version" }).click();
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByRole("heading", { name: "Studies" })).toBeVisible();

  // Someone in the treatment sees the new banner and only the study's two items.
  const treated = await tryAs(page, title, "treatment");
  const theirs = await marketplaceOf(treated);
  await expect(treated.getByRole("note")).toHaveText("Not available in your area yet");
  await expect(theirs.getByRole("link")).toHaveCount(2);
  await expect(theirs).toContainText("Blue bike");
  await expect(theirs).toContainText("Desk lamp");
  await expect(theirs.locator("img")).toHaveCount(1);
  await treated.close();

  // Someone in control sees the default banner and the default items.
  const untreated = await tryAs(page, title, "control");
  const defaults = await marketplaceOf(untreated);
  await expect(untreated.getByRole("note")).toHaveText(
    "Marketplace is new, and we're still building it. Here's an early look.",
  );
  await expect(defaults.getByRole("link")).toHaveCount(12);
  await expect(defaults).not.toContainText("Blue bike");
  await untreated.close();

  // In a draft from that version, the copied defaults aren't counted as the study's own, and
  // going back to the defaults, once it's said, removes the study's two items.
  await page.bringToFront();
  await page
    .getByRole("listitem")
    .filter({ hasText: title })
    .first()
    .getByRole("button", { name: "Edit a copy of version 1" })
    .click();
  await page.getByRole("link", { name: "Site pages", exact: true }).click();
  await page
    .getByRole("list", { name: "Preview pages" })
    .getByRole("listitem", { name: "Marketplace" })
    .getByRole("button", { name: /^Edit/ })
    .click();
  const again = page.getByRole("region", { name: "Marketplace" });
  const allAgain = again.getByRole("tabpanel", { name: "All conditions" });
  await expect(allAgain.getByText(/control sees none of your own items/)).toBeVisible();
  await allAgain.getByRole("button", { name: "Use the default items" }).click();
  await allAgain.getByRole("button", { name: "Remove 2 items" }).click();
  await expect(allAgain.getByRole("list", { name: "Items of your own" })).toHaveCount(0);
  await expect(allAgain.getByText(/every condition sees the 12 default items/)).toBeVisible();
});
