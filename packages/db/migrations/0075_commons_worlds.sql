CREATE TABLE "commons_grants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"study_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "commons_grants_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "join_links" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"study_id" uuid NOT NULL,
	"fill" text NOT NULL,
	"world_ids" uuid[] NOT NULL,
	"made_by_grant_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "join_links_code_unique" UNIQUE("code"),
	CONSTRAINT "join_links_fill" CHECK ("join_links"."fill" in ('balanced', 'in-order'))
);
--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "size" integer;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "opens_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "arrivals_close_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "closes_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "values" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "made_by_grant_id" uuid;--> statement-breakpoint
ALTER TABLE "commons_grants" ADD CONSTRAINT "commons_grants_study_id_studies_id_fk" FOREIGN KEY ("study_id") REFERENCES "public"."studies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commons_grants" ADD CONSTRAINT "commons_grants_created_by_researchers_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."researchers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "join_links" ADD CONSTRAINT "join_links_study_id_studies_id_fk" FOREIGN KEY ("study_id") REFERENCES "public"."studies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "join_links" ADD CONSTRAINT "join_links_made_by_grant_id_commons_grants_id_fk" FOREIGN KEY ("made_by_grant_id") REFERENCES "public"."commons_grants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commons_grants_study" ON "commons_grants" USING btree ("study_id");--> statement-breakpoint
ALTER TABLE "worlds" ADD CONSTRAINT "worlds_made_by_grant_id_commons_grants_id_fk" FOREIGN KEY ("made_by_grant_id") REFERENCES "public"."commons_grants"("id") ON DELETE set null ON UPDATE no action;