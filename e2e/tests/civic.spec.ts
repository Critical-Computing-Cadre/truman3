import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { STATE_FILE } from "../global-setup.ts";
import { API_PORT, APP_PORT } from "../playwright.config.ts";

const { otherLabEmail, otherLabPassword } = JSON.parse(readFileSync(STATE_FILE, "utf8")) as {
  otherLabEmail: string;
  otherLabPassword: string;
};

test("a participant finds a vote from the feed and the menu, votes, and sees their choice", async ({
  page,
  request,
}, testInfo) => {
  const api = `http://localhost:${API_PORT}`;
  // The Long Commons' side, through the researcher's grant: a world, a link, and a vote (ADR 122).
  expect(
    (
      await request.post(`${api}/admin/login`, {
        data: { email: otherLabEmail, password: otherLabPassword },
      })
    ).ok(),
  ).toBe(true);
  const { studies } = (await (await request.get(`${api}/admin/studies`)).json()) as {
    studies: { id: string; slug: string }[];
  };
  const study = studies.find(({ slug }) => slug === "civic-e2e");
  const granted = await request.post(`${api}/admin/studies/${study?.id}/commons-grants`, {
    data: { name: `e2e-${testInfo.project.name}` },
  });
  expect(granted.ok(), `${study?.id} ${await granted.text()}`).toBe(true);
  const { token } = (await granted.json()) as { token: string };
  const grant = { authorization: `Bearer ${token}` };
  const now = Date.now();
  const world = (await (
    await request.post(`${api}/commons/v0/worlds`, {
      headers: grant,
      data: {
        studyVersion: "civic-e2e@1",
        arm: "main",
        size: 4,
        opensAt: new Date(now - 1000).toISOString(),
        arrivalsCloseAt: new Date(now + 6 * 3_600_000).toISOString(),
        closesAt: new Date(now + 20 * 3_600_000).toISOString(),
      },
    })
  ).json()) as { id: string };
  const link = (await (
    await request.post(`${api}/commons/v0/join-links`, {
      headers: grant,
      data: { worldIds: [world.id], fill: "balanced" },
    })
  ).json()) as { url: string };
  const vote = await request.post(`${api}/commons/v0/worlds/${world.id}/votes`, {
    headers: grant,
    data: {
      title: "Limits for helper",
      items: [
        {
          id: "rate",
          text: "How often may it post?",
          choices: [
            { id: "two", text: "Twice a day" },
            { id: "one", text: "Once a day" },
          ],
        },
      ],
      closesAt: new Date(now + 12 * 3_600_000).toISOString(),
    },
  });
  expect(vote.ok(), `${JSON.stringify(world)} ${await vote.text()}`).toBe(true);

  // A participant arrives through the link.
  const code = new URL(link.url).searchParams.get("w");
  await page.goto(
    `http://localhost:${APP_PORT}/join/civic-e2e?w=${code}&PROLIFIC_PID=CIVIC-${testInfo.project.name}-${now}`,
  );
  await expect(page.getByText("Welcome to the commons.")).toBeVisible();

  // The feed says a vote is open, and leads to the page the study named.
  const banner = page.getByRole("link", { name: /A vote is open/ });
  await expect(banner).toContainText("Council");
  await banner.click();
  await expect(page.getByRole("heading", { name: "Council" })).toBeVisible();
  const card = page.getByRole("region", { name: "Limits for helper" });
  await card.getByRole("button", { name: "Once a day" }).click();
  await expect(card.getByRole("button", { name: "Once a day" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // The menu leads there too, by the same name.
  await page.goto(`http://localhost:${APP_PORT}/`);
  await expect(page.getByRole("link", { name: "Council" }).first()).toBeVisible();
});
