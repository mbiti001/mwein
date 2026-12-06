-- A clinical follow-up date in a signed consultation can be booked as one appointment.
-- The link lets the follow-up worklist stop listing plans that are already booked and lets
-- missed booked follow-ups surface through the existing missed-appointment worklist.

-- AlterTable
ALTER TABLE "Appointment" ADD COLUMN "sourceEncounterId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "Appointment_sourceEncounterId_key" ON "Appointment"("sourceEncounterId");

-- AddForeignKey
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_sourceEncounterId_fkey" FOREIGN KEY ("sourceEncounterId") REFERENCES "Encounter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The source encounter must be a signed consultation for the same patient at the same facility,
-- and once an appointment is linked to a follow-up plan the link cannot be moved or removed.
CREATE OR REPLACE FUNCTION appointment_follow_up_source_consistent() RETURNS trigger AS $$
DECLARE source RECORD;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD."sourceEncounterId" IS NOT NULL AND NEW."sourceEncounterId" IS DISTINCT FROM OLD."sourceEncounterId" THEN
    RAISE EXCEPTION 'appointment follow-up source cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW."sourceEncounterId" IS NULL OR (TG_OP = 'UPDATE' AND NEW."sourceEncounterId" IS NOT DISTINCT FROM OLD."sourceEncounterId"
      AND NEW."patientId" = OLD."patientId" AND NEW."facilityId" = OLD."facilityId") THEN
    RETURN NEW;
  END IF;
  SELECT e."status", v."patientId", v."facilityId" INTO source
    FROM "Encounter" e JOIN "Visit" v ON v."id" = e."visitId" WHERE e."id" = NEW."sourceEncounterId";
  IF NOT FOUND OR source."status" NOT IN ('SIGNED', 'CORRECTED') OR source."patientId" <> NEW."patientId" OR source."facilityId" <> NEW."facilityId" THEN
    RAISE EXCEPTION 'appointment follow-up source must be a signed encounter for the same patient and facility' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER appointment_follow_up_source_consistent
  BEFORE INSERT OR UPDATE OF "sourceEncounterId", "patientId", "facilityId" ON "Appointment"
  FOR EACH ROW EXECUTE FUNCTION appointment_follow_up_source_consistent();
