import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { apiError, privateJson } from "@/lib/http";
import { dateInTimeZone } from "@/lib/pregnancy-dating";
import { nextAncContact } from "@/lib/care-schedules";
import { activeScheduleItems } from "@/lib/care-schedules-db";
import { gestationOn, inRegisterView, REGISTER_VIEWS, registerFlags, type RegisterContact } from "@/lib/anc-episodes";

const LIMIT = 200;
const day = (value: Date | null) => value ? value.toISOString().slice(0, 10) : null;

const contactSelect = {
  where: { visit: { status: { not: "CANCELLED" as const } } },
  select: {
    visit: {
      select: {
        id: true, visitNumber: true, arrivedAt: true,
        encounters: {
          where: { servicePointRecord: { isNot: null } },
          orderBy: { createdAt: "desc" as const }, take: 1,
          select: { servicePointRecord: { select: { riskLevel: true, followUpAt: true } } },
        },
      },
    },
  },
};

/**
 * ANC register and pregnancy dashboard (MWEIN_HMIS §5). Lists open pregnancies with what the
 * clinicians recorded; flags are derived from that record, never from an unapproved schedule.
 * When the facility has switched an ANC schedule on, each pregnancy also shows its next scheduled
 * contact.
 */
export async function GET(request: Request) {
  try {
    const user = await requirePermission("clinical.summary.read");
    const view = z.enum(REGISTER_VIEWS).catch("active").parse(new URL(request.url).searchParams.get("view") ?? "active");
    const today = dateInTimeZone(new Date(), user.facility.timezone);
    const closedSince = new Date(Date.now() - 365 * 86_400_000);
    const [active, closed, schedule] = await Promise.all([
      db.pregnancyEpisode.findMany({
        where: { facilityId: user.facilityId, status: "ACTIVE", source: "ANC" },
        orderBy: [{ estimatedDeliveryDate: "asc" }, { id: "asc" }],
        select: {
          id: true, openedAt: true, estimatedDeliveryDate: true, gravida: true, para: true,
          patient: { select: { id: true, patientNumber: true, fullName: true } },
          contacts: contactSelect,
        },
      }),
      db.pregnancyEpisode.findMany({
        where: { facilityId: user.facilityId, status: "CLOSED", source: "ANC", closedAt: { gte: closedSince } },
        orderBy: [{ closedAt: "desc" }, { id: "asc" }],
        take: view === "closed" ? LIMIT + 1 : 0,
        select: {
          id: true, openedAt: true, estimatedDeliveryDate: true, gravida: true, para: true, outcome: true, outcomeDate: true, closedAt: true,
          patient: { select: { id: true, patientNumber: true, fullName: true } },
          _count: { select: { contacts: { where: { visit: { status: { not: "CANCELLED" } } } } } },
        },
      }),
      activeScheduleItems(db, user.facilityId, "ANC"),
    ]);
    const rows = active.flatMap(episode => {
      const contacts: RegisterContact[] = episode.contacts
        .map(({ visit }) => ({
          visitId: visit.id, visitNumber: visit.visitNumber, date: dateInTimeZone(visit.arrivedAt, user.facility.timezone),
          arrivedAt: visit.arrivedAt.getTime(),
          riskLevel: visit.encounters[0]?.servicePointRecord?.riskLevel ?? null,
          followUpAt: day(visit.encounters[0]?.servicePointRecord?.followUpAt ?? null),
        }))
        .sort((a, b) => a.arrivedAt - b.arrivedAt || a.visitId.localeCompare(b.visitId))
        .map(({ arrivedAt: _arrivedAt, ...contact }) => contact);
      // A pregnancy whose only contacts were cancelled has no ANC record to show.
      if (!contacts.length) return [];
      const edd = day(episode.estimatedDeliveryDate)!;
      const flags = registerFlags(edd, contacts, today);
      const latest = contacts.at(-1)!;
      return [{
        id: episode.id, patient: episode.patient, registeredOn: dateInTimeZone(episode.openedAt, user.facility.timezone),
        estimatedDeliveryDate: edd, gestationToday: gestationOn(edd, today), gravida: episode.gravida!, para: episode.para!,
        contacts: contacts.length, lastContact: latest.date, lastVisitId: latest.visitId, latestRisk: [...contacts].reverse().find(item => item.riskLevel)?.riskLevel ?? null,
        nextContact: latest.followUpAt, flags,
        nextScheduled: schedule ? nextAncContact(edd, latest.date, today, schedule.items) : null,
      }];
    });
    const summary = {
      active: rows.length,
      highRisk: rows.filter(row => row.flags.highRisk).length,
      overdue: rows.filter(row => row.flags.overdue).length,
      pastEdd: rows.filter(row => row.flags.pastEdd).length,
    };
    const listed = view === "closed" ? [] : rows.filter(row => inRegisterView(view, row.flags));
    const closedRows = closed.slice(0, LIMIT).map(episode => ({
      id: episode.id, patient: episode.patient, registeredOn: dateInTimeZone(episode.openedAt, user.facility.timezone),
      estimatedDeliveryDate: day(episode.estimatedDeliveryDate)!, gravida: episode.gravida!, para: episode.para!,
      outcome: episode.outcome!, outcomeDate: day(episode.outcomeDate), closedOn: dateInTimeZone(episode.closedAt!, user.facility.timezone),
      contacts: episode._count.contacts,
    }));
    const episodes = listed.slice(0, LIMIT);
    await recordDisclosure(user, "ANC_REGISTER", view === "closed" ? closedRows.map(row => row.id) : episodes.map(row => row.id));
    return privateJson({
      today, view, summary, scheduleActive: Boolean(schedule),
      episodes: view === "closed" ? [] : episodes,
      closed: closedRows,
      truncated: view === "closed" ? closed.length > LIMIT : listed.length > LIMIT,
    });
  } catch (error) {
    return apiError(error);
  }
}
