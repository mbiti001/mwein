# Rollback: 20261206150000_eprescription_portal_fields

Additive columns only. Rolling back loses refill counts, substitution decisions and coded
instructions recorded since release, so export them first and roll back only with approval.

```sql
ALTER TABLE "Prescription" DROP CONSTRAINT IF EXISTS "Prescription_substitution_reason";
ALTER TABLE "Prescription" DROP CONSTRAINT IF EXISTS "Prescription_refill_date_needs_refills";
ALTER TABLE "Prescription" DROP CONSTRAINT IF EXISTS "Prescription_refills_range";
ALTER TABLE "Prescription" DROP COLUMN IF EXISTS "additionalInstructionCodes";
ALTER TABLE "Prescription" DROP COLUMN IF EXISTS "substitutionReason";
ALTER TABLE "Prescription" DROP COLUMN IF EXISTS "substitutionAllowed";
ALTER TABLE "Prescription" DROP COLUMN IF EXISTS "earliestRefillDate";
ALTER TABLE "Prescription" DROP COLUMN IF EXISTS "refillsAllowed";
```

After reversing the schema, remove this migration's row:
`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261206150000_eprescription_portal_fields';`
