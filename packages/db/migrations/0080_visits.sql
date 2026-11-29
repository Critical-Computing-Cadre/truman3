CREATE TABLE "visits" (
	"world_id" uuid NOT NULL,
	"actor_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "visits_world_id_actor_id_number_pk" PRIMARY KEY("world_id","actor_id","number")
);
--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_world_id_worlds_id_fk" FOREIGN KEY ("world_id") REFERENCES "public"."worlds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_actor_id_actors_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."actors"("id") ON DELETE cascade ON UPDATE no action;