import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { exportStudy } from "@truman3/study-export";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/** A made world's named values: what beats can test, and where they show in the export. ADR 110. */

let t: CommonsTest;
const dirs: string[] = [];
beforeAll(async () => {
  t = await createCommonsTest();
});
afterAll(async () => {
  await t.destroy();
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const BEATS = `
beats:
  - { id: for-a, when: { time: "0:01" }, world: { script: a }, do: { action: post, actor: ann, text: Only where the script is a } }
  - { id: for-all, when: { time: "0:01" }, do: { action: post, actor: ann, text: Everywhere } }
`;

async function setUp() {
  const lab = await t.lab({ beats: BEATS });
  const call = t.commons((await lab.grant()).token);
  await lab.launch();
  const someoneIn = async (values: Record<string, string>) => {
    const world = (await (
      await call("POST", "/worlds", t.newWorld(lab.slug, { values }))
    ).json()) as { id: string };
    const link = (await (
      await call("POST", "/join-links", { worldIds: [world.id], fill: "balanced" })
    ).json()) as { url: string };
    return t.person(lab.slug, new URL(link.url).searchParams.get("w") as string);
  };
  return { lab, someoneIn };
}

const seen = async (someone: Awaited<ReturnType<CommonsTest["person"]>>) => {
  // Looking is what brings beats that have come due into the world.
  await someone.get("/me");
  return JSON.stringify(await (await someone.feed()).json());
};

describe("a world's values", () => {
  it("decide which beats run there", async () => {
    const { someoneIn } = await setUp();
    const inA = await someoneIn({ script: "a", slot: "morning" });
    const inB = await someoneIn({ script: "b" });
    const inNone = await someoneIn({});
    t.wait(1);
    const [a, b, none] = [await seen(inA), await seen(inB), await seen(inNone)];
    t.wait(-1);
    expect(a).toContain("Only where the script is a");
    expect(a).toContain("Everywhere");
    expect(b).not.toContain("Only where the script is a");
    expect(b).toContain("Everywhere");
    expect(none).not.toContain("Only where the script is a");
    expect(none).toContain("Everywhere");
  });

  it("are in participants.csv", async () => {
    const { lab, someoneIn } = await setUp();
    await someoneIn({ script: "a" });
    const folder = mkdtempSync(path.join(tmpdir(), "truman-commons-export-"));
    dirs.push(folder);
    await exportStudy(t.db, lab.slug, folder);
    const [header, row] = readFileSync(path.join(folder, "participants.csv"), "utf8")
      .trim()
      .split("\n");
    expect(header?.split(",")).toContain("world_values");
    expect(row).toContain('"{""script"":""a""}"');
    expect(readFileSync(path.join(folder, "codebook.md"), "utf8")).toContain("world_values");
  });
});
