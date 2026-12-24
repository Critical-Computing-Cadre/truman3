import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { ADMIN_PORT } from "../playwright.config.ts";

// A researcher changes and hides settings pages (Notifications, Display and the rest) in the builder,
// by condition, and says where the debrief goes when the study's end can't show it (ADR 130).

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
      await username.fill(`sets${Date.now() % 100000}`);
      await page.getByLabel("Name", { exact: true }).fill("Settings Person");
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

test("a researcher renames a setting for one condition and hides a page", async ({
  page,
}, testInfo) => {
  const stamp = Date.now() % 1_000_000;
  const title = `Site settings ${testInfo.project.name} ${stamp}`;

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

  // A second condition, so the pages can differ, and an exit that sends people to a survey, so the
  // study's end can't show the debrief.
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const conditions = page.getByRole("region", { name: "Conditions" });
  await conditions.getByRole("button", { name: "Add a condition" }).click();
  await conditions.getByRole("textbox", { name: "Name" }).last().fill("treatment");
  await conditions.getByRole("button", { name: "Save changes" }).click();
  await expect(conditions.getByRole("button", { name: "Save changes" })).toBeDisabled();
  // With site pages on, the settings page's lines for show give way to its settings pages, so of
  // those, only Help is left to untick.
  const forShow = page.getByRole("group", { name: "What's shown for show?" });
  await expect(forShow).toContainText("Hide those on the Site pages page.");
  await expect(forShow.getByLabel("Help", { exact: true })).toBeVisible();
  await expect(forShow.getByLabel("Languages", { exact: true })).toHaveCount(0);
  await expect(forShow.getByLabel("Privacy and security", { exact: true })).toHaveCount(0);
  const flow = page.getByRole("region", { name: "Study flow" });
  await flow
    .getByRole("listitem")
    .filter({ hasText: "Exit" })
    .getByLabel("Where to send them at the end")
    .fill("https://example.com/survey?pid={externalId}");
  await flow.getByRole("button", { name: "Save changes" }).last().click();
  await expect(flow.getByText("This section has unsaved changes.")).toHaveCount(0);

  await page.getByRole("link", { name: "Site pages", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Site pages", level: 1 })).toBeVisible();

  // Nothing after the feed can say the settings were part of the study, and Site pages says how to
  // fix it, either way.
  const warning = page.getByRole("alert").filter({ hasText: "debrief" });
  await expect(warning).toContainText("Add a page step after the feed");
  await expect(warning).toContainText("say where your survey tells them");
  await expect(warning.getByRole("link", { name: "Study flow" })).toHaveAttribute(
    "href",
    /settings#settings-flow$/,
  );

  // The settings pages are listed under Settings, in the order the site's settings page has them.
  const settings = page.getByRole("list", { name: "Settings pages" });
  await expect(settings.getByRole("listitem").getByRole("heading")).toHaveText([
    "Audience",
    "Your activity",
    "Ad preferences",
    "Notifications",
    "Display",
    "Language",
    "Debrief",
  ]);
  const notifications = settings.getByRole("listitem", { name: "Notifications" });
  await expect(notifications).toContainText("Default");
  await page.screenshot({ path: testInfo.outputPath("site-settings.png"), fullPage: true });

  // The treatment's Comments switch gets a new name. No YAML on screen.
  await notifications.getByRole("button", { name: /^Edit/ }).click();
  const editing = page.getByRole("region", { name: "Notifications" });
  await editing.getByRole("tab", { name: "treatment" }).click();
  const treatmentTab = editing.getByRole("tabpanel", { name: "treatment" });
  const comments = treatmentTab.getByRole("group", { name: "Setting comments" });
  await expect(comments.getByLabel("Label")).toHaveValue("Comments");
  await expect(comments.getByLabel("Key")).toBeDisabled();
  await comments.getByLabel("Label").fill("Replies to your posts");

  // A new setting, a choice from a list, moved up one; Birthdays removed; and the second group
  // moved first.
  const hearAbout = treatmentTab.getByRole("group", { name: "Group What you hear about" });
  await hearAbout.getByRole("button", { name: "Add a setting to What you hear about" }).click();
  const added = hearAbout.getByRole("group", { name: /^Setting / }).last();
  await expect(added.getByLabel("Key")).toBeEnabled();
  await added.getByLabel("Label").fill("Weekly digest");
  await added.getByLabel("Kind").selectOption("choice");
  await expect(added.getByLabel("Starts on")).toBeDisabled();
  await added.getByLabel("Choices, one on each line").fill("Daily\nWeekly\nNever");
  await added.getByLabel("Starts on").selectOption("Weekly");
  await hearAbout.getByRole("button", { name: "Up Weekly digest" }).click();
  await hearAbout.getByRole("button", { name: "Remove Birthdays" }).click();
  await treatmentTab.getByRole("button", { name: "Up How you hear about it", exact: true }).click();
  const groups = treatmentTab.getByRole("group", { name: /^Group / });
  await expect(groups.first()).toHaveAccessibleName("Group How you hear about it");
  await expect(groups.nth(1)).toHaveAccessibleName("Group What you hear about");
  await treatmentTab.getByRole("button", { name: "Save changes" }).click();
  await expect(treatmentTab.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  await expect(treatmentTab.getByText("Different in this condition.")).toBeVisible();
  await expect(notifications).toContainText("Changed");
  await page.screenshot({ path: testInfo.outputPath("notifications.png"), fullPage: true });

  // Display is hidden in control.
  const display = settings.getByRole("listitem", { name: "Display" });
  await display.getByRole("button", { name: /^Edit/ }).click();
  const hiding = page.getByRole("region", { name: "Display" });
  await hiding.getByRole("tab", { name: "control" }).click();
  await hiding
    .getByRole("tabpanel", { name: "control" })
    .getByRole("button", { name: "Hide in this condition" })
    .click();
  await expect(display).toContainText("Hidden in control");
  await expect(display).toContainText("Default");

  // Saving a version is refused while the debrief has nowhere to go.
  await page.getByRole("link", { name: "Feed", exact: true }).click();
  await page.getByRole("button", { name: "Save as new version" }).click();
  const saving = page.getByRole("dialog", { name: "Save as new version" });
  await expect(saving).toContainText("Add a page step after the feed, or set debriefInSurvey");
  await expect(saving.getByRole("button", { name: "Save version" })).toHaveCount(0);
  await saving.getByRole("button", { name: "Keep editing" }).click();

  // The survey says it instead, set beside the debrief.
  await page.getByRole("link", { name: "Site pages", exact: true }).click();
  const debrief = settings.getByRole("listitem", { name: "Debrief" });
  await expect(debrief).toContainText("Nowhere to show it yet.");
  await debrief.getByRole("button", { name: /^Edit/ }).click();
  const debriefing = page.getByRole("region", { name: "Debrief" });
  await expect(debriefing).toContainText("the last page after the feed");
  await debriefing.getByLabel(/Where your survey tells them/).fill("Qualtrics, last page");
  await debriefing.getByRole("button", { name: "Save changes" }).first().click();
  await expect(debriefing.getByLabel(/Where your survey tells them/)).toHaveValue(
    "Qualtrics, last page",
  );
  await expect(page.getByRole("alert").filter({ hasText: "debrief" })).toHaveCount(0);
  await expect(debrief).toContainText("In your survey");
  await expect(debrief).toContainText("Not shown: your survey tells participants instead");

  await page.getByRole("link", { name: "Feed", exact: true }).click();
  await page.getByRole("button", { name: "Save as new version" }).click();
  await page.getByRole("button", { name: "Save version" }).click();
  await expect(page.getByRole("heading", { name: "Studies" })).toBeVisible();

  // Someone in the treatment sees the new name.
  const treated = await tryAs(page, title, "treatment");
  await treated.goto(new URL("/settings", treated.url()).toString());
  await expect(treated.getByRole("link", { name: "Display" })).toBeVisible();
  await treated
    .getByRole("list", { name: "Notifications" })
    .getByRole("link", { name: "Notifications" })
    .click();
  await expect(treated.getByRole("switch", { name: "Replies to your posts" })).toBeVisible();
  await expect(treated.getByRole("heading", { level: 2 })).toHaveText([
    "How you hear about it",
    "What you hear about",
  ]);
  await expect(treated.getByRole("combobox", { name: "Weekly digest" })).toHaveValue("Weekly");
  await expect(treated.getByRole("switch", { name: "Birthdays" })).toHaveCount(0);
  await expect(treated.locator("main")).toContainText(
    /Friend requests[\s\S]*Weekly digest[\s\S]*Posts in your groups/,
  );
  await treated.close();

  // Someone in control has the old name, and no Display line.
  const control = await tryAs(page, title, "control");
  await control.goto(new URL("/settings", control.url()).toString());
  await expect(control.getByRole("link", { name: "Language" })).toBeVisible();
  await expect(control.getByRole("link", { name: "Display" })).toHaveCount(0);
  await control
    .getByRole("list", { name: "Notifications" })
    .getByRole("link", { name: "Notifications" })
    .click();
  await expect(control.getByRole("switch", { name: "Comments" })).toBeVisible();
  await control.close();
});
