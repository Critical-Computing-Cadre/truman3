import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { type FeatureKey, type FeedPost, TEMPLATES } from "@truman3/core";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeedPostView } from "./FeedPostView.tsx";
import { TextLinksContext } from "./features/post-text.tsx";
import { QuestionCard } from "./features/questions.tsx";
import { WarningNotice } from "./features/warnings.tsx";
import { ProfileHeader } from "./PageFrames.tsx";
import { PlatformProvider } from "./platform.tsx";
import type { FeedPostViewProps } from "./post-props.ts";

const author = { username: "ann", name: "Ann", pictureUrl: null, isViewer: false };

const POST: FeedPost = {
  id: "p1",
  author,
  body: "A post",
  attachments: [],
  at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  likes: 3,
  liked: false,
  ups: 0,
  downs: 0,
  vote: null,
  flagged: false,
  commentCount: 0,
  comments: [
    {
      id: "c1",
      depth: 0,
      author,
      body: "A comment",
      at: new Date().toISOString(),
      likes: 0,
      liked: false,
      ups: 0,
      downs: 0,
      vote: null,
      flagged: false,
    },
  ],
};

describe("FeedPostView", () => {
  afterEach(cleanup);

  it("shows the post, its time, its likes, and its comments", () => {
    render(<FeedPostView post={POST} />);

    expect(screen.getByText("A post")).toBeTruthy();
    expect(screen.getByText("2h")).toBeTruthy();
    // Classic counts likes above its buttons, as a community feed does.
    expect(screen.getByTestId("like-count").textContent).toBe("3 likes");
    // The post's Like button comes first; each comment has its own.
    expect(screen.getAllByRole("button", { name: "Like" })[0]).toBeTruthy();
    expect(screen.getByText("A comment")).toBeTruthy();
  });

  it("looks the same but can't be acted on without actions, as in a preview", () => {
    render(<FeedPostView post={POST} />);

    for (const button of screen.getAllByRole("button")) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("reports actions when they're provided", () => {
    const actions = { onLike: vi.fn(), onVote: vi.fn(), onFlag: vi.fn(), onReply: vi.fn() };
    render(<FeedPostView post={POST} actions={actions} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Like" })[0] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Reply" }));

    expect(actions.onLike).toHaveBeenCalledWith("p1", true);
    expect(actions.onReply).toHaveBeenCalled();
  });

  it("covers a flagged post, with a way to undo it", () => {
    const actions = { onLike: vi.fn(), onVote: vi.fn(), onFlag: vi.fn(), onReply: vi.fn() };
    render(<FeedPostView post={{ ...POST, flagged: true }} actions={actions} />);

    expect(screen.getByText("You've flagged this!")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Unflag" }));
    expect(actions.onFlag).toHaveBeenCalledWith("p1", false);
  });

  it("can show a note on posts and comments, for the admin app", () => {
    render(<FeedPostView post={POST} renderNote={(id) => <em>note for {id}</em>} />);

    expect(screen.getByText("note for p1")).toBeTruthy();
    expect(screen.getByText("note for c1")).toBeTruthy();
  });
});

describe("the forum layout", () => {
  afterEach(cleanup);

  const forum = (props: Partial<FeedPostViewProps> = {}, post: Partial<FeedPost> = {}) => (
    <PlatformProvider platform={{ layout: "forum", features: TEMPLATES.forum.features }}>
      <FeedPostView
        post={{
          ...POST,
          title: "A title",
          commentCount: 3,
          author: { ...author, karma: 1200 },
          space: { key: "cooking", name: "Cooking" },
          ...post,
        }}
        {...props}
      />
    </PlatformProvider>
  );
  const link = (_id: string, className: string, children: ReactNode) => (
    <a href="/post" className={className}>
      {children}
    </a>
  );

  it("shows its title, community, karma, votes, and a link to its comments", () => {
    render(forum({ renderPostLink: link }, { comments: [] }));

    expect(screen.getByRole("article", { name: "A title" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "A title" })).toBeTruthy();
    expect(screen.getByTestId("post-space").textContent).toContain("Cooking");
    expect(screen.getByTestId("karma").textContent).toBe("1,200 karma");
    expect(screen.getByRole("button", { name: "Vote up" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "3 comments" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Like/ })).toBeNull();
  });

  it("doesn't cut its text short, or link to itself, on its own page", () => {
    render(forum({ renderPostLink: link, detail: true }));

    expect(screen.queryByRole("link", { name: "A title" })).toBeNull();
    expect(screen.queryByRole("link", { name: "3 comments" })).toBeNull();
    expect(screen.getByText("A post").className).not.toContain("line-clamp");
    expect(screen.getByText("A comment")).toBeTruthy();
  });

  it("loses what a study turns off, the same as Classic", () => {
    render(
      <PlatformProvider
        platform={{
          layout: "forum",
          features: {
            ...TEMPLATES.forum.features,
            votes: false,
            spaces: false,
            titles: false,
            karma: false,
            flagging: false,
            postPages: false,
          },
        }}
      >
        <FeedPostView
          post={{
            ...POST,
            title: "A title",
            author: { ...author, karma: 5 },
            space: { key: "cooking", name: "Cooking" },
          }}
          renderPostLink={link}
        />
      </PlatformProvider>,
    );

    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByTestId("post-space")).toBeNull();
    expect(screen.queryByTestId("karma")).toBeNull();
    expect(screen.queryByRole("button", { name: "Vote up" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Flag" })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    // Comments that the server sends still show, since where they go is up to the feature.
    expect(screen.getByText("A comment")).toBeTruthy();
  });

  describe("a comment folded for its score", () => {
    const comment = (id: string, depth: number, body: string, folded = false) => ({
      ...(POST.comments[0] as FeedPost["comments"][number]),
      id,
      depth,
      body,
      author: { ...author, name: `Author of ${id}` },
      ...(folded ? { folded: true as const } : {}),
    });
    const THREAD = [
      comment("c1", 0, "The folded one", true),
      comment("c2", 1, "A reply to it"),
      comment("c3", 2, "A reply to the reply"),
      comment("c4", 0, "The next comment"),
    ];

    it("shows who wrote it and when, says why it's hidden, and offers Show", () => {
      render(forum({ detail: true }, { comments: [THREAD[0] as FeedPost["comments"][number]] }));

      const item = document.getElementById("comment-c1") as HTMLElement;
      expect(within(item).getByText("Author of c1")).toBeTruthy();
      expect(within(item).getByText(/· now|· \d/)).toBeTruthy();
      expect(within(item).getByText("Comment hidden for its score.")).toBeTruthy();
      expect(within(item).getByRole("button", { name: "Show" })).toBeTruthy();
      expect(screen.queryByText("The folded one")).toBeNull();
      expect(within(item).queryByRole("button", { name: "Vote up" })).toBeNull();
    });

    it("records pressing Show once, and shows what it says", () => {
      const onUnfold = vi.fn();
      render(
        forum(
          {
            detail: true,
            actions: {
              onLike: vi.fn(),
              onVote: vi.fn(),
              onFlag: vi.fn(),
              onReply: vi.fn(),
              onUnfold,
            },
          },
          { comments: [THREAD[0] as FeedPost["comments"][number]] },
        ),
      );

      fireEvent.click(screen.getByRole("button", { name: "Show" }));

      expect(onUnfold).toHaveBeenCalledTimes(1);
      expect(onUnfold).toHaveBeenCalledWith("c1");
      expect(screen.getByText("The folded one")).toBeTruthy();
      expect(screen.queryByText("Comment hidden for its score.")).toBeNull();
    });

    it("hides its replies until it's shown, and not the next comment", () => {
      render(forum({ detail: true }, { comments: THREAD }));

      expect(screen.queryByText("A reply to it")).toBeNull();
      expect(screen.queryByText("A reply to the reply")).toBeNull();
      expect(screen.getByText("The next comment")).toBeTruthy();

      fireEvent.click(screen.getByRole("button", { name: "Show" }));

      expect(screen.getByText("A reply to it")).toBeTruthy();
      expect(screen.getByText("A reply to the reply")).toBeTruthy();
    });
  });
});

describe("Classic with forum features turned on", () => {
  afterEach(cleanup);

  it("takes titles, karma, and a page for each post, with no changes to its own arrangement", () => {
    render(
      <PlatformProvider
        platform={{
          layout: "classic",
          features: { ...TEMPLATES.classic.features, titles: true, karma: true, postPages: true },
        }}
      >
        <FeedPostView
          post={{ ...POST, title: "A title", commentCount: 1, author: { ...author, karma: 7 } }}
          renderPostLink={(_id, className, children) => (
            <a href="/post" className={className}>
              {children}
            </a>
          )}
        />
      </PlatformProvider>,
    );

    expect(screen.getByRole("link", { name: "A title" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "1 comment" })).toBeTruthy();
    expect(screen.getAllByTestId("karma").length).toBeGreaterThan(0);
  });

  it("shows none of them on Classic as it is", () => {
    render(<FeedPostView post={{ ...POST, title: "A title", author: { ...author, karma: 7 } }} />);

    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByTestId("karma")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("features", () => {
  afterEach(cleanup);

  const withFeatures = (off: Partial<Record<FeatureKey, boolean>>) => (
    <PlatformProvider
      platform={{
        layout: "classic",
        features: { ...TEMPLATES.classic.features, ...off },
      }}
    >
      <FeedPostView post={POST} belowComments={<p>A comment box</p>} />
    </PlatformProvider>
  );

  it("shows everything on the Classic template, without being told", () => {
    render(<FeedPostView post={POST} />);
    for (const name of ["Reply", "Flag", /Like/]) {
      expect(screen.getAllByRole("button", { name }).length).toBeGreaterThan(0);
    }
  });

  it("removes the likes feature from posts and comments", () => {
    render(withFeatures({ likes: false }));
    expect(screen.queryByRole("button", { name: /Like/ })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Flag" }).length).toBeGreaterThan(0);
  });

  it("removes the flagging feature", () => {
    render(withFeatures({ flagging: false }));
    expect(screen.queryByRole("button", { name: "Flag" })).toBeNull();
  });

  it("removes the comments feature, with the box and Reply button", () => {
    render(withFeatures({ comments: false }));
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    expect(screen.queryByText("A comment box")).toBeNull();
  });

  it("drops the row of buttons when nothing's left in it", () => {
    render(withFeatures({ comments: false, likes: false, flagging: false }));
    expect(screen.queryAllByRole("button")).toEqual([]);
  });
});

describe("replies to replies", () => {
  afterEach(cleanup);

  const withThreads = (threads: boolean, onReplyTo = vi.fn()) => {
    const comment = POST.comments[0] as FeedPost["comments"][number];
    render(
      <PlatformProvider
        platform={{
          layout: "classic",
          features: { ...TEMPLATES.classic.features, threads },
        }}
      >
        <FeedPostView
          post={{ ...POST, comments: [comment, { ...comment, id: "c2", body: "Below", depth: 2 }] }}
          actions={{
            onLike: vi.fn(),
            onVote: vi.fn(),
            onFlag: vi.fn(),
            onReply: vi.fn(),
            onReplyTo,
          }}
        />
      </PlatformProvider>,
    );
    return onReplyTo;
  };

  it("offers a reply on each comment when threads are on, and passes on which one", () => {
    const onReplyTo = withThreads(true);
    // One for the post, and one for each comment.
    const buttons = screen.getAllByRole("button", { name: "Reply" });
    expect(buttons).toHaveLength(3);
    fireEvent.click(buttons[2] as HTMLElement);
    expect(onReplyTo.mock.calls[0]?.[0]).toMatchObject({ id: "c2" });
  });

  it("offers no reply on comments when threads are off", () => {
    withThreads(false);
    expect(screen.getAllByRole("button", { name: "Reply" })).toHaveLength(1);
  });

  it("indents a comment by how far down it is", () => {
    withThreads(true);
    expect(screen.getByText("Below").closest("li")?.style.marginLeft).toBe("2.5rem");
    expect(screen.getByText("A comment").closest("li")?.style.marginLeft).toBe("");
  });
});

describe("votes", () => {
  afterEach(cleanup);

  const withVotes = (votes: boolean, onVote = vi.fn()) => {
    const voted = { ...POST, ups: 7, downs: 2, vote: "up" as const };
    render(
      <PlatformProvider
        platform={{ layout: "classic", features: { ...TEMPLATES.classic.features, votes } }}
      >
        <FeedPostView
          post={voted}
          actions={{ onLike: vi.fn(), onVote, onFlag: vi.fn(), onReply: vi.fn() }}
        />
      </PlatformProvider>,
    );
    return onVote;
  };

  it("doesn't show when the feature's off, as in Classic", () => {
    withVotes(false);
    expect(screen.queryByRole("button", { name: "Vote up" })).toBeNull();
  });

  it("shows the score, and says which way this viewer voted", () => {
    withVotes(true);
    expect(screen.getAllByTestId("score")[0]?.textContent).toBe("Score 5");
    const up = screen.getAllByRole("button", { name: "Vote up" })[0] as HTMLElement;
    expect(up.getAttribute("aria-pressed")).toBe("true");
  });

  it("changes a vote, or takes it back when it's pressed again", () => {
    const onVote = withVotes(true);
    fireEvent.click(screen.getAllByRole("button", { name: "Vote down" })[0] as HTMLElement);
    expect(onVote).toHaveBeenLastCalledWith("p1", "down");
    fireEvent.click(screen.getAllByRole("button", { name: "Vote up" })[0] as HTMLElement);
    expect(onVote).toHaveBeenLastCalledWith("p1", null);
  });
});

describe("photos", () => {
  afterEach(cleanup);
  const url = (name: string) => ({ type: "image" as const, url: `https://cdn.test/${name}` });

  const withGalleries = (galleries: boolean) =>
    render(
      <PlatformProvider
        platform={{ layout: "classic", features: { ...TEMPLATES.classic.features, galleries } }}
      >
        <FeedPostView post={{ ...POST, attachments: [url("a.jpg"), url("b.jpg")] }} />
      </PlatformProvider>,
    );

  it("shows only the first photo without galleries", () => {
    const { container } = withGalleries(false);
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(screen.queryByText("1 of 2")).toBeNull();
  });

  it("shows every photo with galleries, and says how many", () => {
    const { container } = withGalleries(true);
    expect(container.querySelectorAll("img")).toHaveLength(2);
    expect(screen.getByText("2 of 2")).toBeTruthy();
    expect(screen.getByRole("region", { name: "2 photos" })).toBeTruthy();
  });
});

describe("spaces and moderators", () => {
  afterEach(cleanup);
  const inSpace: FeedPost = { ...POST, space: { key: "cooking", name: "Cooking" } };
  const withFeature = (spaces: boolean) => ({
    layout: "classic" as const,
    features: { ...TEMPLATES.classic.features, spaces },
  });

  it("names the space when the feature's on, and links it if told how", () => {
    render(
      <PlatformProvider platform={withFeature(true)}>
        <FeedPostView
          post={inSpace}
          renderSpace={(_key, _class, name) => <a href="/x">{name}</a>}
        />
      </PlatformProvider>,
    );
    expect(screen.getByRole("link", { name: "Cooking" })).toBeTruthy();
  });

  it("shows no space when the feature's off", () => {
    render(
      <PlatformProvider platform={withFeature(false)}>
        <FeedPostView post={inSpace} />
      </PlatformProvider>,
    );
    expect(screen.queryByText("Cooking")).toBeNull();
  });

  it("tags a moderator, with or without spaces, and nobody else", () => {
    render(<FeedPostView post={{ ...POST, author: { ...author, moderator: true } }} />);
    expect(screen.getAllByText("Moderator")).toHaveLength(1);
  });
});

describe("what forum features add to a post", () => {
  afterEach(cleanup);

  const FORUM = TEMPLATES.forum;
  const all = { ...FORUM.features, adultTags: true };
  const inPlatform = (
    layout: "classic" | "forum",
    features: typeof all,
    props: FeedPostViewProps,
  ) =>
    render(
      <PlatformProvider platform={{ layout, features }}>
        <FeedPostView {...props} />
      </PlatformProvider>,
    );
  const none = Object.fromEntries(Object.keys(all).map((key) => [key, false])) as typeof all;

  it.each(["classic", "forum"] as const)("shows none of it when it's off, in %s", (layout) => {
    inPlatform(layout, none, { post: POST });
    for (const name of ["Save", "Saved", "Hide", "Unhide", "Share"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByText("Pinned")).toBeNull();
    expect(screen.queryByText("Locked")).toBeNull();
  });

  it.each(["classic", "forum"] as const)("draws all of it from the features, in %s", (layout) => {
    const onSave = vi.fn();
    const onHide = vi.fn();
    const onOpenLink = vi.fn();
    const onReveal = vi.fn();
    const post: FeedPost = {
      ...POST,
      pinned: true,
      locked: true,
      link: { url: "https://example.org/a", domain: "example.org" },
    };
    const actions = {
      onLike: vi.fn(),
      onVote: vi.fn(),
      onFlag: vi.fn(),
      onReply: vi.fn(),
      onSave,
      onHide,
      onOpenLink,
      onReveal,
    };
    inPlatform(layout, all, { post, actions });
    expect(screen.getByText("Pinned")).toBeDefined();
    expect(screen.getByText("Locked")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();

    const link = screen.getByRole("link", { name: /example\.org/ });
    expect(link.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    fireEvent.click(link);
    expect(onOpenLink).toHaveBeenCalledWith("p1");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith("p1", true);
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(onHide).toHaveBeenCalledWith("p1", true);
  });

  it.each(["classic", "forum"] as const)(
    "covers a tagged post until it's clicked, in %s",
    (layout) => {
      const onReveal = vi.fn();
      const post: FeedPost = { ...POST, tags: ["spoiler", "adult"] };
      inPlatform(layout, all, {
        post,
        actions: { onLike: vi.fn(), onVote: vi.fn(), onFlag: vi.fn(), onReply: vi.fn(), onReveal },
      });
      expect(screen.queryByText("A post")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /Spoiler, Adult content/ }));
      expect(screen.getByText("A post")).toBeDefined();
      expect(onReveal).toHaveBeenCalledWith("p1");
    },
  );

  it("doesn't cover a tagged post for someone editing it", () => {
    inPlatform("forum", all, {
      post: { ...POST, tags: ["spoiler"] },
      renderBody: (_id, body) => <span>{body}</span>,
    });
    expect(screen.getByText("A post")).toBeDefined();
  });

  it("says a shared link was copied, or that it wasn't", async () => {
    const onShare = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    inPlatform("forum", all, {
      post: POST,
      actions: { onLike: vi.fn(), onVote: vi.fn(), onFlag: vi.fn(), onReply: vi.fn(), onShare },
    });
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    fireEvent.click(await screen.findByRole("button", { name: "Link copied" }));
    expect(await screen.findByRole("button", { name: "Couldn't copy" })).toBeDefined();
  });
});

describe("polls", () => {
  afterEach(cleanup);
  const forum = { ...TEMPLATES.forum, features: { ...TEMPLATES.forum.features } };
  const polled: FeedPost = {
    ...POST,
    poll: { voted: null, options: [{ text: "Yes" }, { text: "No" }] },
  };
  const draw = (post: FeedPost, polls = true, onPollVote = vi.fn()) =>
    render(
      <PlatformProvider platform={{ ...forum, features: { ...forum.features, polls } }}>
        <FeedPostView
          post={post}
          actions={{
            onLike: vi.fn(),
            onVote: vi.fn(),
            onFlag: vi.fn(),
            onReply: vi.fn(),
            onPollVote,
          }}
        />
      </PlatformProvider>,
    );

  it("disappears when off", () => {
    draw(polled, false);
    expect(screen.queryByRole("region", { name: "Poll" })).toBeNull();
  });

  it("offers options until someone votes, without counts it wasn't sent", () => {
    const vote = vi.fn();
    draw(polled, true, vote);
    fireEvent.click(screen.getByRole("button", { name: "No" }));
    expect(vote).toHaveBeenCalledWith("p1", 1);
    expect(screen.getByText("See the results after you vote.")).toBeTruthy();
  });

  it("shows counts and takes no more votes once they've voted", () => {
    draw({
      ...polled,
      poll: {
        voted: 0,
        options: [
          { text: "Yes", votes: 3 },
          { text: "No", votes: 1 },
        ],
      },
    });
    expect(screen.queryByRole("button", { name: /^Yes/ })).toBeNull();
    expect(screen.getByText("75% · 3")).toBeTruthy();
    expect(screen.getByText("(your vote)")).toBeTruthy();
    expect(screen.getByText("4 votes")).toBeTruthy();
  });
});

describe("flair and crossposts", () => {
  afterEach(cleanup);
  const withThem: FeedPost = {
    ...POST,
    flair: { text: "News" },
    author: { ...author, flair: { text: "Chef" } },
    crosspost: { original: { id: "o", authorName: "Bo", body: "Original words" } },
  };
  const draw = (features: Partial<Record<FeatureKey, boolean>>, post = withThem) =>
    render(
      <PlatformProvider
        platform={{ ...TEMPLATES.forum, features: { ...TEMPLATES.forum.features, ...features } }}
      >
        <FeedPostView post={post} />
      </PlatformProvider>,
    );

  it("shows them when on", () => {
    draw({});
    expect(screen.getByTestId("post-flair").textContent).toBe("News");
    expect(screen.getByTestId("author-flair").textContent).toBe("Chef");
    expect(screen.getByTestId("crosspost-original").textContent).toContain("Original words");
  });

  it("disappears when off", () => {
    draw({ flair: false, crossposting: false });
    expect(screen.queryByTestId("post-flair")).toBeNull();
    expect(screen.queryByTestId("author-flair")).toBeNull();
    expect(screen.queryByTestId("crosspost-original")).toBeNull();
    expect(screen.queryByRole("button", { name: "Crosspost" })).toBeNull();
  });

  it("says when the original can't be seen", () => {
    draw({}, { ...withThem, crosspost: { original: null } });
    expect(screen.getByTestId("crosspost-original").textContent).toContain("isn't available");
  });
});

describe("the More button on a phone", () => {
  const setPhone = (phone: boolean) => {
    window.matchMedia = ((query: string) => ({
      matches: phone,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
  };
  afterEach(() => {
    cleanup();
    // jsdom has no matchMedia of its own, which every other test relies on.
    delete (window as { matchMedia?: unknown }).matchMedia;
  });
  const draw = (
    template: "forum" | "classic",
    features: Partial<Record<FeatureKey, boolean>> = {},
  ) =>
    render(
      <PlatformProvider
        platform={{
          ...TEMPLATES[template],
          features: { ...TEMPLATES[template].features, ...features },
        }}
      >
        <FeedPostView post={POST} />
      </PlatformProvider>,
    );

  it("puts less-used buttons behind it, opens them, and closes on Escape", () => {
    setPhone(true);
    draw("forum");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    const more = screen.getByRole("button", { name: "More" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    const save = screen.getByRole("button", { name: "Save" });
    for (const name of ["Hide", "Share", "Crosspost"]) {
      expect(screen.getByRole("button", { name })).toBeTruthy();
    }
    fireEvent.keyDown(save, { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("isn't there on a wider screen", () => {
    setPhone(false);
    draw("forum");
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("leaves Classic's phone row as it was, without these features", () => {
    setPhone(true);
    draw("classic");
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
  });

  it("works on Classic too, when a study turns them on", () => {
    setPhone(true);
    draw("classic", { saving: true });
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });
});

describe("a removed post", () => {
  afterEach(cleanup);
  const features = TEMPLATES.forum.features;
  const removed = { by: "Sam", reason: "Rule 2" };
  const actions = { onLike: vi.fn(), onVote: vi.fn(), onFlag: vi.fn(), onReply: vi.fn() };
  const draw = (layout: "classic" | "forum", post: FeedPost, on = features) =>
    render(
      <PlatformProvider platform={{ layout, features: { ...on, likes: true } }}>
        <FeedPostView post={post} actions={actions} />
      </PlatformProvider>,
    );

  it.each(["classic", "forum"] as const)("says who removed it and why, in %s", (layout) => {
    draw(layout, { ...POST, body: "", removed, comments: [] });
    const note = screen.getByTestId("removed-note");
    expect(note.textContent).toContain("Removed by Sam.");
    expect(note.textContent).toContain("Reason: Rule 2");
    expect(note.textContent).not.toContain("Nobody else");
  });

  it.each(["classic", "forum"] as const)("tells its author only they see it, in %s", (layout) => {
    draw(layout, {
      ...POST,
      author: { ...author, isViewer: true },
      removed,
      comments: [],
    });
    expect(screen.getAllByText("A post").length).toBeGreaterThan(0);
    expect(screen.getByTestId("removed-note").textContent).toContain("Nobody else can see this");
  });

  it.each(["classic", "forum"] as const)("can't be acted on, in %s", (layout) => {
    draw(layout, { ...POST, body: "", removed, comments: [] });
    expect(screen.queryByRole("button", { name: "Reply" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Flag" })).toBeNull();
    expect((screen.getByRole("button", { name: /Like/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Vote up" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it.each(["classic", "forum"] as const)("marks one comment and not the rest, in %s", (layout) => {
    const [comment] = POST.comments as [FeedPost["comments"][number]];
    draw(layout, {
      ...POST,
      comments: [
        { ...comment, id: "c1", body: "", removed: { by: "Sam" } },
        { ...comment, id: "c2", body: "Another comment" },
      ],
    });
    expect(screen.getByTestId("removed-note").textContent).toContain("Removed by Sam.");
    expect(screen.getByText("Another comment")).toBeDefined();
  });

  // The server sends a removal only where one applies. With the feature off, that's a shared
  // world, where a researcher took it down (ADR 68).
  it.each(["classic", "forum"] as const)(
    "shows the note whenever there's a removal, even with the feature off, in %s",
    (layout) => {
      draw(layout, { ...POST, removed, comments: [] }, { ...features, removal: false });
      expect(screen.getByTestId("removed-note")).toBeDefined();
    },
  );
});

describe("a moderator's warning", () => {
  afterEach(cleanup);
  const warning = {
    id: "w1",
    by: "Sam",
    message: "Keep it civil",
    kind: "post" as const,
    at: new Date().toISOString(),
  };
  const draw = (warnings: boolean, onAcknowledge = vi.fn()) => {
    render(
      <PlatformProvider
        platform={{ layout: "forum", features: { ...TEMPLATES.forum.features, warnings } }}
      >
        <WarningNotice warning={warning} onAcknowledge={onAcknowledge} />
      </PlatformProvider>,
    );
    return onAcknowledge;
  };

  it("says who and what, and can be acknowledged", () => {
    const onAcknowledge = draw(true);
    expect(screen.getByRole("alert").textContent).toContain("A warning from Sam about your post");
    expect(screen.getByRole("alert").textContent).toContain("Keep it civil");
    fireEvent.click(screen.getByRole("button", { name: "I understand" }));
    expect(onAcknowledge).toHaveBeenCalledWith("w1");
  });

  it("shows nothing when the feature's off", () => {
    draw(false);
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("a question a beat asks", () => {
  afterEach(cleanup);
  const question = {
    id: "q1",
    title: "About that comment",
    required: false,
    questions: [
      {
        id: "felt",
        text: "How did it feel?",
        type: "scale" as const,
        max: 7,
        minLabel: "Bad",
        maxLabel: "Good",
      },
      {
        id: "why",
        text: "Why?",
        type: "choices" as const,
        choices: ["Bored", "Angry", "Curious"],
      },
      { id: "more", text: "Anything else?", type: "text" as const },
    ],
  };
  const draw = (on = true, asked: typeof question = question) => {
    const onAnswer = vi.fn();
    const onDismiss = vi.fn();
    render(
      <PlatformProvider
        platform={{ layout: "forum", features: { ...TEMPLATES.forum.features, questions: on } }}
      >
        <QuestionCard question={asked} onAnswer={onAnswer} onDismiss={onDismiss} />
      </PlatformProvider>,
    );
    return { onAnswer, onDismiss };
  };

  it("can't be sent until every question has an answer, and then sends them all", () => {
    const { onAnswer } = draw();
    const card = screen.getByRole("region", { name: "About that comment" });
    const send = within(card).getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(within(card).getAllByRole("radio")).toHaveLength(7);
    expect(card.textContent).toContain("Bad");
    expect(card.textContent).toContain("Good");
    fireEvent.click(within(card).getByRole("radio", { name: "6" }));
    fireEvent.click(within(card).getByRole("checkbox", { name: "Angry" }));
    fireEvent.click(within(card).getByRole("checkbox", { name: "Curious" }));
    expect(send.disabled).toBe(true);
    fireEvent.change(within(card).getByRole("textbox", { name: "Anything else?" }), {
      target: { value: "Not really" },
    });
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(onAnswer).toHaveBeenCalledWith(
      "q1",
      { felt: 6, why: ["Angry", "Curious"], more: "Not really" },
      expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    );
  });

  it("can be put aside, unless it has to be answered", () => {
    const { onDismiss } = draw();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(onDismiss).toHaveBeenCalledWith("q1", expect.any(String));
    cleanup();
    draw(true, { ...question, required: true });
    expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
  });

  it("unticking the last choice leaves it unanswered again", () => {
    draw(true, {
      ...question,
      questions: [question.questions[1] as (typeof question.questions)[1]],
    });
    const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    fireEvent.click(screen.getByRole("checkbox", { name: "Bored" }));
    expect(send.disabled).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Bored" }));
    expect(send.disabled).toBe(true);
  });

  it("shows nothing when the feature's off", () => {
    draw(false);
    expect(screen.queryByTestId("question-card")).toBeNull();
  });
});

describe("a held post, and an appeal", () => {
  afterEach(cleanup);
  const draw = (post: FeedPost, onAppeal = vi.fn()) => {
    render(
      <PlatformProvider platform={{ layout: "forum", features: TEMPLATES.forum.features }}>
        <FeedPostView
          post={post}
          actions={{
            onLike: vi.fn(),
            onVote: vi.fn(),
            onFlag: vi.fn(),
            onReply: vi.fn(),
            onAppeal,
          }}
        />
      </PlatformProvider>,
    );
    return onAppeal;
  };
  const mine = { ...POST, author: { ...author, isViewer: true }, comments: [] };

  it("says a post is waiting", () => {
    draw({ ...mine, held: true });
    expect(screen.getByTestId("held-note").textContent).toContain("Waiting for a moderator");
  });

  it("takes an appeal, and says when it's sent", () => {
    const onAppeal = draw({ ...mine, removed: { by: "Sam", appeal: "open" } });
    fireEvent.click(screen.getByRole("button", { name: "Appeal" }));
    const send = screen.getByRole("button", { name: "Send appeal" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Why should this go back up?"), {
      target: { value: "  It's fine  " },
    });
    fireEvent.click(send);
    expect(onAppeal).toHaveBeenCalledWith("p1", "It's fine");
  });

  it("offers nothing once sent, or with no appeal", () => {
    draw({ ...mine, removed: { by: "Sam", appeal: "sent" } });
    expect(screen.getByText("You've appealed this.")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Appeal" })).toBeNull();
    cleanup();
    draw({ ...mine, removed: { by: "Sam" } });
    expect(screen.queryByRole("button", { name: "Appeal" })).toBeNull();
  });
});

describe("short posts", () => {
  afterEach(cleanup);
  const features = { ...TEMPLATES.shortPosts.features };
  const draw = (
    layout: "classic" | "forum" | "short-posts",
    post: FeedPost,
    on: typeof features = features,
    extra = {},
  ) =>
    render(
      <PlatformProvider platform={{ layout, features: on }}>
        <FeedPostView
          post={post}
          actions={{
            onLike: vi.fn(),
            onVote: vi.fn(),
            onFlag: vi.fn(),
            onReply: vi.fn(),
            ...extra,
          }}
        />
      </PlatformProvider>,
    );

  it.each(["classic", "forum", "short-posts"] as const)(
    "says who reposted it, and through whom, in %s",
    (layout) => {
      draw(layout, {
        ...POST,
        comments: [],
        repostedBy: { id: "r1", name: "Cleo", username: "cleo", isViewer: false, via: "Ann" },
      });
      expect(screen.getByTestId("reposted-by").textContent).toContain("Cleo reposted, via Ann");
    },
  );

  it.each(["classic", "forum", "short-posts"] as const)(
    "shows what's quoted, or says it can't, in %s",
    (layout) => {
      const original = { id: "o1", authorName: "Bob", body: "Quoted words" };
      draw(layout, { ...POST, comments: [], quote: { original } });
      expect(screen.getByTestId("quoted-post").textContent).toContain("Quoted words");
      cleanup();
      draw(layout, { ...POST, comments: [], quote: { original: null } });
      expect(screen.getByTestId("quoted-post").textContent).toContain("isn't available");
    },
  );

  it("passes a post along and quotes it, with counts", () => {
    const onRepost = vi.fn();
    const onQuote = vi.fn();
    const post = { ...POST, comments: [], repostCount: 4, quoteCount: 2 };
    draw("short-posts", post, features, { onRepost, onQuote });
    fireEvent.click(screen.getByRole("button", { name: "Repost" }));
    expect(screen.getByRole("button", { name: "Repost" }).textContent).toContain("4");
    expect(onRepost).toHaveBeenCalledWith("p1", true);
    // Quoting sits behind More, as on these platforms.
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: /Quote \(2\)/ }));
    expect(onQuote).toHaveBeenCalled();
  });

  it("has no buttons with the features off, and none on something removed", () => {
    draw("short-posts", { ...POST, comments: [] }, { ...features, reposts: false, quotes: false });
    expect(screen.queryByRole("button", { name: /Repost/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Quote/ })).toBeNull();
    cleanup();
    draw("short-posts", { ...POST, comments: [], removed: { by: "Sam" } });
    expect(screen.queryByRole("button", { name: /Repost/ })).toBeNull();
  });

  it("shows a badge the server sent", () => {
    draw("short-posts", { ...POST, comments: [], author: { ...author, badge: "Expert" } });
    expect(screen.getByTestId("author-badge").textContent).toBe("Expert");
  });
});

describe("short posts, part 2", () => {
  afterEach(cleanup);
  const features = { ...TEMPLATES.shortPosts.features, contextNotes: true };
  const draw = (
    layout: "classic" | "forum" | "short-posts",
    post: FeedPost,
    on: typeof features = features,
    extra = {},
  ) =>
    render(
      <PlatformProvider platform={{ layout, features: on }}>
        <FeedPostView
          post={post}
          actions={{
            onLike: vi.fn(),
            onVote: vi.fn(),
            onFlag: vi.fn(),
            onReply: vi.fn(),
            ...extra,
          }}
        />
      </PlatformProvider>,
    );
  const note = { body: "Context", helpful: 3, notHelpful: 1, rating: null };

  it.each(["classic", "forum", "short-posts"] as const)(
    "shows a note, an ad's label, and views, in %s",
    (layout) => {
      const onRateNote = vi.fn();
      draw(
        layout,
        { ...POST, comments: [], contextNote: note, ad: "Sponsored", viewCount: 1200 },
        features,
        { onRateNote },
      );
      expect(screen.getByTestId("context-note").textContent).toContain("Context");
      expect(screen.getByTestId("ad-label").textContent).toBe("Sponsored");
      expect(screen.getByTestId("view-count").textContent).toBe("1,200 views");
      fireEvent.click(screen.getByRole("button", { name: "Helpful (3)" }));
      expect(onRateNote).toHaveBeenCalledWith("p1", "helpful");
    },
  );

  it("takes back a rating when it's pressed again", () => {
    const onRateNote = vi.fn();
    draw(
      "short-posts",
      { ...POST, comments: [], contextNote: { ...note, rating: "helpful" } },
      features,
      {
        onRateNote,
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Helpful (3)" }));
    expect(onRateNote).toHaveBeenCalledWith("p1", null);
  });

  it("shows no note with the feature off", () => {
    draw(
      "short-posts",
      { ...POST, comments: [], contextNote: note },
      {
        ...features,
        contextNotes: false,
      },
    );
    expect(screen.queryByTestId("context-note")).toBeNull();
  });

  it("links hashtags and mentions, only where a page gives them somewhere to go", () => {
    const links = {
      renderTag: (tag: string, children: ReactNode) => <a href={`/tags/${tag}`}>{children}</a>,
      renderMention: (name: string, children: ReactNode) => <a href={`/u/${name}`}>{children}</a>,
    };
    const post = { ...POST, comments: [], body: "See #News from @ann" };
    render(
      <TextLinksContext.Provider value={links}>
        <PlatformProvider platform={{ layout: "short-posts", features }}>
          <FeedPostView post={post} />
        </PlatformProvider>
      </TextLinksContext.Provider>,
    );
    expect(screen.getByRole("link", { name: "#News" }).getAttribute("href")).toBe("/tags/news");
    expect(screen.getByRole("link", { name: "@ann" }).getAttribute("href")).toBe("/u/ann");
    cleanup();
    draw("short-posts", post);
    expect(screen.queryByRole("link", { name: "#News" })).toBeNull();
  });
});

describe("the photo layout", () => {
  afterEach(cleanup);
  const draw = (post: FeedPost) =>
    render(
      <PlatformProvider platform={{ layout: "photo", features: TEMPLATES.photo.features }}>
        <FeedPostView
          post={post}
          actions={{ onLike: vi.fn(), onVote: vi.fn(), onFlag: vi.fn(), onReply: vi.fn() }}
        />
      </PlatformProvider>,
    );

  it("says who liked it, and how many others", () => {
    draw({ ...POST, comments: [], likes: 108, likedBy: "Bob" });
    expect(screen.getByTestId("liked-by").textContent).toBe("Liked by Bob and 107 others");
  });

  it("names nobody if the study didn't, and has a like button as an icon", () => {
    draw({ ...POST, comments: [], likes: 3 });
    expect(screen.queryByTestId("liked-by")).toBeNull();
    expect(screen.getByRole("button", { name: "Like" })).toBeDefined();
  });
});

describe("places and tagging people", () => {
  afterEach(cleanup);
  const placed: FeedPost = {
    ...POST,
    comments: [],
    attachments: [{ type: "image", url: "https://example.com/a.jpg" }],
    place: "Ithaca, New York",
    tagged: [
      { username: "bob", name: "Bob" },
      { username: "cat", name: "Cat" },
    ],
  };
  const draw = (
    layout: "photo" | "classic",
    on: Partial<Record<FeatureKey, boolean>> = {},
    post = placed,
  ) =>
    render(
      <PlatformProvider platform={{ layout, features: { ...TEMPLATES[layout].features, ...on } }}>
        <TextLinksContext.Provider
          value={{
            renderTag: (_tag, children) => children,
            renderMention: (username, children) => <a href={`/u/${username}`}>{children}</a>,
            renderPlace: (place, children) => <a href={`/places/${place}`}>{children}</a>,
          }}
        >
          <FeedPostView
            post={post}
            actions={{ onLike: vi.fn(), onVote: vi.fn(), onFlag: vi.fn(), onReply: vi.fn() }}
          />
        </TextLinksContext.Provider>
      </PlatformProvider>,
    );

  it("shows the place under the name on a photo, and who's tagged when the icon's pressed", () => {
    draw("photo");
    expect(screen.getByRole("link", { name: "Ithaca, New York" }).getAttribute("href")).toBe(
      "/places/Ithaca, New York",
    );
    expect(screen.queryByTestId("photo-tags")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tagged: Bob, Cat" }));
    expect(screen.getByRole("link", { name: "Bob" }).getAttribute("href")).toBe("/u/bob");
    expect(screen.getByTestId("photo-tags").textContent).toBe("BobCat");
  });

  it("says it in words where a layout does", () => {
    draw("classic", { places: true, photoTags: true });
    expect(screen.getByTestId("tagged-line").textContent).toBe("with Bob and Cat");
    expect(screen.getByText(/· at/)).toBeTruthy();
  });

  it("shows neither with the features off", () => {
    draw("photo", { places: false, photoTags: false });
    expect(screen.queryByTestId("post-place")).toBeNull();
    expect(screen.queryByRole("button", { name: /Tagged/ })).toBeNull();
    cleanup();
    draw("classic", { places: false, photoTags: false });
    expect(screen.queryByTestId("tagged-line")).toBeNull();
    expect(screen.queryByTestId("post-place")).toBeNull();
  });
});

describe("muting a thread", () => {
  afterEach(cleanup);
  const draw = (on: boolean, onMuteThread = vi.fn(), post: FeedPost = { ...POST, comments: [] }) =>
    render(
      <PlatformProvider
        platform={{
          layout: "short-posts",
          features: { ...TEMPLATES.shortPosts.features, threadMuting: on },
        }}
      >
        <FeedPostView
          post={post}
          actions={{
            onLike: vi.fn(),
            onVote: vi.fn(),
            onFlag: vi.fn(),
            onReply: vi.fn(),
            onMuteThread,
          }}
        />
      </PlatformProvider>,
    );

  it("is in the More menu, and says when it's muted", () => {
    const onMuteThread = vi.fn();
    draw(true, onMuteThread);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "Mute thread" }));
    expect(onMuteThread).toHaveBeenCalledWith("p1", true);
    cleanup();
    draw(true, vi.fn(), { ...POST, comments: [], threadMuted: true });
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("button", { name: "Unmute thread" })).toBeTruthy();
  });

  it("isn't there with the feature off", () => {
    draw(false);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.queryByRole("button", { name: /Mute thread/ })).toBeNull();
  });
});

describe("a profile's header", () => {
  afterEach(cleanup);
  const draw = (layout: "short-posts" | "photo" | "classic", bannerUrl: string | null = null) =>
    render(
      <PlatformProvider platform={{ layout, features: TEMPLATES.shortPosts.features }}>
        <ProfileHeader
          username="ann"
          name="Ann Lee"
          pictureUrl={null}
          bannerUrl={bannerUrl}
          bio="Hello"
          location=""
          counts={{ posts: 3, followers: 1, following: 12 }}
          extras={null}
          actions={<button type="button">Follow</button>}
        />
      </PlatformProvider>,
    );

  it("has a banner in Short posts, with the study's picture if it gave one", () => {
    draw("short-posts", "https://example.com/wide.png");
    expect(screen.getByTestId("profile-banner").getAttribute("style")).toContain("wide.png");
    expect(screen.getByRole("heading", { name: "Ann Lee" })).toBeTruthy();
    expect(screen.getByTestId("follow-counts").textContent).toBe("3 posts1 follower12 following");
  });

  it("leads with the username in Photo, and has no banner", () => {
    draw("photo");
    expect(screen.getByRole("heading", { name: "ann" })).toBeTruthy();
    expect(screen.queryByTestId("profile-banner")).toBeNull();
  });

  it("is centered in Classic, without a count of posts", () => {
    draw("classic");
    expect(screen.getByRole("heading", { name: "Ann Lee" })).toBeTruthy();
    expect(screen.getByTestId("follow-counts").textContent).toBe("1 follower12 following");
  });
});

describe("a labeled post", () => {
  afterEach(cleanup);
  const LAYOUTS = ["classic", "forum", "short-posts", "photo"] as const;
  const draw = (
    layout: (typeof LAYOUTS)[number],
    post: FeedPost,
    on: Partial<Record<FeatureKey, boolean>> = {},
  ) => {
    const actions = {
      onLike: vi.fn(),
      onVote: vi.fn(),
      onFlag: vi.fn(),
      onReply: vi.fn(),
      onLabelShown: vi.fn(),
      onAppeal: vi.fn(),
    };
    render(
      <PlatformProvider
        platform={{ layout, features: { ...TEMPLATES.shortPosts.features, labels: true, ...on } }}
      >
        <FeedPostView post={post} actions={actions} />
      </PlatformProvider>,
    );
    return actions;
  };
  const spam = { text: "Spam", by: "Sam", hides: true };

  it.each(LAYOUTS)("is covered until someone presses Show, which is recorded, in %s", (layout) => {
    const actions = draw(layout, { ...POST, labels: [spam], comments: [] });
    expect(screen.getByTestId("label-cover").textContent).toContain("Spam");
    expect(screen.queryByText("A post")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(actions.onLabelShown).toHaveBeenCalledWith("p1", "Spam");
    expect(screen.getAllByText("A post").length).toBeGreaterThan(0);
    expect(screen.getByTestId("label-bar").textContent).toContain("Labeled by Sam");
  });

  it("sits above a post when it doesn't hide it, with its reason", () => {
    draw("short-posts", {
      ...POST,
      labels: [{ text: "Misleading", by: "Sam", hides: false, reason: "No source" }],
      comments: [],
    });
    expect(screen.queryByTestId("label-cover")).toBeNull();
    expect(screen.getByTestId("label-bar").textContent).toContain("Misleading");
    expect(screen.getByText("Reason: No source")).toBeTruthy();
    expect(screen.getByText("A post")).toBeTruthy();
  });

  it("covers a comment, and leaves the post alone", () => {
    draw("classic", {
      ...POST,
      comments: POST.comments.map((comment) => ({ ...comment, labels: [spam] })),
    });
    expect(screen.getByText("A post")).toBeTruthy();
    expect(screen.queryByText("A comment")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(screen.getByText("A comment")).toBeTruthy();
  });

  it("lets its author appeal", () => {
    const actions = draw("short-posts", {
      ...POST,
      author: { ...author, isViewer: true },
      labels: [{ text: "Spam", by: "Sam", hides: false, appeal: "open" }],
      comments: [],
    });
    fireEvent.click(screen.getByRole("button", { name: "Appeal" }));
    fireEvent.change(screen.getByLabelText("Why shouldn't this have this label?"), {
      target: { value: "It isn't" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send appeal" }));
    expect(actions.onAppeal).toHaveBeenCalledWith("p1", "It isn't");
  });

  it("can leave out who gave it, and ask a question, then offer the rules", () => {
    const flagged = {
      text: "Flagged as harassment",
      by: "",
      hides: false,
      ask: "Do you agree with this flag?",
    };
    const onLabelAnswered = vi.fn();
    const onOpenRules = vi.fn();
    render(
      <PlatformProvider
        platform={{
          layout: "classic",
          features: { ...TEMPLATES.shortPosts.features, labels: true },
        }}
      >
        <FeedPostView
          post={{ ...POST, labels: [flagged], comments: [] }}
          actions={{
            onLike: vi.fn(),
            onVote: vi.fn(),
            onFlag: vi.fn(),
            onReply: vi.fn(),
            onLabelAnswered,
            onOpenRules,
          }}
        />
      </PlatformProvider>,
    );
    expect(screen.getByTestId("label-bar").textContent).not.toContain("Labeled by");
    const question = screen.getByRole("group", { name: "Do you agree with this flag?" });
    fireEvent.click(within(question).getByRole("button", { name: "No" }));
    expect(onLabelAnswered).toHaveBeenCalledWith("p1", "Flagged as harassment", false);
    const offer = screen.getByRole("group", {
      name: "Would you like to review the community rules?",
    });
    fireEvent.click(within(offer).getByRole("button", { name: "Yes" }));
    expect(onOpenRules).toHaveBeenCalled();
    expect(screen.getByText("Thanks for your answer.")).toBeTruthy();
  });

  it("shows nothing when labels are off", () => {
    draw("short-posts", { ...POST, labels: [spam], comments: [] }, { labels: false });
    expect(screen.queryByTestId("label-cover")).toBeNull();
    expect(screen.getByText("A post")).toBeTruthy();
  });
});

describe("replying on a photo post's own page", () => {
  afterEach(cleanup);

  it("is a speech bubble like the buttons beside it, and still called Reply", () => {
    const onReply = vi.fn();
    const actions = { onLike: vi.fn(), onVote: vi.fn(), onFlag: vi.fn(), onReply };
    render(
      <PlatformProvider platform={{ layout: "photo", features: TEMPLATES.photo.features }}>
        <FeedPostView post={POST} detail actions={actions} />
      </PlatformProvider>,
    );

    const reply = screen.getByRole("button", { name: "Reply" });
    expect(reply.querySelector("svg")).toBeTruthy();
    expect(reply.querySelector(".sr-only")?.textContent).toBe("Reply");
    fireEvent.click(reply);
    expect(onReply).toHaveBeenCalled();
  });
});
