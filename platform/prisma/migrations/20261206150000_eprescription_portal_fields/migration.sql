-- DHA Kenya ePrescription IG v0.1.0 (draft): refill authorisation, generic substitution and coded additional instructions.
ALTER TABLE "Prescription" ADD COLUMN "refillsAllowed" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Prescription" ADD COLUMN "earliestRefillDate" DATE;
ALTER TABLE "Prescription" ADD COLUMN "substitutionAllowed" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Prescription" ADD COLUMN "substitutionReason" TEXT;
ALTER TABLE "Prescription" ADD COLUMN "additionalInstructionCodes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_refills_range"
  CHECK ("refillsAllowed" >= 0 AND "refillsAllowed" <= 12);
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_refill_date_needs_refills"
  CHECK ("earliestRefillDate" IS NULL OR "refillsAllowed" > 0);
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_substitution_reason"
  CHECK ("substitutionAllowed" OR length(btrim(coalesce("substitutionReason", ''))) >= 5);
