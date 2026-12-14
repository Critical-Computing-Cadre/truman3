import { LineCounter, parseDocument, stringify } from "yaml";
import { z } from "zod";
import type { LayoutKey } from "./features/templates.ts";
import { fillSiteName, readSitePageFile, sitePageFile } from "./site-pages.ts";
import { keySchema, type StudySettings } from "./study/definition.ts";
import { featuresFor, layoutFor } from "./study/platform.ts";

/**
 * Settings site pages: the pages a site's settings page opens, such as Notifications or Display,
 * with switches and choices. A participant's choices are remembered and recorded, and change
 * nothing else on the site. A page is a YAML file in the study's `site-pages/` folder, beside the
 * written pages in site-pages.ts, and shares their keys: no settings key is a written one.
 */
export const SETTINGS_PAGE_KEYS = [
  "audience",
  "activity",
  "notifications",
  "display",
  "language",
  "account",
  "privacy-safety",
  "account-privacy",
  "close-friends",
  "hidden-words",
  "feed-preferences",
  "chat-settings",
  "playback",
] as const;

export type SettingsPageKey = (typeof SETTINGS_PAGE_KEYS)[number];

/**
 * Whether a key is a settings page's. A `.yaml` file in `site-pages/` is a settings page only when
 * it is: a preview page (preview-pages.ts) is a `.yaml` file too, with its own keys and schema.
 */
export function isSettingsPageKey(key: string): key is SettingsPageKey {
  return (SETTINGS_PAGE_KEYS as readonly string[]).includes(key);
}

export type Setting = { key: string; label: string; hint: string | null } & (
  | { kind: "switch"; default: boolean }
  | { kind: "choice"; options: string[]; default: string }
);

export type SettingsPage = {
  title: string | null;
  hide: boolean;
  groups: { title: string | null; settings: Setting[] }[];
};

export interface SettingsLayout {
  /** What the settings page is called on this kind of site. */
  title: string;
  /** Its sections, in order. A section with no heading is drawn without one. */
  sections: { heading: string | null; pages: SettingsPageKey[] }[];
}

/** How each kind of site lays out its settings page, under the lines that open real pages. */
export const SETTINGS_LAYOUT: Record<LayoutKey, SettingsLayout> = {
  classic: {
    title: "Settings & privacy",
    sections: [
      { heading: "Audience and visibility", pages: ["audience"] },
      { heading: "Your activity", pages: ["activity"] },
      { heading: "Notifications", pages: ["notifications"] },
      { heading: "Preferences", pages: ["display", "language"] },
    ],
  },
  "short-posts": {
    title: "Settings",
    sections: [{ heading: null, pages: ["account", "privacy-safety", "notifications", "display"] }],
  },
  photo: {
    title: "Settings and activity",
    sections: [
      { heading: "Who can see your content", pages: ["account-privacy", "close-friends"] },
      { heading: "How others can interact with you", pages: ["hidden-words"] },
      { heading: "How you use {site}", pages: ["notifications"] },
    ],
  },
  forum: {
    title: "Settings",
    sections: [
      { heading: "Account", pages: ["account"] },
      { heading: "Preferences", pages: ["feed-preferences", "notifications"] },
      { heading: "Privacy", pages: ["privacy-safety"] },
    ],
  },
  live: {
    title: "Settings",
    sections: [
      { heading: null, pages: ["account", "notifications", "privacy-safety", "chat-settings"] },
    ],
  },
  "short-video": {
    title: "Settings and privacy",
    sections: [
      { heading: "Account", pages: ["account", "account-privacy"] },
      { heading: "Content and display", pages: ["notifications", "feed-preferences", "display"] },
    ],
  },
  video: {
    title: "Settings",
    sections: [
      { heading: null, pages: ["account", "notifications", "playback", "privacy-safety"] },
    ],
  },
};

/** Every settings page this kind of site has, in the order its settings page lists them. */
export function settingsPagesFor(layout: LayoutKey): SettingsPageKey[] {
  return SETTINGS_LAYOUT[layout].sections.flatMap(({ pages }) => pages);
}

/** Where a settings page's file is, in the study's folder: one for everyone, or one for a condition. */
export function settingsPageFile(key: string, condition?: string): string {
  return condition ? `site-pages/${key}.${condition}.yaml` : `site-pages/${key}.yaml`;
}

const MAX_GROUPS = 10;
const MAX_SETTINGS = 20;

/** One setting as a file has it: exactly one of `switch` and `choice`. */
const settingFileSchema = z
  .strictObject({
    key: keySchema,
    label: z.string().trim().min(1).max(80),
    hint: z.string().trim().min(1).max(160).optional(),
    /** A switch, which starts on or off. */
    switch: z.boolean().optional(),
    /** A choice between these. */
    choice: z.array(z.string().trim().min(1).max(60)).min(2).max(8).optional(),
    /** Which choice it starts on. The first one otherwise. */
    default: z.string().optional(),
  })
  .superRefine((setting, context) => {
    if ((setting.switch === undefined) === (setting.choice === undefined)) {
      context.addIssue({
        code: "custom",
        message: "A setting needs exactly one of switch and choice.",
      });
      return;
    }
    if (setting.switch !== undefined && setting.default !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["default"],
        message: "A switch starts where switch says, so it has no default.",
      });
    }
    if (setting.choice && new Set(setting.choice).size !== setting.choice.length) {
      context.addIssue({
        code: "custom",
        path: ["choice"],
        message: "Each choice can be listed only once.",
      });
    }
    if (
      setting.choice &&
      setting.default !== undefined &&
      !setting.choice.includes(setting.default)
    ) {
      context.addIssue({
        code: "custom",
        path: ["default"],
        message: `The default has to be one of the choices: ${setting.choice.join(", ")}.`,
      });
    }
  })
  .transform((setting): Setting => {
    const common = { key: setting.key, label: setting.label, hint: setting.hint ?? null };
    if (setting.choice) {
      const options = setting.choice;
      return { ...common, kind: "choice", options, default: setting.default ?? options[0] ?? "" };
    }
    return { ...common, kind: "switch", default: setting.switch ?? false };
  });

/** A settings page file: an optional title, `hide`, and groups of settings. */
export const settingsPageSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(80).optional(),
    hide: z.boolean().optional(),
    groups: z
      .array(
        z.strictObject({
          title: z.string().trim().min(1).max(80).optional(),
          settings: z.array(settingFileSchema).min(1).max(MAX_SETTINGS),
        }),
      )
      .max(MAX_GROUPS)
      .optional(),
  })
  .superRefine((page, context) => {
    // A participant's choice is kept by its setting's key, so a key is used once on a page.
    const seen = new Set<string>();
    for (const [g, group] of (page.groups ?? []).entries()) {
      for (const [s, setting] of group.settings.entries()) {
        if (seen.has(setting.key)) {
          context.addIssue({
            code: "custom",
            path: ["groups", g, "settings", s, "key"],
            message: `"${setting.key}" is already a setting on this page. Each needs its own key.`,
          });
        }
        seen.add(setting.key);
      }
    }
  })
  .transform(
    (page): SettingsPage => ({
      title: page.title ?? null,
      hide: page.hide ?? false,
      groups: (page.groups ?? []).map((group) => ({
        title: group.title ?? null,
        settings: group.settings,
      })),
    }),
  );

/**
 * Reads a settings page file, or says what's wrong with it and on which line. A file with only
 * `hide: true` is a hidden page.
 */
export function readSettingsPageFile(file: string): { page: SettingsPage } | { error: string } {
  const lineCounter = new LineCounter();
  const doc = parseDocument(file, { lineCounter, prettyErrors: false });
  const yamlError = doc.errors[0];
  if (yamlError) {
    const { line } = lineCounter.linePos(yamlError.pos[0]);
    return { error: `Line ${line}: ${yamlError.message}` };
  }
  const result = settingsPageSchema.safeParse(doc.toJS() ?? {});
  if (result.success) return { page: result.data };

  const issue = result.error.issues[0];
  if (!issue) return { error: "This isn't a settings page." };
  // The line of the deepest part of the path the file has.
  const path = issue.path.map((part) => (typeof part === "symbol" ? String(part) : part));
  let line: number | null = null;
  for (let depth = path.length; depth >= 0 && line === null; depth -= 1) {
    const node = doc.getIn(path.slice(0, depth), true);
    if (node && typeof node === "object" && "range" in node && Array.isArray(node.range)) {
      line = lineCounter.linePos(node.range[0]).line;
    }
  }
  const where = path.length > 0 ? ` (${path.join(".")})` : "";
  return { error: `${line === null ? "" : `Line ${line}`}${where}: ${issue.message}`.trim() };
}

/** The file for a settings page, the reverse of `readSettingsPageFile`. */
export function writeSettingsPageFile(page: SettingsPage): string {
  const file: Record<string, unknown> = {};
  if (page.title !== null) file.title = page.title;
  if (page.hide) file.hide = true;
  if (page.groups.length > 0 || !page.hide) {
    file.groups = page.groups.map((group) => ({
      ...(group.title === null ? {} : { title: group.title }),
      settings: group.settings.map((setting) => ({
        key: setting.key,
        label: setting.label,
        ...(setting.hint === null ? {} : { hint: setting.hint }),
        ...(setting.kind === "switch"
          ? { switch: setting.default }
          : { choice: setting.options, default: setting.default }),
      })),
    }));
  }
  return stringify(file);
}

/** Whether a value is one a participant can choose for a setting. */
export function settingValueValid(setting: Setting, value: unknown): value is boolean | string {
  if (setting.kind === "switch") return typeof value === "boolean";
  return typeof value === "string" && setting.options.includes(value);
}

// The default pages. Each is generic and plainly made up, with the switches and choices that kind
// of site's page has. None says anything about what happens to what people do on the site.

const on = (key: string, label: string, hint?: string): Setting => ({
  key,
  label,
  hint: hint ?? null,
  kind: "switch",
  default: true,
});

const off = (key: string, label: string, hint?: string): Setting => ({
  key,
  label,
  hint: hint ?? null,
  kind: "switch",
  default: false,
});

const choose = (
  key: string,
  label: string,
  options: string[],
  start?: string,
  hint?: string,
): Setting => ({
  key,
  label,
  hint: hint ?? null,
  kind: "choice",
  options,
  default: start ?? options[0] ?? "",
});

const page = (title: string, groups: [string | null, Setting[]][]): SettingsPage => ({
  title,
  hide: false,
  groups: groups.map(([groupTitle, settings]) => ({ title: groupTitle, settings })),
});

const quietMode = off("quiet-mode", "Quiet mode", "Pause notifications for a while");

/** Notifications, which every kind of site has, worded for each. */
const NOTIFICATIONS: Record<LayoutKey, SettingsPage> = {
  classic: page("Notifications", [
    [
      "What you hear about",
      [
        on("comments", "Comments", "When someone comments on your post"),
        on("tags", "Tags", "When a friend tags you in a post"),
        on("friend-requests", "Friend requests"),
        on("birthdays", "Birthdays", "When it's a friend's birthday"),
        off("group-posts", "Posts in your groups"),
      ],
    ],
    [
      "How you hear about it",
      [on("push", "Push notifications"), on("sounds", "Sounds"), quietMode],
    ],
  ]),
  "short-posts": page("Notifications", [
    [
      null,
      [
        on("likes", "Likes", "When someone likes your post"),
        on("reposts", "Reposts", "When someone reposts your post"),
        on("replies", "Replies"),
        on("mentions", "Mentions", "When someone mentions you"),
        on("new-followers", "New followers"),
        choose("from", "Get notifications from", ["Everyone", "People you follow"]),
      ],
    ],
    ["Quiet", [quietMode]],
  ]),
  photo: page("Notifications", [
    [
      "Posts and stories",
      [
        on("likes", "Likes"),
        on("comments", "Comments"),
        on("story-mentions", "Mentions in stories"),
        off("first-posts", "First posts", "When someone you follow posts for the first time"),
      ],
    ],
    ["Following and followers", [on("new-followers", "New followers")]],
    ["Quiet", [quietMode]],
  ]),
  forum: page("Notifications", [
    [
      "Activity",
      [
        on("post-replies", "Replies to your posts"),
        on("comment-replies", "Replies to your comments"),
        on("upvotes", "Upvotes on your posts"),
        on("mentions", "Mentions of your username"),
        on("new-followers", "New followers"),
      ],
    ],
    [
      "Recommendations",
      [off("popular-posts", "Popular posts", "Posts doing well in communities you might like")],
    ],
    ["Quiet", [quietMode]],
  ]),
  live: page("Notifications", [
    [
      null,
      [
        on("going-live", "When a channel you follow goes live"),
        on("chat-mentions", "Mentions in chat"),
        on("new-followers", "New followers"),
        off("suggested", "Suggested streams", "Streams we think you'll like"),
      ],
    ],
    ["Quiet", [quietMode]],
  ]),
  "short-video": page("Notifications", [
    [
      "Interactions",
      [
        on("likes", "Likes"),
        on("comments", "Comments"),
        on("mentions", "Mentions and tags"),
        on("new-followers", "New followers"),
      ],
    ],
    ["Videos", [on("following-videos", "New videos from people you follow")]],
    ["Quiet", [quietMode]],
  ]),
  video: page("Notifications", [
    [
      null,
      [
        on("new-videos", "New videos from channels you follow"),
        on("comment-replies", "Replies to your comments"),
        on("going-live", "When a channel you follow goes live"),
        off("recommended", "Recommended videos"),
      ],
    ],
    ["Quiet", [quietMode]],
  ]),
};

const display = (title: string): SettingsPage =>
  page(title, [
    [
      "Appearance",
      [
        choose("theme", "Dark mode", ["Off", "On", "Match my device"], "Match my device"),
        choose("text-size", "Text size", ["Small", "Medium", "Large"], "Medium"),
      ],
    ],
    [
      "Video",
      [
        on("autoplay", "Autoplay videos"),
        off("captions", "Always show captions"),
        off("reduce-motion", "Reduce motion", "Fewer moving parts on the page"),
      ],
    ],
  ]);

const LANGUAGES = ["English", "Español", "Français", "Deutsch", "Português"];

/** The pages that read the same on every kind of site that has them. */
const GENERIC: Record<Exclude<SettingsPageKey, "notifications">, SettingsPage> = {
  audience: page("Audience", [
    [
      "Your posts",
      [
        choose(
          "post-audience",
          "Who can see your future posts",
          ["Everyone", "Friends of friends", "Friends", "Only me"],
          "Friends",
        ),
        off(
          "review-tags",
          "Review tags",
          "Check posts you're tagged in before they show on your profile",
        ),
      ],
    ],
    [
      "Your profile",
      [
        choose("find-by-name", "Who can look you up by name", [
          "Everyone",
          "Friends of friends",
          "Friends",
        ]),
        choose("friend-requests", "Who can send you friend requests", [
          "Everyone",
          "Friends of friends",
        ]),
      ],
    ],
  ]),
  activity: page("Your activity", [
    [
      null,
      [
        on("active-status", "Show when you're active", "Friends can see when you're on {site}"),
        on("birthday", "Show your birthday to friends"),
        choose("public-comments", "Who can comment on your public posts", [
          "Everyone",
          "Friends of friends",
          "Friends",
        ]),
      ],
    ],
  ]),
  display: display("Display"),
  language: page("Language", [
    [
      null,
      [
        choose("language", "Language for buttons and menus", LANGUAGES),
        on("offer-translations", "Offer to translate posts"),
      ],
    ],
  ]),
  account: page("Your account", [
    [
      null,
      [
        on(
          "suggest-account",
          "Suggest your account to others",
          "Your account may show up when people look for someone to follow",
        ),
        on("sign-in-alerts", "Sign-in alerts", "Tell me when my account signs in on a new device"),
        choose("emails", "Emails from {site}", ["All", "Important only", "None"], "Important only"),
      ],
    ],
  ]),
  "privacy-safety": page("Privacy and safety", [
    [
      "Messages",
      [
        choose(
          "who-can-message",
          "Who can message you",
          ["Everyone", "People you follow", "No one"],
          "People you follow",
        ),
        on("filter-messages", "Filter unwanted messages"),
      ],
    ],
    [
      "What you see",
      [
        off("sensitive", "Show sensitive content", "Posts that may upset some people"),
        on("show-in-search", "Show up when people look for you by name"),
      ],
    ],
  ]),
  "account-privacy": page("Account privacy", [
    [
      null,
      [
        off("private-account", "Private account", "Only people you approve can see your posts"),
        choose("who-can-comment", "Who can comment", [
          "Everyone",
          "People you follow",
          "Your followers",
        ]),
        on("activity-status", "Show activity status"),
      ],
    ],
  ]),
  "close-friends": page("Close friends", [
    [
      null,
      [
        off("close-friends-stories", "Show your stories to close friends only"),
        on("suggest-close-friends", "Suggest people for your list"),
      ],
    ],
  ]),
  "hidden-words": page("Hidden words", [
    [
      "Offensive words and phrases",
      [
        on(
          "hide-comments",
          "Hide comments",
          "Comments that may be offensive are moved out of sight",
        ),
        on(
          "hide-requests",
          "Hide message requests",
          "Requests that may be offensive go to their own folder",
        ),
      ],
    ],
    ["Your own list", [off("own-words", "Hide comments with words you choose")]],
  ]),
  "feed-preferences": page("Feed preferences", [
    [
      null,
      [
        choose("sort", "Sort posts by", ["Best", "Hot", "New", "Top"]),
        off("mature", "Show mature content"),
        on("blur-mature", "Blur mature images"),
        on("community-styles", "Show community styles"),
      ],
    ],
  ]),
  "chat-settings": page("Chat", [
    [
      null,
      [
        off("timestamps", "Show timestamps"),
        on("animated-emotes", "Animated emotes"),
        on("readable-colors", "Easy-to-read name colors"),
        on("filter-chat", "Filter strong language in chat"),
        choose("chat-text-size", "Chat text size", ["Small", "Medium", "Large"], "Medium"),
      ],
    ],
  ]),
  playback: page("Playback", [
    [
      null,
      [
        on("autoplay", "Autoplay next video"),
        off("captions", "Always show captions"),
        choose("quality", "Video quality", [
          "Auto",
          "Higher picture quality",
          "Lower picture quality",
        ]),
        choose("speed", "Playback speed", ["Slower", "Normal", "Faster"], "Normal"),
      ],
    ],
  ]),
};

/** Where a kind of site's page reads differently from the generic one. */
const BY_LAYOUT: Partial<Record<LayoutKey, Partial<Record<SettingsPageKey, SettingsPage>>>> = {
  "short-posts": {
    "privacy-safety": page("Privacy and safety", [
      [
        "Your posts",
        [
          off(
            "protect-posts",
            "Protect your posts",
            "Only people who follow you can see what you post",
          ),
          choose("who-can-reply", "Who can reply to your posts", [
            "Everyone",
            "People you follow",
            "Only people you mention",
          ]),
        ],
      ],
      [
        "Messages",
        [
          choose(
            "who-can-message",
            "Who can message you",
            ["Everyone", "People you follow", "No one"],
            "People you follow",
          ),
        ],
      ],
      [
        "What you see",
        [off("sensitive", "Show sensitive content", "Posts that may upset some people")],
      ],
    ]),
    display: page("Accessibility, display and languages", [
      [
        "Display",
        [
          choose("theme", "Background", ["Light", "Dim", "Dark"]),
          choose("text-size", "Text size", ["Small", "Medium", "Large"], "Medium"),
        ],
      ],
      [
        "Accessibility",
        [
          off("reduce-motion", "Reduce motion"),
          on("autoplay", "Autoplay videos"),
          off("captions", "Always show captions"),
        ],
      ],
      ["Languages", [choose("language", "Display language", LANGUAGES)]],
    ]),
  },
  "short-video": {
    "account-privacy": page("Account privacy", [
      [
        null,
        [
          off("private-account", "Private account", "Only people you approve can see your videos"),
          choose("who-can-comment", "Who can comment", ["Everyone", "Friends", "No one"]),
          choose("who-can-remix", "Who can remix your videos", ["Everyone", "Friends", "Only me"]),
          off("show-liked", "Show liked videos on your profile"),
        ],
      ],
    ]),
    "feed-preferences": page("Content preferences", [
      [
        null,
        [
          off("restricted-mode", "Restricted mode", "Limit videos that may not suit everyone"),
          choose("feed-mix", "What your feed shows", [
            "A mix of everything",
            "Mostly people you follow",
          ]),
        ],
      ],
    ]),
  },
};

/** The page a settings key has until a study writes its own, with `{site}` for the site's name. */
export function defaultSettingsPage(layout: LayoutKey, key: SettingsPageKey): SettingsPage {
  const own = BY_LAYOUT[layout]?.[key];
  if (own) return own;
  if (key === "notifications") return NOTIFICATIONS[layout];
  return GENERIC[key];
}

/**
 * The settings page a participant in a condition sees for a key, or null where there isn't one.
 * The same rules as a written page (resolveSitePage): `sitePages` on, the `decor` feature on in the
 * condition, and a file, the condition's own or else the shared one, that doesn't hide the page.
 * A key is a settings page only when this kind of site has it. `{site}` is filled in every title,
 * label and hint. Choices are left as written, since a participant's choice is kept as its words.
 */
export function resolveSettingsPage(
  settings: StudySettings,
  pages: Record<string, string>,
  conditionKey: string,
  key: string,
): { key: string; title: string; groups: SettingsPage["groups"] } | null {
  if (!settings.sitePages) return null;
  if (!featuresFor(settings, conditionKey).decor) return null;
  const layout = layoutFor(settings);
  const known = settingsPagesFor(layout).find((page) => page === key);
  if (!known) return null;

  const file = pages[settingsPageFile(key, conditionKey)] ?? pages[settingsPageFile(key)];
  if (file === undefined) return null;
  const result = readSettingsPageFile(file);
  // A saved version's files were checked when it was saved, so this is for one that somehow wasn't.
  if ("error" in result) return null;
  const { page } = result;
  if (page.hide) return null;

  const site = settings.site.name;
  const fill = (text: string) => fillSiteName(text, site);
  return {
    key,
    // A saved version has a title written into every page; this is for one that somehow doesn't.
    title: fill(page.title ?? defaultSettingsPage(layout, known).title ?? key),
    groups: page.groups.map((group) => ({
      title: group.title === null ? null : fill(group.title),
      settings: group.settings.map((setting) => ({
        ...setting,
        label: fill(setting.label),
        hint: setting.hint === null ? null : fill(setting.hint),
      })),
    })),
  };
}

/** The debrief paragraph's file, one for everyone or `site-pages/debrief.<condition>.md` for one. */
export const DEBRIEF_FILE = "site-pages/debrief.md";

/** What the debrief says until a study rewords it. Saving a version copies it into DEBRIEF_FILE. */
export const DEFAULT_DEBRIEF =
  "Some settings on {site}, such as {settings}, were part of the study and didn't change anything on the site, for you or anyone else.";

/** The titles of the settings pages a condition has with something to change, in layout order. */
function changeableTitles(
  settings: StudySettings,
  pages: Record<string, string>,
  conditionKey: string,
): string[] {
  return settingsPagesFor(layoutFor(settings)).flatMap((key) => {
    const page = resolveSettingsPage(settings, pages, conditionKey, key);
    const changeable = page?.groups.some((group) => group.settings.length > 0);
    return page && changeable ? [page.title] : [];
  });
}

/** "A", "A and B", "A, B and C". */
function listInWords(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The paragraph that tells a participant the settings they could change were part of the study.
 * Null when the study's survey says so instead (`debriefInSurvey`), or the condition has no
 * settings page with a setting in it. `{site}` is the site's name, and `{settings}` the condition's
 * settings pages. A version never reads default wording from code, so a version without a debrief
 * file has none here either: saving copies DEFAULT_DEBRIEF into DEBRIEF_FILE, and checks for it.
 */
export function debriefFor(
  settings: StudySettings,
  pages: Record<string, string>,
  conditionKey: string,
): string | null {
  if (settings.debriefInSurvey !== undefined) return null;
  const titles = changeableTitles(settings, pages, conditionKey);
  if (titles.length === 0) return null;
  const file = pages[sitePageFile("debrief", conditionKey)] ?? pages[DEBRIEF_FILE];
  if (file === undefined) return null;
  const text = readSitePageFile(file).text.trim();
  return fillSiteName(text, settings.site.name).split("{settings}").join(listInWords(titles));
}

/**
 * Which step of the flow tells a participant that the settings they could change were part of the
 * study: the last `page` step after the feed, where it goes at the end of the page, or else the
 * first `exit` step after the feed that shows a message, one that doesn't redirect. Null when
 * there's none. `position` is the step's index in the flow.
 */
export function debriefPlace(
  settings: StudySettings,
): { position: number; where: "page" | "exit" } | null {
  const feed = settings.flow.findIndex(({ step }) => step === "feed");
  const after = settings.flow.map((step, position) => ({ step, position })).slice(feed + 1);
  const page = after.filter(({ step }) => step.step === "page").at(-1);
  if (page) return { position: page.position, where: "page" };
  const exit = after.find(({ step }) => step.step === "exit" && step.redirect === undefined);
  return exit ? { position: exit.position, where: "exit" } : null;
}

/**
 * Whether a study has settings a participant can change and nowhere to tell them they changed
 * nothing (`debriefPlace`). `debriefInSurvey` says the survey tells them.
 *
 * It looks at the pages as saving a version leaves them: a settings page with no shared file gets
 * the default, which has settings.
 */
export function needsDebrief(settings: StudySettings, pages: Record<string, string>): boolean {
  if (settings.debriefInSurvey !== undefined) return false;
  if (debriefPlace(settings) !== null) return false;

  const layout = layoutFor(settings);
  const saved = { ...pages };
  for (const key of settingsPagesFor(layout)) {
    const file = settingsPageFile(key);
    saved[file] ??= writeSettingsPageFile(defaultSettingsPage(layout, key));
  }
  return settings.conditions.arms.some(
    ({ key }) => changeableTitles(settings, saved, key).length > 0,
  );
}
