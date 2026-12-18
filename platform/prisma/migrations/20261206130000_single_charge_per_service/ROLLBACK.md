# Rollback: 20261206130000_single_charge_per_service

Constraints only: no data is changed. Roll back only with approval; the application keeps its own
duplicate checks, so charges stay single in normal use, but concurrency protection is lost.

```sql
DROP TRIGGER IF EXISTS claim_reactivation_single_active_claim ON "Claim";
DROP TRIGGER IF EXISTS claim_line_single_active_claim ON "ClaimLine";
DROP FUNCTION IF EXISTS claim_line_single_active_claim();
DROP TRIGGER IF EXISTS imaging_order_not_duplicated ON "ImagingOrder";
DROP TRIGGER IF EXISTS laboratory_order_not_duplicated ON "LaboratoryOrder";
DROP FUNCTION IF EXISTS diagnostic_order_not_duplicated();
DROP INDEX IF EXISTS "InvoiceItem_single_consultation_fee_key";
DROP INDEX IF EXISTS "InvoiceItem_single_order_charge_key";
```

After reversing the schema, remove this migration's row:
`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261206130000_single_charge_per_service';`
