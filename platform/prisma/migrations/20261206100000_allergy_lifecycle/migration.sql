-- AlterTable
ALTER TABLE "Patient" ADD COLUMN     "allergyStatus" TEXT NOT NULL DEFAULT 'NOT_RECORDED',
ADD COLUMN     "allergyStatusReviewedAt" TIMESTAMP(3),
ADD COLUMN     "allergyStatusReviewedById" UUID;

-- AlterTable
ALTER TABLE "Allergy" ADD COLUMN     "category" TEXT NOT NULL DEFAULT 'UNSPECIFIED',
ADD COLUMN     "endNote" TEXT,
ADD COLUMN     "endReason" TEXT,
ADD COLUMN     "endedAt" TIMESTAMP(3),
ADD COLUMN     "endedById" UUID,
ADD COLUMN     "recordedAt" TIMESTAMP(3),
ADD COLUMN     "recordedById" UUID,
ADD COLUMN     "verification" TEXT NOT NULL DEFAULT 'UNCONFIRMED';

-- Existing allergies keep an empty recordedAt (their recording time is unknown); new ones are stamped.
ALTER TABLE "Allergy" ALTER COLUMN "recordedAt" SET DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "Allergy_patientId_active_idx" ON "Allergy"("patientId", "active");

-- AddForeignKey
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_allergyStatusReviewedById_fkey" FOREIGN KEY ("allergyStatusReviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Allergy" ADD CONSTRAINT "Allergy_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Allergy" ADD CONSTRAINT "Allergy_endedById_fkey" FOREIGN KEY ("endedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Existing patients with an active allergy are already "allergies recorded".
UPDATE "Patient" p SET "allergyStatus" = 'ALLERGIES_RECORDED'
WHERE EXISTS (SELECT 1 FROM "Allergy" a WHERE a."patientId" = p."id" AND a."active");

-- Allowed values. Legacy rows predate these lists, so value checks on old free-text
-- columns are NOT VALID: they apply to every new or changed row only.
ALTER TABLE "Allergy" ADD CONSTRAINT "Allergy_category_check"
  CHECK ("category" IN ('DRUG', 'FOOD', 'ENVIRONMENTAL', 'OTHER', 'UNSPECIFIED'));
ALTER TABLE "Allergy" ADD CONSTRAINT "Allergy_verification_check"
  CHECK ("verification" IN ('UNCONFIRMED', 'CONFIRMED'));
ALTER TABLE "Allergy" ADD CONSTRAINT "Allergy_severity_check"
  CHECK ("severity" IS NULL OR "severity" IN ('MILD', 'MODERATE', 'SEVERE', 'UNKNOWN')) NOT VALID;
ALTER TABLE "Allergy" ADD CONSTRAINT "Allergy_substance_check"
  CHECK (length(btrim("substance")) BETWEEN 2 AND 160) NOT VALID;
-- An ended record says who ended it, when and why; an active record has no end.
ALTER TABLE "Allergy" ADD CONSTRAINT "Allergy_end_check" CHECK (
  ("endedAt" IS NULL AND "endedById" IS NULL AND "endReason" IS NULL AND "endNote" IS NULL)
  OR (NOT "active" AND "endedAt" IS NOT NULL AND "endedById" IS NOT NULL
      AND "endReason" IN ('ENTERED_IN_ERROR', 'RESOLVED', 'REFUTED')
      AND length(btrim(coalesce("endNote", ''))) >= 5)
);
ALTER TABLE "Patient" ADD CONSTRAINT "Patient_allergyStatus_check" CHECK (
  "allergyStatus" IN ('NOT_RECORDED', 'ALLERGIES_RECORDED')
  OR ("allergyStatus" = 'NO_KNOWN_ALLERGIES' AND "allergyStatusReviewedAt" IS NOT NULL AND "allergyStatusReviewedById" IS NOT NULL)
);

-- Allergy history is append-only: content never changes, a record can only be ended
-- once, and an ended record is never reactivated. Corrections end and re-record.
CREATE FUNCTION allergy_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."patientId" IS DISTINCT FROM OLD."patientId"
    OR NEW."substance" IS DISTINCT FROM OLD."substance"
    OR NEW."reaction" IS DISTINCT FROM OLD."reaction"
    OR NEW."severity" IS DISTINCT FROM OLD."severity"
    OR NEW."category" IS DISTINCT FROM OLD."category"
    OR NEW."verification" IS DISTINCT FROM OLD."verification"
    OR NEW."recordedById" IS DISTINCT FROM OLD."recordedById"
    OR NEW."recordedAt" IS DISTINCT FROM OLD."recordedAt" THEN
    RAISE EXCEPTION 'Allergy records are not edited; end the record and record a corrected one' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."active" AND NOT NEW."active" AND NEW."endedAt" IS NULL THEN
    RAISE EXCEPTION 'Ending an allergy requires who, when and why' USING ERRCODE = 'P0001';
  END IF;
  IF NOT OLD."active" AND NEW."active" THEN
    RAISE EXCEPTION 'An ended allergy cannot be reactivated; record it again' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."endedAt" IS NOT NULL AND (NEW."endedAt" IS DISTINCT FROM OLD."endedAt" OR NEW."endReason" IS DISTINCT FROM OLD."endReason" OR NEW."endNote" IS DISTINCT FROM OLD."endNote" OR NEW."endedById" IS DISTINCT FROM OLD."endedById") THEN
    RAISE EXCEPTION 'An ended allergy record cannot be changed' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Allergy_history_immutable" BEFORE UPDATE ON "Allergy"
  FOR EACH ROW EXECUTE FUNCTION allergy_history_immutable();

-- "No known allergies" and an active allergy can never be true at the same time.
CREATE FUNCTION allergy_status_consistent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'Allergy' THEN
    IF NEW."active" AND EXISTS (SELECT 1 FROM "Patient" WHERE "id" = NEW."patientId" AND "allergyStatus" = 'NO_KNOWN_ALLERGIES') THEN
      RAISE EXCEPTION 'The patient is recorded as having no known allergies; update that status first' USING ERRCODE = 'P0001';
    END IF;
  ELSIF NEW."allergyStatus" = 'NO_KNOWN_ALLERGIES'
    AND EXISTS (SELECT 1 FROM "Allergy" WHERE "patientId" = NEW."id" AND "active") THEN
    RAISE EXCEPTION 'No known allergies cannot be recorded while an allergy is active' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Allergy_status_consistent" BEFORE INSERT OR UPDATE OF "active" ON "Allergy"
  FOR EACH ROW EXECUTE FUNCTION allergy_status_consistent();
CREATE TRIGGER "Patient_allergy_status_consistent" BEFORE UPDATE OF "allergyStatus" ON "Patient"
  FOR EACH ROW EXECUTE FUNCTION allergy_status_consistent();
