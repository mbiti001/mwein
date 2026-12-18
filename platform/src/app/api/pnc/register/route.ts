import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { apiError, privateJson } from "@/lib/http";
import { dateInTimeZone } from "@/lib/pregnancy-dating";
import { nextPncContact } from "@/lib/care-schedules";
import { activeScheduleItems } from "@/lib/care-schedules-db";
import { daysBetween, POSTNATAL_REVIEW_TYPES } from "@/lib/pnc";

const LIMIT = 200;
const day = (value: Date | null | undefined) => value ? value.toISOString().slice(0, 10) : null;
const person = { select: { id: true, patientNumber: true, fullName: true } } as const;

/**
 * Postnatal register (MWEIN_HMIS §6). "deliveries": deliveries of the last 12 months with their
 * linked babies and postnatal contacts. "visits": every postnatal attendance of the last 12
 * months, one line each, including mothers whose delivery is not recorded here. When the facility
 * has switched a postnatal schedule on, each delivery also shows its next scheduled contact.
 */
export async function GET(request: Request) {
  try {
    const user = await requirePermission("clinical.summary.read");
    const view = z.enum(["deliveries", "visits"]).catch("deliveries").parse(new URL(request.url).searchParams.get("view") ?? "deliveries");
    const timeZone = user.facility.timezone;
    const today = dateInTimeZone(new Date(), timeZone);
    const since = new Date(Date.now() - 365 * 86_400_000);

    const schedule = await activeScheduleItems(db, user.facilityId, "PNC");
    const deliveries = await db.pregnancyEpisode.findMany({
      where: { facilityId: user.facilityId, outcome: "DELIVERED", outcomeDate: { gte: since } },
      orderBy: [{ outcomeDate: "desc" }, { id: "asc" }],
      take: LIMIT + 1,
      select: {
        id: true, source: true, outcomeDate: true, deliveryMode: true, deliveryPlace: true, liveBirths: true, stillbirths: true,
        patient: person,
        newborns: { orderBy: { createdAt: "asc" }, select: { newborn: person } },
        pncContacts: {
          where: { visit: { status: { not: "CANCELLED" } } },
          select: { patientId: true, visit: { select: { arrivedAt: true, encounters: { where: { servicePointRecord: { isNot: null } }, orderBy: { createdAt: "desc" }, take: 1, select: { servicePointRecord: { select: { followUpAt: true } } } } } } },
        },
      },
    });
    const deliveryRows = deliveries.slice(0, LIMIT).map(delivery => {
      const contacts = delivery.pncContacts.map(({ patientId, visit }) => ({ patientId, at: visit.arrivedAt, followUpAt: day(visit.encounters[0]?.servicePointRecord?.followUpAt) }))
        .sort((a, b) => a.at.getTime() - b.at.getTime());
      const latest = contacts.at(-1);
      // Mother and each baby have their own follow-up: take each person's latest contact.
      const latestPerPerson = [...new Map(contacts.map(contact => [contact.patientId, contact])).values()];
      const followUps = latestPerPerson.map(contact => contact.followUpAt).filter((date): date is string => Boolean(date)).sort();
      const deliveryDate = day(delivery.outcomeDate)!;
      return {
        id: delivery.id, source: delivery.source, mother: delivery.patient, deliveryDate, daysSinceDelivery: daysBetween(deliveryDate, today),
        deliveryMode: delivery.deliveryMode, deliveryPlace: delivery.deliveryPlace, liveBirths: delivery.liveBirths, stillbirths: delivery.stillbirths,
        newborns: delivery.newborns.map(item => item.newborn),
        babiesToLink: Math.max(0, (delivery.liveBirths ?? 0) - delivery.newborns.length),
        pncContacts: contacts.length, lastContact: latest ? dateInTimeZone(latest.at, timeZone) : null,
        nextContact: followUps[0] ?? null, overdue: followUps.some(date => date < today),
        nextScheduled: schedule ? nextPncContact(deliveryDate, latest ? dateInTimeZone(latest.at, timeZone) : null, today, schedule.items) : null,
      };
    });

    let visitRows: unknown[] = [];
    let visitsTruncated = false;
    if (view === "visits") {
      const records = await db.servicePointRecord.findMany({
        where: {
          servicePoint: "MCH_PNC",
          OR: POSTNATAL_REVIEW_TYPES.map(type => ({ data: { path: ["reviewType"], equals: type } })),
          encounter: { visit: { facilityId: user.facilityId, status: { not: "CANCELLED" }, arrivedAt: { gte: since } } },
        },
        orderBy: [{ encounter: { visit: { arrivedAt: "desc" } } }, { id: "asc" }],
        take: LIMIT + 1,
        select: {
          id: true, data: true, riskLevel: true, followUpAt: true,
          encounter: { select: { visit: { select: { id: true, visitNumber: true, arrivedAt: true, patient: person, pncContact: { select: { episode: { select: { outcomeDate: true, patient: person } } } } } } } },
        },
      });
      visitsTruncated = records.length > LIMIT;
      visitRows = records.slice(0, LIMIT).map(record => {
        const visit = record.encounter.visit;
        const data = record.data as Record<string, unknown>;
        const visitDate = dateInTimeZone(visit.arrivedAt, timeZone);
        const linked = visit.pncContact?.episode;
        const recordedDelivery = typeof data.deliveryDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.deliveryDate) ? data.deliveryDate : null;
        const deliveryDate = day(linked?.outcomeDate) ?? recordedDelivery;
        return {
          id: record.id, visitId: visit.id, visitNumber: visit.visitNumber, date: visitDate, patient: visit.patient,
          reviewType: String(data.reviewType), deliveryDate, deliverySource: linked ? "LINKED" : recordedDelivery ? "RECORDED_AT_VISIT" : null,
          daysPostpartum: deliveryDate ? daysBetween(deliveryDate, visitDate) : null,
          mother: linked && linked.patient.id !== visit.patient.id ? linked.patient : null,
          riskLevel: record.riskLevel, nextContact: day(record.followUpAt),
        };
      });
    }

    const summary = {
      deliveries: deliveryRows.length,
      babiesToLink: deliveryRows.reduce((sum, row) => sum + row.babiesToLink, 0),
      noPncContact: deliveryRows.filter(row => row.pncContacts === 0).length,
      overdue: deliveryRows.filter(row => row.overdue).length,
    };
    const disclosed = view === "visits" ? (visitRows as { id: string }[]).map(row => row.id) : deliveryRows.map(row => row.id);
    await recordDisclosure(user, "PNC_REGISTER", disclosed);
    return privateJson({
      today, view, summary, scheduleActive: Boolean(schedule),
      deliveries: view === "deliveries" ? deliveryRows : [],
      visits: visitRows,
      truncated: view === "visits" ? visitsTruncated : deliveries.length > LIMIT,
    });
  } catch (error) {
    return apiError(error);
  }
}
