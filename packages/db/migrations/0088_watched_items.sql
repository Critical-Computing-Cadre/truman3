CREATE TABLE "watched_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"world_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"source" text NOT NULL,
	"actor_id" uuid NOT NULL,
	"title" text,
	"body" text NOT NULL,
	"parent_content_id" uuid,
	"at" timestamp with time zone NOT NULL,
	"content_id" uuid,
	"skipped" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "watched_items_source" CHECK ("watched_items"."source" in ('placed', 'script'))
);
--> statement-breakpoint
ALTER TABLE "watched_items" ADD CONSTRAINT "watched_items_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watched_items" ADD CONSTRAINT "watched_items_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watched_items" ADD CONSTRAINT "watched_items_parent_content_id_content_id_fk" FOREIGN KEY ("parent_content_id") REFERENCES "public"."content"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watched_items" ADD CONSTRAINT "watched_items_content_id_content_id_fk" FOREIGN KEY ("content_id") REFERENCES "public"."content"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "watched_items_ref" ON "watched_items" USING btree ("world_id","ref");--> statement-breakpoint
CREATE INDEX "watched_items_due" ON "watched_items" USING btree ("world_id","at") WHERE "watched_items"."content_id" is null and "watched_items"."skipped" is null;