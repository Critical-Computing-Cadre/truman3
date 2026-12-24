import { type ReactNode, useRef, useState } from "react";

/**
 * A button that asks before it does something other people would feel, such as closing a study to
 * new participants or suspending a lab. The box says what will happen, and stays open, with the
 * reason, if it doesn't work.
 */
export function ConfirmButton({
  label,
  question,
  children,
  confirm = label,
  keep,
  disabled = false,
  onConfirm,
}: {
  /** What the button says, and the box's accessible name. */
  label: string;
  question: string;
  /** What will happen. */
  children: ReactNode;
  /** The button that does it. */
  confirm?: string;
  /** The button that doesn't. */
  keep: string;
  disabled?: boolean;
  onConfirm: () => Promise<unknown>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const go = async () => {
    setPending(true);
    setProblem(null);
    try {
      await onConfirm();
      dialog.current?.close();
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setProblem(null);
          dialog.current?.showModal();
        }}
        className="btn btn-danger-quiet"
      >
        {label}
      </button>
      <dialog
        ref={dialog}
        aria-label={label}
        className="m-auto w-[min(90vw,30rem)] p-6 backdrop:bg-black/50"
      >
        <h2 className="mb-2 text-lg font-semibold">{question}</h2>
        <p className="mb-4 text-sm">{children}</p>
        {problem && (
          <p role="alert" className="mb-4 text-sm text-rose-800">
            {problem}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => dialog.current?.close()} className="btn">
            {keep}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => void go()}
            className="btn btn-danger"
          >
            {confirm}
          </button>
        </div>
      </dialog>
    </>
  );
}
