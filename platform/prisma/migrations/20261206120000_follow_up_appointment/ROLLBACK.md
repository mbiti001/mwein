# Rollback: 20261206120000_follow_up_appointment

Additive. No existing row is changed. Roll back only with approval, after confirming no
follow-up booking depends on the link (the bookings themselves remain as ordinary appointments).

```sql
DROP TRIGGER IF EXISTS appointment_follow_up_source_consistent ON "Appointment";
DROP FUNCTION IF EXISTS appointment_follow_up_source_consistent();
ALTER TABLE "Appointment" DROP CONSTRAINT IF EXISTS "Appointment_sourceEncounterId_fkey";
DROP INDEX IF EXISTS "Appointment_sourceEncounterId_key";
ALTER TABLE "Appointment" DROP COLUMN IF EXISTS "sourceEncounterId";
```

Then remove the `sourceEncounterId` / `followUpAppointment` fields from `schema.prisma` and
redeploy the previous application version (it ignores the column if the rollback is delayed).

After reversing the schema, remove this migration's row:
`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261206120000_follow_up_appointment';`
