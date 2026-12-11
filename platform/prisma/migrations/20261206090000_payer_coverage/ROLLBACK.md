# Rollback: 20261206090000_payer_coverage

The migration is additive. Existing invoices, claims and payments are unchanged; new
columns are nullable or defaulted (`ClaimLine.patientShareAmount` defaults to 0, which
matches every pre-existing claim line, since lines were always claimed in full).

Application rollback (preferred): deploy the previous release. The old code ignores the
new tables and columns. Visits checked in with cover will then behave as before
(claims drafted manually; no patient-share gate on payments). Review open covered visits
before rolling back.

One behaviour does change under the old code: `ClaimLine_amounts_check` refuses a new
claim line of KES 0.00. The old claim form ticks every unclaimed line by default, so
untick no-charge lines (Emergency or Medicine refill consultations) before saving a claim.
Lines already stored at 0.00 are not checked (the constraint is NOT VALID).

Schema rollback (only with approval, after a verified backup). This discards payer,
cover and patient-share records:

```sql
DROP TRIGGER "InvoiceItem_share_locked" ON "InvoiceItem";
DROP FUNCTION "invoice_item_share_locked"();
ALTER TABLE "Claim" DROP CONSTRAINT "Claim_payerId_fkey", DROP CONSTRAINT "Claim_coverageId_fkey",
  DROP COLUMN "payerId", DROP COLUMN "coverageId";
ALTER TABLE "ClaimLine" DROP CONSTRAINT "ClaimLine_amounts_check", DROP COLUMN "patientShareAmount";
ALTER TABLE "InvoiceItem" DROP CONSTRAINT "InvoiceItem_patient_share_check",
  DROP CONSTRAINT "InvoiceItem_shareDecidedById_fkey",
  DROP COLUMN "patientShareAmount", DROP COLUMN "patientShareReason", DROP COLUMN "patientShareNote",
  DROP COLUMN "shareDecidedById", DROP COLUMN "shareDecidedAt";
DROP TABLE "VisitCoverage";
DROP TABLE "PayerContributionRule";
DROP TABLE "Payer";
DROP TYPE "PayerType";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261206090000_payer_coverage';
```
