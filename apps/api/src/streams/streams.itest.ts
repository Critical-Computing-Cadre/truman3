import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStreamsTest, POSTS, type StreamsTest } from "./testing.ts";

/** What's on, on a live stream site: the channels, and where each stream is. ADR 112. */

let t: StreamsTest;
beforeAll(async () => {
  t = await createStreamsTest();
});
afterAll(async () => {
  await t.destroy();
});

interface StreamNow {
  id: string;
  title: string;
  category?: string;
  status: "live" | "upcoming";
  startedAt: string;
  seconds: number;
  secondsIn: number;
  viewers: number;
  video?: { type: string; url: string; seconds?: number };
}
interface Channel {
  username: string;
  name: string;
  bio: string;
  following: boolean;
  followerCount?: number;
  stream?: StreamNow;
  lastLiveAt?: string;
}
const channels = async (someone: Awaited<ReturnType<StreamsTest["person"]>>) =>
  (await someone.get<{ visit: number; channels: Channel[] }>("/streams")).channels;

describe("the channels", () => {
  it("lists the live one first, then the one starting soon, with where each stream is", async () => {
    const { slug } = await t.study();
    const someone = await t.person(slug);
    const start = t.now();
    const [ann, ben] = await channels(someone);
    expect(ann).toMatchObject({
      username: "ann",
      name: "Ann",
      bio: "Rockets and coffee",
      following: false,
      followerCount: 1200,
      stream: {
        title: "Launch day",
        category: "Science",
        status: "live",
        seconds: 1800,
        secondsIn: 720,
        startedAt: new Date(start.getTime() - 12 * 60 * 1000).toISOString(),
      },
    });
    expect(Math.abs((ann?.stream?.viewers ?? 0) - 1100)).toBeLessThan(40);
    expect(ann?.stream).not.toHaveProperty("video");
    expect(ben).toMatchObject({
      username: "ben",
      stream: { title: "Starting soon", status: "upcoming", secondsIn: -240 },
    });
    expect(ann).not.toHaveProperty("lastLiveAt");
  });

  it("moves with the clock, and doesn't go back when asked again", async () => {
    const { slug } = await t.study();
    const someone = await t.person(slug);
    await channels(someone);
    t.wait(10);
    const [ann, ben] = await channels(someone);
    expect(ann?.stream).toMatchObject({ status: "live", secondsIn: 1320 });
    expect(ben?.stream).toMatchObject({ status: "live", secondsIn: 360 });
    t.wait(-10);
  });

  it("takes a stream off when its length is used up, and says when the channel was last live", async () => {
    const { slug } = await t.study();
    const someone = await t.person(slug);
    const start = t.now();
    await channels(someone);
    t.wait(17.5);
    const still = await someone.get<Channel>("/streams/ann");
    expect(still.stream?.status).toBe("live");
    t.wait(1.5);
    const over = await someone.get<Channel>("/streams/ann");
    expect(over).not.toHaveProperty("stream");
    expect(over.lastLiveAt).toBe(new Date(start.getTime() + 18 * 60 * 1000).toISOString());
    const list = await channels(someone);
    expect(list.map(({ username }) => username)).toEqual(["ben", "ann"]);
    t.wait(-19);
  });

  it("has the next visit's stream when they come back, and the first visit's is over", async () => {
    const { slug } = await t.study();
    const someone = await t.person(slug);
    const first = t.now();
    await channels(someone);
    t.wait(5);
    await channels(someone);
    t.wait(24 * 60);
    const second = t.now();
    const list = await someone.get<{ visit: number; channels: Channel[] }>("/streams");
    expect(list.visit).toBe(2);
    const [ann, ben] = list.channels;
    expect(ann?.stream).toMatchObject({
      title: "Second day",
      status: "live",
      secondsIn: 0,
      startedAt: second.toISOString(),
    });
    // Ben's first-visit stream ran its half hour from four minutes after they first arrived.
    expect(ben).not.toHaveProperty("stream");
    expect(ben?.lastLiveAt).toBe(new Date(first.getTime() + 34 * 60 * 1000).toISOString());
    t.wait(-(24 * 60 + 5));
  });

  it("has every channel offline on a visit the study gave nothing", async () => {
    const { slug } = await t.study();
    const someone = await t.person(slug);
    await channels(someone);
    t.wait(24 * 60);
    await channels(someone);
    t.wait(24 * 60);
    const list = await someone.get<{ visit: number; channels: Channel[] }>("/streams");
    expect(list.visit).toBe(3);
    expect(list.channels.map(({ username }) => username).sort()).toEqual(["ann", "ben"]);
    expect(list.channels.every((channel) => !("stream" in channel))).toBe(true);
    t.wait(-48 * 60);
  });

  it("leaves out a stream that's for another condition", async () => {
    const { slug } = await t.study({
      arms: "[{ key: a }, { key: b, weight: 0 }]",
      posts: `${POSTS}only-b,Only for b,,cal,0:00,only-b.mp4,1,1,10,20,Music,b\n`,
    });
    const someone = await t.person(slug);
    expect((await channels(someone)).map(({ username }) => username)).toEqual(["ann", "ben"]);
    expect(
      (await t.app.request("/streams/cal", { headers: { cookie: someone.cookie } })).status,
    ).toBe(404);
  });
});

describe("a channel", () => {
  it("has the stream's video while it's live, and not before it starts", async () => {
    const { slug } = await t.study();
    const someone = await t.person(slug);
    const ann = await someone.get<Channel>("/streams/ann");
    expect(ann.stream?.video).toMatchObject({ type: "video", seconds: 1800 });
    expect(ann.stream?.video?.url).toMatch(/\.mp4$/);
    const ben = await someone.get<Channel>("/streams/ben");
    expect(ben.stream).toMatchObject({ status: "upcoming" });
    expect(ben.stream).not.toHaveProperty("video");
  });

  it("says whether they follow it, and counts them", async () => {
    const { slug } = await t.study();
    const someone = await t.person(slug);
    expect((await someone.post("/actors/ann/relation", { action: "follow" })).status).toBe(200);
    expect(await someone.get<Channel>("/streams/ann")).toMatchObject({
      following: true,
      followerCount: 1201,
    });
  });

  it("isn't there for someone who isn't signed in, or on another kind of site", async () => {
    expect((await t.app.request("/streams")).status).toBe(401);
    expect((await t.app.request("/streams/ann")).status).toBe(401);
  });

  it("is the only place a stream's video is: not the feed, a profile, or a post's own page", async () => {
    const { slug, versionId } = await t.study();
    const someone = await t.person(slug);
    const streams = (await t.contentOf(versionId)).filter(({ stream }) => stream !== null);
    expect(streams.length).toBeGreaterThan(0);

    const feed = JSON.stringify(await someone.get("/feed"));
    const profile = JSON.stringify(await someone.get("/actors/ann"));
    for (const { id } of streams) {
      expect(feed).not.toContain(id);
      expect(profile).not.toContain(id);
    }
    expect(feed).not.toContain(".mp4");
    expect(profile).not.toContain(".mp4");
    const liked = await someone.post(`/content/${streams[0]?.id}/like`, { active: true });
    // Nothing can be done to one from outside its channel, whether or not likes are on.
    expect([403, 404]).toContain(liked.status);
  });
});
