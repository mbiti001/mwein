# Rollback: 20261206190000_refill_expiry_gap

Additive. Rolling back removes refill expiry and minimum-gap limits, so refills could again be
issued without them. Export the two columns first, and roll back only with approval.

```sql
ALTER TABLE "Prescription" DROP CONSTRAINT IF EXISTS "Prescription_refill_limits";
ALTER TABLE "Prescription" DROP COLUMN IF EXISTS "refillIntervalDays";
ALTER TABLE "Prescription" DROP COLUMN IF EXISTS "refillValidUntil";
```

After reversing the schema, remove this migration's row:
`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261206190000_refill_expiry_gap';`
