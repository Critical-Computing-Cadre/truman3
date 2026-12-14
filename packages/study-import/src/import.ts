import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  type Attachment,
  createRandom,
  DEBRIEF_FILE,
  DEFAULT_DEBRIEF,
  defaultPreviewItems,
  defaultPreviewPage,
  defaultSettingsPage,
  defaultWrittenPage,
  featuresFor,
  fillFeatureName,
  freezePlatform,
  hasErrors,
  isPreviewPageKey,
  isUnchangedDefaultItem,
  layoutFor,
  PARTICIPANT_TAG,
  type PreviewItemDefinition,
  parseSitePageFile,
  pickFrom,
  previewPageFile,
  previewPagesFor,
  readPreviewPageFile,
  readSettingsPageFile,
  readSitePageFile,
  readVideoInfo,
  type StudyDefinition,
  type StudyIssue,
  settingsPageFile,
  settingsPagesFor,
  sitePageFile,
  videoLimitProblem,
  WRITTEN_PAGE_KEYS,
  type WrittenPageKey,
  writePreviewPageFile,
  writeSettingsPageFile,
  writeSitePageFile,
  writtenPagesFor,
} from "@truman3/core";
import { type Database, schema } from "@truman3/db";
import type { Storage } from "@truman3/storage";
import { loadStudyFolder, MEDIA_FOLDERS } from "@truman3/study-files";
import { and, desc, eq } from "drizzle-orm";
import { launchVersion } from "./launch.ts";

const UPLOAD_CONCURRENCY = 16;
const INSERT_BATCH_SIZE = 500;

const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".vtt": "text/vtt; charset=utf-8",
};

export type ImportResult =
  | { status: "failed"; issues: StudyIssue[] }
  | {
      status: "imported" | "unchanged";
      studyVersionId: string;
      version: number;
      contentHash: string;
      issues: StudyIssue[];
      mediaUploaded: number;
    };

/** Sorts object keys, so the same study always hashes the same regardless of key order. */
function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );
}

/** Where an item came from is only for error messages, so it isn't part of a study's identity. */
function withoutSource<T extends { source?: unknown }>(items: T[]) {
  return items.map(({ source: _source, ...item }) => item);
}

function hashStudy(study: StudyDefinition, mediaKeys: Map<string, string>): string {
  const identity = {
    settings: study.settings,
    pages: study.pages,
    actors: withoutSource(study.actors),
    // Only when there are some, so importing an older study again still finds it unchanged.
    ...(study.spaces.length > 0 ? { spaces: withoutSource(study.spaces) } : {}),
    posts: withoutSource(study.posts),
    comments: withoutSource(study.comments),
    reactions: withoutSource(study.reactions),
    ...(study.removals.length > 0 ? { removals: withoutSource(study.removals) } : {}),
    ...(study.labels.length > 0 ? { labels: withoutSource(study.labels) } : {}),
    ...(study.flagAnswers.length > 0 ? { flagAnswers: withoutSource(study.flagAnswers) } : {}),
    ...(study.bans.length > 0 ? { bans: withoutSource(study.bans) } : {}),
    ...(study.reportAnswers.length > 0
      ? { reportAnswers: withoutSource(study.reportAnswers) }
      : {}),
    ...(study.autoRules.length > 0 ? { autoRules: withoutSource(study.autoRules) } : {}),
    ...(study.appealAnswers.length > 0
      ? { appealAnswers: withoutSource(study.appealAnswers) }
      : {}),
    ...(study.contextNotes.length > 0 ? { contextNotes: withoutSource(study.contextNotes) } : {}),
    ...(study.stories.length > 0 ? { stories: withoutSource(study.stories) } : {}),
    ...(study.chat.length > 0 ? { chat: withoutSource(study.chat) } : {}),
    // After freezeSitePages, so the default items a version was given are part of what it is.
    ...(study.previewItems.length > 0 ? { previewItems: withoutSource(study.previewItems) } : {}),
    media: [...mediaKeys.entries()].sort(([a], [b]) => a.localeCompare(b)),
  };
  return createHash("sha256").update(stableStringify(identity)).digest("hex");
}

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

/**
 * Stores each image under a hash of its contents, so identical images are only stored once, and a
 * study version's images can't change later. Hosted media stays where it is.
 */
export async function storeMedia(
  study: StudyDefinition,
  folder: string,
  storage: Storage,
): Promise<{ keys: Map<string, string>; uploaded: number }> {
  const { site, media } = study.settings;
  const files = new Map<string, string>();

  for (const actor of study.actors) {
    if (actor.picture) {
      files.set(path.join(MEDIA_FOLDERS.actors, actor.picture), actor.picture);
    }
    if (actor.banner) {
      files.set(path.join(MEDIA_FOLDERS.actors, actor.banner), actor.banner);
    }
    for (const picture of Object.values(actor.conditionPictures ?? {})) {
      files.set(path.join(MEDIA_FOLDERS.actors, picture), picture);
    }
  }
  for (const space of study.spaces) {
    if (space.picture) {
      files.set(path.join(MEDIA_FOLDERS.spaces, space.picture), space.picture);
    }
    if (space.banner) {
      files.set(path.join(MEDIA_FOLDERS.spaces, space.banner), space.banner);
    }
  }
  for (const post of study.posts) {
    for (const picture of [...post.pictures, post.video, post.poster, post.captions]) {
      if (picture) {
        files.set(path.join(MEDIA_FOLDERS.posts, picture), picture);
      }
    }
  }
  for (const story of study.stories) {
    files.set(path.join(MEDIA_FOLDERS.posts, story.picture), story.picture);
  }
  for (const item of study.previewItems) {
    if (item.picture) {
      files.set(path.join(MEDIA_FOLDERS.sitePages, item.picture), item.picture);
    }
  }
  // Pre-roll ads' videos live with posts' (ADR 97).
  for (const ad of study.settings.platform.prerolls?.ads ?? []) {
    for (const name of [ad.video, ad.poster, ad.captions]) {
      if (name && !/^https?:/.test(name)) {
        files.set(path.join(MEDIA_FOLDERS.posts, name), name);
      }
    }
  }
  for (const image of [site.logo, site.favicon, site.homepageImage]) {
    if (image) {
      files.set(image, image);
    }
  }

  const keys = new Map<string, string>();

  if (media.baseUrl) {
    const base = media.baseUrl.endsWith("/") ? media.baseUrl : `${media.baseUrl}/`;
    for (const file of files.keys()) {
      keys.set(file, new URL(path.basename(file), base).toString());
    }
    return { keys, uploaded: 0 };
  }

  await storage.ensureBucket();

  let uploaded = 0;
  const pending = [...files.keys()];
  const worker = async () => {
    for (let file = pending.pop(); file; file = pending.pop()) {
      const body = readFileSync(path.join(folder, file));
      const extension = path.extname(file).toLowerCase();
      const key = `media/${createHash("sha256").update(body).digest("hex")}${extension}`;
      keys.set(file, key);

      if (!(await storage.exists(key))) {
        await storage.put(key, body, CONTENT_TYPES[extension] ?? "application/octet-stream");
        uploaded += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: UPLOAD_CONCURRENCY }, worker));

  return { keys, uploaded };
}

/**
 * Reads each stored video's description, to check every browser can play it and it's within the
 * limits, and to know its length, shape, and sound (ADR 94). Hosted videos can't be read, so
 * they're taken as they are. Returns the study with what was read, or why a video can't be used.
 */
export async function describeVideos(
  study: StudyDefinition,
  mediaKeys: Map<string, string>,
  storage: Storage,
): Promise<{ study: StudyDefinition; issues: StudyIssue[] }> {
  const issues: StudyIssue[] = [];
  /** What a stored video says about itself, or why it can't be used. */
  const describe = async (
    name: string,
    from: string,
    source?: { file: string; row: number },
    /** A stream can be longer and larger than other videos (ADR 112). */
    stream = false,
  ) => {
    const key = mediaKeys.get(path.join(MEDIA_FOLDERS.posts, name)) ?? name;
    if (/^https?:/.test(key) || !(await storage.exists(key))) {
      return { key, details: undefined };
    }
    const size = (await storage.size(key)) ?? 0;
    const read = await readVideoInfo(
      (offset, length) => storage.getRange(key, offset, length),
      size,
    );
    const problem = read.ok ? videoLimitProblem(read.info, size, { stream }) : read.reason;
    if (problem || !read.ok) {
      issues.push({
        severity: "error",
        message: `The video "${name}"${from} can't be used. ${problem}`,
        file: source?.file,
        row: source?.row,
      });
      return { key, details: undefined };
    }
    const { seconds, width, height, hasSound } = read.info;
    return { key, details: { seconds, width, height, hasSound } };
  };

  const posts = await Promise.all(
    study.posts.map(async (post) => {
      const key = post.video && mediaKeys.get(path.join(MEDIA_FOLDERS.posts, post.video));
      if (!post.video || !key || /^https?:/.test(key)) {
        return post;
      }
      const { details } = await describe(post.video, "", post.source, post.stream !== undefined);
      return details ? { ...post, videoDetails: details } : post;
    }),
  );

  // Pre-roll ads live in the settings, so their files become stored keys there (ADR 97).
  const prerolls = study.settings.platform.prerolls;
  const ads = prerolls
    ? await Promise.all(
        prerolls.ads.map(async (ad) => {
          const { key, details } = await describe(ad.video, ` for the ad "${ad.id}"`);
          const poster = ad.poster
            ? (mediaKeys.get(path.join(MEDIA_FOLDERS.posts, ad.poster)) ?? ad.poster)
            : undefined;
          const captions = ad.captions
            ? (mediaKeys.get(path.join(MEDIA_FOLDERS.posts, ad.captions)) ?? ad.captions)
            : undefined;
          return {
            ...ad,
            video: key,
            ...(poster ? { poster } : {}),
            ...(captions ? { captions } : {}),
            ...(details ? { videoDetails: details } : {}),
          };
        }),
      )
    : undefined;
  const settings =
    prerolls && ads
      ? {
          ...study.settings,
          platform: { ...study.settings.platform, prerolls: { ...prerolls, ads } },
        }
      : study.settings;
  return { study: { ...study, posts, settings }, issues };
}

/**
 * Validates a study folder, stores its media, and saves it as a new frozen version. That doesn't
 * open it to participants: launching is a separate step, unless asked for here. Importing the
 * same content again changes nothing. Everything goes in one transaction, so a failure can't leave
 * half a study behind.
 */
export async function importStudyFolder(
  db: Database,
  storage: Storage,
  folder: string,
  {
    teamId,
    launch = false,
    change,
  }: {
    teamId?: string | undefined;
    launch?: boolean;
    /** Changes the study after it's read and checked, such as giving a copy its own address. */
    change?: (study: StudyDefinition) => StudyDefinition;
  } = {},
): Promise<ImportResult> {
  const { definition: read, issues } = loadStudyFolder(folder);
  if (!read || hasErrors(issues)) {
    return { status: "failed", issues };
  }
  const study = change ? change(read) : read;

  const { keys: mediaKeys, uploaded: mediaUploaded } = await storeMedia(study, folder, storage);
  const videos = await describeVideos(study, mediaKeys, storage);
  if (hasErrors(videos.issues)) {
    return { status: "failed", issues: [...issues, ...videos.issues] };
  }
  const result = await freezeStudy(db, videos.study, mediaKeys, issues, mediaUploaded, {
    teamId,
  });
  if (launch && result.status !== "failed") {
    const [row] = await db
      .select({ id: schema.studies.id })
      .from(schema.studies)
      .where(eq(schema.studies.slug, study.settings.slug));
    await launchVersion(db, row?.id as string, result.studyVersionId, "import");
  }
  return result;
}

/** A post's files, as stored: its video, or its photos. */
function attachmentsOf(
  post: StudyDefinition["posts"][number],
  mediaKeys: Map<string, string>,
): Attachment[] {
  const keyOf = (name: string) => mediaKeys.get(path.join(MEDIA_FOLDERS.posts, name)) as string;
  if (post.video) {
    return [
      {
        type: "video",
        key: keyOf(post.video),
        ...(post.poster ? { poster: keyOf(post.poster) } : {}),
        ...(post.captions ? { captions: keyOf(post.captions) } : {}),
        ...post.videoDetails,
      },
    ];
  }
  return post.pictures.map((picture) => ({ type: "image", key: keyOf(picture) }));
}

/**
 * Copies the catalog's default site pages into a study that has them on (`sitePages`), so a saved
 * version holds every page it shows and never reads wording from code: the written pages, the
 * settings pages, the preview pages, and the debrief paragraph that says the settings were part of
 * the study. A page the study wrote itself, written, settings or preview, is kept, with the default
 * title written in where it has none; its own debrief is kept as it is. A copied preview page's
 * banner names the page, in place of `{feature}`. On a preview page, each condition that sees none of
 * the study's own items gets the page's twelve sample items, once, refs `default-1` to `default-12`,
 * with `conditions` naming those conditions (empty when that's all of them), each by the next person
 * in the cast who's in every condition and isn't a moderator, or by no one if there's no such
 * person. Unchanged copies of the defaults, as a draft opened from a version holds, aren't the
 * study's own, and are worked out again; a default the study edited is its own.
 * Where the study sets `site.terms` or `site.privacy`, that file is the page, and no default is
 * copied for it. A study without `sitePages`, or with the `decor` feature off in every condition,
 * comes back as it was.
 */
export function freezeSitePages(study: StudyDefinition): StudyDefinition {
  const { settings } = study;
  if (!settings.sitePages) {
    return study;
  }
  if (!settings.conditions.arms.some(({ key }) => featuresFor(settings, key).decor)) {
    return study;
  }

  // The kind of site is the same in every condition, so one set of defaults serves them all.
  const layout = layoutFor(settings);
  const added = settings.platform.decor?.add ?? [];
  const titleFor = (key: string): string | undefined =>
    (WRITTEN_PAGE_KEYS as readonly string[]).includes(key)
      ? defaultWrittenPage(layout, key as WrittenPageKey).title
      : added.find(({ page }) => page === key)?.label;

  const pages = { ...study.pages };
  for (const [file, text] of Object.entries(study.pages)) {
    const parsed = parseSitePageFile(file);
    // The debrief has no title.
    if (!parsed || parsed.key === "debrief") {
      continue;
    }
    if (parsed.ext === "yaml" && isPreviewPageKey(parsed.key)) {
      // The same for a preview page: its default title, written in where the study has none.
      const read = readPreviewPageFile(text);
      if ("page" in read && read.page.title === null) {
        const { title } = defaultPreviewPage(parsed.key);
        pages[file] = writePreviewPageFile({ ...read.page, title });
      }
      continue;
    }
    if (parsed.ext === "yaml") {
      // A settings page of this kind of site, which the study wrote without a title, gets this
      // kind of site's title for it, so the version doesn't read it from code later.
      const read = readSettingsPageFile(text);
      const key = settingsPagesFor(layout).find((each) => each === parsed.key);
      if (key && "page" in read && read.page.title === null) {
        const { title } = defaultSettingsPage(layout, key);
        pages[file] = writeSettingsPageFile({ ...read.page, title });
      }
      continue;
    }
    const page = readSitePageFile(text);
    const title = titleFor(parsed.key);
    if (page.title === null && title !== undefined) {
      pages[file] = writeSitePageFile({ ...page, title });
    }
  }
  for (const key of writtenPagesFor(layout)) {
    if ((key === "terms" && settings.site.terms) || (key === "privacy" && settings.site.privacy)) {
      continue;
    }
    const file = sitePageFile(key);
    if (pages[file] === undefined) {
      pages[file] = writeSitePageFile({ ...defaultWrittenPage(layout, key), hide: false });
    }
  }
  for (const key of settingsPagesFor(layout)) {
    const file = settingsPageFile(key);
    pages[file] ??= writeSettingsPageFile(defaultSettingsPage(layout, key));
  }
  pages[DEBRIEF_FILE] ??= DEFAULT_DEBRIEF;

  // Preview pages: each one's words, with the banner saying the page's title, and for a page the
  // study gave no items of its own, its sample items, each by someone in the cast in turn.
  const sellers = study.actors
    .filter((actor) => actor.conditions.length === 0 && !actor.moderator)
    .map(({ username }) => username);
  // Unchanged copies of the defaults, from a version a draft was opened from, aren't the study's
  // own: they're worked out again below, so they follow the study's items and cast as they are now.
  const own = study.previewItems.filter((item) => !isUnchangedDefaultItem(item));
  const previewItems: PreviewItemDefinition[] = [...own];
  const conditions = settings.conditions.arms.map(({ key }) => key);
  for (const key of previewPagesFor(layout)) {
    const file = previewPageFile(key);
    if (pages[file] === undefined) {
      const page = defaultPreviewPage(key);
      const banner = page.banner === null ? null : fillFeatureName(page.banner, page.title ?? key);
      pages[file] = writePreviewPageFile({ ...page, banner });
    }
    // The defaults go to each condition that sees none of the study's own items on this page.
    const ownHere = own.filter((item) => item.page === key);
    const without = conditions.filter(
      (condition) =>
        !ownHere.some(
          (item) => item.conditions.length === 0 || item.conditions.includes(condition),
        ),
    );
    if (without.length === 0) {
      continue;
    }
    // A default the study edited keeps its ref, which is its id on the page, so it isn't added twice.
    const taken = new Set(ownHere.map(({ ref }) => ref));
    defaultPreviewItems(key).forEach((item, index) => {
      const ref = `default-${index + 1}`;
      if (taken.has(ref)) return;
      previewItems.push({
        page: key,
        ref,
        title: item.title,
        subtitle: item.subtitle ?? null,
        badge: item.badge ?? null,
        picture: null,
        emoji: item.emoji,
        detail: item.detail ?? null,
        actor: sellers.length > 0 ? (sellers[index % sellers.length] as string) : null,
        conditions: without.length === conditions.length ? [] : without,
      });
    });
  }
  return { ...study, pages, previewItems };
}

export interface FreezeOptions {
  teamId?: string | undefined;
  /** Where each post and comment came from. Files are the default. */
  provenanceFor?: (kind: "post" | "comment", ref: string) => object;
}

/**
 * Saves a checked study as a new frozen version. Studies from files and from the builder both come
 * through here, so they get the same treatment. The same content twice changes nothing.
 */
export async function freezeStudy(
  db: Database,
  unfrozen: StudyDefinition,
  mediaKeys: Map<string, string>,
  issues: StudyIssue[],
  mediaUploaded: number,
  { teamId, provenanceFor = () => ({ origin: "file" }) }: FreezeOptions = {},
): Promise<ImportResult> {
  // Before hashing, so the hash covers what the template gave this version.
  const settings = freezePlatform(unfrozen.settings);
  const study: StudyDefinition = freezeSitePages({ ...unfrozen, settings });
  const contentHash = hashStudy(study, mediaKeys);

  return db.transaction(async (tx) => {
    const [existingStudy] = await tx
      .select()
      .from(schema.studies)
      .where(eq(schema.studies.slug, settings.slug));
    const [newStudy] = existingStudy
      ? []
      : await tx
          .insert(schema.studies)
          .values({ slug: settings.slug, ...(teamId ? { teamId } : {}) })
          .returning();
    const studyRow = existingStudy ?? newStudy;
    if (!studyRow) {
      throw new Error("The study row wasn't created.");
    }

    const [sameContent] = await tx
      .select()
      .from(schema.studyVersions)
      .where(
        and(
          eq(schema.studyVersions.studyId, studyRow.id),
          eq(schema.studyVersions.contentHash, contentHash),
        ),
      );
    if (sameContent) {
      return {
        status: "unchanged",
        studyVersionId: sameContent.id,
        version: sameContent.version,
        contentHash,
        issues,
        mediaUploaded,
      };
    }

    const [latest] = await tx
      .select({ version: schema.studyVersions.version })
      .from(schema.studyVersions)
      .where(eq(schema.studyVersions.studyId, studyRow.id))
      .orderBy(desc(schema.studyVersions.version))
      .limit(1);
    const versionNumber = (latest?.version ?? 0) + 1;

    // Derived from the content, so the same study always draws the same like counts.
    const seed = Number.parseInt(contentHash.slice(0, 12), 16);
    const random = createRandom(seed);

    const site = { ...settings.site };
    for (const field of ["logo", "favicon", "homepageImage"] as const) {
      const image = site[field];
      if (image) {
        site[field] = mediaKeys.get(image) as string;
      }
    }

    const [version] = await tx
      .insert(schema.studyVersions)
      .values({
        studyId: studyRow.id,
        version: versionNumber,
        settings: { ...settings, site },
        pages: study.pages,
        previewItems: withoutSource(study.previewItems).map((item) => ({
          ...item,
          picture: item.picture
            ? (mediaKeys.get(path.join(MEDIA_FOLDERS.sitePages, item.picture)) ?? item.picture)
            : null,
        })),
        contentHash,
        seed,
      })
      .returning();
    if (!version) {
      throw new Error("The version row wasn't created.");
    }
    const studyVersionId = version.id;

    await tx.insert(schema.conditions).values(
      settings.conditions.arms.map((arm) => ({
        studyVersionId,
        key: arm.key,
        factors: arm.factors,
        weight: arm.weight,
      })),
    );
    await tx.insert(schema.assignmentCounters).values({ studyVersionId });

    const actorIds = new Map<string, string>();
    for (const batch of chunks(study.actors, INSERT_BATCH_SIZE)) {
      const rows = await tx
        .insert(schema.actors)
        .values(
          batch.map((actor) => ({
            studyVersionId,
            username: actor.username,
            driver: "scripted",
            conditions: actor.conditions,
            class: actor.class,
            profile: {
              name: actor.name,
              gender: actor.gender,
              age: actor.age,
              location: actor.location,
              bio: actor.bio,
              moderator: actor.moderator,
              karma: actor.karma,
              followers: actor.followers,
              following: actor.following,
              startsFollowed: actor.startsFollowed,
              badge: actor.badge,
              suggested: actor.suggested,
              spaceFlair: actor.spaceFlair,
              picture:
                actor.picture && mediaKeys.get(path.join(MEDIA_FOLDERS.actors, actor.picture)),
              banner: actor.banner && mediaKeys.get(path.join(MEDIA_FOLDERS.actors, actor.banner)),
              conditionPictures: actor.conditionPictures
                ? Object.fromEntries(
                    Object.entries(actor.conditionPictures).map(([condition, picture]) => [
                      condition,
                      mediaKeys.get(path.join(MEDIA_FOLDERS.actors, picture)) ?? picture,
                    ]),
                  )
                : undefined,
            },
          })),
        )
        .returning({ id: schema.actors.id, username: schema.actors.username });
      for (const row of rows) {
        actorIds.set(row.username, row.id);
      }
    }
    const actorId = (username: string) => actorIds.get(username) as string;

    const drawLikes = (explicit: number | undefined, distribution: number[] | undefined) =>
      explicit ?? (distribution ? pickFrom(distribution, random) : 0);

    const spaceIds = new Map<string, string>();
    if (study.spaces.length > 0) {
      const rows = await tx
        .insert(schema.spaces)
        .values(
          study.spaces.map((space, position) => ({
            studyVersionId,
            key: space.key,
            name: space.name,
            description: space.description,
            rules: space.rules,
            picture: space.picture && mediaKeys.get(path.join(MEDIA_FOLDERS.spaces, space.picture)),
            banner: space.banner && mediaKeys.get(path.join(MEDIA_FOLDERS.spaces, space.banner)),
            accent: space.accent,
            startsJoined: space.startsJoined,
            baseMembers: space.members,
            postFlair: space.postFlair ?? [],
            userFlair: space.userFlair ?? [],
            requirePostFlair: space.requirePostFlair ?? false,
            conditions: space.conditions,
            class: space.class,
            position,
          })),
        )
        .returning({ id: schema.spaces.id, key: schema.spaces.key });
      for (const row of rows) {
        spaceIds.set(row.key, row.id);
      }
    }

    const positions = new Map(study.posts.map((post, index) => [post.ref, index]));
    const postIds = new Map(study.posts.map(({ ref }) => [ref, crypto.randomUUID()]));
    // What a post points at has to go in first, and reposts and quotes can make a chain of any length.
    const byRef = new Map(study.posts.map((post) => [post.ref, post]));
    const pointedAt = (post: (typeof study.posts)[number]) =>
      post.crosspostOf ?? post.repostOf ?? post.quoteOf;
    const links = (post: (typeof study.posts)[number]) => {
      let total = 0;
      for (
        let above = byRef.get(pointedAt(post) ?? "");
        above;
        above = byRef.get(pointedAt(above) ?? "")
      ) {
        total++;
      }
      return total;
    };
    const originalsFirst = [...study.posts].sort((a, b) => links(a) - links(b));
    for (const batch of chunks(originalsFirst, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.content).values(
        batch.map((post) => ({
          id: postIds.get(post.ref) as string,
          studyVersionId,
          authorActorId: actorId(post.actor),
          spaceId: post.space ? spaceIds.get(post.space) : undefined,
          kind: "post",
          title: post.title,
          linkUrl: post.link,
          pinnedOn: post.pinnedOn ?? [],
          locked: post.locked ?? false,
          tags: post.tags ?? [],
          poll: post.poll,
          flair: post.flair,
          crosspostOf: post.crosspostOf ? postIds.get(post.crosspostOf) : undefined,
          repostOf: post.repostOf ? postIds.get(post.repostOf) : undefined,
          quoteOf: post.quoteOf ? postIds.get(post.quoteOf) : undefined,
          baseReposts: post.reposts ?? 0,
          baseQuotes: post.quotes ?? 0,
          adLabel: post.ad,
          preroll: post.preroll ?? null,
          stream: post.stream ?? null,
          likedByActorId: post.likedBy ? actorId(post.likedBy) : null,
          place: post.place ?? null,
          taggedActorIds: (post.tagged ?? [])
            .filter((username) => username !== PARTICIPANT_TAG)
            .map(actorId),
          tagsParticipant: (post.tagged ?? []).includes(PARTICIPANT_TAG),
          baseViews: post.views ?? 0,
          body: post.body,
          attachments: attachmentsOf(post, mediaKeys),
          offsetMs: post.timeMs,
          position: positions.get(post.ref),
          baseLikes: drawLikes(post.likes, settings.likes.posts),
          baseUps: post.ups ?? 0,
          baseDowns: post.downs ?? 0,
          provenance: provenanceFor("post", post.ref),
          conditions: post.conditions,
          class: post.class,
          sourceRef: post.ref,
        })),
      );
    }

    // A reply points at its comment, so that comment has to go in first.
    const commentIds = new Map(study.comments.map(({ ref }) => [ref, crypto.randomUUID()]));
    const commentsByRef = new Map(study.comments.map((comment) => [comment.ref, comment]));
    const depthOf = (comment: (typeof study.comments)[number]): number => {
      const parent = comment.replyTo ? commentsByRef.get(comment.replyTo) : undefined;
      return parent ? depthOf(parent) + 1 : 0;
    };
    const parentsFirst = [...study.comments].sort((a, b) => depthOf(a) - depthOf(b));

    for (const batch of chunks(parentsFirst, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.content).values(
        batch.map((comment) => ({
          id: commentIds.get(comment.ref) as string,
          studyVersionId,
          parentId: comment.replyTo
            ? (commentIds.get(comment.replyTo) as string)
            : (postIds.get(comment.post) as string),
          authorActorId: actorId(comment.actor),
          kind: "comment",
          body: comment.body,
          offsetMs: comment.timeMs,
          baseLikes: drawLikes(comment.likes, settings.likes.comments),
          baseUps: comment.ups ?? 0,
          baseDowns: comment.downs ?? 0,
          provenance: provenanceFor("comment", comment.ref),
          conditions: comment.conditions,
          class: comment.class,
          sourceRef: comment.ref,
        })),
      );
    }

    // A stream's scripted chat (ADR 113): each line under its stream's post, timed in the stream's
    // own seconds, not the study's.
    for (const batch of chunks(study.chat, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.content).values(
        batch.map((line) => ({
          studyVersionId,
          parentId: postIds.get(line.stream) as string,
          authorActorId: actorId(line.actor),
          kind: "chat",
          body: line.text,
          offsetMs: Math.round(line.seconds * 1000),
          removedOffsetMs: line.removedAt === undefined ? null : Math.round(line.removedAt * 1000),
          provenance: provenanceFor("comment", line.ref),
          conditions: line.conditions,
          class: line.class,
          sourceRef: line.ref,
        })),
      );
    }

    for (const batch of chunks(study.reactions, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.scriptedReactions).values(
        batch.map((reaction) => ({
          studyVersionId,
          on: reaction.on,
          nth: reaction.nth,
          type: reaction.type,
          actorId: actorId(reaction.actor),
          afterMs: reaction.afterMs,
          body: reaction.body,
          conditions: reaction.conditions,
          class: reaction.class,
        })),
      );
    }

    for (const batch of chunks(study.removals, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.scriptedRemovals).values(
        batch.map((removal) => ({
          studyVersionId,
          contentId: (removal.on === "post" ? postIds : commentIds).get(removal.target) as string,
          actorId: actorId(removal.actor),
          offsetMs: removal.timeMs,
          reason: removal.reason,
          conditions: removal.conditions,
          class: removal.class,
        })),
      );
    }

    for (const batch of chunks(study.watched, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.watchedScripts).values(
        batch.map((item) => ({
          studyVersionId,
          ref: item.id,
          actorId: actorId(item.actor),
          title: item.title ?? null,
          body: item.body,
          onContentId: item.on === undefined ? null : (postIds.get(item.on) as string),
        })),
      );
    }

    for (const batch of chunks(study.labels, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.scriptedLabels).values(
        batch.map((labeling) => ({
          studyVersionId,
          contentId: (labeling.on === "post" ? postIds : commentIds).get(labeling.target) as string,
          actorId: actorId(labeling.actor),
          offsetMs: labeling.timeMs,
          label: labeling.label,
          hides: labeling.hides,
          reason: labeling.reason,
          showsWho: labeling.showsWho,
          ask: labeling.ask,
          conditions: labeling.conditions,
          class: labeling.class,
        })),
      );
    }

    for (const batch of chunks(study.flagAnswers, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.scriptedFlagAnswers).values(
        batch.map((answer) => ({
          studyVersionId,
          contentId: answer.target
            ? ((answer.on === "comment" ? commentIds : postIds).get(answer.target) as string)
            : null,
          action: answer.action,
          actorId: actorId(answer.actor),
          afterMs: answer.afterMs,
          message: answer.message,
          conditions: answer.conditions,
          class: answer.class,
        })),
      );
    }

    for (const batch of chunks(study.bans, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.scriptedBans).values(
        batch.map((ban) => ({
          studyVersionId,
          bannedActorId: actorId(ban.user),
          actorId: actorId(ban.actor),
          offsetMs: ban.timeMs,
          reason: ban.reason,
          spaceId: ban.space ? (spaceIds.get(ban.space) as string) : null,
          conditions: ban.conditions,
          class: ban.class,
        })),
      );
    }

    for (const batch of chunks(study.reportAnswers, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.scriptedReportAnswers).values(
        batch.map((answer) => ({
          studyVersionId,
          reportedActorId: answer.user ? actorId(answer.user) : null,
          action: answer.action,
          actorId: actorId(answer.actor),
          afterMs: answer.afterMs,
          message: answer.message,
          conditions: answer.conditions,
          class: answer.class,
        })),
      );
    }

    for (const batch of chunks(
      study.autoRules.map((rule, position) => ({ rule, position })),
      INSERT_BATCH_SIZE,
    )) {
      await tx.insert(schema.scriptedAutoRules).values(
        batch.map(({ rule, position }) => ({
          studyVersionId,
          ref: rule.ref,
          on: rule.on,
          match: rule.match,
          action: rule.action,
          actorId: actorId(rule.actor),
          afterMs: rule.afterMs,
          message: rule.message,
          holdOutcome: rule.holdOutcome,
          position,
          conditions: rule.conditions,
          class: rule.class,
        })),
      );
    }

    for (const batch of chunks(
      study.appealAnswers.map((answer, position) => ({ answer, position })),
      INSERT_BATCH_SIZE,
    )) {
      await tx.insert(schema.scriptedAppealAnswers).values(
        batch.map(({ answer, position }) => ({
          studyVersionId,
          action: answer.action,
          actorId: actorId(answer.actor),
          afterMs: answer.afterMs,
          message: answer.message,
          position,
          conditions: answer.conditions,
          class: answer.class,
        })),
      );
    }

    for (const batch of chunks(study.stories, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.content).values(
        batch.map((story) => ({
          studyVersionId,
          authorActorId: actorId(story.actor),
          kind: "story",
          body: story.caption ?? "",
          attachments: [
            {
              type: "image" as const,
              key: mediaKeys.get(path.join(MEDIA_FOLDERS.posts, story.picture)) as string,
            },
          ],
          offsetMs: story.timeMs,
          lastsMs: story.lastsHours ? Math.round(story.lastsHours * 3_600_000) : null,
          highlight: story.highlight ?? null,
          closeFriends: story.closeFriends ?? false,
          conditions: story.conditions,
          class: story.class,
          sourceRef: story.ref,
        })),
      );
    }

    for (const batch of chunks(study.contextNotes, INSERT_BATCH_SIZE)) {
      await tx.insert(schema.scriptedContextNotes).values(
        batch.map((note) => ({
          studyVersionId,
          ref: note.ref,
          contentId: postIds.get(note.post) as string,
          body: note.body,
          offsetMs: note.timeMs,
          baseHelpful: note.helpful ?? 0,
          baseNotHelpful: note.notHelpful ?? 0,
          conditions: note.conditions,
          class: note.class,
        })),
      );
    }

    // Last, because the database refuses changes to the version's contents from here on.
    await tx
      .update(schema.studyVersions)
      .set({ frozenAt: new Date() })
      .where(eq(schema.studyVersions.id, studyVersionId));

    return {
      status: "imported",
      studyVersionId,
      version: versionNumber,
      contentHash,
      issues,
      mediaUploaded,
    };
  });
}
