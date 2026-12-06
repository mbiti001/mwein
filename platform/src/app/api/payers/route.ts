import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requirePermission } from "@/lib/auth";
import { apiError, privateJson } from "@/lib/http";
import { appendAudit } from "@/lib/audit";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { payerCreateSchema } from "@/lib/payer-coverage";

// The payer register is facility configuration, not patient data. Check-in, billing and
// finance staff all read it to select cover.
export async function GET() {
  try {
    const user = await requirePermission("visit.read");
    const payers = await db.payerRecord.findMany({
      where: { facilityId: user.facilityId },
      orderBy: [{ type: "asc" }, { name: "asc" }],
      select: {
        id: true, code: true, name: true, type: true, active: true, notes: true,
        contributionRules: { orderBy: { approvedAt: "desc" }, select: { id: true, fund: true, reason: true, evidenceReference: true, notes: true, active: true, approvedAt: true, retiredAt: true, retiredReason: true, approvedBy: { select: { displayName: true } } } },
      },
    });
    await recordDisclosure(user, "PAYER_REGISTER", payers.map((payer) => payer.id));
    return privateJson({ payers });
  } catch (error) {
    return apiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requirePermission("payers.manage");
    const input = payerCreateSchema.parse(await request.json());
    if (input.code === "SHA") throw Object.assign(new Error("SHA is registered by the system; choose another code"), { status: 422 });
    const payer = await db.$transaction(async (tx) => {
      const created = await tx.payerRecord.create({ data: { facilityId: user.facilityId, code: input.code, name: input.name, type: input.type, notes: input.notes, createdById: user.id } });
      await appendAudit(tx, { userId: user.id, sessionId: user.sessionId, action: "PAYER_REGISTERED", entityType: "Payer", entityId: created.id, afterHash: `${created.code}:${created.type}` });
      return created;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return privateJson({ payer }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
