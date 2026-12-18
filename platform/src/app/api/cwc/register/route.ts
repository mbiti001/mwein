import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { addDays, immunizationStatus } from "@/lib/care-schedules";
import { activeScheduleItems } from "@/lib/care-schedules-db";
import { db } from "@/lib/db";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { apiError, privateJson } from "@/lib/http";
import { ageLabel } from "@/lib/immunization";
import { dateInTimeZone } from "@/lib/pregnancy-dating";

const LIMIT = 200;
const VIEWS = ["all", "overdue", "due-week"] as const;
const day = (value: Date | null | undefined) => value ? value.toISOString().slice(0, 10) : null;
const person = { select: { id: true, patientNumber: true, fullName: true } } as const;

/**
 * Child Welfare register (MWEIN_HMIS §7): children under 5 seen at the Child Welfare clinic in the
 * last 24 months, with their mother, last weight and, once an immunization schedule is switched
 * on, the doses overdue and due. Without a schedule no due dates are shown.
 */
export async function GET(request: Request) {
  try {
    const user = await requirePermission("clinical.summary.read");
    const view = z.enum(VIEWS).catch("all").parse(new URL(request.url).searchParams.get("view") ?? "all");
    const timeZone = user.facility.timezone;
    const today = dateInTimeZone(new Date(), timeZone);
    const underFiveSince = new Date(`${addDays(today, -(5 * 365 + 1))}T00:00:00.000Z`);
    const seenSince = new Date(Date.now() - 730 * 86_400_000);
    const children = await db.patient.findMany({
      where: {
        facilityId: user.facilityId, dateOfBirth: { gte: underFiveSince },
        visits: { some: { facilityId: user.facilityId, clinic: "Child Welfare", status: { not: "CANCELLED" }, arrivedAt: { gte: seenSince } } },
      },
      orderBy: [{ dateOfBirth: "asc" }, { id: "asc" }],
      take: 1000,
      select: {
        id: true, patientNumber: true, fullName: true, dateOfBirth: true, sexAtBirth: true,
        birthRecord: { select: { episode: { select: { patient: person } } } },
        relationshipsTo: { where: { relationship: "MOTHER_OF" }, take: 1, select: { patient: person } },
        visits: { where: { clinic: "Child Welfare", status: { not: "CANCELLED" } }, orderBy: { arrivedAt: "desc" }, take: 1, select: { id: true, arrivedAt: true } },
        immunizationDoses: { where: { enteredInErrorAt: null }, select: { vaccineCode: true, doseNumber: true, givenOn: true } },
        growthMeasurements: { orderBy: { measuredOn: "desc" }, take: 1, select: { measuredOn: true, weightKg: true } },
      },
    });
    const schedule = await activeScheduleItems(db, user.facilityId, "IMMUNIZATION");
    const weekAhead = addDays(today, 7);
    const rows = children.map(child => {
      const dateOfBirth = day(child.dateOfBirth)!;
      const status = schedule ? immunizationStatus(dateOfBirth, today, child.immunizationDoses.map(dose => ({ vaccineCode: dose.vaccineCode, doseNumber: dose.doseNumber, givenOn: day(dose.givenOn)! })), schedule.items) : [];
      const overdue = status.filter(row => row.status === "OVERDUE");
      const due = status.filter(row => row.status === "DUE");
      const next = status.find(row => row.status === "DUE" || row.status === "UPCOMING") ?? null;
      const latestGrowth = child.growthMeasurements[0];
      return {
        id: child.id, patient: { id: child.id, patientNumber: child.patientNumber, fullName: child.fullName }, dateOfBirth, age: ageLabel(dateOfBirth, today), sexAtBirth: child.sexAtBirth,
        mother: child.birthRecord?.episode.patient ?? child.relationshipsTo[0]?.patient ?? null,
        lastVisit: child.visits[0] ? dateInTimeZone(child.visits[0].arrivedAt, timeZone) : null, lastVisitId: child.visits[0]?.id ?? null,
        dosesGiven: child.immunizationDoses.length,
        lastWeight: latestGrowth?.weightKg != null ? { kg: Number(latestGrowth.weightKg), on: day(latestGrowth.measuredOn)! } : null,
        overdue: overdue.map(row => row.label), due: due.map(row => row.label),
        nextDose: next ? { label: next.label, dueDate: next.dueDate } : null,
        dueThisWeek: due.length > 0 || Boolean(next && next.dueDate <= weekAhead),
      };
    });
    const summary = { children: rows.length, overdue: rows.filter(row => row.overdue.length).length, dueThisWeek: rows.filter(row => row.dueThisWeek).length };
    const listed = rows
      .filter(row => view === "all" || (view === "overdue" ? row.overdue.length > 0 : row.dueThisWeek))
      .sort((a, b) => b.overdue.length - a.overdue.length || (a.nextDose?.dueDate ?? "9999").localeCompare(b.nextDose?.dueDate ?? "9999") || a.patient.fullName.localeCompare(b.patient.fullName));
    const page = listed.slice(0, LIMIT);
    await recordDisclosure(user, "CWC_REGISTER", page.map(row => row.id));
    return privateJson({ today, view, scheduleActive: Boolean(schedule), summary, children: page, truncated: listed.length > LIMIT || children.length === 1000 });
  } catch (error) {
    return apiError(error);
  }
}
