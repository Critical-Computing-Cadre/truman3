ALTER TABLE "worlds" ADD COLUMN "simulated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "worlds" ADD COLUMN "clock_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "worlds" ADD CONSTRAINT "worlds_clock" CHECK ("worlds"."simulated" = ("worlds"."clock_at" is not null));