import { z } from "zod";

/**
 * Clinic registry (MWEIN_HMIS §4). Each facility gets these rows. Only clinics with a working
 * clinical workflow have a check-in name and start active. CWC and NCD are registered but stay
 * inactive with no check-in name: their modules are later phases and need clinical approval
 * before they open. Family Planning opens with its consultation rule (owner's instruction,
 * prices confirmed 2026-12-06). Tariff codes are the existing consultation catalogue codes, so
 * check-in charges exactly what it charged before the registry existed.
 */
/**
 * When a clinic posts its consultation fee. Every clinic charges at check-in, except Family
 * Planning (owner rule): walk-ins pay no consultation unless a clinician records that one was
 * needed, with a reason. Either way a visit carries at most one consultation fee.
 */
export const CONSULTATION_RULES = ["AT_CHECK_IN", "ON_CLINICIAN_REQUEST"] as const;
export type ConsultationRule = (typeof CONSULTATION_RULES)[number];

export type ClinicSeed = {
  code: string;
  name: string;
  department: string;
  checkInName: string | null;
  tariffCode?: string;
  consultationRule?: ConsultationRule;
  parentCode?: string;
  operatingHours?: string;
  population?: string;
  /** Registered with its check-in name but closed until an administrator sets its price and opens it. */
  startsClosed?: boolean;
};

const OUTPATIENT = "Outpatient Services";
const SPECIALIZED = "Specialized clinics";

export const CLINIC_REGISTRY_SEED: readonly ClinicSeed[] = [
  { code: "OPD", name: "General Outpatient Clinic", department: OUTPATIENT, checkInName: "Outpatient", operatingHours: "24 hours", population: "All ages" },
  { code: "ANC", name: "Antenatal Care", department: SPECIALIZED, checkInName: "ANC" },
  { code: "PNC", name: "Postnatal Care", department: SPECIALIZED, checkInName: "MCH / PNC" },
  { code: "CWC", name: "Child Welfare and Immunization", department: SPECIALIZED, checkInName: "Child Welfare", tariffCode: "CONSULT-CWC", population: "Children under 5", startsClosed: true },
  { code: "FP", name: "Family Planning", department: SPECIALIZED, checkInName: "Family Planning", tariffCode: "CONSULT-FAMILY PLANNING", consultationRule: "ON_CLINICIAN_REQUEST" },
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
    tariffCode: seed.tariffCode ?? (seed.checkInName ? legacyTariffCode(seed.checkInName) : null),
    consultationRule: seed.consultationRule ?? "AT_CHECK_IN",
    operatingHours: seed.operatingHours ?? null,
    population: seed.population ?? null,
    active: seed.checkInName !== null && !seed.startsClosed,
    sortOrder: (index + 1) * 10,
  }));
}

export type RegistryRow = { code: string; checkInName: string | null; tariffCode: string | null; active: boolean; consultationRule?: string | null };

/**
 * How check-in treats a clinic name. A registered clinic uses its registry tariff code and
 * must be active. A name with no registry row keeps the old behaviour.
 */
export function checkInClinic(rows: readonly RegistryRow[], clinic: string) {
  const row = rows.find(item => item.checkInName === clinic);
  if (!row) return { registered: false as const, code: rows.find(item => item.code === clinic)?.code ?? null, tariffCode: legacyTariffCode(clinic), open: true, consultationAtCheckIn: true };
  return { registered: true as const, code: row.code, tariffCode: row.tariffCode ?? legacyTariffCode(clinic), open: row.active, consultationAtCheckIn: row.consultationRule !== "ON_CLINICIAN_REQUEST" };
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

export const CLINICIAN_CONSULTATION_REASON_MIN = 10;

/** A clinician's request to add the consultation fee to a clinic that charges only on request. */
export const consultationChargeSchema = z.object({
  reason: z.string().trim().min(CLINICIAN_CONSULTATION_REASON_MIN, "Say why a consultation was needed (at least 10 characters)").max(300),
}).strict();
