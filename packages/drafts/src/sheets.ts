import { createHash } from "node:crypto";
import path from "node:path";
import {
  createRandom,
  hasErrors,
  pickFrom,
  type StudyIssue,
  type StudySettings,
  validateStudy,
} from "@truman3/core";
import { type Database, schema, type Transaction } from "@truman3/db";
import { MEDIA_FOLDERS, UPLOAD_SHEETS } from "@truman3/study-files";
import { and, eq, inArray, isNull, max, sql } from "drizzle-orm";
import { draftToDefinition } from "./definition.ts";
import { type EditProblem, loadDraft, writeHistory } from "./drafts.ts";
import { type FileTables, type ItemIds, itemsFromTables } from "./from-files.ts";
import {
  type ActorData,
  type CommentData,
  type DraftItem,
  type ItemKind,
  itemDataSchemas,
  type PostData,
  type Provenance,
  type SpaceData,
} from "./items.ts";

/** What an upload adds to a draft: anything a study folder can have, besides its settings. */
export type Sheets = FileTables;

const INSERT_BATCH_SIZE = 500;

/**
 * What would go wrong adding these sheets to what's in a draft. An upload adds to a draft, so a
 * username or ID that's already there is a mistake, never a change: changing things is what the
 * builder is for, and replacing would lose what was edited there. Everything else is checked the
 * way a study folder is, together with what the draft has, so a post can be by someone already in
 * the cast. Only problems in the sheets are reported, not ones the draft already had.
 */
export function checkSheets(
  settings: StudySettings,
  pages: Record<string, string>,
  items: readonly DraftItem[],
  sheets: Sheets,
): StudyIssue[] {
  const { definition } = draftToDefinition(settings, pages, items);
  const clashes: StudyIssue[] = [];
  // Videos are too big for a zip of sheets, and go on posts in the builder (ADR 94).
  for (const post of sheets.posts) {
    if (post.video || post.poster) {
      clashes.push({
        severity: "error",
        message: `Post "${post.ref}" has a video. Sheets can't bring videos in. Add the post without it, then drop the video on it in the builder.`,
        file: post.source?.file,
        row: post.source?.row,
      });
    }
  }
  /** Names the sheets give that the draft already has, for each kind that has a name. */
  const check = <T extends { source?: Source }>(
    had: readonly T[],
    adding: readonly T[],
    nameOf: (row: T) => string,
    what: string,
  ) => {
    const names = new Set(had.map(nameOf));
    for (const row of adding) {
      if (names.has(nameOf(row))) {
        clashes.push({
          severity: "error",
          message: `${what} "${nameOf(row)}" is already in this draft. An upload only adds, so give it another, or change it in the builder.`,
          file: row.source?.file,
          row: row.source?.row,
        });
      }
    }
  };
  check(definition.actors, sheets.actors, ({ username }) => username, "The username");
  check(definition.spaces, sheets.spaces, ({ key }) => key, "The space key");
  check(definition.posts, sheets.posts, ({ ref }) => ref, "The post ID");
  check(definition.comments, sheets.comments, ({ ref }) => ref, "The comment ID");
  check(definition.stories, sheets.stories, ({ ref }) => ref, "The story ID");
  check(
    definition.previewItems,
    sheets.previewItems,
    ({ page, ref }) => `${page}/${ref}`,
    "The preview item",
  );
  check(definition.contextNotes, sheets.contextNotes, ({ ref }) => ref, "The note ID");
  check(definition.autoRules, sheets.autoRules, ({ ref }) => ref, "The rule ID");
  check(definition.watched, sheets.watched, ({ id }) => id, "The watched item ID");
  if (clashes.length > 0) {
    return clashes;
  }

  const together = { ...definition };
  for (const key of Object.keys(sheets) as (keyof Sheets)[]) {
    (together[key] as unknown[]) = [...definition[key], ...sheets[key]];
  }
  // An uploaded chat takes the place of what its streams had (ADR 113), so those lines aren't
  // there to clash with. A line with no ID is named by its row, which only means something
  // within one file, so the upload's are kept apart from the draft's.
  const rechatted = new Set(sheets.chat.map(({ stream }) => stream));
  together.chat = [
    ...definition.chat.filter(({ stream }) => !rechatted.has(stream)),
    ...sheets.chat.map((line) =>
      /^\(row \d+\)$/.test(line.ref) ? { ...line, ref: `${line.ref} of this upload` } : line,
    ),
  ];
  const sheetNames: readonly string[] = UPLOAD_SHEETS;
  return validateStudy(together).filter(({ file }) => file && sheetNames.includes(file));
}

type Source = { file: string; row: number } | undefined;

export type AddSheetsResult =
  | { added: Partial<Record<ItemKind, number>>; warnings: StudyIssue[] }
  | { issues: StudyIssue[] }
  | EditProblem;

/**
 * Adds what these sheets describe to a draft, as one change that can be undone together. Pictures
 * are named as they were in the zip, and `mediaKeys` says where each one is stored, by its path
 * there, like `media/posts/lake.jpg`.
 */
export async function addSheets(
  db: Database,
  draftId: string,
  researcherId: string,
  sheets: Sheets,
  mediaKeys: ReadonlyMap<string, string>,
): Promise<AddSheetsResult> {
  return db.transaction(async (tx) => {
    const loaded = await loadDraft(tx, draftId);
    if (!loaded || loaded.draft.closedAt !== null) {
      return { problem: "closed" as const, message: "This draft has been saved as a version." };
    }
    const items = loaded.items as DraftItem[];
    const issues = checkSheets(loaded.settings, loaded.pages, items, sheets);
    if (hasErrors(issues)) {
      return { issues };
    }

    const stored = (folder: string, name: string) => mediaKeys.get(path.join(folder, name)) ?? name;
    const tables: Sheets = {
      ...sheets,
      actors: sheets.actors.map((actor) => ({
        ...actor,
        ...(actor.picture ? { picture: stored(MEDIA_FOLDERS.actors, actor.picture) } : {}),
        ...(actor.banner ? { banner: stored(MEDIA_FOLDERS.actors, actor.banner) } : {}),
      })),
      spaces: sheets.spaces.map((space) => ({
        ...space,
        ...(space.picture ? { picture: stored(MEDIA_FOLDERS.spaces, space.picture) } : {}),
        ...(space.banner ? { banner: stored(MEDIA_FOLDERS.spaces, space.banner) } : {}),
      })),
      posts: sheets.posts.map((post) => ({
        ...post,
        pictures: post.pictures.map((picture) => stored(MEDIA_FOLDERS.posts, picture)),
      })),
      stories: sheets.stories.map((story) => ({
        ...story,
        picture: stored(MEDIA_FOLDERS.posts, story.picture),
      })),
      previewItems: sheets.previewItems.map((item) => ({
        ...item,
        picture: item.picture ? stored(MEDIA_FOLDERS.sitePages, item.picture) : null,
      })),
    };

    const ofKind = <T>(kind: string) =>
      items
        .filter((item) => item.kind === kind)
        .map((item) => ({ id: item.id, data: item.data as T }));
    const fresh = <T>(rows: readonly T[], nameOf: (row: T) => string) =>
      rows.map((row) => [nameOf(row), crypto.randomUUID()] as const);
    const ids: ItemIds = {
      actors: new Map([
        ...ofKind<ActorData>("actor").map(({ id, data }) => [data.username, id] as const),
        ...fresh(tables.actors, ({ username }) => username),
      ]),
      posts: new Map([
        ...ofKind<PostData>("post").map(({ id, data }) => [data.ref, id] as const),
        ...fresh(tables.posts, ({ ref }) => ref),
      ]),
      comments: new Map([
        ...ofKind<CommentData>("comment").map(({ id, data }) => [data.ref, id] as const),
        ...fresh(tables.comments, ({ ref }) => ref),
      ]),
      spaces: new Map([
        ...ofKind<SpaceData>("space").map(({ id, data }) => [data.key, id] as const),
        ...fresh(tables.spaces, ({ key }) => key),
      ]),
    };

    // The same sheets draw the same like counts, as a pack does.
    const random = createRandom(
      Number.parseInt(
        createHash("sha256").update(JSON.stringify(sheets)).digest("hex").slice(0, 12),
        16,
      ),
    );
    const drawLikes = (explicit: number | undefined, distribution: number[] | undefined) =>
      explicit ?? (distribution ? pickFrom(distribution, random) : 0);

    // Uploading a stream's chat gives that stream the new lines in place of the old ones
    // (ADR 113). Other streams keep theirs. The old lines stay in the history, as anything
    // deleted does, so undoing the upload brings them back.
    const rechatted = new Set(tables.chat.map(({ stream }) => ids.posts.get(stream)));
    const replaced =
      rechatted.size === 0
        ? []
        : (
            await tx
              .select()
              .from(schema.draftItems)
              .where(
                and(
                  eq(schema.draftItems.draftId, draftId),
                  eq(schema.draftItems.kind, "chat"),
                  isNull(schema.draftItems.deletedAt),
                ),
              )
          ).filter((item) => rechatted.has((item.data as { streamId: string }).streamId));
    if (replaced.length > 0) {
      await tx
        .update(schema.draftItems)
        .set({
          deletedAt: new Date(),
          updatedBy: researcherId,
          revision: sql`${schema.draftItems.revision} + 1`,
        })
        .where(
          inArray(
            schema.draftItems.id,
            replaced.map(({ id }) => id),
          ),
        );
    }

    // What's added goes after what each kind already has.
    const next = await nextPositions(tx, draftId);
    const provenance: Provenance = { origin: "file" };
    const added: Partial<Record<ItemKind, number>> = {};
    const rows = itemsFromTables(tables, ids, {
      post: (given) => drawLikes(given, loaded.settings.likes.posts),
      comment: (given) => drawLikes(given, loaded.settings.likes.comments),
    }).map(({ id, kind, data }) => {
      const position = next.get(kind) ?? 0;
      next.set(kind, position + 1);
      added[kind] = (added[kind] ?? 0) + 1;
      return {
        id: id ?? crypto.randomUUID(),
        kind,
        position,
        data: itemDataSchemas[kind].parse(data) as Record<string, unknown>,
      };
    });

    for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
      const batch = rows.slice(i, i + INSERT_BATCH_SIZE);
      await tx
        .insert(schema.draftItems)
        .values(batch.map((row) => ({ ...row, draftId, provenance, updatedBy: researcherId })));
    }
    // One change, so undoing the upload takes out what it added and brings back what it replaced.
    await writeHistory(tx, [
      ...replaced.map((row) => ({
        itemId: row.id,
        draftId,
        revision: row.revision + 1,
        action: "delete" as const,
        data: row.data as Record<string, unknown>,
        previousData: row.data as Record<string, unknown>,
        researcherId,
      })),
      ...rows.map(({ id, data }) => ({
        itemId: id,
        draftId,
        revision: 1,
        action: "create" as const,
        data,
        researcherId,
      })),
    ]);
    await tx
      .update(schema.studyDrafts)
      .set({ updatedAt: new Date() })
      .where(eq(schema.studyDrafts.id, draftId));

    return { added, warnings: issues };
  });
}

/** Where each kind of item would go next, after what the draft has of it. */
async function nextPositions(tx: Transaction, draftId: string) {
  const rows = await tx
    .select({ kind: schema.draftItems.kind, position: max(schema.draftItems.position) })
    .from(schema.draftItems)
    .where(eq(schema.draftItems.draftId, draftId))
    .groupBy(schema.draftItems.kind);
  return new Map<string, number>(rows.map(({ kind, position }) => [kind, (position ?? -1) + 1]));
}
