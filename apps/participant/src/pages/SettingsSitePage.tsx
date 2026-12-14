import { useQueryClient } from "@tanstack/react-query";
import type { Setting } from "@truman3/core";
import { ChoiceRow, SwitchRow } from "@truman3/ui";
import { useState } from "react";
import { put, type SettingsSitePageData, sitePageQuery, type WrittenPage } from "../api.ts";
import { BackBar } from "../components/BackBar.tsx";
import { usePageVisit } from "../use-page-visit.ts";

const DIDNT_SAVE = "That didn't save. Try again.";

/**
 * A settings page of the site, such as Notifications: groups of switches and choices, showing what
 * they chose before, or the defaults. A change shows at once and is saved after; if saving fails,
 * it goes back and says so. Their choices are remembered and recorded, and change nothing else.
 */
export function SettingsSitePage({
  page,
  settings,
  from,
}: {
  page: string;
  settings: SettingsSitePageData;
  from: string;
}) {
  usePageVisit(page, "settings", from, true);
  const queryClient = useQueryClient();
  /** The setting whose last change didn't save. */
  const [failed, setFailed] = useState<string | null>(null);
  /**
   * The settings whose change is saving. Each waits for its save before it can change again, so
   * two quick changes can't reach the API out of order and leave a different value saved than the
   * one shown.
   */
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());

  // The page's values live in its query, so coming back to it shows what they chose.
  const show = (setting: string, value: boolean | string) => {
    queryClient.setQueryData<WrittenPage | SettingsSitePageData>(
      sitePageQuery(page).queryKey,
      (old) =>
        old?.kind === "settings" ? { ...old, values: { ...old.values, [setting]: value } } : old,
    );
  };

  const change = async (setting: Setting, value: boolean | string) => {
    // What it showed before, which a setting they've never changed has as its default.
    const before = settings.values[setting.key] ?? setting.default;
    setFailed(null);
    show(setting.key, value);
    setSaving((keys) => new Set(keys).add(setting.key));
    try {
      await put(`/site/${page}/settings/${setting.key}`, { value });
    } catch {
      show(setting.key, before);
      setFailed(setting.key);
    } finally {
      setSaving((keys) => {
        const left = new Set(keys);
        left.delete(setting.key);
        return left;
      });
    }
  };

  return (
    <div className="mx-auto max-w-xl">
      <BackBar title={settings.title} />
      <div className="flex flex-col gap-3 sm:gap-4" data-testid="settings-page">
        {settings.groups.map((group, index) => (
          <section
            // biome-ignore lint/suspicious/noArrayIndexKey: two groups can share a title, and a page's groups don't move while it's open
            key={`${index}-${group.title ?? ""}`}
            className="bg-white py-1 sm:rounded-lg sm:shadow-sm"
          >
            {group.title && (
              <h2 className="px-4 pt-3 pb-1 text-sm font-semibold text-stone-500">{group.title}</h2>
            )}
            {group.settings.map((setting) => {
              const value = settings.values[setting.key] ?? setting.default;
              const error = failed === setting.key ? DIDNT_SAVE : null;
              const disabled = saving.has(setting.key);
              return setting.kind === "switch" ? (
                <SwitchRow
                  key={setting.key}
                  label={setting.label}
                  hint={setting.hint}
                  on={value === true}
                  onChange={(on) => change(setting, on)}
                  error={error}
                  disabled={disabled}
                />
              ) : (
                <ChoiceRow
                  key={setting.key}
                  label={setting.label}
                  hint={setting.hint}
                  options={setting.options}
                  value={typeof value === "string" ? value : setting.default}
                  onChange={(chosen) => change(setting, chosen)}
                  error={error}
                  disabled={disabled}
                />
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
