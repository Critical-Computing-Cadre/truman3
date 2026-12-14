import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  type AskedQuestion,
  DEFAULT_TEMPLATE,
  FEATURE_KEYS,
  FEATURES,
  featuresFor,
  layoutFor,
  PARTICIPANT_TAG,
  type PreviewItemDefinition,
  type QuestionAnswer,
  resolveSettingsPage,
  type StudySettings,
  settingsPagesFor,
  settingValueValid,
  studySettingsSchema,
  TEMPLATES,
} from "@truman3/core";
import { type Database, schema } from "@truman3/db";
import { stringify } from "csv-stringify/sync";
import { and, asc, eq, inArray } from "drizzle-orm";
import { iso, safeText } from "./cells.ts";
import {
  CHAT_COLUMNS,
  CHAT_SEEN_COLUMNS,
  linesSeen,
  removedAt,
  seconds,
  streamStartMs,
} from "./chat.ts";
import { type DwellLimits, summarizeEvents } from "./summary.ts";

export interface ExportOptions extends DwellLimits {
  /**
   * Also writes recruitment_ids.csv, which links study IDs to recruitment IDs. Needed for things like
   * paying bonuses, and shouldn't be shared.
   */
  includeRecruitmentIds?: boolean;
  /**
   * Exports only synthetic participants, simulated ones kept as synthetic data, instead of real
   * ones. The two are never in the same export. See ADR 60.
   */
  synthetic?: boolean;
  /**
   * Opens what the study's lab sealed with its own key: recruitment IDs and IP addresses (ADR 82).
   * Without it, those are written as "(sealed)".
   */
  openSealed?: ((sealed: string) => string) | undefined;
}

const SEALED = "sealed:";
/** A value as it goes in a file: opened if it was sealed and there's a way to. */
const unsealed = (value: unknown, open: ExportOptions["openSealed"]) =>
  typeof value === "string" && value.startsWith(SEALED) ? (open ? open(value) : "(sealed)") : value;

export type ExportResult =
  | { status: "not-found" }
  | {
      status: "exported";
      participants: number;
      events: number;
      impressions: number;
      files: string[];
    };

/** Who or what wrote it, for methods reporting. Doesn't name the researcher. */
function provenanceLabel(provenance: unknown): string {
  const { origin, edited, pack } = provenance as {
    origin?: string;
    edited?: boolean;
    pack?: { name: string };
  };
  if (!origin) {
    return "";
  }
  const source = pack ? `pack: ${pack.name}` : origin;
  return edited ? `${source}, then edited` : source;
}

function writeCsv(
  folder: string,
  name: string,
  columns: string[],
  rows: Record<string, unknown>[],
) {
  writeFileSync(path.join(folder, name), stringify(rows, { header: true, columns }));
  return name;
}

/** What the platform was in each condition, so a report can say what people could do. */
function platformLines(settings: StudySettings) {
  const template = TEMPLATES[settings.platform?.template ?? DEFAULT_TEMPLATE];
  const arms = settings.conditions?.arms ?? [];
  if (arms.length === 0) {
    return [];
  }
  return [
    `Platform: the ${template.name} template, with the \`${layoutFor(settings)}\` layout.`,
    "",
    `| Feature | Version | ${arms.map(({ key }) => key).join(" | ")} |`,
    `|---|---|${arms.map(() => "---").join("|")}|`,
    ...FEATURE_KEYS.map(
      (key) =>
        `| ${FEATURES[key].name} | ${FEATURES[key].version} | ${arms
          .map((arm) => (featuresFor(settings, arm.key)[key] ? "on" : "off"))
          .join(" | ")} |`,
    ),
    "",
  ];
}

/**
 * Writes a study's data as tidy CSV files, plus a codebook. Everything comes from the event log,
 * what was shown, and the frozen versions. It reads almost no current-state tables. The exceptions
 * are assignments and vote_choices, and site_setting_choices, which holds each participant's final
 * settings. A settings choice is written in the same transaction as its `site_page.setting_changed`
 * event, so that table and the event log agree.
 */
export async function exportStudy(
  db: Database,
  slug: string,
  folder: string,
  options: ExportOptions = {},
): Promise<ExportResult> {
  const [study] = await db.select().from(schema.studies).where(eq(schema.studies.slug, slug));
  if (!study) {
    return { status: "not-found" };
  }

  const versions = await db
    .select()
    .from(schema.studyVersions)
    .where(eq(schema.studyVersions.studyId, study.id))
    .orderBy(asc(schema.studyVersions.version));
  const versionIds = versions.map(({ id }) => id);
  const versionNumber = new Map(versions.map((version) => [version.id, version.version]));

  // A researcher trying the study isn't data.
  const everyone = await db
    .select()
    .from(schema.participants)
    .where(eq(schema.participants.studyId, study.id))
    .orderBy(asc(schema.participants.enrolledAt));
  const included = (participant: (typeof everyone)[number]) =>
    options.synthetic ? participant.synthetic : !participant.isPilot;
  const participants = everyone.filter(included);
  const pilotIds = new Set(
    everyone.filter((participant) => !included(participant)).map(({ id }) => id),
  );

  const conditions = versionIds.length
    ? await db
        .select()
        .from(schema.conditions)
        .where(inArray(schema.conditions.studyVersionId, versionIds))
    : [];
  const conditionById = new Map(conditions.map((condition) => [condition.id, condition]));

  const participantIds = participants.map(({ id }) => id);
  const assignments = participantIds.length
    ? await db
        .select()
        .from(schema.assignments)
        .where(inArray(schema.assignments.participantId, participantIds))
        .orderBy(asc(schema.assignments.id))
    : [];
  const memberships = participantIds.length
    ? await db
        .select()
        .from(schema.worldMemberships)
        .where(inArray(schema.worldMemberships.participantId, participantIds))
    : [];
  const worlds = versionIds.length
    ? await db.select().from(schema.worlds).where(inArray(schema.worlds.studyVersionId, versionIds))
    : [];
  const worldById = new Map(worlds.map((world) => [world.id, world]));
  const membershipByParticipant = new Map(memberships.map((m) => [m.participantId, m]));
  const participantByWorld = new Map(memberships.map((m) => [m.worldId, m.participantId]));
  const participantByActor = new Map(memberships.map((m) => [m.actorId, m.participantId]));
  /**
   * Whose a row in a world is. A world of their own is one person's. A shared world has several, so a
   * row is the participant's it's by or for, and otherwise nobody's in particular. ADR 67.
   */
  const ownerOf = (worldId: string, ...actorIds: (string | null)[]) => {
    for (const actorId of actorIds) {
      const participantId = actorId ? participantByActor.get(actorId) : undefined;
      if (participantId) {
        return participantId;
      }
    }
    return worldById.get(worldId)?.mode === "shared" ? "" : (participantByWorld.get(worldId) ?? "");
  };
  const pilotWorldIds = new Set(
    pilotIds.size
      ? (
          await db
            .select({ worldId: schema.worldMemberships.worldId })
            .from(schema.worldMemberships)
            .where(inArray(schema.worldMemberships.participantId, [...pilotIds]))
        ).map(({ worldId }) => worldId)
      : [],
  );

  const events = (
    versionIds.length
      ? await db
          .select()
          .from(schema.events)
          .where(inArray(schema.events.studyVersionId, versionIds))
          .orderBy(asc(schema.events.id))
      : []
  ).filter(({ worldId }) => !pilotWorldIds.has(worldId));
  const eventsByParticipant = Map.groupBy(events, (event) => event.participantId ?? "");

  const worldIds = worlds.map(({ id }) => id).filter((id) => !pilotWorldIds.has(id));
  const impressions = worldIds.length
    ? await db
        .select()
        .from(schema.feedImpressions)
        .where(inArray(schema.feedImpressions.worldId, worldIds))
        .orderBy(asc(schema.feedImpressions.id))
    : [];

  const content = (
    versionIds.length
      ? await db
          .select()
          .from(schema.content)
          .where(inArray(schema.content.studyVersionId, versionIds))
      : []
  ).filter(({ worldId }) => !worldId || !pilotWorldIds.has(worldId));

  const launches = await db
    .select()
    .from(schema.studyLaunches)
    .where(eq(schema.studyLaunches.studyId, study.id))
    .orderBy(asc(schema.studyLaunches.id));
  const contentById = new Map(content.map((item) => [item.id, item]));

  const actors = versionIds.length
    ? await db.select().from(schema.actors).where(inArray(schema.actors.studyVersionId, versionIds))
    : [];
  const actorById = new Map(actors.map((actor) => [actor.id, actor]));

  const spaces = versionIds.length
    ? await db
        .select()
        .from(schema.spaces)
        .where(inArray(schema.spaces.studyVersionId, versionIds))
        .orderBy(asc(schema.spaces.position))
    : [];
  const spaceById = new Map(spaces.map((space) => [space.id, space]));
  const contextNotes = versionIds.length
    ? await db
        .select()
        .from(schema.scriptedContextNotes)
        .where(inArray(schema.scriptedContextNotes.studyVersionId, versionIds))
        .orderBy(asc(schema.scriptedContextNotes.offsetMs))
    : [];
  const autoRules = versionIds.length
    ? await db
        .select()
        .from(schema.scriptedAutoRules)
        .where(inArray(schema.scriptedAutoRules.studyVersionId, versionIds))
        .orderBy(asc(schema.scriptedAutoRules.position))
    : [];
  const appealAnswers = versionIds.length
    ? await db
        .select()
        .from(schema.scriptedAppealAnswers)
        .where(inArray(schema.scriptedAppealAnswers.studyVersionId, versionIds))
        .orderBy(asc(schema.scriptedAppealAnswers.position))
    : [];
  const bans = versionIds.length
    ? await db
        .select()
        .from(schema.scriptedBans)
        .where(inArray(schema.scriptedBans.studyVersionId, versionIds))
        .orderBy(asc(schema.scriptedBans.offsetMs))
    : [];
  const reportAnswers = versionIds.length
    ? await db
        .select()
        .from(schema.scriptedReportAnswers)
        .where(inArray(schema.scriptedReportAnswers.studyVersionId, versionIds))
    : [];
  const flagAnswers = versionIds.length
    ? await db
        .select()
        .from(schema.scriptedFlagAnswers)
        .where(inArray(schema.scriptedFlagAnswers.studyVersionId, versionIds))
    : [];
  const removals = versionIds.length
    ? await db
        .select()
        .from(schema.scriptedRemovals)
        .where(inArray(schema.scriptedRemovals.studyVersionId, versionIds))
        .orderBy(asc(schema.scriptedRemovals.offsetMs))
    : [];
  const labels = versionIds.length
    ? await db
        .select()
        .from(schema.scriptedLabels)
        .where(inArray(schema.scriptedLabels.studyVersionId, versionIds))
        .orderBy(asc(schema.scriptedLabels.offsetMs))
    : [];

  /** Participants' usernames can identify them, so exports refer to them by study ID. */
  const actorLabel = (actorId: string | null) => {
    if (!actorId) {
      return "";
    }
    const actor = actorById.get(actorId);
    if (!actor) {
      return "";
    }
    if (actor.driver === "withdrawn") {
      return "withdrawn";
    }
    return actor.participantId ? `participant:${actor.participantId}` : safeText(actor.username);
  };

  const deletions = await db
    .select({ reason: schema.dataDeletions.reason })
    .from(schema.dataDeletions)
    .where(eq(schema.dataDeletions.studyId, study.id));

  mkdirSync(folder, { recursive: true });
  const files: string[] = [];

  // What the study placed or scheduled for the measures to watch (ADR 120). It's what a debrief is
  // written from, since nothing on the page marked them.
  const watchedItems = worldIds.length
    ? await db
        .select()
        .from(schema.watchedItems)
        .where(inArray(schema.watchedItems.worldId, worldIds))
        .orderBy(asc(schema.watchedItems.at), asc(schema.watchedItems.ref))
    : [];
  // The civic door (ADR 122): each vote with its counts, each latest choice, and each motion raised.
  const votes = worldIds.length
    ? await db
        .select()
        .from(schema.worldVotes)
        .where(inArray(schema.worldVotes.worldId, worldIds))
        .orderBy(asc(schema.worldVotes.createdAt))
    : [];
  const voteChoices = votes.length
    ? await db
        .select()
        .from(schema.voteChoices)
        .where(
          inArray(
            schema.voteChoices.voteId,
            votes.map(({ id }) => id),
          ),
        )
        .orderBy(asc(schema.voteChoices.chosenAt))
    : [];
  /** Who chose or raised: a participant, or a stand-in by its username. */
  const seatLabel = (actorId: string | null) =>
    actorId && actorById.get(actorId)?.driver === "outside" ? actorLabel(actorId) : "";
  if (votes.length > 0) {
    const exportedAt = new Date();
    files.push(
      writeCsv(
        folder,
        "votes.csv",
        [
          "vote_id",
          "world_id",
          "title",
          "about",
          "items",
          "only",
          "needed",
          "closes_at",
          "closed_at",
          "state",
          "voters",
          "counts",
        ],
        votes.map((vote) => {
          const world = worldById.get(vote.worldId);
          const now = world?.simulated && world.clockAt ? world.clockAt : exportedAt;
          const closed =
            vote.closedAt !== null ||
            world?.closedAt != null ||
            (world?.closesAt != null && now >= world.closesAt) ||
            now >= vote.closesAt;
          const counts = Object.fromEntries(
            vote.items.map((item) => [
              item.id,
              Object.fromEntries(item.choices.map(({ id }) => [id, 0])),
            ]),
          ) as Record<string, Record<string, number>>;
          const mine = voteChoices.filter(({ voteId }) => voteId === vote.id);
          for (const { itemId, choiceId } of mine) {
            const item = counts[itemId];
            if (item && choiceId in item) {
              item[choiceId] = (item[choiceId] ?? 0) + 1;
            }
          }
          return {
            vote_id: vote.id,
            world_id: vote.worldId,
            title: safeText(vote.title),
            about: safeText(vote.about),
            items: safeText(JSON.stringify(vote.items)),
            only: (vote.only ?? []).join("|"),
            needed: vote.needed ?? "",
            closes_at: iso(vote.closesAt),
            closed_at: vote.closedAt ? iso(vote.closedAt) : "",
            state: closed ? "closed" : "open",
            voters: new Set(mine.map(({ actorId }) => actorId)).size,
            counts: JSON.stringify(counts),
          };
        }),
      ),
      writeCsv(
        folder,
        "vote_choices.csv",
        ["vote_id", "participant_id", "seat", "item", "choice", "chosen_at"],
        voteChoices.map((choice) => {
          const vote = votes.find(({ id }) => id === choice.voteId);
          return {
            vote_id: choice.voteId,
            participant_id: vote ? ownerOf(vote.worldId, choice.actorId) : "",
            seat: seatLabel(choice.actorId),
            item: safeText(choice.itemId),
            choice: safeText(choice.choiceId),
            chosen_at: iso(choice.chosenAt),
          };
        }),
      ),
    );
  }
  const raised = events.filter(({ type }) => type === "motion.raised");
  if (raised.length > 0) {
    files.push(
      writeCsv(
        folder,
        "motions.csv",
        ["world_id", "motion", "participant_id", "seat", "at"],
        raised.map((event) => ({
          world_id: event.worldId,
          motion: safeText(String((event.payload as { motionId: string }).motionId)),
          participant_id: event.participantId ?? "",
          seat: seatLabel(event.actorId),
          at: iso(event.occurredAt),
        })),
      ),
    );
  }

  if (watchedItems.length > 0) {
    files.push(
      writeCsv(
        folder,
        "placed.csv",
        ["world_id", "item", "source", "under", "at", "written", "content_id", "skipped"],
        watchedItems.map((item) => ({
          world_id: item.worldId,
          item: safeText(item.ref),
          source: item.source,
          under: actorLabel(item.actorId),
          at: iso(item.at),
          written: item.contentId ? "true" : "false",
          content_id: item.contentId ?? "",
          skipped: item.skipped && item.contentId === null ? item.skipped : "",
        })),
      ),
    );
  }

  if (contextNotes.length > 0) {
    files.push(
      writeCsv(
        folder,
        "context_notes.csv",
        [
          "study_version",
          "note",
          "content_id",
          "body",
          "offset_ms",
          "base_helpful",
          "base_not_helpful",
          "conditions",
          "class",
        ],
        contextNotes.map((note) => ({
          study_version: versionNumber.get(note.studyVersionId),
          note: safeText(note.ref),
          content_id: note.contentId,
          body: safeText(note.body),
          offset_ms: note.offsetMs,
          base_helpful: note.baseHelpful,
          base_not_helpful: note.baseNotHelpful,
          conditions: note.conditions.join("|"),
          class: safeText(note.class),
        })),
      ),
    );
  }

  if (autoRules.length > 0) {
    files.push(
      writeCsv(
        folder,
        "auto_rules.csv",
        [
          "study_version",
          "rule",
          "position",
          "on",
          "match",
          "action",
          "moderator",
          "after_ms",
          "message",
          "hold_outcome",
          "conditions",
          "class",
        ],
        autoRules.map((rule) => ({
          study_version: versionNumber.get(rule.studyVersionId),
          rule: safeText(rule.ref),
          position: rule.position,
          on: rule.on,
          match: safeText(rule.match),
          action: rule.action,
          moderator: safeText(actorById.get(rule.actorId)?.username),
          after_ms: rule.afterMs,
          message: safeText(rule.message),
          hold_outcome: rule.holdOutcome ?? "",
          conditions: rule.conditions.join("|"),
          class: safeText(rule.class),
        })),
      ),
    );
  }

  if (appealAnswers.length > 0) {
    files.push(
      writeCsv(
        folder,
        "appeal_answers.csv",
        ["study_version", "action", "moderator", "after_ms", "message", "conditions", "class"],
        appealAnswers.map((answer) => ({
          study_version: versionNumber.get(answer.studyVersionId),
          action: answer.action,
          moderator: safeText(actorById.get(answer.actorId)?.username),
          after_ms: answer.afterMs,
          message: safeText(answer.message),
          conditions: answer.conditions.join("|"),
          class: safeText(answer.class),
        })),
      ),
    );
  }

  if (bans.length > 0) {
    files.push(
      writeCsv(
        folder,
        "bans.csv",
        [
          "study_version",
          "user",
          "moderator",
          "offset_ms",
          "reason",
          "space",
          "conditions",
          "class",
        ],
        bans.map((ban) => ({
          study_version: versionNumber.get(ban.studyVersionId),
          user: safeText(actorById.get(ban.bannedActorId)?.username),
          moderator: safeText(actorById.get(ban.actorId)?.username),
          offset_ms: ban.offsetMs,
          reason: safeText(ban.reason),
          space: ban.spaceId ? safeText(spaceById.get(ban.spaceId)?.key) : "",
          conditions: ban.conditions.join("|"),
          class: safeText(ban.class),
        })),
      ),
    );
  }

  if (reportAnswers.length > 0) {
    files.push(
      writeCsv(
        folder,
        "report_answers.csv",
        [
          "study_version",
          "user",
          "action",
          "moderator",
          "after_ms",
          "message",
          "conditions",
          "class",
        ],
        reportAnswers.map((answer) => ({
          study_version: versionNumber.get(answer.studyVersionId),
          user: answer.reportedActorId
            ? safeText(actorById.get(answer.reportedActorId)?.username)
            : "",
          action: answer.action,
          moderator: safeText(actorById.get(answer.actorId)?.username),
          after_ms: answer.afterMs,
          message: safeText(answer.message),
          conditions: answer.conditions.join("|"),
          class: safeText(answer.class),
        })),
      ),
    );
  }

  if (flagAnswers.length > 0) {
    files.push(
      writeCsv(
        folder,
        "flag_answers.csv",
        [
          "study_version",
          "content_id",
          "action",
          "moderator",
          "after_ms",
          "message",
          "conditions",
          "class",
        ],
        flagAnswers.map((answer) => ({
          study_version: versionNumber.get(answer.studyVersionId),
          content_id: answer.contentId ?? "",
          action: answer.action,
          moderator: safeText(actorById.get(answer.actorId)?.username),
          after_ms: answer.afterMs,
          message: safeText(answer.message),
          conditions: answer.conditions.join("|"),
          class: safeText(answer.class),
        })),
      ),
    );
  }

  // Being on a stream, on a live stream site (ADR 112).
  const streamSpells = worldIds.length
    ? await db
        .select()
        .from(schema.streamSpells)
        .where(inArray(schema.streamSpells.worldId, worldIds))
        .orderBy(asc(schema.streamSpells.joinedAt))
    : [];
  if (streamSpells.length > 0) {
    files.push(
      writeCsv(
        folder,
        "stream_spells.csv",
        [
          "participant_id",
          "world_id",
          "content_id",
          "visit",
          "joined_at",
          "joined_seconds_in",
          "left_at",
          "left_seconds_in",
        ],
        streamSpells.map((spell) => ({
          participant_id: ownerOf(spell.worldId, spell.actorId),
          world_id: spell.worldId,
          content_id: spell.contentId,
          visit: spell.visit,
          joined_at: iso(spell.joinedAt),
          joined_seconds_in: spell.joinedSecondsIn,
          left_at: iso(spell.lastSeenAt),
          left_seconds_in: spell.lastSecondsIn,
        })),
      ),
    );
  }

  const beatRuns = worldIds.length
    ? await db
        .select()
        .from(schema.beatRuns)
        .where(inArray(schema.beatRuns.worldId, worldIds))
        .orderBy(asc(schema.beatRuns.dueAt))
    : [];
  if (beatRuns.length > 0) {
    files.push(
      writeCsv(
        folder,
        "beat_runs.csv",
        [
          "participant_id",
          "world_id",
          "beat",
          "run",
          "status",
          "trigger",
          "triggered_at",
          "due_at",
          "decided_at",
          "reason",
          "actor",
          "content_id",
          "target_content_id",
          "wording",
          "cost_usd",
          "writing",
        ],
        beatRuns.map((run) => ({
          participant_id: ownerOf(run.worldId, run.forActorId),
          world_id: run.worldId,
          beat: run.beat,
          run: run.run,
          status: run.status,
          trigger: JSON.stringify(run.trigger),
          triggered_at: iso(run.triggeredAt),
          due_at: iso(run.dueAt),
          decided_at: run.decidedAt ? iso(run.decidedAt) : "",
          reason: safeText(run.reason),
          actor: run.actorId ? safeText(actorById.get(run.actorId)?.username) : "",
          content_id: run.contentId ?? "",
          target_content_id: run.targetContentId ?? "",
          wording: safeText((run.writing as { mode?: string } | null)?.mode),
          cost_usd: (run.writing as { costUsd?: number } | null)?.costUsd ?? "",
          writing: run.writing ? safeText(JSON.stringify(run.writing)) : "",
        })),
      ),
    );
  }

  // A live stream's chat (ADR 113): what was said in a world, and what went by in each spell.
  const chatLines = content.filter(({ kind }) => kind === "chat");
  const chatNotes = worldIds.length
    ? await db
        .select()
        .from(schema.notifications)
        .where(
          and(
            inArray(schema.notifications.worldId, worldIds),
            inArray(schema.notifications.type, ["remove", "timeout", "pin"]),
          ),
        )
    : [];
  const notesByWorld = Map.groupBy(chatNotes, ({ worldId }) => worldId);
  // A stream began its `minutesIn` before the visit it's on did (ADR 112). A spell alone gives
  // that only to the second, so the visit is used where it's there.
  const visits = worldIds.length
    ? await db.select().from(schema.visits).where(inArray(schema.visits.worldId, worldIds))
    : [];
  const visitOf = new Map(
    visits.map((visit) => [`${visit.worldId}:${visit.actorId}:${visit.number}`, visit]),
  );
  const startOf = (spell: (typeof streamSpells)[number]) => {
    const visit = visitOf.get(`${spell.worldId}:${spell.actorId}:${spell.visit}`);
    const stream = contentById.get(spell.contentId)?.stream as { minutesIn?: number } | null;
    return visit && typeof stream?.minutesIn === "number"
      ? visit.startedAt.getTime() - stream.minutesIn * 60_000
      : streamStartMs(spell);
  };
  const said = chatLines
    .filter((line) => line.worldId && worldIds.includes(line.worldId))
    .sort(
      (a, b) =>
        (a.visibleAt?.getTime() ?? 0) - (b.visibleAt?.getTime() ?? 0) || a.id.localeCompare(b.id),
    );
  // Looked up by stream, so a long chat seen by many people isn't gone through once for each.
  const on = (worldId: string | null, streamId: string | null) => `${worldId}:${streamId}`;
  const scriptedByStream = Map.groupBy(
    chatLines.filter(({ worldId }) => worldId === null),
    ({ parentId }) => parentId,
  );
  const saidByStream = Map.groupBy(said, ({ worldId, parentId }) => on(worldId, parentId));
  const spellsByStream = Map.groupBy(streamSpells, ({ worldId, contentId }) =>
    on(worldId, contentId),
  );
  const exportedAt = new Date();
  if (said.length > 0) {
    const beatOf = new Map(
      beatRuns.flatMap((run) => (run.contentId ? [[run.contentId, run]] : [])),
    );
    files.push(
      writeCsv(
        folder,
        "chat.csv",
        CHAT_COLUMNS,
        said.map((line) => {
          const worldId = line.worldId as string;
          // The spell it was said in, for which visit's showing of the stream this was.
          const spells = spellsByStream.get(on(worldId, line.parentId)) ?? [];
          const spell =
            spells.findLast(({ joinedAt }) => line.visibleAt && joinedAt <= line.visibleAt) ??
            spells[0];
          return {
            participant_id: ownerOf(worldId, line.authorActorId),
            world_id: worldId,
            content_id: line.id,
            stream_id: line.parentId ?? "",
            stream_ref: contentById.get(line.parentId ?? "")?.sourceRef ?? "",
            from: participantByActor.has(line.authorActorId) ? "participant" : "cast",
            author: actorLabel(line.authorActorId),
            said_at: iso(line.visibleAt),
            seconds_in:
              spell && line.visibleAt
                ? seconds((line.visibleAt.getTime() - startOf(spell)) / 1000)
                : "",
            text: safeText(line.body),
            beat: beatOf.get(line.id)?.beat ?? "",
            removed_at: iso(removedAt(line.id, notesByWorld.get(worldId) ?? [], exportedAt)),
          };
        }),
      ),
    );
  }
  // A spell at a time, so a long chat seen by many people is never all in memory.
  // The folder may hold an earlier export, and this file is added to, not written whole.
  rmSync(path.join(folder, "chat_seen.csv"), { force: true });
  let seenStarted = false;
  for (const spell of streamSpells) {
    const participantId = participantByActor.get(spell.actorId);
    const assignment = assignments.findLast((a) => a.participantId === participantId);
    const rows = linesSeen(spell, {
      startMs: startOf(spell),
      scripted: scriptedByStream.get(spell.contentId) ?? [],
      said: saidByStream.get(on(spell.worldId, spell.contentId)) ?? [],
      notes: notesByWorld.get(spell.worldId) ?? [],
      condition: assignment ? (conditionById.get(assignment.conditionId)?.key ?? "") : "",
    }).map(({ line, secondsIn, removedSecondsIn, pinnedSecondsIn }) => ({
      participant_id: ownerOf(spell.worldId, spell.actorId),
      world_id: spell.worldId,
      stream_id: spell.contentId,
      joined_at: iso(spell.joinedAt),
      content_id: line.id,
      source_ref: line.sourceRef ?? "",
      from:
        line.worldId === null
          ? "scripted"
          : participantByActor.has(line.authorActorId)
            ? "participant"
            : "cast",
      author: actorLabel(line.authorActorId),
      seconds_in: secondsIn,
      removed_seconds_in: removedSecondsIn ?? "",
      pinned_seconds_in: pinnedSecondsIn ?? "",
    }));
    if (rows.length === 0) {
      continue;
    }
    appendFileSync(
      path.join(folder, "chat_seen.csv"),
      stringify(rows, { header: !seenStarted, columns: CHAT_SEEN_COLUMNS }),
    );
    if (!seenStarted) {
      seenStarted = true;
      files.push("chat_seen.csv");
    }
  }

  // What beats asked in the feed, and what was answered (ADR 89). A row for each question each
  // time it was asked, answered or not, so who was asked is known as well as who answered.
  const asks = worldIds.length
    ? await db
        .select()
        .from(schema.beatAsks)
        .where(inArray(schema.beatAsks.worldId, worldIds))
        .orderBy(asc(schema.beatAsks.dueAt))
    : [];
  if (asks.length > 0) {
    const runOf = new Map(beatRuns.map((run) => [run.id, run.run]));
    files.push(
      writeCsv(
        folder,
        "answers.csv",
        [
          "participant_id",
          "seat",
          "world_id",
          "beat",
          "run",
          "question",
          "text",
          "type",
          "answer",
          "status",
          "asked_at",
          "answered_at",
          "took_ms",
        ],
        asks.flatMap((ask) =>
          (ask.questions as AskedQuestion[]).map((question) => {
            const answer = (ask.answers as Record<string, QuestionAnswer> | null)?.[question.id];
            return {
              participant_id: ownerOf(ask.worldId, ask.recipientActorId),
              // A stand-in, asked in a simulated world as a participant would be (ADR 121).
              seat:
                actorById.get(ask.recipientActorId)?.driver === "outside"
                  ? actorLabel(ask.recipientActorId)
                  : "",
              world_id: ask.worldId,
              beat: ask.beat,
              run: runOf.get(ask.beatRunId) ?? "",
              question: question.id,
              text: safeText(question.text),
              type: question.type,
              // Several choices go in one cell, with " | " between them.
              answer:
                answer === undefined
                  ? ""
                  : Array.isArray(answer)
                    ? safeText(answer.join(" | "))
                    : typeof answer === "number"
                      ? answer
                      : safeText(answer),
              status: ask.answeredAt ? "answered" : ask.dismissedAt ? "put aside" : "unanswered",
              asked_at: iso(ask.dueAt),
              answered_at: ask.answeredAt ? iso(ask.answeredAt) : "",
              took_ms: ask.tookMs ?? "",
            };
          }),
        ),
      ),
    );
  }

  if (removals.length > 0) {
    files.push(
      writeCsv(
        folder,
        "removals.csv",
        ["study_version", "content_id", "moderator", "offset_ms", "reason", "conditions", "class"],
        removals.map((removal) => ({
          study_version: versionNumber.get(removal.studyVersionId),
          content_id: removal.contentId,
          moderator: safeText(actorById.get(removal.actorId)?.username),
          offset_ms: removal.offsetMs,
          reason: safeText(removal.reason),
          conditions: removal.conditions.join("|"),
          class: safeText(removal.class),
        })),
      ),
    );
  }

  if (labels.length > 0) {
    files.push(
      writeCsv(
        folder,
        "labels.csv",
        [
          "study_version",
          "content_id",
          "moderator",
          "offset_ms",
          "label",
          "hides",
          "reason",
          "conditions",
          "class",
        ],
        labels.map((labeling) => ({
          study_version: versionNumber.get(labeling.studyVersionId),
          content_id: labeling.contentId,
          moderator: safeText(actorById.get(labeling.actorId)?.username),
          offset_ms: labeling.offsetMs,
          label: safeText(labeling.label),
          hides: labeling.hides ? "true" : "",
          reason: safeText(labeling.reason),
          conditions: labeling.conditions.join("|"),
          class: safeText(labeling.class),
        })),
      ),
    );
  }

  if (spaces.length > 0) {
    files.push(
      writeCsv(
        folder,
        "spaces.csv",
        [
          "study_version",
          "key",
          "name",
          "description",
          "rules",
          "picture",
          "starts_joined",
          "conditions",
          "class",
          "banner",
          "accent",
          "members",
          "post_flair",
          "user_flair",
          "require_post_flair",
        ],
        spaces.map((space) => ({
          study_version: versionNumber.get(space.studyVersionId),
          key: safeText(space.key),
          name: safeText(space.name),
          description: safeText(space.description),
          rules: safeText(space.rules),
          picture: safeText(space.picture),
          banner: safeText(space.banner),
          accent: safeText(space.accent),
          members: space.baseMembers ?? "",
          post_flair: space.postFlair.map(({ text }) => safeText(text)).join("|"),
          user_flair: space.userFlair.map(({ text }) => safeText(text)).join("|"),
          require_post_flair: space.requirePostFlair ? "true" : "",
          starts_joined: String(space.startsJoined),
          conditions: space.conditions.join("|"),
          class: safeText(space.class),
        })),
      ),
    );
  }

  // Each version's preview page items (ADR 131), as it saved them, so the `item` that
  // site_page.item_opened and site_page.action_pressed name can be looked up.
  const previewItems = versions.flatMap((version) =>
    ((version.previewItems ?? []) as PreviewItemDefinition[]).map((item) => ({
      version: version.version,
      item,
    })),
  );
  if (previewItems.length > 0) {
    files.push(
      writeCsv(
        folder,
        "preview_items.csv",
        [
          "study_version",
          "page",
          "item",
          "title",
          "subtitle",
          "badge",
          "detail",
          "actor",
          "conditions",
        ],
        previewItems.map(({ version, item }) => ({
          study_version: version,
          page: safeText(item.page),
          item: safeText(item.ref),
          title: safeText(item.title),
          subtitle: safeText(item.subtitle),
          badge: safeText(item.badge),
          detail: safeText(item.detail),
          actor: safeText(item.actor),
          conditions: item.conditions.join("|"),
        })),
      ),
    );
  }

  // Every assignment, in order, so an adaptive design's stages can each be analyzed.
  if (assignments.some(({ decisionPoint }) => decisionPoint !== null)) {
    files.push(
      writeCsv(
        folder,
        "assignments.csv",
        [
          "participant_id",
          "stage",
          "decision_point",
          "condition",
          "method",
          "probability",
          "group",
          "measures",
          "assigned_at",
        ],
        participants.flatMap((participant) =>
          assignments
            .filter(({ participantId }) => participantId === participant.id)
            .map((assignment, stage) => {
              const details = assignment.details as { group?: string | null; measures?: object };
              return {
                participant_id: participant.id,
                stage,
                decision_point: assignment.decisionPoint ?? "",
                condition: conditionById.get(assignment.conditionId)?.key ?? "",
                method: assignment.method,
                probability: assignment.probability,
                group: safeText(details.group ?? ""),
                measures: details.measures ? JSON.stringify(details.measures) : "",
                assigned_at: iso(assignment.assignedAt),
              };
            }),
        ),
      ),
    );
  }

  const conditionColumns = [...new Set(conditions.flatMap((c) => Object.keys(c.factors as object)))]
    .sort()
    .map((factor) => `factor_${factor}`);

  files.push(
    writeCsv(
      folder,
      "participants.csv",
      [
        "participant_id",
        "study_version",
        "condition",
        ...conditionColumns,
        "assignment_method",
        "assignment_probability",
        "assignment_details",
        "status",
        "enrolled_at",
        "world_id",
        "world_started_at",
        "world_values",
        "reached_flow_step",
      ],
      participants.map((participant) => {
        const assignment = assignments.findLast((a) => a.participantId === participant.id);
        const condition = assignment ? conditionById.get(assignment.conditionId) : undefined;
        const membership = membershipByParticipant.get(participant.id);
        const world = membership ? worldById.get(membership.worldId) : undefined;
        const factors = (condition?.factors ?? {}) as Record<string, string>;

        return {
          participant_id: participant.id,
          study_version: assignment ? versionNumber.get(assignment.studyVersionId) : "",
          condition: condition?.key ?? "",
          ...Object.fromEntries(
            Object.entries(factors).map(([factor, level]) => [`factor_${factor}`, level]),
          ),
          assignment_method: assignment?.method ?? "",
          assignment_probability: assignment?.probability ?? "",
          assignment_details: JSON.stringify(assignment?.details ?? {}),
          status: participant.status,
          enrolled_at: iso(participant.enrolledAt),
          world_id: membership?.worldId ?? "",
          world_started_at: iso(world?.startedAt),
          world_values: JSON.stringify(world?.values ?? {}),
          reached_flow_step: participant.flowPosition,
        };
      }),
    ),
  );

  // Each participant's final settings: every setting on the settings pages their condition had,
  // with the default for any they never changed. Only when the study has settings pages at all.
  const settingsRows: Record<string, unknown>[] = [];
  let hasSettingsPages = false;
  const choices = participantIds.length
    ? await db
        .select()
        .from(schema.siteSettingChoices)
        .where(inArray(schema.siteSettingChoices.participantId, participantIds))
    : [];
  const choiceOf = new Map(
    choices.map((choice) => [`${choice.participantId}|${choice.page}|${choice.setting}`, choice]),
  );
  for (const participant of participants) {
    const assignment = assignments.findLast((a) => a.participantId === participant.id);
    const condition = assignment ? conditionById.get(assignment.conditionId) : undefined;
    const version = assignment && versions.find(({ id }) => id === assignment.studyVersionId);
    if (!condition || !version) {
      continue;
    }
    const settings = studySettingsSchema.parse(version.settings);
    const pages = version.pages as Record<string, string>;
    for (const key of settingsPagesFor(layoutFor(settings))) {
      const page = resolveSettingsPage(settings, pages, condition.key, key);
      if (!page) {
        continue;
      }
      hasSettingsPages = true;
      for (const setting of page.groups.flatMap((group) => group.settings)) {
        const chosen = choiceOf.get(`${participant.id}|${key}|${setting.key}`);
        const valid = chosen !== undefined && settingValueValid(setting, chosen.value);
        settingsRows.push({
          participant_id: participant.id,
          condition: condition.key,
          page: key,
          setting: setting.key,
          value: String(valid ? chosen.value : setting.default),
          changed: String(valid),
          changed_at: valid ? iso(chosen.changedAt) : "",
        });
      }
    }
  }
  if (hasSettingsPages) {
    files.push(
      writeCsv(
        folder,
        "site_settings.csv",
        ["participant_id", "condition", "page", "setting", "value", "changed", "changed_at"],
        settingsRows,
      ),
    );
  }

  files.push(
    writeCsv(
      folder,
      "summary.csv",
      [
        "participant_id",
        "condition",
        "status",
        "sessions",
        "pages_viewed",
        "active_ms",
        "posts_created",
        "comments_created",
        "content_liked",
        "like_actions",
        "content_flagged",
        "flag_actions",
        "content_upvoted",
        "content_downvoted",
        "vote_actions",
        "spaces_joined",
        "spaces_left",
        "sort_changes",
        "actors_followed",
        "actors_blocked",
        "actors_reported",
        "content_views",
        "dwell_ms",
        "views_excluded",
      ],
      participants.map((participant) => {
        const assignment = assignments.findLast((a) => a.participantId === participant.id);
        const summary = summarizeEvents(eventsByParticipant.get(participant.id) ?? [], options);
        return {
          participant_id: participant.id,
          condition: assignment ? conditionById.get(assignment.conditionId)?.key : "",
          status: participant.status,
          sessions: summary.sessions,
          pages_viewed: summary.pagesViewed,
          active_ms: summary.activeMs,
          posts_created: summary.postsCreated,
          comments_created: summary.commentsCreated,
          content_liked: summary.contentLiked,
          like_actions: summary.likeActions,
          content_flagged: summary.contentFlagged,
          content_upvoted: summary.contentUpvoted,
          content_downvoted: summary.contentDownvoted,
          vote_actions: summary.voteActions,
          spaces_joined: summary.spacesJoined,
          spaces_left: summary.spacesLeft,
          sort_changes: summary.sortChanges,
          flag_actions: summary.flagActions,
          actors_followed: summary.actorsFollowed,
          actors_blocked: summary.actorsBlocked,
          actors_reported: summary.actorsReported,
          content_views: summary.contentViews,
          dwell_ms: summary.dwellMs,
          views_excluded: summary.viewsExcluded,
        };
      }),
    ),
  );

  files.push(
    writeCsv(
      folder,
      "events.csv",
      [
        "event_id",
        "type",
        "participant_id",
        "study_version",
        "condition",
        "source",
        "actor",
        "target_content_id",
        "target_content_ref",
        "target_actor",
        "dwell_ms",
        "payload",
        "occurred_at",
        "recorded_at",
        "ms_since_world_start",
      ],
      events.map((event) => {
        const stored = event.payload as Record<string, unknown>;
        const payload =
          "ipAddress" in stored
            ? { ...stored, ipAddress: unsealed(stored.ipAddress, options.openSealed) }
            : stored;
        const world = worldById.get(event.worldId);
        return {
          event_id: event.id,
          type: event.type,
          participant_id: event.participantId ?? "",
          study_version: versionNumber.get(event.studyVersionId),
          condition: event.conditionId ? conditionById.get(event.conditionId)?.key : "",
          source: event.source,
          actor: actorLabel(event.actorId),
          target_content_id: event.targetContentId ?? "",
          target_content_ref: event.targetContentId
            ? (contentById.get(event.targetContentId)?.sourceRef ?? "")
            : "",
          target_actor: actorLabel(event.targetActorId),
          dwell_ms: payload.dwellMs ?? "",
          payload: JSON.stringify(payload),
          occurred_at: iso(event.occurredAt),
          recorded_at: iso(event.recordedAt),
          ms_since_world_start: world ? event.occurredAt.getTime() - world.startedAt.getTime() : "",
        };
      }),
    ),
  );

  files.push(
    writeCsv(
      folder,
      "impressions.csv",
      [
        "impression_id",
        "participant_id",
        "condition",
        "surface",
        "space",
        "sort",
        "ranker",
        "ranker_version",
        "comment_order",
        "comment_order_version",
        "comment_sort",
        "seed",
        "fallback_used",
        "shown_at",
        "karma_shown",
        "reactions",
        "position",
        "content_id",
        "content_ref",
        "pinned",
        "comment_ids",
        "removed",
        "removed_comment_ids",
        "labels",
        "labeled_comment_ids",
        "folded_comment_ids",
        "context_note",
      ],
      impressions.flatMap((impression) =>
        (
          impression.items as {
            contentId: string;
            position: number;
            pinned?: boolean;
            commentIds?: string[];
            removed?: boolean;
            removedCommentIds?: string[];
            labels?: string[];
            labeledCommentIds?: string[];
            foldedCommentIds?: string[];
            contextNote?: string;
          }[]
        ).map((item) => ({
          impression_id: impression.id,
          participant_id: ownerOf(impression.worldId, impression.viewerActorId),
          condition: impression.conditionId ? conditionById.get(impression.conditionId)?.key : "",
          surface: impression.surface,
          space: impression.spaceId ? (spaceById.get(impression.spaceId)?.key ?? "") : "",
          sort: impression.sort ?? "",
          ranker: impression.ranker,
          ranker_version: impression.rankerVersion,
          comment_order: impression.commentOrder ?? "",
          comment_order_version: impression.commentOrderVersion ?? "",
          comment_sort: impression.commentSort ?? "",
          seed: impression.seed ?? "",
          fallback_used: impression.fallbackUsed,
          shown_at: iso(impression.shownAt),
          karma_shown: impression.karmaShown ? JSON.stringify(impression.karmaShown) : "",
          reactions: impression.reactions ?? "",
          position: item.position,
          content_id: item.contentId,
          content_ref: contentById.get(item.contentId)?.sourceRef ?? "",
          pinned: item.pinned ?? false,
          comment_ids: (item.commentIds ?? []).join("|"),
          removed: item.removed ?? false,
          removed_comment_ids: (item.removedCommentIds ?? []).join("|"),
          labels: safeText((item.labels ?? []).join("|")),
          labeled_comment_ids: (item.labeledCommentIds ?? []).join("|"),
          folded_comment_ids: (item.foldedCommentIds ?? []).join("|"),
          context_note: item.contextNote ?? "",
        })),
      ),
    ),
  );

  files.push(
    writeCsv(
      folder,
      "content.csv",
      [
        "content_id",
        "study_version",
        "origin",
        "participant_id",
        "world_id",
        "withdrawn",
        "kind",
        "source_ref",
        "parent_id",
        "author",
        "title",
        "body",
        "space",
        "link",
        "pinned_on",
        "locked",
        "tags",
        "poll",
        "flair",
        "crosspost_of",
        "repost_of",
        "quote_of",
        "base_reposts",
        "base_quotes",
        "ad",
        "ad_why",
        "base_views",
        "lasts_ms",
        "liked_by",
        "place",
        "stream",
        "tagged",
        "highlight",
        "close_friends",
        "to",
        "media",
        "provenance",
        "offset_ms",
        "visible_at",
        "base_likes",
        "base_ups",
        "base_downs",
        "conditions",
        "class",
        "watched",
      ],
      content.map((item) => ({
        content_id: item.id,
        study_version: versionNumber.get(item.studyVersionId),
        origin: !item.worldId
          ? "scripted"
          : actorById.get(item.authorActorId)?.driver === "outside"
            ? "outside"
            : "world",
        participant_id: item.worldId
          ? ownerOf(item.worldId, item.authorActorId, item.recipientActorId)
          : "",
        world_id: item.worldId ?? "",
        withdrawn: item.withdrawnAt ? "true" : "",
        kind: item.kind,
        source_ref: item.sourceRef ?? "",
        parent_id: item.parentId ?? "",
        author: actorLabel(item.authorActorId),
        title: safeText(item.title),
        body: safeText(item.body),
        space: item.spaceId ? (spaceById.get(item.spaceId)?.key ?? "") : "",
        link: safeText(item.linkUrl),
        pinned_on: item.pinnedOn.join("|"),
        locked: item.locked ? "true" : "",
        tags: item.tags.join("|"),
        poll: item.poll ? safeText(JSON.stringify(item.poll)) : "",
        flair: safeText(item.flair),
        crosspost_of: item.crosspostOf ?? "",
        repost_of: item.repostOf ?? "",
        quote_of: item.quoteOf ?? "",
        base_reposts: item.baseReposts,
        base_quotes: item.baseQuotes,
        ad: safeText(item.adLabel),
        ad_why: safeText(item.adWhy),
        base_views: item.baseViews,
        lasts_ms: item.lastsMs ?? "",
        liked_by: item.likedByActorId ? actorLabel(item.likedByActorId) : "",
        place: safeText(item.place),
        stream: item.stream ? JSON.stringify(item.stream) : "",
        tagged: [
          ...item.taggedActorIds.map(actorLabel),
          ...(item.tagsParticipant ? [PARTICIPANT_TAG] : []),
        ].join("|"),
        highlight: safeText(item.highlight),
        close_friends: item.closeFriends ? "true" : "",
        to: item.recipientActorId ? actorLabel(item.recipientActorId) : "",
        media: item.attachments.map(({ key }) => key).join("|"),
        provenance: provenanceLabel(item.provenance),
        offset_ms: item.offsetMs ?? "",
        visible_at: iso(item.visibleAt),
        base_likes: item.baseLikes,
        base_ups: item.baseUps,
        base_downs: item.baseDowns,
        conditions: item.conditions.join("|"),
        class: safeText(item.class),
        watched: safeText(item.watched),
      })),
    ),
  );

  if (options.includeRecruitmentIds) {
    files.push(
      writeCsv(
        folder,
        "recruitment_ids.csv",
        ["participant_id", "source", "external_id"],
        participants.map((participant) => ({
          participant_id: participant.id,
          source: participant.source,
          external_id: unsealed(
            participant.externalIdSealed ?? participant.externalId,
            options.openSealed,
          ) as string,
        })),
      ),
    );
  }

  writeFileSync(
    path.join(folder, "codebook.md"),
    buildCodebook({
      slug,
      versions: versions.map((version) => ({
        version: version.version,
        contentHash: version.contentHash,
        frozenAt: version.frozenAt,
        settings: studySettingsSchema.parse(version.settings),
      })),
      eventTypes: [...new Set(events.map((event) => event.type))].sort(),
      deletions,
      launches: launches.map((launch) => ({
        action: launch.action,
        version: launch.versionId ? versionNumber.get(launch.versionId) : undefined,
        at: launch.at,
      })),
      pilots: pilotIds.size,
      counts: {
        participants: participants.length,
        completed: participants.filter(({ status }) => status === "completed").length,
        events: events.length,
        impressions: impressions.length,
      },
      options,
      exportedAt: new Date(),
    }),
  );
  files.push("codebook.md");

  return {
    status: "exported",
    participants: participants.length,
    events: events.length,
    impressions: impressions.length,
    files,
  };
}

const FILE_DOCS: Record<string, [string, string][]> = {
  "participants.csv": [
    ["participant_id", "This participant's ID, specific to this study"],
    ["study_version", "Which frozen version they were enrolled in"],
    ["condition", "Their current condition"],
    ["factor_*", "That condition's level on each design factor, if the study labels factors"],
    ["assignment_method", "uniform or blocked"],
    ["assignment_probability", "The overall chance of this condition, from its weight"],
    ["assignment_details", "For blocked assignment: position, block, and position in block"],
    ["status", "active, or completed if they reached the end. Active can mean they never returned"],
    ["enrolled_at, world_started_at", "When they enrolled, and when their timeline started"],
    [
      "world_values",
      "The named values of their world, as JSON, where its worlds were made on request. {} otherwise",
    ],
    [
      "world_id",
      "Their world. In a shared world, everyone with the same world_id was together, and saw each other",
    ],
    ["reached_flow_step", "Which flow step they completed up to, counting from 0"],
  ],
  "site_settings.csv": [
    [
      "participant_id",
      "This participant's ID. One row for each setting on each settings page their condition had, such as Notifications, so a setting they never touched is listed with its default. Only present if the study has settings pages",
    ],
    ["condition", "Their condition"],
    ["page, setting", "The settings page's key and the setting's key on it"],
    [
      "value",
      "What the setting was at the end: true or false for a switch, or the words of a choice. The default if they never changed it",
    ],
    [
      "changed",
      "true if they ever changed it, even if they changed it back to the default; false if they never did",
    ],
    [
      "changed_at",
      "When they last changed it. Empty if they didn't. Every change is in events.csv as site_page.setting_changed",
    ],
  ],
  "summary.csv": [
    ["content_liked, content_flagged", "What was still liked or flagged at the end, after undoing"],
    ["like_actions, flag_actions", "Every like or flag click, including ones later undone"],
    ["content_upvoted, content_downvoted", "What they'd voted up or down at the end"],
    ["vote_actions", "Every vote click, including changing or taking back a vote"],
    ["actors_*", "Actors followed, blocked, or reported at the end"],
    ["active_ms", "Time the tab was in front, added up from heartbeats. Approximate"],
    ["content_views, dwell_ms", "Views of content and total time, within any limits below"],
    ["views_excluded", "Views left out by those limits"],
  ],
  "events.csv": [
    ["type", "What happened. See the event types below"],
    ["source", "participant, script, llm, researcher, or system"],
    ["actor", "Who did it: a username, or participant:<id> for a participant"],
    ["target_content_ref", "The ID in the study definition, if the target is scripted"],
    ["dwell_ms", "For content.viewed, the raw time on screen in milliseconds, with no filtering"],
    ["payload", "All details for this event type, as JSON"],
    ["occurred_at", "When it happened, by the participant's browser clock, which can be wrong"],
    ["recorded_at", "When the server received it"],
    ["ms_since_world_start", "occurred_at relative to when their timeline started"],
  ],
  "impressions.csv": [
    ["impression_id", "One showing of a feed or profile. It has one row per post"],
    [
      "surface",
      "Where it was shown: feed (the home feed), following, space, post (its own page), profile, saved, hidden, tag (a hashtag's page), place, tagged (someone's Tagged tab), replies (someone's Replies tab, with only their replies), explore, or search (a search's results: only the posts on the tab they were on, so the first few on Top and none on People or Communities)",
    ],
    ["space", "On a space's page, which space"],
    ["sort", "An order the participant chose. Empty means the study's own order"],
    ["ranker, ranker_version", "What ordered it. See how orders are worked out, below"],
    [
      "comment_order, comment_order_version",
      "What ordered its comments. See how orders are worked out, below",
    ],
    [
      "karma_shown",
      "On a platform with karma, the number shown for each author, as JSON, by username. The participant is viewer",
    ],
    [
      "reactions",
      "In a shared world, whose votes, likes, poll choices and karma the counts shown included: everyone in the world, or only the participant's own (with the study's numbers and scripted reactions either way). Empty in a world of one, where they're the same",
    ],
    ["comment_sort", "An order for comments the participant chose. Empty means the study's own"],
    ["seed", "The random seed used, so a shuffled order can be reproduced"],
    ["position", "Its place in the list, from 0. Being listed doesn't mean it was looked at"],
    [
      "comment_ids",
      "Comments shown with it, separated by |. Empty in a list that leaves comments for each post's own page",
    ],
    [
      "removed",
      "1 if a moderator had removed this post by then, so a note was shown in its place. Its author still saw what they wrote",
    ],
    ["removed_comment_ids", "Which of comment_ids a moderator had removed by then"],
    [
      "labels",
      "The labels a moderator had put on this post by then, separated by |. Whether one covered it, and whether the participant pressed Show, are in labels.csv and events.csv",
    ],
    ["labeled_comment_ids", "Which of comment_ids had a label by then"],
    [
      "folded_comment_ids",
      "Which of comment_ids were folded for a score below the study's foldBelow, with a Show button. Pressing it is content.unfolded in events.csv. Their replies were folded with them",
    ],
    ["context_note", "The context note showing on it by then, by its ID in context_notes.csv"],
  ],
  "votes.csv": [
    [
      "vote_id",
      "A vote something outside Truman opened in a made world, for its people: participants, and stand-ins in a simulated world. Only present if a world has some",
    ],
    ["items", "Its items and their choices, as JSON"],
    [
      "only",
      "The pseudonyms of the only people it was for, separated by |. Empty if it was for everyone",
    ],
    ["needed", "How many voters it said it takes. Truman decides nothing from it"],
    [
      "state",
      "open or closed when you exported. It closes at closes_at, when it's closed early (closed_at), or when its world closes",
    ],
    [
      "counts",
      "For each item, how many chose each choice, as JSON, by each person's latest choice. Participants saw these only once it closed",
    ],
  ],
  "vote_choices.csv": [
    [
      "choice",
      "Each person's latest choice in each item of a vote. Every choice they made, earlier ones too, is vote.cast in events.csv. seat names a stand-in",
    ],
  ],
  "motions.csv": [
    [
      "motion",
      "Each time someone raised a motion, such as a recall, by its ID. It did nothing else in Truman. seat names a stand-in",
    ],
  ],
  "placed.csv": [
    [
      "item",
      "Every item the study scheduled from its watched.csv, or placed under a seat's name, by the id it was given. Nothing on the page marked them. Only present if a world has some",
    ],
    ["source", "script, from the study's watched.csv; or placed, under a seat's name"],
    ["under", "Whose name it was written under: a seat's username, or someone in the cast"],
    ["at", "When it was due, by the world's clock. What was written is stamped with this time"],
    [
      "written",
      "true once it was written, as content_id. false if it hadn't been written yet when you exported: skipped says why when it never will be, because its seat or world was paused or gone when it came due. An item is written the next time someone in its world loads a page after its time, so one with skipped empty was due but nothing had caught up yet",
    ],
  ],
  "context_notes.csv": [
    [
      "note",
      "A note on a post, as if readers had added context. What it says, and its starting ratings, are what the study wrote. Whether each was on screen is in impressions.csv, and ratings are content.note_rated in events.csv. Only present if a version has some",
    ],
    ["content_id", "The post it's on"],
    ["offset_ms", "When it appears, relative to the start"],
  ],
  "auto_rules.csv": [
    [
      "rule",
      "An automatic rule's ID, which moderation.rule_fired in events.csv names. The first in position order that matches applies. Only present if a version has some",
    ],
    [
      "match",
      "What it looks for: words and phrases, separated by |. One ending in * matches the start of a word",
    ],
    ["action", "confirm asks if they're sure. remove, warn, and hold happen after they post"],
    ["moderator", "Who it says did this, by username"],
    ["after_ms", "How long after they write it. For a hold, how long until it's decided"],
    ["hold_outcome", "How a hold ends: approve, or remove"],
  ],
  "appeal_answers.csv": [
    [
      "action",
      "What a moderator does about an appeal: uphold keeps the removal, restore puts it back. What each person wrote is moderation.appealed in events.csv. Only present if a version has some",
    ],
    ["moderator", "Who answers, by username"],
    ["after_ms", "How long after the appeal"],
    ["message", "What the answer says"],
  ],
  "bans.csv": [
    [
      "user",
      "Who a moderator bans at a set time. What they were written to post from then on doesn't appear, so it isn't in impressions.csv. A ban from answering a report is reaction.scheduled in events.csv instead. Only present if a version has some",
    ],
    ["moderator", "Who bans them, by username"],
    ["offset_ms", "When, relative to the start"],
    ["reason", "What the moderator says about why"],
    ["space", "The one space they're banned from, by key. Empty means everywhere"],
  ],
  "report_answers.csv": [
    [
      "user",
      "Who this is for reports of, by username. Empty means any report, unless one names who was reported. What happened for each person is reaction.scheduled in events.csv. Only present if a version has some",
    ],
    ["action", "answer sends a message. ban bans them, for this participant only"],
    ["moderator", "Who does it, by username"],
    ["after_ms", "How long after the report"],
    ["message", "What an answer says, or the reason for a ban"],
  ],
  "flag_answers.csv": [
    [
      "content_id",
      "What a moderator does when someone flags this. Empty means any flag, unless one names what was flagged. What happened for each person is reaction.scheduled in events.csv. Only present if a version has some",
    ],
    ["action", "remove takes it down. answer sends a message"],
    ["moderator", "Who does it, by username"],
    ["after_ms", "How long after the flag"],
    ["message", "What an answer says, or the reason for a removal"],
  ],
  "stream_spells.csv": [
    [
      "content_id",
      "A spell of being on a stream, on a live stream site: from opening a live channel to the last moment the page said it was still open, which it does every few seconds. Leaving and coming back starts a new row. The stream is a row of content.csv. Only present if someone watched one",
    ],
    ["visit", "Which of the participant's visits it was on, from 1"],
    ["joined_at, left_at", "When the spell began, and when the page was last heard from"],
    [
      "joined_seconds_in, left_seconds_in",
      "How far into the stream it was at each, in seconds. A stream runs on the real clock, so these differ by how long they stayed",
    ],
  ],
  "chat.csv": [
    [
      "participant_id",
      "Whose world a line was said in. One row for each line said in a stream's chat in a world: what a participant sent, and what the cast said to them through a beat. Scripted lines, which are the same for everyone, are rows of content.csv with kind chat. Only present if something was said",
    ],
    ["world_id", "The world it was said in"],
    ["content_id", "The line, in content.csv"],
    ["stream_id", "The stream it was said on, by its content_id"],
    ["stream_ref", "The stream's id in posts.csv"],
    ["from", "participant if they sent it, cast if a beat made it"],
    [
      "author",
      "Who said it: participant: and a study ID for a participant, a username for the cast",
    ],
    ["said_at", "When it was said"],
    [
      "seconds_in",
      "How far into the stream that was. A line a model wrote can be said a while after the beat that made it was due, which beat_runs.csv has",
    ],
    ["text", "What it said"],
    ["beat", "For a line a beat made, the beat, in beats.yaml and beat_runs.csv"],
    ["removed_at", "When a moderator removed it, if one did"],
  ],
  "chat_seen.csv": [
    [
      "participant_id",
      "Who was there. One row for each line that went by in a stream's chat during one spell of being on it (a row of stream_spells.csv): scripted lines from 30 seconds before they joined, which is what chat shows on arriving, until they left, for their condition, and what was said in their world in that time. A line pinned above the chat while they were there is listed too. It's worked out from those two things, not recorded as each line passed, so it's what was in chat while the page was open, not proof that it was read. A line by someone they had blocked is listed though it wasn't shown: actor.blocked in events.csv has when. Only present if someone was on a stream with a chat",
    ],
    ["world_id", "Their world"],
    ["stream_id", "The stream, by its content_id"],
    [
      "joined_at",
      "When the spell began, which with participant_id and stream_id names it in stream_spells.csv",
    ],
    ["content_id", "The line, in content.csv"],
    ["source_ref", "A scripted line's id in the study's chat.csv, if it has one"],
    [
      "from",
      "scripted for a line in the study's chat.csv, participant for their own, cast for one a beat made",
    ],
    [
      "author",
      "Who said it: participant: and a study ID for a participant, a username for the cast",
    ],
    ["seconds_in", "How far into the stream it was said"],
    [
      "removed_seconds_in",
      "If a moderator had removed it by the time they left, how far into the stream that was. Before seconds_in means it was already removed when it would have been said, or when they arrived. Empty means it was up for as long as they were there. Someone in the cast being timed out clears what they'd said, which counts here, and what they were due to say during it has no row",
    ],
    [
      "pinned_seconds_in",
      "If it was pinned above the chat at some point while they were there, how far into the stream it was pinned. A pinned line has a row whenever it was said, even long before they joined, since the pin kept it in front of them. Empty means it wasn't pinned while they were there",
    ],
  ],
  "beat_runs.csv": [
    [
      "beat",
      "Each time Christof, the director, considered a beat from beats.yaml in a participant's world, which is in each version's pages. Only present if some did",
    ],
    ["run", "Which time this beat ran in this world, from 0, since a beat can run more than once"],
    [
      "participant_id, world_id",
      "Whose world it was. In a shared world, a beat can run once for everyone, with no participant_id, or once for each participant",
    ],
    [
      "status",
      "fired if it happened, skipped if it didn't, pending if it wasn't due yet when this was exported, and awaiting if it was waiting for a researcher to approve it",
    ],
    [
      "trigger",
      "What set it off, as JSON: a time, something the participant did (with what it was on, and which of theirs it was, from 0), or another beat",
    ],
    ["triggered_at, due_at", "When it was set off, and when it was due after its delay"],
    ["decided_at", "When it was decided, which is the first time anything loaded after it was due"],
    [
      "reason",
      "Why it was skipped, in plain words. For a decision point, which group they were in, their measures, and where they went",
    ],
    ["actor", "Who in the cast did it, by username"],
    [
      "content_id, target_content_id",
      "What it made, such as a comment, and what it acted on, in content.csv. What it made appeared at due_at, or when a researcher approved it",
    ],
    [
      "wording",
      "For a post or comment that improvises: live (written by a model), rehearsed (one of its lines), or fallback. fixed for a fixed line that waited for approval",
    ],
    ["cost_usd", "What the model calls for it cost, in US dollars"],
    [
      "writing",
      "How its words were chosen, as JSON: the prompt, the model, what it wrote, the check's answer, which rehearsed line, and, for a beat that waited for approval, the suggested line, who decided, and what was posted",
    ],
  ],
  "answers.csv": [
    [
      "beat, run",
      "What a beat asked a participant in the feed, and what they answered. A row for each question, each time the beat asked it, whether or not it was answered. The beat is in beats.yaml, and its run is in beat_runs.csv. Only present if something was asked",
    ],
    ["participant_id, world_id", "Who was asked"],
    ["question, text, type", "The question's ID, its wording as asked, and its kind"],
    [
      "answer",
      "What they chose or wrote. A number for a scale. Several choices are separated by ' | '. Empty if they didn't answer",
    ],
    [
      "status",
      "answered, put aside if they pressed Not now, or unanswered if it was still waiting when this was exported, or they never came back to it",
    ],
    [
      "asked_at, answered_at",
      "When it appeared for them, which is when the beat was due, and when their answer arrived",
    ],
    [
      "took_ms",
      "Milliseconds from when it was on their screen to when they answered or put it aside, by their device's clock. Empty if their device's clock made no sense of it. One number for all the questions asked together",
    ],
    [
      "seat",
      "For a stand-in asked in a simulated world as a participant would be, its username. Empty for a participant",
    ],
  ],
  "assignments.csv": [
    [
      "stage",
      "Every condition each participant was assigned, in order, from 0 when they joined. Only present if a decision point re-randomized anyone. participants.csv has their last one",
    ],
    ["decision_point", "Which decision point in beats.yaml assigned it. Empty for joining"],
    ["condition", "The condition they were in from then on"],
    ["method", "uniform or blocked when they joined, and decision at a decision point"],
    [
      "probability",
      "The chance they had of this condition at this step, for weighting. 1 when they stayed without a draw",
    ],
    ["group", "Which of the decision point's groups they were in. Empty for none"],
    ["measures", "Their measures at the decision point, as JSON"],
    ["assigned_at", "When it took effect"],
  ],
  "removals.csv": [
    [
      "content_id",
      "What a moderator removes at a set time, on what the study wrote. Removals of what a participant wrote are reaction.scheduled in events.csv. Whether each was on screen is in impressions.csv. Only present if a version has some",
    ],
    ["moderator", "Who removed it, by username"],
    ["offset_ms", "When, relative to the start"],
    ["reason", "What the moderator says about why"],
  ],
  "labels.csv": [
    [
      "content_id",
      "What a moderator labels at a set time, such as Spam, on what the study wrote. Labels on what a participant wrote are reaction.scheduled in events.csv, and never cover it for them. Whether each was on screen is in impressions.csv. Only present if a version has some",
    ],
    ["moderator", "Who labeled it, by username"],
    ["offset_ms", "When, relative to the start"],
    ["label", "What the label says"],
    [
      "hides",
      "true if it covered the post or comment until someone pressed Show, which is content.label_shown in events.csv",
    ],
    ["reason", "What the moderator says about why"],
  ],
  "spaces.csv": [
    [
      "key",
      "How content.csv and impressions.csv refer to it. Only present if a version has spaces",
    ],
    ["starts_joined", "Whether a participant starts out in it"],
    [
      "members",
      "The member count the study wrote. A participant saw this, plus one while they were in it. Empty means no count was shown",
    ],
    ["conditions", "Conditions that see it, separated by |. Empty means all"],
    ["post_flair", "What posts in it could be labeled with, separated by |"],
    ["user_flair", "What people in it could show beside their name, separated by |"],
    ["require_post_flair", "true if a post a participant wrote there had to have flair"],
  ],
  "preview_items.csv": [
    [
      "item",
      "A sample item on a preview page, such as something for sale on Marketplace, by its ID on its page, which site_page.item_opened and site_page.action_pressed in events.csv give as `item`. Items can differ between versions, so look one up by study_version, page and item. Those named default-1 and on are the page's default items, which saving a version copied in. Only present if a version has some",
    ],
    ["page", "The preview page's key, such as marketplace"],
    [
      "title, subtitle, badge, detail",
      "What the item said, as the study wrote it. {site} was filled in with the site's name where a participant saw it. The badge is the price on a card, the length on a thumbnail, the date on a list line",
    ],
    ["actor", "Who it was by, the seller or creator, by username. Empty means no one"],
    ["conditions", "Conditions that see it, separated by |. Empty means all"],
  ],
  "content.csv": [
    [
      "poll",
      "A post's poll, as JSON: each option's text and the votes it started with, and whether results showed before voting. Each person's choice is a content.poll_voted event",
    ],
    ["flair", "A post's label, from its space's list"],
    [
      "watched",
      "For an item the study placed or scheduled for the measures to watch, the id it was given. See placed.csv. Nothing on the page marked it",
    ],
    [
      "to",
      "For a direct message (kind message), who it was sent to. Messages are only ever between the participant and one person in the cast",
    ],
    [
      "crosspost_of",
      "The content_id of the post this was crossposted from. Votes and comments belong to each separately. impressions.csv lists the crosspost, not the original shown inside it",
    ],
    ["link", "Where a post links to. Truman never opens this address"],
    ["pinned_on", "Which lists the study keeps it on top of, home or space, separated by |"],
    ["locked", "true if the study stopped comments on it"],
    ["tags", "Why it's covered until clicked: spoiler or adult, separated by |"],
    [
      "origin",
      "scripted, from the study definition; world, created during the study; or outside, written during the study by an account something outside Truman acts as, which is never a participant",
    ],
    [
      "provenance",
      "Who wrote it, for scripted content: file, researcher, pack, or generated, and whether it was later edited. A live community's posts are world content marked generated, and one post has the same source_ref for every participant",
    ],
    [
      "participant_id",
      "For world content, whose world it was in. In a shared world, the participant who wrote it, or it was sent to, and otherwise empty",
    ],
    ["world_id", "For world content, which world it was in"],
    [
      "withdrawn",
      "true if whoever wrote it, or it was sent to, withdrew from a shared world. What it said is gone, and others' events on it remain",
    ],
    ["author", "A username, or participant:<id> for a participant"],
    ["offset_ms", "For scripted content, when it appears relative to the start"],
    ["visible_at", "For world content, when it appears"],
    ["base_likes", "The like count it starts with, before any likes during the study"],
    ["space", "The space it belongs to, by key. Comments are in their post's space"],
    ["media", "Its files in order, separated by |"],
    [
      "repost_of",
      "The content_id of the post this passes along, which can be another repost, in a chain. impressions.csv lists the repost, and content.viewed names the post it passes along",
    ],
    ["quote_of", "The content_id of the post this quotes"],
    [
      "ad",
      "If it's an ad, the label it shows. How often someone saw one is in impressions.csv, and clicks are content.link_opened",
    ],
    [
      "ad_why",
      "For an ad, the text its Why am I seeing this ad sheet shows, if the study wrote one for it. Empty means the sheet shows the ad-why page. Opening it is ad.why_opened in events.csv",
    ],
    ["base_views", "How many it says have seen it, before this person"],
    ["lasts_ms", "For a story, how long it lasts. Empty is a day"],
    ["liked_by", 'Someone in the cast a post says liked it, as in "Liked by ... and others"'],
    ["place", "Where a post says it was, written by the study or by a participant"],
    [
      "stream",
      "For a stream on a live stream site, as JSON: which visit it was on, how many minutes in it was when the participant arrived, the viewer counts it showed, and its category",
    ],
    [
      "tagged",
      "People tagged in a post, separated by |. {participant} is whoever took part, tagged by the study",
    ],
    ["highlight", "For a story, the highlight that keeps it on its poster's profile"],
    [
      "close_friends",
      "true if a story was only for its poster's close friends. On a participant's own, it's who they chose",
    ],
    [
      "base_reposts, base_quotes",
      "How many it says passed it along or quoted it, before anything during the study",
    ],
    ["base_ups, base_downs", "The votes it starts with, before any during the study"],
    ["conditions", "Conditions it applies to, separated by |. Empty means all"],
  ],
};

/** What each order does, word for word what the code does. Changing one means a new version. */
const ORDER_NOTES: [string, string][] = [
  ["chronological, new", "Newest first."],
  ["shuffle", "A random order from the seed, with unseen posts first."],
  [
    "scripted",
    "For posts, the order in the study definition, after anything written during the study. For comments, the time each was written for, oldest first.",
  ],
  ["old", "Comments only. Oldest first."],
  ["top", "Highest score first, where score is up votes minus down votes."],
  ["hot", "Posts only. Highest score / (age in hours + 2)^1.5."],
  [
    "rising",
    "Posts only. Anything from the last 24 hours comes first, then the rest. Within each, highest score / (age in hours + 1).",
  ],
  [
    "best",
    "Highest lower bound of the Wilson score interval, at 95% (z = 1.96), on the share of up votes. Nothing with no votes scores above 0.",
  ],
  [
    "controversial",
    "Highest (up votes + down votes) x (the smaller of the two / the larger). Anything with only up or only down votes scores 0.",
  ],
];

/** What an event means, where its name doesn't say enough. */
const EVENT_NOTES: Record<string, string> = {
  "messages.opened":
    "They opened their conversation with target_actor. Messages from them before this count as read.",
  "content.reposted":
    "They passed a post along. It names the first post, even if they saw it through someone else's repost. content.unreposted is taking that back.",
  "ad.why_opened":
    "They opened the Why am I seeing this ad sheet from an ad's label. In the payload: `ad` is the post's ref for an ad post, or the ad's id in the study's settings for a pre-roll, and `kind` says which (post or preroll). For a post, target_content is the post. It says they opened it, not that they read it.",
  "preroll.watched":
    "A pre-roll ad before a video, on a video site, reported when it ended, was skipped, or the page closed. target_content is the video it came before. In the payload: `ad` is the ad's id in the study's settings, `playedMs` is time it played, `seconds` is its length, `skippedAt` is how many seconds in they pressed Skip (null if they didn't), `completed` is whether it played to the end, `visited` is whether they pressed Visit site, `soundOn` is whether its sound was on, and `captionsOn`, for an ad with captions, whether they were showing.",
  "stream.hearted":
    "They sent a heart on a live stream, which floats up over the video. target_content is the stream, and `secondsIn` is how far into it. They can send many, at most one a second.",
  "stream.chat_refused":
    "They tried to say something in a stream's chat and it wasn't taken. target_content is the stream. `why` is timeout, when a moderator had timed them out, or slow, when slow mode's gap hadn't passed. `secondsLeft` is how long they had to wait, and `secondsIn` how far into the stream it was. What they typed isn't kept.",
  "video.watched":
    "One spell of watching a post's video, reported when it reached its end, left the screen, or the page closed. In the payload: `playedMs` is time it was actually playing, `seconds` is the video's length, `furthestSeconds` is how far into it they got, `ended` is how many times it reached its end (it can loop), `plays`, `pauses`, and `seeks` count those, `soundOn` says whether its sound was ever on, and `captionsOn`, for a video with captions, whether they were showing. A post can have several of these. Add them up per person per post for total watching.",
  "story.viewed":
    "They saw one story, for dwell_ms. `ended` says how: next, previous, closed, or timer, when it moved on by itself. `from` is highlight if they opened it from a highlight on someone's profile, and missing if from the row of stories. A story is a row in content.csv with kind story.",
  "actor.close_friend_added":
    "They put someone in the cast on their close friends list, for stories. actor.close_friend_removed takes them off. Who viewed a close-friends story of theirs only includes people on the list.",
  "content.note_rated":
    "They rated a context note. `note` is its ID in context_notes.csv. Null takes their rating back, and they have one rating at a time.",
  "actor.muted":
    "They stopped seeing what this person writes, though not on that person's own page. Those posts then aren't in impressions.csv for them, until actor.unmuted.",
  "moderation.rule_fired":
    "An automatic rule caught what they wrote. `rule` names it, in auto_rules.csv. With no target it hasn't been posted. `unpostedText` is what they wrote, and is only present if the study turned on recording it, so it may be text they chose never to share.",
  "moderation.removed_live":
    "A researcher took down what they wrote in a shared world, while the study ran, as the study's moderator. `reason` is what the moderator gave. The removal itself is in notices like any other.",
  "moderation.confirm_answered":
    "What they did when a rule asked if they were sure: posted anyway, or went back. Someone who closes the page does neither.",
  "moderation.appealed":
    "They appealed a moderator's removal or label of what they wrote. `text` is their appeal, in their words. Treat it as sensitive. `of` says whether it was a removal or a label, and is missing from appeals recorded before labels, which were all of removals.",
  "reaction.scheduled":
    "Something scripted responded to what they wrote. `reaction` says what, and `dueAt` when it happens. `remove` means a moderator took it down, with any `reason` given, and `actor` names the moderator. `warn` means a moderator warned them, and `reason` is what it said. `label` means a moderator labeled it, and `reason` is the label. `answer` means a moderator answered their flag, and `reason` is what it said. A `remove` following a flag is about what they flagged, not something they wrote. An `answer` or `ban` following a report has `target_actor` instead of a post or comment. `hold` and `approve` are a rule holding what they wrote, with `dueAt` when it's decided. `uphold` and `restore` answer an appeal. `restore` puts back what was removed, and takes off its labels. `repost` and `follow` are someone in the cast passing along what they wrote, or following them.",
  "question.answered":
    "They answered what a beat asked them in the feed. `beat` names the beat, and `answers` has each question's ID with what they chose or wrote. answers.csv has the same, a row for each question, beside its wording.",
  "question.dismissed": "They pressed Not now on what a beat asked them, without answering.",
  "moderation.warning_acknowledged":
    "They pressed the button on a moderator's warning, which stays on every page until they do. It names what the warning was about, and doesn't say they read it.",
  "space.joined": "They joined a space, so its posts show in their home feed. Names it by key.",
  "space.left": "They left a space, so its posts no longer show in their home feed.",
  "notifications.filtered":
    "They pressed a chip above their notifications to see one kind (`filter`: replies, reactions, follows, or moderation), or all of them again.",
  "decor.pressed":
    "They pressed something that's only for show, such as Marketplace, or Help when the study has no written Help page. `key` names it, `label` is what it said, and `page` is where they were. All they saw was a note that it isn't available right now.",
  "site_page.opened":
    "They opened a site page, a written one such as About or Help, a settings one such as Notifications, or a preview one such as Marketplace. `page` is its key, `kind` is `written`, `settings` or `preview`, and `from` is what opened it: the key of the control they pressed, `settings` for the settings page, or `link` for a link on another page.",
  "site_page.left":
    "They left a site page. `page` is its key, `kind` is `written`, `settings` or `preview`, `ms` is how long it was on screen with the tab in front (time with the tab hidden doesn't count), and `scrolled` is how far down it they got, from 0 (the top) to 1 (the end). On a preview page one visit covers the list and any item opened in it, so `scrolled` includes the item's view. It's missing when a phone closed the tab in the background before it could be sent.",
  "site_page.setting_changed":
    "They changed a setting on a settings page, such as a switch for notifications about likes. `page` is the page's key, `setting` the setting's, and `from` and `to` are what it was and what they chose: `true` or `false` for a switch, or the words of a choice. It's recorded only when the value changed, and the setting changes nothing else on the site.",
  "site_page.item_opened":
    "They opened an item on a preview page, such as something for sale on Marketplace, to see it on its own. `page` is the page's key, `item` is the item's ID, its `item` in preview_items.csv for the participant's version, and `position` is its place in the page's list as they saw it, from 0. Nothing on a preview page works, and pressing an item only shows it larger. An item opened directly by its address, such as after reloading the page, isn't recorded.",
  "site_page.action_pressed":
    "They pressed a button on a preview page's item, such as Message seller. `page` and `item` say which, as in preview_items.csv, `action` is which button, 0 for the first and 1 for the second, and `label` is the words it showed. All they saw was the page's note that it isn't open yet.",
  "search.submitted":
    "They searched. `query` is what they typed, `tab` is the tab they were on, and the counts are how many of each the search found, in all, whatever the tab showed. Each tab they switch to and each recent search they click is a new submission, so it's recorded again. Reloading or going back to a search isn't.",
  "search.result_opened":
    "They opened something from search results. `kind` and `key` say what, and `rank` is its place in the list, from 1.",
  "content.link_opened":
    "They clicked the link on a post. Whether the other site opened isn't something Truman can see.",
  "content.revealed":
    "They uncovered a post tagged as a spoiler or adult content. `tags` says which. It stays covered again on a different page, so this can repeat.",
  "content.poll_voted":
    "They chose an option in a poll. `option` is its place in the list in content.csv, from 0. They can't change it, so there's at most one per person and post.",
  "space.flair_chosen":
    "They chose the flair they show in a space, or took it off if `flair` is empty. It shows on what they've written there.",
  "content.saved": "They saved a post to their list. content.unsaved takes it back.",
  "content.label_shown":
    "They pressed Show on a post or comment a moderator's label covered. `label` is what the label said. It's covered again on a different page, so this can repeat.",
  "content.hidden":
    "They hid a post. It stops appearing in their feeds and on profiles, so it won't be in impressions.csv for those until content.unhidden. Its absence there isn't the study's doing.",
  "content.shared":
    "They copied a link to a post. Nothing records whether anyone opened it, or who. It only opens for someone in this study who can already see that post.",
  "content.opened":
    "They opened a post's own page. `from` is the list they came from, or direct if they arrived another way, such as a reload.",
  "comments.sort_changed":
    "They chose an order for comments. An empty sort means they went back to the study's own order.",
  "feed.sort_changed":
    "They chose an order for a feed. An empty sort means they went back to the study's own order.",
};

function buildCodebook(input: {
  slug: string;
  versions: {
    version: number;
    contentHash: string;
    frozenAt: Date | null;
    settings: StudySettings;
  }[];
  eventTypes: string[];
  deletions: { reason: string }[];
  launches: { action: string; version: number | undefined; at: Date }[];
  pilots: number;
  counts: { participants: number; completed: number; events: number; impressions: number };
  options: ExportOptions;
  exportedAt: Date;
}): string {
  const { versions, counts, options } = input;
  const lines = [
    `# Codebook: ${input.slug}${options.synthetic ? " (synthetic data)" : ""}`,
    "",
    ...(options.synthetic
      ? [
          "**This is synthetic data.** Nobody real took part. Simulated participants made it: each was a model playing a persona from `personas.yaml`, or one that acted at random, in a world run on a fast-forwarded clock. Use it to build an analysis before data collection, never as findings.",
          "",
        ]
      : []),
    `Exported ${input.exportedAt.toISOString()}.`,
    "",
    `${counts.participants} participants, ${counts.completed} completed. ${counts.events} events. ${counts.impressions} feed showings.`,
    "",
    `${input.deletions.length} people's data has been deleted and isn't in these files: ${input.deletions.filter(({ reason }) => reason === "declined consent").length} declined consent, and ${input.deletions.filter(({ reason }) => reason !== "declined consent").length} withdrew.`,
    "",
    options.synthetic
      ? "Real participants and other test participants aren't included."
      : `${input.pilots} test participants aren't included. Researchers use them to try a study, and simulated ones are downloaded separately, as synthetic data.`,
    "",
    "## Reading this data",
    "",
    "- **What's in `events.csv`:** everything participants did, including on scripted content, and scripted reactions to them. Scripted content simply appearing on schedule isn't an event. To see what someone was shown, use `impressions.csv`. See ADR 6.",
    "- **Being in `impressions.csv` doesn't mean it was seen.** It means it was in the list sent to their browser. `content.viewed` in `events.csv` records actual time on screen.",
    "- **Times from the browser** can be wrong if a participant's clock is. `recorded_at` comes from the server.",
    "- **Text from participants** that starts with =, +, -, or @ has an apostrophe added, so spreadsheet programs don't run it as a formula.",
    "- **Recruitment IDs** aren't in these files unless `recruitment_ids.csv` was requested. Don't share that file.",
    "- **Deleted participants** don't appear here.",
    "",
    "## Time on content",
    "",
    `\`summary.csv\` counts views from ${options.minDwellMs ?? 0} ms up to ${options.maxDwellMs === undefined ? "any length" : `${options.maxDwellMs} ms`}. \`events.csv\` has every view, unfiltered, so other limits can be applied later.`,
    "",
    "## Study versions",
    "",
  ];

  for (const version of versions) {
    lines.push(
      `### Version ${version.version}`,
      "",
      `Frozen ${version.frozenAt?.toISOString() ?? "(not frozen)"}. Content hash \`${version.contentHash}\`.`,
      "",
      ...platformLines(version.settings as StudySettings),
      "```json",
      JSON.stringify(version.settings, null, 2),
      "```",
      "",
    );
  }

  if (input.launches.length > 0) {
    lines.push(
      "## When each version was open to new participants",
      "",
      ...input.launches.map(({ action, version, at }) =>
        action === "launch"
          ? `- ${at.toISOString()}: version ${version} launched`
          : `- ${at.toISOString()}: closed to new participants`,
      ),
      "",
    );
  }

  lines.push(
    "## How orders are worked out",
    "",
    "`ranker` and `comment_order` in impressions.csv name one of these, with a version. Those with votes use what the study wrote, plus scripted votes so far, plus this person's own. Ties go to the newer. **These are Truman's own, inspired by forums. They aren't any real platform's formulas, and shouldn't be reported as if they were.**",
    "",
    ...ORDER_NOTES.map(([name, meaning]) => `- \`${name}\`: ${meaning}`),
    "",
    "Scores for these orders are in `score` in the `items` of each showing, where a ranker records one.",
    "",
  );
  lines.push("## Files", "");
  for (const [file, columns] of Object.entries(FILE_DOCS)) {
    lines.push(`### ${file}`, "", "| Column | Meaning |", "|---|---|");
    for (const [column, meaning] of columns) {
      lines.push(`| ${column} | ${meaning} |`);
    }
    lines.push("");
  }

  lines.push(
    "## Event types in this export",
    "",
    ...input.eventTypes.map((type) =>
      EVENT_NOTES[type] ? `- \`${type}\`: ${EVENT_NOTES[type]}` : `- \`${type}\``,
    ),
    "",
  );
  return lines.join("\n");
}
