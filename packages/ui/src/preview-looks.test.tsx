import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type PreviewItem,
  PreviewItemView,
  type PreviewLook,
  PreviewPageBody,
} from "./preview-looks.tsx";

const items: PreviewItem[] = [
  {
    id: "bike",
    title: "Road bike",
    subtitle: "Good tires",
    badge: "$120",
    pictureUrl: "/media/bike.jpg",
    emoji: null,
    detail: "Rides well.",
    by: { username: "maya", name: "Maya", pictureUrl: null },
  },
  {
    id: "lamp",
    title: "Desk lamp",
    subtitle: null,
    badge: "$12",
    pictureUrl: null,
    emoji: "💡",
    detail: null,
    by: null,
  },
  {
    id: "chair",
    title: "Chair",
    subtitle: null,
    badge: null,
    pictureUrl: null,
    emoji: null,
    detail: null,
    by: null,
  },
];

/** Draws each item as a link to its view. */
const open = (item: PreviewItem, position: number, className: string, children: ReactNode) => (
  <a href={`/site/page/${item.id}?at=${position}`} className={className}>
    {children}
  </a>
);

const LOOKS: PreviewLook[] = ["cards", "thumbnails", "list"];

describe("a preview page's items", () => {
  afterEach(cleanup);

  for (const look of LOOKS) {
    it(`${look}: each item has its title, badge, and its picture or a tile`, () => {
      render(
        <PreviewPageBody page="marketplace" look={look} banner="Look!" items={items} open={open} />,
      );
      const links = screen.getAllByRole("link");
      expect(links.map((link) => link.getAttribute("href"))).toEqual([
        "/site/page/bike?at=0",
        "/site/page/lamp?at=1",
        "/site/page/chair?at=2",
      ]);
      const [bike, lamp, chair] = links as [HTMLElement, HTMLElement, HTMLElement];
      expect(within(bike).getByText("Road bike")).toBeTruthy();
      expect(within(bike).getByText("$120")).toBeTruthy();
      expect(bike.querySelector("[data-tile=picture] img")?.getAttribute("src")).toBe(
        "/media/bike.jpg",
      );
      expect(within(lamp).getByText("Desk lamp")).toBeTruthy();
      expect(within(lamp).getByText("$12")).toBeTruthy();
      expect(lamp.querySelector("[data-tile=emoji]")?.textContent).toBe("💡");
      expect(chair.querySelector("[data-tile=plain]")).not.toBeNull();
      expect(screen.getByRole("note").textContent).toBe("Look!");
    });

    it(`${look}: a long title wraps inside its item`, () => {
      const title = "A very long title for an item ".repeat(3).slice(0, 80);
      render(
        <PreviewPageBody
          page="marketplace"
          look={look}
          banner={null}
          items={[{ ...items[1], title } as PreviewItem]}
          open={open}
        />,
      );
      const shown = screen.getByText(title);
      expect(shown.className).toContain("break-words");
      expect(shown.className).not.toContain("truncate");
      expect(shown.className).not.toContain("whitespace-nowrap");
    });
  }

  it("with no banner, there's no banner", () => {
    render(
      <PreviewPageBody page="marketplace" look="cards" banner={null} items={items} open={open} />,
    );
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("with no items, says there's nothing yet", () => {
    render(<PreviewPageBody page="events" look="list" banner={null} items={[]} open={open} />);
    expect(screen.getByText("Nothing here yet.")).toBeTruthy();
  });
});

describe("a preview item's view", () => {
  afterEach(cleanup);

  it("shows the item, who it's by, and its buttons; pressing one says it isn't open yet", () => {
    const onAction = vi.fn();
    render(
      <PreviewItemView
        look="cards"
        item={items[0] as PreviewItem}
        actions={["Message seller", "Save"]}
        notice="This isn't open yet."
        onAction={onAction}
      />,
    );
    expect(screen.getByRole("heading", { name: "Road bike" })).toBeTruthy();
    expect(screen.getByText("$120")).toBeTruthy();
    expect(screen.getByText("Good tires")).toBeTruthy();
    expect(screen.getByText("Rides well.")).toBeTruthy();
    expect(screen.getByText("Maya")).toBeTruthy();
    expect(screen.queryByText("This isn't open yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onAction).toHaveBeenCalledWith(1, "Save");
    expect(screen.getByRole("status").textContent).toBe("This isn't open yet.");
  });

  it("shows a tall picture whole: the picture itself is what's kept from being too tall", () => {
    render(
      <PreviewItemView
        look="cards"
        item={items[0] as PreviewItem}
        actions={["Save"]}
        notice="Not yet."
        onAction={() => {}}
      />,
    );
    // The browser check is by eye; this asserts the classes that do it (R5).
    const picture = document.querySelector("[data-tile=picture] img") as HTMLElement;
    expect(picture.className).toContain("max-h-[70vh]");
    expect(picture.className).toContain("object-contain");
    expect(picture.className).not.toContain("h-full");
    const tile = document.querySelector("[data-tile=picture]") as HTMLElement;
    expect(tile.className).not.toContain("max-h-");
  });

  it("with one button, there's one button", () => {
    render(
      <PreviewItemView
        look="list"
        item={items[2] as PreviewItem}
        actions={["Interested"]}
        notice="Not yet."
        onAction={() => {}}
      />,
    );
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Interested",
    ]);
    expect(document.querySelector("[data-tile=plain]")).not.toBeNull();
  });
});
