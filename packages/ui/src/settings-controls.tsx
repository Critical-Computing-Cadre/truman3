import { useId } from "react";

/** Each row of a settings page: its label and hint on the left, the control on the right. */
const ROW = "flex items-center gap-4 px-4 py-3.5";

function Words({
  labelId,
  hintId,
  label,
  hint,
}: {
  labelId: string;
  hintId: string;
  label: string;
  hint: string | null;
}) {
  return (
    <span className="min-w-0 flex-1">
      <span id={labelId} className="block text-base">
        {label}
      </span>
      {hint && (
        <span id={hintId} className="mt-0.5 block text-sm text-stone-500">
          {hint}
        </span>
      )}
    </span>
  );
}

function Problem({ error }: { error: string | null | undefined }) {
  return error ? (
    <p role="alert" className="px-4 pb-3 text-sm text-rose-700">
      {error}
    </p>
  ) : null;
}

/**
 * A setting that's on or off, drawn as a switch. Pressing it asks for the other value; the page
 * decides what to do with that.
 */
export function SwitchRow({
  label,
  hint,
  on,
  onChange,
  error,
  disabled = false,
}: {
  label: string;
  hint: string | null;
  on: boolean;
  onChange: (on: boolean) => void;
  /** What went wrong with the last change, shown under it. */
  error?: string | null;
  /** True while the last change is saving, so changes can't overtake each other. */
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <div className={ROW}>
        <Words labelId={`${id}-label`} hintId={`${id}-hint`} label={label} hint={hint} />
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={`${id}-label`}
          {...(hint ? { "aria-describedby": `${id}-hint` } : {})}
          disabled={disabled}
          onClick={() => onChange(!on)}
          className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-default ${
            on ? "bg-accent-fill" : "bg-stone-300"
          }`}
        >
          <span
            aria-hidden="true"
            className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
              on ? "translate-x-6" : "translate-x-1"
            }`}
          />
        </button>
      </div>
      <Problem error={error} />
    </div>
  );
}

/** A setting with a few choices, drawn as the browser's own picker, which suits a phone. */
export function ChoiceRow({
  label,
  hint,
  options,
  value,
  onChange,
  error,
  disabled = false,
}: {
  label: string;
  hint: string | null;
  options: string[];
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  /** True while the last change is saving. */
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div>
      <div className={ROW}>
        <Words labelId={`${id}-label`} hintId={`${id}-hint`} label={label} hint={hint} />
        <select
          aria-labelledby={`${id}-label`}
          {...(hint ? { "aria-describedby": `${id}-hint` } : {})}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
          className="max-w-[45%] shrink-0 cursor-pointer disabled:cursor-default rounded border border-stone-300 bg-white px-2 py-1.5 text-sm"
        >
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
      <Problem error={error} />
    </div>
  );
}
