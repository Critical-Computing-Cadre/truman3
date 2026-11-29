CREATE TABLE "seats" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"world_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"owner_actor_id" uuid,
	"paused_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"made_by_grant_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "seats_actor_id_unique" UNIQUE("actor_id"),
	CONSTRAINT "seats_kind" CHECK ("seats"."kind" in ('resident', 'stand-in'))
);
--> statement-breakpoint
ALTER TABLE "actors" DROP CONSTRAINT "actors_driver";--> statement-breakpoint
ALTER TABLE "events" DROP CONSTRAINT "events_source";--> statement-breakpoint
ALTER TABLE "seats" ADD CONSTRAINT "seats_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seats" ADD CONSTRAINT "seats_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seats" ADD CONSTRAINT "seats_owner_actor_id_actors_id_fk" FOREIGN KEY ("owner_actor_id") REFERENCES "public"."actors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "seats" ADD CONSTRAINT "seats_made_by_grant_id_commons_grants_id_fk" FOREIGN KEY ("made_by_grant_id") REFERENCES "public"."commons_grants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "seats_world" ON "seats" USING btree ("world_id");--> statement-breakpoint
ALTER TABLE "actors" ADD CONSTRAINT "actors_driver" CHECK ("actors"."driver" in ('scripted', 'llm', 'human', 'withdrawn', 'outside'));--> statement-breakpoint
-- Every existing row passed the narrower rule this replaces. Replacing it locks the events table
-- while its rows are checked, and migrations run together in one transaction, so on a Truman with
-- a very large events table, run this at a quiet time.
ALTER TABLE "events" ADD CONSTRAINT "events_source" CHECK ("events"."source" in ('participant', 'script', 'llm', 'researcher', 'system', 'outside')) NOT VALID;--> statement-breakpoint
ALTER TABLE "events" VALIDATE CONSTRAINT "events_source";