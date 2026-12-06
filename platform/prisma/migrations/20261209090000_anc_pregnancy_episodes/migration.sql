-- ANC pregnancy episodes and contacts (MWEIN_HMIS §5). Additive only.
CREATE TABLE "PregnancyEpisode" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "openedVisitId" UUID NOT NULL,
    "openedById" UUID NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastMenstrualPeriod" DATE,
    "estimatedDeliveryDate" DATE NOT NULL,
    "datingMethod" TEXT,
    "gravida" INTEGER NOT NULL,
    "para" INTEGER NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedById" UUID,
    "outcome" TEXT,
    "outcomeDate" DATE,
    "outcomeNote" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PregnancyEpisode_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PregnancyEpisode_status_check" CHECK ("status" IN ('ACTIVE', 'CLOSED')),
    CONSTRAINT "PregnancyEpisode_obstetric_check" CHECK ("gravida" >= 1 AND "para" >= 0 AND "para" < "gravida"),
    CONSTRAINT "PregnancyEpisode_outcome_check" CHECK ("outcome" IS NULL OR "outcome" IN ('DELIVERED', 'PREGNANCY_LOSS', 'TRANSFERRED_OUT', 'LOST_TO_FOLLOW_UP', 'ENTERED_IN_ERROR')),
    CONSTRAINT "PregnancyEpisode_closure_check" CHECK (
        ("status" = 'ACTIVE' AND "closedAt" IS NULL AND "closedById" IS NULL AND "outcome" IS NULL AND "outcomeDate" IS NULL AND "outcomeNote" IS NULL)
        OR ("status" = 'CLOSED' AND "closedAt" IS NOT NULL AND "closedById" IS NOT NULL AND "outcome" IS NOT NULL)
    )
);

CREATE TABLE "AncContact" (
    "id" UUID NOT NULL,
    "episodeId" UUID NOT NULL,
    "visitId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AncContact_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PregnancyEpisode_openedVisitId_key" ON "PregnancyEpisode"("openedVisitId");
CREATE INDEX "PregnancyEpisode_facilityId_status_estimatedDeliveryDate_idx" ON "PregnancyEpisode"("facilityId", "status", "estimatedDeliveryDate");
CREATE INDEX "PregnancyEpisode_patientId_status_idx" ON "PregnancyEpisode"("patientId", "status");
-- One open pregnancy per patient.
CREATE UNIQUE INDEX "PregnancyEpisode_one_active_key" ON "PregnancyEpisode"("patientId") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "AncContact_visitId_key" ON "AncContact"("visitId");
CREATE INDEX "AncContact_episodeId_idx" ON "AncContact"("episodeId");

ALTER TABLE "PregnancyEpisode" ADD CONSTRAINT "PregnancyEpisode_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PregnancyEpisode" ADD CONSTRAINT "PregnancyEpisode_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PregnancyEpisode" ADD CONSTRAINT "PregnancyEpisode_openedVisitId_fkey" FOREIGN KEY ("openedVisitId") REFERENCES "Visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PregnancyEpisode" ADD CONSTRAINT "PregnancyEpisode_openedById_fkey" FOREIGN KEY ("openedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PregnancyEpisode" ADD CONSTRAINT "PregnancyEpisode_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AncContact" ADD CONSTRAINT "AncContact_episodeId_fkey" FOREIGN KEY ("episodeId") REFERENCES "PregnancyEpisode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AncContact" ADD CONSTRAINT "AncContact_visitId_fkey" FOREIGN KEY ("visitId") REFERENCES "Visit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A closed episode is final: its outcome is a clinical record. Corrections are a new
-- episode plus the audit trail, never an edit. Contacts cannot move between episodes.
CREATE FUNCTION "PregnancyEpisode_closed_is_final"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Pregnancy episodes cannot be deleted' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'CLOSED' THEN
    RAISE EXCEPTION 'A closed pregnancy episode cannot be changed' USING ERRCODE = 'P0001';
  END IF;
  IF NEW."patientId" <> OLD."patientId" OR NEW."facilityId" <> OLD."facilityId" OR NEW."openedVisitId" <> OLD."openedVisitId" THEN
    RAISE EXCEPTION 'A pregnancy episode cannot move to another patient or visit' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "PregnancyEpisode_closed_is_final" BEFORE UPDATE OR DELETE ON "PregnancyEpisode"
  FOR EACH ROW EXECUTE FUNCTION "PregnancyEpisode_closed_is_final"();

CREATE FUNCTION "AncContact_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ANC contacts cannot be changed or deleted' USING ERRCODE = 'P0001';
END $$;
CREATE TRIGGER "AncContact_immutable" BEFORE UPDATE OR DELETE ON "AncContact"
  FOR EACH ROW EXECUTE FUNCTION "AncContact_immutable"();
