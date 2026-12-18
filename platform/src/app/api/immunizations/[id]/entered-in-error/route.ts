import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { enteredInErrorSchema } from "@/lib/immunization";
import { markDoseEnteredInError } from "@/lib/immunization-db";
import { dateInTimeZone } from "@/lib/pregnancy-dating";
import { workflowTransaction } from "@/lib/workflow-transaction";

/** Mark a recorded dose entered in error, with the reason. The record is kept. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("encounter.write");
    const { id } = await params;
    const { reason } = enteredInErrorSchema.parse(await request.json());
    const today = dateInTimeZone(new Date(), user.facility.timezone);
    await workflowTransaction(tx => markDoseEnteredInError(tx, { facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId, today }, id, reason));
    return privateJson({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
