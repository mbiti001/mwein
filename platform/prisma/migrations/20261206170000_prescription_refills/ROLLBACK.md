# Rollback: 20261206170000_prescription_refills

Additive. Rolling back loses the link between refill supplies and their original prescription, so
the remaining-refill count can no longer be worked out. Export refill rows first; roll back only with
approval, and switch off refill issuing in the application at the same time.

```sql
DROP INDEX IF EXISTS "Prescription_refillOfId_refillNumber_key";
ALTER TABLE "Prescription" DROP CONSTRAINT IF EXISTS "Prescription_refill_shape";
ALTER TABLE "Prescription" DROP CONSTRAINT IF EXISTS "Prescription_refillOfId_fkey";
ALTER TABLE "Prescription" DROP COLUMN IF EXISTS "refillNumber";
ALTER TABLE "Prescription" DROP COLUMN IF EXISTS "refillOfId";
```

After reversing the schema, remove this migration's row:
`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261206170000_prescription_refills';`
