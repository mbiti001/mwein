import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { recordDeliverySchema } from "@/lib/pnc";
import { recordDeliveryWithoutAnc } from "@/lib/pnc-db";
import { dateInTimeZone } from "@/lib/pregnancy-dating";
import { workflowTransaction } from "@/lib/workflow-transaction";

/**
 * Record a delivery at the mother's MCH / PNC visit when she has no ANC pregnancy at this
 * facility (MWEIN_HMIS §6). Her postnatal visits and her babies then link to it.
 */
export async function POST(request: Request) {
  try {
    const user = await requirePermission("encounter.write");
    const record = recordDeliverySchema.parse(await request.json());
    const today = dateInTimeZone(new Date(), user.facility.timezone);
    const result = await workflowTransaction(tx => recordDeliveryWithoutAnc(tx, {
      facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId, today, record,
    }));
    return privateJson(result, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
