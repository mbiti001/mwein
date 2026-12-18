import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { recordDoseSchema } from "@/lib/immunization";
import { recordDose } from "@/lib/immunization-db";
import { dateInTimeZone } from "@/lib/pregnancy-dating";
import { workflowTransaction } from "@/lib/workflow-transaction";

/** Record a vaccine dose at a Child Welfare (or MCH / PNC) visit (MWEIN_HMIS §7). */
export async function POST(request: Request) {
  try {
    const user = await requirePermission("encounter.write");
    const input = recordDoseSchema.parse(await request.json());
    const today = dateInTimeZone(new Date(), user.facility.timezone);
    const dose = await workflowTransaction(tx => recordDose(tx, { facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId, today }, input));
    return privateJson({ dose }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
