import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { hasErrors } from "@truman3/core";
import { afterEach, describe, expect, it } from "vitest";
import { loadStudyFolder } from "./load.ts";

const YAML = `
schemaVersion: 1
slug: demo
title: Demo
site: { name: Demo }
length: { days: 2 }
entry: { idParam: PID, idLabel: Prolific ID, source: prolific }
conditions:
  assignment: { method: uniform }
  arms: [{ key: a }, { key: b, feed: { ranker: shuffle } }]
feed: { ranker: chronological, windowHours: 24 }
media: { baseUrl: "https://cdn.example.com/study/" }
flow: [{ step: feed }]
`;

const folders: string[] = [];

function folder(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), "truman-study-"));
  folders.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return dir;
}

const base = {
  "study.yaml": YAML,
  "actors.csv": "username,name\nann,Ann\n",
  "posts.csv": "id,body,actor,time,condition\n1,hello,ann,0:00,a|b\n",
};

const messagesFor = (files: Record<string, string>) =>
  loadStudyFolder(folder(files)).issues.map((issue) => {
    const place = [issue.file, issue.row].filter(Boolean).join(":");
    return `${place} ${issue.message}`;
  });

afterEach(() => {
  for (const dir of folders.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("loadStudyFolder", () => {
  it("reads a valid study", () => {
    const { definition, issues } = loadStudyFolder(folder(base));

    expect(issues).toEqual([]);
    expect(definition?.posts[0]).toMatchObject({
      ref: "1",
      body: "hello",
      actor: "ann",
      timeMs: 0,
      conditions: ["a", "b"],
      source: { file: "posts.csv", row: 2 },
    });
  });

  it("handles a byte-order mark and quoted cells with commas and line breaks, as Excel writes", () => {
    const { definition, issues } = loadStudyFolder(
      folder({
        ...base,
        "posts.csv": `﻿id,body,actor,time\n1,"hi, there\nfriend",ann,0:00\n2,two,ann,0:01\n`,
      }),
    );

    expect(issues.filter((issue) => issue.severity === "error")).toEqual([]);
    expect(definition?.posts[0]?.body).toBe("hi, there\nfriend");
    // A spreadsheet shows this as row 3, even though the quoted line break makes it line 4.
    expect(definition?.posts[1]?.source?.row).toBe(3);
  });

  it("tells you when study.yaml is missing", () => {
    expect(hasErrors(loadStudyFolder(folder({})).issues)).toBe(true);
  });

  it("points at a misspelled setting", () => {
    const messages = messagesFor({
      ...base,
      "study.yaml": YAML.replace("windowHours: 24", "windowHour: 24"),
    });
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("study.yaml");
    expect(messages[0]).toContain("windowHour");
  });

  it("reports a required file that's missing", () => {
    expect(messagesFor({ "study.yaml": YAML, "actors.csv": base["actors.csv"] })).toContain(
      "posts.csv This file is missing.",
    );
  });

  it("reports unknown and missing columns", () => {
    const messages = messagesFor({ ...base, "posts.csv": "id,bodyy,time\n1,hello,0:00\n" });

    expect(messages).toContain(
      `posts.csv There's a column called "bodyy", which isn't one this file can have.`,
    );
    expect(messages).toContain(`posts.csv The "actor" column is missing.`);
  });

  it("reports bad values with their spreadsheet row", () => {
    const messages = messagesFor({
      ...base,
      "actors.csv": "username,name,age\nann,Ann,old\n",
      "posts.csv": "id,body,actor,time\n1,hello,ann,noon\n",
    });

    expect(messages).toContain(`actors.csv:2 "old" in age isn't a whole number.`);
    expect(messages).toContain(
      `posts.csv:2 "noon" in time isn't a time. Use hours:minutes, like 2:05.`,
    );
  });

  it("runs the shared study rules, with a location", () => {
    expect(
      messagesFor({ ...base, "posts.csv": "id,body,actor,time\n1,hello,nobody,0:00\n" }),
    ).toContain(`posts.csv:2 Post "1" is by "nobody", who isn't in the list of actors.`);
  });

  it("reports images that aren't in the folder", () => {
    const local = YAML.replace(`media: { baseUrl: "https://cdn.example.com/study/" }\n`, "");
    const messages = messagesFor({
      ...base,
      "study.yaml": local,
      "posts.csv": "id,picture,actor,time\n1,gone.jpg,ann,0:00\n",
    });
    expect(messages).toContain(`posts.csv:2 The image "gone.jpg" isn't in media/posts.`);
  });

  it("doesn't look for images locally when they're hosted elsewhere", () => {
    const { issues } = loadStudyFolder(
      folder({ ...base, "posts.csv": "id,picture,actor,time,condition\n1,x.jpg,ann,0:00,a|b\n" }),
    );
    expect(issues).toEqual([]);
  });

  it("includes the text of pages in the flow, and reports missing ones", () => {
    const withPage = YAML.replace(
      "flow: [{ step: feed }]",
      "flow: [{ step: consent, page: pages/consent.md }, { step: feed }]",
    );
    const { definition } = loadStudyFolder(
      folder({ ...base, "study.yaml": withPage, "pages/consent.md": "# Hello" }),
    );
    expect(definition?.pages).toEqual({ "pages/consent.md": "# Hello" });

    expect(messagesFor({ ...base, "study.yaml": withPage })).toContain(
      ` The flow uses the page "pages/consent.md", which doesn't exist.`,
    );
  });
});

describe("spaces", () => {
  const SETTINGS = `
schemaVersion: 1
slug: demo
title: Demo
site: { name: Demo }
length: { days: 1 }
entry: { idParam: PID, idLabel: ID, source: test }
conditions: { assignment: { method: uniform }, arms: [{ key: a }] }
platform: { style: mixed, features: { spaces: true } }
media: { baseUrl: "https://cdn.example.com/m" }
flow: [{ step: feed }]
`;

  it("reads spaces.csv, a post's space, and who's a moderator", () => {
    const { definition, issues } = loadStudyFolder(
      folder({
        "study.yaml": SETTINGS,
        "actors.csv": "username,name,moderator\nann,Ann,yes\nben,Ben,no\n",
        "spaces.csv": "key,name,rules,startsJoined\ncooking,Cooking,Be kind,no\nnews,News,,\n",
        "posts.csv": "id,body,actor,space,time\np1,hi,ann,cooking,0:00\np2,yo,ben,,0:00\n",
      }),
    );
    expect(issues.filter(({ severity }) => severity === "error")).toEqual([]);
    expect(definition?.spaces[0]).toMatchObject({
      key: "cooking",
      rules: "Be kind",
      startsJoined: false,
    });
    expect(definition?.spaces[1]?.startsJoined).toBe(true);
    expect(definition?.spaces[0]?.members).toBeUndefined();
    expect(definition?.posts[0]?.space).toBe("cooking");
    expect(definition?.posts[1]).not.toHaveProperty("space");
    expect(definition?.actors[0]?.moderator).toBe(true);
    expect(definition?.actors[1]).not.toHaveProperty("moderator");
  });

  it("needs nothing new from a study without them", () => {
    const { definition, issues } = loadStudyFolder(
      folder({
        "study.yaml": SETTINGS,
        "actors.csv": "username,name\nann,Ann\n",
        "posts.csv": "id,body,actor,time\np1,hi,ann,0:00\n",
      }),
    );
    expect(issues.filter(({ severity }) => severity === "error")).toEqual([]);
    expect(definition?.spaces).toEqual([]);
  });

  it("refuses a value that isn't yes or no", () => {
    const { issues } = loadStudyFolder(
      folder({
        "study.yaml": SETTINGS,
        "actors.csv": "username,name,moderator\nann,Ann,maybe\n",
        "posts.csv": "id,body,actor,time\np1,hi,ann,0:00\n",
      }),
    );
    expect(issues.map(({ message }) => message).join(" ")).toMatch(/has to be yes or no/);
  });
});

describe("forum columns", () => {
  const files = {
    "study.yaml": YAML,
    "actors.csv": "username,name,karma\nann,Ann,1200\nben,Ben,-3\nkim,Kim,\n",
    "spaces.csv": "key,name,accent\nx,X,#1d4ed8\n",
    "posts.csv": "id,title,body,actor,space,time\n1,A title,text,ann,x,-1:00\n2,,more,ben,,-1:00\n",
  };

  it("reads titles, karma, and a community's color", () => {
    const { definition } = loadStudyFolder(folder(files));
    expect(definition?.posts[0]?.title).toBe("A title");
    expect(definition?.posts[1]).not.toHaveProperty("title");
    expect(definition?.actors.map(({ karma }) => karma)).toEqual([1200, -3, undefined]);
    expect(definition?.spaces[0]?.accent).toBe("#1d4ed8");
  });

  it("says so when karma isn't a number", () => {
    const { issues } = loadStudyFolder(
      folder({ ...files, "actors.csv": "username,name,karma\nann,Ann,lots\nben,Ben,\n" }),
    );
    expect(hasErrors(issues)).toBe(true);
    expect(issues.map(({ message }) => message).join()).toContain('"lots" in karma');
  });
});

describe("polls, flair, and crossposts", () => {
  const files = {
    "study.yaml": YAML,
    "actors.csv": "username,name,flair\nann,Ann,x=Chef|y=Novice\n",
    "spaces.csv":
      "key,name,postFlair,userFlair,requirePostFlair\nx,X,News=#1d4ed8|Question,Chef,yes\ny,Y,,Novice,\n",
    "posts.csv":
      "id,body,actor,space,poll,pollResultsFirst,flair,crosspostOf,time\n1,Text,ann,x,Yes=12|No,yes,News,,-1:00\n2,,ann,y,,,,1,-1:00\n",
  };

  it("reads them", () => {
    const { definition, issues } = loadStudyFolder(folder(files));
    expect(hasErrors(issues)).toBe(false);
    expect(definition?.posts[0]?.poll).toEqual({
      options: [
        { text: "Yes", votes: 12 },
        { text: "No", votes: 0 },
      ],
      resultsFirst: true,
    });
    expect(definition?.posts[0]?.flair).toBe("News");
    expect(definition?.posts[1]?.crosspostOf).toBe("1");
    expect(definition?.spaces[0]?.postFlair).toEqual([
      { text: "News", color: "#1d4ed8" },
      { text: "Question" },
    ]);
    expect(definition?.spaces[0]?.requirePostFlair).toBe(true);
    expect(definition?.actors[0]?.spaceFlair).toEqual({ x: "Chef", y: "Novice" });
  });

  it("says so when flair on a person isn't written properly", () => {
    const { issues } = loadStudyFolder(
      folder({ ...files, "actors.csv": "username,name,flair\nann,Ann,Chef\n" }),
    );
    expect(issues.map(({ message }) => message).join()).toContain("space=Label");
  });

  it("refuses a poll with one option", () => {
    const { issues } = loadStudyFolder(
      folder({
        ...files,
        "posts.csv": "id,body,actor,poll,time\n1,Text,ann,Yes,-1:00\n",
      }),
    );
    expect(hasErrors(issues)).toBe(true);
  });
});

describe("removals.csv", () => {
  it("reads who removes what, when, and why", () => {
    const dir = folder({
      ...base,
      "removals.csv": "on,target,actor,time,reason,condition\npost,1,ann,1:00,Rule 2,\n",
    });
    const { definition } = loadStudyFolder(dir);
    expect(definition?.removals).toEqual([
      expect.objectContaining({
        on: "post",
        target: "1",
        actor: "ann",
        timeMs: 3_600_000,
        reason: "Rule 2",
      }),
    ]);
  });

  it("is optional, and refuses a kind it doesn't know", () => {
    expect(loadStudyFolder(folder(base)).definition?.removals).toEqual([]);
    const { issues } = loadStudyFolder(
      folder({ ...base, "removals.csv": "on,target,actor,time\nspace,1,ann,1:00\n" }),
    );
    expect(issues.map(({ message }) => message).join()).toContain("has to be post or comment");
  });
});

describe("watched.csv", () => {
  it("reads the study's own watched items, with a title and a post to comment on if given", () => {
    const { definition } = loadStudyFolder(
      folder({
        ...base,
        "watched.csv":
          "id,actor,body,title,on\nv01,ann,Something rude,,1\nv02,ann,A rude post,Rude,\n",
      }),
    );
    expect(definition?.watched).toEqual([
      {
        id: "v01",
        actor: "ann",
        body: "Something rude",
        on: "1",
        source: { file: "watched.csv", row: 2 },
      },
      {
        id: "v02",
        actor: "ann",
        body: "A rude post",
        title: "Rude",
        source: { file: "watched.csv", row: 3 },
      },
    ]);
  });

  it("is optional", () => {
    expect(loadStudyFolder(folder(base)).definition?.watched).toEqual([]);
  });
});

describe("flag-answers.csv", () => {
  it("reads an answer to any flag, and one naming a post", () => {
    const dir = folder({
      ...base,
      "flag-answers.csv":
        "on,target,action,actor,after,message\npost,1,remove,ann,0:10,Why\n,,answer,ann,0:00,No\n",
    });
    expect(loadStudyFolder(dir).definition?.flagAnswers).toEqual([
      expect.objectContaining({ on: "post", target: "1", action: "remove", message: "Why" }),
      expect.objectContaining({ action: "answer", message: "No", afterMs: 0 }),
    ]);
  });

  it("refuses an action it doesn't know", () => {
    const { issues } = loadStudyFolder(
      folder({ ...base, "flag-answers.csv": "action,actor,after\nban,ann,0:00\n" }),
    );
    expect(issues.map(({ message }) => message).join()).toContain("has to be remove or answer");
  });
});

describe("bans.csv and report-answers.csv", () => {
  it("reads both", () => {
    const { definition } = loadStudyFolder(
      folder({
        ...base,
        "bans.csv": "user,actor,time,reason,space\nann,ann,1:00,Why,\n",
        "report-answers.csv":
          "user,action,actor,after,message\n,answer,ann,0:00,No\nann,ban,ann,0:00,\n",
      }),
    );
    expect(definition?.bans).toEqual([
      expect.objectContaining({ user: "ann", timeMs: 3_600_000, reason: "Why" }),
    ]);
    expect(definition?.reportAnswers).toEqual([
      expect.objectContaining({ action: "answer", message: "No" }),
      expect.objectContaining({ action: "ban", user: "ann" }),
    ]);
  });

  it("refuses an action it doesn't know", () => {
    const { issues } = loadStudyFolder(
      folder({ ...base, "report-answers.csv": "action,actor,after\nremove,ann,0:00\n" }),
    );
    expect(issues.map(({ message }) => message).join()).toContain("has to be answer or ban");
  });
});

describe("auto-rules.csv and appeal-answers.csv", () => {
  it("reads both", () => {
    const { definition } = loadStudyFolder(
      folder({
        ...base,
        "auto-rules.csv":
          "id,on,match,action,actor,after,message,holdOutcome\nr,both,a|b,hold,ann,0:10,,remove\n",
        "appeal-answers.csv": "action,actor,after,message\nuphold,ann,0:00,No\n",
      }),
    );
    expect(definition?.autoRules).toEqual([
      expect.objectContaining({ ref: "r", on: "both", match: "a|b", holdOutcome: "remove" }),
    ]);
    expect(definition?.appealAnswers).toEqual([
      expect.objectContaining({ action: "uphold", message: "No" }),
    ]);
  });

  it("refuses what it doesn't know", () => {
    const { issues } = loadStudyFolder(
      folder({
        ...base,
        "auto-rules.csv": "id,on,match,action,actor,after\nr,space,a,ban,ann,0:00\n",
        "appeal-answers.csv": "action,actor,after\nmaybe,ann,0:00\n",
      }),
    );
    const said = issues.map(({ message }) => message).join();
    expect(said).toContain("has to be post, comment, or both");
    expect(said).toContain("has to be uphold or restore");
  });
});

describe("what short posts add to study files", () => {
  it("reads who starts out followed, for everyone or by condition, and counts", () => {
    const { definition } = loadStudyFolder(
      folder({
        ...base,
        "actors.csv":
          "username,name,followers,following,startsFollowed,badge\nann,Ann,5,6,yes,Expert\nbob,Bob,,,a|b,\ncy,Cy,,,no,\n",
        "posts.csv":
          "id,body,actor,time,repostOf,quoteOf,reposts,quotes\n1,hi,ann,0:00,,,3,4\n2,,bob,0:10,1,,,\n3,yo,bob,0:20,,1,,\n",
      }),
    );
    expect(definition?.actors[0]).toMatchObject({
      followers: 5,
      following: 6,
      startsFollowed: true,
      badge: "Expert",
    });
    expect(definition?.actors[1]?.startsFollowed).toEqual(["a", "b"]);
    expect(definition?.actors[2]?.startsFollowed).toBeUndefined();
    expect(definition?.posts[0]).toMatchObject({ reposts: 3, quotes: 4 });
    expect(definition?.posts[1]?.repostOf).toBe("1");
    expect(definition?.posts[2]?.quoteOf).toBe("1");
  });
});

describe("what's added for short posts, part 2", () => {
  it("keeps an ad's why text, and an empty cell is no field", () => {
    const { definition } = loadStudyFolder(
      folder({
        ...base,
        "actors.csv": "username,name\nann,Ann\n",
        "posts.csv":
          "id,body,actor,time,ad,adWhy\n1,hi,ann,0:00,yes,Paid for by Zephyr.\n2,yo,ann,0:10,yes,\n",
      }),
    );
    expect(definition?.posts[0]?.adWhy).toBe("Paid for by Zephyr.");
    expect(definition?.posts[1]).not.toHaveProperty("adWhy");
  });

  it("reads notes, ads, views, and who's suggested", () => {
    const { definition } = loadStudyFolder(
      folder({
        ...base,
        "actors.csv": "username,name,suggested\nann,Ann,yes\n",
        "posts.csv": "id,body,actor,time,ad,views\n1,hi,ann,0:00,yes,50\n2,yo,ann,0:10,Promoted,\n",
        "context-notes.csv": "id,postID,body,time,helpful\nn,1,Context,1:00,4\n",
      }),
    );
    expect(definition?.actors[0]?.suggested).toBe(true);
    expect(definition?.posts[0]).toMatchObject({ ad: "Sponsored", views: 50 });
    expect(definition?.posts[1]?.ad).toBe("Promoted");
    expect(definition?.contextNotes).toEqual([
      expect.objectContaining({ ref: "n", post: "1", body: "Context", helpful: 4 }),
    ]);
  });
});

describe("stories.csv", () => {
  it("reads stories and who liked a post", () => {
    const { definition } = loadStudyFolder(
      folder({
        ...base,
        "posts.csv": "id,body,actor,time,likedBy\n1,hello,ann,0:00,ann\n",
        "stories.csv": "id,actor,picture,caption,time,lastsHours\ns,ann,a.jpg,Hi,1:00,2\n",
      }),
    );
    expect(definition?.stories).toEqual([
      expect.objectContaining({
        ref: "s",
        actor: "ann",
        picture: "a.jpg",
        caption: "Hi",
        lastsHours: 2,
      }),
    ]);
    expect(definition?.posts[0]?.likedBy).toBe("ann");
  });

  it("reads a banner for someone in the cast", () => {
    const { definition } = loadStudyFolder(
      folder({
        ...base,
        "actors.csv": "username,name,banner\nann,Ann,wide.png\nbob,Bob,\n",
        "posts.csv": "id,body,actor,time\n1,hello,ann,0:00\n",
      }),
    );
    expect(definition?.actors[0]?.banner).toBe("wide.png");
    expect(definition?.actors[1]?.banner).toBeUndefined();
  });

  it("reads places, who's tagged, highlights, and close friends", () => {
    const { definition } = loadStudyFolder(
      folder({
        ...base,
        "posts.csv":
          'id,body,actor,time,place,tagged\n1,hello,ann,0:00,"Ithaca, New York",ann | bob\n2,bye,ann,0:00,,\n',
        "stories.csv":
          "id,actor,picture,time,highlight,closeFriends\ns,ann,a.jpg,1:00,Trips,yes\nt,ann,b.jpg,1:00,,\n",
      }),
    );
    expect(definition?.posts[0]).toMatchObject({
      place: "Ithaca, New York",
      tagged: ["ann", "bob"],
    });
    expect(definition?.posts[1]?.place).toBeUndefined();
    expect(definition?.posts[1]?.tagged).toBeUndefined();
    expect(definition?.stories[0]).toMatchObject({ highlight: "Trips", closeFriends: true });
    expect(definition?.stories[1]?.highlight).toBeUndefined();
    expect(definition?.stories[1]?.closeFriends).toBeUndefined();
  });
});

describe("streams", () => {
  const files = (
    row: string,
    header = "id,title,body,actor,time,video,streamVisit,streamMinutesIn,streamViewersFrom,streamViewersTo,streamCategory",
  ) => ({
    "study.yaml": YAML,
    "actors.csv": "username,name\nann,Ann\n",
    "posts.csv": `${header}\n${row}\n`,
  });

  it("reads which visit a stream is on, where it starts, and its viewers", () => {
    const { definition } = loadStudyFolder(
      folder(files("1,Launch day,,ann,0:00,launch.mp4,2,12.5,900,1400,Just chatting")),
    );
    expect(definition?.posts[0]?.stream).toEqual({
      visit: 2,
      minutesIn: 12.5,
      viewersFrom: 900,
      viewersTo: 1400,
      category: "Just chatting",
    });
  });

  it("fills in what's left out, and leaves an ordinary post alone", () => {
    const { definition } = loadStudyFolder(
      folder({
        ...files("1,Launch day,,ann,0:00,launch.mp4,1,,,,"),
        "posts.csv":
          "id,title,body,actor,time,video,streamVisit\n1,Launch day,,ann,0:00,launch.mp4,1\n2,,hello,ann,0:00,,\n",
      }),
    );
    expect(definition?.posts[0]?.stream).toEqual({ visit: 1, minutesIn: 0, viewersFrom: 0 });
    expect(definition?.posts[1]).not.toHaveProperty("stream");
  });

  it("says so when a number isn't one, or a stream's other columns have no visit", () => {
    expect(messagesFor(files("1,T,,ann,0:00,launch.mp4,first,,,,")).join("\n")).toContain(
      "streamVisit",
    );
    expect(messagesFor(files("1,T,,ann,0:00,launch.mp4,,5,,,")).join("\n")).toContain(
      "streamVisit",
    );
  });
});

describe("chat.csv", () => {
  const files = (chat: string) => ({
    "study.yaml": YAML,
    "actors.csv": "username,name\nann,Ann\nben,Ben\n",
    "posts.csv":
      "id,title,body,actor,time,video,streamVisit\ns1,Launch day,,ann,0:00,launch.mp4,1\n",
    "chat.csv": chat,
  });

  it("reads who says what, how far into which stream, and for whom", () => {
    const { definition } = loadStudyFolder(
      folder(
        files(
          "id,stream,actor,seconds,text,condition\nhi,s1,ben,12.5,hello chat,a\n,s1,ann,1:05,welcome in,\n",
        ),
      ),
    );
    expect(definition?.chat).toMatchObject([
      {
        ref: "hi",
        stream: "s1",
        actor: "ben",
        seconds: 12.5,
        text: "hello chat",
        conditions: ["a"],
      },
      { stream: "s1", actor: "ann", seconds: 65, text: "welcome in", conditions: [] },
    ]);
    // A line without an ID still has a name of its own, from where it is in the sheet.
    expect(definition?.chat[1]?.ref).toBe("(row 3)");
  });

  it("reads when a moderator removes a line, if the sheet says", () => {
    const { definition, issues } = loadStudyFolder(
      folder(
        files(
          "id,stream,actor,seconds,text,removed_at\nrude,s1,ben,10,something rude,0:15\nfine,s1,ann,12,hello,\n",
        ),
      ),
    );
    expect(issues.filter(({ file }) => file === "chat.csv")).toEqual([]);
    expect(definition?.chat[0]).toMatchObject({ ref: "rude", seconds: 10, removedAt: 15 });
    expect(definition?.chat[1]).not.toHaveProperty("removedAt");
  });

  it("says when removed_at isn't a time, or is before the line is said", () => {
    const problems = (chat: string) =>
      loadStudyFolder(folder(files(chat))).issues.map(
        ({ file, row, message }) => `${file}:${row} ${message}`,
      );
    expect(
      problems("stream,actor,seconds,text,removed_at\ns1,ben,10,something rude,later\n"),
    ).toContain('chat.csv:2 "later" in removed_at isn\'t a time into the stream, like 90 or 1:30.');
    expect(
      problems("stream,actor,seconds,text,removed_at\ns1,ben,10,something rude,5\n"),
    ).toContain("chat.csv:2 removed_at is 5 seconds in, before the line is said at 10.");
  });

  it("is empty for a study without one", () => {
    expect(loadStudyFolder(folder(base)).definition?.chat).toEqual([]);
  });

  it("says so when the seconds aren't a time", () => {
    expect(
      messagesFor(files("stream,actor,seconds,text\ns1,ben,soon,hello\n")).join("\n"),
    ).toContain('chat.csv:2 "soon" in seconds isn\'t a time into the stream, like 90 or 1:30.');
  });
});

describe("site pages", () => {
  const withArms = YAML.replace(
    "arms: [{ key: a }, { key: b, feed: { ranker: shuffle } }]",
    "arms: [{ key: control }, { key: treatment, feed: { ranker: shuffle } }]",
  );
  const study = {
    ...base,
    // An exit that doesn't redirect, where the settings debrief goes.
    "study.yaml": `${withArms.replace("flow: [{ step: feed }]", "flow: [{ step: feed }, { step: exit }]")}sitePages: true\n`,
    "posts.csv": "id,body,actor,time,condition\n1,hello,ann,0:00,control|treatment\n",
  };

  it("reads every page in site-pages/, for everyone and for a condition", () => {
    const { definition, issues } = loadStudyFolder(
      folder({
        ...study,
        "site-pages/about.md": "---\ntitle: About us\n---\nWe make things.",
        "site-pages/about.treatment.md": "We make other things.",
      }),
    );

    expect(issues).toEqual([]);
    expect(definition?.pages).toEqual({
      "site-pages/about.md": "---\ntitle: About us\n---\nWe make things.",
      "site-pages/about.treatment.md": "We make other things.",
    });
  });

  it("a misspelled site page file is a warning", () => {
    const issues = loadStudyFolder(
      folder({
        ...study,
        "site-pages/abuot.md": "Hello",
        "site-pages/about.tretment.md": "Hello",
      }),
    ).issues;

    expect(issues).toHaveLength(2);
    expect(issues.every((issue) => issue.severity === "warning")).toBe(true);
    expect(issues.find((issue) => issue.file === "site-pages/abuot.md")?.message).toContain(
      "isn't a page this kind of site has",
    );
    expect(
      issues.find((issue) => issue.file === "site-pages/about.tretment.md")?.message,
    ).toContain(`"tretment" isn't a condition`);
  });

  it("doesn't warn about a page that something the study added opens", () => {
    const added = study["study.yaml"].replace(
      "flow: [{ step: feed }, { step: exit }]",
      "platform: { style: mixed, decor: { add: [{ label: Rewards, page: rewards }] } }\nflow: [{ step: feed }, { step: exit }]",
    );
    const { definition, issues } = loadStudyFolder(
      folder({ ...study, "study.yaml": added, "site-pages/rewards.md": "Points!" }),
    );

    expect(issues).toEqual([]);
    expect(definition?.pages["site-pages/rewards.md"]).toBe("Points!");
  });

  it("warns when something the study added opens a written page with a settings page's name", () => {
    const added = study["study.yaml"].replace(
      "flow: [{ step: feed }, { step: exit }]",
      "platform: { style: mixed, decor: { add: [{ label: Alerts, page: notifications }] } }\nflow: [{ step: feed }, { step: exit }]",
    );
    const issues = loadStudyFolder(
      folder({ ...study, "study.yaml": added, "site-pages/notifications.md": "Alerts!" }),
    ).issues;

    expect(issues).toEqual([
      {
        severity: "warning",
        file: "site-pages/notifications.md",
        message: expect.stringContaining(
          "is also a settings page of this kind of site. Participants see this written page instead",
        ),
      },
    ]);
  });

  it("warns when something the study added names a page with no file, since it won't be drawn", () => {
    const added = study["study.yaml"].replace(
      "flow: [{ step: feed }, { step: exit }]",
      "platform: { style: mixed, decor: { add: [{ label: Rewards, page: rewards }, { label: Story, page: about }] } }\nflow: [{ step: feed }, { step: exit }]",
    );
    const issues = loadStudyFolder(folder({ ...study, "study.yaml": added })).issues;

    // About has a default, so only Rewards is missing.
    expect(issues).toEqual([
      {
        severity: "warning",
        file: "study.yaml",
        message: expect.stringContaining('"Rewards" opens site-pages/rewards.md'),
      },
    ]);
  });

  it("warns when two things the study added have the same name, since only one can open a page", () => {
    const added = study["study.yaml"].replace(
      "flow: [{ step: feed }, { step: exit }]",
      "platform: { style: mixed, decor: { add: [{ label: Rewards, page: about }, { label: rewards, page: help }] } }\nflow: [{ step: feed }, { step: exit }]",
    );
    expect(loadStudyFolder(folder({ ...study, "study.yaml": added })).issues).toEqual([
      {
        severity: "warning",
        file: "study.yaml",
        message: expect.stringContaining('Two things in decor.add are called "rewards"'),
      },
    ]);
  });

  it("warns that the pages won't show when sitePages is off, or decor is off everywhere", () => {
    const off = {
      ...study,
      "study.yaml": study["study.yaml"].replace("sitePages: true", "sitePages: false"),
      "site-pages/about.md": "Hello",
    };
    expect(messagesFor(off)).toEqual([
      expect.stringContaining("won't show because sitePages isn't on"),
    ]);

    const noDecor = {
      ...study,
      "study.yaml": study["study.yaml"].replace(
        "flow: [{ step: feed }, { step: exit }]",
        "platform: { style: mixed, features: { decor: false } }\nflow: [{ step: feed }, { step: exit }]",
      ),
      "site-pages/about.md": "Hello",
    };
    expect(messagesFor(noDecor)).toEqual([
      expect.stringContaining("won't show because the decor feature is off in every condition"),
    ]);
  });

  it("warns that site.terms and site.privacy are shown instead of a written page", () => {
    const own = {
      ...study,
      "study.yaml": study["study.yaml"].replace(
        "site: { name: Demo }",
        "site: { name: Demo, terms: pages/terms.md, privacy: pages/privacy.md }",
      ),
      "pages/terms.md": "Ours",
      "pages/privacy.md": "Ours",
      "site-pages/terms.md": "Also ours",
      "site-pages/privacy.treatment.md": "Also ours",
    };
    expect(messagesFor(own)).toEqual([
      `site-pages/privacy.treatment.md Participants see pages/privacy.md, which site.privacy in study.yaml names, instead of this page.`,
      `site-pages/terms.md Participants see pages/terms.md, which site.terms in study.yaml names, instead of this page.`,
    ]);
  });

  it("warns that a page in a folder inside site-pages/ won't be read", () => {
    const { definition, issues } = loadStudyFolder(
      folder({ ...study, "site-pages/old/about.md": "Hello" }),
    );

    expect(issues).toEqual([
      expect.objectContaining({
        severity: "warning",
        file: "site-pages/old/about.md",
        message: expect.stringContaining("can't be in folders inside site-pages/"),
      }),
    ]);
    expect(definition?.pages).toEqual({});
  });

  it("says a page with no text after its front matter is an error, unless it hides the page", () => {
    const issues = loadStudyFolder(
      folder({
        ...study,
        "site-pages/help.md": "---\ntitle: Help\n---\n  \n",
        "site-pages/about.treatment.md": "---\nhide: true\n---\n",
      }),
    ).issues;

    expect(issues).toEqual([
      expect.objectContaining({ severity: "error", file: "site-pages/help.md" }),
    ]);
  });

  const notifications =
    "title: Notifications\ngroups:\n  - settings:\n      - key: likes\n        label: Likes\n        switch: true\n";

  it("reads settings pages in site-pages/, for everyone and for a condition", () => {
    const { definition, issues } = loadStudyFolder(
      folder({
        ...study,
        "site-pages/notifications.yaml": notifications,
        "site-pages/notifications.treatment.yaml": "hide: true\n",
      }),
    );

    expect(issues).toEqual([]);
    expect(definition?.pages).toEqual({
      "site-pages/notifications.yaml": notifications,
      "site-pages/notifications.treatment.yaml": "hide: true\n",
    });
  });

  it("says a settings page that doesn't read is an error, naming the file and line", () => {
    const issues = loadStudyFolder(
      folder({
        ...study,
        "site-pages/notifications.yaml":
          "title: Notifications\ngroups:\n  - settings:\n      - key: likes\n        label: Likes\n",
        "site-pages/display.yaml": "title: [Display\n",
      }),
    ).issues;

    expect(issues).toEqual([
      {
        severity: "error",
        file: "site-pages/display.yaml",
        message: expect.stringMatching(/^Line \d+/),
      },
      {
        severity: "error",
        file: "site-pages/notifications.yaml",
        message: expect.stringMatching(/^Line 4/),
      },
    ]);
  });

  it("warns about a settings page with no settings that isn't hidden", () => {
    const issues = loadStudyFolder(
      folder({
        ...study,
        "site-pages/notifications.yaml": "title: Notifications\n",
        "site-pages/display.yaml": "groups: []\n",
        // Hiding a page needs no settings.
        "site-pages/language.yaml": "hide: true\n",
      }),
    ).issues;

    expect(issues).toEqual(
      ["site-pages/display.yaml", "site-pages/notifications.yaml"].map((file) => ({
        severity: "warning",
        file,
        message: expect.stringContaining("This settings page has no settings"),
      })),
    );
  });

  it("a misspelled settings page file is a warning", () => {
    const issues = loadStudyFolder(
      folder({ ...study, "site-pages/notifcations.yaml": notifications }),
    ).issues;

    expect(issues).toEqual([
      {
        severity: "warning",
        file: "site-pages/notifcations.yaml",
        message: expect.stringContaining("isn't a settings page this kind of site has"),
      },
    ]);
  });

  it("knows the debrief's files, for everyone and for a condition", () => {
    const { definition, issues } = loadStudyFolder(
      folder({
        ...study,
        "site-pages/debrief.md": "Those settings were part of the study.",
        "site-pages/debrief.treatment.md": "Those settings on {site} were part of the study.",
      }),
    );

    expect(issues).toEqual([]);
    expect(definition?.pages["site-pages/debrief.md"]).toBe(
      "Those settings were part of the study.",
    );
  });

  it("says the debrief can't be hidden, only left to the survey", () => {
    expect(messagesFor({ ...study, "site-pages/debrief.md": "---\nhide: true\n---\n" })).toEqual([
      expect.stringContaining("site-pages/debrief.md The debrief can't be hidden"),
    ]);
  });

  describe("the settings debrief", () => {
    const flowOf = (flow: string, more = "") => ({
      ...study,
      "study.yaml": study["study.yaml"].replace(
        "flow: [{ step: feed }, { step: exit }]",
        `flow: ${flow}${more}`,
      ),
      "pages/consent.md": "Agree?",
      "pages/rules.md": "Be kind.",
    });
    const consentFeedRedirect =
      "[{ step: consent, page: pages/consent.md }, { step: feed }, { step: exit, redirect: 'https://example.edu/survey?id={externalId}' }]";

    it("a study with settings and no debrief can't be saved", () => {
      const { definition, issues } = loadStudyFolder(folder(flowOf(consentFeedRedirect)));

      expect(issues).toEqual([
        {
          severity: "error",
          file: "study.yaml",
          message: expect.stringContaining("Add a page step after the feed"),
        },
      ]);
      expect(issues[0]?.message).toContain("debriefInSurvey");
      expect(hasErrors(issues)).toBe(true);
      expect(definition).toBeDefined();

      const inSurvey = flowOf(consentFeedRedirect, '\ndebriefInSurvey: "Qualtrics, last page"');
      expect(loadStudyFolder(folder(inSurvey)).issues).toEqual([]);

      const exitWithMessage = flowOf(
        "[{ step: consent, page: pages/consent.md }, { step: feed }, { step: exit }]",
      );
      expect(loadStudyFolder(folder(exitWithMessage)).issues).toEqual([]);

      const pageAfterFeed = flowOf(
        "[{ step: feed }, { step: page, page: pages/rules.md }, { step: exit, redirect: 'https://example.edu/survey?id={externalId}' }]",
      );
      expect(loadStudyFolder(folder(pageAfterFeed)).issues).toEqual([]);
    });

    it("a page before the feed doesn't count as a debrief", () => {
      const before = flowOf(
        "[{ step: consent, page: pages/consent.md }, { step: page, page: pages/rules.md }, { step: feed }, { step: exit, redirect: 'https://example.edu/survey?id={externalId}' }]",
      );
      expect(messagesFor(before)).toEqual([
        expect.stringContaining("study.yaml Participants can change settings"),
      ]);
    });

    it("isn't needed when no condition has a setting to change", () => {
      const hidden = {
        ...flowOf(consentFeedRedirect),
        "site-pages/notifications.yaml": "hide: true\n",
        "site-pages/display.yaml": "hide: true\n",
        "site-pages/language.yaml": "hide: true\n",
        "site-pages/audience.yaml": "hide: true\n",
        "site-pages/activity.yaml": "hide: true\n",
      };
      expect(messagesFor(hidden)).toEqual([]);
    });
  });
});

describe("preview pages", () => {
  const withArms = YAML.replace(
    "arms: [{ key: a }, { key: b, feed: { ranker: shuffle } }]",
    "arms: [{ key: control }, { key: treatment, feed: { ranker: shuffle } }]",
  ).replace('media: { baseUrl: "https://cdn.example.com/study/" }\n', "");
  const study = {
    ...base,
    "study.yaml": `${withArms.replace("flow: [{ step: feed }]", "flow: [{ step: feed }, { step: exit }]")}sitePages: true\n`,
    "posts.csv": "id,body,actor,time,condition\n1,hello,ann,0:00,control|treatment\n",
  };
  const HEADER = "id,title,subtitle,badge,picture,emoji,detail,actor,condition\n";

  it("reads site-pages/marketplace.csv into previewItems", () => {
    const { definition, issues } = loadStudyFolder(
      folder({
        ...study,
        "site-pages/marketplace.csv": `${HEADER}m1,Blue bike,Lightly used,$40,bike.jpg,,"Rides well.",ann,\nm2,Desk lamp,,$12,,💡,Works fine.,,treatment\n`,
        "media/site-pages/bike.jpg": "jpg",
      }),
    );

    expect(issues).toEqual([]);
    expect(definition?.previewItems).toEqual([
      {
        page: "marketplace",
        ref: "m1",
        title: "Blue bike",
        subtitle: "Lightly used",
        badge: "$40",
        picture: "bike.jpg",
        emoji: null,
        detail: "Rides well.",
        actor: "ann",
        conditions: [],
        source: { file: "site-pages/marketplace.csv", row: 2 },
      },
      {
        page: "marketplace",
        ref: "m2",
        title: "Desk lamp",
        subtitle: null,
        badge: "$12",
        picture: null,
        emoji: "💡",
        detail: "Works fine.",
        actor: null,
        conditions: ["treatment"],
        source: { file: "site-pages/marketplace.csv", row: 3 },
      },
    ]);
  });

  it("an item's missing picture is an error", () => {
    expect(
      messagesFor({
        ...study,
        "site-pages/marketplace.csv": `${HEADER}m1,Blue bike,,,bike.jpg,,,,\n`,
      }),
    ).toEqual(['site-pages/marketplace.csv:2 The image "bike.jpg" isn\'t in media/site-pages.']);
  });

  it("an unknown actor is an error, and so is an id used twice on a page", () => {
    const messages = messagesFor({
      ...study,
      "site-pages/marketplace.csv": `${HEADER}m1,Bike,,,,🚲,,zed,\nm1,Lamp,,,,💡,,,\n`,
    });
    expect(messages).toContain(
      'site-pages/marketplace.csv:2 The Marketplace item "m1" is by "zed", who isn\'t in the list of actors.',
    );
    expect(messages).toContain(
      'site-pages/marketplace.csv:3 The Marketplace item "m1" has the same id as another item on its page.',
    );
  });

  it("a condition that isn't in the study is a warning", () => {
    const { issues } = loadStudyFolder(
      folder({
        ...study,
        "site-pages/marketplace.csv": `${HEADER}m1,Bike,,,,🚲,,,treatmnet\n`,
      }),
    );
    expect(issues).toEqual([
      {
        severity: "warning",
        file: "site-pages/marketplace.csv",
        row: 2,
        message: expect.stringContaining('"treatmnet" isn\'t a condition in this study'),
      },
    ]);
  });

  it("an item with neither a picture nor an emoji is a warning", () => {
    const { issues } = loadStudyFolder(
      folder({ ...study, "site-pages/marketplace.csv": `${HEADER}m1,Bike,,,,,,,\n` }),
    );
    expect(issues).toEqual([
      {
        severity: "warning",
        file: "site-pages/marketplace.csv",
        row: 2,
        message: expect.stringContaining("no picture or emoji"),
      },
    ]);
  });

  it("a .csv for a key that isn't a preview page of this kind of site is a warning", () => {
    const { definition, issues } = loadStudyFolder(
      folder({ ...study, "site-pages/reels.csv": `${HEADER}r1,Clip,,,,🎬,,,\n` }),
    );
    expect(issues).toEqual([
      {
        severity: "warning",
        file: "site-pages/reels.csv",
        message: expect.stringContaining('"reels" isn\'t a preview page this kind of site has'),
      },
    ]);
    expect(definition?.previewItems).toHaveLength(1);

    expect(
      messagesFor({ ...study, "site-pages/marketplce.csv": `${HEADER}m1,Bike,,,,🚲,,,\n` }),
    ).toEqual([
      expect.stringContaining('site-pages/marketplce.csv "marketplce" isn\'t a preview page'),
    ]);
  });

  it("checks the limits on a row", () => {
    const messages = messagesFor({
      ...study,
      "site-pages/marketplace.csv": `${HEADER}m1,${"x".repeat(81)},,,,🚲,,,\n`,
    });
    expect(messages.join("\n")).toContain("site-pages/marketplace.csv:2");
    // An emoji is as long as the builder takes, too.
    expect(
      messagesFor({
        ...study,
        "site-pages/marketplace.csv": `${HEADER}m1,Bike,,,,${"x".repeat(33)},,,\n`,
      }),
    ).toContain("site-pages/marketplace.csv:2 emoji can be up to 32 characters.");
  });

  it("reads a preview page's .yaml with its own schema", () => {
    const { definition, issues } = loadStudyFolder(
      folder({
        ...study,
        "site-pages/marketplace.yaml":
          "title: Swap shop\nbanner: null\nactions: [Ask]\nnotice: Not yet.\n",
        "site-pages/events.treatment.yaml": "hide: true\n",
      }),
    );
    expect(issues).toEqual([]);
    expect(definition?.pages["site-pages/marketplace.yaml"]).toContain("Swap shop");

    expect(
      messagesFor({ ...study, "site-pages/marketplace.yaml": "title: Shop\nactions: []\n" }),
    ).toEqual([expect.stringMatching(/^site-pages\/marketplace\.yaml Line 2 \(actions\)/)]);
  });
});
