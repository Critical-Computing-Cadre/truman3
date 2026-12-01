CREATE TABLE "watched_scripts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"study_version_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"actor_id" uuid NOT NULL,
	"title" text,
	"body" text NOT NULL,
	"on_content_id" uuid
);
--> statement-breakpoint
ALTER TABLE "watched_scripts" ADD CONSTRAINT "watched_scripts_study_version_id_study_versions_id_fk" FOREIGN KEY ("study_version_id") REFERENCES "public"."study_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watched_scripts" ADD CONSTRAINT "watched_scripts_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watched_scripts" ADD CONSTRAINT "watched_scripts_on_content_id_content_id_fk" FOREIGN KEY ("on_content_id") REFERENCES "public"."content"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "watched_scripts_ref" ON "watched_scripts" USING btree ("study_version_id","ref");--> statement-breakpoint
-- A study's watched items are part of its version, so they freeze with it, like its removals.
CREATE TRIGGER watched_scripts_frozen BEFORE INSERT OR UPDATE OR DELETE ON watched_scripts
  FOR EACH ROW EXECUTE FUNCTION forbid_frozen_definition_change();
