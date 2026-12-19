-- Medicine refill consultation tariff. Additive only. See ROLLBACK.md.
--
-- 20261207090000_clinic_registry opened the REFILL clinic with tariff code
-- 'CONSULT-MEDICINE REFILL', but only scripts/bootstrap.mjs created that catalogue item.
-- Check-in refuses any non-emergency clinic without an active KES consultation tariff, so on a
-- database that was not bootstrapped after the refill clinic was added, every refill check-in
-- failed. This seeds the same item bootstrap creates: a refill carries no consultation fee
-- (KES 0.00); medicines are charged at dispensing. Existing catalogue codes are never overwritten.
WITH inserted AS (
  INSERT INTO "CatalogItem" ("id", "facilityId", "category", "code", "name", "unitPrice", "currency", "active", "createdAt", "updatedAt")
  SELECT gen_random_uuid(), f."id", 'PROCEDURE', 'CONSULT-MEDICINE REFILL', 'Medicine refill consultation', 0.00, 'KES', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  FROM "Facility" f
  ON CONFLICT ("facilityId", "code") DO NOTHING
  RETURNING "id", "facilityId", "unitPrice"
)
INSERT INTO "CatalogPriceVersion" ("id", "facilityId", "catalogItemId", "unitPrice", "currency", "effectiveFrom", "reason", "createdAt")
SELECT gen_random_uuid(), i."facilityId", i."id", i."unitPrice", 'KES', CURRENT_TIMESTAMP, 'Medicine refill check-in carries no consultation fee', CURRENT_TIMESTAMP
FROM inserted i;

-- The clinic registry opens a clinic only where its consultation tariff exists, so on a database
-- that gains the registry and this tariff in one release the refill clinic was registered closed.
-- Open it now that the tariff is in place, but only where nobody has changed the clinic since it was
-- registered (an administrator's closing is kept).
UPDATE "ClinicService" c
SET "active" = true, "updatedAt" = CURRENT_TIMESTAMP
WHERE c."code" = 'REFILL' AND NOT c."active" AND c."updatedAt" = c."createdAt"
  AND EXISTS (
    SELECT 1 FROM "CatalogItem" t
    WHERE t."facilityId" = c."facilityId" AND t."code" = 'CONSULT-MEDICINE REFILL' AND t."active" AND t."currency" = 'KES'
  );
