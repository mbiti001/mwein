"use client";
import { FormEvent, useRef, useState } from "react";
import { jsonRequest } from "@/lib/client-http";
import { DISCOUNT_CAP_PERCENT, discountHeadroom } from "@/lib/invoice-discounts";
import { Button } from "./ui/Button";

export type InvoiceDiscountRow = {
  id: string;
  amount: string;
  eligibleAmount: string;
  reason: string;
  createdAt: string;
  createdBy?: { displayName: string } | null;
  reversedAt?: string | null;
  reversalReason?: string | null;
  reversedBy?: { displayName: string } | null;
};

const money = (value: number, currency: string) => `${currency} ${value.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const cents = (value: number) => Math.round(value * 100) / 100;

/**
 * Optional discount on a cash visit (owner rule: at most 10% cumulative of the charges).
 * The cashier sees the reduction and the balance after it before posting; the server and the
 * database enforce the cap again. Shown only for visits without payer cover.
 */
export default function InvoiceDiscountPanel({ invoiceId, currency, charges, discounted, balance, discounts, canGive, canReverse, onChanged }: {
  invoiceId: string;
  currency: string;
  charges: number;
  discounted: number;
  balance: number;
  discounts: InvoiceDiscountRow[];
  canGive: boolean;
  canReverse: boolean;
  onChanged: (message: string) => Promise<void>;
}) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const headroom = Math.min(discountHeadroom(charges, discounted), balance);
  const value = Number(amount);
  const valid = Number.isFinite(value) && value > 0 && cents(value) === value && value <= headroom + 0.0001 && reason.trim().length >= 5;
  const after = cents(Math.max(0, balance - (Number.isFinite(value) ? value : 0)));

  async function post(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || busy) return;
    if (!reviewing) { setReviewing(true); return; }
    const fingerprint = JSON.stringify([invoiceId, value, reason.trim()]);
    if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, key: crypto.randomUUID() };
    setBusy(true); setError("");
    try {
      await jsonRequest(`/api/invoices/${invoiceId}/discounts`, { method: "POST", body: JSON.stringify({ idempotencyKey: attempt.current.key, amount: value, reason: reason.trim() }) }, "Discount could not be posted");
      attempt.current = null; setAmount(""); setReason(""); setReviewing(false);
      await onChanged(`Discount of ${money(value, currency)} posted. Balance now ${money(after, currency)}.`);
    } catch (reasonError) { setError((reasonError as Error).message); setReviewing(false); }
    finally { setBusy(false); }
  }

  async function reverse(id: string, why: string) {
    if (busy) return;
    if (why.trim().length < 5) return setError("Enter a clear reason to reverse the discount");
    setBusy(true); setError("");
    try {
      await jsonRequest(`/api/invoices/${invoiceId}/discounts/${id}/reverse`, { method: "POST", body: JSON.stringify({ reason: why.trim() }) }, "Discount could not be reversed");
      await onChanged("Discount reversed. The full balance is owed again.");
    } catch (reasonError) { setError((reasonError as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <section className="card noPrint discountPanel" aria-labelledby="discount-heading">
      <div className="cardHead">
        <div>
          <h2 id="discount-heading">Discount</h2>
          <p>Optional. At most {DISCOUNT_CAP_PERCENT}% of the charges in total ({money(cents(Math.floor(charges * DISCOUNT_CAP_PERCENT) / 100), currency)} on this invoice). Cash visits only.</p>
        </div>
      </div>
      {error && <div className="alert" role="alert">{error}</div>}
      {discounts.length > 0 && (
        <ul className="discountHistory">
          {discounts.map(item => (
            <li key={item.id} className={item.reversedAt ? "reversed" : undefined}>
              <span>
                <strong>{money(Number(item.amount), currency)}</strong> · {item.reason}
                <small> · {item.createdBy?.displayName ?? "Staff"} · {new Date(item.createdAt).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}</small>
                {item.reversedAt && <small> · Reversed by {item.reversedBy?.displayName ?? "staff"}: {item.reversalReason}</small>}
              </span>
              {!item.reversedAt && canReverse && (
                <span className="reversalControl">
                  <input aria-label={`Reason to reverse discount of ${money(Number(item.amount), currency)}`} placeholder="Reason to reverse" />
                  <Button type="button" variant="danger" disabled={busy} onClick={event => void reverse(item.id, (event.currentTarget.previousElementSibling as HTMLInputElement).value)}>Reverse</Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {canGive && (headroom > 0.004 ? (
        <form className="dataForm" onSubmit={post}>
          <label>
            Discount amount ({currency}) *
            <input name="discountAmount" type="number" min="0.01" step="0.01" max={headroom.toFixed(2)} value={amount} required
              onChange={event => { setAmount(event.target.value); setReviewing(false); }} aria-describedby="discount-limit" />
            <small id="discount-limit">Up to {money(headroom, currency)} more</small>
          </label>
          <label className="wide">
            Reason *
            <input name="discountReason" value={reason} minLength={5} maxLength={300} required placeholder="For example: hardship approved by the facility manager"
              onChange={event => { setReason(event.target.value); setReviewing(false); }} />
          </label>
          <div className="wide discountPreview" role="status" aria-live="polite">
            <span>Balance now <strong>{money(balance, currency)}</strong></span>
            <span>Discount <strong>− {money(Number.isFinite(value) && value > 0 ? value : 0, currency)}</strong></span>
            <span>Balance after <strong>{money(after, currency)}</strong></span>
          </div>
          {amount && value > headroom + 0.0001 && <p className="alert" role="alert">That is more than the {DISCOUNT_CAP_PERCENT}% limit allows. At most {money(headroom, currency)} more can be discounted.</p>}
          <div className="wide submitBar">
            <span>{reviewing ? "Check the amounts above, then post. This is recorded with your name and reason." : "Review the amounts before posting."}</span>
            {reviewing && <Button type="button" variant="secondary" disabled={busy} onClick={() => setReviewing(false)}>Change</Button>}
            <Button type="submit" variant={reviewing ? "primary" : "secondary"} pending={busy} pendingLabel="Posting…" disabled={!valid}>{reviewing ? "Post discount" : "Review discount"}</Button>
          </div>
        </form>
      ) : <p className="muted">No more discount can be given on this invoice.</p>)}
    </section>
  );
}
