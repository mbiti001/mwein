# Rollback: 20261207090000_clinic_registry

The migration is additive. It creates `ClinicService`, seeds each facility with the clinics
check-in already offered (open only where the clinic's consultation tariff is an active KES item;
Emergency always open), and adds the nullable `Visit.clinicCode`, backfilled from the
clinic name. Existing visits, invoices and tariffs are unchanged: every seeded tariff code is
the code check-in already derived from the clinic name.

Application rollback (preferred): deploy the previous release. The old code ignores the new
table and column. Clinics switched off in the registry become available at check-in again.

Schema rollback (only with approval, after a verified backup). This discards the registry
and the clinic codes recorded on visits:

```sql
ALTER TABLE "Visit" DROP COLUMN "clinicCode";
DROP TRIGGER "ClinicService_identity_locked" ON "ClinicService";
DROP FUNCTION "clinic_service_identity_locked"();
DROP TABLE "ClinicService";
```

After reversing the schema, remove this migration's row:
`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261207090000_clinic_registry';`
