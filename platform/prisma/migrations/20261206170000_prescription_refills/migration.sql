-- Pharmacy refills against a prescriber's refill authorisation (DHA ePrescription IG RefillAuthorization).
ALTER TABLE "Prescription" ADD COLUMN "refillOfId" UUID;
ALTER TABLE "Prescription" ADD COLUMN "refillNumber" INTEGER;
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_refillOfId_fkey"
  FOREIGN KEY ("refillOfId") REFERENCES "Prescription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- A refill names its original and its number together; a refill grants no further refills.
ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_refill_shape"
  CHECK (("refillOfId" IS NULL AND "refillNumber" IS NULL)
      OR ("refillOfId" IS NOT NULL AND "refillNumber" IS NOT NULL AND "refillNumber" >= 1 AND "refillsAllowed" = 0 AND "id" <> "refillOfId"));
-- Each refill number is issued once, even under concurrent requests.
CREATE UNIQUE INDEX "Prescription_refillOfId_refillNumber_key" ON "Prescription"("refillOfId", "refillNumber");
