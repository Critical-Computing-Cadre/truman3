// Which page of the site a link into the app opens (ADR 66, ADR 108). Kept apart from App.tsx, and
// from Expo, so it can be tested without a phone.

/** What `Linking.parse` from expo-linking makes of a link. */
export interface ParsedLink {
  scheme: string | null;
  hostname: string | null;
  path: string | null;
  queryParams: Record<string, unknown> | null;
}

export interface LinkSettings {
  /** The site the app opens, like https://commons.example.edu. */
  siteUrl: string;
  /** The web addresses whose join links open the app (ADR 108), in lower case. */
  linkHosts: readonly string[];
  parse: (url: string) => ParsedLink;
}

/**
 * The site's address for a link into the app, like commons://join/bystander?PROLIFIC_PID=1, or
 * null for a link the app doesn't open.
 */
export function pageFor(
  url: string | null,
  { siteUrl, linkHosts, parse }: LinkSettings,
): string | null {
  if (!url || !siteUrl) {
    return null;
  }
  // Only the site itself. An address that merely begins like it, such as the site's with more
  // letters on its name, is somewhere else, and the app opens pages signed in.
  if (url === siteUrl || ["/", "?", "#"].some((next) => url.startsWith(siteUrl + next))) {
    return url;
  }
  const { scheme, hostname, path: rest, queryParams } = parse(url);
  // A study's own web link, at another of this Truman's addresses, opens as it is.
  if (scheme === "https" && hostname && linkHosts.includes(hostname.toLowerCase())) {
    return rest?.startsWith("join/") ? url : null;
  }
  // In the app's own links the first word comes back as the "host": commons://join/bystander is
  // host "join", path "bystander". In Expo Go the host is the computer serving the app, and the
  // page is all in the path.
  const own = scheme !== null && !["exp", "exps", "http", "https"].includes(scheme);
  const path = [own ? hostname : null, rest].filter(Boolean).join("/");
  if (!path) {
    return null;
  }
  const query = new URLSearchParams(
    Object.entries(queryParams ?? {}).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, value]] : [],
    ),
  ).toString();
  return `${siteUrl}/${path}${query ? `?${query}` : ""}`;
}
