-- DHA ePrescription IG dispenseRequest.validityPeriod (end) and dispenseInterval, applied to refills.
ALTER TABLE "Prescription" ADD COLUMN "refillValidUntil" DATE;
ALTER TABLE "Prescription" ADD COLUMN "refillIntervalDays" INTEGER;
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_refill_limits"
  CHECK (
    ("refillValidUntil" IS NULL AND "refillIntervalDays" IS NULL)
    OR ("refillsAllowed" > 0
        AND ("refillIntervalDays" IS NULL OR ("refillIntervalDays" >= 1 AND "refillIntervalDays" <= 365))
        AND ("refillValidUntil" IS NULL OR "refillValidUntil" >= "startDate")
        AND ("refillValidUntil" IS NULL OR "earliestRefillDate" IS NULL OR "earliestRefillDate" <= "refillValidUntil"))
  );
