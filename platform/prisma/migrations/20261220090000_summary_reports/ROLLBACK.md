# Rollback: 20261220090000_summary_reports

Additive only: one new table (`SummaryReport`), its guard function and trigger. No existing data changes.

Rolling back deletes every prepared, reviewed and approved MOH 711 / MOH 717 report. Approved reports are reporting records: export them (Reports → Monthly MOH forms → Download Excel) and keep the files under the facility's records policy before you roll back. Do not roll back in production without the facility's written approval.

```sql
DROP TRIGGER IF EXISTS "SummaryReport_guard" ON "SummaryReport";
DROP FUNCTION IF EXISTS "SummaryReport_guard"();
DROP TABLE IF EXISTS "SummaryReport";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261220090000_summary_reports';
```

Then remove the `SummaryReport` model and its relations from `prisma/schema.prisma`, and deploy the previous application build.
