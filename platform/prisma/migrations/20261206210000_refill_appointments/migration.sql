-- Refill appointments: an appointment booked by pharmacy for the next authorised refill.
ALTER TABLE "Appointment" ADD COLUMN "refillPrescriptionId" UUID;
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_refillPrescriptionId_fkey"
  FOREIGN KEY ("refillPrescriptionId") REFERENCES "Prescription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- A refill appointment is always in the refill clinic.
ALTER TABLE "Appointment" ADD CONSTRAINT "Appointment_refill_clinic"
  CHECK ("refillPrescriptionId" IS NULL OR "clinic" = 'Medicine refill');
-- At most one open refill appointment per prescription.
CREATE UNIQUE INDEX "Appointment_open_refill_key" ON "Appointment"("refillPrescriptionId") WHERE "status" = 'SCHEDULED' AND "refillPrescriptionId" IS NOT NULL;
