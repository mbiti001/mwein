-- Clinic registry (MWEIN_HMIS §4, backlog item 3). Additive only. See ROLLBACK.md.
-- Seeds every existing facility with the current clinics. Tariff codes are the codes check-in
-- already derived from the clinic name, so charges do not change. CWC, FP and NCD are
-- registered inactive with no check-in name until their modules are built and approved.

CREATE TABLE "ClinicService" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "description" TEXT,
    "parentCode" TEXT,
    "checkInName" TEXT,
    "tariffCode" TEXT,
    "operatingHours" TEXT,
    "population" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClinicService_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ClinicService_code_check" CHECK ("code" ~ '^[A-Z][A-Z0-9_]{1,19}$'),
    CONSTRAINT "ClinicService_text_check" CHECK (length(btrim("name")) > 0 AND length(btrim("department")) > 0),
    CONSTRAINT "ClinicService_active_check" CHECK (NOT "active" OR ("checkInName" IS NOT NULL AND "tariffCode" IS NOT NULL))
);

CREATE UNIQUE INDEX "ClinicService_facilityId_code_key" ON "ClinicService"("facilityId", "code");
CREATE UNIQUE INDEX "ClinicService_facilityId_checkInName_key" ON "ClinicService"("facilityId", "checkInName");
CREATE INDEX "ClinicService_facilityId_active_idx" ON "ClinicService"("facilityId", "active");

ALTER TABLE "ClinicService" ADD CONSTRAINT "ClinicService_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ClinicService" ADD CONSTRAINT "ClinicService_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A clinic's code and check-in name are identifiers other records rely on: they never change.
CREATE FUNCTION "clinic_service_identity_locked"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."code" IS DISTINCT FROM OLD."code" OR NEW."facilityId" IS DISTINCT FROM OLD."facilityId"
     OR (OLD."checkInName" IS NOT NULL AND NEW."checkInName" IS DISTINCT FROM OLD."checkInName") THEN
    RAISE EXCEPTION 'clinic code and check-in name cannot change';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "ClinicService_identity_locked" BEFORE UPDATE ON "ClinicService" FOR EACH ROW EXECUTE FUNCTION "clinic_service_identity_locked"();

INSERT INTO "ClinicService" ("id", "facilityId", "code", "name", "department", "checkInName", "tariffCode", "parentCode", "operatingHours", "population", "active", "sortOrder", "updatedAt")
SELECT gen_random_uuid(), f."id", s.code, s.name, s.department, s.check_in, s.tariff, s.parent, s.hours, s.population,
  -- A clinic opens only where its consultation tariff is an active KES item, the same test an
  -- administrator's opening passes; Emergency stays open so no one is turned away.
  CASE WHEN s.code = 'EMERGENCY' THEN true
       ELSE s.active AND EXISTS (
         SELECT 1 FROM "CatalogItem" t
         WHERE t."facilityId" = f."id" AND t."code" = s.tariff AND t."active" AND t."currency" = 'KES'
       )
  END,
  s.sort, CURRENT_TIMESTAMP
FROM "Facility" f
CROSS JOIN (VALUES
  ('OPD', 'General Outpatient Clinic', 'Outpatient Services', 'Outpatient', 'CONSULT-OUTPATIENT', NULL, '24 hours', 'All ages', true, 10),
  ('ANC', 'Antenatal Care', 'Specialized clinics', 'ANC', 'CONSULT-ANC', NULL, NULL, NULL, true, 20),
  ('PNC', 'Postnatal Care', 'Specialized clinics', 'MCH / PNC', 'CONSULT-MCH / PNC', NULL, NULL, NULL, true, 30),
  ('CWC', 'Child Welfare and Immunization', 'Specialized clinics', NULL, NULL, NULL, NULL, NULL, false, 40),
  ('FP', 'Family Planning', 'Specialized clinics', NULL, NULL, NULL, NULL, NULL, false, 50),
  ('NCD', 'Non-Communicable Diseases', 'Specialized clinics', NULL, NULL, NULL, NULL, NULL, false, 60),
  ('DM', 'Diabetes Mellitus', 'Specialized clinics', 'Diabetes', 'CONSULT-DIABETES', 'NCD', NULL, NULL, true, 70),
  ('HTN', 'Hypertension', 'Specialized clinics', 'HTN', 'CONSULT-HTN', 'NCD', NULL, NULL, true, 80),
  ('DIALYSIS', 'Dialysis', 'Specialized clinics', 'Dialysis', 'CONSULT-DIALYSIS', NULL, NULL, NULL, true, 90),
  ('CANCER', 'Cancer care', 'Specialized clinics', 'Cancer care', 'CONSULT-CANCER CARE', NULL, NULL, NULL, true, 100),
  ('SICKLE_CELL', 'Sickle-cell care', 'Specialized clinics', 'Sickle-cell care', 'CONSULT-SICKLE-CELL CARE', NULL, NULL, NULL, true, 110),
  ('PAEDS', 'Paediatrics', 'Outpatient Services', 'Paediatrics', 'CONSULT-PAEDIATRICS', NULL, NULL, NULL, true, 120),
  ('WALKIN', 'Walk-in', 'Outpatient Services', 'Walk-in', 'CONSULT-WALK-IN', NULL, NULL, NULL, true, 130),
  ('REFILL', 'Medicine refill', 'Outpatient Services', 'Medicine refill', 'CONSULT-MEDICINE REFILL', NULL, NULL, NULL, true, 140),
  ('EMERGENCY', 'Emergency', 'Emergency', 'Emergency', 'CONSULT-EMERGENCY', NULL, NULL, NULL, true, 150),
  ('OTHER', 'Other', 'Outpatient Services', 'Other', 'CONSULT-OTHER', NULL, NULL, NULL, true, 160)
) AS s(code, name, department, check_in, tariff, parent, hours, population, active, sort);

ALTER TABLE "Visit" ADD COLUMN "clinicCode" TEXT;

UPDATE "Visit" v SET "clinicCode" = c."code"
FROM "ClinicService" c
WHERE c."facilityId" = v."facilityId" AND c."checkInName" = v."clinic";
UPDATE "Visit" SET "clinicCode" = 'DM' WHERE "clinic" = 'DM' AND "clinicCode" IS NULL;
