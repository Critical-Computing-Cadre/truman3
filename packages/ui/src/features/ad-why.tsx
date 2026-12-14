import type { FeedPost } from "@truman3/core";
import { createContext, type ReactNode, useContext, useEffect, useId, useRef } from "react";

/** The ad whose sheet is wanted: a post's ad or a pre-roll, with what the sheet says. */
export interface AdWhyTarget {
  /** Tells one ad from another: a post's id, or a pre-roll ad's id. */
  key: string;
  kind: "post" | "preroll";
  /** The content a post's ad is on. A pre-roll has none. */
  contentId?: string;
  advertiser: string;
  /** What it says, as markdown: the ad's own text, else the page's. */
  text: string;
}

/**
 * What the participant app gives where a study has site pages on (ADR 132). Without it, an ad's
 * label is a plain chip as it always was, and Video and Short video draw none.
 */
export interface AdWhy {
  /**
   * The text of the `ad-why` page, or null when this condition hides it, in which case nothing
   * explains an ad, even one with text of its own.
   */
  pageText: string | null;
  /**
   * Whether Video and Short video draw a post's ad label: only in a version saved since ads could
   * explain themselves, so a running study's look doesn't change under its participants.
   */
  adLabels: boolean;
  /** Opens the sheet for an ad. */
  open: (target: AdWhyTarget) => void;
  /** Which ad's sheet is open now, if any. A pre-roll waits while its own is. */
  openKey: string | null;
}

export const AdWhyContext = createContext<AdWhy | null>(null);

export function useAdWhy() {
  return useContext(AdWhyContext);
}

/** What explains an ad: its own text, else the page's. Null where nothing does. */
export function whyFor(adWhy: AdWhy | null, own: string | null | undefined): string | null {
  if (!adWhy || adWhy.pageText === null) {
    return null;
  }
  return own ?? adWhy.pageText;
}

/**
 * The label on an ad, such as "Sponsored". With a `why` it's a button that opens the explanation,
 * and without one it's the plain chip.
 */
export function AdLabel({
  label,
  why,
  advertiser,
  onOpen,
  className = "",
}: {
  label: string;
  why: string | null;
  advertiser: string;
  onOpen: () => void;
  /** Replaces how the chip looks, where it's on a video's own colors. */
  className?: string;
}) {
  const chip = className || "rounded bg-amber-100 px-1.5 py-0.5 text-amber-900";
  const describedBy = useId();
  if (why === null) {
    return (
      <span data-testid="ad-label" className={chip}>
        {label}
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        data-testid="ad-label"
        data-advertiser={advertiser}
        aria-haspopup="dialog"
        // The little i after it is drawn by CSS, and would otherwise be read as part of the name.
        aria-label={label}
        // What pressing it does, read after its name. `title` alone isn't read everywhere.
        aria-describedby={describedBy}
        title="Why am I seeing this ad?"
        onClick={onOpen}
        className={`${chip} cursor-pointer after:ml-1 after:content-['ⓘ']`}
      >
        {label}
      </button>
      <span id={describedBy} hidden>
        Why am I seeing this ad?
      </span>
    </>
  );
}

/** A post's ad label, which opens the sheet where the study has something to say. */
export function PostAdLabel({ post, className }: { post: FeedPost; className?: string }) {
  const adWhy = useAdWhy();
  if (!post.ad) {
    return null;
  }
  const why = whyFor(adWhy, post.adWhy);
  return (
    <AdLabel
      label={post.ad}
      why={why}
      advertiser={post.author.name}
      {...(className ? { className } : {})}
      onOpen={() =>
        why !== null &&
        adWhy?.open({
          key: post.id,
          kind: "post",
          contentId: post.id,
          advertiser: post.author.name,
          text: why,
        })
      }
    />
  );
}

/**
 * A post's ad label on a layout that didn't draw one before ads could explain themselves (Video and
 * Short video): only where the study has site pages on and its version was saved since then.
 */
export function SitePagesAdLabel({ post }: { post: FeedPost }) {
  return useAdWhy()?.adLabels && post.ad ? (
    <span className="inline-flex text-xs font-medium">
      <PostAdLabel post={post} />
    </span>
  ) : null;
}

const FOCUSABLE = "a[href], button:not([disabled]), [tabindex]:not([tabindex='-1'])";

/**
 * "Why am I seeing this ad?": who the ad is from, what it says, and a link to Ad preferences where
 * the study has them. Escape and Close close it and give focus back to what opened it.
 */
export function AdWhySheet({
  advertiser,
  children,
  preferences,
  onClose,
}: {
  advertiser: string;
  /** What it says. */
  children: ReactNode;
  /** The link to Ad preferences, where there's a page for it. */
  preferences?: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const opener = document.activeElement;
    ref.current?.querySelector<HTMLElement>("[data-close]")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close.current();
      } else if (event.key === "Tab" && ref.current) {
        const items = [...ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    };
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center">
      {/* Pressing outside closes it too. Keyboard users have Escape and Close. */}
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ad-why-title"
        className="relative max-h-[85dvh] w-full max-w-md space-y-3 overflow-y-auto rounded-t-2xl bg-white p-5 text-stone-900 shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id="ad-why-title" className="text-lg font-semibold">
            Why am I seeing this ad?
          </h2>
          <button
            type="button"
            data-close
            aria-label="Close"
            onClick={onClose}
            className="px-2 text-xl"
          >
            ×
          </button>
        </div>
        <p className="font-bold">This ad is from {advertiser}.</p>
        <div className="prose-page text-sm">{children}</div>
        {preferences && <p className="text-sm font-semibold text-accent">{preferences}</p>}
      </div>
    </div>
  );
}
