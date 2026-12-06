-- One visit, one charge per service. The application already avoids these duplicates;
-- these constraints make them impossible under concurrency, retries or future code.
-- Existing duplicates stop the migration for an attributable review: nothing is merged,
-- deleted or re-priced automatically.
DO $$
BEGIN
  LOCK TABLE "InvoiceItem" IN SHARE ROW EXCLUSIVE MODE;
  IF EXISTS (
    SELECT 1 FROM "InvoiceItem" WHERE "orderId" IS NOT NULL AND "serviceCode" NOT LIKE 'MED-%'
    GROUP BY "orderId" HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Single-charge migration blocked: an order other than a medicine has more than one invoice line. Review and correct those invoices first.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "InvoiceItem" WHERE "serviceCode" LIKE 'CONSULT-%'
    GROUP BY "invoiceId" HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Single-charge migration blocked: a visit invoice has more than one consultation fee. Review and correct those invoices first.';
  END IF;
END $$;

-- A laboratory test, imaging examination or procedure order is charged exactly once.
-- Medicines are excluded: each partial supply is its own line at its own price.
CREATE UNIQUE INDEX "InvoiceItem_single_order_charge_key" ON "InvoiceItem"("orderId")
  WHERE "orderId" IS NOT NULL AND "serviceCode" NOT LIKE 'MED-%';

-- A visit carries one consultation fee, charged at check-in.
CREATE UNIQUE INDEX "InvoiceItem_single_consultation_fee_key" ON "InvoiceItem"("invoiceId")
  WHERE "serviceCode" LIKE 'CONSULT-%';

-- The same laboratory test or imaging examination is not requested twice in one visit while
-- an earlier request is still outstanding. A repeat after a result remains a clinical decision.
CREATE OR REPLACE FUNCTION diagnostic_order_not_duplicated() RETURNS trigger AS $$
DECLARE visit_id UUID; duplicate BOOLEAN;
BEGIN
  SELECT "visitId" INTO visit_id FROM "ClinicalOrder" WHERE "id" = NEW."orderId";
  IF TG_TABLE_NAME = 'LaboratoryOrder' THEN
    PERFORM pg_advisory_xact_lock(hashtext('lab:' || visit_id::text || ':' || upper(NEW."testCode")));
    SELECT EXISTS (
      SELECT 1 FROM "LaboratoryOrder" l JOIN "ClinicalOrder" o ON o."id" = l."orderId"
      WHERE o."visitId" = visit_id AND upper(l."testCode") = upper(NEW."testCode") AND l."id" <> NEW."id"
        AND o."status" IN ('REQUESTED', 'IN_PROGRESS')
    ) INTO duplicate;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtext('img:' || visit_id::text || ':' || upper(NEW."examinationCode")));
    SELECT EXISTS (
      SELECT 1 FROM "ImagingOrder" i JOIN "ClinicalOrder" o ON o."id" = i."orderId"
      WHERE o."visitId" = visit_id AND upper(i."examinationCode") = upper(NEW."examinationCode") AND i."id" <> NEW."id"
        AND o."status" IN ('REQUESTED', 'IN_PROGRESS')
    ) INTO duplicate;
  END IF;
  IF duplicate THEN
    RAISE EXCEPTION 'this test is already requested for this visit' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER laboratory_order_not_duplicated BEFORE INSERT ON "LaboratoryOrder"
  FOR EACH ROW EXECUTE FUNCTION diagnostic_order_not_duplicated();
CREATE TRIGGER imaging_order_not_duplicated BEFORE INSERT ON "ImagingOrder"
  FOR EACH ROW EXECUTE FUNCTION diagnostic_order_not_duplicated();

-- An invoice line is billed to at most one payer claim at a time (draft, submitted,
-- approved or paid). A rejected or cancelled claim releases its lines.
CREATE OR REPLACE FUNCTION claim_line_single_active_claim() RETURNS trigger AS $$
BEGIN
  IF TG_TABLE_NAME = 'ClaimLine' THEN
    PERFORM pg_advisory_xact_lock(hashtext('claim-line:' || NEW."invoiceItemId"::text));
    IF EXISTS (
      SELECT 1 FROM "ClaimLine" l JOIN "Claim" c ON c."id" = l."claimId"
      WHERE l."invoiceItemId" = NEW."invoiceItemId" AND l."claimId" <> NEW."claimId"
        AND c."status" IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PAID')
    ) THEN
      RAISE EXCEPTION 'this charge is already on an active claim' USING ERRCODE = 'unique_violation';
    END IF;
  ELSIF NEW."status" IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PAID') AND OLD."status" IN ('REJECTED', 'CANCELLED') THEN
    IF EXISTS (
      SELECT 1 FROM "ClaimLine" mine JOIN "ClaimLine" other ON other."invoiceItemId" = mine."invoiceItemId" AND other."claimId" <> mine."claimId"
      JOIN "Claim" c ON c."id" = other."claimId"
      WHERE mine."claimId" = NEW."id" AND c."status" IN ('DRAFT', 'SUBMITTED', 'APPROVED', 'PAID')
    ) THEN
      RAISE EXCEPTION 'a charge on this claim is already on another active claim' USING ERRCODE = 'unique_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER claim_line_single_active_claim BEFORE INSERT ON "ClaimLine"
  FOR EACH ROW EXECUTE FUNCTION claim_line_single_active_claim();
CREATE TRIGGER claim_reactivation_single_active_claim BEFORE UPDATE OF "status" ON "Claim"
  FOR EACH ROW EXECUTE FUNCTION claim_line_single_active_claim();
