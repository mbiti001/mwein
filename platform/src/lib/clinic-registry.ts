import { z } from "zod";

/**
 * Clinic registry (MWEIN_HMIS §4). Each facility gets these rows. Only clinics with a working
 * clinical workflow have a check-in name and start active. CWC, FP and NCD are registered but
 * stay inactive with no check-in name: their modules are later phases and need clinical
 * approval before they open. Tariff codes are the existing consultation catalogue codes, so
 * check-in charges exactly what it charged before the registry existed.
 */
export type ClinicSeed = {
  code: string;
  name: string;
  department: string;
  checkInName: string | null;
  parentCode?: string;
  operatingHours?: string;
  population?: string;
};

const OUTPATIENT = "Outpatient Services";
const SPECIALIZED = "Specialized clinics";

export const CLINIC_REGISTRY_SEED: readonly ClinicSeed[] = [
  { code: "OPD", name: "General Outpatient Clinic", department: OUTPATIENT, checkInName: "Outpatient", operatingHours: "24 hours", population: "All ages" },
  { code: "ANC", name: "Antenatal Care", department: SPECIALIZED, checkInName: "ANC" },
  { code: "PNC", name: "Postnatal Care", department: SPECIALIZED, checkInName: "MCH / PNC" },
  { code: "CWC", name: "Child Welfare and Immunization", department: SPECIALIZED, checkInName: null },
  { code: "FP", name: "Family Planning", department: SPECIALIZED, checkInName: null },
  { code: "NCD", name: "Non-Communicable Diseases", department: SPECIALIZED, checkInName: null },
  { code: "DM", name: "Diabetes Mellitus", department: SPECIALIZED, checkInName: "Diabetes", parentCode: "NCD" },
  { code: "HTN", name: "Hypertension", department: SPECIALIZED, checkInName: "HTN", parentCode: "NCD" },
  { code: "DIALYSIS", name: "Dialysis", department: SPECIALIZED, checkInName: "Dialysis" },
  { code: "CANCER", name: "Cancer care", department: SPECIALIZED, checkInName: "Cancer care" },
  { code: "SICKLE_CELL", name: "Sickle-cell care", department: SPECIALIZED, checkInName: "Sickle-cell care" },
  { code: "PAEDS", name: "Paediatrics", department: OUTPATIENT, checkInName: "Paediatrics" },
  { code: "WALKIN", name: "Walk-in", department: OUTPATIENT, checkInName: "Walk-in" },
  { code: "REFILL", name: "Medicine refill", department: OUTPATIENT, checkInName: "Medicine refill" },
  { code: "EMERGENCY", name: "Emergency", department: "Emergency", checkInName: "Emergency" },
  { code: "OTHER", name: "Other", department: OUTPATIENT, checkInName: "Other" },
];

/** The consultation tariff code check-in has always used for a clinic name. */
export function legacyTariffCode(checkInName: string) {
  return `CONSULT-${checkInName.toUpperCase()}`;
}

/** Rows to create for a facility, in display order. */
export function clinicSeedRows(facilityId: string) {
  return CLINIC_REGISTRY_SEED.map((seed, index) => ({
    facilityId,
    code: seed.code,
    name: seed.name,
    department: seed.department,
    parentCode: seed.parentCode ?? null,
    checkInName: seed.checkInName,
    tariffCode: seed.checkInName ? legacyTariffCode(seed.checkInName) : null,
    operatingHours: seed.operatingHours ?? null,
    population: seed.population ?? null,
    active: seed.checkInName !== null,
    sortOrder: (index + 1) * 10,
  }));
}

export type RegistryRow = { code: string; checkInName: string | null; tariffCode: string | null; active: boolean };

/**
 * How check-in treats a clinic name. A registered clinic uses its registry tariff code and
 * must be active. A name with no registry row keeps the old behaviour.
 */
export function checkInClinic(rows: readonly RegistryRow[], clinic: string) {
  const row = rows.find(item => item.checkInName === clinic);
  if (!row) return { registered: false as const, code: rows.find(item => item.code === clinic)?.code ?? null, tariffCode: legacyTariffCode(clinic), open: true };
  return { registered: true as const, code: row.code, tariffCode: row.tariffCode ?? legacyTariffCode(clinic), open: row.active };
}

/** Why a clinic may not be switched on, or null when it may. */
export function activationProblem(row: { checkInName: string | null; tariffCode: string | null }, tariffUsable: boolean, emergency = false) {
  if (!row.checkInName) return "This clinic's clinical workflow is not built yet. It can open once its module is built and clinically approved.";
  if (!row.tariffCode) return "Set the consultation tariff code before opening this clinic.";
  if (!tariffUsable && !emergency) return "The tariff code must be an active KES item in Services & pricing.";
  return null;
}

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.union([z.string().trim().max(max), z.null()]).optional().transform(value => value === undefined ? undefined : value ? value : null);

export const clinicUpdateSchema = z.object({
  name: text(80).optional(),
  department: text(80).optional(),
  description: optionalText(500),
  operatingHours: optionalText(120),
  population: optionalText(120),
  tariffCode: z.union([z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9 /_.-]{1,59}$/, "Use the catalogue code, for example CONSULT-OUTPATIENT"), z.null()]).optional(),
  active: z.boolean().optional(),
  reason: z.string().trim().min(5).max(300),
}).strict();
