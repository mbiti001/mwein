-- Invoice discounts (owner rule from the UX/UI brief): optional, at most 10% cumulative of the
-- invoice's charges, actor and reason recorded, reversible but never deleted. Additive only.
-- See ROLLBACK.md.

CREATE TABLE "InvoiceDiscount" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "eligibleAmount" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "idempotencyKey" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),
    "reversedById" UUID,
    "reversalReason" TEXT,

    CONSTRAINT "InvoiceDiscount_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InvoiceDiscount_amount_check" CHECK ("amount" > 0 AND "eligibleAmount" > 0),
    CONSTRAINT "InvoiceDiscount_reason_check" CHECK (length(btrim("reason")) >= 5),
    CONSTRAINT "InvoiceDiscount_reversal_check" CHECK (
      ("reversedAt" IS NULL AND "reversedById" IS NULL AND "reversalReason" IS NULL)
      OR ("reversedAt" IS NOT NULL AND "reversedById" IS NOT NULL AND length(btrim(coalesce("reversalReason", ''))) >= 5))
);

CREATE UNIQUE INDEX "InvoiceDiscount_idempotencyKey_key" ON "InvoiceDiscount"("idempotencyKey");
CREATE INDEX "InvoiceDiscount_invoiceId_idx" ON "InvoiceDiscount"("invoiceId");
CREATE INDEX "InvoiceDiscount_facilityId_createdAt_idx" ON "InvoiceDiscount"("facilityId", "createdAt");

ALTER TABLE "InvoiceDiscount" ADD CONSTRAINT "InvoiceDiscount_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InvoiceDiscount" ADD CONSTRAINT "InvoiceDiscount_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InvoiceDiscount" ADD CONSTRAINT "InvoiceDiscount_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "InvoiceDiscount" ADD CONSTRAINT "InvoiceDiscount_reversedById_fkey" FOREIGN KEY ("reversedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Storage guard: the invoice is locked, then active discounts (including this one) may total
-- at most 10% of the invoice's charges. A discount's details never change; it can only be
-- reversed once, and a reversal is permanent.
CREATE FUNCTION "invoice_discount_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  charges NUMERIC;
  active NUMERIC;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW."facilityId" IS DISTINCT FROM OLD."facilityId" OR NEW."invoiceId" IS DISTINCT FROM OLD."invoiceId"
       OR NEW."amount" IS DISTINCT FROM OLD."amount" OR NEW."eligibleAmount" IS DISTINCT FROM OLD."eligibleAmount"
       OR NEW."reason" IS DISTINCT FROM OLD."reason" OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
       OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
       OR OLD."reversedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'invoice discounts are immutable; only one reversal is allowed';
    END IF;
    RETURN NEW;
  END IF;
  PERFORM 1 FROM "Invoice" WHERE "id" = NEW."invoiceId" FOR UPDATE;
  SELECT coalesce(sum("quantity" * "unitPrice"), 0) INTO charges FROM "InvoiceItem" WHERE "invoiceId" = NEW."invoiceId";
  SELECT coalesce(sum("amount"), 0) INTO active FROM "InvoiceDiscount" WHERE "invoiceId" = NEW."invoiceId" AND "reversedAt" IS NULL;
  IF NEW."reversedAt" IS NULL AND (active + NEW."amount") * 10 > charges THEN
    RAISE EXCEPTION 'invoice discounts may not exceed 10%% of the charges';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "InvoiceDiscount_guard" BEFORE INSERT OR UPDATE ON "InvoiceDiscount" FOR EACH ROW EXECUTE FUNCTION "invoice_discount_guard"();
CREATE FUNCTION "invoice_discount_no_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'invoice discounts are never deleted; reverse them instead'; END $$;
CREATE TRIGGER "InvoiceDiscount_no_delete" BEFORE DELETE ON "InvoiceDiscount" FOR EACH ROW EXECUTE FUNCTION "invoice_discount_no_delete"();
