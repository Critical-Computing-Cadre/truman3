import path from "node:path";
import {
  BEATS_FILE,
  PARTICIPANT_TAG,
  PERSONAS_FILE,
  SCENARIOS_FILE,
  type StudyDefinition,
  type StudyIssue,
  type StudySettings,
  studyDefinitionSchema,
} from "@truman3/core";
import { MEDIA_FOLDERS, parseBeats, parsePersonas, parseScenarios } from "@truman3/study-files";
import type {
  ActorData,
  AppealAnswerData,
  AutoRuleData,
  BanData,
  ChatData,
  CommentData,
  ContextNoteData,
  DraftItem,
  FlagAnswerData,
  LabelData,
  PostData,
  PreviewItemData,
  Provenance,
  ReactionData,
  RemovalData,
  ReportAnswerData,
  SpaceData,
  StoryData,
  WatchedData,
} from "./items.ts";

export interface DraftAsDefinition {
  definition: StudyDefinition;
  /** Images in a draft are already stored, so each one maps to itself. */
  mediaKeys: Map<string, string>;
  /** Each post and comment's provenance, by its reference. */
  provenance: Map<string, Provenance>;
  /** Problems reading beats.yaml, which can't be checked as part of the definition. */
  beatIssues: StudyIssue[];
}

/**
 * Turns a draft's items into a study definition, so a draft gets exactly the same rules as a study
 * written in files. Everything points at IDs in a draft, and at usernames and refs in a definition.
 */
export function draftToDefinition(
  settings: StudySettings,
  pages: Record<string, string>,
  items: readonly DraftItem[],
): DraftAsDefinition {
  const ofKind = <T>(kind: DraftItem["kind"]) =>
    items
      .filter((item) => item.kind === kind)
      .sort((a, b) => a.position - b.position)
      .map((item) => ({ item, data: item.data as T }));

  const actors = ofKind<ActorData>("actor");
  const spaces = ofKind<SpaceData>("space");
  const posts = ofKind<PostData>("post");
  const comments = ofKind<CommentData>("comment");
  const reactions = ofKind<ReactionData>("reaction");
  const removals = ofKind<RemovalData>("removal");
  const watched = ofKind<WatchedData>("watched");
  const labels = ofKind<LabelData>("label");
  const flagAnswers = ofKind<FlagAnswerData>("flagAnswer");
  const bans = ofKind<BanData>("ban");
  const contextNotes = ofKind<ContextNoteData>("contextNote");
  const stories = ofKind<StoryData>("story");
  const previewItems = ofKind<PreviewItemData>("previewItem");
  const chat = ofKind<ChatData>("chat");
  const autoRules = ofKind<AutoRuleData>("autoRule");
  const appealAnswers = ofKind<AppealAnswerData>("appealAnswer");
  const reportAnswers = ofKind<ReportAnswerData>("reportAnswer");

  const usernames = new Map(actors.map(({ item, data }) => [item.id, data.username]));
  const postRefs = new Map(posts.map(({ item, data }) => [item.id, data.ref]));
  const commentRefs = new Map(comments.map(({ item, data }) => [item.id, data.ref]));
  const spaceKeys = new Map(spaces.map(({ item, data }) => [item.id, data.key]));
  const usernameOf = (actorId: string) => usernames.get(actorId) ?? "(missing actor)";

  const mediaKeys = new Map<string, string>();
  const provenance = new Map<string, Provenance>();

  for (const { data } of actors) {
    if (data.picture) {
      mediaKeys.set(path.join(MEDIA_FOLDERS.actors, data.picture), data.picture);
    }
    if (data.banner) {
      mediaKeys.set(path.join(MEDIA_FOLDERS.actors, data.banner), data.banner);
    }
  }
  for (const { data } of spaces) {
    if (data.picture) {
      mediaKeys.set(path.join(MEDIA_FOLDERS.spaces, data.picture), data.picture);
    }
    if (data.banner) {
      mediaKeys.set(path.join(MEDIA_FOLDERS.spaces, data.banner), data.banner);
    }
  }
  for (const { item, data } of posts) {
    for (const picture of [
      ...(data.pictures ?? []),
      data.video?.key,
      data.video?.poster,
      data.video?.captions,
    ]) {
      if (picture) {
        mediaKeys.set(path.join(MEDIA_FOLDERS.posts, picture), picture);
      }
    }
    provenance.set(`post:${data.ref}`, item.provenance as Provenance);
  }
  for (const { data } of stories) {
    if (data.picture) {
      mediaKeys.set(path.join(MEDIA_FOLDERS.posts, data.picture), data.picture);
    }
  }
  for (const { data } of previewItems) {
    if (data.picture) {
      mediaKeys.set(path.join(MEDIA_FOLDERS.sitePages, data.picture), data.picture);
    }
  }
  for (const { item, data } of comments) {
    provenance.set(`comment:${data.ref}`, item.provenance as Provenance);
  }
  for (const image of [settings.site.logo, settings.site.favicon, settings.site.homepageImage]) {
    if (image) {
      mediaKeys.set(image, image);
    }
  }

  const beatsText = pages[BEATS_FILE];
  const read = beatsText ? parseBeats(beatsText) : null;
  const beats = read?.beats ?? [];
  const scenariosText = pages[SCENARIOS_FILE];
  const tests = scenariosText ? parseScenarios(scenariosText) : null;
  const personasText = pages[PERSONAS_FILE];
  const cast = personasText ? parsePersonas(personasText) : null;
  const stepPages = new Set(settings.flow.map((step) => ("page" in step ? step.page : null)));
  const beatIssues = [...(read?.issues ?? []), ...(tests?.issues ?? []), ...(cast?.issues ?? [])];
  const definition = studyDefinitionSchema.parse({
    settings,
    // A step can be removed, and its page stay behind so it can be undone. It shouldn't be frozen.
    // Beats and scenario tests are kept with the pages, as written.
    pages: Object.fromEntries(
      Object.entries(pages).filter(
        ([key]) =>
          key === BEATS_FILE ||
          key === SCENARIOS_FILE ||
          key === PERSONAS_FILE ||
          // The site's own pages: its rules, terms, and privacy policy.
          key === settings.site.rules ||
          key === settings.site.terms ||
          key === settings.site.privacy ||
          // Written site pages, such as About and Help.
          key.startsWith("site-pages/") ||
          stepPages.has(key),
      ),
    ),
    beats,
    scenarios: tests?.scenarios ?? [],
    ...(cast?.personas ? { personas: cast.personas } : {}),
    ...(read
      ? {
          christof: {
            live: read.live,
            cast: read.cast,
            decide: read.decide,
            ...(read.community ? { community: read.community } : {}),
          },
        }
      : {}),
    actors: actors.map(({ data: { spaceFlair, ...actor } }) => {
      // A space that's been removed takes what people showed in it with it.
      const flair = Object.entries(spaceFlair ?? {}).flatMap(([spaceId, text]) => {
        const key = spaceKeys.get(spaceId);
        return key ? [[key, text]] : [];
      });
      return { ...actor, ...(flair.length > 0 ? { spaceFlair: Object.fromEntries(flair) } : {}) };
    }),
    spaces: spaces.map(({ data }) => data),
    posts: posts.map(
      ({
        data: {
          actorId,
          spaceId,
          crosspostOfId,
          repostOfId,
          quoteOfId,
          likedById,
          taggedIds,
          tagsParticipant,
          video,
          ...post
        },
      }) => ({
        ...post,
        ...(video
          ? {
              video: video.key,
              ...(video.poster ? { poster: video.poster } : {}),
              ...(video.captions ? { captions: video.captions } : {}),
              videoDetails: {
                ...(video.seconds !== undefined ? { seconds: video.seconds } : {}),
                ...(video.width !== undefined ? { width: video.width } : {}),
                ...(video.height !== undefined ? { height: video.height } : {}),
                ...(video.hasSound !== undefined ? { hasSound: video.hasSound } : {}),
              },
            }
          : {}),
        actor: usernameOf(actorId),
        ...(likedById ? { likedBy: usernameOf(likedById) } : {}),
        ...(taggedIds?.length || tagsParticipant
          ? {
              tagged: [
                ...(taggedIds ?? []).map(usernameOf),
                ...(tagsParticipant ? [PARTICIPANT_TAG] : []),
              ],
            }
          : {}),
        ...(repostOfId ? { repostOf: postRefs.get(repostOfId) ?? "(missing post)" } : {}),
        ...(quoteOfId ? { quoteOf: postRefs.get(quoteOfId) ?? "(missing post)" } : {}),
        ...(crosspostOfId ? { crosspostOf: postRefs.get(crosspostOfId) ?? "(missing post)" } : {}),
        ...(spaceId ? { space: spaceKeys.get(spaceId) ?? "(missing space)" } : {}),
      }),
    ),
    comments: comments.map(({ data: { actorId, postId, replyToId, ...comment } }) => ({
      ...comment,
      actor: usernameOf(actorId),
      post: postRefs.get(postId) ?? "(missing post)",
      ...(replyToId ? { replyTo: commentRefs.get(replyToId) ?? "(missing comment)" } : {}),
    })),
    reactions: reactions.map(({ data: { actorId, ...reaction } }) => ({
      ...reaction,
      actor: usernameOf(actorId),
    })),
    removals: removals.map(({ data: { actorId, targetId, ...removal } }) => ({
      ...removal,
      actor: usernameOf(actorId),
      target:
        (removal.on === "post" ? postRefs.get(targetId) : commentRefs.get(targetId)) ??
        `(missing ${removal.on})`,
    })),
    labels: labels.map(({ data: { actorId, targetId, ...labeling } }) => ({
      ...labeling,
      actor: usernameOf(actorId),
      target:
        (labeling.on === "post" ? postRefs.get(targetId) : commentRefs.get(targetId)) ??
        `(missing ${labeling.on})`,
    })),
    autoRules: autoRules.map(({ data: { actorId, ...rule } }) => ({
      ...rule,
      actor: usernameOf(actorId),
    })),
    appealAnswers: appealAnswers.map(({ data: { actorId, ...answer } }) => ({
      ...answer,
      actor: usernameOf(actorId),
    })),
    // A line whose stream has been taken out of the draft goes with it.
    chat: chat
      .filter(({ data }) => postRefs.has(data.streamId))
      .map(({ data: { actorId, streamId, ...line } }) => ({
        ...line,
        stream: postRefs.get(streamId) as string,
        actor: usernameOf(actorId),
      })),
    stories: stories.map(({ data: { actorId, picture, ...story } }) => ({
      ...story,
      picture: picture ?? "",
      actor: usernameOf(actorId),
    })),
    // Each page's items in the order the builder has them.
    previewItems: previewItems.map(({ data: { actorId, ...item } }) => ({
      ...item,
      actor: actorId ? usernameOf(actorId) : null,
    })),
    watched: watched.map(({ data: { ref, actorId, targetId, ...item } }) => ({
      ...item,
      id: ref,
      actor: usernameOf(actorId),
      ...(targetId ? { on: postRefs.get(targetId) ?? "(missing post)" } : {}),
    })),
    contextNotes: contextNotes.map(({ data: { targetId, ...note } }) => ({
      ...note,
      post: postRefs.get(targetId) ?? "(missing post)",
    })),
    bans: bans.map(({ data: { actorId, bannedActorId, spaceId, ...ban } }) => ({
      ...ban,
      actor: usernameOf(actorId),
      user: usernameOf(bannedActorId),
      ...(spaceId ? { space: spaceKeys.get(spaceId) ?? "(missing space)" } : {}),
    })),
    reportAnswers: reportAnswers.map(({ data: { actorId, reportedActorId, ...answer } }) => ({
      ...answer,
      actor: usernameOf(actorId),
      ...(reportedActorId ? { user: usernameOf(reportedActorId) } : {}),
    })),
    flagAnswers: flagAnswers.map(({ data: { actorId, targetId, ...answer } }) => ({
      ...answer,
      actor: usernameOf(actorId),
      ...(targetId
        ? {
            target:
              (answer.on === "comment" ? commentRefs.get(targetId) : postRefs.get(targetId)) ??
              "(missing)",
          }
        : {}),
    })),
  });

  return { definition, mediaKeys, provenance, beatIssues };
}
