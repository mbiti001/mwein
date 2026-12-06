"use client";

import { useCallback, useEffect, useState } from "react";
import { jsonRequest } from "@/lib/client-http";

type Window = { bookable: true; from: string; to: string; suggested: string } | { bookable: false; reason: string };
type Row = {
  prescriptionId: string;
  medicine: string;
  booked: { id: string; scheduledAt: string; reminderPrepared: boolean } | null;
  window: Window;
};
type Data = { messagingConsent: boolean; hasContact: boolean; refills: Row[] };

const when = (value: string) => new Date(value).toLocaleString("en-KE", { timeZone: "Africa/Nairobi", weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** After supply, book the patient's next refill so reception can send the reminder. */
export default function RefillAppointments({ visitId, refreshKey }: { visitId: string; refreshKey: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    try { setData(await jsonRequest<Data>(`/api/visits/${visitId}/refill-appointments`)); }
    catch (reason) { setError((reason as Error).message); }
  }, [visitId]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  if (!data?.refills.length) return error ? <p className="alert" role="alert">{error}</p> : null;
  const canMessage = data.messagingConsent && data.hasContact;
  async function book(row: Row) {
    if (busy || !row.window.bookable) return;
    const date = dates[row.prescriptionId] || row.window.suggested;
    setBusy(row.prescriptionId); setError(""); setNotice("");
    try {
      await jsonRequest(`/api/visits/${visitId}/refill-appointments`, { method: "POST", body: JSON.stringify({ prescriptionId: row.prescriptionId, date, time: "09:00" }) }, "The refill appointment could not be booked");
      setNotice(`Next refill of ${row.medicine} booked for ${date}. ${canMessage ? "Reception will prepare the SMS reminder from Appointments." : "Tell the patient the date — there is no SMS consent or phone number on file."}`);
      await load();
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(""); }
  }
  return <section className="card refillAppointments" aria-label="Next refill appointment">
    <header><h2>Next refill appointment</h2><p>{canMessage ? "The patient agreed to SMS reminders. Reception prepares the reminder from Appointments before the date." : "No SMS consent or phone number on file. Tell the patient the date before they leave."}</p></header>
    {error && <p className="alert" role="alert">{error}</p>}
    {notice && <p className="alert success" role="status">{notice}</p>}
    <ul className="refillAppointmentList">{data.refills.map(row => <li key={row.prescriptionId}>
      <strong>{row.medicine}</strong>
      {row.booked
        ? <span>Booked for {when(row.booked.scheduledAt)}{row.booked.reminderPrepared ? " · reminder prepared" : ""}</span>
        : row.window.bookable
          ? <span className="refillBookRow">
              <label>Refill date
                <input type="date" name={`refillDate-${row.prescriptionId}`} min={row.window.from} max={row.window.to} value={dates[row.prescriptionId] || row.window.suggested} onChange={event => setDates(current => ({ ...current, [row.prescriptionId]: event.target.value }))} />
              </label>
              <small>Suggested when this supply runs out. Allowed {row.window.from} to {row.window.to}.</small>
              <button type="button" className="primary" disabled={Boolean(busy)} onClick={() => void book(row)}>{busy === row.prescriptionId ? "Booking…" : "Book refill appointment"}</button>
            </span>
          : <span className="refillRefused">{row.window.reason}</span>}
    </li>)}</ul>
  </section>;
}
