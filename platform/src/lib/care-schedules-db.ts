import type { Prisma } from "@prisma/client";
import type { ScheduleItem, ScheduleKind } from "@/lib/care-schedules";

type Reader = Pick<Prisma.TransactionClient, "careSchedule">;

export const scheduleItemSelect = {
  id: true, sortOrder: true, label: true, dueDay: true, windowStartDay: true, windowEndDay: true,
  vaccineCode: true, vaccineName: true, doseNumber: true, route: true, site: true, optional: true, note: true,
} as const;

/** The items of the facility's switched-on schedule of this kind, or null when none is on. */
export async function activeScheduleItems(client: Reader, facilityId: string, kind: ScheduleKind) {
  const schedule = await client.careSchedule.findFirst({
    where: { facilityId, kind, status: "ACTIVE" },
    select: { id: true, version: true, items: { orderBy: { sortOrder: "asc" }, select: scheduleItemSelect } },
  });
  return schedule;
}

export function itemRows(scheduleId: string, items: ScheduleItem[]) {
  return items.map((item, index) => ({ scheduleId, sortOrder: index + 1, ...item }));
}
