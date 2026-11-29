import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ChatLineView, dueLines, mergeLines, nextWait, StreamChat } from "./stream-chat.tsx";

const line = (id: string, at: number, text = id): ChatLineView => ({
  id,
  at,
  text,
  author: { username: "ben", name: "Ben", pictureUrl: null, isViewer: false },
});

describe("keeping a chat's lines", () => {
  it("adds what's new at the bottom, and drops what it already has", () => {
    const have = [line("a", 1), line("b", 2)];
    expect(mergeLines(have, [line("b", 2), line("c", 3)]).map(({ id }) => id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(mergeLines(have, [line("a", 1)])).toBe(have);
  });

  it("holds a scripted line until the stream gets to its second", () => {
    const waiting = [line("a", 10), line("b", 12), line("c", 30)];
    expect(dueLines(waiting, 12)).toEqual({
      due: [line("a", 10), line("b", 12)],
      waiting: [line("c", 30)],
    });
    expect(dueLines(waiting, 5)).toEqual({ due: [], waiting });
  });

  it("lets go of a line whose second passed more than half a minute ago, while the page was away", () => {
    const waiting = [line("a", 10), line("b", 50), line("c", 75), line("d", 200)];
    expect(dueLines(waiting, 100)).toEqual({
      due: [line("c", 75)],
      waiting: [line("d", 200)],
    });
  });
});

describe("the chat beside a stream", () => {
  afterEach(cleanup);
  const chat = (props: Partial<Parameters<typeof StreamChat>[0]> = {}) =>
    render(
      <StreamChat
        lines={[
          line("a", 1, "first!"),
          {
            ...line("b", 2, "welcome in"),
            author: { ...line("b", 2).author, name: "Mod Mia", moderator: true },
          },
          {
            ...line("c", 3, "hi all"),
            author: { ...line("c", 3).author, name: "Me", isViewer: true },
          },
        ]}
        onSend={() => {}}
        onHeart={() => {}}
        {...props}
      />,
    );

  it("shows each line with who said it, oldest first, and marks a moderator", () => {
    chat();
    const shown = screen.getAllByRole("listitem").map((item) => item.textContent);
    expect(shown[0]).toContain("Ben");
    expect(shown[0]).toContain("first!");
    expect(shown[1]).toContain("Mod");
    expect(shown[2]).toContain("hi all");
  });

  it("sends what they type, on Enter or the button, and counts down from 200", () => {
    const onSend = vi.fn();
    chat({ onSend });
    const box = screen.getByLabelText("Send a message");
    expect(box.getAttribute("maxlength")).toBe("200");
    fireEvent.change(box, { target: { value: "  hello chat  " } });
    expect(screen.getByText("186")).toBeTruthy();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSend).toHaveBeenCalledWith("hello chat");
    expect((box as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("sends a heart each time the button is pressed", () => {
    const onHeart = vi.fn();
    chat({ onHeart });
    fireEvent.click(screen.getByRole("button", { name: "Send a heart" }));
    fireEvent.click(screen.getByRole("button", { name: "Send a heart" }));
    expect(onHeart).toHaveBeenCalledTimes(2);
  });

  it("offers to report or block someone else, where the study has those, and never themselves", () => {
    const onBlock = vi.fn();
    const onReport = vi.fn();
    chat({ onBlock, onReport, reportReasons: [["spam", "They are posting spam."]] });
    expect(screen.getAllByRole("button", { name: /^More about/ })).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "More about Ben" }));
    fireEvent.click(screen.getByRole("button", { name: "Block Ben" }));
    expect(onBlock).toHaveBeenCalledWith("ben");
    fireEvent.click(screen.getByRole("button", { name: "More about Ben" }));
    fireEvent.click(screen.getByRole("button", { name: "Report Ben" }));
    fireEvent.click(screen.getByRole("button", { name: "They are posting spam." }));
    expect(onReport).toHaveBeenCalledWith("ben", "spam");
  });

  it("has no menu on a line when the study has neither", () => {
    chat();
    expect(screen.queryByRole("button", { name: /^More about/ })).toBeNull();
  });

  it("says so, and takes nothing more, when the stream is over", () => {
    chat({ ended: true });
    expect(screen.getByText("The stream has ended.")).toBeTruthy();
    expect(screen.queryByLabelText("Send a message")).toBeNull();
  });
});

describe("moderation in chat", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });
  const props = { onSend: vi.fn(), onHeart: vi.fn() };

  it("shows a removed line in its place, without its words or a menu", () => {
    render(
      <StreamChat
        {...props}
        lines={[{ ...line("a", 1, ""), removed: true }, line("b", 2, "still here")]}
        onBlock={vi.fn()}
      />,
    );
    const items = screen.getAllByRole("listitem");
    expect(items[0]?.textContent).toContain("message removed by a moderator");
    expect(screen.getAllByRole("button", { name: "More about Ben" })).toHaveLength(1);
  });

  it("shows a pinned message above the lines", () => {
    render(<StreamChat {...props} lines={[]} pinned={line("p", 1, "Be kind in chat")} />);
    expect(screen.getByLabelText("Pinned message").textContent).toContain("Be kind in chat");
  });

  it("says when slow mode is on", () => {
    render(<StreamChat {...props} lines={[]} slowSeconds={20} />);
    expect(screen.getByText("Slow mode: one message every 20 seconds")).toBeTruthy();
  });

  it("turns the box off during a timeout, counts down, and turns it back on", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    render(
      <StreamChat
        {...props}
        lines={[]}
        wait={{ untilMs: 1_000_000 + 65_000, why: "timeout", reason: "Calm down" }}
      />,
    );
    const box = screen.getByLabelText("Send a message") as HTMLInputElement;
    expect(box.disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toBe(
      "A moderator timed you out for 1:05. Calm down",
    );
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByRole("status").textContent).toContain("1:00");
    act(() => {
      vi.advanceTimersByTime(61_000);
    });
    expect(screen.queryByRole("status")).toBeNull();
    expect(box.disabled).toBe(false);
  });

  it("counts slow mode down after a line", () => {
    vi.useFakeTimers({ now: 1_000_000 });
    render(
      <StreamChat
        {...props}
        lines={[]}
        slowSeconds={20}
        wait={{ untilMs: 1_000_000 + 8000, why: "slow" }}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe("Slow mode: you can chat again in 0:08");
  });

  it("keeps what they typed when the line is refused, and clears it when it's taken", async () => {
    const refuse = vi.fn(() => Promise.reject(new Error("no")));
    const { unmount } = render(<StreamChat {...props} onSend={refuse} lines={[]} />);
    const box = screen.getByLabelText("Send a message") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "hello" } });
    fireEvent.submit(screen.getByTestId("chat-box"));
    await Promise.resolve();
    await Promise.resolve();
    expect(box.value).toBe("hello");
    unmount();

    const take = vi.fn(() => Promise.resolve());
    render(<StreamChat {...props} onSend={take} lines={[]} />);
    const again = screen.getByLabelText("Send a message") as HTMLInputElement;
    fireEvent.change(again, { target: { value: "hello" } });
    fireEvent.submit(screen.getByTestId("chat-box"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(again.value).toBe("");
  });

  it("sends a line once, however many times Enter is pressed while it's on its way", () => {
    const slow = vi.fn(() => new Promise(() => {}));
    render(<StreamChat {...props} onSend={slow} lines={[]} />);
    const box = screen.getByLabelText("Send a message");
    fireEvent.change(box, { target: { value: "hello" } });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(slow).toHaveBeenCalledTimes(1);
  });
});

describe("what the box is waiting for", () => {
  const now = 1_000_000;
  it("takes the server's wait, and keeps its own count when they agree", () => {
    const had = { untilMs: now + 20_000, why: "slow" as const };
    expect(nextWait(null, { seconds: 20, why: "slow" }, 20, now)).toEqual(had);
    expect(nextWait(had, { seconds: 19, why: "slow" }, 20, now)).toBe(had);
    expect(nextWait(had, { seconds: 40, why: "timeout", reason: "Calm down" }, 20, now)).toEqual({
      untilMs: now + 40_000,
      why: "timeout",
      reason: "Calm down",
    });
  });

  it("keeps a slow mode wait it started itself, but never longer than the gap", () => {
    const had = { untilMs: now + 8000, why: "slow" as const };
    expect(nextWait(had, null, 10, now)).toBe(had);
    expect(nextWait({ untilMs: now + 60_000, why: "slow" }, null, 10, now)).toEqual({
      untilMs: now + 10_000,
      why: "slow",
    });
  });

  it("lets go when slow mode has been turned off, or a timeout is over", () => {
    expect(nextWait({ untilMs: now + 8000, why: "slow" }, null, 0, now)).toBeNull();
    expect(nextWait({ untilMs: now + 8000, why: "timeout" }, null, 10, now)).toBeNull();
    expect(nextWait({ untilMs: now - 1, why: "slow" }, null, 10, now)).toBeNull();
  });
});
