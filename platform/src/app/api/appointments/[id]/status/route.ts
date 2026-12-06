import { Prisma } from "@prisma/client";
import { z } from "zod";
import { appendAudit } from "@/lib/audit";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { apiError, privateJson } from "@/lib/http";
import { appointmentCanBeBooked, appointmentClinics } from "@/lib/appointments";
import { nairobiToday, REFILL_CLINIC, refillBookingWindow } from "@/lib/refills";

const schema = z.union([
  z.object({ action: z.literal("STATUS").optional(), status: z.enum(["CANCELLED", "NO_SHOW"]) }),
  z.object({ action: z.literal("RESCHEDULE"), scheduledAt: z.iso.datetime({ offset: true }), clinic: z.enum(appointmentClinics).optional(), reason: z.string().trim().min(5).max(300) }),
]);

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("visit.create");
    const { id } = await context.params;
    const input = schema.parse(await request.json());
    const appointment = await db.$transaction(async (tx) => {
      const existing = await tx.appointment.findFirst({ where: { id, facilityId: user.facilityId } });
      if (!existing) throw Object.assign(new Error("Appointment not found"), { status: 404 });
      if (!["SCHEDULED", "NO_SHOW"].includes(existing.status))
        throw Object.assign(new Error("Only scheduled or missed appointments can be updated"), { status: 409 });
      if (input.action === "RESCHEDULE") {
        const scheduledAt = new Date(input.scheduledAt);
        if (!appointmentCanBeBooked(scheduledAt)) throw Object.assign(new Error("Choose a future time within the next 90 days"), { status: 422 });
        if (existing.refillPrescriptionId) {
          // A refill appointment stays in the refill clinic and inside the prescriber's refill limits.
          if (input.clinic && input.clinic !== REFILL_CLINIC) throw Object.assign(new Error("A refill appointment stays in the Medicine refill clinic. Book a new appointment for another clinic."), { status: 422 });
          const original = await tx.prescription.findUnique({ where: { id: existing.refillPrescriptionId }, include: { order: { select: { status: true } }, refills: { select: { refillNumber: true, dispenseStatus: true, dispensedAt: true, order: { select: { status: true } } } } } });
          const window = original ? refillBookingWindow(original, original.refills, nairobiToday()) : null;
          if (!window?.bookable) throw Object.assign(new Error(window ? window.reason : "The prescription for this refill was not found"), { status: 409 });
          const day = nairobiToday(scheduledAt);
          if (day < window.from || day > window.to) throw Object.assign(new Error(`Choose a date from ${window.from} to ${window.to} for this refill.`), { status: 422 });
        }
        const updated = await tx.appointment.update({ where: { id }, data: { scheduledAt, clinic: input.clinic || existing.clinic, status: "SCHEDULED", reminderPreparedAt: null } });
        await appendAudit(tx, { userId: user.id, action: "APPOINTMENT_RESCHEDULED", entityType: "Appointment", entityId: id, reason: input.reason, beforeHash: `${existing.scheduledAt.toISOString()}:${existing.clinic}:${existing.status}`, afterHash: `${scheduledAt.toISOString()}:${input.clinic || existing.clinic}:SCHEDULED` });
        return updated;
      }
      if (existing.status !== "SCHEDULED") throw Object.assign(new Error("Only scheduled appointments can be cancelled or marked missed"), { status: 409 });
      if (input.status === "NO_SHOW" && existing.scheduledAt.getTime() > Date.now())
        throw Object.assign(new Error("An appointment cannot be marked missed before its scheduled time"), { status: 422 });
      const updated = await tx.appointment.update({ where: { id }, data: { status: input.status } });
      await appendAudit(tx, { userId: user.id, action: `APPOINTMENT_${input.status}`, entityType: "Appointment", entityId: id, beforeHash: existing.status, afterHash: input.status });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return privateJson({ appointment });
  } catch (error) {
    return apiError(error);
  }
}
