import ExcelJS from "exceljs";
import type { Prisma, PrismaClient } from "@prisma/client";
import { deliveryModeLabels, deliveryPlaceLabels } from "@/lib/anc-episodes";
import { startOfDayInTimeZone } from "@/lib/care-service-points";
import { dateInTimeZone } from "@/lib/pregnancy-dating";
import { daysBetween, POSTNATAL_REVIEW_TYPES } from "@/lib/pnc";
import { ageInYears, columnsSchemaFor, DRAFT_BANNER, layoutRow, ordinal, REGISTER_KIND_LABELS, STANDARD_LAYOUTS, type LayoutColumn, type RegisterKind } from "@/lib/register-exports";

type Client = PrismaClient | Prisma.TransactionClient;
export const MAX_EXPORT_ROWS = 5000;
const day = (value: Date | null | undefined) => value ? value.toISOString().slice(0, 10) : null;
const addDay = (iso: string) => { const date = new Date(`${iso}T12:00:00Z`); date.setUTCDate(date.getUTCDate() + 1); return date; };

export const layoutSelect = {
  id: true, kind: true, version: true, status: true, title: true, sourceNote: true, columns: true, createdAt: true, updatedAt: true,
  verifiedAt: true, verificationNote: true, retiredAt: true,
  createdBy: { select: { displayName: true } }, verifiedBy: { select: { displayName: true } },
} as const;

/** The layout an export uses: the verified one, else the newest draft, else the standard draft (not stored). */
export async function exportLayout(client: Client, facilityId: string, kind: RegisterKind) {
  const active = await client.registerLayout.findFirst({ where: { facilityId, kind, status: "ACTIVE" }, select: layoutSelect });
  const stored = active ?? await client.registerLayout.findFirst({ where: { facilityId, kind, status: "DRAFT" }, orderBy: { version: "desc" }, select: layoutSelect });
  if (stored) {
    const columns = columnsSchemaFor(kind).safeParse(stored.columns);
    // A stored layout always passed this check when saved; fall back to the standard draft if not.
    if (columns.success) return { verified: stored.status === "ACTIVE", version: stored.version, title: stored.title, columns: columns.data, verifiedBy: stored.verifiedBy?.displayName ?? null, verifiedAt: stored.verifiedAt, verificationNote: stored.verificationNote };
  }
  const standard = STANDARD_LAYOUTS[kind];
  return { verified: false, version: null, title: standard.title, columns: standard.columns, verifiedBy: null, verifiedAt: null, verificationNote: null };
}

const personSelect = {
  id: true, patientNumber: true, fullName: true, dateOfBirth: true, estimatedAgeYears: true, maritalStatus: true,
  addresses: { orderBy: { primary: "desc" }, take: 1, select: { county: true, subcounty: true, ward: true, village: true } },
  contacts: { where: { type: "PHONE" }, orderBy: { primary: "desc" }, take: 1, select: { value: true } },
} as const;
type Person = Prisma.PatientGetPayload<{ select: typeof personSelect }>;
const personValues = (patient: Person, visitDate: string) => {
  const address = patient.addresses[0];
  return {
    patientNumber: patient.patientNumber, fullName: patient.fullName, ageYears: ageInYears(day(patient.dateOfBirth), visitDate, patient.estimatedAgeYears),
    maritalStatus: patient.maritalStatus, phone: patient.contacts[0]?.value ?? null,
    residence: address ? [address.county, address.subcounty, address.ward, address.village].filter(Boolean).join(", ") : null,
  };
};
const baseVisit = {
  id: true, arrivedAt: true, patient: { select: personSelect },
  measuredVitals: { orderBy: { measuredAt: "desc" }, take: 1, select: { values: true } },
} as const;
const vitalValues = (vitals: { values: Prisma.JsonValue }[]) => {
  const values = (vitals[0]?.values ?? {}) as Record<string, unknown>;
  const number = (key: string) => typeof values[key] === "number" ? values[key] as number : null;
  const systolic = number("systolicBp"), diastolic = number("diastolicBp");
  return { weightKg: number("weightKg"), heightCm: number("heightCm"), bloodPressure: systolic !== null && diastolic !== null ? `${systolic}/${diastolic}` : null };
};
const text = (data: Record<string, unknown>, key: string) => typeof data[key] === "string" || typeof data[key] === "number" ? data[key] : null;
const range = (from: string, to: string, timeZone: string) => ({ gte: startOfDayInTimeZone(new Date(`${from}T12:00:00Z`), timeZone), lt: startOfDayInTimeZone(addDay(to), timeZone) });

/** One row per ANC assessment (contact) whose visit arrived between from and to, in the facility's days. */
export async function ancExportRows(client: Client, facilityId: string, timeZone: string, from: string, to: string) {
  const records = await client.servicePointRecord.findMany({
    where: { servicePoint: "ANC", encounter: { visit: { facilityId, status: { not: "CANCELLED" }, arrivedAt: range(from, to, timeZone) } } },
    orderBy: [{ encounter: { visit: { arrivedAt: "asc" } } }, { id: "asc" }],
    take: MAX_EXPORT_ROWS + 1,
    select: {
      id: true, data: true, riskLevel: true, followUpAt: true,
      encounter: { select: { visit: { select: { ...baseVisit, ancContact: { select: { episodeId: true, episode: { select: { contacts: { where: { visit: { status: { not: "CANCELLED" } } }, select: { visitId: true, visit: { select: { arrivedAt: true } } } } } } } } } } } },
    },
  });
  const rows = records.slice(0, MAX_EXPORT_ROWS).map((record, index) => {
    const visit = record.encounter.visit;
    const data = record.data as Record<string, unknown>;
    const visitDate = dateInTimeZone(visit.arrivedAt, timeZone);
    const contacts = visit.ancContact?.episode.contacts ?? [];
    const position = contacts.filter(item => item.visit.arrivedAt.getTime() < visit.arrivedAt.getTime() || (item.visit.arrivedAt.getTime() === visit.arrivedAt.getTime() && item.visitId <= visit.id)).length;
    return {
      id: record.id, patientId: visit.patient.id,
      values: {
        visitDate, serialNumber: index + 1, ...personValues(visit.patient, visitDate), ...vitalValues(visit.measuredVitals),
        ancVisitNumber: visit.ancContact ? ordinal(position) : null,
        gravida: text(data, "gravida"), parity: text(data, "para"), lmp: text(data, "lmp"), edd: text(data, "edd"), gestationWeeks: text(data, "gestationWeeks"),
        haemoglobin: text(data, "haemoglobin"), syphilisTest: text(data, "syphilisTest"), hivTest: text(data, "hivTest"), iptpDose: text(data, "iptpDose"),
        tetanusDose: text(data, "tetanusDose"), ifas: text(data, "ifas"), llin: text(data, "llin"), dangerSigns: text(data, "dangerSigns"),
        riskLevel: record.riskLevel, nextVisit: day(record.followUpAt), carePlan: text(data, "carePlan"),
      } as Record<string, unknown>,
    };
  });
  return { rows, truncated: records.length > MAX_EXPORT_ROWS };
}

const DELIVERY_PLACE: Record<string, string> = deliveryPlaceLabels;
const DELIVERY_MODE: Record<string, string> = deliveryModeLabels;

/** One row per postnatal review (mother or baby) whose visit arrived between from and to. */
export async function pncExportRows(client: Client, facilityId: string, timeZone: string, from: string, to: string) {
  const records = await client.servicePointRecord.findMany({
    where: {
      servicePoint: "MCH_PNC",
      OR: POSTNATAL_REVIEW_TYPES.map(type => ({ data: { path: ["reviewType"], equals: type } })),
      encounter: { visit: { facilityId, status: { not: "CANCELLED" }, arrivedAt: range(from, to, timeZone) } },
    },
    orderBy: [{ encounter: { visit: { arrivedAt: "asc" } } }, { id: "asc" }],
    take: MAX_EXPORT_ROWS + 1,
    select: {
      id: true, data: true, riskLevel: true, followUpAt: true,
      encounter: { select: { visit: { select: { ...baseVisit, pncContact: { select: { episode: { select: {
        outcomeDate: true, deliveryPlace: true, deliveryMode: true, patient: { select: { id: true, patientNumber: true, fullName: true } },
        pncContacts: { where: { visit: { status: { not: "CANCELLED" } } }, select: { patientId: true, visitId: true, visit: { select: { arrivedAt: true } } } },
      } } } } } } } },
    },
  });
  const rows = records.slice(0, MAX_EXPORT_ROWS).map((record, index) => {
    const visit = record.encounter.visit;
    const data = record.data as Record<string, unknown>;
    const visitDate = dateInTimeZone(visit.arrivedAt, timeZone);
    const linked = visit.pncContact?.episode;
    const recordedDelivery = typeof data.deliveryDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.deliveryDate) ? data.deliveryDate : null;
    const deliveryDate = day(linked?.outcomeDate) ?? recordedDelivery;
    const reviewType = String(data.reviewType);
    const isBaby = linked ? linked.patient.id !== visit.patient.id : reviewType === "Newborn review";
    const own = linked?.pncContacts.filter(item => item.patientId === visit.patient.id) ?? [];
    const position = own.filter(item => item.visit.arrivedAt.getTime() < visit.arrivedAt.getTime() || (item.visit.arrivedAt.getTime() === visit.arrivedAt.getTime() && item.visitId <= visit.id)).length;
    return {
      id: record.id, patientId: visit.patient.id,
      values: {
        visitDate, serialNumber: index + 1, ...personValues(visit.patient, visitDate), ...vitalValues(visit.measuredVitals),
        client: reviewType === "Mother and newborn review" ? "Mother and baby" : isBaby ? "Baby" : "Mother", reviewType,
        mother: linked && isBaby ? `${linked.patient.fullName} (${linked.patient.patientNumber})` : null,
        deliveryDate, daysPostpartum: deliveryDate ? daysBetween(deliveryDate, visitDate) : null,
        deliveryPlace: linked?.deliveryPlace ? DELIVERY_PLACE[linked.deliveryPlace] ?? linked.deliveryPlace : null,
        deliveryMode: linked?.deliveryMode ? DELIVERY_MODE[linked.deliveryMode] ?? linked.deliveryMode : null,
        pncVisitNumber: linked ? ordinal(position) : null,
        maternalWellbeing: text(data, "maternalWellbeing"), newbornWellbeing: text(data, "newbornWellbeing"), feeding: text(data, "feeding"),
        familyPlanning: text(data, "familyPlanning"), dangerSigns: text(data, "dangerSigns"),
        riskLevel: record.riskLevel, nextVisit: day(record.followUpAt), carePlan: text(data, "carePlan"),
      } as Record<string, unknown>,
    };
  });
  return { rows, truncated: records.length > MAX_EXPORT_ROWS };
}

type ExportLayout = Awaited<ReturnType<typeof exportLayout>>;

/** The Excel file: a title, the layout's status (draft banner or verification), headings, then one row per attendance. */
export async function registerWorkbook(input: {
  kind: RegisterKind; facility: { name: string; code: string }; from: string; to: string; generatedAt: string; generatedBy: string;
  layout: ExportLayout; rows: { values: Record<string, unknown> }[]; truncated: boolean;
}) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Mwein HMIS";
  const sheet = workbook.addWorksheet(input.kind === "ANC_MOH405" ? "MOH 405 ANC" : "Postnatal", { pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const columns: LayoutColumn[] = input.layout.columns;
  const width = Math.max(columns.length, 1);
  const line = (value: string, bold = false, color?: string) => {
    const row = sheet.addRow([value]);
    sheet.mergeCells(row.number, 1, row.number, width);
    row.getCell(1).font = { bold, ...(color ? { color: { argb: color } } : {}) };
    row.getCell(1).alignment = { wrapText: true };
  };
  line(`${REGISTER_KIND_LABELS[input.kind]} · ${input.facility.name} (${input.facility.code}) · ${input.from} to ${input.to}`, true);
  if (input.layout.verified) line(`Layout version ${input.layout.version}, verified by ${input.layout.verifiedBy ?? "—"} on ${input.layout.verifiedAt ? input.layout.verifiedAt.toISOString().slice(0, 10) : "—"}: ${input.layout.verificationNote ?? ""}`);
  else line(DRAFT_BANNER, true, "FFB91C1C");
  line(`Generated ${input.generatedAt} by ${input.generatedBy}. ${input.rows.length} row(s).${input.truncated ? ` Limited to the first ${MAX_EXPORT_ROWS}: export a shorter period for the rest.` : ""} Contains patient information: store and share only as facility policy allows.`);
  const header = sheet.addRow(columns.map(item => item.heading));
  header.font = { bold: true };
  header.alignment = { wrapText: true, vertical: "top" };
  header.eachCell(cell => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0ECFA" } }; cell.border = { bottom: { style: "thin" } }; });
  sheet.views = [{ state: "frozen", ySplit: header.number }];
  for (const row of input.rows) sheet.addRow(layoutRow(columns, row.values));
  columns.forEach((item, index) => { sheet.getColumn(index + 1).width = Math.min(40, Math.max(10, item.heading.length + 2)); });
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
