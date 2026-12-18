import ExcelJS from "exceljs";
import type { Prisma, PrismaClient, SexAtBirth } from "@prisma/client";
import { startOfDayInTimeZone } from "@/lib/care-service-points";
import { patientAgeYears } from "@/lib/domain";
import { MOH717_VISIT_GROUPS, type Moh717VisitGroup } from "@/lib/forms/moh717";
import { cellId, computeValues, flattenForm, monthDays, monthLabel, type EmrSnapshot, type SummaryFormDef, type SummaryPayload } from "@/lib/summary-forms";

type Client = PrismaClient | Prisma.TransactionClient;

/** Start of the facility day for a `YYYY-MM-DD` date. */
const dayStart = (iso: string, timeZone: string) => startOfDayInTimeZone(new Date(`${iso}T12:00:00Z`), timeZone);

export function monthRange(month: string, timeZone: string) {
  const days = monthDays(month);
  return {
    ...days,
    from: dayStart(days.first, timeZone),
    to: dayStart(days.next, timeZone),
    yearFrom: dayStart(days.yearStart, timeZone),
    firstDate: new Date(`${days.first}T00:00:00Z`),
    nextDate: new Date(`${days.next}T00:00:00Z`),
  };
}

/** The MOH 717 outpatient service group for a visit's registry clinic code (a proposed mapping). */
export function moh717ClinicGroup(clinicCode: string | null): "opd" | Exclude<Moh717VisitGroup, `opd.${string}`> {
  switch (clinicCode) {
    case null: case "OPD": case "WALKIN": case "REFILL": case "OTHER": return "opd";
    case "EMERGENCY": return "casualty";
    case "DM": case "HTN": case "NCD": return "special.medical";
    case "PAEDS": return "special.paediatrics";
    case "CANCER": return "special.oncology";
    case "DIALYSIS": return "special.renal";
    case "CWC": return "mch.cwc";
    case "ANC": return "mch.anc";
    case "PNC": return "mch.pnc";
    case "FP": return "mch.fp";
    default: return "special.other";
  }
}

type CountVisit = {
  id: string; patientId: string; arrivedAt: Date; clinicCode: string | null;
  patient: { dateOfBirth: Date | null; estimatedAgeYears: number | null; sexAtBirth: SexAtBirth };
};

/** Pure part of the MOH 717 visit counts, so the rules can be unit-tested. */
export function countMoh717Visits(visits: CountVisit[], from: Date) {
  const counts: Record<string, number> = {};
  const add = (group: Moh717VisitGroup, column: "new" | "reatt") => {
    const rowKey = ROW_FOR_GROUP[group];
    const id = cellId(rowKey, column);
    counts[id] = (counts[id] ?? 0) + 1;
  };
  const sorted = [...visits].sort((a, b) => a.arrivedAt.getTime() - b.arrivedAt.getTime() || a.id.localeCompare(b.id));
  const seen = new Set<string>();
  for (const visit of sorted) {
    const group = moh717ClinicGroup(visit.clinicCode);
    const key = `${visit.patientId}|${group}`;
    const column = seen.has(key) ? "reatt" : "new";
    seen.add(key);
    if (visit.arrivedAt < from) continue;
    if (group !== "opd") { add(group, column); continue; }
    const age = patientAgeYears(visit.patient, visit.arrivedAt);
    if (age === null) continue;
    const sex = visit.patient.sexAtBirth === "MALE" ? "male" : visit.patient.sexAtBirth === "FEMALE" ? "female" : null;
    if (sex) add(`opd.${age < 5 ? "under5" : "over5"}.${sex}` as Moh717VisitGroup, column);
    if (age >= 60) add("opd.over60", column);
  }
  return counts;
}

const ROW_FOR_GROUP: Record<Moh717VisitGroup, string> = {
  "opd.over5.male": "A.1.1", "opd.over5.female": "A.1.2", "opd.under5.male": "A.1.3", "opd.under5.female": "A.1.4",
  "opd.over60": "A.1.5-over60", casualty: "A.2",
  "special.medical": "A.3.9", "special.paediatrics": "A.3.11", "special.oncology": "A.3.14", "special.renal": "A.3.15", "special.other": "A.3.16",
  "mch.cwc": "A.4.1", "mch.anc": "A.4.2", "mch.pnc": "A.4.3", "mch.fp": "A.4.4",
};
void MOH717_VISIT_GROUPS;

type CountDelivery = { deliveryMode: string | null; deliveryPlace: string | null; liveBirths: number | null; stillbirths: number | null };
export function countMoh717Deliveries(deliveries: CountDelivery[]) {
  const here = deliveries.filter(item => item.deliveryPlace === "THIS_FACILITY");
  const number = (row: string) => cellId(row, "number");
  return {
    [number("B.2.1")]: here.filter(item => item.deliveryMode === "SPONTANEOUS_VAGINAL").length,
    [number("B.2.2")]: here.filter(item => item.deliveryMode === "CAESAREAN").length,
    [number("B.2.4")]: here.filter(item => item.deliveryMode === "ASSISTED_VAGINAL").length,
    [number("B.2.5a")]: deliveries.filter(item => item.deliveryPlace === "BEFORE_ARRIVAL").length,
    [number("B.2.7")]: here.reduce((sum, item) => sum + (item.liveBirths ?? 0), 0),
    [number("B.2.8")]: here.reduce((sum, item) => sum + (item.stillbirths ?? 0), 0),
  };
}

async function countMoh717(client: Client, facilityId: string, timeZone: string, month: string): Promise<EmrSnapshot> {
  const range = monthRange(month, timeZone);
  const monthVisits = { facilityId, status: { not: "CANCELLED" as const }, arrivedAt: { gte: range.from, lt: range.to } };
  const [visits, deliveries, newPatients, payments, laboratoryOrders, imagingOrders, prescriptionsDispensed] = await Promise.all([
    client.visit.findMany({
      where: { facilityId, status: { not: "CANCELLED" }, arrivedAt: { gte: range.yearFrom, lt: range.to } },
      select: { id: true, patientId: true, arrivedAt: true, clinicCode: true, patient: { select: { dateOfBirth: true, estimatedAgeYears: true, sexAtBirth: true } } },
    }),
    client.pregnancyEpisode.findMany({
      where: { facilityId, outcome: "DELIVERED", outcomeDate: { gte: range.firstDate, lt: range.nextDate } },
      select: { deliveryMode: true, deliveryPlace: true, liveBirths: true, stillbirths: true },
    }),
    client.patient.count({ where: { facilityId, createdAt: { gte: range.from, lt: range.to } } }),
    client.payment.aggregate({ where: { status: "CONFIRMED", receivedAt: { gte: range.from, lt: range.to }, invoice: { visit: { facilityId } } }, _sum: { amount: true } }),
    client.clinicalOrder.count({ where: { type: "LABORATORY", status: { not: "CANCELLED" }, visit: monthVisits } }),
    client.clinicalOrder.count({ where: { type: "IMAGING", status: { not: "CANCELLED" }, visit: monthVisits } }),
    client.clinicalOrder.count({ where: { type: "MEDICATION", visit: monthVisits, prescription: { dispenseStatus: { notIn: ["PENDING", "NOT_DISPENSED"] } } } }),
  ]);
  return {
    countedAt: new Date().toISOString(),
    cells: {
      ...countMoh717Visits(visits, range.from),
      ...countMoh717Deliveries(deliveries),
      [cellId("F.1", "number")]: newPatients,
      [cellId("G.1", "number")]: Math.round(Number(payments._sum.amount ?? 0)),
    },
    hints: { laboratoryOrders, imagingOrders, prescriptionsDispensed },
  };
}

export async function countEmr(client: Client, form: SummaryFormDef, facilityId: string, timeZone: string, month: string): Promise<EmrSnapshot> {
  if (form.code === "MOH717") return countMoh717(client, facilityId, timeZone, month);
  throw Object.assign(new Error("This form is not available yet"), { status: 404 });
}

/** Keeps only counts for cells the form counts from the EMR. */
export function snapshotForForm(form: SummaryFormDef, snapshot: EmrSnapshot): EmrSnapshot {
  const emrCells = new Set(flattenForm(form).filter(cell => cell.def.kind === "emr").map(cell => cell.id));
  return { ...snapshot, cells: Object.fromEntries(Object.entries(snapshot.cells).filter(([id]) => emrCells.has(id))) };
}

export const NOT_APPROVED_BANNER = "NOT APPROVED – DO NOT SUBMIT. This report has not been approved by a reviewer.";

const BLUE = "FFE0ECFA";
const GREY = "FFBFBFBF";
const thin = { style: "thin" as const, color: { argb: "FF9CA3AF" } };
const box = { top: thin, left: thin, bottom: thin, right: thin };

/** The report as a workbook laid out like the printed form. Values only: no formulas. */
export async function summaryWorkbook(input: {
  form: SummaryFormDef; facilityName: string; month: string; revision: number; status: string;
  payload: SummaryPayload; preparedBy: string; preparedOn: string; reviewedBy: string | null; reviewedOn: string | null; reviewNote: string | null;
  generatedAt: string; generatedBy: string;
}) {
  const { form, payload } = input;
  const values = computeValues(form, payload);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Mwein HMIS";
  const sheet = workbook.addWorksheet(form.code.replace("MOH", "MOH "), { pageSetup: { orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
  const width = 2 + Math.max(...form.sections.flatMap(section => section.tables.map(table => table.columns.length)));
  const line = (text: string, options: { bold?: boolean; color?: string; size?: number; italic?: boolean; center?: boolean } = {}) => {
    const row = sheet.addRow([text]);
    sheet.mergeCells(row.number, 1, row.number, width);
    const cell = row.getCell(1);
    cell.font = { bold: options.bold, italic: options.italic, size: options.size, ...(options.color ? { color: { argb: options.color } } : {}) };
    cell.alignment = { wrapText: true, vertical: "top", horizontal: options.center ? "center" : "left" };
    return row;
  };
  line("REPUBLIC OF KENYA – Ministry of Health", { bold: true, center: true });
  line(`${form.code.replace("MOH", "MOH ")} · ${form.title}`, { bold: true, size: 13, center: true });
  line(form.subtitle, { italic: true, center: true });
  line(`County: ${input.payload.header.county || "________"}    Sub-County: ${input.payload.header.subCounty || "________"}    Health Facility: ${input.facilityName}`);
  line(`Month: ${monthLabel(input.month)}    KMHFL Code: ${input.payload.header.kmhflCode || "________"}    Revision ${input.revision}`);
  if (input.status === "APPROVED") line(`Approved by ${input.reviewedBy ?? "—"} on ${input.reviewedOn ?? "—"}: ${input.reviewNote ?? ""}`, { bold: true });
  else line(NOT_APPROVED_BANNER, { bold: true, color: "FFB91C1C" });
  line(`NOTE: ${form.instructions}`, { italic: true, size: 9 });

  for (const section of form.sections) {
    sheet.addRow([]);
    const heading = line(section.title, { bold: true, size: 12 });
    heading.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLUE } };
    for (const table of section.tables) {
      const title = sheet.addRow([table.title]);
      sheet.mergeCells(title.number, 1, title.number, width);
      title.getCell(1).font = { bold: true };
      if (table.columnGroups) {
        const groups = sheet.addRow(["", ""]);
        let column = 3;
        for (const group of table.columnGroups) {
          groups.getCell(column).value = group.label;
          if (group.span > 1) sheet.mergeCells(groups.number, column, groups.number, column + group.span - 1);
          column += group.span;
        }
        groups.font = { bold: true };
        groups.alignment = { horizontal: "center" };
      }
      const header = sheet.addRow(["", "", ...table.columns.map(column => column.label)]);
      header.font = { bold: true };
      header.alignment = { wrapText: true, horizontal: "center", vertical: "middle" };
      for (let column = 1; column <= 2 + table.columns.length; column++) {
        header.getCell(column).border = box;
        header.getCell(column).fill = { type: "pattern", pattern: "solid", fgColor: { argb: BLUE } };
      }
      for (const def of table.rows) {
        const row = sheet.addRow([def.code, def.label]);
        row.getCell(2).alignment = { wrapText: true, vertical: "top" };
        if (def.style === "total") row.font = { bold: true, color: { argb: "FF1D4ED8" } };
        row.getCell(1).border = box;
        row.getCell(2).border = box;
        table.columns.forEach((column, index) => {
          const target = row.getCell(3 + index);
          target.border = box;
          target.alignment = { horizontal: "right" };
          const cell = def.cells[column.key];
          if (!cell || cell.kind === "blocked") {
            target.fill = { type: "pattern", pattern: "solid", fgColor: { argb: GREY } };
            return;
          }
          const value = values[cellId(def.key, column.key)];
          target.value = value === null || value === undefined ? "" : value;
        });
      }
      if (table.note) line(table.note, { italic: true, size: 9 });
    }
  }
  sheet.addRow([]);
  const signatures = sheet.addRow(["", "", "Name", "Designation", "Date", "Signature"]);
  signatures.font = { bold: true };
  const sign = (label: string, name: string, date: string) => {
    const row = sheet.addRow(["", label, name, "", date, ""]);
    for (let column = 2; column <= 6; column++) row.getCell(column).border = box;
  };
  sign("Prepared by:", input.preparedBy, input.preparedOn);
  sign("Checked by:", input.status === "APPROVED" ? input.reviewedBy ?? "" : "", input.status === "APPROVED" ? input.reviewedOn ?? "" : "");
  sign("Received by:", "", "");
  sheet.addRow([]);
  line(`Generated ${input.generatedAt} by ${input.generatedBy} from Mwein HMIS. Figures marked as counted from the EMR follow proposed counting rules; the reviewer checked them against the registers before approval.`, { italic: true, size: 9 });
  sheet.getColumn(1).width = 9;
  sheet.getColumn(2).width = 52;
  for (let column = 3; column <= width; column++) sheet.getColumn(column).width = width > 8 ? 9 : 13;
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
