import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { apiError, privateJson } from "@/lib/http";
import { childImmunizationRecord } from "@/lib/immunization-db";
import { dateInTimeZone } from "@/lib/pregnancy-dating";

/** A child's immunization record: doses, growth and the schedule status when one is switched on. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("clinical.summary.read");
    const { id } = await params;
    const today = dateInTimeZone(new Date(), user.facility.timezone);
    const record = await childImmunizationRecord(db, user.facilityId, id, today);
    await recordDisclosure(user, "IMMUNIZATION_RECORD", [id]);
    return privateJson({ today, ...record });
  } catch (error) {
    return apiError(error);
  }
}
