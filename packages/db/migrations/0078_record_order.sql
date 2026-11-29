ALTER TABLE "events" ADD COLUMN "record_seq" bigint;--> statement-breakpoint
CREATE INDEX "events_world_record" ON "events" USING btree ("world_id","record_seq") WHERE "events"."record_seq" is not null;--> statement-breakpoint
-- Numbers each event in a world made on request as it's saved (ADR 111). The lock is held until the
-- transaction ends, so within one world the numbers are in the order the events became visible,
-- and reading "everything after number N" never skips one that was saved late. Events in other
-- worlds take no lock and get no number. It runs with its owner's rights, so the API's login
-- needs nothing new.
--
-- It takes the world's row (FOR KEY SHARE, as the foreign key check would a moment later) before
-- the lock. Joining a world holds that row and then records an event, so taking them in the same
-- order here is what keeps someone acting and someone arriving from deadlocking.
CREATE SEQUENCE "events_record_seq";
--> statement-breakpoint
CREATE FUNCTION number_event_for_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM 1 FROM worlds WHERE id = NEW.world_id AND size IS NOT NULL FOR KEY SHARE;
  IF FOUND THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.world_id::text, 0));
    NEW.record_seq := nextval('events_record_seq');
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER events_number_for_record BEFORE INSERT ON events
  FOR EACH ROW EXECUTE FUNCTION number_event_for_record();
