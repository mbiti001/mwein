import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { apiError, privateJson } from "@/lib/http";
import { facilityClinics } from "@/lib/clinic-registry-db";

/** The facility's clinic registry. Configuration, not patient data: every signed-in role reads it to check patients in. */
export async function GET() {
  try {
    const user = await requirePermission("visit.read");
    const clinics = await facilityClinics(db, user.facilityId);
    return privateJson({
      clinics: clinics.map(clinic => ({
        code: clinic.code, name: clinic.name, department: clinic.department, description: clinic.description,
        parentCode: clinic.parentCode, checkInName: clinic.checkInName, tariffCode: clinic.tariffCode, consultationRule: clinic.consultationRule,
        operatingHours: clinic.operatingHours, population: clinic.population, active: clinic.active, updatedAt: clinic.updatedAt,
      })),
    });
  } catch (error) {
    return apiError(error);
  }
}
