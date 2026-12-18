-- Child Welfare and Immunization clinic (MWEIN_HMIS §7). Additive. See ROLLBACK.md.

-- The CWC clinic gets its check-in name and consultation tariff code (fixed fee at check-in, the
-- owner's choice 2026-12-18). No price was given, so no catalogue item is created and the clinic
-- stays closed: an administrator adds the price in Services & pricing and then opens the clinic
-- in the registry, which refuses to open it without an active KES tariff.
UPDATE "ClinicService"
SET "checkInName" = 'Child Welfare', "tariffCode" = 'CONSULT-CWC', "consultationRule" = 'AT_CHECK_IN', "active" = false
WHERE "code" = 'CWC' AND "checkInName" IS NULL;

-- A vaccine dose: given here (at a visit, with its batch and expiry) or copied from the child's
-- health booklet (given elsewhere). A wrong entry is marked entered in error, never deleted.
CREATE TABLE "ImmunizationDose" (
  "id" UUID NOT NULL,
  "facilityId" UUID NOT NULL,
  "patientId" UUID NOT NULL,
  "visitId" UUID,
  "scheduleItemId" UUID,
  "vaccineCode" TEXT NOT NULL,
  "vaccineName" TEXT NOT NULL,
  "doseNumber" INTEGER NOT NULL,
  "givenOn" DATE NOT NULL,
  "givenHere" BOOLEAN NOT NULL,
  "batchNumber" TEXT,
  "batchExpiry" DATE,
  "site" TEXT,
  "route" TEXT,
  "givenElsewhereAt" TEXT,
  "recordedById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "enteredInErrorAt" TIMESTAMP(3),
  "enteredInErrorById" UUID,
  "errorReason" TEXT,
  CONSTRAINT "ImmunizationDose_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ImmunizationDose_dose_check" CHECK ("doseNumber" >= 0 AND "doseNumber" <= 20 AND length(btrim("vaccineCode")) > 0 AND length(btrim("vaccineName")) > 0),
  -- Explicit IS [NOT] NULL tests: a NULL inside a comparison would let the check pass.
  CONSTRAINT "ImmunizationDose_given_here_check" CHECK (
    ("givenHere" AND "visitId" IS NOT NULL AND "batchNumber" IS NOT NULL AND length(btrim("batchNumber")) > 0
      AND "batchExpiry" IS NOT NULL AND "batchExpiry" >= "givenOn" AND "givenElsewhereAt" IS NULL)
    OR (NOT "givenHere")
  ),
  CONSTRAINT "ImmunizationDose_error_check" CHECK (
    ("enteredInErrorAt" IS NULL AND "enteredInErrorById" IS NULL AND "errorReason" IS NULL)
    OR ("enteredInErrorAt" IS NOT NULL AND "enteredInErrorById" IS NOT NULL AND "errorReason" IS NOT NULL AND length(btrim("errorReason")) >= 5)
  )
);
CREATE UNIQUE INDEX "ImmunizationDose_one_dose_key" ON "ImmunizationDose"("patientId", "vaccineCode", "doseNumber") WHERE "enteredInErrorAt" IS NULL;
CREATE INDEX "ImmunizationDose_patientId_idx" ON "ImmunizationDose"("patientId");
CREATE INDEX "ImmunizationDose_facilityId_givenOn_idx" ON "ImmunizationDose"("facilityId", "givenOn");
ALTER TABLE "ImmunizationDose" ADD CONSTRAINT "ImmunizationDose_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ImmunizationDose" ADD CONSTRAINT "ImmunizationDose_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ImmunizationDose" ADD CONSTRAINT "ImmunizationDose_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ImmunizationDose" ADD CONSTRAINT "ImmunizationDose_scheduleItemId_fkey" FOREIGN KEY ("scheduleItemId") REFERENCES "CareScheduleItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ImmunizationDose" ADD CONSTRAINT "ImmunizationDose_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ImmunizationDose" ADD CONSTRAINT "ImmunizationDose_enteredInErrorById_fkey" FOREIGN KEY ("enteredInErrorById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A dose belongs to the visit's patient and facility, and is never given before birth.
CREATE FUNCTION "ImmunizationDose_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE born DATE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'An immunization dose cannot be deleted; mark it entered in error' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD."enteredInErrorAt" IS NOT NULL OR NEW."enteredInErrorAt" IS NULL
       OR (to_jsonb(NEW) - 'enteredInErrorAt' - 'enteredInErrorById' - 'errorReason') <> (to_jsonb(OLD) - 'enteredInErrorAt' - 'enteredInErrorById' - 'errorReason') THEN
      RAISE EXCEPTION 'An immunization dose can only be marked entered in error, once' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."visitId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "Visit" v WHERE v."id" = NEW."visitId" AND v."patientId" = NEW."patientId" AND v."facilityId" = NEW."facilityId"
  ) THEN
    RAISE EXCEPTION 'The dose''s visit belongs to another patient or facility' USING ERRCODE = 'P0001';
  END IF;
  SELECT "dateOfBirth" INTO born FROM "Patient" WHERE "id" = NEW."patientId";
  IF born IS NOT NULL AND NEW."givenOn" < born THEN
    RAISE EXCEPTION 'A dose cannot be dated before the date of birth' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ImmunizationDose_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ImmunizationDose"
  FOR EACH ROW EXECUTE FUNCTION "ImmunizationDose_guard"();

-- Growth measured at a visit: one set per visit, at least one measurement.
CREATE TABLE "GrowthMeasurement" (
  "id" UUID NOT NULL,
  "facilityId" UUID NOT NULL,
  "patientId" UUID NOT NULL,
  "visitId" UUID NOT NULL,
  "measuredOn" DATE NOT NULL,
  "weightKg" DECIMAL(5,2),
  "lengthCm" DECIMAL(5,1),
  "muacCm" DECIMAL(4,1),
  "headCm" DECIMAL(4,1),
  "recordedById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GrowthMeasurement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GrowthMeasurement_any_check" CHECK ("weightKg" IS NOT NULL OR "lengthCm" IS NOT NULL OR "muacCm" IS NOT NULL OR "headCm" IS NOT NULL),
  CONSTRAINT "GrowthMeasurement_range_check" CHECK (
    ("weightKg" IS NULL OR ("weightKg" >= 0.3 AND "weightKg" <= 80))
    AND ("lengthCm" IS NULL OR ("lengthCm" >= 25 AND "lengthCm" <= 180))
    AND ("muacCm" IS NULL OR ("muacCm" >= 5 AND "muacCm" <= 35))
    AND ("headCm" IS NULL OR ("headCm" >= 20 AND "headCm" <= 65))
  )
);
CREATE UNIQUE INDEX "GrowthMeasurement_visitId_key" ON "GrowthMeasurement"("visitId");
CREATE INDEX "GrowthMeasurement_patientId_measuredOn_idx" ON "GrowthMeasurement"("patientId", "measuredOn");
ALTER TABLE "GrowthMeasurement" ADD CONSTRAINT "GrowthMeasurement_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GrowthMeasurement" ADD CONSTRAINT "GrowthMeasurement_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GrowthMeasurement" ADD CONSTRAINT "GrowthMeasurement_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "GrowthMeasurement" ADD CONSTRAINT "GrowthMeasurement_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "GrowthMeasurement_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A growth measurement cannot be deleted' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW."visitId" <> OLD."visitId" OR NEW."patientId" <> OLD."patientId" OR NEW."facilityId" <> OLD."facilityId") THEN
    RAISE EXCEPTION 'A growth measurement stays with its visit' USING ERRCODE = 'P0001';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "Visit" v WHERE v."id" = NEW."visitId" AND v."patientId" = NEW."patientId" AND v."facilityId" = NEW."facilityId"
  ) THEN
    RAISE EXCEPTION 'The measurement''s visit belongs to another patient or facility' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "GrowthMeasurement_guard" BEFORE INSERT OR UPDATE OR DELETE ON "GrowthMeasurement"
  FOR EACH ROW EXECUTE FUNCTION "GrowthMeasurement_guard"();
