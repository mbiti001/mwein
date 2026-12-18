"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { jsonRequest } from "@/lib/client-http";
import { REGISTER_KIND_LABELS, REGISTER_KINDS, type LayoutColumn, type RegisterKind } from "@/lib/register-exports";
import { useWorklist } from "@/lib/use-worklist";

type Layout = {
  id: string; kind: RegisterKind; version: number; status: "DRAFT" | "ACTIVE" | "RETIRED"; title: string; sourceNote: string; columns: LayoutColumn[];
  verifiedAt: string | null; verificationNote: string | null; retiredAt: string | null;
  createdBy: { displayName: string }; verifiedBy: { displayName: string } | null;
};
type Source = { key: string; label: string; description: string | null };

const dateLabel = (value: string | null) => value ? new Date(value).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric" }) : "";
const localToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });

/**
 * Register exports (MOH 405 ANC register, postnatal register) as Excel, and their column layouts.
 * A layout is a draft until a reviewer compares it with the printed register and verifies it; until
 * then every file says "Draft layout – not for submission".
 */
export default function RegisterExportsPanel({ permissions }: { permissions: string[] }) {
  const [kind, setKind] = useState<RegisterKind>("ANC_MOH405");
  const canExport = permissions.includes("reports.clinical") && permissions.includes("clinical.summary.read");
  const canPrepare = permissions.includes("reports.prepare");
  const canReview = permissions.includes("reports.review");
  return <section className="card registerExports noPrint" aria-labelledby="register-exports-title">
    <div className="cardHead"><div>
      <h2 id="register-exports-title">Register exports</h2>
      <p>ANC and postnatal register pages as Excel, one row per attendance, from what was recorded at each visit. Files contain patient information.</p>
    </div></div>
    <nav className="workspaceTabs" aria-label="Register">
      {REGISTER_KINDS.map(item => <button key={item} className={kind === item ? "active" : ""} aria-pressed={kind === item} onClick={() => setKind(item)}>{REGISTER_KIND_LABELS[item]}</button>)}
    </nav>
    {canExport ? <ExportForm kind={kind} /> : <p className="muted">Downloading a register needs clinical report and clinical record access.</p>}
    {(canPrepare || canReview) && <LayoutEditor key={kind} kind={kind} canPrepare={canPrepare} canReview={canReview} />}
  </section>;
}

function ExportForm({ kind }: { kind: RegisterKind }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const todayValue = localToday();
  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/reports/registers/${kind}?from=${encodeURIComponent(String(form.get("from")))}&to=${encodeURIComponent(String(form.get("to")))}`);
      if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || "The register could not be exported"); }
      const blob = await response.blob();
      const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "register.xlsx";
      const link = document.createElement("a"); link.href = URL.createObjectURL(blob); link.download = name; link.click(); URL.revokeObjectURL(link.href);
      const draft = response.headers.get("X-Register-Layout") === "draft";
      setNotice(`Downloaded ${response.headers.get("X-Register-Rows") ?? "0"} row(s) as ${name}.${draft ? " The layout is still a draft: the file is marked not for submission." : ""}`);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  return <form className="reportFilters" aria-label={`Download the ${REGISTER_KIND_LABELS[kind]}`} onSubmit={event => void download(event)}>
    <label>From<input name="from" type="date" defaultValue={`${todayValue.slice(0, 8)}01`} max={todayValue} required /></label>
    <label>To<input name="to" type="date" defaultValue={todayValue} max={todayValue} required /></label>
    <Button type="submit" pending={busy} pendingLabel="Preparing…">Download Excel</Button>
    {error && <div className="alert" role="alert">{error}</div>}
    {notice && <div className="notice" role="status">{notice}</div>}
  </form>;
}

function LayoutEditor({ kind, canPrepare, canReview }: { kind: RegisterKind; canPrepare: boolean; canReview: boolean }) {
  const list = useWorklist<{ layouts: Layout[]; sources: Source[] }>(`/api/register-layouts?kind=${kind}`);
  const layouts = list.data?.layouts ?? [];
  const sources = list.data?.sources ?? [];
  const label = (key: string) => sources.find(item => item.key === key)?.label ?? key;
  const draft = layouts.find(item => item.status === "DRAFT") ?? null;
  const active = layouts.find(item => item.status === "ACTIVE") ?? null;
  const [columns, setColumns] = useState<LayoutColumn[]>([]);
  const [title, setTitle] = useState("");
  const [dirty, setDirty] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setColumns(draft ? draft.columns.map(item => ({ source: item.source, heading: item.heading })) : []);
    setTitle(draft?.title ?? ""); setDirty(false); setVerifying(false);
  }, [draft]);

  const edit = (next: LayoutColumn[]) => { setColumns(next); setDirty(true); };
  const move = (index: number, by: number) => { const next = [...columns]; const [item] = next.splice(index, 1); next.splice(index + by, 0, item); edit(next); };
  async function run(work: () => Promise<unknown>, success: string) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try { await work(); setNotice(success); await list.refresh(); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  const unused = sources.filter(item => !columns.some(column => column.source === item.key));
  function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const form = new FormData(event.currentTarget);
    void run(() => jsonRequest(`/api/register-layouts/${draft.id}/verify`, { method: "POST", body: JSON.stringify({ verificationNote: String(form.get("verificationNote") ?? "").trim(), confirm: form.get("confirm") === "on" }) }, "The layout could not be verified"),
      `Layout version ${draft.version} verified. Exports no longer carry the draft mark.`);
  }

  return <div className="registerLayout" aria-label={`${REGISTER_KIND_LABELS[kind]} layout`}>
    <h3>Column layout</h3>
    {error && <div className="alert" role="alert">{error}</div>}
    {notice && <div className="notice" role="status">{notice}</div>}
    {list.loading && !list.data && <p>Loading the layout…</p>}
    {list.error && <div className="alert">{list.error}</div>}
    {list.data && <div className="scheduleStatus">
      {active
        ? <p><strong>Verified: version {active.version}</strong> by {active.verifiedBy?.displayName} on {dateLabel(active.verifiedAt)}. <span className="muted">Note: {active.verificationNote}</span></p>
        : <p><strong>No verified layout.</strong> Exports use the {draft ? "draft below" : "standard draft"} and are marked &quot;Draft layout – not for submission&quot;.</p>}
      {canPrepare && !draft && <div className="actions">
        {active
          ? <Button variant="secondary" onClick={() => void run(() => jsonRequest(`/api/register-layouts/${active.id}/copy`, { method: "POST", body: "{}" }, "The new draft could not be made"), "New draft made. The verified version stays in use until the draft is verified.")} pending={busy}>Make a new draft from version {active.version}</Button>
          : <Button onClick={() => void run(() => jsonRequest("/api/register-layouts", { method: "POST", body: JSON.stringify({ kind }) }, "The draft could not be started"), "Draft started from the standard layout. Compare every column with the printed register.")} pending={busy}>Start a draft from the standard layout</Button>}
      </div>}
    </div>}

    {draft && <div className="scheduleDraft" aria-label={`Draft layout version ${draft.version}`}>
      <div className="draftBanner" role="note"><strong>Draft layout.</strong> {draft.sourceNote}</div>
      {canPrepare && <label>Title<input value={title} onChange={event => { setTitle(event.target.value); setDirty(true); }} /></label>}
      <ol className="layoutColumns">
        {columns.map((item, index) => <li key={`${item.source}-${index}`} className="layoutColumn">
          <span className="rowNumber" aria-hidden="true">{index + 1}</span>
          <span className="layoutSource"><strong>{label(item.source)}</strong>{sources.find(source => source.key === item.source)?.description && <small>{sources.find(source => source.key === item.source)?.description}</small>}</span>
          {canPrepare
            ? <label>Heading<input aria-label={`Column ${index + 1} heading`} value={item.heading} onChange={event => edit(columns.map((column, position) => position === index ? { ...column, heading: event.target.value } : column))} /></label>
            : <span>{item.heading}</span>}
          {canPrepare && <span className="rowActions">
            <button type="button" className="iconButton" aria-label={`Move column ${index + 1} left`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
            <button type="button" className="iconButton" aria-label={`Move column ${index + 1} right`} disabled={index === columns.length - 1} onClick={() => move(index, 1)}>↓</button>
            <button type="button" className="iconButton" aria-label={`Remove column ${index + 1}`} onClick={() => edit(columns.filter((_, position) => position !== index))}>✕</button>
          </span>}
        </li>)}
      </ol>
      {canPrepare && <div className="actions">
        {unused.length > 0 && <label>Add a column<select aria-label="Add a column" value="" onChange={event => { const source = sources.find(item => item.key === event.target.value); if (source) edit([...columns, { source: source.key, heading: source.label }]); }}>
          <option value="">Choose a recorded field…</option>
          {unused.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
        </select></label>}
        <Button onClick={() => void run(() => jsonRequest(`/api/register-layouts/${draft.id}`, { method: "PUT", body: JSON.stringify({ title, columns }) }, "The draft could not be saved"), "Draft layout saved.")} pending={busy} disabled={!dirty}>Save draft layout</Button>
      </div>}
      {canReview && !verifying && <Button variant="secondary" disabled={dirty || busy} title={dirty ? "Save the draft first" : undefined} onClick={() => setVerifying(true)}>Verify against the printed register…</Button>}
      {verifying && <form className="switchOn" aria-label="Verify the layout" onSubmit={verify}>
        <p>Verifying version {draft.version} {active ? `retires version ${active.version} and ` : ""}removes the draft mark from exports.</p>
        <label>Who compared it, and with which printed register and version? *<textarea name="verificationNote" rows={2} required minLength={10} placeholder="For example: Compared with MOH 405 (2020 edition) in use at ANC by the HRIO, J. Otieno" /></label>
        <label className="checkRow"><input type="checkbox" name="confirm" required />I confirm the columns and their order match the printed register in use.</label>
        <div className="actions"><Button type="submit" pending={busy} pendingLabel="Verifying…">Verify version {draft.version}</Button><Button variant="ghost" onClick={() => setVerifying(false)}>Cancel</Button></div>
      </form>}
    </div>}

    {active && <details className="scheduleView"><summary>Verified version {active.version} ({active.columns.length} columns)</summary>
      <ol className="layoutPreview">{active.columns.map((item, index) => <li key={index}>{item.heading} <small>· {label(item.source)}</small></li>)}</ol>
    </details>}
  </div>;
}
