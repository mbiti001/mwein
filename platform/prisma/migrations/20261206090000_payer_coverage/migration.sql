-- Payer register, visit cover, governed patient contributions and claim line shares.
-- Additive only. See ROLLBACK.md.

-- CreateEnum
CREATE TYPE "PayerType" AS ENUM ('SHA', 'PRIVATE_INSURER', 'EMPLOYER');

-- AlterTable
ALTER TABLE "InvoiceItem" ADD COLUMN     "patientShareAmount" DECIMAL(14,2),
ADD COLUMN     "patientShareNote" TEXT,
ADD COLUMN     "patientShareReason" TEXT,
ADD COLUMN     "shareDecidedAt" TIMESTAMP(3),
ADD COLUMN     "shareDecidedById" UUID;

-- AlterTable
ALTER TABLE "Claim" ADD COLUMN     "coverageId" UUID,
ADD COLUMN     "payerId" UUID;

-- AlterTable
ALTER TABLE "ClaimLine" ADD COLUMN     "patientShareAmount" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "Payer" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "PayerType" NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayerContributionRule" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "payerId" UUID NOT NULL,
    "fund" TEXT,
    "reason" TEXT NOT NULL,
    "evidenceReference" TEXT NOT NULL,
    "notes" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "approvedById" UUID NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredById" UUID,
    "retiredAt" TIMESTAMP(3),
    "retiredReason" TEXT,

    CONSTRAINT "PayerContributionRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VisitCoverage" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "payerId" UUID NOT NULL,
    "memberNumber" TEXT NOT NULL,
    "principalMemberNumber" TEXT,
    "relationshipToPrincipal" TEXT,
    "shaFund" TEXT,
    "schemeName" TEXT,
    "eligibilityStatus" TEXT NOT NULL DEFAULT 'NOT_CHECKED',
    "eligibilityReference" TEXT,
    "eligibilityCheckedAt" TIMESTAMP(3),
    "eligibilityCheckedById" UUID,
    "preauthorisationReference" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "recordedById" UUID NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedById" UUID,
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,

    CONSTRAINT "VisitCoverage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Payer_facilityId_type_active_idx" ON "Payer"("facilityId", "type", "active");

-- CreateIndex
CREATE UNIQUE INDEX "Payer_facilityId_code_key" ON "Payer"("facilityId", "code");

-- CreateIndex
CREATE INDEX "PayerContributionRule_facilityId_payerId_active_idx" ON "PayerContributionRule"("facilityId", "payerId", "active");

-- CreateIndex
CREATE INDEX "VisitCoverage_visitId_active_idx" ON "VisitCoverage"("visitId", "active");

-- CreateIndex
CREATE INDEX "VisitCoverage_facilityId_payerId_recordedAt_idx" ON "VisitCoverage"("facilityId", "payerId", "recordedAt");

-- AddForeignKey
ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_shareDecidedById_fkey" FOREIGN KEY ("shareDecidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "Payer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_coverageId_fkey" FOREIGN KEY ("coverageId") REFERENCES "VisitCoverage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payer" ADD CONSTRAINT "Payer_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payer" ADD CONSTRAINT "Payer_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayerContributionRule" ADD CONSTRAINT "PayerContributionRule_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayerContributionRule" ADD CONSTRAINT "PayerContributionRule_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "Payer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayerContributionRule" ADD CONSTRAINT "PayerContributionRule_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayerContributionRule" ADD CONSTRAINT "PayerContributionRule_retiredById_fkey" FOREIGN KEY ("retiredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisitCoverage" ADD CONSTRAINT "VisitCoverage_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisitCoverage" ADD CONSTRAINT "VisitCoverage_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisitCoverage" ADD CONSTRAINT "VisitCoverage_payerId_fkey" FOREIGN KEY ("payerId") REFERENCES "Payer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisitCoverage" ADD CONSTRAINT "VisitCoverage_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisitCoverage" ADD CONSTRAINT "VisitCoverage_endedById_fkey" FOREIGN KEY ("endedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VisitCoverage" ADD CONSTRAINT "VisitCoverage_eligibilityCheckedById_fkey" FOREIGN KEY ("eligibilityCheckedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One active cover per visit. No active row = cash / self-pay.
CREATE UNIQUE INDEX "VisitCoverage_one_active_per_visit" ON "VisitCoverage"("visitId") WHERE "active";

ALTER TABLE "VisitCoverage" ADD CONSTRAINT "VisitCoverage_eligibility_status_check"
  CHECK ("eligibilityStatus" IN ('NOT_CHECKED', 'PENDING', 'VERIFIED_BY_STAFF', 'NOT_ELIGIBLE'));
ALTER TABLE "VisitCoverage" ADD CONSTRAINT "VisitCoverage_verified_evidence_check"
  CHECK ("eligibilityStatus" <> 'VERIFIED_BY_STAFF' OR ("eligibilityReference" IS NOT NULL AND "eligibilityCheckedAt" IS NOT NULL AND "eligibilityCheckedById" IS NOT NULL));
ALTER TABLE "VisitCoverage" ADD CONSTRAINT "VisitCoverage_end_check"
  CHECK (("active" AND "endedAt" IS NULL AND "endedById" IS NULL) OR (NOT "active" AND "endedAt" IS NOT NULL AND "endedById" IS NOT NULL AND "endReason" IS NOT NULL));
ALTER TABLE "VisitCoverage" ADD CONSTRAINT "VisitCoverage_sha_fund_check"
  CHECK ("shaFund" IS NULL OR "shaFund" IN ('PHF', 'SHIF', 'ECCIF', 'POMSF'));

ALTER TABLE "PayerContributionRule" ADD CONSTRAINT "PayerContributionRule_reason_check"
  CHECK ("reason" IN ('SCHEME_COPAY', 'ABOVE_BENEFIT_LIMIT'));
ALTER TABLE "PayerContributionRule" ADD CONSTRAINT "PayerContributionRule_fund_check"
  CHECK ("fund" IS NULL OR "fund" IN ('PHF', 'SHIF', 'ECCIF', 'POMSF'));
ALTER TABLE "PayerContributionRule" ADD CONSTRAINT "PayerContributionRule_retire_check"
  CHECK (("active" AND "retiredAt" IS NULL) OR (NOT "active" AND "retiredAt" IS NOT NULL AND "retiredById" IS NOT NULL AND "retiredReason" IS NOT NULL));

ALTER TABLE "InvoiceItem" ADD CONSTRAINT "InvoiceItem_patient_share_check"
  CHECK (
    ("patientShareAmount" IS NULL AND "patientShareReason" IS NULL AND "shareDecidedById" IS NULL AND "shareDecidedAt" IS NULL)
    OR (
      "patientShareAmount" IS NOT NULL AND "shareDecidedById" IS NOT NULL AND "shareDecidedAt" IS NOT NULL
      AND "patientShareAmount" >= 0
      AND "patientShareAmount" <= round("quantity" * "unitPrice", 2)
      AND ("patientShareAmount" = 0) = ("patientShareReason" IS NULL)
      AND ("patientShareReason" IS NULL OR "patientShareReason" IN ('NOT_COVERED', 'PATIENT_ELECTED', 'SCHEME_COPAY', 'ABOVE_BENEFIT_LIMIT'))
    )
  );
-- NOT VALID: earlier releases could claim a KES 0.00 line (an Emergency consultation ticked
-- into a claim), and validating those historical rows would stop this migration on a live
-- database. Every new or changed claim line is still checked; existing lines are kept as
-- submitted. A later migration may VALIDATE once such rows are reviewed.
ALTER TABLE "ClaimLine" ADD CONSTRAINT "ClaimLine_amounts_check"
  CHECK ("amount" > 0 AND "patientShareAmount" >= 0) NOT VALID;

-- The payer/patient split of a line is fixed once the line is on a live claim.
CREATE FUNCTION "invoice_item_share_locked"() RETURNS trigger AS $$
BEGIN
  IF (NEW."patientShareAmount" IS DISTINCT FROM OLD."patientShareAmount"
      OR NEW."patientShareReason" IS DISTINCT FROM OLD."patientShareReason"
      OR NEW."quantity" IS DISTINCT FROM OLD."quantity"
      OR NEW."unitPrice" IS DISTINCT FROM OLD."unitPrice")
     AND EXISTS (
       SELECT 1 FROM "ClaimLine" l JOIN "Claim" c ON c.id = l."claimId"
       WHERE l."invoiceItemId" = OLD.id AND c."status" <> 'CANCELLED'
     ) THEN
    RAISE EXCEPTION 'invoice item payer share is immutable while claimed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "InvoiceItem_share_locked" BEFORE UPDATE ON "InvoiceItem"
  FOR EACH ROW EXECUTE FUNCTION "invoice_item_share_locked"();

-- SHA is the statutory payer; register it once per existing facility.
INSERT INTO "Payer" ("id", "facilityId", "code", "name", "type", "active", "updatedAt")
SELECT gen_random_uuid(), f.id, 'SHA', 'Social Health Authority', 'SHA', true, CURRENT_TIMESTAMP
FROM "Facility" f
ON CONFLICT ("facilityId", "code") DO NOTHING;
