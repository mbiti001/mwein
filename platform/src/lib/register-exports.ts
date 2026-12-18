import { z } from "zod";

/**
 * Register exports (MWEIN_HMIS §12): the MOH 405 ANC register and the postnatal register, one row
 * per attendance, as Excel. The official column lists could not be verified when this was built,
 * so each layout ships as a draft laid out as the register normally appears. A reviewer compares it
 * with the printed register in use and verifies it; until then every file says it is a draft.
 *
 * Columns can only name the source fields below: the export reports what was recorded at each
 * visit and computes no indicators.
 */
export const REGISTER_KINDS = ["ANC_MOH405", "PNC_REGISTER"] as const;
export type RegisterKind = (typeof REGISTER_KINDS)[number];
export const REGISTER_KIND_LABELS: Record<RegisterKind, string> = { ANC_MOH405: "ANC register (MOH 405)", PNC_REGISTER: "Postnatal register" };

type Source = { label: string; description?: string };
const common = {
  visitDate: { label: "Date of visit" },
  serialNumber: { label: "Serial number", description: "Row number in this export" },
  patientNumber: { label: "Patient number" },
  fullName: { label: "Full name" },
  ageYears: { label: "Age (years)", description: "On the day of the visit" },
  residence: { label: "Residence", description: "County, sub-county, ward and village" },
  phone: { label: "Telephone" },
  maritalStatus: { label: "Marital status" },
  weightKg: { label: "Weight (kg)", description: "Latest measured vitals of the visit" },
  heightCm: { label: "Height (cm)", description: "Latest measured vitals of the visit" },
  bloodPressure: { label: "Blood pressure", description: "Systolic/diastolic, latest of the visit" },
  dangerSigns: { label: "Danger signs" },
  riskLevel: { label: "Risk level", description: "As graded by the clinician" },
  nextVisit: { label: "Next visit date", description: "The clinician's follow-up date" },
  carePlan: { label: "Care plan / referral (free text)", description: "Free text: include only if the printed register has a remarks or referral column" },
} satisfies Record<string, Source>;

export const REGISTER_SOURCES = {
  ANC_MOH405: {
    ...common,
    ancVisitNumber: { label: "ANC visit number", description: "1st, 2nd, … contact of this pregnancy at this facility" },
    gravida: { label: "Gravida" },
    parity: { label: "Parity" },
    lmp: { label: "LMP" },
    edd: { label: "EDD" },
    gestationWeeks: { label: "Gestation (weeks)" },
    haemoglobin: { label: "Haemoglobin (g/dL)" },
    syphilisTest: { label: "Syphilis test" },
    hivTest: { label: "HIV test", description: "Sensitive: the export is limited to clinical staff" },
    iptpDose: { label: "IPTp-SP" },
    tetanusDose: { label: "Td/TT" },
    ifas: { label: "Iron and folic acid (IFAS)" },
    llin: { label: "LLIN" },
  },
  PNC_REGISTER: {
    ...common,
    client: { label: "Mother or baby" },
    reviewType: { label: "Review type" },
    mother: { label: "Mother (for a baby)", description: "Name and number of the linked mother" },
    deliveryDate: { label: "Date of delivery" },
    daysPostpartum: { label: "Days since delivery" },
    deliveryPlace: { label: "Place of delivery", description: "From the recorded delivery" },
    deliveryMode: { label: "Mode of delivery", description: "From the recorded delivery" },
    pncVisitNumber: { label: "Postnatal visit number", description: "1st, 2nd, … postnatal contact of this person for this delivery" },
    maternalWellbeing: { label: "Mother's condition" },
    newbornWellbeing: { label: "Baby's condition" },
    feeding: { label: "Feeding" },
    familyPlanning: { label: "Family planning" },
  },
} as const satisfies Record<RegisterKind, Record<string, Source>>;
export type RegisterSource<K extends RegisterKind> = keyof (typeof REGISTER_SOURCES)[K] & string;

const column = (source: string, heading: string) => ({ source, heading });

/** Standard drafts, laid out as the registers normally appear. Every heading must be checked. */
export const STANDARD_LAYOUTS: Record<RegisterKind, { title: string; sourceNote: string; columns: { source: string; heading: string }[] }> = {
  ANC_MOH405: {
    title: "ANC register (MOH 405): standard draft layout",
    sourceNote: "Draft laid out as the MOH 405 antenatal register commonly appears. The official column list could not be verified when this was built. Compare every heading and its order with the printed MOH 405 in use (note its version year) before verifying. Columns the register has but the system does not record are left out.",
    columns: [
      column("visitDate", "Date of visit"), column("serialNumber", "Serial No."), column("patientNumber", "ANC / patient No."), column("ancVisitNumber", "No. of ANC visit"),
      column("fullName", "Full names"), column("ageYears", "Age (years)"), column("residence", "Residence (county, sub-county, ward, village)"), column("phone", "Telephone No."),
      column("maritalStatus", "Marital status"), column("gravida", "Gravida"), column("parity", "Parity"), column("lmp", "LMP"), column("edd", "EDD"),
      column("gestationWeeks", "Gestation (weeks)"), column("weightKg", "Weight (kg)"), column("heightCm", "Height (cm)"), column("bloodPressure", "Blood pressure"),
      column("haemoglobin", "Hb (g/dL)"), column("syphilisTest", "Syphilis test"), column("hivTest", "HIV test"), column("iptpDose", "IPTp-SP"),
      column("tetanusDose", "Td/TT"), column("ifas", "IFAS"), column("llin", "LLIN"), column("dangerSigns", "Danger signs"), column("riskLevel", "Risk level"),
      column("nextVisit", "Next visit"),
    ],
  },
  PNC_REGISTER: {
    title: "Postnatal register: standard draft layout",
    sourceNote: "Draft laid out as the MOH postnatal register commonly appears. The official column list could not be verified when this was built. Compare every heading and its order with the printed postnatal register in use (note its form number and version year) before verifying.",
    columns: [
      column("visitDate", "Date of visit"), column("serialNumber", "Serial No."), column("patientNumber", "PNC / patient No."), column("fullName", "Full names"),
      column("client", "Mother / baby"), column("mother", "Mother (for baby)"), column("ageYears", "Age (years)"), column("residence", "Residence (county, sub-county, ward, village)"),
      column("phone", "Telephone No."), column("deliveryDate", "Date of delivery"), column("deliveryPlace", "Place of delivery"), column("deliveryMode", "Mode of delivery"),
      column("daysPostpartum", "Days after delivery"), column("pncVisitNumber", "No. of PNC visit"), column("weightKg", "Weight (kg)"), column("bloodPressure", "Blood pressure"),
      column("maternalWellbeing", "Mother's condition"), column("newbornWellbeing", "Baby's condition"), column("feeding", "Feeding"), column("dangerSigns", "Danger signs"),
      column("familyPlanning", "Family planning"), column("riskLevel", "Risk level"), column("nextVisit", "Next visit"),
    ],
  },
};

const heading = z.string().trim().min(1, "Give every column a heading").max(80, "Keep headings to 80 characters");
export const columnsSchemaFor = (kind: RegisterKind) => z.array(z.object({
  source: z.enum(Object.keys(REGISTER_SOURCES[kind]) as [string, ...string[]], "Choose a field the system records"),
  heading,
}).strict()).min(1, "Keep at least one column").max(80, "At most 80 columns").superRefine((columns, ctx) => {
  const seen = new Set<string>();
  columns.forEach((item, index) => {
    if (seen.has(item.source)) ctx.addIssue({ code: "custom", path: [index, "source"], message: `${REGISTER_SOURCES[kind][item.source as keyof (typeof REGISTER_SOURCES)[typeof kind]]?.label ?? item.source} appears twice` });
    seen.add(item.source);
  });
});
export type LayoutColumn = { source: string; heading: string };

export const createLayoutSchema = z.object({ kind: z.enum(REGISTER_KINDS) }).strict();
export const updateLayoutSchema = z.object({
  title: z.string().trim().min(3).max(120),
  columns: z.array(z.unknown()),
}).strict();
export const verifyLayoutSchema = z.object({
  verificationNote: z.string().trim().min(10, "Say who compared it and with which printed register and version (at least 10 characters)").max(500),
  confirm: z.literal(true, "Confirm that the layout matches the printed register"),
}).strict();

const isoDate = z.iso.date("Use a date in YYYY-MM-DD form");
export const MAX_EXPORT_DAYS = 366;
export const exportQuerySchema = z.object({ from: isoDate, to: isoDate }).refine(value => value.from <= value.to, "The start date must be on or before the end date")
  .refine(value => (Date.parse(value.to) - Date.parse(value.from)) / 86_400_000 < MAX_EXPORT_DAYS, `Export at most ${MAX_EXPORT_DAYS} days at a time`);

/** Whole years between two ISO dates. */
export function ageInYears(dateOfBirth: string | null, on: string, estimated: number | null = null) {
  if (!dateOfBirth) return estimated;
  const [by, bm, bd] = dateOfBirth.split("-").map(Number);
  const [y, m, d] = on.split("-").map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

export function ordinal(n: number) {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suffix}`;
}

/** Text for one cell: plain values only; anything else becomes blank. */
export function cellText(value: unknown): string | number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") return value.trim() || null;
  return null;
}

/** One export row: each column's value from the row's source values, in layout order. */
export function layoutRow(columns: LayoutColumn[], values: Record<string, unknown>) {
  return columns.map(item => cellText(values[item.source]));
}

export const DRAFT_BANNER = "DRAFT LAYOUT – NOT FOR SUBMISSION. Compare the columns with the printed register before using this file.";
