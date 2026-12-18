import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { growthSchema } from "@/lib/immunization";
import { saveGrowth } from "@/lib/immunization-db";
import { dateInTimeZone } from "@/lib/pregnancy-dating";
import { workflowTransaction } from "@/lib/workflow-transaction";

/** Save the child's growth measurements for this visit. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("encounter.write");
    const { id } = await params;
    const input = growthSchema.parse(await request.json());
    const today = dateInTimeZone(new Date(), user.facility.timezone);
    const growth = await workflowTransaction(tx => saveGrowth(tx, { facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId, today }, id, input));
    return privateJson({ growth });
  } catch (error) {
    return apiError(error);
  }
}
