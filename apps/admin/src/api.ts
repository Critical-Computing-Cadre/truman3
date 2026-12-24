import type {
  FeatureSet,
  FeedResponse,
  Flair,
  LayoutKey,
  Poll,
  StudySettings,
} from "@truman3/core";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function parse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      response.status,
      (body as { error?: string }).error ?? "Something went wrong.",
    );
  }
  return body as T;
}

export async function get<T>(path: string): Promise<T> {
  return parse<T>(await fetch(`/api${path}`));
}

export async function send<T>(method: string, path: string, body?: object): Promise<T> {
  return parse<T>(
    await fetch(`/api${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
  );
}

export async function upload<T>(path: string, form: FormData): Promise<T> {
  return parse<T>(await fetch(`/api${path}`, { method: "POST", body: form }));
}

/**
 * Sends a file as the whole body, saying how far it's got as it goes. For videos, which are big
 * enough that people want to see it moving (ADR 94).
 */
export function uploadWithProgress<T>(
  path: string,
  file: File,
  onProgress: (fraction: number) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api${path}`);
    request.setRequestHeader("content-type", file.type || "video/mp4");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded / event.total);
      }
    };
    request.onload = () => {
      let body: { error?: string } = {};
      try {
        body = JSON.parse(request.responseText);
      } catch {}
      if (request.status >= 200 && request.status < 300) {
        resolve(body as T);
      } else {
        reject(new ApiError(request.status, body.error ?? "Something went wrong."));
      }
    };
    request.onerror = () => reject(new ApiError(0, "The upload stopped. Check your connection."));
    request.send(file);
  });
}

/** Fetches a file, and saves it the way a link to it would. */
export async function download(path: string, body: object): Promise<void> {
  const response = await fetch(`/api${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    await parse(response);
  }
  const name = response.headers.get("content-disposition")?.match(/filename="(.+)"/)?.[1];
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = name ?? "download.zip";
  link.click();
  URL.revokeObjectURL(url);
}

export async function post<T>(path: string, body: object = {}): Promise<T> {
  return parse<T>(
    await fetch(`/api${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

export type TeamStatus = "pending" | "approved" | "suspended";

export interface Researcher {
  name: string;
  email: string;
  teams: { id: string; name: string; role: string; status: TeamStatus }[];
  /** Runs this Truman, and sees the Labs page (ADR 70). */
  operator: boolean;
  /** A hosted Truman, where labs apply. */
  hosted: boolean;
}

export interface TeamLimits {
  participantsPerMonth?: number;
  runningStudies?: number;
  starterBudgetUsd?: number;
  uploadsGb?: number;
  videosGb?: number;
  /** Whether the lab may make commons grants. */
  commons?: boolean;
}

/** A lab's own Claude key, by its last characters, and what it's spent (ADR 71). */
export interface TeamAi {
  canStore: boolean;
  keyHint: string | null;
  hostKey: boolean;
  starterBudgetUsd: number | null;
  hostUsd: number;
  labUsd: number;
  labLast30DaysUsd: number;
}

/** A team as an operator sees it: counts, never content. */
export interface OperatorTeam {
  id: string;
  name: string;
  slug: string;
  status: TeamStatus;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  application: { institution: string; purpose: string; website?: string } | null;
  owners: { name: string; email: string }[];
  limits: TeamLimits;
  usage: {
    members: number;
    studies: number;
    runningStudies: number;
    participants: number;
    participantsLast30Days: number;
    hostAiUsd: number;
    labAiUsd: number;
    hasOwnKey: boolean;
    uploadBytes: number;
    videoBytes: number;
  };
}

export interface StudySummary {
  id: string;
  slug: string;
  team: string;
  participants: number;
  role: string;
  liveVersionId: string | null;
  participantUrl: string;
  /** The participant domain it uses, if any (ADR 74). */
  participantDomain: string | null;
  openDraftId: string | null;
  draftTitle: string | null;
  versions: {
    id: string;
    version: number;
    title: string;
    frozenAt: string | null;
    participants: number;
    conditions: string[];
    /** Whether its worlds are made on request, through a commons grant. */
    madeOnRequest: boolean;
    tests: { scenarios: number; latest: ScenarioRun | null };
  }[];
  /** Whether launching a version whose scenario tests haven't passed warns first. */
  warnUntested: boolean;
  archived: boolean;
  /** For an archived study, why it can't be deleted for good, or null if it can. */
  notDeletable: string | null;
}

/** One run of a version's scenario tests. */
export interface ScenarioRun {
  status: "running" | "passed" | "failed" | "error";
  results: { name: string; passed: boolean; problems: string[] }[];
  startedBy: string;
  startedAt: string;
  finishedAt: string | null;
}

/** A report on simulated participants: what happened to them all. See ADR 59. */
export interface SimulationReport {
  participants: number;
  conditions: Record<string, number>;
  actions: Record<string, { done: number; refused: number }>;
  beats: {
    id: string;
    conditions: string[];
    happenedFor: Record<string, number>;
    times: number;
    mostForOne: number;
    skipped: Record<string, number>;
    stillDue: number;
  }[];
  decisions: {
    id: string;
    reached: number;
    to: Record<string, number>;
    groups: Record<string, number>;
  }[];
  problems: { text: string; count: number; participant: number }[];
  costUsd: number;
  castCostUsd: number;
  stopped: string | null;
  transcripts: Transcript[];
}

/** One persona's run: what they saw and did, in order. See ADR 60. */
export interface Transcript {
  persona: string;
  condition: string;
  costUsd: number;
  entries: {
    at: number;
    saw: { who: string; text: string }[];
    did: string | null;
    why: string;
  }[];
}

export interface SimulationSettings {
  participants: number;
  seed: number;
  personas?: string[];
  budgetUsd?: number;
  keep?: boolean;
}

/** A version's simulated participants, and how the latest run went. */
export interface Simulations {
  studyId: string;
  title: string;
  version: number;
  canRun: boolean;
  most: number;
  personas: { id: string; about: string }[];
  model: string | null;
  canPlay: boolean;
  /** Why personas can't be played now, or null if they can. */
  noModel: string | null;
  synthetic: number;
  latest: {
    status: "running" | "done" | "error";
    settings: SimulationSettings;
    report: SimulationReport | null;
    findings: string[];
    startedBy: string;
    startedAt: string;
    finishedAt: string | null;
  } | null;
}

export interface PreviewInfo {
  title: string;
  slug: string;
  version: number;
  siteName: string;
  siteLogoUrl: string | null;
  lengthMs: number;
  conditions: {
    key: string;
    ranker: string;
    windowHours: number | null;
    platformStyle: string;
    commentBox: string;
    layout: LayoutKey;
    accent: string | null;
    decor: { hide: string[]; add: string[] };
    features: FeatureSet;
  }[];
  posts: { offsetMs: number; conditions: string[] }[];
  /** The consent page still has the text a new study starts with. */
  placeholderConsent: boolean;
}

export interface PreviewResponse extends FeedResponse {
  /** Which conditions each post or comment is limited to. Absent means all of them. */
  targeting: Record<string, string[]>;
}

export interface DraftInfo {
  title: string;
  slug: string;
  canEdit: boolean;
  closed: boolean;
  lengthMs: number;
  conditions: PreviewInfo["conditions"];
  actors: {
    id: string;
    username: string;
    name: string;
    bio: string;
    location: string;
    pictureUrl: string | null;
    /** The wide picture across the top of their profile, on a layout that has one. */
    bannerUrl: string | null;
    moderator: boolean;
    karma: number;
    followers: number;
    following: number;
    startsFollowed: boolean | string[];
    badge: string;
    suggested: boolean;
    /** The flair they show in each space, by the space's ID. */
    spaceFlair: Record<string, string>;
    /** A different picture in some conditions, by condition key. */
    conditionPictures: Record<string, { key: string; url: string }>;
    /** How many posts, comments, and reactions are theirs. */
    usedBy: number;
  }[];
  spaces: {
    id: string;
    key: string;
    name: string;
    description: string;
    rules: string;
    startsJoined: boolean;
    members: number | null;
    postFlair: Flair[];
    userFlair: Flair[];
    requirePostFlair: boolean;
    pictureUrl: string | null;
    bannerUrl: string | null;
    accent: string | null;
    /** Whether a saved version has it, which means its address can't change. */
    keyLocked: boolean;
    conditions: string[];
    /** How many posts are in it. */
    usedBy: number;
  }[];
  comments: { id: string; offsetMs: number; body: string; authorName: string }[];
  /** A moderator taking down what the study wrote. */
  removals: {
    id: string;
    on: "post" | "comment";
    targetId: string;
    actorId: string;
    timeMs: number;
    reason: string;
    conditions: string[];
  }[];
  /** A moderator labeling what the study wrote, such as "Spam". */
  labels: {
    id: string;
    on: "post" | "comment";
    targetId: string;
    actorId: string;
    timeMs: number;
    label: string;
    hides: boolean;
    reason: string;
    /** Whether it says who gave it. */
    showsWho: boolean;
    /** A yes-or-no question it asks. Empty for none. */
    ask: string;
    conditions: string[];
  }[];
  /** What a moderator does when someone flags something. No target means any flag. */
  flagAnswers: {
    id: string;
    on: "post" | "comment" | null;
    targetId: string | null;
    action: "remove" | "answer";
    actorId: string;
    afterMs: number;
    message: string;
    conditions: string[];
  }[];
  /** Sample items on preview pages, such as Marketplace's (ADR 131). */
  previewItems: {
    id: string;
    /** The preview page's key, such as marketplace. */
    page: string;
    ref: string;
    title: string;
    subtitle: string | null;
    badge: string | null;
    picture: string | null;
    pictureUrl: string | null;
    emoji: string | null;
    detail: string | null;
    actorId: string | null;
    conditions: string[];
  }[];
  /** Photos someone in the cast posts as stories. */
  stories: {
    id: string;
    actorId: string;
    pictureUrl: string | null;
    caption: string;
    timeMs: number;
    lastsHours: number | null;
    highlight: string | null;
    closeFriends: boolean;
    conditions: string[];
  }[];
  /** A note on a post, as if readers had added context. */
  contextNotes: {
    id: string;
    targetId: string;
    body: string;
    timeMs: number;
    helpful: number;
    notHelpful: number;
    conditions: string[];
  }[];
  /** Words in what a participant writes bringing a moderator's response. */
  autoRules: {
    id: string;
    on: "post" | "comment" | "both";
    match: string;
    action: "confirm" | "remove" | "warn" | "hold";
    actorId: string;
    afterMs: number;
    message: string;
    holdOutcome: "approve" | "remove";
    conditions: string[];
  }[];
  /** What a moderator says to an appeal. */
  appealAnswers: {
    id: string;
    action: "uphold" | "restore";
    actorId: string;
    afterMs: number;
    message: string;
    conditions: string[];
  }[];
  /** A moderator banning someone in the cast. Without a space, it's from everywhere. */
  bans: {
    id: string;
    bannedActorId: string;
    actorId: string;
    timeMs: number;
    reason: string;
    spaceId: string | null;
    conditions: string[];
  }[];
  /** What a moderator does when someone reports a person. Nobody named means any report. */
  reportAnswers: {
    id: string;
    reportedActorId: string | null;
    action: "answer" | "ban";
    actorId: string;
    afterMs: number;
    message: string;
    conditions: string[];
  }[];
  /** A moderator responding to what a participant writes. */
  moderatorReactions: {
    id: string;
    on: "post" | "comment";
    nth: number;
    type: "remove" | "warn" | "label";
    actorId: string;
    afterMs: number;
    body: string;
    conditions: string[];
  }[];
  posts: {
    id: string;
    offsetMs: number;
    conditions: string[];
    body: string;
    title: string | null;
    /** Set if it's a crosspost, which can't be crossposted in the builder. */
    crosspostOfId: string | null;
    repostOfId: string | null;
    quoteOfId: string | null;
    authorName: string;
    imageUrl: string | null;
  }[];
  issues: { severity: "error" | "warning"; message: string }[];
}

/** A stream's scripted chat in a draft, by time, with the stream's video (ADR 113). */
export interface DraftChat {
  stream: {
    id: string;
    title: string;
    authorName: string;
    videoUrl: string | null;
    captionsUrl: string | null;
    seconds: number;
  };
  lines: {
    id: string;
    ref: string;
    actorId: string;
    /** How far into the stream it's said. */
    seconds: number;
    text: string;
    /** When a moderator removes it, if one does. */
    removedAt: number | null;
    conditions: string[];
  }[];
}

export interface DraftItemDetails {
  actorId: string;
  timeMs: number;
  conditions: string[];
  likes: number;
  ups: number;
  downs: number;
  pictures: string[];
  spaceId: string | null;
  link: string | null;
  pinnedOn: string[];
  locked: boolean;
  tags: string[];
  poll: Poll | null;
  flair: string | null;
  crosspostOfId: string | null;
  repostOfId: string | null;
  quoteOfId: string | null;
  reposts: number;
  quotes: number;
  ad: string | null;
  adWhy: string | null;
  hasVideo: boolean;
  /** The post's video, as stored, to change one part of it, such as its captions. */
  video: { key: string; captions?: string; [more: string]: unknown } | null;
  preroll: "always" | "never" | null;
  /** Makes it a stream on a live stream site. */
  stream: {
    visit: number;
    minutesIn: number;
    viewersFrom: number;
    viewersTo?: number;
    category?: string;
  } | null;
  /** For a stream, how many lines its scripted chat has. */
  chatLines: number;
  views: number;
  likedById: string | null;
  place: string | null;
  taggedIds: string[];
  tagsParticipant: boolean;
  origin: string;
}

export interface DraftPreviewResponse extends PreviewResponse {
  items: Record<string, DraftItemDetails>;
}

export interface Presence {
  latestChange: number;
  others: { name: string; itemId: string | null; section: string | null }[];
}

export interface DraftChange {
  changeId: string;
  who: string;
  mine: boolean;
  action: string;
  summary: string;
  at: string;
  canUndo: boolean;
}

/** The parts of a study's settings that are edited together. */
export interface DraftSections {
  study: Pick<StudySettings, "title" | "site" | "platform" | "sitePages" | "debriefInSurvey">;
  conditions: Pick<StudySettings, "conditions" | "worlds">;
  feed: Pick<StudySettings, "feed" | "likes" | "length">;
  flow: Pick<StudySettings, "flow" | "entry">;
}

export interface DraftSettings {
  title: string;
  slug: string;
  canEdit: boolean;
  sections: { [K in keyof DraftSections]: { revision: number; value: DraftSections[K] } };
  pages: Record<string, { revision: number; text: string }>;
  /** Pages saved and then taken out, with the revision to send back to write one again. */
  removedPages: Record<string, number>;
  issues: { severity: "error" | "warning"; message: string; file?: string; line?: number }[];
}

export interface ContentPack {
  id: string;
  name: string;
  description: string;
  /** Empty means it's for everyone on this server. */
  team: string | null;
  actors: number;
  posts: number;
  comments: number;
  conditions: string[];
  targeted: number;
  imageUrls: string[];
}
