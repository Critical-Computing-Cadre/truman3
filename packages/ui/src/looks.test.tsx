import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { DECOR_ITEMS, LAYOUT_KEYS, type LayoutKey, SETTINGS_DECOR, TEMPLATES } from "@truman3/core";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BrandName } from "./BrandName.tsx";
import { CreatePostBar } from "./Composers.tsx";
import { type Chrome, ChromeProvider, SmallPrint } from "./chrome.tsx";
import { FeedFrame, PageHeader } from "./PageFrames.tsx";
import { PlatformProvider } from "./platform.tsx";
import { SettingsList } from "./SettingsList.tsx";

const features = TEMPLATES.classic.features;
const chrome: Chrome = {
  siteName: "Commons",
  viewer: {
    name: "Ann Lee",
    username: "ann",
    pictureUrl: null,
    render: (className, children) => (
      <a href="/u/ann" className={className}>
        {children}
      </a>
    ),
  },
  go: {
    terms: (className, children) => (
      <a href="/terms" className={className}>
        {children}
      </a>
    ),
  },
};
const inLayout = (layout: LayoutKey, accent?: string) => ({
  layout,
  features,
  ...(accent ? { accent } : {}),
});

describe("what makes each kind of site look like itself", () => {
  afterEach(cleanup);

  it.each(LAYOUT_KEYS)("%s: everything inside takes its colors", (layout) => {
    const { container } = render(
      <PlatformProvider platform={inLayout(layout)}>
        <p>Inside</p>
      </PlatformProvider>,
    );
    expect(container.querySelector(`[data-layout="${layout}"]`)?.textContent).toBe("Inside");
  });

  it("a study's own color goes where its layout's would", () => {
    const { container } = render(
      <PlatformProvider platform={inLayout("photo", "#225588")}>
        <p>Inside</p>
      </PlatformProvider>,
    );
    const skin = container.querySelector<HTMLElement>('[data-layout="photo"]');
    expect(skin?.style.getPropertyValue("--accent-base")).toBe("#225588");
    expect(skin?.style.getPropertyValue("--color-on-accent")).toBe("#ffffff");
  });

  // Tests and screen readers find it by one name, whatever a layout writes on it.
  it.each(LAYOUT_KEYS)("%s: the bar that starts a post has one button named the same", (layout) => {
    render(
      <PlatformProvider platform={inLayout(layout)}>
        <CreatePostBar seed="ann" pictureUrl={null} showPhoto onOpen={() => {}} />
      </PlatformProvider>,
    );
    expect(screen.getByRole("button", { name: "Create a post" })).toBeTruthy();
  });

  it("draws nothing that's only for show in the builder's preview, which has no page around it", () => {
    render(
      <PlatformProvider platform={inLayout("classic")}>
        <CreatePostBar seed="ann" pictureUrl={null} showPhoto onOpen={() => {}} />
        <SmallPrint />
      </PlatformProvider>,
    );
    expect(screen.queryByText("Live video")).toBeNull();
    expect(screen.queryByText("Advertising")).toBeNull();
  });

  it("says something for show isn't available when it's pressed, and has the press recorded", () => {
    const onDecor = vi.fn();
    render(
      <PlatformProvider platform={inLayout("classic")}>
        <ChromeProvider value={{ ...chrome, onDecor }}>
          <CreatePostBar seed="ann" pictureUrl={null} showPhoto onOpen={() => {}} />
          <SmallPrint />
        </ChromeProvider>
      </PlatformProvider>,
    );
    expect(screen.getByRole("button", { name: "Create a post" }).textContent).toContain("Ann");
    expect(screen.getByText("Live video").closest("button")?.dataset.decor).toBe("live-video");
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.click(screen.getByText("Live video"));
    expect(screen.getByRole("status").textContent).toBe(
      "Live video isn't available right now. Please try again later.",
    );
    expect(onDecor).toHaveBeenCalledWith("live-video", "Live video");
    expect(screen.getByText(/Commons © \d{4}/)).toBeTruthy();
  });

  it("opens the study's real page where it has one, and that isn't for show or recorded", () => {
    const onDecor = vi.fn();
    render(
      <PlatformProvider platform={inLayout("classic")}>
        <ChromeProvider value={{ ...chrome, onDecor }}>
          <SmallPrint />
        </ChromeProvider>
      </PlatformProvider>,
    );
    const terms = screen.getByRole("link", { name: "Terms" });
    expect(terms.getAttribute("href")).toBe("/terms");
    expect(terms.hasAttribute("data-decor")).toBe(false);
    // The study has no privacy page, so that one stays for show.
    expect(screen.getByRole("button", { name: "Privacy" }).dataset.decor).toBe("print-privacy");
  });

  it("leaves out what a study hides, and draws what it adds", () => {
    const onDecor = vi.fn();
    const platform = {
      ...inLayout("classic"),
      decor: { hide: ["feeling", "print-cookies"], add: ["Coupons"] },
    };
    render(
      <PlatformProvider platform={platform}>
        <ChromeProvider value={{ ...chrome, onDecor }}>
          <CreatePostBar seed="ann" pictureUrl={null} showPhoto onOpen={() => {}} />
          <FeedFrame renderProfile={() => null}>posts</FeedFrame>
        </ChromeProvider>
      </PlatformProvider>,
    );
    expect(screen.getByText("Live video")).toBeTruthy();
    expect(screen.queryByText("Feeling")).toBeNull();
    expect(screen.queryByText("Cookies")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Coupons" }));
    expect(onDecor).toHaveBeenCalledWith("added-coupons", "Coupons");
  });

  it("leaves it all out when a study turns the feature off, and keeps the study's own pages", () => {
    render(
      <PlatformProvider platform={{ layout: "classic", features: { ...features, decor: false } }}>
        <ChromeProvider value={chrome}>
          <CreatePostBar seed="ann" pictureUrl={null} showPhoto onOpen={() => {}} />
          <SmallPrint />
        </ChromeProvider>
      </PlatformProvider>,
    );
    expect(screen.queryByText("Live video")).toBeNull();
    expect(screen.queryByText("Advertising")).toBeNull();
    expect(screen.getByRole("link", { name: "Terms" })).toBeTruthy();
  });

  // The builder offers this list to hide from, so it has to be what's really drawn.
  it.each(LAYOUT_KEYS)("%s: draws exactly the for-show things its list says it has", (layout) => {
    const link = {
      key: "home",
      label: "Home",
      render: (c: string) => (
        <a href="/" className={c}>
          Home
        </a>
      ),
    };
    const { container } = render(
      <PlatformProvider platform={inLayout(layout)}>
        <ChromeProvider value={{ ...chrome, go: {} }}>
          <PageHeader renderBrand={() => null} home={link} links={[]} />
          <CreatePostBar seed="ann" pictureUrl={null} showPhoto onOpen={() => {}} />
          <FeedFrame renderProfile={() => null}>posts</FeedFrame>
          <SettingsList rows={[]} />
        </ChromeProvider>
      </PlatformProvider>,
    );
    const drawn = new Set(
      [...container.querySelectorAll<HTMLElement>("[data-decor]")].map((el) => el.dataset.decor),
    );
    // The search box and Contacts are for show without being buttons, so they carry no mark.
    const listed = DECOR_ITEMS[layout]
      .map(({ key }) => key)
      .filter((key) => !["search", "contacts"].includes(key));
    expect([...drawn].sort()).toEqual([...listed].sort());
    expect(container.querySelector('input[type="search"]') !== null).toBe(
      DECOR_ITEMS[layout].some(({ key }) => key === "search"),
    );
  });

  it("a settings page lists the study's real pages, then what's only for show", () => {
    const onDecor = vi.fn();
    const rows = [
      {
        key: "profile",
        label: "Edit profile",
        render: (className: string, children: ReactNode) => (
          <a href="/account" className={className}>
            {children}
          </a>
        ),
      },
    ];
    const { unmount } = render(
      <PlatformProvider platform={inLayout("forum")}>
        <ChromeProvider value={{ ...chrome, onDecor }}>
          <SettingsList rows={rows} />
        </ChromeProvider>
      </PlatformProvider>,
    );
    // Who's signed in is at the top.
    expect(screen.getByText("@ann")).toBeTruthy();
    const real = within(screen.getByRole("list", { name: "Your settings" }));
    expect(real.getByRole("link", { name: "Edit profile" }).getAttribute("href")).toBe("/account");
    const more = within(screen.getByRole("list", { name: "More settings" }));
    expect(more.getAllByRole("button").map((button) => button.textContent)).toEqual(
      SETTINGS_DECOR.map(({ label }) => label),
    );
    fireEvent.click(more.getByRole("button", { name: "Appearance" }));
    expect(onDecor).toHaveBeenCalledWith("settings-appearance", "Appearance");
    unmount();

    // A study can hide one of them, or everything that's for show.
    render(
      <PlatformProvider
        platform={{ ...inLayout("forum"), decor: { hide: ["settings-help"], add: [] } }}
      >
        <ChromeProvider value={chrome}>
          <SettingsList rows={rows} />
        </ChromeProvider>
      </PlatformProvider>,
    );
    expect(screen.queryByRole("button", { name: "Help" })).toBeNull();
    expect(screen.getByRole("button", { name: "Languages" })).toBeTruthy();
    cleanup();
    render(
      <PlatformProvider platform={{ layout: "forum", features: { ...features, decor: false } }}>
        <ChromeProvider value={chrome}>
          <SettingsList rows={rows} />
        </ChromeProvider>
      </PlatformProvider>,
    );
    expect(screen.queryByRole("list", { name: "More settings" })).toBeNull();
    expect(screen.getByRole("link", { name: "Edit profile" })).toBeTruthy();
  });

  it("a settings page with settings pages has their sections in place of what's for show, then Help and About", () => {
    const link = (key: string, label: string) => ({
      key,
      label,
      render: (className: string, children: ReactNode) => (
        <a href={`/site/${key}`} className={className}>
          {children}
        </a>
      ),
    });
    const sitePage: NonNullable<Chrome["sitePage"]> = {
      keys: new Set(["help", "about", "notifications"]),
      hidden: new Set(),
      render: (key, from, className, children) => (
        <a href={`/site/${key}?from=${from}`} className={className}>
          {children}
        </a>
      ),
    };
    render(
      <PlatformProvider platform={inLayout("classic")}>
        <ChromeProvider value={{ ...chrome, sitePage }}>
          <SettingsList
            rows={[link("profile", "Edit profile")]}
            sections={[
              { heading: "Audience and visibility", rows: [] },
              { heading: "Notifications", rows: [link("notifications", "Notifications")] },
              { heading: null, rows: [link("display", "Display")] },
            ]}
            end={[link("about", "About Commons")]}
          />
        </ChromeProvider>
      </PlatformProvider>,
    );
    // A section with nothing left in it isn't drawn.
    expect(screen.queryByRole("heading", { name: "Audience and visibility" })).toBeNull();
    const notifications = screen.getByRole("list", { name: "Notifications" });
    expect(within(notifications).getByRole("link", { name: "Notifications" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Notifications", level: 2 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Display" })).toBeTruthy();
    // None of the six for-show lines; Help opens its page, and About comes after it.
    expect(document.querySelectorAll("[data-decor^=settings-]")).toHaveLength(0);
    const more = within(screen.getByRole("list", { name: "More settings" }));
    expect(more.getAllByRole("link").map((line) => line.textContent)).toEqual([
      "Help",
      "About Commons",
    ]);
    expect(more.getByRole("link", { name: "Help" }).getAttribute("href")).toBe(
      "/site/help?from=settings-help",
    );
  });

  // On a phone, some kinds of site start a post from a button in their own bars (ADR 104).
  it.each([
    ["classic", false],
    ["forum", true],
    ["short-posts", true],
    ["photo", true],
    ["short-video", false],
    ["video", true],
  ] as const)("%s: whether its bars have a button to start a post", (layout, has) => {
    const compose = vi.fn();
    const link = { key: "home", label: "Home", render: () => <a href="/">Home</a> };
    const { unmount } = render(
      <PlatformProvider platform={inLayout(layout)}>
        <ChromeProvider value={{ ...chrome, go: {}, compose }}>
          <PageHeader renderBrand={() => null} home={link} links={[]} />
        </ChromeProvider>
      </PlatformProvider>,
    );
    const button = screen.queryByRole("button", { name: "Compose" });
    expect(button !== null).toBe(has);
    if (button) {
      fireEvent.click(button);
      expect(compose).toHaveBeenCalledTimes(1);
    }
    unmount();
    // Where they can't post, there's no button anywhere.
    render(
      <PlatformProvider platform={inLayout(layout)}>
        <ChromeProvider value={{ ...chrome, go: {} }}>
          <PageHeader renderBrand={() => null} home={link} links={[]} />
        </ChromeProvider>
      </PlatformProvider>,
    );
    expect(screen.queryByRole("button", { name: "Compose" })).toBeNull();
  });

  it.each(LAYOUT_KEYS)("%s: its bars on a phone are marked, so they can slide away", (layout) => {
    const link = { key: "home", label: "Home", render: () => <a href="/">Home</a> };
    const { container } = render(
      <PlatformProvider platform={inLayout(layout)}>
        <ChromeProvider value={{ ...chrome, go: {} }}>
          <PageHeader renderBrand={() => null} home={link} links={[]} />
        </ChromeProvider>
      </PlatformProvider>,
    );
    // One video at a time never scrolls the page, so that kind keeps its bars.
    const marked = layout === "short-video" ? 0 : 1;
    expect(container.querySelectorAll('[data-bar="bottom"]')).toHaveLength(marked);
    expect(container.querySelectorAll('[data-bar="top"]')).toHaveLength(marked);
  });

  it.each(LAYOUT_KEYS)("%s: the site's name is written out, once", (layout) => {
    render(
      <PlatformProvider platform={inLayout(layout)}>
        <a href="/">
          <BrandName name="Commons" />
        </a>
      </PlatformProvider>,
    );
    // A mark beside it is hidden from a screen reader, so the link's name is only the name.
    expect(screen.getByRole("link", { name: "Commons" })).toBeTruthy();
  });
});
