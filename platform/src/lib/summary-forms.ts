import { z } from "zod";
import { auditValueFingerprint } from "./audit";

/**
 * Monthly MOH summary forms (MOH 711, MOH 717) as data: sections → tables → rows → cells.
 * Row codes and labels are transcribed exactly from the printed forms. A cell is typed in
 * (manual), pre-filled from the EMR by a named, proposed counting rule (emr), or a computed
 * total. Nothing here invents an indicator: a row exists only because the form prints it.
 */

export const SUMMARY_FORM_CODES = ["MOH711", "MOH717"] as const;
export type SummaryFormCode = (typeof SUMMARY_FORM_CODES)[number];

export type CellDef =
  | { kind: "manual" }
  | { kind: "emr"; rule: string }
  | { kind: "total"; sum: string[] }
  | { kind: "blocked" };

export type ColumnDef = { key: string; label: string };
export type RowDef = {
  /** Unique within the form. */
  key: string;
  /** As printed (may repeat on the paper form, for example MOH 717 "A.1.5"). */
  code: string;
  label: string;
  style?: "total" | "subheading";
  /** Cells by column key; a missing column is an empty, shaded cell. */
  cells: Record<string, CellDef>;
  note?: string;
};
export type TableDef = {
  key: string;
  title: string;
  columns: ColumnDef[];
  /** Optional printed group headings over the columns, left to right. */
  columnGroups?: { label: string; span: number }[];
  rows: RowDef[];
  /** EMR figures shown beside the table to help typing in rows the EMR cannot split. */
  hints?: string[];
  note?: string;
};
export type SectionDef = { key: string; title: string; tables: TableDef[] };
export type RuleDef = { howCounted: string };
export type SummaryFormDef = {
  code: SummaryFormCode;
  version: string;
  title: string;
  subtitle: string;
  source: string;
  instructions: string;
  sections: SectionDef[];
  rules: Record<string, RuleDef>;
  hints: Record<string, RuleDef & { label: string }>;
  /** Wording the facility should compare with its printed copy. */
  checkWording?: string[];
};

export const cellId = (rowKey: string, column: string) => `${rowKey}|${column}`;

export type FlatCell = { id: string; section: string; table: string; row: RowDef; column: ColumnDef; def: CellDef };

export function flattenForm(form: SummaryFormDef): FlatCell[] {
  const cells: FlatCell[] = [];
  for (const section of form.sections)
    for (const table of section.tables)
      for (const row of table.rows)
        for (const column of table.columns) {
          const def = row.cells[column.key];
          if (def) cells.push({ id: cellId(row.key, column.key), section: section.key, table: table.key, row, column, def });
        }
  return cells;
}

/** Structural checks used by tests and at module load in development. */
export function formProblems(form: SummaryFormDef): string[] {
  const problems: string[] = [];
  const rowKeys = new Set<string>();
  for (const section of form.sections)
    for (const table of section.tables) {
      const columnKeys = new Set(table.columns.map(column => column.key));
      if (table.columnGroups && table.columnGroups.reduce((sum, group) => sum + group.span, 0) !== table.columns.length)
        problems.push(`${table.key}: column groups do not cover the columns`);
      for (const hint of table.hints ?? []) if (!form.hints[hint]) problems.push(`${table.key}: unknown hint ${hint}`);
      for (const row of table.rows) {
        if (rowKeys.has(row.key)) problems.push(`duplicate row key ${row.key}`);
        rowKeys.add(row.key);
        for (const column of Object.keys(row.cells)) if (!columnKeys.has(column)) problems.push(`${row.key}: unknown column ${column}`);
      }
    }
  const cells = new Map(flattenForm(form).map(cell => [cell.id, cell]));
  for (const cell of cells.values()) {
    if (cell.def.kind === "emr" && !form.rules[cell.def.rule]) problems.push(`${cell.id}: unknown rule ${cell.def.rule}`);
    if (cell.def.kind === "total") {
      if (!cell.def.sum.length) problems.push(`${cell.id}: empty total`);
      for (const part of cell.def.sum) {
        const target = cells.get(part);
        if (!target) problems.push(`${cell.id}: total refers to missing cell ${part}`);
        else if (target.def.kind === "blocked") problems.push(`${cell.id}: total refers to a shaded cell ${part}`);
      }
    }
  }
  // Totals must not loop.
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (id: string): boolean => {
    if (done.has(id)) return true;
    if (visiting.has(id)) return false;
    visiting.add(id);
    const def = cells.get(id)?.def;
    const ok = def?.kind !== "total" || def.sum.every(visit);
    visiting.delete(id);
    done.add(id);
    return ok;
  };
  for (const id of cells.keys()) if (!visit(id)) problems.push(`${id}: totals loop`);
  return problems;
}

export const CELL_MAX = 100_000_000;
export const cellValueSchema = z.union([z.number().int().min(0).max(CELL_MAX), z.literal("NS"), z.literal("NR"), z.null()]);
export type CellValue = z.infer<typeof cellValueSchema>;

export const summaryMonthSchema = z.string().regex(/^(20\d{2})-(0[1-9]|1[0-2])$/, "Choose a reporting month");
export const headerSchema = z.object({
  county: z.string().trim().max(80),
  subCounty: z.string().trim().max(80),
  kmhflCode: z.string().trim().max(20),
}).strict();
export type SummaryHeader = z.infer<typeof headerSchema>;
export const emptyHeader: SummaryHeader = { county: "", subCounty: "", kmhflCode: "" };

export const payloadSchema = z.object({
  header: headerSchema,
  cells: z.record(z.string().max(120), cellValueSchema),
  /** Why an EMR-counted cell was changed by hand, by cell id. */
  overrides: z.record(z.string().max(120), z.string().trim().min(5, "Give a reason of at least 5 characters for changing a counted figure").max(300)),
}).strict();
export type SummaryPayload = z.infer<typeof payloadSchema>;

/** EMR counts captured when the draft was started or recounted. */
export type EmrSnapshot = { countedAt: string; cells: Record<string, number>; hints: Record<string, number> };

const fail = (message: string, status = 422): never => {
  throw Object.assign(new Error(message), { status });
};

/** NS / NR may stand in for a zero count without a reason (the service is not offered or not recorded). */
export function needsOverrideReason(value: CellValue, counted: number) {
  if (value === counted) return false;
  if (counted === 0 && (value === "NS" || value === "NR")) return false;
  return true;
}

/**
 * Checks a payload against the form: only known, editable cells; every EMR cell that differs
 * from the counted figure carries a reason; reasons only for EMR cells that differ.
 */
export function validatePayload(form: SummaryFormDef, input: unknown, snapshot: EmrSnapshot): SummaryPayload {
  const payload = payloadSchema.parse(input);
  const cells = new Map(flattenForm(form).map(cell => [cell.id, cell]));
  for (const id of Object.keys(payload.cells)) {
    const cell = cells.get(id);
    if (!cell) fail(`Unknown cell ${id}`);
    else if (cell.def.kind === "total" || cell.def.kind === "blocked") fail(`${cell.row.code} ${cell.row.label} (${cell.column.label}) is calculated or shaded and cannot be typed in`);
  }
  for (const [id, reason] of Object.entries(payload.overrides)) {
    const cell = cells.get(id);
    if (!cell || cell.def.kind !== "emr") fail(`A reason was given for a figure that is not counted from the EMR (${id})`);
    else if (!needsOverrideReason(payload.cells[id] ?? null, snapshot.cells[id] ?? 0)) fail(`${cell.row.code} ${cell.row.label}: the figure matches the EMR count, so remove the reason`);
    void reason;
  }
  for (const cell of cells.values()) {
    if (cell.def.kind !== "emr") continue;
    const value = payload.cells[cell.id] ?? null;
    if (needsOverrideReason(value, snapshot.cells[cell.id] ?? 0) && !payload.overrides[cell.id])
      fail(`${cell.row.code} ${cell.row.label} (${cell.column.label}): say why you changed the figure counted from the EMR`);
  }
  return payload;
}

/** The form says "Complete every line – leave no blanks": NS or NR where there is no figure. */
export function requireComplete(form: SummaryFormDef, payload: SummaryPayload) {
  const blanks = flattenForm(form).filter(cell => (cell.def.kind === "manual" || cell.def.kind === "emr") && (payload.cells[cell.id] ?? null) === null);
  if (blanks.length) {
    const first = blanks[0];
    fail(`${blanks.length} blank ${blanks.length === 1 ? "box" : "boxes"} left. Enter a number, NS (no service) or NR (not recorded). First blank: ${first.row.code} ${first.row.label} (${first.column.label}).`);
  }
}

/**
 * Totals: NS and NR count as zero; a total whose parts are all NS shows NS, all NR shows NR,
 * all blank stays blank.
 */
export function computeValues(form: SummaryFormDef, payload: Pick<SummaryPayload, "cells">): Record<string, CellValue> {
  const cells = new Map(flattenForm(form).map(cell => [cell.id, cell]));
  const values: Record<string, CellValue> = {};
  const value = (id: string): CellValue => {
    if (id in values) return values[id];
    const cell = cells.get(id);
    let result: CellValue = null;
    if (cell?.def.kind === "total") {
      const parts = cell.def.sum.map(value);
      if (parts.every(part => part === null)) result = null;
      else if (parts.every(part => part === "NS")) result = "NS";
      else if (parts.every(part => part === "NR" || part === "NS") && parts.some(part => part === "NR")) result = "NR";
      else result = parts.reduce<number>((sum, part) => sum + (typeof part === "number" ? part : 0), 0);
    } else if (cell && cell.def.kind !== "blocked") result = payload.cells[id] ?? null;
    values[id] = result;
    return result;
  };
  for (const id of cells.keys()) value(id);
  return values;
}

/** A new draft: EMR cells filled from the snapshot, everything else blank. */
export function initialPayload(form: SummaryFormDef, snapshot: EmrSnapshot, header: SummaryHeader): SummaryPayload {
  const cells: Record<string, CellValue> = {};
  for (const cell of flattenForm(form)) if (cell.def.kind === "emr") cells[cell.id] = snapshot.cells[cell.id] ?? 0;
  return { header, cells, overrides: {} };
}

/**
 * After a recount: EMR cells not changed by hand take the new count; a cell changed by hand
 * keeps its figure and reason (the new count is shown beside it). If the new count now equals
 * the hand figure, the override is dropped.
 */
export function applyRecount(form: SummaryFormDef, payload: SummaryPayload, snapshot: EmrSnapshot): SummaryPayload {
  const cells = { ...payload.cells };
  const overrides = { ...payload.overrides };
  for (const cell of flattenForm(form)) {
    if (cell.def.kind !== "emr") continue;
    const counted = snapshot.cells[cell.id] ?? 0;
    const current = cells[cell.id] ?? null;
    if (!overrides[cell.id]) cells[cell.id] = (current === "NS" || current === "NR") && counted === 0 ? current : counted;
    else if (!needsOverrideReason(cells[cell.id] ?? null, counted)) delete overrides[cell.id];
  }
  return { ...payload, cells, overrides };
}

const sortedRecord = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * Fingerprint of the figures. Keys are put in a fixed order first: PostgreSQL stores JSONB objects
 * with its own key order, so the stored payload must hash the same as the one that was written.
 */
export function summaryPayloadHash(code: SummaryFormCode, version: string, month: string, payload: SummaryPayload) {
  const parsed = payloadSchema.parse(payload);
  const canonical = {
    header: { county: parsed.header.county, subCounty: parsed.header.subCounty, kmhflCode: parsed.header.kmhflCode },
    cells: sortedRecord(parsed.cells),
    overrides: sortedRecord(parsed.overrides),
  };
  return auditValueFingerprint({ contract: "MOH_SUMMARY_FORM_V1", code, version, month, payload: canonical });
}

/** Facility-day bounds of a reporting month, as `YYYY-MM-DD` strings. */
export function monthDays(month: string) {
  const [year, value] = month.split("-").map(Number);
  const first = `${month}-01`;
  const next = value === 12 ? `${year + 1}-01-01` : `${year}-${String(value + 1).padStart(2, "0")}-01`;
  return { year, first, next, yearStart: `${year}-01-01` };
}

export const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("en-KE", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));
