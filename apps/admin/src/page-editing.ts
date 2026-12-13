import { readOwnPageFile, readSitePageFile, writeSitePageFile } from "@truman3/core";

/**
 * Which kind of page is being edited: `site` is a written site page, with a title in its front
 * matter; `own` is a terms or privacy page the study names in `site.terms` or `site.privacy`,
 * whose front matter is read as participants' pages read it (`readOwnPageFile`); `plain` is any
 * other page, all text.
 */
export type PageKind = "plain" | "site" | "own";

/** A page as it's edited. `hide` is kept only so an own file is written back as it was. */
export interface Editing {
  title: string;
  text: string;
  hide: boolean;
}

export function readEditing(file: string, kind: PageKind): Editing {
  if (kind === "plain") return { title: "", text: file, hide: false };
  const { title, text, hide } = kind === "own" ? readOwnPageFile(file) : readSitePageFile(file);
  return { title: title ?? "", text, hide };
}

export function writeEditing({ title, text, hide }: Editing, kind: PageKind): string {
  if (kind === "plain") return text;
  const named = title.trim() || null;
  // An own file without front matter stays without it, even if its text starts with a --- rule.
  if (kind === "own" && named === null && !hide) return text;
  return writeSitePageFile({ title: named, hide: kind === "own" && hide, text });
}
