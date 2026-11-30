-- A simulated world's members are all played from outside (ADR 116). The API never puts a person
-- in one: a join link can't name one, and an arrival is never placed in one. This is the same rule
-- kept by the database, so a mistake in the API later can't sit a real person beside models
-- playing participants. It runs with its owner's rights, so the API's login needs nothing new.
CREATE FUNCTION refuse_people_in_simulated_worlds() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM worlds WHERE id = NEW.world_id AND simulated) THEN
    RAISE EXCEPTION 'A simulated world takes no people.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER world_memberships_not_simulated BEFORE INSERT OR UPDATE OF world_id ON world_memberships
  FOR EACH ROW EXECUTE FUNCTION refuse_people_in_simulated_worlds();
