import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { fillSiteName, SETTINGS_LAYOUT } from "@truman3/core";
import { SettingsList, type SettingsRow, type SettingsSection } from "@truman3/ui";
import type { ReactNode } from "react";
import { flowQuery, meQuery } from "../api.ts";
import { BackBar } from "../components/BackBar.tsx";

/** A line that opens one of the site's pages, written or settings, from here. */
function sitePageRow(key: string, label: string): SettingsRow {
  return {
    key,
    label,
    render: (className, children) => (
      <Link
        to="/site/$page"
        params={{ page: key }}
        search={{ from: "settings" }}
        className={className}
      >
        {children}
      </Link>
    ),
  };
}

/**
 * A settings page, as apps have one (ADR 105). Each line at the top opens a real page this study
 * has: editing a profile, saved posts, the rules, the terms, and About where the study has written
 * site pages. Under them, where the study shows things for show, are the lines a real app would
 * also have.
 *
 * Where the study has site pages, the page is laid out as this kind of site lays out its own
 * (`SETTINGS_LAYOUT`): its title, then under the real lines, its sections with a line for each
 * settings page, such as Notifications, that the condition has, and then Help and About. The lines
 * for show aren't drawn then, since the real pages take their place, even where the condition
 * hides every settings page.
 */
export function SettingsPage() {
  const flow = useQuery(flowQuery);
  const me = useQuery(meQuery);
  if (!flow.data || !me.data) {
    return null;
  }
  const { features, site, layout } = flow.data;
  const { username } = me.data;
  const about = site.pages?.find(({ key }) => key === "about");
  const settingsPages = site.pages?.filter(({ kind }) => kind === "settings") ?? [];
  const laidOut = SETTINGS_LAYOUT[layout];
  // With site pages, the page is laid out as this kind of site's, even where the condition hides
  // every settings page: its sections are then empty, and Help and About are left.
  const sections: SettingsSection[] | undefined =
    site.pages !== null
      ? laidOut.sections.map(({ heading, pages }) => ({
          heading: heading === null ? null : fillSiteName(heading, site.name),
          rows: pages.flatMap((key) => {
            const page = settingsPages.find((each) => each.key === key);
            return page ? [sitePageRow(page.key, page.title)] : [];
          }),
        }))
      : undefined;
  const aboutRow = about ? [sitePageRow("about", about.title)] : [];
  const rows: SettingsRow[] = [
    {
      key: "profile",
      label: "Edit profile",
      render: (className, children) => (
        <Link to="/account" className={className}>
          {children}
        </Link>
      ),
    },
    ...(features.saving
      ? [
          {
            key: "saved",
            label: "Saved posts",
            render: (className: string, children: ReactNode) => (
              <Link to="/u/$username" params={{ username }} className={className}>
                {children}
              </Link>
            ),
          },
        ]
      : []),
    ...(site.hasRules
      ? [
          {
            key: "rules",
            label: "Community rules",
            render: (className: string, children: ReactNode) => (
              <Link to="/rules" search={{ from: "menu" }} className={className}>
                {children}
              </Link>
            ),
          },
        ]
      : []),
    ...(features.modLog && !features.spaces
      ? [
          {
            key: "mod-log",
            label: "Mod log",
            render: (className: string, children: ReactNode) => (
              <Link to="/mod-log" className={className}>
                {children}
              </Link>
            ),
          },
        ]
      : []),
    ...(site.hasTerms
      ? [
          {
            key: "terms",
            label: "Terms of service",
            render: (className: string, children: ReactNode) => (
              <Link
                to="/site/$page"
                params={{ page: "terms" }}
                search={{ from: "settings" }}
                className={className}
              >
                {children}
              </Link>
            ),
          },
        ]
      : []),
    ...(site.hasPrivacy
      ? [
          {
            key: "privacy",
            label: "Privacy policy",
            render: (className: string, children: ReactNode) => (
              <Link
                to="/site/$page"
                params={{ page: "privacy" }}
                search={{ from: "settings" }}
                className={className}
              >
                {children}
              </Link>
            ),
          },
        ]
      : []),
    // The cover story, on every kind of site, where the study has site pages and this condition
    // has About (ADR 129). Its title is "About" and the site's name. With settings pages, it's at
    // the end, after Help.
    ...(sections ? [] : aboutRow),
  ];
  return (
    <div className="mx-auto max-w-xl">
      <BackBar title={sections ? fillSiteName(laidOut.title, site.name) : "Settings"} />
      <SettingsList rows={rows} {...(sections ? { sections, end: aboutRow } : {})} />
    </div>
  );
}
