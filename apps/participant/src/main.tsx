import { MutationCache, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  redirect,
  useParams,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import { usePlatform } from "@truman3/ui";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { type PreviewSitePageData, sitePageQuery } from "./api.ts";
import { BackBar } from "./components/BackBar.tsx";
import "./index.css";
import { ChannelPage } from "./pages/ChannelPage.tsx";
import { CommunityPage } from "./pages/CommunityPage.tsx";
import { EditProfilePage } from "./pages/EditProfilePage.tsx";
import { ExplorePage, PlacePage, TagPage } from "./pages/ExplorePage.tsx";
import { FeedPage } from "./pages/FeedPage.tsx";
import { FlowGate } from "./pages/FlowGate.tsx";
import { JoinPage } from "./pages/JoinPage.tsx";
import { ConversationPage, MessagesPage } from "./pages/MessagesPage.tsx";
import { ModLogPage } from "./pages/ModLogPage.tsx";
import { NotificationsPage } from "./pages/NotificationsPage.tsx";
import { PilotPage } from "./pages/PilotPage.tsx";
import { PostPage } from "./pages/PostPage.tsx";
import { ProfilePage } from "./pages/ProfilePage.tsx";
import { RulesPage } from "./pages/RulesPage.tsx";
import { SearchPage } from "./pages/SearchPage.tsx";
import { SettingsPage } from "./pages/SettingsPage.tsx";
import { SettingsSitePage } from "./pages/SettingsSitePage.tsx";
import { SpacePage, SpacesPage } from "./pages/SpacesPage.tsx";
import { StreamsPage } from "./pages/StreamsPage.tsx";
import { WrittenSitePage } from "./pages/WrittenSitePage.tsx";
import { track } from "./tracking.ts";

function PageViews() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  useEffect(() => {
    if (!pathname.startsWith("/join/") && !pathname.startsWith("/pilot/")) {
      track({ type: "page.viewed", payload: { page: pathname } });
    }
  }, [pathname]);

  return <Outlet />;
}

const rootRoute = createRootRoute({ component: PageViews });

const joinRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/join/$slug",
  component: JoinPage,
});

const pilotRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/pilot/$token",
  component: PilotPage,
});

/** Everything past joining goes through the study's flow. The feed pages only show on its feed step. */
const gateRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "gate",
  component: FlowGate,
});

/** Home: the feed, or on a live stream site, its channels (ADR 112). */
function HomePage() {
  return usePlatform().layout === "live" ? <StreamsPage /> : <FeedPage />;
}

/** Someone's page: their profile, or on a live stream site, their channel. */
function PersonPage() {
  const { username } = useParams({ from: "/gate/u/$username" });
  return usePlatform().layout === "live" ? <ChannelPage username={username} /> : <ProfilePage />;
}

const feedRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/",
  component: HomePage,
});

const spacesRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/spaces",
  component: SpacesPage,
});

const spaceRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/spaces/$key",
  component: SpacePage,
});

const postRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/p/$postId",
  component: PostPage,
});

const notificationsRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/notifications",
  component: NotificationsPage,
});

const messagesRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/messages",
  component: MessagesPage,
});

const conversationRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/messages/$username",
  component: ConversationPage,
});

const communityRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/community",
  component: CommunityPage,
});

const rulesRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/rules",
  validateSearch: (search: Record<string, unknown>): { from: "label" | "menu" } => ({
    from: search.from === "label" ? "label" : "menu",
  }),
  component: RulesPage,
});

/**
 * A page of the site, and what opened it, to record: a written page, such as About or Help
 * (ADR 129), or a settings page, such as Notifications.
 */
function SitePageRoute() {
  const { page } = useParams({ from: "/gate/site/$page" });
  const { from } = useSearch({ from: "/gate/site/$page" });
  const opened = useQuery(sitePageQuery(page));
  if (opened.isPending) {
    return null;
  }
  // A new opening for each page, so each one is recorded on its own.
  const key = `${page} ${from}`;
  const data = opened.data;
  if (!data) {
    return <WrittenSitePage key={key} page={page} written={null} from={from} />;
  }
  switch (data.kind) {
    case "written":
      return <WrittenSitePage key={key} page={page} written={data} from={from} />;
    case "settings":
      return <SettingsSitePage key={key} page={page} settings={data} from={from} />;
    case "preview":
      return <PreviewPlaceholder preview={data} />;
    default: {
      // A kind of page the app doesn't draw yet fails typecheck here.
      const unhandled: never = data;
      return unhandled;
    }
  }
}

/**
 * Until the app draws preview pages: the page's name and its banner, with nothing recorded.
 * PreviewSitePage replaces it.
 */
function PreviewPlaceholder({ preview }: { preview: PreviewSitePageData }) {
  return (
    <div className="mx-auto max-w-xl">
      <BackBar title={preview.title} />
      {preview.banner ? (
        <p className="bg-white p-6 sm:rounded-lg sm:shadow-sm" data-testid="site-page">
          {preview.banner}
        </p>
      ) : null}
    </div>
  );
}

const sitePageRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/site/$page",
  validateSearch: (search: Record<string, unknown>): { from: string } => ({
    from: typeof search.from === "string" && search.from ? search.from.slice(0, 80) : "link",
  }),
  component: SitePageRoute,
});

// Where the terms and privacy pages were before every written page had one place (ADR 129).
const termsRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/terms",
  beforeLoad: () => {
    throw redirect({ to: "/site/$page", params: { page: "terms" }, search: { from: "link" } });
  },
});

const privacyRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/privacy",
  beforeLoad: () => {
    throw redirect({ to: "/site/$page", params: { page: "privacy" }, search: { from: "link" } });
  },
});

const exploreRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/explore",
  component: ExplorePage,
});

const tagRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/tags/$tag",
  component: TagPage,
});

const searchRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/search",
  validateSearch: (
    search: Record<string, unknown>,
  ): { q: string; tab: "top" | "posts" | "people" | "spaces"; s: string } => ({
    // Only blanks is nothing to search for, the same as an empty box.
    q: typeof search.q === "string" ? search.q.trim().slice(0, 100) : "",
    tab:
      search.tab === "posts" || search.tab === "people" || search.tab === "spaces"
        ? search.tab
        : "top",
    // Names this submission, so asking for it again isn't recorded as another search.
    s: typeof search.s === "string" && /^[0-9a-f-]{36}$/i.test(search.s) ? search.s : "",
  }),
  component: SearchPage,
});

const placeRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/places/$place",
  component: PlacePage,
});

const modLogRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/mod-log",
  component: ModLogPage,
});

const spaceModLogRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/spaces/$key/mod-log",
  component: ModLogPage,
});

const profileRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/u/$username",
  component: PersonPage,
});

const editProfileRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/account",
  component: EditProfilePage,
});

const settingsRoute = createRoute({
  getParentRoute: () => gateRoute,
  path: "/settings",
  component: SettingsPage,
});

const router = createRouter({
  routeTree: rootRoute.addChildren([
    joinRoute,
    pilotRoute,
    gateRoute.addChildren([
      feedRoute,
      settingsRoute,
      spacesRoute,
      spaceRoute,
      postRoute,
      notificationsRoute,
      messagesRoute,
      rulesRoute,
      communityRoute,
      sitePageRoute,
      termsRoute,
      privacyRoute,
      conversationRoute,
      modLogRoute,
      exploreRoute,
      tagRoute,
      searchRoute,
      placeRoute,
      spaceModLogRoute,
      profileRoute,
      editProfileRoute,
    ]),
  ]),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const queryClient: QueryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5_000, retry: 1 } },
  // A beat can ask a question right after they do something (ADR 89). So after anything they do,
  // check whether one's waiting, and it's there in a moment instead of at the next check.
  mutationCache: new MutationCache({
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["questions"] });
    },
  }),
});

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing #root element");
}

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
