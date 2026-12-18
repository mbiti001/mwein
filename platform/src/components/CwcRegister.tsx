"use client";

import { useState } from "react";
import { useWorklist } from "@/lib/use-worklist";

type Person = { id: string; patientNumber: string; fullName: string };
type ChildRow = {
  id: string; patient: Person; dateOfBirth: string; age: string; sexAtBirth: string | null; mother: Person | null;
  lastVisit: string | null; lastVisitId: string | null; dosesGiven: number; lastWeight: { kg: number; on: string } | null;
  overdue: string[]; due: string[]; nextDose: { label: string; dueDate: string } | null; dueThisWeek: boolean;
};
type View = "all" | "overdue" | "due-week";
type RegisterData = { today: string; view: View; scheduleActive: boolean; summary: { children: number; overdue: number; dueThisWeek: number }; children: ChildRow[]; truncated: boolean };

const displayDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-KE", { timeZone: "UTC", dateStyle: "medium" });
const views: { key: View; label: string; count: keyof RegisterData["summary"] }[] = [
  { key: "all", label: "All children under 5", count: "children" },
  { key: "overdue", label: "Overdue vaccines", count: "overdue" },
  { key: "due-week", label: "Due this week", count: "dueThisWeek" },
];

/** Child Welfare register (MWEIN_HMIS §7): children seen at the clinic and the vaccines they need. */
export default function CwcRegister({ onRecord }: { onRecord: (visitId: string) => void }) {
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const { data, error, loading, refresh } = useWorklist<RegisterData>(`/api/cwc/register?view=${view}`);
  const needle = query.trim().toLowerCase();
  const rows = data?.children.filter(row => [row.patient, row.mother].some(person => person && `${person.fullName} ${person.patientNumber}`.toLowerCase().includes(needle))) ?? [];
  return <>
    <header><div><p className="eyebrow">Child welfare</p><h1>Child welfare register</h1><p>Children under 5 seen at the Child Welfare clinic in the last 24 months, their vaccines and latest weight.</p></div>
      <button className="secondary noPrint" onClick={() => void refresh(true)}>Refresh register</button></header>
    {error && <div className="alert" role="alert">{error} Refresh to try again.</div>}
    <nav className="followUpCategories ancRegisterViews" aria-label="Child welfare register views">
      {views.map(item => <button key={item.key} aria-pressed={view === item.key} onClick={() => setView(item.key)} disabled={item.key !== "all" && data?.scheduleActive === false}>
        <span>{item.label}</span><strong>{data ? data.summary[item.count] : "…"}</strong></button>)}
    </nav>
    <section className="card">
      <div className="cardHead"><div><h2>Children</h2>
        <p>{data?.scheduleActive === false ? "The immunization schedule is not switched on yet (Administration → Care schedules): due and overdue vaccines are not shown." : "Due and overdue vaccines come from the immunization schedule switched on in Administration."}</p></div></div>
      <div className="queueTools noPrint"><label>Find a child or mother<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name or patient number" /></label>
        {data && <span role="status">{rows.length} of {data.children.length} listed</span>}</div>
      {loading && !data && <p role="status">Loading the child welfare register…</p>}
      {data?.truncated && <p className="alert">Only the first 200 children are listed. Search by name to narrow the list.</p>}
      {data && !rows.length && <p className="emptyState">{view === "all" ? "No children seen at the Child Welfare clinic in the last 24 months." : "No children in this view."}</p>}
      {data && !!rows.length && <table className="workflowTable ancRegisterTable cwcRegisterTable" role="table">
        <caption>{rows.length} children</caption>
        <thead role="rowgroup"><tr role="row"><th scope="col">Child</th><th scope="col">Mother</th><th scope="col">Vaccines</th><th scope="col">Growth</th><th scope="col" className="noPrint">Action</th></tr></thead>
        <tbody role="rowgroup">{rows.map(row => <tr role="row" key={row.id}>
          <th scope="row" data-label="Child"><strong>{row.patient.fullName}</strong><span className="workflowCellMeta">{row.patient.patientNumber} · {row.age} · born {displayDate(row.dateOfBirth)}</span></th>
          <td data-label="Mother">{row.mother ? <><strong>{row.mother.fullName}</strong><span className="workflowCellMeta">{row.mother.patientNumber}</span></> : <span className="workflowCellMeta">Not linked</span>}</td>
          <td data-label="Vaccines"><strong>{row.dosesGiven} given</strong>
            {row.overdue.map(label => <span key={label} className="doseStatus overdue">Overdue: {label}</span>)}
            {row.due.map(label => <span key={label} className="doseStatus due">Due: {label}</span>)}
            {row.nextDose && !row.due.includes(row.nextDose.label) && <span className="workflowCellMeta">Next: {row.nextDose.label} · {displayDate(row.nextDose.dueDate)}</span>}</td>
          <td data-label="Growth">{row.lastWeight ? <><strong>{row.lastWeight.kg} kg</strong><span className="workflowCellMeta">{displayDate(row.lastWeight.on)}</span></> : <span className="workflowCellMeta">No weight recorded</span>}
            {row.lastVisit && <span className="workflowCellMeta">Last visit {displayDate(row.lastVisit)}</span>}</td>
          <td data-label="Action" className="noPrint">{row.lastVisitId && <button type="button" className="secondary" onClick={() => onRecord(row.lastVisitId!)}>Open record</button>}</td>
        </tr>)}</tbody>
      </table>}
    </section>
  </>;
}
