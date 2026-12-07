import { Prisma } from "@prisma/client";
import { requirePermission } from "@/lib/auth";
import { appendAudit, auditValueFingerprint } from "@/lib/audit";
import { db } from "@/lib/db";
import { apiError, privateJson } from "@/lib/http";
import { activationProblem, clinicUpdateSchema } from "@/lib/clinic-registry";
import { facilityClinics } from "@/lib/clinic-registry-db";

const fail = (message: string, status = 422): never => { throw Object.assign(new Error(message), { status }); };

/**
 * Change a clinic's details, tariff code or whether it takes check-ins. The code and check-in
 * name never change. Emergency can never be switched off. Every change is audited with its reason.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ code: string }> }) {
  try {
    const user = await requirePermission("admin.catalog");
    const { code } = await params;
    const input = clinicUpdateSchema.parse(await request.json());
    const clinic = await db.$transaction(async tx => {
      const current = (await facilityClinics(tx, user.facilityId)).find(item => item.code === code) ?? fail("Clinic not found", 404);
      const { reason, ...changes } = input;
      const next = { ...current, ...Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined)) };
      if (current.code === "EMERGENCY" && next.active === false) fail("Emergency cannot be switched off. Emergency patients are never turned away.");
      if (next.active) {
        const tariff = next.tariffCode ? await tx.catalogItem.findUnique({ where: { facilityId_code: { facilityId: user.facilityId, code: next.tariffCode } }, select: { active: true, currency: true } }) : null;
        const problem = activationProblem(next, Boolean(tariff?.active && tariff.currency === "KES"), current.code === "EMERGENCY");
        if (problem) fail(problem);
      }
      const updated = await tx.clinicService.update({ where: { id: current.id }, data: { ...changes, updatedById: user.id } });
      await appendAudit(tx, {
        facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId,
        action: "CLINIC_SERVICE_UPDATED", entityType: "ClinicService", entityId: updated.id, reason,
        beforeHash: auditValueFingerprint({ name: current.name, department: current.department, description: current.description, operatingHours: current.operatingHours, population: current.population, tariffCode: current.tariffCode, active: current.active }),
        afterHash: auditValueFingerprint({ name: updated.name, department: updated.department, description: updated.description, operatingHours: updated.operatingHours, population: updated.population, tariffCode: updated.tariffCode, active: updated.active }),
      });
      return updated;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return privateJson({ clinic: { code: clinic.code, name: clinic.name, active: clinic.active, tariffCode: clinic.tariffCode, updatedAt: clinic.updatedAt } });
  } catch (error) {
    return apiError(error);
  }
}
