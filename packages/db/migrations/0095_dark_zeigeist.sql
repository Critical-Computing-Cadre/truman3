CREATE TABLE "site_setting_choices" (
	"participant_id" uuid NOT NULL,
	"page" text NOT NULL,
	"setting" text NOT NULL,
	"value" jsonb NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_setting_choices_participant_id_page_setting_pk" PRIMARY KEY("participant_id","page","setting")
);
--> statement-breakpoint
ALTER TABLE "site_setting_choices" ADD CONSTRAINT "site_setting_choices_participant_id_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."participants"("id") ON DELETE cascade ON UPDATE no action;