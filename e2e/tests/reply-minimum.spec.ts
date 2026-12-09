import { expect, type Locator, test } from "@playwright/test";
import { APP_PORT } from "../playwright.config.ts";

const app = `http://localhost:${APP_PORT}`;

async function reply(post: Locator, text: string) {
  const box = post.getByLabel("Write a comment");
  await box.fill(text);
  await box.press("Enter");
  await expect(post.getByText(text)).toBeVisible();
}

// ADR 126.
test("a reply minimum counts different posts replied to, then offers one larger Finish", async ({
  page,
}, testInfo) => {
  await page.goto(
    `${app}/join/reply-minimum-e2e?PROLIFIC_PID=REPLIES-${testInfo.project.name}-${Date.now()}`,
  );
  const count = page.getByTestId("reply-minimum").getByRole("status");
  await expect(count).toHaveText("Replied to 0 of 2 required posts.");
  const finish = page.getByRole("button", { name: "Finish" });
  await expect(finish).toHaveCount(0);

  const posts = page.locator("article");
  const ann = posts.filter({ hasText: "First post from Ann" });
  await reply(ann, "Nice one");
  await expect(count).toHaveText("Replied to 1 of 2 required posts.");
  // A second reply on the same post doesn't count again.
  await reply(ann, "And another thought");
  await expect(count).toHaveText("Replied to 1 of 2 required posts.");
  await expect(finish).toHaveCount(0);

  await reply(posts.filter({ hasText: "Bob says hello" }), "Hi Bob");
  await expect(count).toHaveText("Replied to 2 of 2 required posts. You can finish now.");
  // Only the larger button, and not the small one at the top as well.
  await expect(finish).toHaveCount(1);
  expect((await finish.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  await finish.click();
  await expect(
    page.getByRole("heading", { name: "Thanks for being part of Townsquare!" }),
  ).toBeVisible();
});
