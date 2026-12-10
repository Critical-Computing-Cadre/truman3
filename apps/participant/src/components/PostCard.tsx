import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { FeedAuthor, FeedComment, FeedPost } from "@truman3/core";
import {
  CommentBox,
  FeedPostView,
  usePlatform,
  type VideoWatching,
  VideoWatchingContext,
} from "@truman3/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { flowQuery, meQuery, post as send, type Written } from "../api.ts";
import { createDwellTimer } from "../dwell.ts";
import { flushTracking, rememberOpenedFrom, track } from "../tracking.ts";
import { AreYouSure } from "./AreYouSure.tsx";
import { CrosspostDialog } from "./CrosspostDialog.tsx";
import { QuoteDialog } from "./QuoteDialog.tsx";
import { SubscribeButton } from "./SubscribeButton.tsx";

/** Counts as being looked at once half of it is on screen. */
const IN_VIEW_THRESHOLD = 0.5;

/**
 * The box to reply, held to the bottom of a phone's screen on a post's own page. On a wider screen
 * it takes up no room of its own and what's inside sits where the layout puts it.
 */
const PINNED =
  "max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-30 max-md:m-0 max-md:space-y-1 max-md:border-t max-md:border-stone-200 max-md:bg-white max-md:px-3 max-md:py-2 md:contents";

function useContentDwell(contentId: string, surface: string) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }

    const timer = createDwellTimer();
    const report = (dwellMs: number) => {
      if (dwellMs > 0) {
        track({
          type: "content.viewed",
          targetContentId: contentId,
          payload: { dwellMs, surface },
        });
      }
    };

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) {
          report(timer.setInView(entry.isIntersecting));
        }
      },
      { threshold: IN_VIEW_THRESHOLD },
    );
    observer.observe(element);

    const onVisibility = () => report(timer.setTabVisible(document.visibilityState === "visible"));
    // Ahead of tracking's own listener, which sends what's waiting as the page closes, so this
    // last report goes with it. Listeners that capture run first.
    document.addEventListener("visibilitychange", onVisibility, { capture: true });
    const onPageHide = () => report(timer.setInView(false));
    window.addEventListener("pagehide", onPageHide, { capture: true });

    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility, { capture: true });
      window.removeEventListener("pagehide", onPageHide, { capture: true });
      report(timer.setInView(false));
    };
  }, [contentId, surface]);

  return ref;
}

/** A post a participant can act on. How it looks comes from FeedPostView, shared with researchers. */
export function PostCard({
  post,
  surface = "feed",
  onOpen,
}: {
  post: FeedPost;
  surface?: string;
  /** Called when someone opens the post's own page from this card. */
  onOpen?: () => void;
}) {
  const ref = useContentDwell(post.id, surface);
  const navigate = useNavigate();
  const client = useQueryClient();
  const me = useQuery(meQuery);
  const flow = useQuery(flowQuery);
  const [replying, setReplying] = useState(false);
  const [replyTo, setReplyTo] = useState<FeedComment | null>(null);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [quoting, setQuoting] = useState(false);
  const quoteDialog = useRef<HTMLDialogElement>(null);
  const repost = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      send(`/content/${id}/repost`, { active }),
    onSettled: () => client.invalidateQueries(),
  });
  useEffect(() => {
    if (quoting) {
      quoteDialog.current?.showModal();
    }
  }, [quoting]);
  const crosspostDialog = useRef<HTMLDialogElement>(null);
  const [crossposting, setCrossposting] = useState(false);
  /** Whether comments are here, or wait on the post's own page. */
  const detail = surface === "post";
  // One video at a time has its comments on a sheet of their own, so nothing's pinned there.
  const { layout } = usePlatform();
  const pinned = detail && layout !== "short-video";
  const pages = flow.data?.features.postPages ?? false;
  const openPost = () => {
    onOpen?.();
    rememberOpenedFrom(surface);
    void navigate({ to: "/p/$postId", params: { postId: post.id } });
  };

  const action = useMutation({
    mutationFn: ({ url, active }: { url: string; active: boolean }) => send(url, { active }),
    onSettled: () => client.invalidateQueries(),
  });

  const vote = useMutation({
    mutationFn: ({ id, value }: { id: string; value: "up" | "down" | null }) =>
      send(`/content/${id}/vote`, { value }),
    onSettled: () => client.invalidateQueries(),
  });

  const pollVote = useMutation({
    mutationFn: ({ id, option }: { id: string; option: number }) =>
      send(`/content/${id}/poll`, { option }),
    onSettled: () => client.invalidateQueries(),
  });

  const [asked, setAsked] = useState<NonNullable<Written["confirm"]> | null>(null);
  const comment = useMutation({
    mutationFn: ({ body, confirmedRule }: { body: string; confirmedRule?: string }) =>
      send<Written>(`/content/${replyTo?.id ?? post.id}/comments`, {
        body,
        ...(confirmedRule ? { confirmedRule } : {}),
      }),
    onSuccess: (written) => {
      if (written.confirm) {
        setAsked(written.confirm);
        return;
      }
      setAsked(null);
      setDraft("");
      setReplying(false);
      setReplyTo(null);
    },
    onSettled: () => client.invalidateQueries(),
  });

  // A box that only appears on reply can't take the cursor until it's on the page.
  useEffect(() => {
    if (replying || replyTo) {
      inputRef.current?.focus();
    }
  }, [replying, replyTo]);

  // The window only needs its lists once someone asks for it.
  useEffect(() => {
    if (crossposting) {
      crosspostDialog.current?.showModal();
    }
  }, [crossposting]);

  // A video site has Subscribe beside the channel's name on a watch page (ADR 96).
  const subscribe =
    usePlatform().layout === "video" && Boolean(flow.data?.features.following) && detail;
  // Each spell of watching this post's video, if it has one (ADR 94).
  const reportWatching = useCallback(
    (watching: VideoWatching) => {
      track({
        type: "video.watched",
        targetContentId: post.id,
        payload: { ...watching, surface },
      });
      // Sent at once, since a beat may be waiting on it (ADR 100).
      flushTracking();
    },
    [post.id, surface],
  );

  return (
    <>
      {quoting && (
        <QuoteDialog post={post} dialogRef={quoteDialog} onClose={() => setQuoting(false)} />
      )}
      {crossposting && (
        <CrosspostDialog
          post={post}
          dialogRef={crosspostDialog}
          onClose={() => setCrossposting(false)}
        />
      )}
      <VideoWatchingContext.Provider value={reportWatching}>
        <FeedPostView
          post={post}
          rootRef={ref}
          detail={detail}
          {...(pages
            ? {
                renderPostLink: (postId: string, className: string, children: ReactNode) => (
                  <Link
                    to="/p/$postId"
                    params={{ postId }}
                    className={className}
                    onClick={() => {
                      onOpen?.();
                      rememberOpenedFrom(surface);
                    }}
                  >
                    {children}
                  </Link>
                ),
              }
            : {})}
          actions={{
            onLike: (id, active) => action.mutate({ url: `/content/${id}/like`, active }),
            onVote: (id, value) => vote.mutate({ id, value }),
            onFlag: (id, active) => action.mutate({ url: `/content/${id}/flag`, active }),
            onSave: (id, active) => action.mutate({ url: `/content/${id}/save`, active }),
            onHide: (id, active) => action.mutate({ url: `/content/${id}/hide`, active }),
            onMuteThread: (id, active) =>
              action.mutate({ url: `/content/${id}/mute-thread`, active }),
            // Copied first, since a browser only allows it straight after a click.
            onShare: async (id) => {
              const copied = await navigator.clipboard
                .writeText(`${window.location.origin}/p/${id}`)
                .then(() => true)
                .catch(() => false);
              if (copied) {
                await send(`/content/${id}/share`, { method: "copy" }).catch(() => {});
              }
              return copied;
            },
            onOpenLink: (id) => {
              send(`/content/${id}/link-opened`).catch(() => {});
            },
            onReveal: (id) => {
              send(`/content/${id}/reveal`).catch(() => {});
            },
            onLabelShown: (id, label) => {
              send(`/content/${id}/label-shown`, { label }).catch(() => {});
            },
            onUnfold: (id) => {
              send(`/content/${id}/unfold`).catch(() => {});
            },
            onLabelAnswered: (id, label, agree) => {
              send(`/content/${id}/label-answer`, { label, agree }).catch(() => {});
            },
            ...(flow.data?.site.hasRules
              ? { onOpenRules: () => navigate({ to: "/rules", search: { from: "label" } }) }
              : {}),
            onAppeal: (id, text) => {
              send(`/content/${id}/appeal`, { text })
                .catch(() => {})
                .finally(() => client.invalidateQueries());
            },
            onPollVote: (id, option) => pollVote.mutate({ id, option }),
            onCrosspost: () => setCrossposting(true),
            onRepost: (id, active) => repost.mutate({ id, active }),
            onRateNote: (id, value) => {
              send(`/content/${id}/note-rating`, { value })
                .catch(() => {})
                .finally(() => client.invalidateQueries());
            },
            onQuote: () => setQuoting(true),
            onReply: () => {
              if (pages && !detail) {
                openPost();
                return;
              }
              setReplying(true);
              inputRef.current?.focus();
            },
            ...(post.locked || post.removed ? {} : { onReplyTo: setReplyTo }),
          }}
          renderSpace={(key, className, name) => (
            <Link to="/spaces/$key" params={{ key }} className={className}>
              {name}
            </Link>
          )}
          {...(subscribe
            ? { renderFollow: (author: FeedAuthor) => <SubscribeButton author={author} /> }
            : {})}
          renderAuthor={(author, className, children) => (
            <Link to="/u/$username" params={{ username: author.username }} className={className}>
              {children}
            </Link>
          )}
          belowComments={
            post.locked && detail && flow.data?.features.comments ? (
              <p className="text-sm text-stone-500">
                This post is locked, so nobody can add new comments.
              </p>
            ) : (
              !post.locked &&
              !post.removed &&
              me.data &&
              (detail || !pages) &&
              (flow.data?.commentBox === "open" || replying || replyTo) && (
                // On a post's own page on a phone, the box to reply stays at the bottom of the
                // screen, as in apps (ADR 106). Anywhere else it's where the layout puts it.
                <div data-testid="reply-bar" className={pinned ? PINNED : "contents"}>
                  {replyTo && (
                    <p className="flex justify-between text-xs text-stone-500">
                      <span>Replying to {replyTo.author.name}</span>
                      <button type="button" className="underline" onClick={() => setReplyTo(null)}>
                        Cancel
                      </button>
                    </p>
                  )}
                  {asked && (
                    <AreYouSure
                      asked={asked}
                      sending={comment.isPending}
                      onPost={() => comment.mutate({ body: draft, confirmedRule: asked.rule })}
                      onBack={() => setAsked(null)}
                    />
                  )}
                  <CommentBox
                    seed={me.data.username}
                    pictureUrl={me.data.pictureUrl}
                    value={draft}
                    onChange={setDraft}
                    onSubmit={() => comment.mutate({ body: draft })}
                    {...(flow.data?.maxPostLength ? { maxLength: flow.data.maxPostLength } : {})}
                    sending={comment.isPending}
                    inputRef={inputRef}
                  />
                </div>
              )
            )
          }
        />
      </VideoWatchingContext.Provider>
    </>
  );
}
