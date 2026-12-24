import { onlineManager } from "@tanstack/react-query";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface Question {
  /** The box's accessible name, which is what the button that opens it says. */
  label: string;
  question: string;
  /** What will happen. */
  children: ReactNode;
  /** The button that does it. */
  confirm?: string;
  /** The button that doesn't. */
  keep: string;
  /** Red, unless what it does is wanted and only needs a second look, such as sending a message. */
  tone?: "danger" | "primary";
  onConfirm: () => Promise<unknown>;
}

/**
 * The box that asks before something is done. It says what will happen, and stays open, with the
 * reason, if it doesn't work. Use ConfirmButton, unless what opens it isn't a button.
 *
 * It's drawn at the end of the page, not where it's used. An open box inside a table's cell would
 * take after the cell's text, and one inside a <details> that closes would vanish with the page
 * still waiting on it.
 */
export function ConfirmDialog({
  dialog,
  label,
  question,
  children,
  confirm = label,
  keep,
  tone = "danger",
  onConfirm,
}: Question & { dialog: RefObject<HTMLDialogElement | null> }) {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const go = async () => {
    // Offline, the request would wait, and go by itself later, when they may have moved on.
    if (!onlineManager.isOnline()) {
      setProblem("You're offline, so nothing's been done. Try again once you're connected.");
      return;
    }
    setPending(true);
    setProblem(null);
    try {
      await onConfirm();
      dialog.current?.close();
    } catch (error) {
      setProblem((error as Error).message);
      // A browser may let a second Escape close it while it works. What went wrong still shows.
      if (dialog.current?.open === false) {
        dialog.current.showModal();
      }
    } finally {
      setPending(false);
    }
  };

  return createPortal(
    <dialog
      ref={dialog}
      aria-label={label}
      // It's being done, and closing the box wouldn't stop it.
      onCancel={(event) => pending && event.preventDefault()}
      onClose={() => setProblem(null)}
      className="m-auto w-[min(90vw,30rem)] p-6 backdrop:bg-black/50"
    >
      <h2 className="mb-2 text-lg font-semibold break-words">{question}</h2>
      <div className="mb-4 space-y-2 text-sm">{children}</div>
      {problem && (
        <p role="alert" className="mb-4 text-sm text-rose-800">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() => dialog.current?.close()}
          className="btn"
        >
          {keep}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => void go()}
          className={`btn ${tone === "danger" ? "btn-danger" : "btn-primary"}`}
        >
          {confirm}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}

/**
 * A button that asks before it does something other people would feel, or that can't be put back
 * from the same page, such as suspending a lab or revoking a token (ADR 134).
 */
export function ConfirmButton({
  className = "btn btn-danger-quiet",
  name,
  disabled = false,
  ...question
}: Question & {
  /** How the button looks. */
  className?: string;
  /** The button's accessible name, when what it says doesn't tell it from others like it. */
  name?: string;
  disabled?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-label={name}
        onClick={() => dialog.current?.showModal()}
        className={className}
      >
        {question.label}
      </button>
      <ConfirmDialog dialog={dialog} {...question} />
    </>
  );
}
