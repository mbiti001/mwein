# Rollback: 20261206210000_refill_appointments

Additive. Rolling back keeps the appointments, but they lose their link to the prescription being
refilled, so their date limits are no longer checked when they are rescheduled. Roll back only
with approval.

```sql
DROP INDEX IF EXISTS "Appointment_open_refill_key";
ALTER TABLE "Appointment" DROP CONSTRAINT IF EXISTS "Appointment_refill_clinic";
ALTER TABLE "Appointment" DROP CONSTRAINT IF EXISTS "Appointment_refillPrescriptionId_fkey";
ALTER TABLE "Appointment" DROP COLUMN IF EXISTS "refillPrescriptionId";
```

After reversing the schema, remove this migration's row:
`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261206210000_refill_appointments';`
