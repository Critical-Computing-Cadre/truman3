import type { FeedComment } from "@truman3/core";
import { type ReactNode, useState } from "react";
import { Avatar } from "../Avatar.tsx";
import { CommentReplyButton, ReplyButton, replyIndent } from "../features/comments.tsx";
import { ContextNoteBox } from "../features/context-notes.tsx";
import { CrosspostButton, CrosspostOriginal } from "../features/crossposting.tsx";
import {
  CommentFlagButton,
  FlaggedComment,
  FlaggedPostCover,
  PostFlagButton,
} from "../features/flagging.tsx";
import { AuthorFlair, PostFlair } from "../features/flair.tsx";
import { PostPhotos } from "../features/galleries.tsx";
import { KarmaBadge } from "../features/karma.tsx";
import { useLabels } from "../features/labels.tsx";
import { CommentLikeButton, PostLikeButton } from "../features/likes.tsx";
import { useMoreMenu } from "../features/more-menu.tsx";
import { WhoAndWhere } from "../features/places-tags.tsx";
import { PostPoll } from "../features/polls.tsx";
import {
  HideButton,
  MuteThreadButton,
  PostBadges,
  PostLink,
  SaveButton,
  ShareButton,
  TagCover,
} from "../features/post-extras.tsx";
import { CommentsLink } from "../features/post-pages.tsx";
import { PostText } from "../features/post-text.tsx";
import { RemovedNote } from "../features/removal.tsx";
import { QuoteButton, QuotedPost, RepostButton, RepostedBy } from "../features/reposts.tsx";
import { ModeratorTag, SpaceChip } from "../features/spaces.tsx";
import { PostTitle } from "../features/titles.tsx";
import { VoteButtons } from "../features/votes.tsx";
import type { FeedPostViewProps } from "../post-props.ts";
import { shortTime } from "../time.ts";

/** A rounded button in the row under a post. It disappears if the feature inside it is off. */
const PILL =
  "flex items-center gap-1 rounded-full bg-stone-100 px-3 py-1 text-sm font-medium text-stone-700 empty:hidden [&_button]:py-0.5";

/**
 * The comments hidden because one above them is folded for its score and not yet shown (ADR 119):
 * the replies under it, down to the next comment at its depth or shallower, as on Reddit.
 */
export function hiddenUnderFolds(
  comments: readonly FeedComment[],
  shown: ReadonlySet<string>,
): Set<string> {
  const hidden = new Set<string>();
  let foldedAt: number | null = null;
  for (const comment of comments) {
    if (foldedAt !== null && comment.depth > foldedAt) {
      hidden.add(comment.id);
      continue;
    }
    foldedAt = comment.folded && !shown.has(comment.id) ? comment.depth : null;
  }
  return hidden;
}

function ForumComment({
  comment,
  folded = false,
  onShow,
  actions,
  renderAuthor,
  renderNote,
  renderBody,
}: {
  comment: FeedComment;
  /** Folded for its score, and not yet shown. */
  folded?: boolean;
  onShow?: () => void;
} & Pick<FeedPostViewProps, "actions" | "renderAuthor" | "renderNote" | "renderBody">) {
  const author = (className: string, children: ReactNode) =>
    renderAuthor ? (
      renderAuthor(comment.author, className, children)
    ) : (
      <span className={className}>{children}</span>
    );

  const labels = useLabels(comment, actions, Boolean(renderBody));
  if (comment.flagged) {
    return <FlaggedComment comment={comment} actions={actions} />;
  }
  const byline = (
    <>
      {author(
        "shrink-0",
        <Avatar seed={comment.author.username} url={comment.author.pictureUrl} size="h-6 w-6" />,
      )}
      {author("font-semibold text-stone-800", comment.author.name)}
      <ModeratorTag author={comment.author} />
      <AuthorFlair author={comment.author} />
      <KarmaBadge author={comment.author} />
      <span>· {shortTime(comment.at)}</span>
    </>
  );
  if (folded) {
    return (
      <li
        id={`comment-${comment.id}`}
        style={replyIndent(comment.depth)}
        className={comment.depth > 0 ? "border-l-2 border-stone-200 pl-3" : ""}
      >
        <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-stone-500">
          {byline}
          <span className="italic">Comment hidden for its score.</span>
          <button
            type="button"
            onClick={onShow}
            className="font-medium text-stone-700 underline-offset-2 hover:underline"
          >
            Show
          </button>
        </p>
      </li>
    );
  }

  return (
    <li
      id={`comment-${comment.id}`}
      style={replyIndent(comment.depth)}
      className={comment.depth > 0 ? "border-l-2 border-stone-200 pl-3" : ""}
    >
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-stone-500">{byline}</p>
      {!labels.covered && (
        <div className="mt-1 text-sm break-words whitespace-pre-wrap">
          {renderBody ? renderBody(comment.id, comment.body) : <PostText text={comment.body} />}
        </div>
      )}
      <RemovedNote item={comment} actions={actions} className="mt-1" />
      {labels.bar && <div className="mt-1">{labels.bar}</div>}
      <p className="mt-1 flex flex-wrap items-center gap-3 text-xs font-medium text-stone-500">
        <VoteButtons item={comment} actions={actions} />
        <CommentLikeButton comment={comment} actions={actions} />
        <CommentReplyButton comment={comment} actions={actions} />
        <CommentFlagButton comment={comment} actions={actions} />
      </p>
      {renderNote?.(comment.id)}
    </li>
  );
}

/**
 * A forum's post, as a card: community and author, then a title, what it says, and a row of rounded
 * buttons. In a list its text is cut short. It only arranges things, and what each piece does and
 * whether it appears belongs to its feature.
 */
export function ForumPost({
  post,
  actions,
  rootRef,
  renderAuthor,
  belowComments,
  renderNote,
  renderBody,
  renderTitle,
  renderPostLink,
  renderSpace,
  wrapImage,
  detail = false,
}: FeedPostViewProps) {
  const image = post.attachments.length > 0 ? <PostPhotos post={post} /> : null;
  const labels = useLabels(post, actions, Boolean(renderBody));
  // Folded comments someone has shown. A researcher editing sees everything.
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const folding = !renderBody;
  const hidden = folding ? hiddenUnderFolds(post.comments, shown) : new Set<string>();
  const more = useMoreMenu(
    ["flagging", "saving", "hiding", "threadMuting", "sharing", "crossposting", "quotes"],
    PILL,
  );
  const lessUsed = (
    <>
      <div className={PILL}>
        <PostFlagButton post={post} {...(actions ? { actions } : {})} />
      </div>
      <div className={PILL}>
        <SaveButton post={post} actions={actions} />
      </div>
      <div className={PILL}>
        <HideButton post={post} actions={actions} />
        <MuteThreadButton post={post} actions={actions} />
      </div>
      <div className={PILL}>
        <ShareButton post={post} actions={actions} look="both" />
      </div>
      <div className={PILL}>
        <CrosspostButton post={post} actions={actions} />
      </div>
      <div className={PILL}>
        <QuoteButton post={post} actions={actions} />
      </div>
    </>
  );
  const author = (className: string, children: ReactNode) =>
    renderAuthor ? (
      renderAuthor(post.author, className, children)
    ) : (
      <span className={className}>{children}</span>
    );

  return (
    <article
      ref={rootRef}
      aria-label={post.title ?? `Post by ${post.author.name}`}
      className="overflow-hidden border-b border-stone-200 bg-white hover:border-stone-300 sm:rounded-xl sm:border"
    >
      <RepostedBy post={post} />
      <div className="relative">
        <FlaggedPostCover post={post} {...(actions ? { actions } : {})} />
        <header className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-4 pt-3 text-xs text-stone-500">
          <SpaceChip post={post} renderSpace={renderSpace} />
          <span className="flex min-w-0 items-center gap-1">
            {author(
              "font-medium text-stone-600 underline-offset-2 hover:underline",
              post.author.name,
            )}
            <ModeratorTag author={post.author} />
            <AuthorFlair author={post.author} />
            <KarmaBadge author={post.author} />
          </span>
          <time dateTime={post.at}>· {shortTime(post.at)}</time>
          <PostBadges post={post} className="ml-auto" />
        </header>
        <WhoAndWhere post={post} className="px-4 pt-1 text-xs text-stone-500" />
        <PostTitle
          post={post}
          className="px-4 pt-1.5 text-lg leading-snug font-semibold"
          {...(renderTitle ? { renderTitle } : {})}
          {...(renderPostLink && !detail ? { renderPostLink } : {})}
        />
        <PostFlair post={post} className="px-4 pt-1" />
        <RemovedNote item={post} actions={actions} className="mx-4 mt-2" />
        {labels.bar && <div className="mx-4 mt-2">{labels.bar}</div>}
        {!labels.covered && (
          <TagCover post={post} actions={actions} editing={Boolean(renderBody)}>
            {renderBody ? (
              <div className="px-4 pt-1.5 text-sm">{renderBody(post.id, post.body)}</div>
            ) : (
              post.body && (
                <p
                  className={`px-4 pt-1.5 text-sm break-words whitespace-pre-wrap text-stone-700 ${detail ? "" : "line-clamp-4"}`}
                >
                  <PostText text={post.body} />
                </p>
              )
            )}
            <PostLink post={post} actions={actions} />
            <PostPoll post={post} actions={actions} />
            <ContextNoteBox post={post} actions={actions} />
            <CrosspostOriginal
              post={post}
              {...(renderPostLink ? { renderPostLink } : {})}
              {...(renderSpace ? { renderSpace } : {})}
            />
            <QuotedPost post={post} {...(renderPostLink ? { renderPostLink } : {})} />
            <div className="mx-4 mt-2.5 overflow-hidden rounded-xl empty:hidden">
              {wrapImage ? wrapImage(image) : image}
            </div>
          </TagCover>
        )}
        {renderNote && <div className="px-4 pt-1 empty:hidden">{renderNote(post.id)}</div>}
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5">
          <div
            className={`${PILL} ${post.vote === "up" ? "!bg-vote-up/12" : post.vote === "down" ? "!bg-vote-down/12" : ""}`}
          >
            <VoteButtons item={post} actions={actions} />
          </div>
          <div className={PILL}>
            <PostLikeButton post={post} {...(actions ? { actions } : {})} />
          </div>
          <div className={PILL}>
            <RepostButton post={post} actions={actions} />
          </div>
          {detail ? (
            <div className={PILL}>
              <ReplyButton actions={actions} post={post} />
            </div>
          ) : (
            <CommentsLink
              post={post}
              className={PILL}
              look="icon"
              {...(renderPostLink ? { renderPostLink } : {})}
            />
          )}
          {more.collapsed ? more.toggle : lessUsed}
        </div>
        {more.open && (
          <div {...more.panelProps} className="flex flex-wrap items-center gap-2 px-4 pb-2.5">
            {lessUsed}
          </div>
        )}
      </div>

      {(post.comments.length > 0 || belowComments) && (
        <div className="space-y-4 border-t border-stone-200 p-4">
          {belowComments}
          {post.comments.length > 0 && (
            <ul className="space-y-4">
              {post.comments
                .filter(({ id }) => !hidden.has(id))
                .map((comment) => (
                  <ForumComment
                    key={comment.id}
                    comment={comment}
                    folded={folding && Boolean(comment.folded) && !shown.has(comment.id)}
                    onShow={() => {
                      setShown((before) => new Set([...before, comment.id]));
                      actions?.onUnfold?.(comment.id);
                    }}
                    {...(actions ? { actions } : {})}
                    {...(renderAuthor ? { renderAuthor } : {})}
                    {...(renderNote ? { renderNote } : {})}
                    {...(renderBody ? { renderBody } : {})}
                  />
                ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}
