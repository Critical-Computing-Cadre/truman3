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
  /**
   * True while the last change is saving, so changes can't overtake each other. The switch keeps
   * its focus and says it's unavailable (`aria-disabled`); a press then does nothing. The
   * `disabled` attribute would drop focus, so a keyboard or screen-reader user would lose their
   * place after each change.
   */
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
          aria-disabled={disabled || undefined}
          onClick={() => {
            if (!disabled) onChange(!on);
          }}
          className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors aria-disabled:cursor-default ${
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
  /**
   * True while the last change is saving. As with the switch, the picker keeps its focus and a
   * choice made then is ignored, so it shows the value being saved.
   */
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
          aria-disabled={disabled || undefined}
          onChange={(event) => {
            if (!disabled) onChange(event.target.value);
          }}
          className="max-w-[45%] shrink-0 cursor-pointer aria-disabled:cursor-default rounded border border-stone-300 bg-white px-2 py-1.5 text-sm"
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
