import { readFileSync } from "node:fs";
import path from "node:path";
import { type Browser, expect, test } from "@playwright/test";
import { ADMIN_PORT } from "../playwright.config.ts";

const STATE_FILE = path.resolve(import.meta.dirname, "../.e2e-state.json");
const MAIL_FILE = path.resolve(import.meta.dirname, "../.e2e-mail.jsonl");
const { operatorEmail, operatorPassword } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as {
  operatorEmail: string;
  operatorPassword: string;
};
const ADMIN = `http://localhost:${ADMIN_PORT}`;

/** The link in the newest email to someone, once it's arrived. */
async function linkFor(to: string) {
  let link = "";
  await expect(async () => {
    const mail = readFileSync(MAIL_FILE, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { to: string; text: string })
      .filter((item) => item.to === to)
      .at(-1);
    link = /https?:\/\/\S+\?token=[\w-]+/.exec(mail?.text ?? "")?.[0] ?? "";
    expect(link).not.toBe("");
  }).toPass();
  return link;
}

/** Follows an emailed invitation, in a browser of their own, and makes an account. */
async function join(browser: Browser, email: string, name: string) {
  const theirs = await (await browser.newContext()).newPage();
  await theirs.goto(await linkFor(email));
  await expect(theirs.getByRole("heading", { name: "Join Operators" })).toBeVisible();
  await theirs.getByLabel("Your name").fill(name);
  await theirs.getByLabel("Choose a password").fill("a long enough password");
  await theirs.getByRole("button", { name: "Join Operators" }).click();
  await expect(theirs.getByRole("link", { name: "Your lab" })).toBeVisible();
  return theirs;
}

test("an owner invites someone by email, who joins, then resets a forgotten password (ADR 72)", async ({
  page,
  browser,
}, testInfo) => {
  const invited = `invited-${testInfo.project.name}-${Date.now()}@example.edu`;

  await page.goto(ADMIN);
  await page.getByLabel("Email").fill(operatorEmail);
  await page.getByLabel("Password").fill(operatorPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Your lab" }).click();
  const members = page.getByRole("region", { name: "Operators members" });
  await members.getByLabel("Invite by email").fill(invited);
  await members.getByRole("button", { name: "Send invitation" }).click();
  await expect(members.getByRole("row").filter({ hasText: invited })).toContainText(
    "invited as editor",
  );
  await page.screenshot({ path: testInfo.outputPath("members.png"), fullPage: true });

  await join(browser, invited, "Ivy Invited");

  await page.reload();
  await expect(members).toContainText("Ivy Invited");

  // Later, they've forgotten their password.
  const later = await (await browser.newContext()).newPage();
  await later.goto(ADMIN);
  await later.getByRole("button", { name: "Forgot your password?" }).click();
  await later.getByLabel("Email").fill(invited);
  await later.getByRole("button", { name: "Send the link" }).click();
  await expect(later.getByRole("status")).toContainText("we've sent it a link");
  await later.goto(await linkFor(invited));
  await later.getByLabel("New password").fill("a different long password");
  await later.getByRole("button", { name: "Save and sign in" }).click();
  await expect(later.getByRole("link", { name: "Your lab" })).toBeVisible();

  // The invited editor leaves, so the next run's operator team is as it was.
  await later.getByRole("link", { name: "Your lab" }).click();
  const theirLab = later.getByRole("region", { name: "Operators members" });
  await theirLab.getByRole("button", { name: "Leave" }).click();
  await later
    .getByRole("dialog", { name: "Leave" })
    .getByRole("button", { name: "Leave it" })
    .click();
  // The lab goes from their page, since it's no longer theirs.
  await expect(theirLab).toHaveCount(0);
  await expect(later.getByText("You aren't in a lab now.")).toBeVisible();
  await page.reload();
  await expect(members).not.toContainText("Ivy Invited");
});

// What asks before it's done (ADR 134), pressed for real.
test("an owner is asked before removing someone, and before giving up being an owner", async ({
  page,
  browser,
}, testInfo) => {
  const invited = `partner-${testInfo.project.name}-${Date.now()}@example.edu`;
  const name = `Pat Partner ${testInfo.project.name}`;
  await page.goto(ADMIN);
  await page.getByLabel("Email").fill(operatorEmail);
  await page.getByLabel("Password").fill(operatorPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Your lab" }).click();
  const members = page.getByRole("region", { name: "Operators members" });

  // Thinking better of it, either way, leaves them an owner.
  const myRole = members.getByLabel("Role for The Operator");
  const steppingDown = page.getByRole("dialog", { name: "Change your role" });
  await myRole.selectOption("editor");
  await expect(steppingDown).toContainText("still build, launch, and export studies");
  await page.keyboard.press("Escape");
  await expect(steppingDown).toBeHidden();
  await expect(myRole).toHaveValue("owner");
  await myRole.selectOption("viewer");
  await expect(steppingDown).toContainText("change nothing");
  await steppingDown.getByRole("button", { name: "Stay an owner" }).click();
  await expect(myRole).toHaveValue("owner");
  // With no other owner it's refused, and the box says why.
  await myRole.selectOption("viewer");
  await steppingDown.getByRole("button", { name: "Become a viewer" }).click();
  await expect(steppingDown.getByRole("alert")).toContainText("owner");
  await steppingDown.getByRole("button", { name: "Stay an owner" }).click();
  await expect(myRole).toHaveValue("owner");

  await members.getByLabel("Invite by email").fill(invited);
  await members.getByRole("button", { name: "Send invitation" }).click();
  const theirs = await join(browser, invited, name);
  await page.reload();
  const row = members.getByRole("row").filter({ hasText: name });
  // Someone else's role goes back with the same menu, so it doesn't ask.
  await members.getByLabel(`Role for ${name}`).selectOption("owner");
  await expect(members.getByLabel(`Role for ${name}`)).toHaveValue("owner");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // They step down. What only an owner can do goes from their page at once.
  await theirs.reload();
  await theirs.getByRole("link", { name: "Your lab" }).click();
  const theirLab = theirs.getByRole("region", { name: "Operators members" });
  await expect(theirLab.getByLabel("Invite by email")).toBeVisible();
  await theirLab.getByLabel(`Role for ${name}`).selectOption("viewer");
  await theirs
    .getByRole("dialog", { name: "Change your role" })
    .getByRole("button", { name: "Become a viewer" })
    .click();
  await expect(theirLab.getByLabel("Invite by email")).toHaveCount(0);

  await page.reload();
  const removing = page.getByRole("dialog", { name: "Remove" });
  await row.getByRole("button", { name: "Remove" }).click();
  await expect(removing).toContainText(`Remove ${name} from Operators?`);
  await page.screenshot({ path: testInfo.outputPath("removing.png") });
  await removing.getByRole("button", { name: "Keep them" }).click();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Remove" }).click();
  await removing.getByRole("button", { name: "Remove them" }).click();
  await expect(row).toHaveCount(0);
  await theirs.reload();
  await expect(theirs.getByText("You aren't in a lab now.")).toBeVisible();
});
