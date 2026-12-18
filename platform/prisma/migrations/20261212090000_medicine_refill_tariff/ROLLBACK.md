# Rollback: 20261212090000_medicine_refill_tariff

Additive. Without this item, non-emergency Medicine refill check-ins fail, so roll back only
with approval.

1. If any invoice line references the item, do not delete it. Deactivate it instead
   (`UPDATE "CatalogItem" SET "active" = false WHERE "code" = 'CONSULT-MEDICINE REFILL';`) and keep
   the price history. Check with:
   `SELECT count(*) FROM "InvoiceItem" i JOIN "CatalogItem" c ON c.id = i."catalogItemId"
    WHERE c.code = 'CONSULT-MEDICINE REFILL';`
2. Only if that count is 0 and the item was created by this migration (its price version has
   reason 'Medicine refill check-in carries no consultation fee'): delete that price version and
   then the item.
3. The refill clinic may have been opened by this migration. While 1.9.0 runs, an administrator closes
   it in the clinic registry (audited). After the application is rolled back to 1.8.0, which has no
   registry, the registry row has no effect and can stay as it is.
4. Remove the `_prisma_migrations` row for this migration.
