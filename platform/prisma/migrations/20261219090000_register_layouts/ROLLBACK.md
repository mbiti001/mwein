# Rollback: 20261219090000_register_layouts

Additive. No existing table changes. To roll back (only with explicit approval, after exporting any
verified layouts that must be kept as evidence):

```sql
DROP TRIGGER IF EXISTS "RegisterLayout_guard" ON "RegisterLayout";
DROP FUNCTION IF EXISTS "RegisterLayout_guard"();
DROP TABLE IF EXISTS "RegisterLayout";
```

Then remove the row for this migration from `_prisma_migrations` and revert the application code.
Register exports stop working; no patient data is lost (exports read existing clinical records).
