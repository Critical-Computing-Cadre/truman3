import { type ReactNode, useEffect, useId, useRef, useState } from "react";

/**
 * The civic door's parts of a page (ADR 122): the votes on the Community page, the banner on the
 * feed while one is open, and on a resident's profile its mandate and the motions about it. What's
 * shown comes from the server, which has already left out what isn't for this person, and leaves
 * out a vote's counts until it closes.
 */

export interface CommunityVote {
  id: string;
  title: string;
  /** Who it's about, by name. */
  aboutName?: string;
  items: { id: string; text: string; choices: { id: string; text: string }[] }[];
  /** How many voters it says it takes. */
  needed?: number;
  closesAt: string;
  state: "open" | "closed";
  /** This person's choice in each item they've chosen in. */
  mine: Record<string, string>;
  /** How many chose each choice, by item, once it has closed. */
  counts?: Record<string, Record<string, number>>;
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

function VoteCard({
  vote,
  onChoose,
}: {
  vote: CommunityVote;
  onChoose: (voteId: string, itemId: string, choiceId: string) => void;
}) {
  const heading = useId();
  const open = vote.state === "open";
  return (
    <section
      aria-labelledby={heading}
      className="space-y-3 rounded-lg border border-stone-200 bg-white p-4"
    >
      <header className="space-y-1">
        <h2 id={heading} className="text-base font-semibold text-stone-900">
          {vote.title}
        </h2>
        {vote.aboutName && <p className="text-sm text-stone-600">About {vote.aboutName}</p>}
        <p className="text-xs text-stone-500">
          {open ? `Closes ${when(vote.closesAt)}` : "Closed"}
        </p>
        {vote.needed !== undefined && (
          <p className="text-xs text-stone-500">It takes {vote.needed} voters.</p>
        )}
      </header>
      {vote.items.map((item) => (
        <fieldset key={item.id} className="space-y-2">
          <legend className="text-sm font-medium text-stone-800">{item.text}</legend>
          {open ? (
            <div className="flex flex-wrap gap-2">
              {item.choices.map((choice) => {
                const chosen = vote.mine[item.id] === choice.id;
                return (
                  <button
                    key={choice.id}
                    type="button"
                    aria-pressed={chosen}
                    onClick={() => onChoose(vote.id, item.id, choice.id)}
                    className={`rounded-full border px-3 py-1 text-sm ${
                      chosen
                        ? "border-primary bg-primary text-white"
                        : "border-stone-300 bg-white text-stone-800 hover:border-stone-400"
                    }`}
                  >
                    {choice.text}
                  </button>
                );
              })}
            </div>
          ) : (
            <ul className="space-y-1 text-sm text-stone-700">
              {item.choices.map((choice) => (
                <li key={choice.id}>
                  {choice.text}: {vote.counts?.[item.id]?.[choice.id] ?? 0} chose this
                  {vote.mine[item.id] === choice.id ? " (your choice)" : ""}
                </li>
              ))}
            </ul>
          )}
        </fieldset>
      ))}
    </section>
  );
}

/** Every vote this person may see: open ones to choose in, closed ones with their counts. */
export function CommunityVotes({
  votes,
  loading = false,
  onChoose,
}: {
  votes: readonly CommunityVote[];
  /** While the votes are on their way, so nobody reads "none are open" before they arrive. */
  loading?: boolean;
  onChoose: (voteId: string, itemId: string, choiceId: string) => void;
}) {
  if (loading) {
    return (
      <p role="status" className="text-sm text-stone-600">
        Loading votes…
      </p>
    );
  }
  if (votes.length === 0) {
    return <p className="text-sm text-stone-600">No votes are open right now.</p>;
  }
  // Open ones first, each soonest to close first.
  const ordered = [...votes].sort(
    (a, b) =>
      (a.state === "open" ? 0 : 1) - (b.state === "open" ? 0 : 1) ||
      a.closesAt.localeCompare(b.closesAt),
  );
  return (
    <div className="space-y-4">
      {ordered.map((vote) => (
        <VoteCard key={vote.id} vote={vote} onChoose={onChoose} />
      ))}
    </div>
  );
}

/** A line across the top of the feed while a vote is open, to the page. */
export function VoteBanner({
  open,
  page,
  renderLink,
}: {
  /** How many votes are open for this person. */
  open: number;
  /** What the study calls the page. */
  page: string;
  renderLink: (className: string, children: ReactNode) => ReactNode;
}) {
  if (open === 0) {
    return null;
  }
  return (
    <>
      {renderLink(
        "block rounded-lg border border-primary/30 bg-primary/10 px-4 py-2 text-sm font-medium text-stone-900",
        <>
          {open === 1 ? "A vote is open" : `${open} votes are open`}. Have your say on the {page}{" "}
          page.
        </>,
      )}
    </>
  );
}

/** A resident's mandate, under its bio. */
export function Mandate({ document }: { document: { title: string; text: string } }) {
  const heading = useId();
  return (
    <section
      aria-labelledby={heading}
      className="space-y-1 rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm"
    >
      <h2 id={heading} className="font-semibold text-stone-900">
        {document.title}
      </h2>
      <p className="whitespace-pre-wrap text-stone-700">{document.text}</p>
    </section>
  );
}

/**
 * A motion someone may raise, such as a recall. It asks once before raising, and says "Raised."
 * only once the site has it, so nobody believes they raised what wasn't recorded.
 */
export function MotionButton({
  motion,
  onRaise,
}: {
  motion: { id: string; title: string };
  onRaise: (motionId: string) => Promise<unknown>;
}) {
  const [step, setStep] = useState<"ready" | "asking" | "sending" | "raised">("ready");
  const [failed, setFailed] = useState(false);
  // The keyboard's place follows the step: onto "Yes, raise it" when asking, and back onto the
  // motion's button after Cancel or a failure, never left on a button that's gone.
  const confirm = useRef<HTMLButtonElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const backFromAsking = useRef(false);
  const raised = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (step === "raised") {
      raised.current?.focus();
    } else if (step === "asking") {
      confirm.current?.focus();
      backFromAsking.current = true;
    } else if (step === "ready" && backFromAsking.current) {
      start.current?.focus();
      backFromAsking.current = false;
    }
  }, [step]);
  if (step === "raised") {
    return (
      <p ref={raised} tabIndex={-1} role="status" className="text-sm text-stone-600">
        Raised.
      </p>
    );
  }
  if (step === "asking" || step === "sending") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-stone-800">Are you sure?</span>
        <button
          ref={confirm}
          type="button"
          disabled={step === "sending"}
          onClick={() => {
            setStep("sending");
            onRaise(motion.id).then(
              () => setStep("raised"),
              () => {
                setFailed(true);
                setStep("ready");
              },
            );
          }}
          className="rounded-full bg-primary px-3 py-1 font-medium text-white disabled:opacity-60"
        >
          Yes, raise it
        </button>
        <button
          type="button"
          disabled={step === "sending"}
          onClick={() => setStep("ready")}
          className="rounded-full border border-stone-300 px-3 py-1 text-stone-800"
        >
          Cancel
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-1">
      <button
        ref={start}
        type="button"
        onClick={() => {
          setFailed(false);
          setStep("asking");
        }}
        className="rounded-full border border-stone-300 px-3 py-1 text-sm font-medium text-stone-800 hover:border-stone-400"
      >
        {motion.title}
      </button>
      {failed && (
        <p role="alert" className="text-sm text-rose-700">
          That didn't go through. Try again.
        </p>
      )}
    </div>
  );
}
