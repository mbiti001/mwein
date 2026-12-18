# Rollback: 20261218090000_care_schedules

Additive: two new tables and their triggers. No existing table or row is changed.

- **Before any schedule is switched on:** drop the triggers, functions and tables:
  - `DROP TABLE "CareScheduleItem"; DROP TABLE "CareSchedule";`
  - `DROP FUNCTION "CareScheduleItem_guard", "CareSchedule_guard", "CareSchedule_insert_guard";`
- **After a schedule has been switched on:** the tables are clinical governance evidence: who approved which schedule, and when. Export both tables first. Dropping them is destructive and needs explicit approval.
- **Application:** roll back to the previous release first. Older code never reads these tables.

After reversing the schema, remove this migration's row:
`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261218090000_care_schedules';`
