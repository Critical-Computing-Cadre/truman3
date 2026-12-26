/** What can be filled into a link in a study's settings. */
export const LINK_PLACEHOLDERS = ["externalId", "participantId"] as const;

/**
 * Whether a link goes to a web page. A study's links are opened on the participant site's own
 * address, where one like `javascript:` would run as a script instead of going anywhere.
 */
export function isWebLink(link: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(link).protocol);
  } catch {
    return false;
  }
}

type LinkValues = Record<(typeof LINK_PLACEHOLDERS)[number], string>;

/**
 * Fills in a link's placeholders. {externalId} is the recruitment ID, such as a Prolific ID.
 * {participantId} is the study's own ID. Values are encoded so they can't break the link.
 */
export function fillLinkTemplate(template: string, values: LinkValues): string {
  return template
    .replaceAll("{externalId}", encodeURIComponent(values.externalId))
    .replaceAll("{participantId}", encodeURIComponent(values.participantId));
}
