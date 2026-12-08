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
