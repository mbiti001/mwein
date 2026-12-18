"use client";

import { FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { jsonRequest } from "@/lib/client-http";
import { SCHEDULE_ANCHORS, SCHEDULE_KIND_LABELS, SCHEDULE_KINDS, type ScheduleKind } from "@/lib/care-schedules";
import { useWorklist } from "@/lib/use-worklist";

type Item = {
  label: string; dueDay: number; windowStartDay: number; windowEndDay: number;
  vaccineCode: string | null; vaccineName: string | null; doseNumber: number | null; route: string | null; site: string | null;
  optional: boolean; note: string | null;
};
type Schedule = {
  id: string; kind: ScheduleKind; version: number; status: "DRAFT" | "ACTIVE" | "RETIRED"; title: string; sourceNote: string;
  createdAt: string; updatedAt: string; activatedAt: string | null; approvalNote: string | null; retiredAt: string | null;
  createdBy: { displayName: string }; activatedBy: { displayName: string } | null; items: (Item & { id: string })[];
};

const blank: Item = { label: "", dueDay: 0, windowStartDay: 0, windowEndDay: 0, vaccineCode: null, vaccineName: null, doseNumber: null, route: null, site: null, optional: false, note: null };
const dateLabel = (value: string | null) => value ? new Date(value).toLocaleDateString("en-KE", { timeZone: "Africa/Nairobi", day: "numeric", month: "short", year: "numeric" }) : "";

/** "84 days = 12 weeks" style hint so the days are easy to check. */
function dayHint(days: number) {
  if (days >= 60 && days % 30 === 0 || days >= 365 && days % 365 === 0) return days % 365 === 0 ? `${days / 365} yr` : `${days / 30} mo`;
  if (days >= 7 && days % 7 === 0) return `${days / 7} wk`;
  return "";
}

/**
 * Care schedules (ANC contacts, postnatal contacts, immunization). Drafts are edited here and
 * switched on by a clinical-safety administrator, who records who checked them and against which
 * guidance. A switched-on version is frozen; a change starts a new draft.
 */
export default function CareSchedulesPanel() {
  const [kind, setKind] = useState<ScheduleKind>("ANC");
  const list = useWorklist<{ schedules: Schedule[] }>(`/api/care-schedules?kind=${kind}`);
  const schedules = list.data?.schedules ?? [];
  const draft = schedules.find(item => item.status === "DRAFT") ?? null;
  const active = schedules.find(item => item.status === "ACTIVE") ?? null;
  const history = schedules.filter(item => item.status === "RETIRED");
  const [items, setItems] = useState<Item[]>([]);
  const [title, setTitle] = useState("");
  const [sourceNote, setSourceNote] = useState("");
  const [dirty, setDirty] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    // Only the editable fields go back to the server: the row id and order are not sent.
    setItems(draft ? draft.items.map(item => ({
      label: item.label, dueDay: item.dueDay, windowStartDay: item.windowStartDay, windowEndDay: item.windowEndDay,
      vaccineCode: item.vaccineCode, vaccineName: item.vaccineName, doseNumber: item.doseNumber, route: item.route, site: item.site,
      optional: item.optional, note: item.note,
    })) : []);
    setTitle(draft?.title ?? ""); setSourceNote(draft?.sourceNote ?? ""); setDirty(false); setSwitching(false);
  }, [draft]);

  function change(index: number, patch: Partial<Item>) {
    setItems(current => current.map((item, position) => position === index ? { ...item, ...patch } : item)); setDirty(true);
  }
  function move(index: number, by: number) {
    setItems(current => { const next = [...current]; const [item] = next.splice(index, 1); next.splice(index + by, 0, item); return next; }); setDirty(true);
  }
  async function run(work: () => Promise<unknown>, success: string) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try { await work(); setNotice(success); await list.refresh(); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  const startDraft = () => run(() => jsonRequest("/api/care-schedules", { method: "POST", body: JSON.stringify({ kind }) }, "The draft could not be started"), "Draft started from the standard layout. Check every row before switching it on.");
  const copyVersion = (id: string) => run(() => jsonRequest(`/api/care-schedules/${id}/copy`, { method: "POST", body: "{}" }, "The new draft could not be made"), "New draft made. The version that is on stays in use until you switch the draft on.");
  const saveDraft = () => draft && run(() => jsonRequest(`/api/care-schedules/${draft.id}`, { method: "PUT", body: JSON.stringify({ title, sourceNote, items }) }, "The draft could not be saved"), "Draft saved.");
  function switchOn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const form = new FormData(event.currentTarget);
    void run(() => jsonRequest(`/api/care-schedules/${draft.id}/activate`, { method: "POST", body: JSON.stringify({ approvalNote: String(form.get("approvalNote") ?? "").trim(), confirm: form.get("confirm") === "on" }) }, "The schedule could not be switched on"),
      `${SCHEDULE_KIND_LABELS[kind]} schedule switched on.`);
  }

  const vaccine = kind === "IMMUNIZATION";
  return <section className="card careSchedules" aria-labelledby="care-schedules-title">
    <div>
      <h2 id="care-schedules-title">Care schedules</h2>
      <p>ANC and postnatal contact timing and the immunization schedule. Nothing uses a schedule until it is switched on here. Days count from the {SCHEDULE_ANCHORS[kind]}.</p>
    </div>
    <nav className="workspaceTabs" aria-label="Schedule kind">
      {SCHEDULE_KINDS.map(item => <button key={item} className={kind === item ? "active" : ""} aria-pressed={kind === item} onClick={() => { setKind(item); setError(""); setNotice(""); }}>{SCHEDULE_KIND_LABELS[item]}</button>)}
    </nav>
    {error && <div className="alert" role="alert">{error}</div>}
    {notice && <div className="notice" role="status">{notice}</div>}
    {list.loading && !list.data && <p>Loading schedules…</p>}
    {list.error && <div className="alert">{list.error}</div>}

    {list.data && <div className="scheduleStatus">
      {active
        ? <p><strong>Switched on: version {active.version}</strong> by {active.activatedBy?.displayName} on {dateLabel(active.activatedAt)}. <span className="muted">Approval note: {active.approvalNote}</span></p>
        : <p><strong>No {SCHEDULE_KIND_LABELS[kind].toLowerCase()} schedule is switched on.</strong> Registers and clinic screens show no scheduled dates.</p>}
      {!draft && <div className="actions">
        {active
          ? <Button variant="secondary" onClick={() => copyVersion(active.id)} pending={busy}>Make a new draft from version {active.version}</Button>
          : <Button onClick={startDraft} pending={busy}>Start a draft from the standard layout</Button>}
      </div>}
    </div>}

    {draft && <div className="scheduleDraft" aria-label={`Draft version ${draft.version}`}>
      <div className="draftBanner" role="note"><strong>Draft — not used until switched on.</strong> Check every row against current MOH guidance, edit what your team decides, then switch it on.</div>
      <div className="formGrid">
        <label>Title<input value={title} onChange={event => { setTitle(event.target.value); setDirty(true); }} /></label>
        <label className="wide">Source and checking note<textarea rows={2} value={sourceNote} onChange={event => { setSourceNote(event.target.value); setDirty(true); }} /></label>
      </div>
      <ol className="scheduleRows">
        {items.map((item, index) => <li key={index} className={vaccine ? "scheduleRow vaccine" : "scheduleRow"}>
          <span className="rowNumber" aria-hidden="true">{index + 1}</span>
          <label className="rowLabel">Name<input aria-label={`Row ${index + 1} name`} value={item.label} onChange={event => change(index, { label: event.target.value })} /></label>
          {(["windowStartDay", "dueDay", "windowEndDay"] as const).map(key => <label key={key}>{key === "dueDay" ? "Due day" : key === "windowStartDay" ? "From day" : "Until day"}
            <input type="number" min={0} inputMode="numeric" aria-label={`Row ${index + 1} ${key === "dueDay" ? "due day" : key === "windowStartDay" ? "from day" : "until day"}`} value={item[key]} onChange={event => change(index, { [key]: Number(event.target.value) })} />
            <small>{dayHint(item[key])}</small></label>)}
          {vaccine && <>
            <label>Code<input aria-label={`Row ${index + 1} vaccine code`} value={item.vaccineCode ?? ""} onChange={event => change(index, { vaccineCode: event.target.value || null })} /></label>
            <label>Vaccine<input aria-label={`Row ${index + 1} vaccine`} value={item.vaccineName ?? ""} onChange={event => change(index, { vaccineName: event.target.value || null })} /></label>
            <label>Dose<input type="number" min={0} aria-label={`Row ${index + 1} dose`} value={item.doseNumber ?? ""} onChange={event => change(index, { doseNumber: event.target.value === "" ? null : Number(event.target.value) })} /></label>
            <label>Route<input aria-label={`Row ${index + 1} route`} value={item.route ?? ""} onChange={event => change(index, { route: event.target.value || null })} /></label>
            <label>Site<input aria-label={`Row ${index + 1} site`} value={item.site ?? ""} onChange={event => change(index, { site: event.target.value || null })} /></label>
            <label className="checkRow"><input type="checkbox" checked={item.optional} onChange={event => change(index, { optional: event.target.checked })} />Optional</label>
          </>}
          <label className="rowNote">Note<input aria-label={`Row ${index + 1} note`} value={item.note ?? ""} onChange={event => change(index, { note: event.target.value || null })} /></label>
          <span className="rowActions">
            <button type="button" className="iconButton" aria-label={`Move row ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
            <button type="button" className="iconButton" aria-label={`Move row ${index + 1} down`} disabled={index === items.length - 1} onClick={() => move(index, 1)}>↓</button>
            <button type="button" className="iconButton" aria-label={`Remove row ${index + 1}`} onClick={() => { setItems(current => current.filter((_, position) => position !== index)); setDirty(true); }}>✕</button>
          </span>
        </li>)}
      </ol>
      <div className="actions">
        <Button variant="secondary" onClick={() => { setItems(current => [...current, { ...blank }]); setDirty(true); }}>Add a row</Button>
        <Button onClick={() => void saveDraft()} pending={busy} disabled={!dirty}>Save draft</Button>
        {!switching && <Button variant="secondary" disabled={dirty || busy} title={dirty ? "Save the draft first" : undefined} onClick={() => setSwitching(true)}>Switch on…</Button>}
      </div>
      {switching && <form className="switchOn" aria-label="Switch the schedule on" onSubmit={switchOn}>
        <p>Switching on version {draft.version} {active ? `retires version ${active.version} and ` : ""}makes registers and clinic screens use these dates.</p>
        <label>Who checked it, and against which guidance? *<textarea name="approvalNote" rows={2} required minLength={10} placeholder="For example: Checked against the MOH KEPI schedule 2023 by Dr A. Mwangi" /></label>
        <label className="checkRow"><input type="checkbox" name="confirm" required />I confirm this schedule has been clinically checked for use at this facility.</label>
        <div className="actions"><Button type="submit" pending={busy} pendingLabel="Switching on…">Switch on version {draft.version}</Button><Button variant="ghost" onClick={() => setSwitching(false)}>Cancel</Button></div>
      </form>}
    </div>}

    {active && <details className="scheduleView"><summary>Version {active.version} in use ({active.items.length} rows)</summary><ScheduleTable schedule={active} /></details>}
    {history.length > 0 && <details className="scheduleView"><summary>Retired versions ({history.length})</summary>
      {history.map(item => <div key={item.id}><p><strong>Version {item.version}</strong> · on {dateLabel(item.activatedAt)} by {item.activatedBy?.displayName}, retired {dateLabel(item.retiredAt)}</p>{!draft && <Button variant="ghost" onClick={() => copyVersion(item.id)}>Make a new draft from version {item.version}</Button>}</div>)}
    </details>}
  </section>;
}

function ScheduleTable({ schedule }: { schedule: Schedule }) {
  const vaccine = schedule.kind === "IMMUNIZATION";
  return <div className="tableWrap"><table className="scheduleTable">
    <thead><tr><th>#</th><th>Name</th><th>Due day</th><th>Window</th>{vaccine && <><th>Vaccine</th><th>Route / site</th></>}<th>Note</th></tr></thead>
    <tbody>{schedule.items.map((item, index) => <tr key={item.id}>
      <td>{index + 1}</td><td>{item.label}{item.optional && <small> (optional)</small>}</td><td>{item.dueDay}{dayHint(item.dueDay) && <small> · {dayHint(item.dueDay)}</small>}</td>
      <td>{item.windowStartDay}–{item.windowEndDay}</td>
      {vaccine && <><td>{item.vaccineCode} {item.doseNumber}</td><td>{[item.route, item.site].filter(Boolean).join(" · ")}</td></>}
      <td>{item.note}</td>
    </tr>)}</tbody>
  </table></div>;
}
