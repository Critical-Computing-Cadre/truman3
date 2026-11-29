import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { createDb, schema } from "@truman3/db";
import { and, eq } from "drizzle-orm";
import { ADMIN_PORT, APP_PORT } from "../playwright.config.ts";

// The live stream kind of site (ADR 112): channels, and a stream that plays as it happens, with no
// way to pause it or go back.

const STATE_FILE = path.resolve(import.meta.dirname, "../.e2e-state.json");
const { databaseUrl, otherLabEmail, otherLabPassword } = JSON.parse(
  readFileSync(STATE_FILE, "utf8"),
) as Record<string, string>;
const database = createDb(databaseUrl as string);
const ADMIN = `http://localhost:${ADMIN_PORT}`;

test.afterAll(async () => {
  await database.close();
});

test("a participant finds a live channel, watches it as live, follows it, and can't go back", async ({
  page,
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Runs once.");
  test.setTimeout(120_000);
  const stamp = Date.now() % 1_000_000;
  const title = `Onair ${stamp}`;

  // A researcher starts from the Live stream sample, and opens it to participants.
  await page.goto(ADMIN);
  await page.getByLabel("Email").fill(otherLabEmail as string);
  await page.getByLabel("Password").fill(otherLabPassword as string);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "New study" }).click();
  await page.getByLabel("Title").fill(title);
  await page.getByRole("radio", { name: "Live stream", exact: true }).check();
  await page.getByRole("radio", { name: /Sample content/ }).check();
  await page.getByRole("radio", { name: /^Uniform/ }).check();
  await page.getByRole("button", { name: "Start the study" }).click();
  await expect(page.locator("article").first()).toBeVisible();
  // The builder shows a stream's own settings on its post.
  await page.screenshot({ path: testInfo.outputPath("builder.png"), fullPage: true });
  await page.getByRole("button", { name: "Save as new version" }).click();
  await page.getByRole("button", { name: "Save version" }).click();
  const study = page.getByRole("listitem").filter({ hasText: title }).first();
  await study.getByRole("button", { name: "Launch", exact: true }).click();
  const launching = page.getByRole("dialog", { name: /Launch version/ });
  await launching.getByLabel(/only a test/).check();
  await launching.getByRole("button", { name: "Launch it" }).click();
  await expect(study.getByText("Open to participants")).toBeVisible();
  const slug = (await study.getByText(/\/join\//).textContent())?.match(/\/join\/([^\s?]+)/)?.[1];

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const participant = await context.newPage();
  const id = `ONAIR-${stamp}`;
  await participant.goto(`http://localhost:${APP_PORT}/join/${slug}?PROLIFIC_PID=${id}`);
  await participant.getByRole("button", { name: "I agree" }).click();
  await participant.getByLabel("Username").fill(`onair_${stamp}`);
  await participant.getByLabel("Name", { exact: true }).fill("Onair Person");
  await participant.getByRole("button", { name: "Save and continue" }).click();

  // Home is channels: the live one first, then the one about to start. The rest are offline.
  await expect(participant.getByRole("heading", { name: "Live channels" })).toBeVisible();
  const cards = participant.getByTestId("channel-card");
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText("Launch watch: Artemis and the view from orbit");
  await expect(cards.first()).toContainText("LIVE");
  await expect(cards.first()).toContainText("watching");
  await expect(cards.nth(1)).toContainText("Starts in");
  await expect(participant.getByRole("heading", { name: "Offline" })).toBeVisible();
  await participant.screenshot({ path: testInfo.outputPath("channels.png"), fullPage: true });

  // The channel plays the stream from where it is, not from its start, and can't be paused.
  await cards.first().click();
  const video = participant.getByLabel("Live stream");
  await expect(video).toBeVisible();
  await expect(participant.getByText("LIVE", { exact: true })).toBeVisible();
  await expect(participant.getByRole("button", { name: /pause/i })).toHaveCount(0);
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), {
      timeout: 20_000,
    })
    .toBeGreaterThan(30);
  expect(await video.evaluate((element: HTMLVideoElement) => element.controls)).toBe(false);
  await participant.screenshot({ path: testInfo.outputPath("channel.png"), fullPage: true });

  // Dragging it back doesn't stick: it returns to live.
  await video.evaluate((element: HTMLVideoElement) => {
    element.currentTime = 0;
  });
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), {
      timeout: 15_000,
    })
    .toBeGreaterThan(30);

  // Chat runs beside it (ADR 113): lines the study scripted go by in time with the stream.
  const chat = participant.getByRole("region", { name: "Stream chat" });
  await expect(chat.getByRole("listitem").first()).toBeVisible({ timeout: 15_000 });
  const before = await chat.getByRole("listitem").count();
  await expect
    .poll(() => chat.getByRole("listitem").count(), { timeout: 20_000 })
    .toBeGreaterThan(before);

  // They say something, it's there at once, and someone answers within a few seconds.
  await chat.getByLabel("Send a message").fill("hello from the test");
  await chat.getByLabel("Send a message").press("Enter");
  await expect(chat.getByText("hello from the test")).toBeVisible();
  await expect(chat.getByText("welcome in!")).toBeVisible({ timeout: 10_000 });

  // Moderation in chat (ADR 114). Slow mode is on, so the box counts down after their line.
  await expect(chat.getByRole("status")).toContainText("Slow mode: you can chat again in");
  await expect(chat.getByLabel("Send a message")).toBeDisabled();
  // A line a moderator removed holds its place without its words, and their reminder is pinned.
  await expect(chat.getByText("message removed by a moderator")).toBeVisible({ timeout: 20_000 });
  await expect(chat.getByText("FREE FOLLOWERS")).toHaveCount(0);
  await expect(chat.getByLabel("Pinned message")).toContainText("keep chat friendly", {
    timeout: 20_000,
  });
  // When the gap has passed they can chat again.
  await expect(chat.getByLabel("Send a message")).toBeEnabled({ timeout: 15_000 });

  // A heart floats up over the video.
  await chat.getByRole("button", { name: "Send a heart" }).click();
  await expect(participant.getByTestId("heart").first()).toBeVisible();
  await participant.screenshot({ path: testInfo.outputPath("chat.png"), fullPage: true });

  // Following the channel is following, as anywhere.
  await participant.getByRole("button", { name: "Follow", exact: true }).click();
  await expect(participant.getByRole("button", { name: "Following" })).toBeVisible();

  // A reload doesn't start it over.
  await participant.reload();
  await expect
    .poll(
      () =>
        participant
          .getByLabel("Live stream")
          .evaluate((element: HTMLVideoElement) => element.currentTime),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(30);

  // The chat comes back with what was just said, each line once.
  const again = participant.getByRole("region", { name: "Stream chat" });
  await expect(again.getByText("hello from the test")).toHaveCount(1, { timeout: 15_000 });
  await expect(again.getByText("welcome in!")).toHaveCount(1);

  // On a phone the chat is under the video, with its box in reach.
  await participant.setViewportSize({ width: 390, height: 844 });
  await expect(again.getByLabel("Send a message")).toBeVisible();
  await participant.screenshot({ path: testInfo.outputPath("chat-phone.png") });
  await participant.setViewportSize({ width: 1440, height: 900 });

  // The server kept a record of being there, and of joining.
  const [person] = await database.db
    .select({ id: schema.participants.id })
    .from(schema.participants)
    .where(eq(schema.participants.externalId, id));
  await expect
    .poll(async () => {
      const joined = await database.db
        .select()
        .from(schema.events)
        .where(
          and(
            eq(schema.events.participantId, person?.id as string),
            eq(schema.events.type, "stream.joined"),
          ),
        );
      return joined.length;
    })
    .toBeGreaterThan(0);
  const spells = await database.db.select().from(schema.streamSpells);
  expect(spells.length).toBeGreaterThan(0);
  // Their line and their heart are recorded.
  const theirs = await database.db
    .select({ type: schema.events.type, payload: schema.events.payload })
    .from(schema.events)
    .where(eq(schema.events.participantId, person?.id as string));
  expect(theirs.filter(({ type }) => type === "stream.hearted")).toHaveLength(1);
  expect(
    theirs.filter(
      ({ type, payload }) =>
        type === "content.created" && (payload as { kind?: string }).kind === "chat",
    ),
  ).toHaveLength(1);

  // A channel that isn't live says so.
  await participant.goto(`http://localhost:${APP_PORT}/u/oceanmaps`);
  await expect(participant.getByTestId("offline")).toContainText("Ocean Maps is offline");
  await participant.screenshot({ path: testInfo.outputPath("offline.png"), fullPage: true });

  // Their own page is a profile, since they aren't a channel.
  await participant.getByRole("link", { name: "Profile" }).first().click();
  await expect(participant.getByText("Onair Person").first()).toBeVisible();
  await expect(participant.getByTestId("offline")).toHaveCount(0);
  await context.close();
});
