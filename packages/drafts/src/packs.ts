import { createHash } from "node:crypto";
import path from "node:path";
import {
  BEATS_FILE,
  createRandom,
  hasErrors,
  PERSONAS_FILE,
  pickFrom,
  SCENARIOS_FILE,
  STARTING_CONSENT,
  type StudyDefinition,
  type StudyIssue,
  type StudySettings,
  studySettingsSchema,
  TEMPLATES,
  type TemplateDefinition,
  type TemplateKey,
} from "@truman3/core";
import { type Database, schema } from "@truman3/db";
import type { Storage } from "@truman3/storage";
import { loadStudyFolder, MEDIA_FOLDERS } from "@truman3/study-files";
import { describeVideos, storeMedia } from "@truman3/study-import";
import { and, eq, isNull } from "drizzle-orm";
import type { EditProblem } from "./drafts.ts";
import { type ItemIds, itemsFromTables } from "./from-files.ts";
import type { Provenance } from "./items.ts";

const INSERT_BATCH_SIZE = 500;

type Arm = StudySettings["conditions"]["arms"][number];
type Actor = StudyDefinition["actors"][number];
type Space = StudyDefinition["spaces"][number];
type Post = StudyDefinition["posts"][number];
type Comment = StudyDefinition["comments"][number];
type Reaction = StudyDefinition["reactions"][number];
type Removal = StudyDefinition["removals"][number];
type Label = StudyDefinition["labels"][number];
type FlagAnswer = StudyDefinition["flagAnswers"][number];
type Ban = StudyDefinition["bans"][number];
type ContextNote = StudyDefinition["contextNotes"][number];
type Story = StudyDefinition["stories"][number];
type ChatLine = StudyDefinition["chat"][number];
type AutoRule = StudyDefinition["autoRules"][number];
type AppealAnswer = StudyDefinition["appealAnswers"][number];
type ReportAnswer = StudyDefinition["reportAnswers"][number];

/** The pages a pack carries: what the cast does, and the tests and personas for it. ADR 62. */
export const PACKED_PAGES = [BEATS_FILE, SCENARIOS_FILE, PERSONAS_FILE] as const;

/**
 * What a pack holds. Consent text and the study's flow aren't in it: those belong to one study and
 * its IRB approval, and shouldn't quietly travel to another. Its beats do, with their tests.
 */
export interface PackContents {
  settings: Pick<StudySettings, "site" | "platform" | "feed" | "likes" | "length">;
  arms: Arm[];
  actors: Actor[];
  /** Packs saved before spaces don't have this. */
  spaces?: Space[];
  posts: Post[];
  comments: Comment[];
  reactions: Reaction[];
  /** Packs saved before removals don't have this. */
  removals?: Removal[];
  /** Packs saved before labels don't have this. */
  labels?: Label[];
  /** Packs saved before answers to flags don't have this. */
  flagAnswers?: FlagAnswer[];
  /** Packs saved before bans don't have these. */
  bans?: Ban[];
  reportAnswers?: ReportAnswer[];
  /** Packs saved before automatic rules don't have these. */
  autoRules?: AutoRule[];
  appealAnswers?: AppealAnswer[];
  /** Packs saved before context notes don't have this. */
  contextNotes?: ContextNote[];
  /** Packs saved before stories don't have this. */
  stories?: Story[];
  /** Packs saved before streams had chat don't have this. */
  chat?: ChatLine[];
  /** beats.yaml, scenarios.yaml, and personas.yaml, as written. Older packs don't have these. */
  pages?: Partial<Record<(typeof PACKED_PAGES)[number], string>>;
  /** Each post and comment's history before the pack, by kind and reference. */
  provenance: Record<string, Provenance>;
}

export interface PackSummary {
  actors: number;
  posts: number;
  comments: number;
  conditions: string[];
  /** How many items are limited to a condition, so they'd be left out of "just the background". */
  targeted: number;
  /** A few images, to recognize it by. */
  images: string[];
}

const IMAGES_IN_SUMMARY = 4;

function withoutSource<T extends { source?: unknown }>(item: T) {
  const { source: _source, ...rest } = item;
  return rest as T;
}

/** Turns a study into what a pack stores, with images pointing at where they're stored. */
export function packContents(
  {
    settings,
    actors,
    spaces,
    posts,
    comments,
    reactions,
    removals,
    labels,
    flagAnswers,
    bans,
    reportAnswers,
    autoRules,
    appealAnswers,
    contextNotes,
    stories,
    chat,
    pages,
  }: StudyDefinition,
  mediaKeys: Map<string, string>,
  provenance: Map<string, Provenance> = new Map(),
): PackContents {
  const stored = (folder: string, picture: string | undefined) =>
    picture ? { picture: mediaKeys.get(path.join(folder, picture)) ?? picture } : {};

  const packed = Object.fromEntries(
    PACKED_PAGES.flatMap((file) => (pages[file] ? [[file, pages[file]]] : [])),
  );
  const site = { ...settings.site };
  for (const field of ["logo", "favicon", "homepageImage"] as const) {
    const image = site[field];
    if (image) {
      site[field] = mediaKeys.get(image) ?? image;
    }
  }

  return {
    settings: {
      site,
      platform: settings.platform,
      feed: settings.feed,
      likes: settings.likes,
      length: settings.length,
    },
    arms: settings.conditions.arms,
    actors: actors.map((actor) => ({
      ...withoutSource(actor),
      ...stored(MEDIA_FOLDERS.actors, actor.picture),
      ...(actor.conditionPictures
        ? {
            conditionPictures: Object.fromEntries(
              Object.entries(actor.conditionPictures).map(([condition, picture]) => [
                condition,
                mediaKeys.get(path.join(MEDIA_FOLDERS.actors, picture)) ?? picture,
              ]),
            ),
          }
        : {}),
    })),
    ...(spaces.length > 0
      ? {
          spaces: spaces.map((space) => ({
            ...withoutSource(space),
            ...stored(MEDIA_FOLDERS.spaces, space.picture),
            ...(space.banner
              ? {
                  banner:
                    mediaKeys.get(path.join(MEDIA_FOLDERS.spaces, space.banner)) ?? space.banner,
                }
              : {}),
          })),
        }
      : {}),
    posts: posts.map((post) => ({
      ...withoutSource(post),
      pictures: post.pictures.map(
        (picture) => mediaKeys.get(path.join(MEDIA_FOLDERS.posts, picture)) ?? picture,
      ),
      ...(post.video
        ? { video: mediaKeys.get(path.join(MEDIA_FOLDERS.posts, post.video)) ?? post.video }
        : {}),
      ...(post.poster
        ? { poster: mediaKeys.get(path.join(MEDIA_FOLDERS.posts, post.poster)) ?? post.poster }
        : {}),
      ...(post.captions
        ? {
            captions: mediaKeys.get(path.join(MEDIA_FOLDERS.posts, post.captions)) ?? post.captions,
          }
        : {}),
    })),
    comments: comments.map(withoutSource),
    reactions: reactions.map(withoutSource),
    ...(removals.length > 0 ? { removals: removals.map(withoutSource) } : {}),
    ...(labels.length > 0 ? { labels: labels.map(withoutSource) } : {}),
    ...(flagAnswers.length > 0 ? { flagAnswers: flagAnswers.map(withoutSource) } : {}),
    ...(bans.length > 0 ? { bans: bans.map(withoutSource) } : {}),
    ...(reportAnswers.length > 0 ? { reportAnswers: reportAnswers.map(withoutSource) } : {}),
    ...(autoRules.length > 0 ? { autoRules: autoRules.map(withoutSource) } : {}),
    ...(appealAnswers.length > 0 ? { appealAnswers: appealAnswers.map(withoutSource) } : {}),
    ...(contextNotes.length > 0 ? { contextNotes: contextNotes.map(withoutSource) } : {}),
    ...(stories.length > 0
      ? {
          stories: stories.map((story) => ({
            ...withoutSource(story),
            picture: mediaKeys.get(path.join(MEDIA_FOLDERS.posts, story.picture)) ?? story.picture,
          })),
        }
      : {}),
    ...(chat.length > 0 ? { chat: chat.map(withoutSource) } : {}),
    ...(Object.keys(packed).length > 0 ? { pages: packed } : {}),
    provenance: Object.fromEntries(provenance),
  };
}

function summarize(contents: PackContents): PackSummary {
  const items = [
    ...contents.actors,
    ...contents.posts,
    ...contents.comments,
    ...contents.reactions,
    ...(contents.removals ?? []),
    ...(contents.labels ?? []),
    ...(contents.flagAnswers ?? []),
    ...(contents.bans ?? []),
    ...(contents.reportAnswers ?? []),
    ...(contents.autoRules ?? []),
    ...(contents.appealAnswers ?? []),
    ...(contents.contextNotes ?? []),
    ...(contents.stories ?? []),
  ];
  return {
    actors: contents.actors.length,
    posts: contents.posts.length,
    comments: contents.comments.length,
    conditions: contents.arms.map(({ key }) => key),
    targeted: items.filter(({ conditions }) => conditions.length > 0).length,
    images: contents.posts
      .flatMap(({ pictures }) => pictures.slice(0, 1))
      .slice(0, IMAGES_IN_SUMMARY),
  };
}

const hashOf = (contents: PackContents) =>
  createHash("sha256").update(JSON.stringify(contents)).digest("hex");

export interface SavePack {
  /** Empty makes it available to every team on this server. */
  teamId: string | null;
  name: string;
  description?: string;
  createdBy?: string;
  contents: PackContents;
}

/** Saves a pack. It never changes after this, and saving the same thing twice keeps the first one. */
export async function savePack(
  db: Database,
  { teamId, name, description = "", createdBy, contents }: SavePack,
): Promise<{ status: "saved" | "exists"; id: string; name: string }> {
  const contentHash = hashOf(contents);
  const [existing] = await db
    .select({ id: schema.contentPacks.id, name: schema.contentPacks.name })
    .from(schema.contentPacks)
    .where(
      and(
        eq(schema.contentPacks.contentHash, contentHash),
        teamId ? eq(schema.contentPacks.teamId, teamId) : isNull(schema.contentPacks.teamId),
      ),
    );
  if (existing) {
    return { status: "exists", ...existing };
  }

  const [created] = await db
    .insert(schema.contentPacks)
    .values({
      teamId,
      name,
      description,
      contents,
      summary: summarize(contents),
      contentHash,
      ...(createdBy ? { createdBy } : {}),
    })
    .returning({ id: schema.contentPacks.id, name: schema.contentPacks.name });
  if (!created) {
    throw new Error("The pack wasn't saved.");
  }
  return { status: "saved", ...created };
}

/** Saves a study folder as a pack for everyone on this server, from the command line. */
export async function savePackFromFolder(
  db: Database,
  storage: Storage,
  folder: string,
  options: { name?: string | undefined; description?: string | undefined } = {},
): Promise<
  | { status: "failed"; issues: StudyIssue[] }
  | { status: "saved" | "exists"; id: string; name: string }
> {
  const { definition, issues } = loadStudyFolder(folder);
  if (!definition || hasErrors(issues)) {
    return { status: "failed", issues };
  }
  const { keys } = await storeMedia(definition, folder, storage);
  const videos = await describeVideos(definition, keys, storage);
  if (hasErrors(videos.issues)) {
    return { status: "failed", issues: videos.issues };
  }
  return savePack(db, {
    teamId: null,
    name: options.name ?? definition.settings.title,
    ...(options.description ? { description: options.description } : {}),
    contents: packContents(videos.study, keys),
  });
}

export interface StartStudy {
  teamId: string;
  researcherId: string;
  slug: string;
  title: string;
  /** Required, with no default: this is a design decision for the researcher. */
  assignment: StudySettings["conditions"]["assignment"]["method"];
  /** Empty starts with nothing in it. */
  pack?: { id: string; name: string; contents: PackContents } | undefined;
  /** Whether to bring the pack's conditions and what's limited to them, or only its background. */
  keep?: "everything" | "background" | undefined;
  /** Which kind of platform. It can't change once a study starts. Leave out for the pack's. */
  template?: TemplateKey | undefined;
}

/**
 * Starts a new study with a draft, from a pack or from nothing. A pack is copied, so the study is
 * theirs to change, and later changes elsewhere can't reach it.
 */
export async function startStudy(
  db: Database,
  {
    teamId,
    researcherId,
    slug,
    title,
    assignment,
    pack,
    keep = "everything",
    template,
  }: StartStudy,
): Promise<{ studyId: string; draftId: string } | EditProblem> {
  const contents = pack?.contents;
  const background = keep === "background";
  const arms: Arm[] =
    contents && !background ? contents.arms : [{ key: "control", factors: {}, weight: 1 }];
  const totalWeight = arms.reduce((sum, arm) => sum + arm.weight, 0);

  const consentPage = "pages/consent.md";
  const settings = studySettingsSchema.parse({
    schemaVersion: 1,
    slug,
    title,
    site: contents?.settings.site ?? { name: title },
    length: contents?.settings.length ?? { days: 1 },
    entry: { idParam: "PROLIFIC_PID", idLabel: "Prolific ID", source: "prolific" },
    conditions: {
      assignment:
        assignment === "blocked"
          ? { method: "blocked", blockSize: totalWeight }
          : { method: "uniform" },
      arms,
    },
    // A study started from nothing gets search, as the starters have it (ADR 128).
    ...(contents
      ? {
          platform: contents.settings.platform,
          feed: contents.settings.feed,
          likes: contents.settings.likes,
        }
      : { platform: { style: "mixed", features: { search: true } } }),
    ...(template
      ? {
          platform: {
            style: "mixed",
            ...(contents ? contents.settings.platform : { features: { search: true } }),
            template,
          },
          feed: {
            ...contents?.settings.feed,
            ...(TEMPLATES[template] as TemplateDefinition).feed,
          },
        }
      : {}),
    // New studies open About, Help and the rest as written pages. Saving never turns this on.
    sitePages: true,
    flow: [
      { step: "consent", page: consentPage },
      { step: "account" },
      { step: "feed" },
      { step: "exit" },
    ],
  });

  const everywhere = <T extends { conditions: string[] }>(items: T[]) =>
    background ? items.filter(({ conditions }) => conditions.length === 0) : items;
  // A space limited to a condition limits what's in it, even if a post doesn't say so itself.
  const spaces = everywhere(contents?.spaces ?? []);
  const keptSpaces = new Set(spaces.map(({ key }) => key));
  const posts = everywhere(contents?.posts ?? []).filter(
    ({ space }) => !background || !space || keptSpaces.has(space),
  );
  const keptPosts = new Set(posts.map(({ ref }) => ref));
  const comments = everywhere(contents?.comments ?? []).filter(({ post }) => keptPosts.has(post));
  const reactions = everywhere(contents?.reactions ?? []);
  const keptComments = new Set(comments.map(({ ref }) => ref));
  // A removal goes with what it removes, if that was left out of this study.
  const removals = everywhere(contents?.removals ?? []).filter(({ on, target }) =>
    (on === "post" ? keptPosts : keptComments).has(target),
  );
  const labels = everywhere(contents?.labels ?? []).filter(({ on, target }) =>
    (on === "post" ? keptPosts : keptComments).has(target),
  );
  const bans = everywhere(contents?.bans ?? []).filter(
    ({ space }) => !space || keptSpaces.has(space),
  );
  const reportAnswers = everywhere(contents?.reportAnswers ?? []);
  const autoRules = everywhere(contents?.autoRules ?? []);
  const appealAnswers = everywhere(contents?.appealAnswers ?? []);
  const stories = everywhere(contents?.stories ?? []);
  const chat = everywhere(contents?.chat ?? []).filter(({ stream }) => keptPosts.has(stream));
  const contextNotes = everywhere(contents?.contextNotes ?? []).filter(({ post }) =>
    keptPosts.has(post),
  );
  const flagAnswers = everywhere(contents?.flagAnswers ?? []).filter(
    ({ on, target }) => !target || (on === "comment" ? keptComments : keptPosts).has(target),
  );
  // Everyone stays, even if limited to a condition, since someone's untargeted post may need them.
  const actors = (contents?.actors ?? []).map((actor) =>
    background ? { ...actor, conditions: [] } : actor,
  );

  return db.transaction(async (tx) => {
    const [study] = await tx
      .insert(schema.studies)
      .values({ teamId, slug })
      .onConflictDoNothing()
      .returning({ id: schema.studies.id });
    if (!study) {
      return {
        problem: "in-use" as const,
        message: `The link name "${slug}" is already used by another study.`,
      };
    }

    const [draft] = await tx
      .insert(schema.studyDrafts)
      .values({
        studyId: study.id,
        settings,
        // Beats name the pack's conditions and people, so only a whole pack brings them.
        pages: {
          [consentPage]: STARTING_CONSENT,
          ...(background ? {} : (contents?.pages ?? {})),
        },
        createdBy: researcherId,
      })
      .returning({ id: schema.studyDrafts.id });
    if (!draft) {
      throw new Error("The draft wasn't created.");
    }

    const fromPack = (key: string | null): Provenance =>
      pack
        ? {
            origin: "pack",
            pack: { id: pack.id, name: pack.name },
            ...(key && contents?.provenance[key] ? { before: contents.provenance[key] } : {}),
          }
        : { origin: "researcher" };

    // The same pack draws the same like counts, so studies started from it match.
    const random = createRandom(
      Number.parseInt(contents ? hashOf(contents).slice(0, 12) : "0", 16),
    );
    const drawLikes = (explicit: number | undefined, distribution: number[] | undefined) =>
      explicit ?? (distribution ? pickFrom(distribution, random) : 0);

    const actorIds = new Map(actors.map(({ username }) => [username, crypto.randomUUID()]));
    const postIds = new Map(posts.map(({ ref }) => [ref, crypto.randomUUID()]));
    const commentIds = new Map(comments.map(({ ref }) => [ref, crypto.randomUUID()]));
    const spaceIds = new Map(spaces.map(({ key }) => [key, crypto.randomUUID()]));
    const ids: ItemIds = {
      actors: actorIds,
      posts: postIds,
      comments: commentIds,
      spaces: spaceIds,
    };

    // Each kind is numbered from 0, as the builder lists them.
    const counts = new Map<string, number>();
    const rows: (typeof schema.draftItems.$inferInsert)[] = itemsFromTables(
      {
        actors,
        spaces,
        posts,
        comments,
        reactions,
        removals,
        // Starter packs have no watched items. A study adds its own from watched.csv (ADR 120).
        watched: [],
        labels,
        stories,
        // Packs carry no preview items: a study's pages keep their own, or the defaults.
        previewItems: [],
        chat,
        contextNotes,
        autoRules,
        appealAnswers,
        bans,
        reportAnswers,
        flagAnswers,
      },
      ids,
      {
        post: (given) => drawLikes(given, settings.likes.posts),
        comment: (given) => drawLikes(given, settings.likes.comments),
      },
    ).map(({ id, kind, provenanceKey, data }) => {
      const position = counts.get(kind) ?? 0;
      counts.set(kind, position + 1);
      return {
        ...(id ? { id } : {}),
        draftId: draft.id,
        kind,
        position,
        provenance: fromPack(provenanceKey),
        data,
      };
    });
    for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
      await tx.insert(schema.draftItems).values(rows.slice(i, i + INSERT_BATCH_SIZE));
    }

    return { studyId: study.id, draftId: draft.id };
  });
}

/** Where the starters live: a small study for each kind of platform, to try it out with. */
export const STARTERS_FOLDER = path.resolve(import.meta.dirname, "../../../studies/starters");

const STARTER_FOLDERS: Record<TemplateKey, string> = {
  classic: "classic",
  forum: "forum",
  shortPosts: "short-posts",
  photo: "photo",
  shortVideo: "short-video",
  liveStream: "live-stream",
  videoPlatform: "video-platform",
};

export interface Starter {
  /** Not a saved pack, so this only marks where content came from. */
  id: string;
  name: string;
  contents: PackContents;
  summary: PackSummary;
}

const starters = new Map<TemplateKey, Promise<Starter | null>>();

/**
 * The sample content for a kind of platform, read from its folder and with its pictures stored, as
 * a pack would be. It's worked out once per server, since the folders don't change while it runs.
 * Null if there isn't one, or it has problems, which a test makes sure doesn't happen.
 */
export function starterFor(storage: Storage, template: TemplateKey): Promise<Starter | null> {
  const known = starters.get(template);
  if (known) {
    return known;
  }
  const loading = (async () => {
    const { definition, issues } = loadStudyFolder(
      path.join(STARTERS_FOLDER, STARTER_FOLDERS[template]),
    );
    if (!definition || hasErrors(issues)) {
      return null;
    }
    const { keys } = await storeMedia(
      definition,
      path.join(STARTERS_FOLDER, STARTER_FOLDERS[template]),
      storage,
    );
    const videos = await describeVideos(definition, keys, storage);
    if (hasErrors(videos.issues)) {
      return null;
    }
    const contents = packContents(videos.study, keys);
    return {
      id: `starter:${template}`,
      name: definition.settings.title,
      contents,
      summary: summarize(contents),
    };
  })();
  starters.set(template, loading);
  // A storage hiccup shouldn't stop the next try.
  loading.catch(() => starters.delete(template));
  return loading;
}
