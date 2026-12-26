import { describe, expect, it } from "vitest";
import { LAYOUT_THEMES, TEMPLATES } from "../features/templates.ts";
import { defaultPreviewItems } from "../preview-pages.ts";
import { beatSchema } from "./beats.ts";
import {
  civicOn,
  communityPageName,
  MAX_STUDY_DAYS,
  madeOnRequest,
  prerollAdSchema,
  type StudyDefinition,
  studyDefinitionSchema,
} from "./definition.ts";
import { hasErrors, validateStudy } from "./validate.ts";

const HOUR = 3_600_000;

function study(overrides: Partial<Record<keyof StudyDefinition, unknown>> = {}): StudyDefinition {
  return studyDefinitionSchema.parse({
    settings: settings(),
    actors: [{ username: "ann", name: "Ann" }],
    posts: [{ ref: "1", body: "hello", actor: "ann", timeMs: 0 }],
    ...overrides,
  });
}

function settings(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    slug: "demo",
    title: "Demo",
    site: { name: "Demo" },
    length: { days: 2 },
    entry: { idParam: "PID", idLabel: "Prolific ID", source: "prolific" },
    conditions: { assignment: { method: "uniform" }, arms: [{ key: "a" }] },
    feed: { ranker: "chronological", windowHours: 24 },
    flow: [{ step: "feed" }],
    ...overrides,
  };
}

const messages = (definition: StudyDefinition) =>
  validateStudy(definition).map((issue) => issue.message);

describe("a study with a great many posts", () => {
  it("is checked in a moment, since the server does nothing else meanwhile", () => {
    const posts = Array.from({ length: 20_000 }, (_, i) => ({
      ref: `p${i}`,
      body: "hello",
      actor: "ann",
      timeMs: i,
      ...(i > 0 ? { quoteOf: `p${i - 1}`, crosspostOf: `p${i - 1}` } : {}),
    }));
    const watched = posts.map(({ ref }, i) => ({ id: `w${i}`, actor: "ann", on: ref, body: "x" }));
    const large = { ...study({ posts }), watched } as unknown as StudyDefinition;
    const from = performance.now();
    validateStudy(large);
    expect(performance.now() - from).toBeLessThan(2000);
  }, 60_000);

  it("is checked in a moment when each comment replies to the last", () => {
    const comments = Array.from({ length: 20_000 }, (_, i) => ({
      ref: `c${i}`,
      post: "1",
      body: "hi",
      actor: "ann",
      timeMs: i,
      ...(i > 0 ? { replyTo: `c${i - 1}` } : {}),
    }));
    const large = study({ comments });
    const from = performance.now();
    validateStudy(large);
    expect(performance.now() - from).toBeLessThan(2000);
  }, 60_000);
});

describe("circles of replies", () => {
  it("are reported for each comment in one, and each that leads to one", () => {
    const reply = (ref: string, replyTo?: string) => ({
      ref,
      post: "1",
      body: "hi",
      actor: "ann",
      timeMs: 0,
      ...(replyTo ? { replyTo } : {}),
    });
    const comments = [
      reply("leads", "a"),
      reply("a", "b"),
      reply("b", "a"),
      reply("itself", "itself"),
      reply("fine"),
      reply("also-fine", "fine"),
    ];
    const circles = messages(study({ comments })).filter((message) => message.includes("circle"));
    expect(circles).toEqual(
      ["leads", "a", "b", "itself"].map(
        (ref) => `Comment "${ref}" is part of a circle of replies.`,
      ),
    );
  });
});

describe("studySettingsSchema", () => {
  it("rejects a misspelled setting", () => {
    const result = studyDefinitionSchema.safeParse({
      settings: settings({ feed: { ranker: "shuffle", windowHour: 24 } }),
      actors: [],
      posts: [],
    });
    expect(result.success).toBe(false);
  });

  it("takes up to 500 conditions", () => {
    const withArms = (count: number) =>
      studyDefinitionSchema.safeParse({
        settings: settings({
          conditions: {
            assignment: { method: "uniform" },
            arms: Array.from({ length: count }, (_, i) => ({ key: `c${i}` })),
          },
        }),
        actors: [],
        posts: [],
      }).success;
    expect([withArms(500), withArms(501)]).toEqual([true, false]);
  });

  it("takes whose reactions count and a score to fold comments below, study-wide and per condition", () => {
    const { feed, conditions } = study({
      settings: settings({
        feed: { ranker: "chronological", reactions: "own", foldBelow: -3 },
        conditions: {
          assignment: { method: "uniform" },
          arms: [{ key: "a", feed: { reactions: "everyone", foldBelow: 0 } }],
        },
      }),
    }).settings;

    expect(feed.reactions).toBe("own");
    expect(feed.foldBelow).toBe(-3);
    expect(conditions.arms[0]?.feed).toEqual({ reactions: "everyone", foldBelow: 0 });
  });

  it("refuses an unknown choice of whose reactions count, and a fold line that isn't whole", () => {
    for (const feed of [
      { ranker: "chronological", reactions: "maybe" },
      { ranker: "chronological", foldBelow: 1.5 },
    ]) {
      const result = studyDefinitionSchema.safeParse({
        settings: settings({ feed }),
        actors: [],
        posts: [],
      });
      expect(result.success).toBe(false);
    }
  });

  it("requires the researcher to choose an assignment method", () => {
    const result = studyDefinitionSchema.safeParse({
      settings: settings({ conditions: { arms: [{ key: "a" }] } }),
      actors: [],
      posts: [],
    });
    expect(result.success).toBe(false);
  });

  it("doesn't turn on classic Truman behaviors unless asked", () => {
    const { feed, likes, privacy } = study({
      settings: settings({ feed: { ranker: "chronological" } }),
    }).settings;

    expect(feed.windowHours).toBeUndefined();
    expect(feed.pinOwnPostsMinutes).toBeUndefined();
    expect(feed.removeFlagged).toBe(false);
    expect(feed.removeBlocked).toBe(false);
    expect(likes).toEqual({});
    expect(privacy.storeIpAddress).toBe(false);
  });
});

describe("validateStudy", () => {
  it("accepts a simple valid study", () => {
    expect(validateStudy(study())).toEqual([]);
  });

  it("finds references to things that don't exist", () => {
    const found = messages(
      study({
        posts: [{ ref: "1", body: "hi", actor: "nobody", timeMs: 0, conditions: ["z"] }],
        comments: [{ ref: "1", body: "hi", actor: "ann", post: "99", timeMs: 0 }],
        reactions: [{ on: "post", nth: 0, type: "like", actor: "nobody", afterMs: 0 }],
      }),
    );

    expect(found).toContain(`Post "1" is by "nobody", who isn't in the list of actors.`);
    expect(found).toContain(`Post "1" uses the condition "z", which isn't in study.yaml.`);
    expect(found).toContain(`Comment "1" is on post "99", which doesn't exist.`);
    expect(found).toContain(
      `The reaction to the participant's post #0 is by "nobody", who isn't in the list of actors.`,
    );
  });

  it("finds duplicates", () => {
    const found = messages(
      study({
        actors: [
          { username: "ann", name: "Ann" },
          { username: "ann", name: "Ann 2" },
        ],
        posts: [
          { ref: "1", body: "a", actor: "ann", timeMs: 0 },
          { ref: "1", body: "b", actor: "ann", timeMs: 0 },
        ],
      }),
    );

    expect(found).toContain(`The username "ann" is used by more than one actor.`);
    expect(found).toContain(`The post ID "1" is used more than once.`);
  });

  it("rejects a comment timed before its post", () => {
    const found = messages(
      study({ comments: [{ ref: "1", body: "hi", actor: "ann", post: "1", timeMs: -1 }] }),
    );
    expect(found).toContain(`Comment "1" is timed before the post it's on ("1").`);
  });

  it("checks reaction text against the reaction type", () => {
    const found = messages(
      study({
        reactions: [
          { on: "post", nth: 0, type: "reply", actor: "ann", afterMs: 0 },
          { on: "comment", nth: 1, type: "like", actor: "ann", afterMs: 0, body: "hi" },
        ],
      }),
    );

    expect(found).toContain(
      `The reaction to the participant's post #0 is a reply, but has no text.`,
    );
    expect(found).toContain(
      `The reaction to the participant's comment #1 is a like, so it can't have text.`,
    );
  });

  it("requires block sizes that can be balanced", () => {
    const definition = study({
      settings: settings({
        conditions: {
          assignment: { method: "blocked", blockSize: 5 },
          arms: [{ key: "a" }, { key: "b", weight: 3 }],
        },
      }),
    });
    expect(hasErrors(validateStudy(definition))).toBe(true);

    const balanced = study({
      settings: settings({
        conditions: {
          assignment: { method: "blocked", blockSize: 8 },
          arms: [{ key: "a" }, { key: "b", weight: 3 }],
        },
      }),
      posts: [
        { ref: "1", body: "x", actor: "ann", timeMs: 0, conditions: ["a"] },
        { ref: "2", body: "y", actor: "ann", timeMs: 0, conditions: ["b"] },
      ],
    });
    expect(hasErrors(validateStudy(balanced))).toBe(false);
  });

  it("checks what exit and decline links can fill in", () => {
    const found = messages(
      study({
        settings: settings({
          flow: [
            { step: "feed" },
            { step: "exit", redirect: "https://survey.example.com/s?id={prolificId}" },
          ],
        }),
      }),
    );
    expect(found.join()).toContain("uses {prolificId}");
  });

  it("warns when an exit link wouldn't identify anyone", () => {
    const exitTo = (redirect: string) =>
      messages(
        study({ settings: settings({ flow: [{ step: "feed" }, { step: "exit", redirect }] }) }),
      );

    expect(exitTo("https://survey.example.com/s").join()).toContain("{externalId}");
    expect(exitTo("https://survey.example.com/s?PROLIFIC_PID={externalId}")).toEqual([]);
  });

  it("refuses a link that isn't a web address, which could run a script on this site", () => {
    const errors = (overrides: Record<string, unknown>) =>
      validateStudy(study({ settings: settings(overrides), pages: { "consent.md": "Agree?" } }))
        .filter(({ severity }) => severity === "error")
        .map(({ message }) => message);
    const exit = (redirect: string) => ({ flow: [{ step: "feed" }, { step: "exit", redirect }] });
    const decline = (declineRedirect: string) => ({
      flow: [{ step: "consent", page: "consent.md", declineRedirect }, { step: "feed" }],
    });

    for (const link of ["javascript:alert('{externalId}')", "data:text/html,{externalId}"]) {
      expect(errors(exit(link))).toEqual(["The exit link has to be a full http or https address."]);
      expect(errors(decline(link))).toEqual([
        "The decline link has to be a full http or https address.",
      ]);
    }
    expect(errors(exit("http://survey.example.com/s?id={externalId}"))).toEqual([]);
    expect(errors(decline("https://survey.example.com/no"))).toEqual([]);
  });

  it("refuses a pre-roll ad whose link isn't a web address", () => {
    const withLink = (link: string) =>
      messages(
        study({
          settings: settings({
            platform: {
              style: "mixed",
              template: "videoPlatform",
              prerolls: {
                every: 2,
                ads: [{ id: "coffee", video: "a.mp4", advertiser: "Co", link }],
              },
            },
          }),
        }),
      ).join();

    expect(withLink("javascript:alert(1)")).toContain(
      'The link on the pre-roll ad "coffee" has to be a full http or https address.',
    );
    expect(withLink("https://example.com")).not.toContain("http or https");
  });

  it("refuses a study longer than a year, and takes one that's exactly that", () => {
    const lasting = (days: number) =>
      validateStudy(study({ settings: settings({ length: { days } }) })).filter(
        ({ severity }) => severity === "error",
      );

    expect(lasting(MAX_STUDY_DAYS)).toEqual([]);
    expect(lasting(MAX_STUDY_DAYS + 1).map(({ message }) => message)).toEqual([
      "The study is 366 days long. A study can be up to 365 days.",
    ]);
  });

  it("warns when reshuffling is asked for but nothing shuffles", () => {
    expect(
      messages(
        study({
          settings: settings({ feed: { ranker: "chronological", reshuffleEachVisit: true } }),
        }),
      ).join(),
    ).toContain("reshuffleEachVisit");
  });

  it("warns when seenLast is set but nothing shuffles", () => {
    const warned = (ranker: "chronological" | "shuffle") =>
      messages(
        study({
          settings: settings({ feed: { ranker, reshuffleEachVisit: false, seenLast: false } }),
        }),
      ).join();
    expect(warned("chronological")).toContain("seenLast");
    expect(warned("shuffle")).not.toContain("seenLast");
  });

  it("checks the shape of the flow", () => {
    const found = messages(
      study({
        settings: settings({
          flow: [{ step: "exit" }, { step: "consent", page: "consent.md" }],
        }),
      }),
    );

    expect(found).toContain("The flow needs exactly one feed step.");
    expect(found).toContain("The exit step has to be last in the flow.");
    expect(found).toContain(`The flow uses the page "consent.md", which doesn't exist.`);
  });

  describe("warnings", () => {
    const timing = (timeMs: number, feed: Record<string, unknown> = {}) =>
      validateStudy(
        study({
          settings: settings({ feed: { ranker: "chronological", windowHours: 24, ...feed } }),
          posts: [{ ref: "1", body: "hi", actor: "ann", timeMs }],
        }),
      );

    it("flags posts outside the window at the start, without making them errors", () => {
      const issues = timing(-25 * HOUR);
      expect(issues.map((issue) => issue.severity)).toEqual(["warning"]);
    });

    it("flags posts after the study ends", () => {
      expect(timing(48 * HOUR)[0]?.message).toContain("after the study ends");
    });

    it("accepts posts exactly at the edge of the window", () => {
      expect(timing(-24 * HOUR)).toEqual([]);
    });

    it("doesn't flag old posts when a study has no window", () => {
      expect(
        validateStudy(
          study({
            settings: settings({ feed: { ranker: "chronological" } }),
            posts: [{ ref: "1", body: "hi", actor: "ann", timeMs: -1000 * HOUR }],
          }),
        ),
      ).toEqual([]);
    });

    it("uses the widest window across conditions", () => {
      const definition = study({
        settings: settings({
          conditions: {
            assignment: { method: "uniform" },
            arms: [{ key: "a" }, { key: "b", feed: { windowHours: 72 } }],
          },
        }),
        posts: [{ ref: "1", body: "hi", actor: "ann", timeMs: -48 * HOUR }],
      });
      expect(validateStudy(definition)).toEqual([]);
    });

    it("flags a condition that doesn't differ from the others", () => {
      const definition = study({
        settings: settings({
          conditions: { assignment: { method: "uniform" }, arms: [{ key: "a" }, { key: "b" }] },
        }),
        posts: [{ ref: "1", body: "hi", actor: "ann", timeMs: 0, conditions: ["a"] }],
      });
      expect(messages(definition)).toEqual([
        `Nothing differs for the condition "b": no content targets it and it has no settings of its own.`,
      ]);
    });
  });
});

describe("content for a feature that's off", () => {
  const withFeaturesOff = (features: object) =>
    settings({
      conditions: {
        assignment: { method: "uniform" },
        arms: [{ key: "a" }, { key: "b", platform: { features } }],
      },
    });
  const comment = { ref: "c1", body: "Hi", actor: "ann", post: "p1", timeMs: 0, conditions: [] };
  const reaction = (type: string, on = "post") => ({
    on,
    nth: 0,
    type,
    actor: "ann",
    afterMs: 0,
    conditions: [],
  });

  it("warns that written comments won't show", () => {
    const found = messages(
      study({ settings: withFeaturesOff({ comments: false }), comments: [comment] }),
    );
    expect(found).toContain('Comments are off in "b", so 1 written comments won\'t show there.');
  });

  it("warns that scripted reactions won't happen", () => {
    const found = messages(
      study({
        settings: withFeaturesOff({ likes: false, posting: false }),
        reactions: [reaction("like")],
      }),
    );
    expect(found).toContain('Likes are off in "b", so its scripted likes won\'t happen.');
    expect(found).toContain(
      'Writing posts is off in "b", so reactions to their posts can\'t happen.',
    );
  });

  it("says nothing when the content only applies to a condition that has the feature", () => {
    const found = messages(
      study({
        settings: withFeaturesOff({ comments: false }),
        comments: [{ ...comment, conditions: ["a"] }],
      }),
    );
    expect(found.join()).not.toContain("Comments are off");
  });
});

describe("replies to replies", () => {
  const comment = (ref: string, overrides: Record<string, unknown> = {}) => ({
    ref,
    body: "text",
    actor: "ann",
    post: "1",
    timeMs: 10,
    ...overrides,
  });
  const threads = (on: boolean) =>
    settings({ platform: { style: "mixed", features: { threads: on } } });

  it("accepts a reply to a comment on the same post", () => {
    const definition = study({
      settings: threads(true),
      comments: [comment("a"), comment("b", { replyTo: "a" })],
    });
    expect(hasErrors(validateStudy(definition))).toBe(false);
  });

  it.each([
    ["a comment that doesn't exist", [comment("b", { replyTo: "nope" })], /doesn't exist/],
    [
      "a comment on another post",
      [comment("a", { post: "2" }), comment("b", { replyTo: "a" })],
      /on another post/,
    ],
    [
      "a comment that comes later",
      [comment("a", { timeMs: 20 }), comment("b", { replyTo: "a" })],
      /before the comment it replies to/,
    ],
    ["itself", [comment("b", { replyTo: "b" })], /circle of replies/],
    [
      "a circle",
      [comment("a", { replyTo: "b" }), comment("b", { replyTo: "a" })],
      /circle of replies/,
    ],
  ])("refuses a reply to %s", (_name, comments, message) => {
    const definition = study({
      settings: threads(true),
      posts: [
        { ref: "1", body: "hello", actor: "ann", timeMs: 0 },
        { ref: "2", body: "other", actor: "ann", timeMs: 0 },
      ],
      comments,
    });
    expect(messages(definition).join("\n")).toMatch(message);
    expect(hasErrors(validateStudy(definition))).toBe(true);
  });

  it("warns that replies flatten where threads are off", () => {
    const definition = study({
      settings: threads(false),
      comments: [comment("a"), comment("b", { replyTo: "a" })],
    });
    expect(messages(definition).join("\n")).toMatch(/1 replies show as ordinary comments/);
  });

  it("warns when a reply is in a condition its comment isn't", () => {
    const definition = study({
      settings: settings({
        conditions: { assignment: { method: "uniform" }, arms: [{ key: "a" }, { key: "b" }] },
      }),
      comments: [comment("a", { conditions: ["a"] }), comment("b", { replyTo: "a" })],
    });
    expect(messages(definition).join("\n")).toMatch(/won't show in b/);
  });
});

describe("votes", () => {
  it("warns about written votes and scripted votes where votes are off", () => {
    const definition = study({
      posts: [{ ref: "1", body: "hello", actor: "ann", timeMs: 0, ups: 4 }],
      reactions: [{ on: "post", nth: 0, type: "down", actor: "ann", afterMs: 0 }],
    });
    const all = messages(definition).join("\n");
    expect(all).toMatch(/1 written vote counts won't show/);
    expect(all).toMatch(/scripted votes won't happen/);
  });

  it("doesn't warn where votes are on", () => {
    const definition = study({
      settings: settings({ platform: { style: "mixed", features: { votes: true } } }),
      posts: [{ ref: "1", body: "hello", actor: "ann", timeMs: 0, ups: 4 }],
    });
    expect(messages(definition).join("\n")).not.toMatch(/Votes are off/);
  });
});

describe("spaces", () => {
  const twoArms = {
    conditions: { assignment: { method: "uniform" }, arms: [{ key: "a" }, { key: "b" }] },
  };
  const on = { platform: { style: "mixed", features: { spaces: true } } };

  it("refuses a post in a space that doesn't exist, and a repeated key", () => {
    const definition = study({
      settings: settings(on),
      spaces: [
        { key: "x", name: "X" },
        { key: "x", name: "X again" },
      ],
      posts: [{ ref: "1", body: "hi", actor: "ann", timeMs: 0, space: "nope" }],
    });
    const all = messages(definition).join(" ");
    expect(all).toMatch(/"x" is listed more than once/);
    expect(all).toMatch(/space "nope", which doesn't exist/);
    expect(hasErrors(validateStudy(definition))).toBe(true);
  });

  it("warns when conditions see different spaces, without stopping anything", () => {
    const definition = study({
      settings: settings({ ...on, ...twoArms }),
      spaces: [{ key: "x", name: "X", conditions: ["a"] }],
    });
    expect(messages(definition).join(" ")).toMatch(/conditions see different spaces/);
    expect(hasErrors(validateStudy(definition))).toBe(false);
  });

  it("says nothing when every condition sees the same spaces", () => {
    const definition = study({
      settings: settings({ ...on, ...twoArms }),
      spaces: [{ key: "x", name: "X" }],
    });
    expect(messages(definition).join(" ")).not.toMatch(/different spaces/);
  });

  it("warns that spaces written for a condition with them off show in one feed", () => {
    const definition = study({ settings: settings(), spaces: [{ key: "x", name: "X" }] });
    expect(messages(definition).join(" ")).toMatch(/Spaces are off in "a"/);
  });

  it("warns when a post can't show because its space doesn't", () => {
    const definition = study({
      settings: settings({ ...on, ...twoArms }),
      spaces: [{ key: "x", name: "X", conditions: ["a"] }],
      posts: [{ ref: "1", body: "hi", actor: "ann", timeMs: 0, space: "x" }],
    });
    expect(messages(definition).join(" ")).toMatch(/won't show in b, because its space/);
  });

  it("warns that top only follows written scores where votes are off", () => {
    const definition = study({
      settings: settings({ feed: { ranker: "top" } }),
    });
    expect(messages(definition).join(" ")).toMatch(/top order is used in "a", but votes are off/);
  });

  it("says nothing about spaces for a study without them", () => {
    expect(messages(study({ settings: settings() })).join(" ")).not.toMatch(/[Ss]paces/);
  });
});

describe("forum features", () => {
  const forum = { platform: { style: "mixed", template: "forum" } };

  it("warns about posts with no title when titles are on", () => {
    expect(messages(study({ settings: settings(forum) }))).toContainEqual(
      expect.stringContaining('Titles are on in "a", but 1 posts'),
    );
    const titled = [{ ref: "1", title: "Yes", body: "", actor: "ann", timeMs: 0 }];
    expect(messages(study({ settings: settings(forum), posts: titled })).join()).not.toContain(
      "Titles",
    );
  });

  it("warns about what's written for what's off", () => {
    const written = messages(
      study({
        actors: [{ username: "ann", name: "Ann", karma: 5 }],
        posts: [{ ref: "1", title: "Yes", body: "hi", actor: "ann", timeMs: 0 }],
      }),
    );
    expect(written).toContainEqual(expect.stringContaining('Titles are off in "a"'));
    expect(written).toContainEqual(expect.stringContaining('Karma is off in "a"'));
  });

  it("takes only a real color for a community", () => {
    const colored = (accent: string) =>
      study({ spaces: [{ key: "x", name: "X", accent }] }).spaces[0]?.accent;
    expect(colored("#1d4ed8")).toBe("#1d4ed8");
    expect(() => colored("red;background:url(x)")).toThrow();
  });
});

describe("polls, flair, and crossposts", () => {
  const spaces = [
    { key: "x", name: "X", postFlair: [{ text: "News" }], userFlair: [{ text: "Chef" }] },
    { key: "y", name: "Y" },
  ];
  const poll = (...texts: string[]) => ({
    options: texts.map((text) => ({ text })),
  });
  const post = (fields: object) => ({ ref: "1", body: "b", actor: "ann", timeMs: 0, ...fields });
  const original = post({ ref: "o", space: "x" });

  it("needs a poll to have 2 to 6 options", () => {
    const parsed = (...texts: string[]) =>
      studyDefinitionSchema.safeParse({
        settings: settings(),
        actors: [],
        posts: [post({ poll: poll(...texts) })],
      }).success;
    expect(parsed("a")).toBe(false);
    expect(parsed("a", "b")).toBe(true);
    expect(parsed("a", "b", "c", "d", "e", "f", "g")).toBe(false);
  });

  it("refuses the same option twice", () => {
    expect(messages(study({ posts: [post({ poll: poll("Yes", "yes") })] })).join()).toContain(
      "same option twice",
    );
  });

  it("lets a post with only a poll or a crosspost have no text", () => {
    const definition = study({
      spaces,
      posts: [
        post({ body: "", poll: poll("a", "b") }),
        original,
        post({ ref: "2", body: "", space: "y", crosspostOf: "o" }),
      ],
    });
    expect(hasErrors(validateStudy(definition))).toBe(false);
  });

  it("checks flair against the space's list", () => {
    const issues = (fields: object) => messages(study({ spaces, posts: [post(fields)] })).join();
    expect(issues({ space: "x", flair: "Made up" })).toContain("doesn't offer");
    expect(issues({ flair: "News" })).toContain("isn't in one");
    expect(
      hasErrors(validateStudy(study({ spaces, posts: [post({ space: "x", flair: "News" })] }))),
    ).toBe(false);
  });

  it("checks people's flair against the space's list", () => {
    const issues = (spaceFlair: object) =>
      messages(study({ spaces, actors: [{ username: "ann", name: "Ann", spaceFlair }] })).join();
    expect(issues({ nowhere: "Chef" })).toContain("doesn't exist");
    expect(issues({ x: "Made up" })).toContain("doesn't offer");
  });

  it("won't require flair a space doesn't offer, and warns about scripted posts without it", () => {
    expect(
      messages(study({ spaces: [{ key: "x", name: "X", requirePostFlair: true }] })).join(),
    ).toContain("nobody could post there");
    const required = [{ ...spaces[0], requirePostFlair: true }];
    const definition = study({ spaces: required, posts: [post({ space: "x" })] });
    expect(hasErrors(validateStudy(definition))).toBe(false);
    expect(messages(definition).join()).toContain("has no flair");
  });

  it("refuses the same flair twice", () => {
    const twice = [{ key: "x", name: "X", postFlair: [{ text: "A" }, { text: "A" }] }];
    expect(messages(study({ spaces: twice })).join()).toContain("same post flair twice");
  });

  it("checks what a crosspost points at", () => {
    const issues = (posts: object[]) => messages(study({ spaces, posts })).join();
    expect(issues([post({ space: "y", crosspostOf: "gone" })])).toContain("doesn't exist");
    expect(issues([post({ space: "y", crosspostOf: "1" })])).toContain("of itself");
    expect(issues([original, post({ crosspostOf: "o" })])).toContain("has to be in a space");
    expect(issues([original, post({ space: "x", crosspostOf: "o" })])).toContain("already in");
    expect(
      issues([
        original,
        post({ ref: "2", space: "y", crosspostOf: "o" }),
        post({ ref: "3", space: "x", crosspostOf: "2" }),
      ]),
    ).toContain("is a crosspost too");
  });

  it("warns about a crosspost that shows before, or where, its original doesn't", () => {
    const issues = (fields: object, of: object = {}) =>
      messages(
        study({
          settings: settings({
            conditions: {
              assignment: { method: "uniform" },
              arms: [{ key: "a" }, { key: "b", feed: { ranker: "shuffle" } }],
            },
          }),
          spaces,
          posts: [
            { ...original, ...of },
            post({ ref: "2", space: "y", crosspostOf: "o", ...fields }),
          ],
        }),
      ).join();
    expect(issues({ timeMs: -5 })).toContain("appears before");
    expect(issues({}, { conditions: ["a"] })).toContain("isn't available in b");
  });

  it("warns when a feature's content won't show", () => {
    const off = settings({
      platform: { style: "mixed", features: { polls: false, flair: false, crossposting: false } },
    });
    const text = messages(
      study({
        settings: off,
        spaces,
        posts: [
          original,
          post({ ref: "2", space: "x", flair: "News", poll: poll("a", "b") }),
          post({ ref: "3", space: "y", crosspostOf: "o" }),
        ],
      }),
    ).join();
    expect(text).toContain("Polls are off");
    expect(text).toContain("Flair labels are off");
    expect(text).toContain("Crossposts are off");
  });

  it("warns when crossposting is on without what it needs", () => {
    const on = settings({
      platform: {
        style: "mixed",
        features: { crossposting: true, posting: false },
      },
    });
    expect(messages(study({ settings: on })).join()).toContain("it needs writing posts and spaces");
  });
});

describe("removals", () => {
  const removal = { on: "post", target: "1", actor: "ann", timeMs: 1000 };

  it("needs something that exists to remove, and someone to do it", () => {
    const found = messages(
      study({
        removals: [
          { ...removal, target: "nope" },
          { ...removal, actor: "nobody" },
          { ...removal, on: "comment" },
        ],
      }),
    );
    expect(found.some((text) => text.includes('post "nope" points at a post that isn'))).toBe(true);
    expect(found.some((text) => text.includes("nobody"))).toBe(true);
    expect(found.some((text) => text.includes("points at a comment"))).toBe(true);
  });

  it("warns about one set before what it removes appears", () => {
    expect(messages(study({ removals: [{ ...removal, timeMs: -1 }] }))).toContainEqual(
      expect.stringContaining("already be removed"),
    );
  });

  it("warns when the feature is off, as it is in Classic", () => {
    expect(messages(study({ removals: [removal] }))).toContainEqual(
      expect.stringContaining('Moderators removing things is off in "a"'),
    );
    expect(
      messages(
        study({
          reactions: [
            { on: "post", nth: 0, type: "remove", actor: "ann", afterMs: 0, body: "Why" },
          ],
        }),
      ),
    ).toContainEqual(expect.stringContaining('Moderators removing things is off in "a"'));
  });

  it("lets a removal reaction have a reason, and nothing else new have text", () => {
    const reaction = { on: "post", nth: 0, actor: "ann", afterMs: 0, body: "Text" };
    const found = validateStudy(
      study({
        settings: settings({ platform: { style: "mixed", template: "forum" } }),
        reactions: [{ ...reaction, type: "remove" }],
      }),
    );
    expect(hasErrors(found)).toBe(false);
    expect(hasErrors(validateStudy(study({ reactions: [{ ...reaction, type: "like" }] })))).toBe(
      true,
    );
  });
});

describe("warnings and the mod log", () => {
  const warn = { on: "post", nth: 0, type: "warn", actor: "ann", afterMs: 0 };
  const forum = settings({ platform: { style: "mixed", template: "forum" } });

  it("needs a warning to say something", () => {
    expect(hasErrors(validateStudy(study({ settings: forum, reactions: [warn] })))).toBe(true);
    expect(
      hasErrors(validateStudy(study({ settings: forum, reactions: [{ ...warn, body: "Hey" }] }))),
    ).toBe(false);
  });

  it("warns when warnings are off, as they are in Classic", () => {
    expect(messages(study({ reactions: [{ ...warn, body: "Hey" }] }))).toContainEqual(
      expect.stringContaining('Moderators warning people is off in "a"'),
    );
  });

  it("warns about a mod log with no removals to list", () => {
    const features = { modLog: true, removal: false };
    expect(
      messages(
        study({
          settings: settings({ platform: { style: "mixed", template: "forum", features } }),
        }),
      ),
    ).toContainEqual(expect.stringContaining("A mod log is on"));
  });
});

describe("answers to flags", () => {
  const forum = settings({ platform: { style: "mixed", template: "forum" } });
  const any = { action: "answer", actor: "ann", afterMs: 0, message: "No rule was broken" };

  it("needs an answer to say something, and a target to exist and have a kind", () => {
    const errors = (answer: object) =>
      hasErrors(validateStudy(study({ settings: forum, flagAnswers: [answer] })));
    expect(errors(any)).toBe(false);
    expect(errors({ ...any, message: undefined })).toBe(true);
    expect(errors({ ...any, target: "nope", on: "post" })).toBe(true);
    expect(errors({ ...any, target: "1" })).toBe(true);
    expect(errors({ ...any, target: "1", on: "post" })).toBe(false);
    expect(errors({ action: "remove", actor: "ann", afterMs: 0 })).toBe(false);
  });

  it("warns when it can't happen", () => {
    expect(messages(study({ flagAnswers: [any] }))).toContainEqual(
      expect.stringContaining("Answering flags needs flagging"),
    );
    const noRemoval = settings({
      platform: { style: "mixed", template: "forum", features: { removal: false } },
    });
    expect(
      messages(
        study({
          settings: noRemoval,
          flagAnswers: [{ action: "remove", actor: "ann", afterMs: 0 }],
        }),
      ),
    ).toContainEqual(expect.stringContaining("flags won't lead to removals"));
  });
});

describe("bans and answers to reports", () => {
  const forum = settings({ platform: { style: "mixed", template: "forum" } });
  const actors = [
    { username: "ann", name: "Ann" },
    { username: "sam", name: "Sam" },
  ];
  const ban = { user: "ann", actor: "sam", timeMs: 1000 };

  it("needs people and a space that exist", () => {
    const errors = (item: object) =>
      hasErrors(validateStudy(study({ settings: forum, actors, bans: [item] })));
    expect(errors(ban)).toBe(false);
    expect(errors({ ...ban, user: "nobody" })).toBe(true);
    expect(errors({ ...ban, actor: "nobody" })).toBe(true);
    expect(errors({ ...ban, space: "nope" })).toBe(true);
  });

  it("warns about what's written after a ban, and when it can't happen", () => {
    const found = messages(
      study({
        settings: forum,
        actors,
        bans: [ban],
        posts: [{ ref: "1", body: "hello", actor: "ann", timeMs: 2000 }],
      }),
    );
    expect(found).toContainEqual(expect.stringContaining("come after their ban"));
    expect(messages(study({ actors, bans: [ban] }))).toContainEqual(
      expect.stringContaining('Moderators banning people is off in "a"'),
    );
  });

  it("needs an answer to a report to say something", () => {
    const answer = { action: "answer", actor: "sam", afterMs: 0 };
    const errors = (item: object) =>
      hasErrors(validateStudy(study({ settings: forum, actors, reportAnswers: [item] })));
    expect(errors(answer)).toBe(true);
    expect(errors({ ...answer, message: "No" })).toBe(false);
    expect(errors({ action: "ban", actor: "sam", afterMs: 0 })).toBe(false);
    expect(errors({ ...answer, message: "No", user: "nobody" })).toBe(true);
  });
});

describe("automatic rules and answers to appeals", () => {
  const forum = settings({ platform: { style: "mixed", template: "forum" } });
  const rule = {
    ref: "r",
    on: "post",
    match: "word",
    action: "remove",
    actor: "ann",
    afterMs: 0,
  };
  const errors = (fields: object) =>
    hasErrors(validateStudy(study({ settings: forum, ...fields })));

  it("needs words, someone, and something to say when it speaks", () => {
    expect(errors({ autoRules: [rule] })).toBe(false);
    expect(errors({ autoRules: [{ ...rule, match: " | * " }] })).toBe(true);
    expect(errors({ autoRules: [{ ...rule, actor: "nobody" }] })).toBe(true);
    expect(errors({ autoRules: [{ ...rule, action: "confirm" }] })).toBe(true);
    expect(errors({ autoRules: [{ ...rule, action: "confirm", message: "Sure?" }] })).toBe(false);
    expect(errors({ autoRules: [{ ...rule, holdOutcome: "remove" }] })).toBe(true);
    expect(errors({ autoRules: [rule, rule] })).toBe(true);
  });

  it("warns when it can't happen", () => {
    expect(messages(study({ autoRules: [rule] }))).toContainEqual(
      expect.stringContaining('Automatic rules are off in "a"'),
    );
    expect(
      messages(
        study({
          appealAnswers: [{ action: "uphold", actor: "ann", afterMs: 0, message: "No" }],
        }),
      ),
    ).toContainEqual(expect.stringContaining('Appeals are off in "a"'));
  });

  it("needs a removal that stands to say something", () => {
    const answer = { action: "uphold", actor: "ann", afterMs: 0 };
    expect(errors({ appealAnswers: [answer] })).toBe(true);
    expect(errors({ appealAnswers: [{ ...answer, action: "restore" }] })).toBe(false);
  });
});

describe("reposts, quotes, and what short posts add", () => {
  const short = settings({ platform: { style: "text", template: "shortPosts" } });
  const post = { ref: "1", body: "hello", actor: "ann", timeMs: 0 };
  const errors = (posts: object[], extra: object = {}) =>
    hasErrors(validateStudy(study({ settings: short, posts, ...extra })));

  it("needs what it points at to exist, and can't be both or a circle", () => {
    expect(errors([post, { ref: "2", body: "", actor: "ann", timeMs: 1, repostOf: "1" }])).toBe(
      false,
    );
    expect(errors([post, { ref: "2", body: "", actor: "ann", timeMs: 1, repostOf: "nope" }])).toBe(
      true,
    );
    expect(errors([post, { ref: "2", body: "x", actor: "ann", timeMs: 1, quoteOf: "nope" }])).toBe(
      true,
    );
    expect(
      errors([post, { ref: "2", body: "x", actor: "ann", timeMs: 1, repostOf: "1", quoteOf: "1" }]),
    ).toBe(true);
    expect(
      errors([
        { ref: "a", body: "", actor: "ann", timeMs: 0, repostOf: "b" },
        { ref: "b", body: "", actor: "ann", timeMs: 0, repostOf: "a" },
      ]),
    ).toBe(true);
  });

  it("warns about what won't show, or appears too early", () => {
    const early = messages(
      study({
        settings: short,
        posts: [
          { ...post, timeMs: 100 },
          { ref: "2", body: "words", actor: "ann", timeMs: 1, repostOf: "1" },
        ],
      }),
    );
    expect(early).toContainEqual(expect.stringContaining("appears before"));
    expect(early).toContainEqual(expect.stringContaining("is a repost, so what it says"));
    const classic = messages(
      study({ posts: [post, { ref: "2", body: "x", actor: "ann", timeMs: 1, quoteOf: "1" }] }),
    );
    expect(classic).toContainEqual(expect.stringContaining('Quote posts are off in "a"'));
  });

  it("warns about what's longer than participants can write", () => {
    const limited = settings({
      platform: { style: "text", template: "shortPosts", maxPostLength: 3 },
    });
    expect(messages(study({ settings: limited, posts: [post] }))).toContainEqual(
      expect.stringContaining("longer than what participants can write (3)"),
    );
  });
});

describe("context notes, ads, and suggestions", () => {
  const short = settings({ platform: { style: "text", template: "shortPosts" } });
  const note = { ref: "n", post: "1", body: "Context", timeMs: 0 };

  it("needs a note to be on a post that exists, with its own ID", () => {
    const errors = (contextNotes: object[]) =>
      hasErrors(validateStudy(study({ settings: short, contextNotes })));
    expect(errors([note])).toBe(false);
    expect(errors([{ ...note, post: "nope" }])).toBe(true);
    expect(errors([note, note])).toBe(true);
  });

  it("warns when what's written won't show", () => {
    const found = messages(
      study({
        contextNotes: [note],
        actors: [{ username: "ann", name: "Ann", suggested: true }],
        posts: [{ ref: "1", body: "hi", actor: "ann", timeMs: 0, ad: "Sponsored" }],
      }),
    );
    expect(found).toContainEqual(expect.stringContaining('Ads are off in "a"'));
    expect(found).toContainEqual(expect.stringContaining('Context notes are off in "a"'));
    expect(found).toContainEqual(expect.stringContaining('Who to follow is off in "a"'));
  });
});

describe("stories and liked by", () => {
  const photo = settings({ platform: { style: "photo", template: "photo" } });
  const story = { ref: "s", actor: "ann", picture: "a.jpg", timeMs: 0 };
  const errors = (fields: object) =>
    hasErrors(validateStudy(study({ settings: photo, ...fields })));

  it("needs someone, a photo, and its own ID", () => {
    expect(errors({ stories: [story] })).toBe(false);
    expect(errors({ stories: [{ ...story, actor: "nobody" }] })).toBe(true);
    expect(errors({ stories: [{ ...story, picture: "" }] })).toBe(true);
    expect(errors({ stories: [story, story] })).toBe(true);
  });

  it("warns when stories are off, and checks who a post says liked it", () => {
    expect(messages(study({ stories: [story] }))).toContainEqual(
      expect.stringContaining('Stories are off in "a"'),
    );
    expect(
      errors({ posts: [{ ref: "1", body: "hi", actor: "ann", timeMs: 0, likedBy: "nobody" }] }),
    ).toBe(true);
  });

  it("checks who a post tags, and warns when places, tags, highlights, or close friends won't show", () => {
    const tagged = { ref: "1", body: "hi", actor: "ann", timeMs: 0, tagged: ["ann"] };
    expect(errors({ posts: [tagged] })).toBe(false);
    expect(errors({ posts: [{ ...tagged, tagged: ["ann", "nobody"] }] })).toBe(true);
    // {participant} is whoever takes part, so it isn't in the cast.
    expect(errors({ posts: [{ ...tagged, tagged: ["ann", "{participant}"] }] })).toBe(false);

    const forum = settings({ platform: { style: "text", template: "forum" } });
    const offThere = messages(study({ settings: forum, posts: [{ ...tagged, place: "Ithaca" }] }));
    expect(offThere).toContainEqual(expect.stringContaining('Places are off in "a"'));
    expect(offThere).toContainEqual(expect.stringContaining('Tagging people is off in "a"'));

    const noExtras = settings({
      platform: {
        style: "photo",
        template: "photo",
        features: { highlights: false, closeFriends: false },
      },
    });
    const storyWarnings = messages(
      study({
        settings: noExtras,
        stories: [{ ...story, highlight: "Trips", closeFriends: true }],
      }),
    );
    expect(storyWarnings).toContainEqual(expect.stringContaining('Highlights are off in "a"'));
    expect(storyWarnings).toContainEqual(expect.stringContaining('Close friends is off in "a"'));
    expect(
      messages(study({ settings: photo, stories: [{ ...story, highlight: "T" }] })),
    ).not.toContainEqual(expect.stringContaining("Highlights are off"));
  });

  it("only lets a story's reaction be a read or a like", () => {
    const reaction = { on: "story", nth: 0, actor: "ann", afterMs: 0 };
    expect(errors({ reactions: [{ ...reaction, type: "read" }] })).toBe(false);
    expect(errors({ reactions: [{ ...reaction, type: "reply", body: "Hi" }] })).toBe(true);
  });
});

describe("worlds made on request", () => {
  const consent = {
    settings: settings({
      worlds: { made: "on-request" },
      flow: [{ step: "consent", page: "consent" }, { step: "feed" }],
    }),
    actors: [{ username: "ann", name: "Ann", moderator: true }],
    pages: { consent: "Some people you meet will be other participants." },
  };

  it("lets a study say its worlds are made for it", () => {
    const definition = study(consent);
    expect(madeOnRequest(definition.settings)).toBe(true);
    expect(hasErrors(validateStudy(definition))).toBe(false);
    expect(messages(definition).filter((message) => message.includes("waitMinutes"))).toEqual([]);
  });

  it("isn't on for a study that fills worlds as people arrive, or has none", () => {
    expect(madeOnRequest(study().settings)).toBe(false);
    expect(
      madeOnRequest(
        study({ settings: settings({ worlds: { size: 4, waitMinutes: 5 } }) }).settings,
      ),
    ).toBe(false);
  });

  it("refuses made and size together", () => {
    const result = studyDefinitionSchema.safeParse({
      settings: settings({ worlds: { made: "on-request", size: 6, waitMinutes: 5 } }),
      actors: [],
      posts: [],
    });
    expect(result.success).toBe(false);
  });

  it("asks for the same consent wording as shared worlds", () => {
    expect(messages(study({ settings: settings({ worlds: { made: "on-request" } }) }))).toContain(
      "In shared worlds, participants meet other real people. Add a consent step that tells them so.",
    );
  });
});

describe("a beat limited to worlds with a value", () => {
  const beat = beatSchema.parse({
    id: "for-a",
    when: { time: "0:01" },
    world: { script: "a" },
    do: { action: "post", actor: "ann", text: "hi" },
  });

  it("is fine where worlds are made on request", () => {
    const definition = study({
      settings: settings({ worlds: { made: "on-request" } }),
      beats: [beat],
    });
    expect(definition.beats[0]?.world).toEqual({ script: "a" });
    expect(messages(definition).filter((message) => message.includes("for-a"))).toEqual([]);
  });

  it("gets a warning anywhere else, since no world there has values", () => {
    expect(messages(study({ beats: [beat] }))).toContain(
      'The beat "for-a" is limited to worlds with certain values, but only worlds made on request have values, so it never runs. Add worlds: { made: on-request } to study.yaml, or take "world" off the beat.',
    );
  });
});

describe("a live stream site", () => {
  it("is a kind of site a study can choose", () => {
    expect(TEMPLATES.liveStream.layout).toBe("live");
    expect(LAYOUT_THEMES.live).toBe("dark");
  });

  it("is one participant to a world for now", () => {
    const definition = study({
      settings: settings({
        platform: { style: "mixed", template: "liveStream" },
        worlds: { size: 4, waitMinutes: 5 },
      }),
    });
    expect(messages(definition)).toContain(
      "A live stream site is one participant to a world for now. Take out worlds.",
    );
    expect(hasErrors(validateStudy(definition))).toBe(true);
  });
});

describe("streams", () => {
  const live = (posts: unknown[], overrides: Record<string, unknown> = {}) =>
    study({
      settings: settings({ platform: { style: "mixed", template: "liveStream" }, ...overrides }),
      posts,
    });
  const stream = {
    ref: "s1",
    title: "Launch day",
    body: "",
    actor: "ann",
    timeMs: 0,
    video: "launch.mp4",
    videoDetails: { seconds: 600 },
    stream: { visit: 1, minutesIn: 2 },
  };

  it("is fine with a video, a title, and a visit", () => {
    expect(messages(live([stream])).filter((message) => /stream/i.test(message))).toEqual([]);
  });

  it("needs a video and a title", () => {
    const found = messages(live([{ ...stream, video: undefined, title: undefined }]));
    expect(found).toContain('Post "s1" is a stream, so it needs a video.');
    expect(found).toContain('Post "s1" is a stream, so it needs a title.');
  });

  it("can't start past its own end", () => {
    expect(messages(live([{ ...stream, stream: { visit: 1, minutesIn: 11 } }]))).toContain(
      'Post "s1" starts 11 minutes in, but its video is 10 minutes long, so it would be over before anyone arrived.',
    );
  });

  it("only belongs on a live stream site", () => {
    expect(messages(study({ posts: [stream] }))).toContain(
      'Post "s1" is a stream, which only a Live stream site plays. Take out its stream columns, or choose that kind of site.',
    );
  });

  it("warns when a live stream site has nothing on at the first visit", () => {
    expect(messages(live([{ ...stream, stream: { visit: 2 } }]))).toContain(
      "No stream is on at a participant's first visit, so every channel will be offline when they arrive. Give one streamVisit 1.",
    );
    expect(messages(live([stream])).join("\n")).not.toContain("first visit");
  });

  it("needs a video Truman holds, so it knows how long the stream is", () => {
    expect(
      messages(
        live([{ ...stream, video: "https://cdn.example.com/launch.mp4", videoDetails: undefined }]),
      ),
    ).toContain(
      'Post "s1" is a stream, so its video has to be a file in media/posts, not a link. Truman reads its length from the file to know when the stream ends.',
    );
  });

  it("warns when one channel has two streams on a visit, since only one shows at a time", () => {
    expect(messages(live([stream, { ...stream, ref: "s2", title: "Another" }]))).toContain(
      '"ann" has 2 streams on visit 1. A channel shows one at a time: the one that\'s live, or the next to start.',
    );
  });

  it("warns about a post that isn't a stream, which a live stream site never shows", () => {
    expect(
      messages(live([stream, { ref: "p9", body: "hello", actor: "ann", timeMs: 0 }])),
    ).toContain(
      'Post "p9" isn\'t a stream, and a Live stream site has no feed of posts, so nobody will see it.',
    );
  });
});

describe("how long away is a new visit", () => {
  it("isn't written into a study that doesn't say, so saving it again changes nothing", () => {
    expect(study().settings).not.toHaveProperty("visitGapMinutes");
    expect(study({ settings: settings({ visitGapMinutes: 5 }) }).settings.visitGapMinutes).toBe(5);
  });
});

describe("a stream's scripted chat", () => {
  const stream = {
    ref: "s1",
    title: "Launch day",
    body: "",
    actor: "ann",
    timeMs: 0,
    video: "launch.mp4",
    videoDetails: { seconds: 600 },
    stream: { visit: 1 },
  };
  const live = (chat: unknown[], posts: unknown[] = [stream]) =>
    study({
      settings: settings({ platform: { style: "mixed", template: "liveStream" } }),
      posts,
      chat,
    } as never);
  const line = { ref: "c1", stream: "s1", actor: "ann", seconds: 30, text: "hello" };

  it("is fine on a stream, from someone in the cast, within the video", () => {
    expect(messages(live([line])).filter((message) => /chat/i.test(message))).toEqual([]);
  });

  it("has to be on a post that's a stream, by someone in the cast", () => {
    const found = messages(
      live([
        { ...line, stream: "nope" },
        { ...line, ref: "c2", actor: "nobody" },
      ]),
    );
    expect(found).toContain('Chat line "c1" is on "nope", which isn\'t a stream in posts.csv.');
    expect(found.join("\n")).toContain('Chat line "c2"');
    expect(found.join("\n")).toContain("nobody");
  });

  it("can't be after the stream is over, or share an ID", () => {
    const found = messages(live([{ ...line, seconds: 601 }, line, line]));
    expect(found).toContain(
      'Chat line "c1" is 601 seconds into "s1", which is only 600 seconds long, so it would never show.',
    );
    expect(found).toContain('The chat line ID "c1" is used more than once.');
  });

  it("stops at 5,000 lines for one stream", () => {
    const many = Array.from({ length: 5001 }, (_, n) => ({
      ...line,
      ref: `c${n}`,
      seconds: n / 10,
    }));
    expect(messages(live(many))).toContain(
      'The stream "s1" has 5001 chat lines. A stream can have up to 5000.',
    );
  });

  it("only belongs on a live stream site", () => {
    expect(
      messages(study({ posts: [{ ...stream, stream: undefined }], chat: [line] } as never)),
    ).toContain(
      "chat.csv is a stream's chat, which only a Live stream site has. Take it out, or choose that kind of site.",
    );
  });
});

describe("beats in a stream's chat", () => {
  const stream = {
    ref: "s1",
    title: "Launch day",
    body: "",
    actor: "ann",
    timeMs: 0,
    video: "launch.mp4",
    videoDetails: { seconds: 600 },
    stream: { visit: 1 },
  };
  const say = { action: "comment", actor: "ann", on: "trigger", text: "hi" };
  const live = (when: object) =>
    study({
      settings: settings({ platform: { style: "mixed", template: "liveStream" } }),
      posts: [stream],
      beats: [beatSchema.parse({ id: "b1", when, do: say })],
    });

  it("reads a moment in a stream, and a participant's line in chat", () => {
    expect(
      beatSchema.parse({ id: "b1", when: { stream: "s1", seconds: 40 }, do: say }).when,
    ).toEqual({
      stream: "s1",
      seconds: 40,
    });
    expect(
      beatSchema.parse({ id: "b1", when: { participant: "chat", nth: 0, stream: "s1" }, do: say })
        .when,
    ).toEqual({ participant: "chat", nth: 0, stream: "s1" });
  });

  it("says what's missing or doesn't go together", () => {
    const problem = (when: object) =>
      beatSchema.safeParse({ id: "b1", when, do: say }).error?.issues.map(({ message }) => message);
    expect(problem({ stream: "s1" })).toContain(
      "A beat at a moment in a stream needs seconds: how far into the stream.",
    );
    expect(problem({ participant: "post", stream: "s1" })).toContain(
      "stream only goes with participant: chat.",
    );
    expect(problem({ time: "0:01", stream: "s1", seconds: 4 })).toContain(
      "Give exactly one of time, participant, beat, or stream.",
    );
    expect(problem({ participant: "chat", seconds: 5 })).toContain(
      "seconds only goes with participant: watch, or with stream.",
    );
  });

  it("is fine at a moment within a stream, or on a line in its chat", () => {
    for (const when of [
      { stream: "s1", seconds: 40 },
      { participant: "chat" },
      { participant: "chat", stream: "s1" },
    ]) {
      expect(messages(live(when)).filter((message) => message.includes("b1"))).toEqual([]);
    }
  });

  it("has to name a stream that's there, at a moment before it ends", () => {
    expect(messages(live({ stream: "nope", seconds: 5 }))).toContain(
      'The beat "b1" is set for a moment in "nope", which isn\'t a stream in posts.csv.',
    );
    expect(messages(live({ participant: "chat", stream: "nope" }))).toContain(
      'The beat "b1" waits for a line in the chat of "nope", which isn\'t a stream in posts.csv.',
    );
    expect(messages(live({ stream: "s1", seconds: 700 }))).toContain(
      'The beat "b1" is set for 700 seconds into "s1", which is only 600 seconds long, so it won\'t happen.',
    );
  });

  describe("moderation in chat", () => {
    const at = { stream: "s1", seconds: 40 };
    const line = {
      ref: "rude",
      stream: "s1",
      actor: "ann",
      seconds: 5,
      text: "rude",
      conditions: [],
    };
    const moderated = (action: object, extra: object = {}) =>
      study({
        settings: settings({ platform: { style: "mixed", template: "liveStream" } }),
        posts: [stream],
        chat: [line],
        beats: [beatSchema.parse({ id: "b1", when: at, do: action })],
        ...extra,
      });
    const about = (found: ReturnType<typeof study>) =>
      messages(found).filter((message) => message.includes("b1"));

    it("reads a timeout, a pin, and slow mode", () => {
      const parse = (action: object) => beatSchema.parse({ id: "b1", when: at, do: action }).do;
      expect(parse({ action: "timeout", actor: "ann", who: "participant", for: 60 })).toEqual({
        action: "timeout",
        actor: "ann",
        who: "participant",
        for: 60,
      });
      expect(parse({ action: "pin", actor: "ann", on: { post: "rude" }, for: 90 })).toMatchObject({
        action: "pin",
        for: 90,
      });
      expect(parse({ action: "slow", actor: "ann", on: "trigger", every: 10 })).toMatchObject({
        action: "slow",
        every: 10,
      });
    });

    it("refuses lengths that make no sense", () => {
      const ok = (action: object) =>
        beatSchema.safeParse({ id: "b1", when: at, do: action }).success;
      expect(ok({ action: "timeout", actor: "ann", who: "ann", for: 0 })).toBe(false);
      expect(ok({ action: "timeout", actor: "ann", who: "ann" })).toBe(false);
      expect(ok({ action: "slow", actor: "ann", on: "trigger", every: 601 })).toBe(false);
      expect(ok({ action: "slow", actor: "ann", on: "trigger", every: 0 })).toBe(true);
    });

    it("is fine on a live stream site, aimed at the right kind of thing", () => {
      for (const action of [
        { action: "timeout", actor: "ann", who: "participant", for: 60 },
        { action: "timeout", actor: "ann", who: "ann", for: 60 },
        { action: "pin", actor: "ann", on: { post: "rude" } },
        { action: "slow", actor: "ann", on: "trigger", every: 10 },
        { action: "slow", actor: "ann", on: { post: "s1" }, every: 10 },
      ]) {
        expect(about(moderated(action))).toEqual([]);
      }
    });

    it("says when someone timed out isn't in the cast", () => {
      expect(about(moderated({ action: "timeout", actor: "ann", who: "nobody", for: 60 }))).toEqual(
        [
          'The beat "b1" times out "nobody", who isn\'t in the list of actors. Use who: participant for the participant.',
        ],
      );
    });

    it("says when a pin isn't of a chat line, or slow mode isn't on a stream", () => {
      expect(about(moderated({ action: "pin", actor: "ann", on: { post: "s1" } }))).toEqual([
        'The beat "b1" pins "s1", which isn\'t a line in chat.csv. A pin is of a line in a stream\'s chat.',
      ]);
      expect(
        about(moderated({ action: "slow", actor: "ann", on: { post: "nope" }, every: 5 })),
      ).toEqual([
        'The beat "b1" sets slow mode on "nope", which isn\'t a stream in posts.csv or a line in chat.csv.',
      ]);
    });

    it("only belongs on a live stream site", () => {
      const elsewhere = study({
        beats: [
          beatSchema.parse({
            id: "b1",
            when: { time: "0:01" },
            do: { action: "timeout", actor: "ann", who: "participant", for: 60 },
          }),
        ],
      });
      expect(about(elsewhere)).toEqual([
        'The beat "b1" times someone out of chat, which only a Live stream site has.',
      ]);
    });
  });

  it("only makes sense on a live stream site", () => {
    const elsewhere = study({
      beats: [beatSchema.parse({ id: "b1", when: { participant: "chat" }, do: say })],
    });
    expect(messages(elsewhere)).toContain(
      "The beat \"b1\" waits for a line in a stream's chat, which only a Live stream site has, so it won't happen.",
    );
  });
});

describe("watched items and the scheduled door", () => {
  const made = { made: "on-request" };
  const item = (overrides: Record<string, unknown> = {}) => ({
    id: "v01",
    actor: "ann",
    body: "Something rude",
    ...overrides,
  });

  it("turns the door on only for worlds made on request", () => {
    expect(() =>
      study({ settings: settings({ worlds: { ...made, scheduled: true } }) }),
    ).not.toThrow();
    expect(
      studyDefinitionSchema.safeParse({
        settings: settings({ worlds: { size: 2, waitMinutes: 5, scheduled: true } }),
        actors: [],
        posts: [],
      }).success,
    ).toBe(false);
  });

  it("refuses an item twice, one by someone not in the cast, and one on a post that isn't there", () => {
    const worlds = { ...made, scheduled: true };
    expect(
      messages(study({ settings: settings({ worlds }), watched: [item(), item()] })),
    ).toContain('Two watched items are called "v01". Each needs its own id.');
    expect(
      messages(study({ settings: settings({ worlds }), watched: [item({ actor: "zed" })] })),
    ).toContain('Watched item "v01" is said by "zed", who isn\'t in the list of actors.');
    expect(
      messages(study({ settings: settings({ worlds }), watched: [item({ on: "9" })] })),
    ).toContain('Watched item "v01" is on post "9", which isn\'t in posts.csv.');
    expect(
      hasErrors(
        validateStudy(study({ settings: settings({ worlds }), watched: [item({ on: "1" })] })),
      ),
    ).toBe(false);
  });

  it("warns that watched items do nothing until the door is on", () => {
    expect(messages(study({ settings: settings({ worlds: made }), watched: [item()] }))).toContain(
      "watched.csv does nothing unless worlds has scheduled: true.",
    );
  });
});

describe("the civic door", () => {
  const parse = (worlds: Record<string, unknown>) =>
    studyDefinitionSchema.safeParse({ settings: settings({ worlds }), actors: [], posts: [] });

  it("turns on only for worlds made on request, with the page's name if the study gives one", () => {
    expect(parse({ made: "on-request", civic: true }).success).toBe(true);
    expect(parse({ made: "on-request", civic: true, communityPage: "Council" }).success).toBe(true);
    expect(parse({ size: 2, waitMinutes: 5, civic: true }).success).toBe(false);
  });

  it("refuses a page name that's empty or too long", () => {
    expect(parse({ made: "on-request", civic: true, communityPage: "" }).success).toBe(false);
    expect(parse({ made: "on-request", civic: true, communityPage: "x".repeat(31) }).success).toBe(
      false,
    );
  });

  it("calls the page Community unless the study names it", () => {
    const named = (worlds: Record<string, unknown>) =>
      communityPageName(study({ settings: settings({ worlds }) }).settings);
    expect(named({ made: "on-request", civic: true })).toBe("Community");
    expect(named({ made: "on-request", civic: true, communityPage: "Council" })).toBe("Council");
    expect(
      civicOn(study({ settings: settings({ worlds: { made: "on-request" } }) }).settings),
    ).toBe(false);
  });
});

describe("the settings debrief", () => {
  const redirect = { step: "exit", redirect: "https://example.edu/survey?id={externalId}" };
  const debriefError = (definition: StudyDefinition) =>
    validateStudy(definition).filter(
      ({ file, message }) => file === "study.yaml" && message.includes("debriefInSurvey"),
    );

  it("is an error on study.yaml when settings can change and nothing says they changed nothing", () => {
    const issues = debriefError(
      study({ settings: settings({ sitePages: true, flow: [{ step: "feed" }, redirect] }) }),
    );
    expect(issues).toEqual([
      {
        severity: "error",
        file: "study.yaml",
        message: expect.stringContaining("Add a page step after the feed"),
      },
    ]);
  });

  it("isn't, with somewhere for the debrief, or with debriefInSurvey, or without site pages", () => {
    const pages = { "pages/thanks.md": "Thanks." };
    const cases = [
      settings({ sitePages: true, flow: [{ step: "feed" }, { step: "exit" }] }),
      settings({
        sitePages: true,
        flow: [{ step: "feed" }, { step: "page", page: "pages/thanks.md" }, redirect],
      }),
      settings({ sitePages: true, flow: [{ step: "feed" }, redirect], debriefInSurvey: "Its end" }),
      settings({ flow: [{ step: "feed" }, redirect] }),
    ];
    for (const each of cases) {
      expect(debriefError(study({ settings: each, pages }))).toEqual([]);
    }
  });
});

describe("a preview page's items", () => {
  const withSitePages = settings({ sitePages: true, flow: [{ step: "feed" }, { step: "exit" }] });
  const own = (n: number) =>
    Array.from({ length: n }, (_, index) => ({
      page: "marketplace",
      ref: `m${index + 1}`,
      title: `Item ${index + 1}`,
      emoji: "🚲",
    }));
  const copies = defaultPreviewItems("marketplace").map((item, index) => ({
    ...item,
    page: "marketplace",
    ref: `default-${index + 1}`,
  }));
  const limit = (previewItems: object[]) =>
    validateStudy(study({ settings: withSitePages, previewItems })).filter(({ message }) =>
      message.includes("A preview page can have up to"),
    );

  it("can be up to 60 of the study's own, not counting unchanged copies of the defaults", () => {
    expect(limit([...own(60), ...copies])).toEqual([]);
  });

  it("past 60 is an error, about the page's items file", () => {
    expect(limit(own(61))).toEqual([
      {
        severity: "error",
        file: "site-pages/marketplace.csv",
        message: "The Marketplace page has 61 items. A preview page can have up to 60.",
      },
    ]);
  });
});

describe("an ad's why text", () => {
  const post = { ref: "p1", body: "hi", actor: "ann", timeMs: 0 };
  it("is 500 characters at most", () => {
    const parse = (adWhy: string) =>
      studyDefinitionSchema.safeParse({
        settings: settings(),
        actors: [{ username: "ann", name: "Ann" }],
        posts: [{ ...post, ad: "Sponsored", adWhy }],
      }).success;
    expect(parse("a".repeat(500))).toBe(true);
    expect(parse("a".repeat(501))).toBe(false);
  });

  it("is trimmed, so one that's only spaces is refused, on a post and a pre-roll", () => {
    const parsePost = (adWhy: string) =>
      studyDefinitionSchema.safeParse({
        settings: settings(),
        actors: [{ username: "ann", name: "Ann" }],
        posts: [{ ...post, ad: "Sponsored", adWhy }],
      });
    expect(parsePost("   ").success).toBe(false);
    expect(parsePost("  Because.  ").data?.posts[0]?.adWhy).toBe("Because.");
    const parsePreroll = (why: string) =>
      prerollAdSchema.safeParse({ id: "a", video: "ad.mp4", advertiser: "Acme", why });
    expect(parsePreroll(" \n ").success).toBe(false);
    expect(parsePreroll(" Because. ").data?.why).toBe("Because.");
    expect(parsePreroll(` ${"a".repeat(500)} `).success).toBe(true);
  });

  it("is an error on a post that isn't an ad, naming the post", () => {
    const found = validateStudy(study({ posts: [{ ...post, adWhy: "Because." }] }));
    expect(found).toContainEqual(
      expect.objectContaining({ severity: "error", message: expect.stringContaining('"p1"') }),
    );
    const fine = validateStudy(study({ posts: [{ ...post, ad: "Sponsored", adWhy: "Because." }] }));
    expect(fine.some((issue) => issue.message.includes("why"))).toBe(false);
  });
});
