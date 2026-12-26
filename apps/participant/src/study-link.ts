import { isWebLink } from "@truman3/core";

/**
 * Goes to where a study sends someone, such as its survey, and says whether it could. Only to a web
 * address: a `javascript:` one would run on this site's own address, which the admin app shares.
 */
export function goToStudyLink(
  link: string | null,
  go: (link: string) => void = (to) => window.location.assign(to),
): boolean {
  if (!link || !isWebLink(link)) {
    return false;
  }
  go(link);
  return true;
}
