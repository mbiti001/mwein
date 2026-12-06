# Rollback: 20261206100000_allergy_lifecycle

Preferred: roll back the application release only. The new columns have defaults, so
the previous release keeps reading `Allergy` and `Patient` as before.

Full schema removal (only with human approval and a verified backup; it discards
allergy history metadata and every "no known allergies" assertion):

```sql
DROP TRIGGER IF EXISTS "Patient_allergy_status_consistent" ON "Patient";
DROP TRIGGER IF EXISTS "Allergy_status_consistent" ON "Allergy";
DROP TRIGGER IF EXISTS "Allergy_history_immutable" ON "Allergy";
DROP FUNCTION IF EXISTS allergy_status_consistent();
DROP FUNCTION IF EXISTS allergy_history_immutable();
ALTER TABLE "Patient" DROP CONSTRAINT IF EXISTS "Patient_allergyStatus_check",
  DROP CONSTRAINT IF EXISTS "Patient_allergyStatusReviewedById_fkey",
  DROP COLUMN IF EXISTS "allergyStatus", DROP COLUMN IF EXISTS "allergyStatusReviewedAt",
  DROP COLUMN IF EXISTS "allergyStatusReviewedById";
ALTER TABLE "Allergy" DROP CONSTRAINT IF EXISTS "Allergy_end_check",
  DROP CONSTRAINT IF EXISTS "Allergy_substance_check", DROP CONSTRAINT IF EXISTS "Allergy_severity_check",
  DROP CONSTRAINT IF EXISTS "Allergy_verification_check", DROP CONSTRAINT IF EXISTS "Allergy_category_check",
  DROP CONSTRAINT IF EXISTS "Allergy_recordedById_fkey", DROP CONSTRAINT IF EXISTS "Allergy_endedById_fkey";
DROP INDEX IF EXISTS "Allergy_patientId_active_idx";
ALTER TABLE "Allergy" DROP COLUMN IF EXISTS "category", DROP COLUMN IF EXISTS "verification",
  DROP COLUMN IF EXISTS "recordedById", DROP COLUMN IF EXISTS "recordedAt", DROP COLUMN IF EXISTS "endedById",
  DROP COLUMN IF EXISTS "endedAt", DROP COLUMN IF EXISTS "endReason", DROP COLUMN IF EXISTS "endNote";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261206100000_allergy_lifecycle';
```
