ALTER TABLE "notifications" DROP CONSTRAINT "notifications_type";--> statement-breakpoint
ALTER TABLE "content" ADD COLUMN "removed_offset_ms" bigint;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "amount_ms" bigint;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type" CHECK ("notifications"."type" in ('read', 'like', 'reply', 'up', 'down', 'remove', 'warn', 'label', 'answer', 'ban', 'hold', 'approve', 'uphold', 'restore', 'repost', 'follow', 'tag', 'timeout', 'pin', 'slow'));