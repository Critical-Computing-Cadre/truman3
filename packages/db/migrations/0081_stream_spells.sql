CREATE TABLE "stream_spells" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"world_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"content_id" uuid NOT NULL,
	"visit" integer NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"joined_seconds_in" integer NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"last_seconds_in" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "stream_spells" ADD CONSTRAINT "stream_spells_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_spells" ADD CONSTRAINT "stream_spells_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stream_spells" ADD CONSTRAINT "stream_spells_content_id_content_id_fk" FOREIGN KEY ("content_id") REFERENCES "public"."content"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stream_spells_actor" ON "stream_spells" USING btree ("world_id","actor_id","last_seen_at");