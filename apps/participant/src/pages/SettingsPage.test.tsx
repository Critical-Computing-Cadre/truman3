// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen, within } from "@testing-library/react";
import {
  defaultSettingsPage,
  LAYOUT_KEYS,
  type LayoutKey,
  type SettingsPageKey,
  settingsPagesFor,
  TEMPLATES,
} from "@truman3/core";
import { type Chrome, ChromeProvider, PlatformProvider } from "@truman3/ui";
import { afterEach, describe, expect, it } from "vitest";
import type { FlowState } from "../api.ts";
import { SettingsPage } from "./SettingsPage.tsx";

/** Each kind of site's settings page: its title, and its section headings, in order. */
const EXPECTED: Record<LayoutKey, { title: string; headings: string[] }> = {
  classic: {
    title: "Settings & privacy",
    headings: ["Audience and visibility", "Your activity", "Notifications", "Preferences"],
  },
  "short-posts": { title: "Settings", headings: [] },
  photo: {
    title: "Settings and activity",
    headings: [
      "Who can see your content",
      "How others can interact with you",
      "How you use Commons",
    ],
  },
  forum: { title: "Settings", headings: ["Account", "Preferences", "Privacy"] },
  live: { title: "Settings", headings: [] },
  "short-video": { title: "Settings and privacy", headings: ["Account", "Content and display"] },
  video: { title: "Settings", headings: [] },
};

type SitePages = NonNullable<FlowState["site"]["pages"]>;

/** The pages a condition has: Help and About, and the settings pages its kind of site has. */
function pagesFor(layout: LayoutKey, without: SettingsPageKey[] = []): SitePages {
  return [
    { key: "help", title: "Help", kind: "written" },
    { key: "about", title: "About Commons", kind: "written" },
    ...settingsPagesFor(layout)
      .filter((key) => !without.includes(key))
      .map((key) => ({
        key,
        title: defaultSettingsPage(layout, key).title ?? key,
        kind: "settings" as const,
      })),
  ];
}

/** The settings page as a participant in this kind of site sees it, at /settings. */
async function draw(layout: LayoutKey, pages: SitePages | null, { decor = true } = {}) {
  // The features of a template with this kind of site.
  const template = Object.values(TEMPLATES).find((each) => each.layout === layout);
  if (!template) throw new Error(`No template has the ${layout} layout.`);
  const features = { ...template.features, decor };
  const flow = {
    layout,
    features,
    site: { name: "Commons", hasRules: false, hasTerms: false, hasPrivacy: false, pages },
  } as unknown as FlowState;
  const client = new QueryClient();
  client.setQueryData(["flow"], flow);
  client.setQueryData(["me"], { username: "ann" });

  const root = createRootRoute({ component: Outlet });
  const blank = () => null;
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: "/settings", component: SettingsPage }),
    createRoute({ getParentRoute: () => root, path: "/site/$page", component: blank }),
    createRoute({ getParentRoute: () => root, path: "/account", component: blank }),
    createRoute({ getParentRoute: () => root, path: "/u/$username", component: blank }),
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/settings"] }),
  });
  const keys = new Set((pages ?? []).map(({ key }) => key));
  const chrome: Chrome = {
    siteName: "Commons",
    viewer: null,
    go: {},
    ...(pages
      ? {
          sitePage: {
            keys,
            hidden: new Set(),
            render: (key, from, className, children) => (
              <a href={`/site/${key}?from=${from}`} className={className}>
                {children}
              </a>
            ),
          },
        }
      : {}),
  };
  render(
    <QueryClientProvider client={client}>
      <PlatformProvider platform={{ layout, features }}>
        <ChromeProvider value={chrome}>
          {/* The router's types are main.tsx's; this one has only what the page links to. */}
          <RouterProvider router={router as never} />
        </ChromeProvider>
      </PlatformProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { level: 1 });
}

describe("the settings page, on each kind of site", () => {
  afterEach(cleanup);

  it.each(LAYOUT_KEYS)(
    "%s: its title, its sections, a line for each settings page, then Help and About",
    async (layout) => {
      await draw(layout, pagesFor(layout));
      const { title, headings } = EXPECTED[layout];
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(title);
      expect(screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(
        headings,
      );

      // A line for each of its settings pages, in its order, each opening that page from here.
      const lines = [...document.querySelectorAll<HTMLAnchorElement>("section a")];
      expect(lines.map((line) => line.textContent)).toEqual(
        settingsPagesFor(layout).map((key) => defaultSettingsPage(layout, key).title),
      );
      expect(lines.map((line) => line.getAttribute("href"))).toEqual(
        settingsPagesFor(layout).map((key) => `/site/${key}?from=settings`),
      );

      // The real lines stay at the top; none of the lines for show; Help and About at the end.
      const real = within(screen.getByRole("list", { name: "Your settings" }));
      expect(real.getAllByRole("link")[0]?.textContent).toBe("Edit profile");
      expect(real.queryByRole("link", { name: /^About/ })).toBeNull();
      expect(document.querySelectorAll("[data-decor^=settings-]")).toHaveLength(0);
      const more = within(screen.getByRole("list", { name: "More settings" }));
      expect(more.getAllByRole("link").map((line) => line.textContent)).toEqual([
        "Help",
        "About Commons",
      ]);
    },
  );

  it("leaves out a page the condition hides, and a section left with nothing", async () => {
    await draw("classic", pagesFor("classic", ["audience", "language"]));
    expect(screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Your activity",
      "Notifications",
      "Preferences",
    ]);
    expect(screen.getByRole("link", { name: "Display" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Language" })).toBeNull();
  });

  it("with every settings page hidden, keeps the layout: no lines for show, only Help and About", async () => {
    await draw("classic", pagesFor("classic", settingsPagesFor("classic")));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Settings & privacy");
    expect(screen.queryAllByRole("heading", { level: 2 })).toHaveLength(0);
    expect(document.querySelectorAll("[data-decor^=settings-]")).toHaveLength(0);
    const more = within(screen.getByRole("list", { name: "More settings" }));
    expect(more.getAllByRole("link").map((line) => line.textContent)).toEqual([
      "Help",
      "About Commons",
    ]);
    expect(more.queryAllByRole("button")).toHaveLength(0);
  });

  it("with decor off, leaves out Help, and the last list when nothing is left in it", async () => {
    await draw("classic", pagesFor("classic"), { decor: false });
    const more = within(screen.getByRole("list", { name: "More settings" }));
    expect(more.getAllByRole("link").map((line) => line.textContent)).toEqual(["About Commons"]);
    cleanup();

    const noAbout = pagesFor("classic").filter(({ key }) => key !== "about");
    await draw("classic", noAbout, { decor: false });
    expect(screen.getByRole("link", { name: "Display" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "More settings" })).toBeNull();
  });

  it("without site pages, is the page it was: Settings, with the lines for show", async () => {
    await draw("classic", null);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Settings");
    expect(screen.queryAllByRole("heading", { level: 2 })).toHaveLength(0);
    const more = within(screen.getByRole("list", { name: "More settings" }));
    expect(more.getAllByRole("button").map((line) => line.textContent)).toEqual([
      "Privacy and security",
      "Notifications",
      "Appearance",
      "Languages",
      "Accessibility",
      "Help",
    ]);
  });
});
