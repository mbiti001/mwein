-- Family Planning consultation exception (owner rule in the UX/UI brief; BUILD_PLAN Phase 4).
-- Additive only. See ROLLBACK.md.
--
-- A clinic either posts its consultation fee at check-in (every clinic until now) or only when a
-- clinician records that a consultation was needed (Family Planning walk-ins). The fee is still
-- one line per visit: the existing "InvoiceItem_single_consultation_fee_key" index applies.

ALTER TABLE "ClinicService" ADD COLUMN "consultationRule" TEXT NOT NULL DEFAULT 'AT_CHECK_IN';
ALTER TABLE "ClinicService" ADD CONSTRAINT "ClinicService_consultation_rule_check"
  CHECK ("consultationRule" IN ('AT_CHECK_IN', 'ON_CLINICIAN_REQUEST'));

-- The owner's Family Planning prices (KES). Existing catalogue codes are never overwritten.
WITH tariff(code, name, price) AS (VALUES
  ('CONSULT-FAMILY PLANNING', 'Family Planning consultation (clinician-requested)', 500.00),
  ('FP-IUCD-INSERTION', 'IUCD insertion', 1500.00),
  ('FP-IUCD-REMOVAL', 'IUCD removal', 500.00),
  ('FP-IMPLANT-REMOVAL', 'Implant removal', 500.00)
), inserted AS (
  INSERT INTO "CatalogItem" ("id", "facilityId", "category", "code", "name", "unitPrice", "currency", "active", "department", "createdAt", "updatedAt")
  SELECT gen_random_uuid(), f."id", 'PROCEDURE', t.code, t.name, t.price, 'KES', true, 'Family Planning', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  FROM "Facility" f CROSS JOIN tariff t
  ON CONFLICT ("facilityId", "code") DO NOTHING
  RETURNING "id", "facilityId", "unitPrice"
)
INSERT INTO "CatalogPriceVersion" ("id", "facilityId", "catalogItemId", "unitPrice", "currency", "effectiveFrom", "reason", "createdAt")
SELECT gen_random_uuid(), i."facilityId", i."id", i."unitPrice", 'KES', CURRENT_TIMESTAMP, 'Owner Family Planning tariff (UX/UI brief, 2026-12-06)', CURRENT_TIMESTAMP
FROM inserted i;

-- Family Planning gets a check-in name, its tariff code and the clinician-request rule, and opens
-- for check-in: the owner confirmed the prices and asked for the clinic to open (2026-12-06).
-- It opens only where its consultation tariff is an active KES item, the same test an
-- administrator's opening passes; elsewhere it is registered closed. Administrators can close it
-- in the clinic registry like any other clinic.
UPDATE "ClinicService" c
SET "checkInName" = 'Family Planning', "tariffCode" = 'CONSULT-FAMILY PLANNING',
    "consultationRule" = 'ON_CLINICIAN_REQUEST',
    "active" = EXISTS (
      SELECT 1 FROM "CatalogItem" t
      WHERE t."facilityId" = c."facilityId" AND t."code" = 'CONSULT-FAMILY PLANNING' AND t."active" AND t."currency" = 'KES'
    ),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE c."code" = 'FP' AND c."checkInName" IS NULL;
