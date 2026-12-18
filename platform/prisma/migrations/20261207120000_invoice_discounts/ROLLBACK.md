# Rollback: 20261207120000_invoice_discounts

Additive: one new table with its guard triggers. Existing invoices and payments are unchanged.

Application rollback (preferred): deploy the previous release. Old code ignores discounts, so a
discounted cash invoice would again show its full balance. Review discounted open invoices
before rolling back.

Schema rollback (only with approval, after a verified backup; discards discount history):

```sql
DROP TRIGGER "InvoiceDiscount_no_delete" ON "InvoiceDiscount";
DROP FUNCTION "invoice_discount_no_delete"();
DROP TRIGGER "InvoiceDiscount_guard" ON "InvoiceDiscount";
DROP FUNCTION "invoice_discount_guard"();
DROP TABLE "InvoiceDiscount";
```

After reversing the schema, remove this migration's row:
`DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261207120000_invoice_discounts';`
