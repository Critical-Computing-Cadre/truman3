CREATE TABLE "vote_choices" (
	"vote_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"item_id" text NOT NULL,
	"choice_id" text NOT NULL,
	"chosen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vote_choices_vote_id_actor_id_item_id_pk" PRIMARY KEY("vote_id","actor_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "world_votes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"world_id" uuid NOT NULL,
	"title" text NOT NULL,
	"about" text,
	"items" jsonb NOT NULL,
	"only" text[],
	"needed" integer,
	"closes_at" timestamp with time zone NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "seats" ADD COLUMN "document" jsonb;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "motions" jsonb;--> statement-breakpoint
ALTER TABLE "vote_choices" ADD CONSTRAINT "vote_choices_vote_id_world_votes_id_fk" FOREIGN KEY ("vote_id") REFERENCES "public"."world_votes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vote_choices" ADD CONSTRAINT "vote_choices_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "world_votes" ADD CONSTRAINT "world_votes_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "world_votes_world" ON "world_votes" USING btree ("world_id");