"use client";

import { FormEvent, useState } from "react";
import { jsonRequest } from "@/lib/client-http";
import { useWorklist } from "@/lib/use-worklist";
import { Button } from "@/components/ui/Button";

export type Clinic = {
  code: string; name: string; department: string; description: string | null; parentCode: string | null;
  checkInName: string | null; tariffCode: string | null; consultationRule?: string; operatingHours: string | null; population: string | null; active: boolean;
};

const value = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

/**
 * The clinic registry (MWEIN_HMIS §4). Administrators keep each clinic's details and
 * consultation tariff code, and open or close it for check-in. Clinics whose clinical module
 * is not built yet are listed but cannot be opened.
 */
export default function ClinicRegistryPanel({ canEdit }: { canEdit: boolean }) {
  const registry = useWorklist<{ clinics: Clinic[] }>("/api/clinics");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const clinics = registry.data?.clinics || [];
  const departments = [...new Set(clinics.map(clinic => clinic.department))];

  async function save(event: FormEvent<HTMLFormElement>, clinic: Clinic) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const body = {
      name: value(form, "name"), department: value(form, "department"),
      description: value(form, "description") || null, operatingHours: value(form, "operatingHours") || null,
      population: value(form, "population") || null, tariffCode: value(form, "tariffCode") || null,
      active: form.get("active") === "on", reason: value(form, "reason"),
    };
    setBusy(true); setError("");
    try {
      await jsonRequest(`/api/clinics/${clinic.code}`, { method: "PATCH", body: JSON.stringify(body) }, "The clinic could not be saved");
      setEditing(null); await registry.refresh();
    } catch (reason) { setError((reason as Error).message); } finally { setBusy(false); }
  }

  return <section className="card clinicRegistry" aria-labelledby="clinic-registry-title">
    <div className="wide">
      <h2 id="clinic-registry-title">Clinics</h2>
      <p>Each clinic&apos;s department, hours and consultation tariff. Only open clinics appear at check-in. Emergency is always open. Clinics marked &quot;Module not built&quot; open in a later phase, after clinical approval.</p>
    </div>
    {error && <div className="alert wide" role="alert">{error}</div>}
    {registry.error && <div className="alert wide" role="alert">{registry.error}</div>}
    {!registry.data && !registry.error && <p className="wide">Loading clinics…</p>}
    {departments.map(department => <div key={department} className="wide clinicDepartment">
      <h3>{department}</h3>
      <ul>{clinics.filter(clinic => clinic.department === department).map(clinic => <li key={clinic.code} aria-label={`${clinic.name} clinic`}>
        <div className="clinicRow">
          <span><strong>{clinic.name}</strong><small>{clinic.code}{clinic.parentCode ? ` · part of ${clinic.parentCode}` : ""}{clinic.checkInName ? ` · check-in: ${clinic.checkInName}` : ""}</small></span>
          <span><small>Hours</small>{clinic.operatingHours || "Not set"}</span>
          <span><small>Tariff</small>{clinic.tariffCode || "None"}{clinic.consultationRule === "ON_CLINICIAN_REQUEST" && <small>Charged only when a clinician adds it</small>}</span>
          <span className={`clinicStatus ${clinic.active ? "open" : clinic.checkInName ? "closed" : "pending"}`}>{clinic.active ? "Open" : clinic.checkInName ? "Closed" : "Module not built"}</span>
          {canEdit && editing !== clinic.code ? <Button type="button" variant="secondary" onClick={() => { setError(""); setEditing(clinic.code); }}>Edit</Button> : <span aria-hidden="true" />}
        </div>
        {clinic.description && <p className="clinicDescription">{clinic.description}</p>}
        {editing === clinic.code && <form className="clinicEdit" onSubmit={event => void save(event, clinic)} aria-label={`Edit ${clinic.name}`}>
          <label>Name *<input name="name" defaultValue={clinic.name} required maxLength={80} /></label>
          <label>Department *<input name="department" defaultValue={clinic.department} required maxLength={80} /></label>
          <label>Operating hours<input name="operatingHours" defaultValue={clinic.operatingHours ?? ""} maxLength={120} placeholder="For example: 24 hours, or Mon–Fri 8am–5pm" /></label>
          <label>Patients served<input name="population" defaultValue={clinic.population ?? ""} maxLength={120} placeholder="For example: All ages" /></label>
          <label>Consultation tariff code<input name="tariffCode" defaultValue={clinic.tariffCode ?? ""} maxLength={60} placeholder="Code from Services & pricing" /></label>
          <label className="wide">Description<textarea name="description" defaultValue={clinic.description ?? ""} maxLength={500} rows={2} /></label>
          <label className="checkRow"><input type="checkbox" name="active" defaultChecked={clinic.active} disabled={clinic.code === "EMERGENCY"} /> Open for check-in</label>
          {clinic.code === "EMERGENCY" && <input type="hidden" name="active" value="on" />}
          <label className="wide">Reason for the change *<input name="reason" required minLength={5} maxLength={300} /></label>
          <div className="wide actions"><Button type="submit" disabled={busy}>Save clinic</Button><Button type="button" variant="secondary" disabled={busy} onClick={() => setEditing(null)}>Cancel</Button></div>
        </form>}
      </li>)}</ul>
    </div>)}
  </section>;
}
