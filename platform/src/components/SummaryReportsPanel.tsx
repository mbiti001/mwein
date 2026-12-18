"use client";

import { FormEvent, useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { jsonRequest } from "@/lib/client-http";
import { AVAILABLE_SUMMARY_FORMS, SUMMARY_FORMS } from "@/lib/forms";
import { cellId, computeValues, flattenForm, monthLabel, needsOverrideReason, type CellValue, type EmrSnapshot, type SummaryFormCode, type SummaryFormDef, type SummaryPayload, type TableDef } from "@/lib/summary-forms";
import { useWorklist } from "@/lib/use-worklist";

type Report = {
  id: string; formCode: SummaryFormCode; formVersion: string; month: string; revision: number; version: number;
  status: "DRAFT" | "IN_REVIEW" | "APPROVED"; payload: SummaryPayload; emrSnapshot: EmrSnapshot; contributorIds: string[];
  reviewedAt: string | null; reviewNote: string | null; correctionReason: string | null; createdAt: string; updatedAt: string;
  preparedBy: { displayName: string }; reviewedBy: { displayName: string } | null; successor: { id: string } | null;
};

const STATUS_LABELS: Record<Report["status"], string> = { DRAFT: "Draft", IN_REVIEW: "Waiting for review", APPROVED: "Approved" };
const dateLabel = (value: string | null) => value ? new Date(value).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric" }) : "";
const previousMonth = () => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
  const [year, month] = today.split("-").map(Number);
  return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, "0")}`;
};
const thisMonth = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" }).slice(0, 7);
const show = (value: CellValue | undefined) => value === null || value === undefined ? "" : String(value);
/** "" → blank, digits → number, NS / NR (any case) → NS / NR; anything else is not valid. */
function parseCell(text: string): { ok: true; value: CellValue } | { ok: false } {
  const clean = text.trim().toUpperCase();
  if (clean === "") return { ok: true, value: null };
  if (clean === "NS" || clean === "NR") return { ok: true, value: clean };
  if (/^\d{1,9}$/.test(clean)) return { ok: true, value: Number(clean) };
  return { ok: false };
}

/**
 * Monthly MOH forms (MOH 717; MOH 711 when added). Boxes the EMR can count are filled in and marked
 * "From EMR"; the preparer checks them against the registers and types in the rest. A different
 * person approves. Approved reports are frozen and corrected by a new revision.
 */
export default function SummaryReportsPanel({ permissions }: { permissions: string[] }) {
  const [formCode, setFormCode] = useState<SummaryFormCode>(AVAILABLE_SUMMARY_FORMS[0]?.code ?? "MOH717");
  const [month, setMonth] = useState(previousMonth);
  const canPrepare = permissions.includes("reports.prepare");
  const canReview = permissions.includes("reports.review");
  const canDownload = permissions.includes("reports.clinical");
  const form = SUMMARY_FORMS[formCode];
  const list = useWorklist<{ reports: Report[] }>(canPrepare || canReview ? `/api/summary-reports?form=${formCode}&month=${month}` : null);
  const reports = list.data?.reports ?? [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function start() {
    setBusy(true); setError(""); setNotice("");
    try {
      await jsonRequest("/api/summary-reports", { method: "POST", body: JSON.stringify({ form: formCode, month }) }, "The report could not be started");
      setNotice("Report started. Boxes marked “From EMR” were counted for you: check them against the registers, then fill in the rest.");
      await list.refresh(true);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="card summaryReports noPrint" aria-labelledby="summary-reports-title">
    <div className="cardHead"><div>
      <h2 id="summary-reports-title">Monthly MOH forms</h2>
      <p>Fill in the monthly summary forms on screen, send them for review, and download the approved form as Excel. Figures only: no patient details.</p>
    </div></div>
    <nav className="workspaceTabs" aria-label="Form">
      {AVAILABLE_SUMMARY_FORMS.map(item => <button key={item.code} className={formCode === item.code ? "active" : ""} aria-pressed={formCode === item.code} onClick={() => { setFormCode(item.code); setNotice(""); setError(""); }}>{item.code.replace("MOH", "MOH ")}</button>)}
    </nav>
    <div className="reportFilters">
      <label>Month<input type="month" value={month} max={thisMonth()} onChange={event => { if (event.target.value) { setMonth(event.target.value); setNotice(""); setError(""); } }} /></label>
    </div>
    {!(canPrepare || canReview) && <p className="muted">Preparing or reviewing monthly forms needs report preparation or review access.</p>}
    {list.error && <div className="alert" role="alert">{list.error}</div>}
    {error && <div className="alert" role="alert">{error}</div>}
    {notice && <div className="notice" role="status">{notice}</div>}
    {form && list.data && !reports.length && <div className="summaryEmpty">
      <p>No {form.code.replace("MOH", "MOH ")} has been started for {monthLabel(month)}.</p>
      {canPrepare && <Button onClick={() => void start()} pending={busy} pendingLabel="Counting…">Start the {form.code.replace("MOH", "MOH ")} for {monthLabel(month)}</Button>}
    </div>}
    {form && reports[0] && <ReportEditor key={`${reports[0].id}:${reports[0].version}`} form={form} report={reports[0]} history={reports.slice(1)}
      canPrepare={canPrepare} canReview={canReview} canDownload={canDownload}
      onChanged={async message => { await list.refresh(true); setError(""); setNotice(message); }} />}
  </section>;
}

function ReportEditor({ form, report, history, canPrepare, canReview, canDownload, onChanged }: {
  form: SummaryFormDef; report: Report; history: Report[]; canPrepare: boolean; canReview: boolean; canDownload: boolean;
  /** Reloads the report (which remounts this editor) and shows the message in the panel. */
  onChanged: (message: string) => Promise<unknown>;
}) {
  const [payload, setPayload] = useState<SummaryPayload>(report.payload);
  const [raw, setRaw] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [decision, setDecision] = useState<"" | "APPROVE" | "RETURN" | "CORRECT">("");
  const editable = report.status === "DRAFT" && canPrepare && report.formVersion === form.version;
  const snapshot = report.emrSnapshot;
  const cells = useMemo(() => flattenForm(form), [form]);
  const values = useMemo(() => computeValues(form, payload), [form, payload]);
  const invalid = Object.keys(raw).filter(id => !parseCell(raw[id]).ok);
  const blanks = cells.filter(cell => (cell.def.kind === "manual" || cell.def.kind === "emr") && (payload.cells[cell.id] ?? null) === null).length;
  const changedCounts = cells.filter(cell => cell.def.kind === "emr" && needsOverrideReason(payload.cells[cell.id] ?? null, snapshot.cells[cell.id] ?? 0));
  const missingReasons = changedCounts.filter(cell => (payload.overrides[cell.id] ?? "").trim().length < 5);
  const dirty = JSON.stringify(payload) !== JSON.stringify(report.payload);

  function setCell(id: string, text: string) {
    setRaw(previous => ({ ...previous, [id]: text }));
    const parsed = parseCell(text);
    if (!parsed.ok) return;
    setPayload(previous => {
      const next = { ...previous, cells: { ...previous.cells, [id]: parsed.value } };
      const cell = cells.find(item => item.id === id);
      if (cell?.def.kind === "emr" && !needsOverrideReason(parsed.value, snapshot.cells[id] ?? 0)) {
        const overrides = { ...previous.overrides };
        delete overrides[id];
        next.overrides = overrides;
      }
      return next;
    });
  }
  function noService(table: TableDef) {
    const next = { ...payload.cells };
    for (const row of table.rows) for (const column of table.columns) {
      const def = row.cells[column.key];
      const id = cellId(row.key, column.key);
      if (def?.kind === "manual" || (def?.kind === "emr" && (snapshot.cells[id] ?? 0) === 0)) next[id] = "NS";
    }
    setRaw({});
    setPayload({ ...payload, cells: next });
  }
  async function act(action: string, body: Record<string, unknown>, success: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      await jsonRequest(`/api/summary-reports/${report.id}`, { method: "PATCH", body: JSON.stringify({ version: report.version, action, ...body }) }, "The report could not be updated");
      setDecision("");
      await onChanged(success);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  async function download() {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/summary-reports/${report.id}/export`);
      if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || "The form could not be downloaded"); }
      const blob = await response.blob();
      const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "report.xlsx";
      const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = name; link.click(); URL.revokeObjectURL(link.href);
      setNotice(`Downloaded ${name}.${report.status === "APPROVED" ? "" : " It is not approved yet, so the file is marked “do not submit”."}`);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  function submitDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(new FormData(event.currentTarget).get("reason") ?? "").trim();
    if (decision === "APPROVE") void act("APPROVE", { reason }, "Approved. The report is now frozen; download it for submission.");
    else if (decision === "RETURN") void act("RETURN", { reason }, "Returned to the preparer as a draft.");
    else if (decision === "CORRECT") void act("CORRECT", { reason }, "A new revision was started from the approved figures. Edit it and send it for review again.");
  }

  return <div className="summaryReport">
    <div className="summaryStatus" role="status" aria-live="polite">
      <strong>{form.code.replace("MOH", "MOH ")} · {monthLabel(report.month)} · revision {report.revision}</strong>
      <span className={`statusChip ${report.status.toLowerCase()}`}>{STATUS_LABELS[report.status]}</span>
      <span className="muted">Started by {report.preparedBy.displayName} on {dateLabel(report.createdAt)}. EMR counted {dateLabel(snapshot.countedAt)}.</span>
      {report.status === "APPROVED" && <span>Approved by {report.reviewedBy?.displayName} on {dateLabel(report.reviewedAt)}: {report.reviewNote}</span>}
      {report.status === "DRAFT" && report.reviewNote && <span className="warningText">Returned by {report.reviewedBy?.displayName}: {report.reviewNote}</span>}
      {report.correctionReason && <span>Correction: {report.correctionReason}</span>}
    </div>
    {report.formVersion !== form.version && <div className="alert" role="alert">This report was made on an older version of the form. It can be downloaded but not changed.</div>}
    <p className="formInstructions">{form.instructions}</p>
    {form.checkWording?.length ? <details className="howCounted"><summary>Wording to compare with your printed form</summary>
      <p className="muted">{form.source}</p>
      <ul>{form.checkWording.map(item => <li key={item}>{item}</li>)}</ul>
    </details> : null}

    <fieldset className="summaryHeader" disabled={!editable}>
      <legend>Form heading</legend>
      <label>County<input value={payload.header.county} maxLength={80} onChange={event => setPayload({ ...payload, header: { ...payload.header, county: event.target.value } })} /></label>
      <label>Sub-County<input value={payload.header.subCounty} maxLength={80} onChange={event => setPayload({ ...payload, header: { ...payload.header, subCounty: event.target.value } })} /></label>
      <label>KMHFL Code<input value={payload.header.kmhflCode} maxLength={20} onChange={event => setPayload({ ...payload, header: { ...payload.header, kmhflCode: event.target.value } })} /></label>
    </fieldset>

    {form.sections.map((section, index) => <details key={section.key} className="summarySection" open={index === 0}>
      <summary>{section.title}</summary>
      {section.tables.map(table => {
        const rules = [...new Set(table.rows.flatMap(row => Object.values(row.cells).flatMap(def => def.kind === "emr" ? [def.rule] : [])))];
        return <div key={table.key} className="summaryTable">
          <div className="summaryTableHead">
            <h3>{table.title}</h3>
            {editable && <Button variant="secondary" onClick={() => noService(table)}>No service (NS)</Button>}
          </div>
          {table.note && <p className="muted">{table.note}</p>}
          {table.hints?.map(hint => <p key={hint} className="emrHint">From the EMR: {form.hints[hint].label}: <strong>{snapshot.hints[hint] ?? 0}</strong>. {form.hints[hint].howCounted}</p>)}
          {rules.length > 0 && <details className="howCounted"><summary>How the “From EMR” figures here are counted</summary>
            <ul>{rules.map(rule => <li key={rule}>{form.rules[rule].howCounted}</li>)}</ul>
            <p className="muted">These counting rules are proposals: check them against your registers before you approve.</p>
          </details>}
          <div className="summaryGridWrap" role="region" aria-label={table.title} tabIndex={0}>
            <table className="summaryGrid">
              <thead>
                {table.columnGroups && <tr><th colSpan={2} />{table.columnGroups.map(group => <th key={group.label} colSpan={group.span}>{group.label}</th>)}</tr>}
                <tr><th scope="col">Code</th><th scope="col">Item</th>{table.columns.map(column => <th key={column.key} scope="col">{column.label}</th>)}</tr>
              </thead>
              <tbody>
                {table.rows.map(row => <tr key={row.key} className={row.style === "total" ? "totalRow" : undefined}>
                  <td>{row.code}</td>
                  <th scope="row">{row.label}</th>
                  {table.columns.map(column => {
                    const def = row.cells[column.key];
                    const id = cellId(row.key, column.key);
                    const label = `${row.code} ${row.label}, ${column.label}`;
                    if (!def || def.kind === "blocked") return <td key={column.key} className="shaded" aria-label={`${label}: not used`} />;
                    if (def.kind === "total") return <td key={column.key} className="computed"><output aria-label={label}>{show(values[id])}</output></td>;
                    const counted = def.kind === "emr" ? snapshot.cells[id] ?? 0 : null;
                    const text = raw[id] ?? show(payload.cells[id]);
                    const bad = id in raw && !parseCell(raw[id]).ok;
                    return <td key={column.key} className={def.kind === "emr" ? "fromEmr" : undefined}>
                      <input aria-label={label} value={text} readOnly={!editable} inputMode="numeric" aria-invalid={bad || undefined}
                        title={counted !== null ? `From EMR: ${counted}. ${form.rules[(def as { rule: string }).rule].howCounted}` : undefined}
                        onChange={event => setCell(id, event.target.value)} />
                      {counted !== null && <span className="emrChip">EMR {counted}</span>}
                    </td>;
                  })}
                </tr>)}
              </tbody>
            </table>
          </div>
        </div>;
      })}
    </details>)}

    {changedCounts.length > 0 && <fieldset className="summaryOverrides" disabled={!editable}>
      <legend>Figures changed from the EMR count</legend>
      <p className="muted">Say why each figure differs from what the EMR counted, for example “two visits were registered twice”.</p>
      {changedCounts.map(cell => <label key={cell.id}>
        {cell.row.code} {cell.row.label} ({cell.column.label}): EMR {snapshot.cells[cell.id] ?? 0}, entered {show(payload.cells[cell.id]) || "blank"}
        <input value={payload.overrides[cell.id] ?? ""} maxLength={300} aria-label={`Reason for changing ${cell.row.code} ${cell.row.label}, ${cell.column.label}`}
          onChange={event => setPayload({ ...payload, overrides: { ...payload.overrides, [cell.id]: event.target.value } })} />
      </label>)}
    </fieldset>}

    <div className="summaryActions">
      <p className="muted" aria-live="polite">
        {blanks ? `${blanks} ${blanks === 1 ? "box is" : "boxes are"} still blank. Enter a number, NS (no service) or NR (not recorded).` : "Every box is filled."}
        {invalid.length ? ` ${invalid.length} ${invalid.length === 1 ? "box has" : "boxes have"} something other than a number, NS or NR.` : ""}
      </p>
      {editable && <>
        <Button onClick={() => void act("SAVE", { payload }, "Saved.")} pending={busy} disabled={!dirty || invalid.length > 0 || missingReasons.length > 0}>Save</Button>
        <Button variant="secondary" onClick={() => void act("RECOUNT", {}, "Counted again from the EMR. Figures you changed by hand were kept.")} pending={busy} disabled={dirty}>Count again from EMR</Button>
        <Button variant="secondary" onClick={() => void act("REQUEST_REVIEW", {}, "Sent for review.")} pending={busy} disabled={dirty || blanks > 0}>Send for review</Button>
        {dirty && <span className="muted">Save your changes before counting again or sending for review.</span>}
      </>}
      {report.status === "IN_REVIEW" && canReview && <>
        <Button onClick={() => setDecision("APPROVE")} disabled={busy}>Approve…</Button>
        <Button variant="secondary" onClick={() => setDecision("RETURN")} disabled={busy}>Return for changes…</Button>
      </>}
      {report.status === "APPROVED" && canPrepare && !report.successor && <Button variant="secondary" onClick={() => setDecision("CORRECT")} disabled={busy}>Correct this report…</Button>}
      {canDownload && <Button variant="secondary" onClick={() => void download()} pending={busy}>Download Excel</Button>}
    </div>
    {decision && <form className="summaryDecision" aria-label={decision === "APPROVE" ? "Approve the report" : decision === "RETURN" ? "Return the report" : "Correct the report"} onSubmit={submitDecision}>
      <label>{decision === "APPROVE" ? "Review note (what you checked)" : decision === "RETURN" ? "What needs changing" : "What needs correcting, and why"}
        <textarea name="reason" required minLength={decision === "CORRECT" ? 10 : 3} maxLength={500} rows={2} />
      </label>
      {decision === "APPROVE" && <p className="muted">You cannot approve a report you prepared or edited.</p>}
      <Button type="submit" pending={busy}>{decision === "APPROVE" ? "Approve" : decision === "RETURN" ? "Return" : "Start a correction"}</Button>
      <Button variant="secondary" onClick={() => setDecision("")}>Cancel</Button>
    </form>}
    {error && <div className="alert" role="alert">{error}</div>}
    {notice && <div className="notice" role="status">{notice}</div>}
    {history.length > 0 && <details className="summaryHistory"><summary>Earlier revisions</summary>
      <ul>{history.map(item => <li key={item.id}>Revision {item.revision}: {STATUS_LABELS[item.status]}{item.reviewedBy ? `, approved by ${item.reviewedBy.displayName} on ${dateLabel(item.reviewedAt)}` : ""}{item.correctionReason ? `. Correction: ${item.correctionReason}` : ""}</li>)}</ul>
    </details>}
  </div>;
}
