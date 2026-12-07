-- Record a delivery for a mother with no ANC pregnancy at this facility (MWEIN_HMIS §6). Additive.
-- Such a delivery is a pregnancy episode created already closed as DELIVERED, with source
-- DELIVERY_RECORD and no pregnancy dating or obstetric history.
ALTER TABLE "PregnancyEpisode" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'ANC';
ALTER TABLE "PregnancyEpisode"
  ALTER COLUMN "estimatedDeliveryDate" DROP NOT NULL,
  ALTER COLUMN "gravida" DROP NOT NULL,
  ALTER COLUMN "para" DROP NOT NULL;

-- ANC episodes keep their dating and history; delivery records are closed deliveries without them.
-- Written with explicit IS [NOT] NULL tests: a NULL inside IN (...) would make the check pass.
ALTER TABLE "PregnancyEpisode" ADD CONSTRAINT "PregnancyEpisode_source_check" CHECK (
  ("source" = 'ANC'
    AND "estimatedDeliveryDate" IS NOT NULL AND "gravida" IS NOT NULL AND "para" IS NOT NULL)
  OR ("source" = 'DELIVERY_RECORD'
    AND "status" = 'CLOSED' AND "outcome" IS NOT NULL AND "outcome" = 'DELIVERED'
    AND "estimatedDeliveryDate" IS NULL AND "lastMenstrualPeriod" IS NULL AND "datingMethod" IS NULL
    AND "gravida" IS NULL AND "para" IS NULL)
);

-- One delivery per mother per date, however it was recorded.
CREATE UNIQUE INDEX "PregnancyEpisode_one_delivery_per_day_key" ON "PregnancyEpisode"("patientId", "outcomeDate")
  WHERE "outcome" = 'DELIVERED';

-- ANC contacts belong only to ANC episodes.
CREATE FUNCTION "AncContact_check_episode"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "PregnancyEpisode" e WHERE e."id" = NEW."episodeId" AND e."source" = 'ANC') THEN
    RAISE EXCEPTION 'ANC contacts can only belong to an ANC pregnancy' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "AncContact_check_episode" BEFORE INSERT ON "AncContact"
  FOR EACH ROW EXECUTE FUNCTION "AncContact_check_episode"();
