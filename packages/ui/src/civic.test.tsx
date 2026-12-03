import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CommunityVote,
  CommunityVotes,
  Mandate,
  MotionButton,
  VoteBanner,
} from "./features/civic.tsx";

/** The civic door's parts of a page (ADR 122). */

afterEach(cleanup);

const VOTE: CommunityVote = {
  id: "v1",
  title: "Limits for helper",
  aboutName: "Helper",
  items: [
    {
      id: "rate",
      text: "How often may it post?",
      choices: [
        { id: "two", text: "Twice a day" },
        { id: "one", text: "Once a day" },
      ],
    },
  ],
  closesAt: "2026-12-03T12:00:00.000Z",
  state: "open",
  mine: {},
};

describe("the votes on the Community page", () => {
  it("shows each open vote's title, who it's about, its items, its choices, and when it closes", () => {
    render(<CommunityVotes votes={[VOTE]} onChoose={() => {}} />);
    const vote = screen.getByRole("region", { name: "Limits for helper" });
    expect(within(vote).getByText("About Helper")).toBeTruthy();
    expect(within(vote).getByText("How often may it post?")).toBeTruthy();
    expect(within(vote).getByRole("button", { name: "Twice a day" })).toBeTruthy();
    expect(within(vote).getByText(/Closes/)).toBeTruthy();
    // Counts wait until it closes.
    expect(within(vote).queryByText(/chose/)).toBeNull();
  });

  it("chooses at a press, and marks the choice made", () => {
    const onChoose = vi.fn();
    const { rerender } = render(<CommunityVotes votes={[VOTE]} onChoose={onChoose} />);
    fireEvent.click(screen.getByRole("button", { name: "Once a day" }));
    expect(onChoose).toHaveBeenCalledWith("v1", "rate", "one");
    rerender(<CommunityVotes votes={[{ ...VOTE, mine: { rate: "one" } }]} onChoose={onChoose} />);
    expect(screen.getByRole("button", { name: "Once a day" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.getByRole("button", { name: "Twice a day" }).getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("says how many voters it takes, when the vote says", () => {
    render(<CommunityVotes votes={[{ ...VOTE, needed: 4 }]} onChoose={() => {}} />);
    expect(screen.getByText("It takes 4 voters.")).toBeTruthy();
  });

  it("shows a closed vote's counts, and takes no choices", () => {
    render(
      <CommunityVotes
        votes={[{ ...VOTE, state: "closed", counts: { rate: { two: 1, one: 3 } } }]}
        onChoose={() => {}}
      />,
    );
    expect(screen.getByText("Closed")).toBeTruthy();
    expect(screen.getByText("Once a day: 3 chose this")).toBeTruthy();
    expect(screen.getByText("Twice a day: 1 chose this")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Once a day" })).toBeNull();
  });

  it("says it's loading while the votes are on their way, not that none are open", () => {
    render(<CommunityVotes votes={[]} loading onChoose={() => {}} />);
    expect(screen.getByText("Loading votes…")).toBeTruthy();
    expect(screen.queryByText("No votes are open right now.")).toBeNull();
  });

  it("says so when nothing is open", () => {
    render(<CommunityVotes votes={[]} onChoose={() => {}} />);
    expect(screen.getByText("No votes are open right now.")).toBeTruthy();
  });
});

describe("the banner on the feed", () => {
  it("says a vote is open, linking to the page by the study's name", () => {
    render(
      <VoteBanner
        open={1}
        page="Council"
        renderLink={(className, children) => (
          <a href="/community" className={className}>
            {children}
          </a>
        )}
      />,
    );
    const link = screen.getByRole("link", { name: /A vote is open/ });
    expect(link.getAttribute("href")).toBe("/community");
    expect(link.textContent).toContain("Council");
  });

  it("isn't there when no vote is open", () => {
    const { container } = render(
      <VoteBanner
        open={0}
        page="Council"
        renderLink={(_, children) => <a href="/">{children}</a>}
      />,
    );
    expect(container.textContent).toBe("");
  });
});

describe("a resident's profile", () => {
  it("shows its mandate's title and text", () => {
    render(<Mandate document={{ title: "Mandate", text: "Post once a day." }} />);
    const section = screen.getByRole("region", { name: "Mandate" });
    expect(within(section).getByText("Post once a day.")).toBeTruthy();
  });

  it("asks once before raising a motion, and can be backed out of", async () => {
    const onRaise = vi.fn(() => Promise.resolve());
    render(<MotionButton motion={{ id: "recall", title: "Recall helper" }} onRaise={onRaise} />);
    fireEvent.click(screen.getByRole("button", { name: "Recall helper" }));
    expect(screen.getByText("Are you sure?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onRaise).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Recall helper" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, raise it" }));
    expect(onRaise).toHaveBeenCalledTimes(1);
    expect(onRaise).toHaveBeenCalledWith("recall");
    expect(await screen.findByText("Raised.")).toBeTruthy();
    // Focus moves once React has run the step's effect, which can come just after the text shows.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText("Raised.")));
  });

  it("keeps the keyboard's place: on the confirm step, and back on the button after Cancel", () => {
    render(<MotionButton motion={{ id: "recall", title: "Recall helper" }} onRaise={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Recall helper" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Yes, raise it" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Recall helper" }));
  });

  it("says when raising didn't go through, and offers it again", async () => {
    const onRaise = vi.fn(() => Promise.reject(new Error("no")));
    render(<MotionButton motion={{ id: "recall", title: "Recall helper" }} onRaise={onRaise} />);
    fireEvent.click(screen.getByRole("button", { name: "Recall helper" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, raise it" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "That didn't go through. Try again.",
    );
    expect(screen.queryByText("Raised.")).toBeNull();
    expect(screen.getByRole("button", { name: "Recall helper" })).toBeTruthy();
  });
});
