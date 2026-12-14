import Markdown from "react-markdown";
import type { WrittenPage } from "../api.ts";
import { BackBar } from "../components/BackBar.tsx";
import { usePageVisit } from "../use-page-visit.ts";

/**
 * A written page of the site, such as About or Help (ADR 129), as it is in their condition. It
 * looks like the rules: an arrow back with the page's name, and the text below. Null is a page
 * their condition doesn't have.
 */
export function WrittenSitePage({
  page,
  written,
  from,
}: {
  page: string;
  written: WrittenPage | null;
  from: string;
}) {
  usePageVisit(page, "written", from, written !== null);
  return (
    <div className="mx-auto max-w-xl">
      <BackBar title={written?.title ?? "Not available"} />
      <article className="bg-white p-6 sm:rounded-lg sm:shadow-sm" data-testid="site-page">
        <div className="prose-page">
          {written ? <Markdown>{written.text}</Markdown> : <p>This page isn't available.</p>}
        </div>
      </article>
    </div>
  );
}
