"use client";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { chargeMoney } from "@/lib/order-charges";
import { useWorklist } from "@/lib/use-worklist";
import { CLINICIAN_CONSULTATION_REASON_MIN } from "@/lib/clinic-registry";

type RegistryClinic = { code: string; tariffCode: string | null; consultationRule?: string };
type ChargeLine = { id: string; serviceCode: string; unitPrice: string | number; quantity?: string | number };
type CatalogueItem = { code: string; unitPrice: string };

/**
 * Family Planning walk-ins pay no consultation fee (owner rule). When a clinician decides a
 * consultation was needed, they add the clinic's one fee here with a reason that is audited.
 * Other clinics charge at check-in and show nothing.
 */
export default function ClinicianConsultationCharge({ visitId, clinicCode, clinicName, items = [], catalogue = [] }: {
  visitId: string;
  clinicCode?: string | null;
  clinicName: string;
  items?: ChargeLine[];
  catalogue?: CatalogueItem[];
}) {
  const registry = useWorklist<{ clinics: RegistryClinic[] }>(clinicCode ? "/api/clinics" : null);
  const clinic = registry.data?.clinics.find(item => item.code === clinicCode);
  const [charged, setCharged] = useState<ChargeLine | null>(() => items.find(item => item.serviceCode.startsWith("CONSULT-")) ?? null);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (!clinic || clinic.consultationRule !== "ON_CLINICIAN_REQUEST") return null;
  const price = catalogue.find(item => item.code === clinic.tariffCode)?.unitPrice;
  const priceText = price ? chargeMoney(Number(price)) : "the configured tariff";

  async function add() {
    if (busy || reason.trim().length < CLINICIAN_CONSULTATION_REASON_MIN) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/visits/${visitId}/consultation-charge`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: reason.trim() }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "The consultation fee could not be added");
      setCharged(body.item);
      setAsking(false); setReason("");
      setMessage(body.alreadyCharged ? "A consultation fee was already on this visit; nothing was added." : "Consultation fee added to the visit invoice. Your reason was recorded.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The consultation fee could not be added");
    } finally {
      setBusy(false);
    }
  }

  return <section className="consultationChargePanel span2" aria-labelledby={`consultation-charge-${visitId}`}>
    <h3 id={`consultation-charge-${visitId}`}>Consultation fee</h3>
    {charged
      ? <p className="consultationChargeState"><strong>Charged:</strong> {chargeMoney(Number(charged.unitPrice) * Number(charged.quantity ?? 1))} consultation fee is on this visit&apos;s invoice.</p>
      : <p className="consultationChargeState"><strong>No consultation fee.</strong> {clinicName} walk-ins are not charged a consultation. Add one only if this patient needed a clinical consultation.</p>}
    {!charged && !asking && <Button type="button" variant="secondary" onClick={() => { setAsking(true); setMessage(""); }}>Add consultation fee ({priceText})</Button>}
    {!charged && asking && <div className="consultationChargeConfirm">
      <label>Why was a consultation needed?
        <textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={300} rows={3} aria-describedby={`consultation-charge-help-${visitId}`} />
      </label>
      <small id={`consultation-charge-help-${visitId}`}>At least {CLINICIAN_CONSULTATION_REASON_MIN} characters. The reason is kept in the audit log. Adds {priceText} once; the visit can carry only one consultation fee.</small>
      <div className="actions">
        <Button type="button" onClick={add} disabled={busy || reason.trim().length < CLINICIAN_CONSULTATION_REASON_MIN}>{busy ? "Adding…" : `Add ${priceText}`}</Button>
        <Button type="button" variant="secondary" onClick={() => { setAsking(false); setReason(""); }} disabled={busy}>Cancel</Button>
      </div>
    </div>}
    {message && <p role="status" className="consultationChargeMessage">{message}</p>}
  </section>;
}
