# Rollback: 20261208090000_fp_consultation_rule

Additive. Roll back only before any Family Planning visit has been checked in, and only with
approval (destructive for configuration).

1. Switch Family Planning off in the clinic registry if it was opened.
2. Confirm no visit uses it: `SELECT count(*) FROM "Visit" WHERE "clinicCode" = 'FP';` must be 0.
   If not 0, stop: those visits rely on the rule and their invoices must be reviewed first.
3. Remove the catalogue entries only if no invoice line references them:
   `SELECT count(*) FROM "InvoiceItem" i JOIN "CatalogItem" c ON c.id = i."catalogItemId"
    WHERE c.code IN ('CONSULT-FAMILY PLANNING','FP-IUCD-INSERTION','FP-IUCD-REMOVAL','FP-IMPLANT-REMOVAL');`
   If that count is 0, delete each item's price history first (`DELETE FROM "CatalogPriceVersion"
   WHERE "catalogItemId" IN (SELECT id FROM "CatalogItem" WHERE code IN (...the four codes...))`),
   then the items; the price history refers to them.
   Otherwise deactivate them instead (`active = false`) and keep the price history.
4. The check-in name of a clinic cannot be cleared once set (identity trigger). Leave the FP row
   inactive rather than editing it.
5. `ALTER TABLE "ClinicService" DROP CONSTRAINT "ClinicService_consultation_rule_check";`
   `ALTER TABLE "ClinicService" DROP COLUMN "consultationRule";` and remove the
   `_prisma_migrations` row for this migration.
