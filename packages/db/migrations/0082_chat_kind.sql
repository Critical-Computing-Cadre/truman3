ALTER TABLE "content" DROP CONSTRAINT "content_comment_has_parent";--> statement-breakpoint
ALTER TABLE "content" DROP CONSTRAINT "content_kind";--> statement-breakpoint
ALTER TABLE "draft_items" DROP CONSTRAINT "draft_items_kind";--> statement-breakpoint
ALTER TABLE "content" ADD CONSTRAINT "content_has_parent" CHECK (("content"."kind" in ('comment', 'chat')) = ("content"."parent_id" is not null));--> statement-breakpoint
ALTER TABLE "content" ADD CONSTRAINT "content_kind" CHECK ("content"."kind" in ('post', 'comment', 'story', 'message', 'chat'));--> statement-breakpoint
ALTER TABLE "draft_items" ADD CONSTRAINT "draft_items_kind" CHECK ("draft_items"."kind" in ('actor', 'post', 'comment', 'reaction', 'removal', 'label', 'flagAnswer', 'ban', 'reportAnswer', 'autoRule', 'appealAnswer', 'contextNote', 'chat', 'story', 'setting', 'space'));