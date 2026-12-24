import { useQueryClient } from "@tanstack/react-query";
import {
  conditionsWithDefaults,
  defaultPreviewItems,
  isPreviewPageKey,
  isUnchangedDefaultItem,
  PREVIEW_LOOK,
  previewItemsFile,
} from "@truman3/core";
import { useRef, useState } from "react";
import type { DraftInfo } from "../api.ts";
import { CastField } from "../pages/CastPage.tsx";
import type { DraftEdits } from "../pages/DraftPage.tsx";
import { SavedCheckbox } from "./SavedCheckbox.tsx";
import { IssueList, SheetProblems, uploadSheets } from "./SheetUpload.tsx";

type Item = DraftInfo["previewItems"][number];
type Look = "cards" | "thumbnails" | "list";

const LABEL = "flex flex-col gap-1 text-xs font-medium text-stone-600";
const INPUT = "rounded border border-stone-300 px-2 py-1 text-sm font-normal text-stone-900";

/** What the badge is in each look, what a new item's tile shows, and who an item is by. */
const LOOKS: Record<Look, { badge: string; emoji: string; by: string }> = {
  cards: { badge: "Price", emoji: "🛍️", by: "Seller" },
  thumbnails: { badge: "Length", emoji: "🎬", by: "Creator" },
  list: { badge: "Date", emoji: "📅", by: "Host" },
};

/**
 * The study's own items: not the unchanged copies of the defaults a draft opened from a version
 * holds, which saving a version works out again (R15).
 */
export function ownItems(items: readonly Item[], page: string): Item[] {
  return items.filter((item) => item.page === page && !isUnchangedDefaultItem(item));
}

/** Whether an item shows in a condition, or, for null, in every condition. */
const showsIn = (item: Item, condition: string | null) =>
  condition === null || item.conditions.length === 0 || item.conditions.includes(condition);

function ItemCard({
  item,
  look,
  info,
  edits,
}: {
  item: Item;
  look: Look;
  info: DraftInfo;
  edits: DraftEdits;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const save = (changes: object) => {
    setProblem(null);
    edits.update.mutate(
      { itemId: item.id, changes },
      { onError: (error) => setProblem(error.message) },
    );
  };
  const words = LOOKS[look];
  const conditions = info.conditions.map(({ key }) => key);
  const canEdit = info.canEdit;
  return (
    <li aria-label={item.title} className="card flex flex-col gap-3 p-3 sm:flex-row">
      <div className="w-24 shrink-0">
        {item.pictureUrl ? (
          <img src={item.pictureUrl} alt="" className="aspect-square w-24 rounded object-cover" />
        ) : (
          <div
            aria-hidden="true"
            className="flex aspect-square w-24 items-center justify-center rounded bg-stone-100 text-4xl"
          >
            {item.emoji}
          </div>
        )}
        {canEdit && (
          <>
            <input
              ref={file}
              type="file"
              accept="image/*"
              aria-label="Item picture"
              className="sr-only"
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                if (chosen) {
                  setProblem(null);
                  edits.setActorPicture.mutate(
                    { itemId: item.id, file: chosen },
                    { onError: (error) => setProblem(error.message) },
                  );
                }
              }}
            />
            <button
              type="button"
              onClick={() => file.current?.click()}
              className="btn-link mt-1 w-full text-xs justify-center text-center"
            >
              {item.pictureUrl ? "Change picture" : "Choose a picture"}
            </button>
            {item.picture && (
              <button
                type="button"
                onClick={() => save({ picture: null })}
                className="btn-link w-full text-xs justify-center text-center"
              >
                Use the emoji
              </button>
            )}
          </>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <CastField
            label="Title"
            value={item.title}
            canEdit={canEdit}
            required
            onSave={(title) => save({ title })}
          />
          <CastField
            label={`${words.badge} (optional)`}
            value={item.badge ?? ""}
            canEdit={canEdit}
            onSave={(badge) => save({ badge: badge || null })}
          />
          <CastField
            label="Line under the title (optional)"
            value={item.subtitle ?? ""}
            canEdit={canEdit}
            onSave={(subtitle) => save({ subtitle: subtitle || null })}
          />
          <CastField
            label="Emoji, shown without a picture"
            value={item.emoji ?? ""}
            canEdit={canEdit}
            onSave={(emoji) => save({ emoji: emoji || null })}
          />
          <label className={LABEL}>
            {words.by}
            <select
              disabled={!canEdit}
              value={item.actorId ?? ""}
              onChange={(event) => save({ actorId: event.target.value || null })}
              className={INPUT}
            >
              <option value="">No one</option>
              {info.actors.map((actor) => (
                <option key={actor.id} value={actor.id}>
                  {actor.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <CastField
          label="Detail, on the item's own view (optional)"
          value={item.detail ?? ""}
          canEdit={canEdit}
          multiline
          onSave={(detail) => save({ detail: detail || null })}
        />
        {conditions.length > 1 && (
          <fieldset className="text-xs">
            <legend className="font-medium text-stone-600">
              Only in these conditions (none is all)
            </legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {conditions.map((key) => (
                <SavedCheckbox
                  key={key}
                  checked={item.conditions.includes(key)}
                  disabled={!canEdit}
                  className="flex items-center gap-1"
                  onChange={(on) =>
                    save({
                      conditions: on
                        ? [...item.conditions, key]
                        : item.conditions.filter((each) => each !== key),
                    })
                  }
                >
                  {key}
                </SavedCheckbox>
              ))}
            </div>
          </fieldset>
        )}
        {problem && (
          <p role="alert" className="text-sm text-rose-700">
            {problem}
          </p>
        )}
        {canEdit && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => edits.remove.mutate(item.id)}
              className="btn btn-sm"
            >
              Remove<span className="sr-only"> {item.title}</span>
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * A preview page's items, as a condition sees them, or, for All conditions, every item of the
 * study's own. An item added on a condition's tab is for that condition. A condition that sees none
 * of the study's own items gets the page's default items when a version is saved (R15).
 */
export function PreviewItems({
  draftId,
  pageKey,
  condition,
  info,
  edits,
}: {
  draftId: string;
  /** The preview page, such as marketplace. */
  pageKey: string;
  condition: string | null;
  info: DraftInfo;
  edits: DraftEdits;
}) {
  const client = useQueryClient();
  const csv = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [issues, setIssues] = useState<SheetProblems["issues"]>([]);
  const [added, setAdded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Whether it's asking before "Use the default items" removes the study's own items. */
  const [confirming, setConfirming] = useState(false);
  if (!isPreviewPageKey(pageKey)) return null;
  const look = PREVIEW_LOOK[pageKey];
  const own = ownItems(info.previewItems, pageKey);
  const shown = own.filter((item) => showsIn(item, condition));
  const conditions = info.conditions.map(({ key }) => key);
  const withDefaults = conditionsWithDefaults(info.previewItems, pageKey, conditions);
  const defaults = defaultPreviewItems(pageKey);
  const canEdit = info.canEdit;

  const addItem = () => {
    setProblem(null);
    edits.create.mutate(
      {
        kind: "previewItem",
        fields: {
          page: pageKey,
          title: "New item",
          emoji: LOOKS[look].emoji,
          conditions: condition === null ? [] : [condition],
        },
      },
      { onError: (error) => setProblem(error.message) },
    );
  };

  // One item at a time, as the drafts API removes them, so each is its own recent change.
  const backToDefaults = async () => {
    setConfirming(false);
    setProblem(null);
    setBusy(true);
    try {
      for (const item of own) {
        await edits.remove.mutateAsync(item.id);
      }
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const uploadCsv = async (file: File) => {
    setProblem(null);
    setIssues([]);
    setAdded(null);
    setBusy(true);
    try {
      const result = await uploadSheets(draftId, file, previewItemsFile(pageKey));
      const count = result.added.previewItem ?? 0;
      setAdded(`Added ${count} ${count === 1 ? "item" : "items"}.`);
      setIssues(result.warnings);
      await client.invalidateQueries({ queryKey: ["draft", draftId] });
    } catch (error) {
      setProblem((error as Error).message);
      if (error instanceof SheetProblems) setIssues(error.issues);
    } finally {
      setBusy(false);
      if (csv.current) csv.current.value = "";
    }
  };

  const seesDefaults =
    condition === null ? withDefaults.length > 0 : withDefaults.includes(condition);

  return (
    <section aria-label="Items" className="space-y-3 border-t border-stone-200 pt-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="mr-auto font-semibold">Items</h4>
        {canEdit && (
          <>
            <button
              type="button"
              disabled={edits.create.isPending || busy || own.length >= 60}
              onClick={addItem}
              className="btn btn-sm"
            >
              Add an item
            </button>
            <input
              ref={csv}
              type="file"
              accept=".csv,text/csv"
              aria-label="Items CSV"
              className="sr-only"
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                if (chosen) void uploadCsv(chosen);
              }}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => csv.current?.click()}
              className="btn btn-sm"
            >
              Add from a CSV
            </button>
            {condition === null && own.length > 0 && (
              <button
                type="button"
                disabled={busy || confirming}
                onClick={() => setConfirming(true)}
                className="btn btn-sm"
              >
                Use the default items
              </button>
            )}
          </>
        )}
      </div>
      {confirming && (
        <fieldset className="space-y-2 rounded bg-amber-50 p-3 text-sm text-amber-900">
          <legend className="sr-only">Use the default items?</legend>
          <p>
            This removes your study's own {own.length} {own.length === 1 ? "item" : "items"} from
            this page, in every condition, so every condition gets the {defaults.length} default
            items. Each removal can be undone from Recent changes.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void backToDefaults()}
              className="btn btn-sm btn-primary"
            >
              Remove {own.length} {own.length === 1 ? "item" : "items"}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="btn btn-sm">
              Keep them
            </button>
          </div>
        </fieldset>
      )}
      <p className="text-sm text-stone-600">
        {condition === null
          ? "Every item of your study's own, in the order participants see them. An item added here shows in every condition, unless you limit it."
          : `The items participants in ${condition} see. An item added here is only for ${condition}.`}{" "}
        A CSV has the columns id, title, subtitle, badge, emoji, detail, actor (a username) and
        condition, as {previewItemsFile(pageKey)} in a study folder; pictures are added here.
      </p>
      {seesDefaults && (
        <div className="rounded bg-stone-50 p-3 text-sm">
          <p>
            {condition === null
              ? withDefaults.length === conditions.length
                ? `No items of your own yet, so every condition sees the ${defaults.length} default items.`
                : `${withDefaults.join(", ")} ${withDefaults.length === 1 ? "sees" : "see"} none of your own items, so ${withDefaults.length === 1 ? "it gets" : "they get"} the ${defaults.length} default items.`
              : `No items of your own show here, so ${condition} sees the ${defaults.length} default items.`}{" "}
            They're copied into the study, each by someone in your cast in turn, when you save a
            version.
          </p>
          <p className="mt-1">
            The default items aren't edited here. To change what a condition sees, add items of your
            own for it, and they show in place of the defaults.
          </p>
          <details className="mt-1">
            <summary className="cursor-pointer text-stone-600">The default items</summary>
            <ul className="mt-1 list-disc pl-5">
              {defaults.map((item) => (
                <li key={item.title} className="break-words">
                  {item.emoji} {item.title}
                  {item.badge ? ` · ${item.badge}` : ""}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
      {added && (
        <p role="status" className="text-sm">
          {added} You can undo it from Recent changes.
        </p>
      )}
      {problem && (
        <div role="alert" className="rounded bg-rose-50 p-3 text-sm text-rose-900">
          <p className="font-medium">{problem}</p>
          {issues.length > 0 && <IssueList issues={issues} />}
        </div>
      )}
      {!problem && issues.length > 0 && (
        <div className="rounded bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Worth checking:</p>
          <IssueList issues={issues} />
        </div>
      )}
      {shown.length > 0 && (
        <ul aria-label="Items of your own" className="space-y-3">
          {shown.map((item) => (
            <ItemCard key={item.id} item={item} look={look} info={info} edits={edits} />
          ))}
        </ul>
      )}
    </section>
  );
}
