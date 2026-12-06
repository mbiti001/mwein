import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { assignTokens, nairobiDayStart, sortTodayRows, summarizeToday, todayRow } from "@/lib/today-queues";

/**
 * Today & Queues: the facility's visits for the Nairobi day, plus any still open from earlier
 * (Mwein runs 24 hours). Identity and workflow state only; no clinical content. Facility-scoped,
 * access-audited, and capped so a busy day stays light.
 */
const LIMIT = 300;

export async function GET() {
  try {
    const user = await requirePermission("visit.read");
    const now = new Date();
    const dayStart = nairobiDayStart(now);
    const visits = await db.visit.findMany({
      where: { facilityId: user.facilityId, OR: [{ arrivedAt: { gte: dayStart } }, { status: { notIn: ["COMPLETED", "CANCELLED"] } }] },
      select: {
        id: true, visitNumber: true, clinic: true, clinicCode: true, visitType: true, priority: true, status: true, arrivedAt: true, completedAt: true,
        patient: { select: { fullName: true, patientNumber: true } },
        queues: { select: { servicePoint: true, status: true, enteredAt: true, startedAt: true, completedAt: true }, orderBy: { enteredAt: "asc" } },
        encounters: { select: { clinician: { select: { displayName: true } } }, orderBy: { createdAt: "desc" }, take: 1 },
        dispositionRecord: { select: { outcome: true } },
        cancellation: { select: { id: true } },
        _count: { select: { orders: { where: { type: { in: ["LABORATORY", "IMAGING"] }, status: { in: ["REQUESTED", "IN_PROGRESS"] } } } } },
      },
      orderBy: { arrivedAt: "desc" },
      take: LIMIT,
    });
    const rows = sortTodayRows(assignTokens(visits.map(visit => todayRow({
      ...visit,
      clinician: visit.encounters[0]?.clinician.displayName ?? null,
      pendingInvestigations: visit._count.orders,
      disposition: visit.dispositionRecord?.outcome ?? null,
      cancelled: Boolean(visit.cancellation),
    }, now))));
    await recordDisclosure(user, "TODAY_QUEUES", rows.map(row => row.id));
    return privateJson({ generatedAt: now.toISOString(), dayStart: dayStart.toISOString(), truncated: visits.length === LIMIT, rows, summary: summarizeToday(rows) });
  } catch (error) { return apiError(error); }
}
