import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, useNavigate } from "@tanstack/react-router";
import {
  type FeedQuestion,
  type FeedWarning,
  type QuestionAnswer,
  textOnAccent,
} from "@truman3/core";
import {
  BrandName,
  type Chrome,
  ChromeProvider,
  LinkIcon,
  PageBody,
  PageHeader,
  type PageLink,
  PlatformProvider,
  QuestionCard,
  type TextLinks,
  TextLinksContext,
  WarningNotice,
} from "@truman3/ui";
import { useEffect, useRef } from "react";
import { type FlowState, get, meQuery, post } from "../api.ts";
import { newId } from "../ids.ts";
import { useLive } from "../live.ts";
import { flushTracking, track } from "../tracking.ts";
import { AdWhyProvider } from "./AdWhyProvider.tsx";
import { NewPostDialog } from "./NewPostDialog.tsx";

const POLL_EVERY_MS = 30_000;
/** How often to check whether a beat is asking them something (ADR 89). */
const ASK_EVERY_MS = 10_000;

/** Layouts whose sections show an icon before each word. A forum draws its own (ForumHeader). */
const ICON_LAYOUTS: string[] = ["photo", "short-posts", "classic", "short-video"];

/**
 * On a platform that shows icons for its sections, an icon goes before each link's word. The link
 * stretches over the icon too, so either one can be pressed.
 */
function withIcon(link: PageLink): PageLink {
  return {
    ...link,
    render: (className) => (
      <span className="relative flex items-center has-[[aria-current=page]]:font-bold has-[[aria-current=page]]:text-accent">
        <LinkIcon name={link.key} className="pointer-events-none absolute left-3 h-6 w-6" />
        {link.render(`${className} pl-12 after:absolute after:inset-0`)}
      </span>
    ),
  };
}

const LINK = "font-medium text-accent underline-offset-2 hover:underline";
const TEXT_LINKS: TextLinks = {
  renderTag: (tag, children) => (
    <Link to="/tags/$tag" params={{ tag }} className={LINK}>
      {children}
    </Link>
  ),
  renderMention: (username, children) => (
    <Link to="/u/$username" params={{ username }} className={LINK}>
      {children}
    </Link>
  ),
  renderPlace: (place, children) => (
    <Link to="/places/$place" params={{ place }} className="underline-offset-2 hover:underline">
      {children}
    </Link>
  ),
};

/** Puts the study's light or dark on the page, following the device if that's what it chose. */
function useTheme(theme: FlowState["theme"]) {
  useEffect(() => {
    const root = document.documentElement;
    const device = window.matchMedia?.("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "device" && Boolean(device?.matches));
      root.dataset.theme = dark ? "dark" : "light";
    };
    apply();
    device?.addEventListener?.("change", apply);
    return () => {
      device?.removeEventListener?.("change", apply);
      root.dataset.theme = "light";
    };
  }, [theme]);
}

/**
 * Puts the platform's colors on the whole page, so the page behind posts takes them too, and so
 * does a window that opens above everything.
 */
export function useSkin(
  layout: FlowState["layout"] | undefined,
  accent: FlowState["accent"] | undefined,
) {
  useEffect(() => {
    const root = document.documentElement;
    if (!layout) {
      return;
    }
    root.dataset.layout = layout;
    if (accent) {
      root.style.setProperty("--accent-base", accent);
      root.style.setProperty("--color-on-accent", textOnAccent(accent));
    }
    return () => {
      delete root.dataset.layout;
      root.style.removeProperty("--accent-base");
      root.style.removeProperty("--color-on-accent");
    };
  }, [layout, accent]);
}

/** The header and page around everything once someone's in the feed. */
export function Shell({ flow, onAdvanced }: { flow: FlowState; onAdvanced: () => void }) {
  const me = useQuery({ ...meQuery, refetchInterval: POLL_EVERY_MS });
  const unread = me.data?.unreadNotifications ?? 0;
  const unreadMessages = me.data?.unreadMessages ?? 0;
  useTheme(flow.theme);
  useLive(flow.shared);
  const client = useQueryClient();
  const navigate = useNavigate();
  // On a phone, some kinds of site start a post from their own bars, on any page.
  const newPost = useRef<HTMLDialogElement>(null);
  const canPost = flow.features.posting && Boolean(me.data);
  const warnings = useQuery({
    queryKey: ["warnings"],
    queryFn: () => get<{ warnings: FeedWarning[] }>("/warnings"),
    enabled: flow.features.warnings,
    refetchInterval: POLL_EVERY_MS,
  });
  const acknowledge = useMutation({
    mutationFn: (id: string) => post(`/warnings/${id}/acknowledge`),
    onSuccess: () => client.invalidateQueries({ queryKey: ["warnings"] }),
  });
  // What a beat is asking them, if anything (ADR 89). One at a time, oldest first.
  const questions = useQuery({
    queryKey: ["questions"],
    queryFn: () => get<{ questions: FeedQuestion[] }>("/questions"),
    enabled: flow.features.questions,
    // Sooner than the rest, since a question is about a moment that's passing.
    refetchInterval: ASK_EVERY_MS,
  });
  const respond = useMutation({
    mutationFn: ({
      id,
      shownAt,
      answers,
    }: {
      id: string;
      shownAt: string;
      answers?: Record<string, QuestionAnswer>;
    }) =>
      answers
        ? post(`/questions/${id}/answer`, { answers, shownAt })
        : post(`/questions/${id}/dismiss`, { shownAt }),
    onSuccess: () => client.invalidateQueries({ queryKey: ["questions"] }),
  });
  const asking = questions.data?.questions[0];

  const finish = useMutation({
    mutationFn: () => {
      flushTracking();
      return post("/me/flow/advance", { position: flow.position });
    },
    onSuccess: onAdvanced,
  });

  const links: PageLink[] = [
    ...(flow.features.spaces
      ? [
          {
            key: "spaces",
            label: "Communities",
            render: (className: string) => (
              <Link to="/spaces" className={className}>
                Communities
              </Link>
            ),
          },
        ]
      : []),
    ...(flow.features.trending || flow.features.whoToFollow || flow.features.exploreGrid
      ? [
          {
            key: "explore",
            label: "Explore",
            render: (className: string) => (
              <Link to="/explore" className={className}>
                Explore
              </Link>
            ),
          },
        ]
      : []),
    // With spaces, each community's page and the list of them link here instead.
    ...(flow.features.modLog && !flow.features.spaces
      ? [
          {
            key: "mod-log",
            label: "Mod log",
            render: (className: string) => (
              <Link to="/mod-log" className={className}>
                Mod log
              </Link>
            ),
          },
        ]
      : []),
    ...(flow.features.notifications
      ? [
          {
            key: "notifications",
            label: "Notifications",
            render: (className: string) => (
              <Link
                to="/notifications"
                className={`relative ${className}`}
                aria-label={`Notifications, ${unread} new`}
              >
                Notifications
                {unread > 0 && (
                  <span className="absolute top-0 right-0 rounded-full bg-rose-600 px-1 text-[0.65rem] leading-4 text-white">
                    {unread}
                  </span>
                )}
              </Link>
            ),
          },
        ]
      : []),
    ...(flow.features.messages
      ? [
          {
            key: "messages",
            label: "Messages",
            render: (className: string) => (
              <Link
                to="/messages"
                className={`relative ${className}`}
                aria-label={`Messages, ${unreadMessages} new`}
              >
                Messages
                {unreadMessages > 0 && (
                  <span className="absolute top-0 right-0 rounded-full bg-rose-600 px-1 text-[0.65rem] leading-4 text-white">
                    {unreadMessages}
                  </span>
                )}
              </Link>
            ),
          },
        ]
      : []),
    ...(flow.site.community
      ? [
          {
            key: "community",
            label: flow.site.community,
            render: (className: string) => (
              <Link to="/community" className={className}>
                {flow.site.community}
              </Link>
            ),
          },
        ]
      : []),
    ...(flow.site.hasRules
      ? [
          {
            key: "rules",
            label: "Rules",
            render: (className: string) => (
              <Link to="/rules" search={{ from: "menu" }} className={className}>
                Rules
              </Link>
            ),
          },
        ]
      : []),
    ...(me.data
      ? [
          {
            key: "profile",
            label: "Profile",
            render: (className: string) => (
              <Link to="/u/$username" params={{ username: me.data.username }} className={className}>
                Profile
              </Link>
            ),
          },
        ]
      : []),
  ];

  const chrome: Chrome = {
    siteName: flow.site.name,
    viewer: me.data
      ? {
          name: me.data.name,
          username: me.data.username,
          pictureUrl: me.data.pictureUrl,
          render: (className, children) => (
            <Link to="/u/$username" params={{ username: me.data.username }} className={className}>
              {children}
            </Link>
          ),
        }
      : null,
    // With search on, a search goes to the search page, except a #word, which still goes to its
    // hashtag page when hashtags are on. With it off, a search goes to that word's hashtag page,
    // the one place there is to look something up.
    onSearch: flow.features.search
      ? (words) => {
          if (words.startsWith("#") && flow.features.hashtags) {
            const tag = words.split(/\s+/)[0]?.replace(/^#/, "").toLowerCase();
            if (tag) {
              navigate({ to: "/tags/$tag", params: { tag } });
              return;
            }
          }
          navigate({ to: "/search", search: { q: words, tab: "top", s: newId() } });
        }
      : flow.features.hashtags
        ? (words) => {
            const tag = words.split(/\s+/)[0]?.replace(/^#/, "").toLowerCase();
            if (tag) {
              navigate({ to: "/tags/$tag", params: { tag } });
            }
          }
        : undefined,
    // Where a layout has no room for the box, as on a phone, an icon opens the search page.
    searchPage: flow.features.search
      ? (className, children) => (
          <Link to="/search" search={{ q: "", tab: "top", s: "" }} className={className}>
            {children}
          </Link>
        )
      : undefined,
    messages: flow.features.messages
      ? {
          unread: unreadMessages,
          render: (className, children) => (
            <Link to="/messages" className={className}>
              {children}
            </Link>
          ),
        }
      : undefined,
    go: {
      ...(flow.features.spaces
        ? {
            spaces: (className, children) => (
              <Link to="/spaces" className={className}>
                {children}
              </Link>
            ),
          }
        : {}),
      ...(flow.features.trending || flow.features.whoToFollow || flow.features.exploreGrid
        ? {
            explore: (className, children) => (
              <Link to="/explore" className={className}>
                {children}
              </Link>
            ),
          }
        : {}),
      ...(flow.features.saving && me.data
        ? {
            saved: (className, children) => (
              <Link to="/u/$username" params={{ username: me.data.username }} className={className}>
                {children}
              </Link>
            ),
          }
        : {}),
      ...(me.data
        ? {
            account: (className, children) => (
              <Link to="/account" className={className}>
                {children}
              </Link>
            ),
            settings: (className, children) => (
              <Link to="/settings" className={className}>
                {children}
              </Link>
            ),
          }
        : {}),
      ...(flow.site.hasRules
        ? {
            rules: (className, children) => (
              <Link to="/rules" search={{ from: "menu" }} className={className}>
                {children}
              </Link>
            ),
          }
        : {}),
      ...(flow.site.hasTerms
        ? {
            terms: (className, children) => (
              <Link
                to="/site/$page"
                params={{ page: "terms" }}
                search={{ from: "link" }}
                className={className}
              >
                {children}
              </Link>
            ),
          }
        : {}),
      ...(flow.site.hasPrivacy
        ? {
            privacy: (className, children) => (
              <Link
                to="/site/$page"
                params={{ page: "privacy" }}
                search={{ from: "link" }}
                className={className}
              >
                {children}
              </Link>
            ),
          }
        : {}),
    },
    sitePage: flow.site.pages
      ? {
          keys: new Set(flow.site.pages.map(({ key }) => key)),
          hidden: new Set(flow.site.hiddenPages),
          render: (page, from, className, children) => (
            <Link to="/site/$page" params={{ page }} search={{ from }} className={className}>
              {children}
            </Link>
          ),
        }
      : undefined,
    onDecor: (key, label) =>
      track({ type: "decor.pressed", payload: { key, label, page: window.location.pathname } }),
    compose: canPost ? () => newPost.current?.showModal() : undefined,
  };

  return (
    <PlatformProvider platform={flow}>
      <ChromeProvider value={chrome}>
        <div className="min-h-dvh">
          <PageHeader
            renderBrand={(className) => (
              <Link to="/" className={className}>
                {flow.site.logoUrl ? (
                  <img
                    src={flow.site.logoUrl}
                    alt={flow.site.name}
                    className="h-8 max-w-40 object-contain"
                  />
                ) : (
                  <BrandName name={flow.site.name} />
                )}
              </Link>
            )}
            home={(ICON_LAYOUTS.includes(flow.layout) ? withIcon : (link: PageLink) => link)({
              key: "home",
              label: "Home",
              render: (className) => (
                // Only on the feed itself, or it would be marked as where they are on every page.
                <Link to="/" activeOptions={{ exact: true }} className={className}>
                  Home
                </Link>
              ),
            })}
            links={ICON_LAYOUTS.includes(flow.layout) ? links.map(withIcon) : links}
            action={
              flow.canFinish ? (
                <button
                  type="button"
                  onClick={() => finish.mutate()}
                  disabled={finish.isPending}
                  className="rounded bg-accent-fill px-3 py-1.5 text-sm text-on-accent"
                >
                  Finish
                </button>
              ) : undefined
            }
          />
          <PageBody>
            <main className="mx-auto max-w-[84rem] pb-16 sm:px-3 sm:pt-4">
              {(warnings.data?.warnings ?? []).map((warning) => (
                <div key={warning.id} className="mb-3">
                  <WarningNotice warning={warning} onAcknowledge={(id) => acknowledge.mutate(id)} />
                </div>
              ))}
              <AdWhyProvider flow={flow}>
                <TextLinksContext.Provider value={TEXT_LINKS}>
                  <Outlet />
                </TextLinksContext.Provider>
              </AdWhyProvider>
              {canPost && (
                <NewPostDialog
                  style={flow.platformStyle}
                  several={flow.features.galleries}
                  dialogRef={newPost}
                />
              )}
              {asking && (
                <QuestionCard
                  // A new question starts with no answers, and its own time on screen.
                  key={asking.id}
                  question={asking}
                  busy={respond.isPending}
                  error={respond.error?.message}
                  onAnswer={(id, answers, shownAt) => respond.mutate({ id, answers, shownAt })}
                  onDismiss={(id, shownAt) => respond.mutate({ id, shownAt })}
                />
              )}
              {(flow.site.hasTerms || flow.site.hasPrivacy) && (
                // Small print at the bottom, as real sites have.
                <footer className="mt-8 flex justify-center gap-4 text-xs text-stone-500">
                  {flow.site.hasTerms && (
                    <Link
                      to="/site/$page"
                      params={{ page: "terms" }}
                      search={{ from: "link" }}
                      className="hover:underline"
                    >
                      Terms of service
                    </Link>
                  )}
                  {flow.site.hasPrivacy && (
                    <Link
                      to="/site/$page"
                      params={{ page: "privacy" }}
                      search={{ from: "link" }}
                      className="hover:underline"
                    >
                      Privacy policy
                    </Link>
                  )}
                </footer>
              )}
            </main>
          </PageBody>
        </div>
      </ChromeProvider>
    </PlatformProvider>
  );
}
