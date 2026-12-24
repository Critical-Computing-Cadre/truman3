import { readFileSync } from "node:fs";
import path from "node:path";
import { type Dialog, expect, type Page, test } from "@playwright/test";
import { ADMIN_PORT } from "../playwright.config.ts";

// A researcher rewrites and hides written site pages (About, Careers and the rest) in the builder,
// by condition, and participants get them once the draft is saved as a version (ADR 129).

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

test("a researcher rewrites About for one condition and hides Careers", async ({
  page,
}, testInfo) => {
  const stamp = Date.now() % 1_000_000;
  const title = `Site pages ${testInfo.project.name} ${stamp}`;

  await page.goto(ADMIN);
  await page.getByLabel("Email").fill(otherLabEmail);
  await page.getByLabel("Password").fill(otherLabPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "New study" }).click();
  await page.getByLabel("Title").fill(title);
  await page.getByRole("radio", { name: /^Forum/ }).check();
  await page.getByRole("radio", { name: /Start with nothing/ }).check();
  await page.getByRole("radio", { name: /^Uniform/ }).check();
  await page.getByRole("button", { name: "Start the study" }).click();
  await expect(page.getByRole("button", { name: "Save as new version" })).toBeVisible();

  // A second condition, so the pages can differ.
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const conditions = page.getByRole("region", { name: "Conditions" });
  await conditions.getByRole("button", { name: "Add a condition" }).click();
  await conditions.getByRole("textbox", { name: "Name" }).last().fill("treatment");
  await conditions.getByRole("button", { name: "Save changes" }).click();
  await expect(conditions.getByRole("button", { name: "Save changes" })).toBeDisabled();

  await page.getByRole("link", { name: "Site pages", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Site pages", level: 1 })).toBeVisible();
  // A new study starts with them on.
  await expect(page.getByLabel(/Open written pages/)).toBeChecked();

  // About is listed as the default, with where it's opened from.
  const about = page.getByRole("listitem", { name: /^About/ });
  await expect(about).toContainText("Default");
  await expect(about).toContainText("Menu");
  await page.screenshot({ path: testInfo.outputPath("site-pages.png"), fullPage: true });

  // The treatment gets an About of its own.
  await about.getByRole("button", { name: /^Edit/ }).click();
  const editing = page.getByRole("region", { name: /^About/ });
  // Only the tab being looked at is shown.
  const aboutTab = editing.getByRole("tabpanel");
  await expect(editing.getByRole("tab", { name: "All conditions" })).toBeVisible();
  // It shows the default until the researcher writes their own.
  await expect(aboutTab.getByLabel("Page text")).toHaveValue(/is a set of communities/);
  // The arrow keys move between the tabs, which are one stop for the Tab key.
  await editing.getByRole("tab", { name: "All conditions" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(editing.getByRole("tab", { name: "treatment" })).toBeFocused();
  await expect(editing.getByRole("tabpanel", { name: "treatment" })).toBeVisible();
  await page.keyboard.press("Home");
  await expect(editing.getByRole("tab", { name: "All conditions" })).toBeFocused();
  await editing.getByRole("tab", { name: "treatment" }).click();
  const story = `We started this site in a garage, in ${stamp}.`;
  await aboutTab.getByLabel("Page text").fill(story);
  // Looking at another tab, or closing the page, keeps what's written but not saved.
  await editing.getByRole("tab", { name: "control" }).click();
  await about.getByRole("button", { name: /^Close/ }).click();
  await about.getByRole("button", { name: /^Edit/ }).click();
  await editing.getByRole("tab", { name: "treatment" }).click();
  await expect(aboutTab.getByLabel("Page text")).toHaveValue(story);
  // The browser's Back asks first, and staying keeps the text, and the page.
  const questions: string[] = [];
  const stay = async (dialog: Dialog) => {
    questions.push(dialog.message());
    await dialog.dismiss();
  };
  page.on("dialog", stay);
  for (const times of [1, 2]) {
    await page.evaluate(() => window.history.back());
    await expect.poll(() => questions.length).toBe(times);
    await expect(page).toHaveURL(/\/site-pages$/);
    await expect(aboutTab.getByLabel("Page text")).toHaveValue(story);
  }
  expect(questions[0]).toContain("aren't saved");
  // The same after a link within the page, and a jump back over several entries.
  await page.getByRole("link", { name: "Skip to the page" }).press("Enter");
  await expect(page).toHaveURL(/\/site-pages#content$/);
  await page.evaluate(() => window.history.go(-3));
  await expect.poll(() => questions.length).toBe(3);
  await expect(page).toHaveURL(/\/site-pages#content$/);
  await expect(aboutTab.getByLabel("Page text")).toHaveValue(story);
  // Back to the top of the page doesn't leave it, so it doesn't ask.
  await page.evaluate(() => window.history.back());
  await expect(page).toHaveURL(/\/site-pages$/);
  await expect(aboutTab.getByLabel("Page text")).toHaveValue(story);
  // Signing out asks before it does, while the text could still be saved.
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect.poll(() => questions.length).toBe(4);
  await expect(aboutTab.getByLabel("Page text")).toHaveValue(story);
  page.off("dialog", stay);
  // Hiding it would replace that text, so it waits until the text is saved.
  await expect(aboutTab.getByRole("button", { name: "Hide in this condition" })).toBeDisabled();
  await aboutTab.getByRole("button", { name: "Save changes" }).click();
  await expect(aboutTab.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(about).toContainText("Changed");
  await page.screenshot({ path: testInfo.outputPath("about.png"), fullPage: true });

  // With it saved, Back goes where it should without asking, and Forward comes back.
  page.on("dialog", stay);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "Site pages", level: 1 })).toBeVisible();
  expect(questions).toHaveLength(4);
  page.off("dialog", stay);

  // Leaving anyway goes there, once.
  await about.getByRole("button", { name: /^Edit/ }).click();
  await editing.getByRole("tab", { name: "treatment" }).click();
  await aboutTab.getByLabel("Page text").fill("Never saved.");
  page.once("dialog", (dialog) => dialog.accept());
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "Site pages", level: 1 })).toBeVisible();

  // Careers is hidden in the control condition. Shown again, it's the default again.
  const careers = page.getByRole("listitem", { name: "Careers" });
  await careers.getByRole("button", { name: /^Edit/ }).click();
  const hiding = page.getByRole("region", { name: "Careers" });
  const careersTab = hiding.getByRole("tabpanel");
  await hiding.getByRole("tab", { name: "control" }).click();
  await careersTab.getByRole("button", { name: "Hide in this condition" }).click();
  await expect(careersTab.getByText("Hidden in this condition.")).toBeVisible();
  await expect(careers).toContainText("Hidden in control");
  await careersTab.getByRole("button", { name: "Show it again" }).click();
  await expect(careersTab.getByText("The same as All conditions.")).toBeVisible();
  await expect(careers).toContainText("Default");
  await expect(careers).not.toContainText("Hidden");
  await careersTab.getByRole("button", { name: "Hide in this condition" }).click();
  await expect(careers).toContainText("Hidden in control");

  // Saved as a version. Each page above finished saving: its Save button went away.
  await page.getByRole("link", { name: "Feed", exact: true }).click();
  await page.getByRole("button", { name: "Save as new version" }).click();
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByRole("heading", { name: "Studies" })).toBeVisible();

  // Someone in the treatment reads the new About.
  const treated = await tryAs(page, title, "treatment");
  await expect(treated.locator('a[href^="/site/careers"]').first()).toBeAttached();
  await treated.goto(new URL("/settings", treated.url()).toString());
  await treated.getByRole("link", { name: /^About/ }).click();
  await expect(treated.getByTestId("site-page")).toContainText(story);
  await treated.close();

  // Someone in control has no Careers, and still has the rest of the menu.
  const control = await tryAs(page, title, "control");
  await expect(control.locator('a[href^="/site/blog"]').first()).toBeAttached();
  await expect(control.locator('a[href^="/site/careers"]')).toHaveCount(0);
  await expect(control.getByRole("link", { name: "Careers" })).toHaveCount(0);
  await control.goto(new URL("/settings", control.url()).toString());
  await control.getByRole("link", { name: /^About/ }).click();
  await expect(control.getByTestId("site-page")).toContainText("is a set of communities");
  await control.close();
});
