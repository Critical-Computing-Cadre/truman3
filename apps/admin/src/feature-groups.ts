import { FEATURE_KEYS, type FeatureKey } from "@truman3/core";

/**
 * How Settings groups the platform's features, so a list of sixty reads as a few short ones. Only
 * for showing them: a feature added later and not named here lands in "Other", and is never
 * missing.
 */
export const FEATURE_GROUPS: readonly { name: string; keys: readonly FeatureKey[] }[] = [
  {
    name: "Posts",
    keys: [
      "posting",
      "titles",
      "galleries",
      "links",
      "polls",
      "questions",
      "stories",
      "highlights",
      "hashtags",
      "mentions",
      "places",
      "photoTags",
      "flair",
      "spoilers",
      "adultTags",
      "ads",
    ],
  },
  {
    name: "Conversation",
    keys: [
      "comments",
      "threads",
      "postPages",
      "reposts",
      "quotes",
      "crossposting",
      "pinning",
      "locking",
      "messages",
    ],
  },
  {
    name: "Reactions and counts",
    keys: ["likes", "votes", "karma", "badges", "viewCounts", "followCounts"],
  },
  {
    name: "People and finding things",
    keys: [
      "following",
      "followingFeed",
      "whoToFollow",
      "closeFriends",
      "profileGrid",
      "exploreGrid",
      "trending",
      "spaces",
    ],
  },
  {
    name: "What participants can do about what they see",
    keys: [
      "saving",
      "hiding",
      "sharing",
      "muting",
      "threadMuting",
      "blocking",
      "flagging",
      "reporting",
      "notifications",
      "push",
    ],
  },
  {
    name: "Moderation",
    keys: [
      "removal",
      "flagAnswers",
      "reportAnswers",
      "bans",
      "warnings",
      "autoRules",
      "appeals",
      "modLog",
      "labels",
      "contextNotes",
    ],
  },
  { name: "For show", keys: ["decor"] },
];

/** Every group, with "Other" last for any feature not in one. */
export function featureGroups(): { name: string; keys: FeatureKey[] }[] {
  const grouped = new Set(FEATURE_GROUPS.flatMap(({ keys }) => keys));
  const other = FEATURE_KEYS.filter((key) => !grouped.has(key));
  return [
    ...FEATURE_GROUPS.map(({ name, keys }) => ({
      name,
      keys: keys.filter((key) => FEATURE_KEYS.includes(key)),
    })),
    ...(other.length > 0 ? [{ name: "Other", keys: other }] : []),
  ];
}
