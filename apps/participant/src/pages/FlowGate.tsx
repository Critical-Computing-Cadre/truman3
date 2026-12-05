import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import Markdown from "react-markdown";
import { ApiError, type FlowState, get, meQuery, post, postForm } from "../api.ts";
import { startAppBridge } from "../app-bridge.ts";
import { ProfileForm } from "../components/ProfileForm.tsx";
import { Shell, useSkin } from "../components/Shell.tsx";
import { startTracking } from "../tracking.ts";
import { AppJoin, insideApp } from "./AppJoin.tsx";
import { Message } from "./Message.tsx";

function ConsentStep({
  flow,
  onDone,
  onDeclined,
}: {
  flow: FlowState;
  onDone: () => void;
  onDeclined: (message: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const decline = useMutation({
    mutationFn: () =>
      post<{ message: string; redirectUrl: string | null }>("/me/flow/decline", {
        position: flow.position,
      }),
    onSuccess: ({ message, redirectUrl }) => {
      if (redirectUrl) {
        window.location.assign(redirectUrl);
      } else {
        onDeclined(message);
      }
    },
  });

  return (
    <PageStep flow={flow} label="I agree" onDone={onDone}>
      {confirming ? (
        <div className="mt-4 rounded border border-stone-300 p-4">
          <p className="mb-3">
            If you don't agree, you won't be able to take part, and you can't come back later.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => decline.mutate()}
              disabled={decline.isPending}
              className="rounded bg-accent-fill px-4 py-2 text-on-accent disabled:opacity-40"
            >
              I don't want to take part
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="rounded border border-stone-300 px-4 py-2"
            >
              Go back
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="mt-2 w-full rounded border border-stone-300 py-2.5 font-medium"
        >
          I do not agree
        </button>
      )}
    </PageStep>
  );
}

function PageStep({
  flow,
  label,
  onDone,
  children,
}: {
  flow: FlowState;
  label: string;
  onDone: () => void;
  children?: ReactNode;
}) {
  const advance = useMutation({
    mutationFn: () => post("/me/flow/advance", { position: flow.position }),
    onSuccess: onDone,
  });

  return (
    <main className="mx-auto max-w-xl bg-white p-6 sm:mt-6 sm:rounded-lg sm:shadow-sm">
      <div className="prose-page">
        <Markdown>{flow.pageText ?? ""}</Markdown>
      </div>
      <button
        type="button"
        onClick={() => advance.mutate()}
        disabled={advance.isPending}
        className="mt-4 w-full rounded bg-accent-fill py-2.5 font-medium text-on-accent disabled:opacity-40"
      >
        {label}
      </button>
      {children}
    </main>
  );
}

function AccountStep({ flow, onDone }: { flow: FlowState; onDone: () => Promise<void> }) {
  const client = useQueryClient();
  const me = useQuery(meQuery);

  if (!me.data) {
    return null;
  }

  return (
    <main className="mx-auto max-w-xl bg-white p-6 sm:mt-6 sm:rounded-lg sm:shadow-sm">
      <h1 className="mb-4 text-2xl font-semibold">Tell us a little about yourself</h1>
      <ProfileForm
        initial={{ username: "", name: "", location: "", bio: "" }}
        submitLabel="Save and continue"
        save={async (fields) => {
          await postForm("/me/profile", { ...fields });
          await post("/me/flow/advance", { position: flow.position });
          // Otherwise the feed would open with the details from before they filled this in.
          await client.invalidateQueries({ queryKey: meQuery.queryKey });
          // Waiting for the next step keeps the button disabled, so a second click can't send this again.
          await onDone();
        }}
      />
    </main>
  );
}

function ExitStep({
  flow,
  onFinished,
}: {
  flow: FlowState;
  onFinished: (redirectUrl: string | null) => void;
}) {
  const finish = useMutation({
    mutationFn: () =>
      post<{ redirectUrl: string | null }>("/me/flow/advance", { position: flow.position }),
    onSuccess: ({ redirectUrl }) => onFinished(redirectUrl),
  });
  const { mutate } = finish;
  const isDone = flow.step === "done";

  // With no exit step, there's nothing to read or click.
  useEffect(() => {
    if (isDone) {
      mutate();
    }
  }, [isDone, mutate]);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold">Thanks for being part of {flow.site.name}!</h1>
      {!isDone && flow.pageText && (
        <div className="prose-page">
          <Markdown>{flow.pageText}</Markdown>
        </div>
      )}
      {!isDone && (
        <button
          type="button"
          onClick={() => mutate()}
          disabled={finish.isPending}
          className="rounded bg-accent-fill px-6 py-2.5 font-medium text-on-accent disabled:opacity-40"
        >
          Continue
        </button>
      )}
    </main>
  );
}

/** Shows whichever step of the study this participant is on. */
export function FlowGate() {
  const client = useQueryClient();
  const [finished, setFinished] = useState(false);
  const [declined, setDeclined] = useState<string | null>(null);

  const flow = useQuery({
    queryKey: ["flow"],
    queryFn: () => get<FlowState>("/me/flow"),
    retry: false,
    enabled: !finished && declined === null,
  });

  const site = flow.data?.site;
  // From the first page, so consent and the feed after it look like one site.
  useSkin(flow.data?.layout, flow.data?.accent);
  useEffect(() => {
    if (!site) {
      return;
    }
    document.title = site.name;
    if (site.faviconUrl) {
      const icon = document.createElement("link");
      icon.rel = "icon";
      icon.href = site.faviconUrl;
      document.head.append(icon);
    }
  }, [site]);

  useEffect(() => {
    if (flow.data?.step === "feed") {
      startTracking();
      // Inside Truman's app, the app's events and push notifications start here too.
      startAppBridge();
    }
  }, [flow.data?.step]);

  const refresh = () => client.invalidateQueries({ queryKey: ["flow"] });

  if (declined !== null) {
    return <Message title={declined} />;
  }
  if (finished) {
    return <Message title="Thank you!" body="You're all done. You can close this page." />;
  }
  if (flow.error instanceof ApiError && flow.error.status === 401) {
    // In the app there's no address bar to put a link in, so it asks for one.
    if (insideApp()) {
      return <AppJoin />;
    }
    return (
      <Message
        title="You're not signed in."
        body="Please use the link you were given to come back."
      />
    );
  }
  if (flow.error) {
    return <Message title="Something went wrong." body="Please reload this page." />;
  }
  if (!flow.data) {
    return null;
  }

  // A paused world (ADR 110) takes no changes at any step, so every step waits.
  if (flow.data.paused && flow.data.step !== "exit" && flow.data.step !== "done") {
    return <Paused onCheck={refresh} />;
  }

  switch (flow.data.step) {
    case "consent":
      return <ConsentStep flow={flow.data} onDone={refresh} onDeclined={setDeclined} />;
    case "page":
      return <PageStep flow={flow.data} label="Continue" onDone={refresh} />;
    case "account":
      return <AccountStep flow={flow.data} onDone={refresh} />;
    case "feed":
      // In a shared world, everyone starts together once it's full or the wait is over.
      return flow.data.waiting ? (
        <WaitingRoom waiting={flow.data.waiting} onStarted={refresh} />
      ) : (
        <Shell flow={flow.data} onAdvanced={refresh} />
      );
    case "exit":
    case "done":
      return (
        <ExitStep
          flow={flow.data}
          onFinished={(redirectUrl) => {
            if (redirectUrl) {
              window.location.assign(redirectUrl);
            } else {
              setFinished(true);
            }
          }}
        />
      );
  }
}

/** How often a paused site checks whether it's back. */
const PAUSED_CHECK_MS = 30_000;

/** While their world is paused (ADR 110): a short note, and the site comes back by itself. */
function Paused({ onCheck }: { onCheck: () => void }) {
  useEffect(() => {
    const timer = setInterval(onCheck, PAUSED_CHECK_MS);
    return () => clearInterval(timer);
  }, [onCheck]);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-2xl font-semibold">We'll be right back</h1>
      <p role="status" className="text-stone-600" data-testid="paused">
        Please check again in a few minutes.
      </p>
    </main>
  );
}

/** How often the waiting room checks whether the world has started. */
const WAITING_CHECK_MS = 3_000;

/**
 * Before a shared world starts: who's joined so far, and how long until it starts anyway. It checks
 * every few seconds, and the feed opens for everyone at once. See ADR 67.
 */
function WaitingRoom({
  waiting,
  onStarted,
}: {
  waiting: { joined: number; size: number; startsBy: string };
  onStarted: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      onStarted();
    }, WAITING_CHECK_MS);
    return () => clearInterval(timer);
  }, [onStarted]);
  const secondsLeft = Math.max(0, Math.round((new Date(waiting.startsBy).getTime() - now) / 1000));
  const minutes = Math.floor(secondsLeft / 60);
  const seconds = String(secondsLeft % 60).padStart(2, "0");
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-2xl font-semibold">Waiting for others to join</h1>
      <p role="status" className="text-stone-600" data-testid="waiting">
        {waiting.joined} of {waiting.size} are here. It starts when everyone has joined, or in{" "}
        {minutes}:{seconds} at the latest.
      </p>
    </main>
  );
}
