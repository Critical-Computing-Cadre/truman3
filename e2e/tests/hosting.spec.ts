import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ADMIN_PORT } from "../playwright.config.ts";

const STATE_FILE = path.resolve(import.meta.dirname, "../.e2e-state.json");
const { operatorEmail, operatorPassword } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as {
  operatorEmail: string;
  operatorPassword: string;
};
const ADMIN = `http://localhost:${ADMIN_PORT}`;

test("a lab applies, builds while it waits, and an operator approves it (ADR 70)", async ({
  page,
  browser,
}, testInfo) => {
  const lab = `Hosted Lab ${testInfo.project.name}`;
  const email = `applicant-${testInfo.project.name}-${Date.now()}@example.edu`;

  await page.goto(ADMIN);
  await page.getByRole("button", { name: "Apply for your lab" }).click();
  await page.getByLabel("Lab or group").fill(lab);
  await page.getByLabel("University or institution").fill("State University");
  await page.getByLabel("What you'd like to study with Truman").fill("How labels change sharing.");
  await page.getByLabel("Your name").fill("Pat Applicant");
  await page.getByLabel("Your email").fill(email);
  await page.getByLabel("Choose a password").fill("a long enough password");
  await page.getByRole("button", { name: "Apply" }).click();

  // Signed in at once, and told what they can do while they wait.
  await expect(page.getByRole("status")).toContainText(`${lab} is waiting to be approved`);
  await page.screenshot({ path: testInfo.outputPath("waiting.png"), fullPage: true });

  // The operator sees the lab, by counts, and approves it.
  const context = await browser.newContext();
  const operator = await context.newPage();
  await operator.goto(ADMIN);
  await operator.getByLabel("Email").fill(operatorEmail);
  await operator.getByLabel("Password").fill(operatorPassword);
  await operator.getByRole("button", { name: "Sign in" }).click();
  await operator.getByRole("link", { name: "Labs" }).click();
  const card = operator.getByRole("region", { name: lab });
  await expect(card).toContainText("Waiting for approval");
  await expect(card).toContainText("How labels change sharing.");
  await expect(card).toContainText("0, 0 open");
  await operator.screenshot({ path: testInfo.outputPath("labs.png"), fullPage: true });
  await card.getByRole("button", { name: "Approve" }).click();
  await expect(card).toContainText("Approved");
  await expect(card.getByLabel("New participants a month")).toHaveValue("1000");
  await expect(card).toContainText("of a $5 starter budget");

  // Changing a limit says whether it's saved.
  const saved = card.getByTestId("save-status");
  await expect(saved).toHaveText("Saved");
  await card.getByLabel("Studies open at once").fill("3");
  await expect(saved).toHaveText("Unsaved changes");
  await card.getByRole("button", { name: "Save limits" }).click();
  await expect(saved).toHaveText("Saved");
  await expect(card.getByLabel("Studies open at once")).toHaveValue("3");

  // Suspending a lab stops its studies for everyone in them, so it asks first.
  const suspending = operator.getByRole("dialog", { name: "Suspend" });
  await card.getByRole("button", { name: "Suspend" }).click();
  await expect(suspending).toContainText("stops the lab's studies at once");
  await suspending.getByRole("button", { name: "Not now" }).click();
  await expect(suspending).toBeHidden();
  await expect(card.getByText("Approved", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Suspend" }).click();
  await suspending.getByRole("button", { name: "Suspend it" }).click();
  await expect(card.getByText("Suspended", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Reinstate" }).click();
  await expect(card.getByText("Approved", { exact: true })).toBeVisible();
  await context.close();

  await page.reload();
  await expect(page.getByRole("status")).toHaveCount(0);

  // The lab would start on the starter budget, but this Truman has no key of its own to spend it
  // on, and says so (ADR 127). It adds its own Claude key (ADR 71).
  await page.getByRole("link", { name: "Your lab" }).click();
  const mine = page.getByRole("region", { name: `${lab} Claude` });
  await expect(mine).toContainText("This Truman has no Claude key of its own");
  await mine.getByLabel("Add your lab's Claude key").fill("sk-ant-e2e-test-key-wxyz");
  await mine.getByRole("button", { name: "Save key" }).click();
  await expect(mine).toContainText("ending …wxyz");
  await expect(mine.getByLabel("Replace your lab's Claude key")).toHaveValue("");
});
