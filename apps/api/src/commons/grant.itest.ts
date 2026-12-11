import { schema } from "@truman3/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommonsTest, createCommonsTest } from "./testing.ts";

/** The commons grant: one credential for one study, made by a researcher. ADR 110. */

let t: CommonsTest;
let hosted: CommonsTest;

beforeAll(async () => {
  t = await createCommonsTest();
  hosted = await createCommonsTest({ hosted: true });
});
afterAll(async () => {
  await t.destroy();
  await hosted.destroy();
});

const ABOUT = {
  contract: "0.4",
  platform: "truman3",
  doors: {
    worlds: true,
    seats: true,
    record: true,
    clock: false,
    civic: false,
    scheduled: false,
  },
};

describe("a commons grant", () => {
  it("is made by a researcher, shows its token once, and about answers to it", async () => {
    const lab = await t.lab();
    const made = await lab.admin("POST", `/admin/studies/${lab.studyId}/commons-grants`, {
      name: "The Long Commons",
    });
    expect(made.status).toBe(200);
    const grant = (await made.json()) as { id: string; token: string; expiresAt: string | null };
    expect(grant.token.startsWith("truman_cg_")).toBe(true);
    expect(grant.expiresAt).toBeNull();

    const list = await lab.admin("GET", `/admin/studies/${lab.studyId}/commons-grants`);
    const { grants } = (await list.json()) as { grants: Record<string, unknown>[] };
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ id: grant.id, name: "The Long Commons" });
    expect(JSON.stringify(grants)).not.toContain(grant.token);

    const about = await t.commons(grant.token)("GET", "/about");
    expect(about.status).toBe(200);
    expect(await about.json()).toEqual(ABOUT);
  });

  it("refuses no grant, a wrong one, a revoked one, and an expired one: 401 no-grant", async () => {
    const lab = await t.lab();
    const refused = async (token: string) => {
      const response = await t.commons(token)("GET", "/about");
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ error: "no-grant" });
    };
    await refused("");
    await refused("truman_cg_not-a-real-one");

    const revoked = await lab.grant("to revoke");
    const gone = await lab.admin(
      "DELETE",
      `/admin/studies/${lab.studyId}/commons-grants/${revoked.id}`,
    );
    expect(gone.status).toBe(200);
    await refused(revoked.token);

    const short = await lab.grant("one day", 1);
    expect((await t.commons(short.token)("GET", "/about")).status).toBe(200);
    t.wait(25);
    await refused(short.token);
    t.wait(-25);
  });

  it("can't be listed, made, or revoked by an agent's token", async () => {
    const lab = await t.lab();
    const grant = await lab.grant();
    const token = (await (await lab.admin("POST", "/admin/tokens", { name: "agent" })).json()) as {
      token: string;
    };
    const asAgent = (method: string, url: string, body?: object) =>
      t.json(method, url, { authorization: `Bearer ${token.token}` }, body);
    const base = `/admin/studies/${lab.studyId}/commons-grants`;
    for (const response of [
      await asAgent("GET", base),
      await asAgent("POST", base, { name: "mine" }),
      await asAgent("DELETE", `${base}/${grant.id}`),
    ]) {
      expect(response.status).toBe(403);
      expect(((await response.json()) as { error: string }).error).toContain("not an agent");
    }
  });

  it("can't be made by a researcher on another team", async () => {
    const lab = await t.lab();
    const other = await t.lab();
    const response = await other.admin("POST", `/admin/studies/${lab.studyId}/commons-grants`, {
      name: "theirs",
    });
    expect(response.status).toBe(404);
    expect((await lab.admin("GET", `/admin/studies/${lab.studyId}/commons-grants`)).status).toBe(
      200,
    );
  });

  it("needs the operator's switch on a hosted Truman", async () => {
    const lab = await hosted.lab();
    const before = await lab.admin("POST", `/admin/studies/${lab.studyId}/commons-grants`, {
      name: "early",
    });
    expect(before.status).toBe(403);
    expect(((await before.json()) as { error: string }).error).toContain("operator");

    await hosted.db
      .update(schema.teams)
      .set({ limits: { commons: true } })
      .where(eq(schema.teams.id, lab.teamId));
    const after = await lab.admin("POST", `/admin/studies/${lab.studyId}/commons-grants`, {
      name: "allowed",
    });
    expect(after.status).toBe(200);

    // Turned off again, the grants the lab already made stop working too.
    const { token } = (await after.json()) as { token: string };
    expect((await hosted.commons(token)("GET", "/about")).status).toBe(200);
    await hosted.db.update(schema.teams).set({ limits: {} }).where(eq(schema.teams.id, lab.teamId));
    const off = await hosted.commons(token)("GET", "/about");
    expect(off.status).toBe(401);
    expect(await off.json()).toMatchObject({ error: "no-grant" });
  });

  it("is rate limited", async () => {
    const lab = await t.lab();
    const grant = await lab.grant();
    const call = t.commons(grant.token);
    const statuses = new Set<number>();
    for (let n = 0; n < 600; n++) {
      statuses.add((await call("GET", "/about")).status);
    }
    expect([...statuses]).toEqual([200]);
    const over = await call("GET", "/about");
    expect(over.status).toBe(429);
    expect(await over.json()).toMatchObject({ error: "too-many-calls" });
    // The minute is the API's, so it ends when the clock moves, not partway through the calls.
    t.wait(1 / 60);
    expect((await call("GET", "/about")).status).toBe(200);
  });
});

describe("a study's made worlds, for its researchers", () => {
  it("lists them newest first, with how each is now", async () => {
    const lab = await t.lab();
    const call = t.commons((await lab.grant()).token);
    const first = (await (
      await call("POST", "/worlds", t.newWorld(lab.slug, { values: { script: "a" } }, 2))
    ).json()) as { id: string };
    const second = (await (
      await call("POST", "/worlds", t.newWorld(lab.slug, { arm: "few" }))
    ).json()) as { id: string };

    const response = await lab.admin("GET", `/admin/studies/${lab.studyId}/worlds`);
    expect(response.status).toBe(200);
    const { worlds } = (await response.json()) as { worlds: Record<string, unknown>[] };
    expect(worlds.map(({ id }) => id)).toEqual([second.id, first.id]);
    expect(worlds[0]).toMatchObject({ state: "open", arm: "few", people: 0, size: 4 });
    expect(worlds[1]).toMatchObject({ state: "planned", values: { script: "a" } });
  });

  it("isn't shown to another team", async () => {
    const lab = await t.lab();
    const other = await t.lab();
    expect((await other.admin("GET", `/admin/studies/${lab.studyId}/worlds`)).status).toBe(404);
  });
});
