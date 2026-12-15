// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type SettingsSitePageData, sitePageQuery } from "../api.ts";
import { SettingsSitePage } from "./SettingsSitePage.tsx";

// Each save waits until the test lets it finish.
const saves: { path: string; body: object; finish: () => void }[] = [];
vi.mock("../api.ts", async (original) => ({
  ...(await original<typeof import("../api.ts")>()),
  put: (path: string, body: object) =>
    new Promise<void>((resolve) => {
      saves.push({ path, body, finish: resolve });
    }),
}));
vi.mock("../use-page-visit.ts", () => ({ usePageVisit: () => undefined }));

const SETTINGS: SettingsSitePageData = {
  kind: "settings",
  key: "notifications",
  title: "Notifications",
  // Two groups with the same title, as a study can write.
  groups: [
    {
      title: "Push",
      settings: [{ key: "likes", label: "Likes", hint: null, kind: "switch", default: true }],
    },
    {
      title: "Push",
      settings: [
        { key: "sounds", label: "Sounds", hint: null, kind: "switch", default: false },
        {
          key: "emails",
          label: "Emails",
          hint: null,
          kind: "choice",
          options: ["Daily", "Weekly", "Never"],
          default: "Daily",
        },
      ],
    },
  ],
  values: {},
};

/** The page as main.tsx draws it, from its query, which keeps what they've changed. */
function Opened() {
  const opened = useQuery(sitePageQuery("notifications"));
  return opened.data?.kind === "settings" ? (
    <SettingsSitePage page="notifications" settings={opened.data} from="settings" />
  ) : null;
}

function draw() {
  const client = new QueryClient();
  client.setQueryData(sitePageQuery("notifications").queryKey, SETTINGS);
  render(
    <QueryClientProvider client={client}>
      <Opened />
    </QueryClientProvider>,
  );
}

describe("a settings page of the site", () => {
  afterEach(() => {
    cleanup();
    saves.length = 0;
  });

  it("draws two groups with the same title", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    draw();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Push",
      "Push",
    ]);
    // React warns about two children with the same key.
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
    errors.mockRestore();
  });

  it("waits for a change to save before the setting can change again", async () => {
    draw();
    const likes = screen.getByRole("switch", { name: "Likes" });
    likes.focus();
    fireEvent.click(likes);
    expect(saves).toHaveLength(1);
    expect(saves[0]?.body).toEqual({ value: false });
    expect(likes.getAttribute("aria-disabled")).toBe("true");
    // It keeps its focus, so a keyboard or screen-reader user doesn't lose their place.
    expect((likes as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(likes);
    // It shows the change at once (the query tells the page a moment later).
    await waitFor(() => expect(likes.getAttribute("aria-checked")).toBe("false"));

    // A second press while it saves sends nothing, so the saves can't arrive out of order.
    fireEvent.click(likes);
    expect(saves).toHaveLength(1);
    // Another setting can still change.
    expect(screen.getByRole("switch", { name: "Sounds" }).getAttribute("aria-disabled")).toBeNull();

    await act(async () => saves[0]?.finish());
    expect(likes.getAttribute("aria-disabled")).toBeNull();
    expect(document.activeElement).toBe(likes);
    fireEvent.click(likes);
    expect(saves).toHaveLength(2);
    expect(saves[1]?.body).toEqual({ value: true });
  });

  it("keeps a picker's focus and its saving value while a choice saves", async () => {
    draw();
    const emails = screen.getByRole("combobox", { name: "Emails" }) as HTMLSelectElement;
    emails.focus();
    fireEvent.change(emails, { target: { value: "Weekly" } });
    expect(saves).toHaveLength(1);
    expect(saves[0]?.body).toEqual({ value: "Weekly" });
    await waitFor(() => expect(emails.getAttribute("aria-disabled")).toBe("true"));
    expect(emails.disabled).toBe(false);
    expect(document.activeElement).toBe(emails);

    // Another choice while it saves sends nothing, and the picker shows the one being saved.
    fireEvent.change(emails, { target: { value: "Never" } });
    expect(saves).toHaveLength(1);
    await waitFor(() => expect(emails.value).toBe("Weekly"));

    await act(async () => saves[0]?.finish());
    expect(emails.getAttribute("aria-disabled")).toBeNull();
    fireEvent.change(emails, { target: { value: "Never" } });
    expect(saves).toHaveLength(2);
  });
});
