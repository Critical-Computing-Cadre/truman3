import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, type Request, test } from "@playwright/test";
import { STATE_FILE } from "../global-setup.ts";
import { ADMIN_PORT } from "../playwright.config.ts";

const { otherLabEmail, otherLabPassword } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as {
  otherLabEmail: string;
  otherLabPassword: string;
};
const ADMIN = `http://localhost:${ADMIN_PORT}`;

/**
 * What asks before it's done (ADR 134), for what's hard to set up for real: a flagged photo, a day
 * a model wrote, people due a reminder, a lab's own key. The page's answers are made up here, and
 * what it sends is caught. What the API does with each is in its own tests. Tokens, members,
 * Disconnect and the Library are pressed for real, in their own files.
 */
async function signedIn(page: Page) {
  await page.goto(ADMIN);
  await page.getByLabel("Email").fill(otherLabEmail);
  await page.getByLabel("Password").fill(otherLabPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Studies" })).toBeVisible();
  const { studies } = (await (await page.request.get(`${ADMIN}/api/admin/studies`)).json()) as {
    studies: { id: string; slug: string }[];
  };
  return studies.find(({ slug }) => slug === "civic-e2e")?.id as string;
}

/** Answers a page's reads with `answer`, and catches what it sends in place of sending it. */
async function standIn(page: Page, address: RegExp, answer: object) {
  const sent: Request[] = [];
  await page.route(address, async (route) => {
    if (route.request().method() !== "GET") {
      sent.push(route.request());
    }
    await route.fulfill({ json: route.request().method() === "GET" ? answer : {} });
  });
  return sent;
}

/** Presses a button that asks: once and thinks better of it, then again and goes through with it. */
async function pressTwice(
  page: Page,
  button: Locator,
  { box, says, keep, go }: { box: string; says: string; keep: string; go: string },
  sent: Request[],
) {
  const dialog = page.getByRole("dialog", { name: box });
  await button.click();
  await expect(dialog).toContainText(says);
  const { width, right } = await dialog.evaluate((element) => ({
    width: document.documentElement.clientWidth,
    right: element.getBoundingClientRect().right,
  }));
  expect(right, "the box fits the screen").toBeLessThanOrEqual(width);
  await dialog.getByRole("button", { name: keep }).click();
  await expect(dialog).toBeHidden();
  expect(sent, "nothing is sent until they're sure").toHaveLength(0);
  await button.click();
  await dialog.getByRole("button", { name: go }).click();
  await expect(dialog).toBeHidden();
  expect(sent).toHaveLength(1);
  return sent.pop() as Request;
}

test("the Monitor page asks before a photo, a post, or a day is gone for good", async ({
  page,
}, testInfo) => {
  const study = await signedIn(page);
  const photos = await standIn(page, /\/api\/admin\/studies\/[^/]+\/uploads(\/|$)/, {
    uploads: [
      {
        id: "photo-1",
        url: "/none.jpg",
        participantId: "someone",
        at: new Date().toISOString(),
        scan: "flagged",
        labels: ["Violence"],
        held: true,
      },
    ],
  });
  const post = (actor: string, body: string) => ({
    index: actor === "ann" ? 0 : 1,
    removed: false,
    actor,
    title: null,
    body,
    minute: 545,
    replies: [],
  });
  const days = await standIn(page, /\/api\/admin\/studies\/[^/]+\/community(\/|$)/, {
    on: true,
    hold: true,
    own: null,
    daysBefore: 0,
    daysDuring: 3,
    budgetUsd: 5,
    spentUsd: 0.1,
    whyNot: null,
    days: [
      {
        id: "day-1",
        condition: "calm",
        participant: null,
        day: 1,
        status: "held",
        dropped: 0,
        costUsd: 0.1,
        error: null,
        posts: [post("ann", "Soup's on."), post("bob", "Rain again.")],
        answers: [],
      },
    ],
  });
  await page.goto(`${ADMIN}/admin/studies/${study}/monitor`);

  const photo = page.getByRole("region", { name: "Photos to look at" });
  const removed = await pressTwice(
    page,
    photo.getByRole("button", { name: "Remove" }),
    { box: "Remove", says: "can't be brought back", keep: "Keep it", go: "Remove it" },
    photos,
  );
  expect(removed.postDataJSON()).toEqual({ decision: "remove" });
  // Saying yes to one doesn't ask.
  await photo.getByRole("button", { name: "Release" }).click();
  await expect.poll(() => photos.length).toBe(1);

  const community = page.getByRole("region", { name: "Live community" });
  const out = await pressTwice(
    page,
    community.getByRole("button", { name: "Take out the post by bob at 09:05" }),
    { box: "Take out", says: "It can't be put back.", keep: "Keep it", go: "Take it out" },
    days,
  );
  expect(`${out.method()} ${new URL(out.url()).pathname}`).toMatch(
    /^DELETE .*\/community\/days\/day-1\/posts\/1$/,
  );
  await community.getByRole("button", { name: "Skip it" }).click();
  await page.screenshot({ path: testInfo.outputPath("skip.png") });
  await page.keyboard.press("Escape");
  const skipped = await pressTwice(
    page,
    community.getByRole("button", { name: "Skip it" }),
    { box: "Skip it", says: "Day 2 in “calm”", keep: "Go back", go: "Skip this day" },
    days,
  );
  expect(skipped.postDataJSON()).toEqual({ decision: "skip" });
});

test("a box stays when its day closes behind it, and says what went wrong", async ({ page }) => {
  const study = await signedIn(page);
  const day = {
    id: "day-1",
    condition: "",
    participant: null,
    day: 1,
    status: "held",
    dropped: 0,
    costUsd: 0.1,
    error: null,
    posts: [
      {
        index: 0,
        removed: false,
        actor: "ann",
        title: null,
        body: "Hi.",
        minute: 545,
        replies: [],
      },
    ],
    answers: [],
  };
  // The day is approved, and the page hears about it only once a box is open over it.
  let hear = () => {};
  const heard = new Promise<void>((resolve) => {
    hear = resolve;
  });
  let refuse = () => {};
  const refused = new Promise<void>((resolve) => {
    refuse = resolve;
  });
  await page.route(/\/api\/admin\/studies\/[^/]+\/community(\/|$)/, async (route) => {
    const method = route.request().method();
    if (method === "DELETE") {
      await refused;
      return route.fulfill({ status: 409, json: { error: "That post is already gone." } });
    }
    if (method !== "GET") {
      day.status = "published";
      return route.fulfill({ json: {} });
    }
    if (day.status === "published") {
      await heard;
    }
    return route.fulfill({
      json: {
        on: true,
        hold: true,
        own: null,
        daysBefore: 0,
        daysDuring: 3,
        budgetUsd: 5,
        spentUsd: 0.1,
        whyNot: null,
        days: [day],
      },
    });
  });
  await page.goto(`${ADMIN}/admin/studies/${study}/monitor`);
  const community = page.getByRole("region", { name: "Live community" });
  const approved = page.waitForResponse((response) => response.request().method() === "POST");
  await community.getByRole("button", { name: "Approve this day" }).click();
  await approved;
  await community.getByRole("button", { name: /^Take out the post by ann/ }).click();
  const dialog = page.getByRole("dialog", { name: "Take out" });
  await expect(dialog).toBeVisible();
  hear();
  await expect(community.locator("summary")).toContainText("Published");
  await expect(dialog).toBeVisible();

  // Once it's being done, the box can't be put away, since that wouldn't stop it.
  await dialog.getByRole("button", { name: "Take it out" }).click();
  await expect(dialog.getByRole("button", { name: "Keep it" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  // A browser may insist on a second one. What went wrong shows either way.
  await page.keyboard.press("Escape");
  refuse();
  await expect(dialog.getByRole("alert")).toHaveText("That post is already gone.");
  await dialog.getByRole("button", { name: "Keep it" }).click();
  await expect(dialog).toBeHidden();
  // The next time it's opened, that's in the past.
  await community.locator("summary").click();
  await community.getByRole("button", { name: /^Take out the post by ann/ }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);

  // Offline, it says so. It doesn't wait, and do it once they're back.
  await page.context().setOffline(true);
  await dialog.getByRole("button", { name: "Take it out" }).click();
  await expect(dialog.getByRole("alert")).toContainText("You're offline");
  await page.context().setOffline(false);
  await dialog.getByRole("button", { name: "Keep it" }).click();
  await expect(dialog).toBeHidden();
});

test("taking out what a draft wrote says which posts had to stay", async ({ page }) => {
  await signedIn(page);
  await page.getByRole("link", { name: "New study" }).click();
  await page.getByLabel("Title").fill(`Drafted ${Date.now() % 1_000_000}`);
  await page.getByRole("radio", { name: /Sample content/ }).check();
  await page.getByRole("radio", { name: /^Uniform/ }).check();
  await page.getByRole("button", { name: "Start the study" }).click();
  await expect(page.getByRole("button", { name: "Save as new version" })).toBeVisible();
  let kept = 1;
  let asked = 0;
  await page.route(/\/api\/admin\/drafts\/[^/]+\/community(\/|$)/, (route) => {
    if (route.request().method() === "DELETE") {
      asked += 1;
      return route.fulfill({ json: { removed: 5, kept } });
    }
    return route.fulfill({
      json: {
        run: {
          id: "run-1",
          status: "done",
          progress: { days: 2, of: 2, posts: 6, replies: 3, dropped: 0 },
          costUsd: 0.05,
          error: null,
        },
        live: null,
        liveBudgetUsd: 5,
      },
    });
  });
  await page.getByRole("link", { name: "Written posts" }).click();
  const draft = page.getByRole("region", { name: "Latest draft" });
  const button = draft.getByRole("button", { name: "Take out what this wrote" });
  const dialog = page.getByRole("dialog", { name: "Take out what this wrote" });
  await button.click();
  await expect(dialog).toContainText("including any you've changed since");
  await dialog.getByRole("button", { name: "Keep it" }).click();
  expect(asked).toBe(0);
  await button.click();
  await dialog.getByRole("button", { name: "Take it all out" }).click();
  await expect(draft.getByRole("status")).toContainText("One post stayed");
  // With that one out of the way, it can be tried again.
  kept = 0;
  await button.click();
  await dialog.getByRole("button", { name: "Take it all out" }).click();
  await expect(draft.getByRole("button", { name: "Taken out" })).toBeDisabled();
  await expect(draft.getByRole("status")).toHaveCount(0);
  expect(asked).toBe(2);
});

test("a reminder to everyone due one shows what it says before it's sent", async ({
  page,
}, testInfo) => {
  const study = await signedIn(page);
  const state = {
    title: "A study",
    launched: true,
    connected: true,
    link: null,
    canEdit: true,
    submissions: [],
    actions: [],
  };
  const real = await page.request.get(`${ADMIN}/api/admin/studies/${study}/prolific`);
  const linked = {
    ...state,
    ...((await real.json()) as object),
    link: {
      prolificStudyId: "p1",
      prolificUrl: "https://app.prolific.com",
      prolificStatus: "ACTIVE",
      createdBy: otherLabEmail,
      reviewMode: "manual",
      finishedUrl: null,
      rules: {},
    },
  };
  await standIn(page, /\/api\/admin\/prolific$/, {
    available: true,
    connected: true,
    name: "Pat Researcher",
  });
  await standIn(page, /\/api\/admin\/studies\/[^/]+\/prolific$/, linked);
  const reminders = await standIn(page, /\/prolific\/reminders(\/send)?$/, {
    on: false,
    afterHours: 20,
    message: "Day two is open: {link}",
    by: null,
    due: 2,
    problem: null,
    sent: [],
  });
  await page.goto(`${ADMIN}/admin/studies/${study}/prolific`);
  const button = page.getByRole("button", { name: "Send to 2 people now" });
  await button.click();
  await page.screenshot({ path: testInfo.outputPath("reminder.png") });
  await page.keyboard.press("Escape");
  const sent = await pressTwice(
    page,
    button,
    {
      box: "Send to 2 people now",
      says: "Day two is open: {link}",
      keep: "Not now",
      go: "Send it",
    },
    reminders,
  );
  expect(sent.url()).toMatch(/\/prolific\/reminders\/send$/);
});

test("removing the lab's Claude key says what its studies use after", async ({
  page,
}, testInfo) => {
  await signedIn(page);
  const key = await standIn(page, /\/api\/admin\/teams\/[^/]+\/ai$/, {
    keyHint: "wxyz",
    hostKey: true,
    starterBudgetUsd: 5,
    hostUsd: 1.25,
    labUsd: 3,
    labLast30DaysUsd: 1,
    canStore: true,
  });
  await page.getByRole("link", { name: "Your lab" }).click();
  const button = page.getByRole("button", { name: "Remove key" });
  await button.click();
  await page.screenshot({ path: testInfo.outputPath("key.png") });
  await page.keyboard.press("Escape");
  const sent = await pressTwice(
    page,
    button,
    { box: "Remove key", says: "which has $3.75 left", keep: "Keep it", go: "Remove it" },
    key,
  );
  expect(sent.method()).toBe("DELETE");

  // What's left without it depends on what this Truman offers the lab.
  const without = async (answer: object, says: string) => {
    await standIn(page, /\/api\/admin\/teams\/[^/]+\/ai$/, {
      keyHint: "wxyz",
      hostKey: true,
      starterBudgetUsd: 5,
      hostUsd: 1.25,
      labUsd: 3,
      labLast30DaysUsd: 1,
      canStore: true,
      ...answer,
    });
    await page.reload();
    await button.click();
    await expect(page.getByRole("dialog", { name: "Remove key" })).toContainText(says);
  };
  await without({ hostUsd: 5 }, "Nothing in your lab can use Claude");
  await without({ hostKey: false }, "Nothing in your lab can use Claude");
  await without({ starterBudgetUsd: null }, "goes back to using this Truman's own key");
});

test("a commons grant and an outside account ask before they stop for good", async ({
  page,
}, testInfo) => {
  const study = await signedIn(page);
  const grants = await standIn(page, /\/commons-grants(\/|$)/, {
    grants: [
      {
        id: "grant-1",
        name: "The commons server",
        createdAt: new Date().toISOString(),
        expiresAt: null,
        lastUsedAt: null,
      },
    ],
  });
  await standIn(page, /\/api\/admin\/studies\/[^/]+\/worlds$/, { worlds: [] });
  const seats = await standIn(page, /\/api\/admin\/studies\/[^/]+\/seats(\/|$)/, {
    seats: [{ id: "seat-1", worldId: "w", username: "helper", kind: "resident", paused: false }],
  });
  await page.goto(`${ADMIN}/admin/studies/${study}/commons`);
  const revoke = page.getByRole("button", { name: "Revoke" });
  await revoke.click();
  await page.screenshot({ path: testInfo.outputPath("grant.png") });
  await page.keyboard.press("Escape");
  const revoked = await pressTwice(
    page,
    revoke,
    {
      box: "Revoke",
      says: "already scheduled still appear",
      keep: "Keep it",
      go: "Revoke it",
    },
    grants,
  );
  expect(`${revoked.method()} ${revoked.url()}`).toMatch(/^DELETE .*\/commons-grants\/grant-1$/);
  const removed = await pressTwice(
    page,
    page.getByRole("region", { name: "Outside accounts" }).getByRole("button", { name: "Remove" }),
    { box: "Remove", says: "Remove helper for good?", keep: "Keep it", go: "Remove it" },
    seats,
  );
  expect(`${removed.method()} ${removed.url()}`).toMatch(/^DELETE .*\/seats\/seat-1$/);
});
