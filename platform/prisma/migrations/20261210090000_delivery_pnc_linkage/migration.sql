-- Delivery record, newborn linkage and postnatal contacts (MWEIN_HMIS §5 linkage, §6). Additive.
ALTER TABLE "PregnancyEpisode"
  ADD COLUMN "deliveryMode" TEXT,
  ADD COLUMN "deliveryPlace" TEXT,
  ADD COLUMN "liveBirths" INTEGER,
  ADD COLUMN "stillbirths" INTEGER;

-- Delivery details are present exactly when the outcome is DELIVERED. NOT VALID: pregnancies
-- closed before this release are final and cannot be back-filled; every new closure is checked.
ALTER TABLE "PregnancyEpisode" ADD CONSTRAINT "PregnancyEpisode_delivery_check" CHECK (
  ("outcome" = 'DELIVERED'
    AND "deliveryMode" IS NOT NULL AND "deliveryPlace" IS NOT NULL AND "liveBirths" IS NOT NULL AND "stillbirths" IS NOT NULL
    AND "deliveryMode" IN ('SPONTANEOUS_VAGINAL', 'ASSISTED_VAGINAL', 'CAESAREAN', 'NOT_KNOWN')
    AND "deliveryPlace" IN ('THIS_FACILITY', 'OTHER_HEALTH_FACILITY', 'HOME', 'BEFORE_ARRIVAL')
    AND "liveBirths" >= 0 AND "stillbirths" >= 0 AND "liveBirths" + "stillbirths" >= 1
    AND "liveBirths" <= 10 AND "stillbirths" <= 10
    AND "outcomeDate" IS NOT NULL)
  OR ("outcome" IS DISTINCT FROM 'DELIVERED'
    AND "deliveryMode" IS NULL AND "deliveryPlace" IS NULL AND "liveBirths" IS NULL AND "stillbirths" IS NULL)
) NOT VALID;

CREATE TABLE "PregnancyNewborn" (
    "id" UUID NOT NULL,
    "episodeId" UUID NOT NULL,
    "newbornPatientId" UUID NOT NULL,
    "linkedById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PregnancyNewborn_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PregnancyNewborn_newbornPatientId_key" ON "PregnancyNewborn"("newbornPatientId");
CREATE INDEX "PregnancyNewborn_episodeId_idx" ON "PregnancyNewborn"("episodeId");
ALTER TABLE "PregnancyNewborn" ADD CONSTRAINT "PregnancyNewborn_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "PregnancyEpisode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PregnancyNewborn" ADD CONSTRAINT "PregnancyNewborn_newbornPatientId_fkey" FOREIGN KEY ("newbornPatientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PregnancyNewborn" ADD CONSTRAINT "PregnancyNewborn_linkedById_fkey" FOREIGN KEY ("linkedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PncContact" (
    "id" UUID NOT NULL,
    "episodeId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PncContact_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PncContact_visitId_key" ON "PncContact"("visitId");
CREATE INDEX "PncContact_episodeId_idx" ON "PncContact"("episodeId");
ALTER TABLE "PncContact" ADD CONSTRAINT "PncContact_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "PregnancyEpisode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PncContact" ADD CONSTRAINT "PncContact_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PncContact" ADD CONSTRAINT "PncContact_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A newborn link must name a live birth of a delivered pregnancy in the same facility, never
-- the mother herself, and never more babies than live births. The delivery row is locked so
-- two concurrent links cannot both take the last place.
CREATE FUNCTION "PregnancyNewborn_check_link"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  delivery RECORD;
  linked INTEGER;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Newborn links cannot be changed or deleted' USING ERRCODE = 'P0001';
  END IF;
  SELECT e."facilityId", e."patientId", e."outcome", e."liveBirths" INTO delivery
    FROM "PregnancyEpisode" e WHERE e."id" = NEW."episodeId" FOR UPDATE;
  IF delivery."outcome" IS DISTINCT FROM 'DELIVERED' THEN
    RAISE EXCEPTION 'Only a delivered pregnancy can have newborns linked' USING ERRCODE = 'P0001';
  END IF;
  IF NEW."newbornPatientId" = delivery."patientId" THEN
    RAISE EXCEPTION 'A mother cannot be linked as her own newborn' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Patient" p WHERE p."id" = NEW."newbornPatientId" AND p."facilityId" = delivery."facilityId") THEN
    RAISE EXCEPTION 'The newborn must be registered in the same facility' USING ERRCODE = 'P0001';
  END IF;
  SELECT count(*) INTO linked FROM "PregnancyNewborn" n WHERE n."episodeId" = NEW."episodeId";
  IF linked >= delivery."liveBirths" THEN
    RAISE EXCEPTION 'Every live birth of this delivery is already linked' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PregnancyNewborn_check_link" BEFORE INSERT OR UPDATE OR DELETE ON "PregnancyNewborn"
  FOR EACH ROW EXECUTE FUNCTION "PregnancyNewborn_check_link"();

-- A postnatal contact belongs to the delivery's mother or one of its linked babies, and the
-- visit must be that patient's own.
CREATE FUNCTION "PncContact_check_link"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Postnatal contacts cannot be changed or deleted' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "PregnancyEpisode" e WHERE e."id" = NEW."episodeId" AND e."outcome" = 'DELIVERED'
      AND (e."patientId" = NEW."patientId" OR EXISTS (SELECT 1 FROM "PregnancyNewborn" n WHERE n."episodeId" = e."id" AND n."newbornPatientId" = NEW."patientId"))) THEN
    RAISE EXCEPTION 'A postnatal contact must be the mother or a linked newborn of a delivered pregnancy' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Visit" v WHERE v."id" = NEW."visitId" AND v."patientId" = NEW."patientId") THEN
    RAISE EXCEPTION 'A postnatal contact must be the patient''s own visit' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PncContact_check_link" BEFORE INSERT OR UPDATE OR DELETE ON "PncContact"
  FOR EACH ROW EXECUTE FUNCTION "PncContact_check_link"();
