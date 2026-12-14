import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AdWhyContext, AdWhySheet, type AdWhyTarget } from "@truman3/ui";
import { type ReactNode, useMemo, useState } from "react";
import Markdown from "react-markdown";
import { type FlowState, sitePageQuery } from "../api.ts";
import { track } from "../tracking.ts";

/**
 * Lets an ad's label explain the ad (ADR 132), where the study has site pages on. The explanation
 * is the `ad-why` page, or an ad's own text; where the page isn't in this condition's pages, the
 * labels stay plain chips. One sheet is open at a time, and opening it is recorded.
 */
export function AdWhyProvider({ flow, children }: { flow: FlowState; children: ReactNode }) {
  const pages = flow.site.pages;
  const hasWhy = pages?.some(({ key }) => key === "ad-why") ?? false;
  const hasPreferences = pages?.some(({ key }) => key === "ad-preferences") ?? false;
  const page = useQuery({ ...sitePageQuery("ad-why"), enabled: hasWhy });
  const pageText = hasWhy && page.data?.kind === "written" ? page.data.text : null;
  const [shown, setShown] = useState<AdWhyTarget | null>(null);

  const value = useMemo(
    () => ({
      pageText,
      adLabels: flow.site.adLabels,
      openKey: shown?.key ?? null,
      open: (target: AdWhyTarget) => {
        setShown(target);
        track({
          type: "ad.why_opened",
          ...(target.contentId ? { targetContentId: target.contentId } : {}),
          payload: { ad: target.key, kind: target.kind },
        });
      },
    }),
    [pageText, flow.site.adLabels, shown],
  );

  if (!pages) {
    return children;
  }
  return (
    <AdWhyContext.Provider value={value}>
      {children}
      {shown && (
        <AdWhySheet
          advertiser={shown.advertiser}
          onClose={() => setShown(null)}
          preferences={
            hasPreferences ? (
              <Link
                to="/site/$page"
                params={{ page: "ad-preferences" }}
                search={{ from: "ad-why" }}
                onClick={() => setShown(null)}
              >
                Ad preferences
              </Link>
            ) : undefined
          }
        >
          <Markdown>{shown.text}</Markdown>
        </AdWhySheet>
      )}
    </AdWhyContext.Provider>
  );
}
