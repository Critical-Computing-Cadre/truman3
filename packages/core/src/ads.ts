import { fillSiteName } from "./site-pages.ts";
import type { StudySettings } from "./study/definition.ts";
import { featuresFor, prerollsFor } from "./study/platform.ts";

/**
 * Whether a participant in a condition can see an ad: the `ads` feature is on there, or the
 * condition has pre-roll ads. Ad preferences and "Why am I seeing this ad?" show only where it is.
 */
export function conditionHasAds(settings: StudySettings, conditionKey: string): boolean {
  if (featuresFor(settings, conditionKey).ads) return true;
  return (prerollsFor(settings, conditionKey)?.ads.length ?? 0) > 0;
}

/** An ad's own explanation (a post's `adWhy`, a pre-roll's `why`), with `{site}` filled in. */
export function fillAdWhy(text: string, site: string): string {
  return fillSiteName(text, site);
}
