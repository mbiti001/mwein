"use client";
import { RecordFields } from "./RecordFields";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  allowedClaimStatuses,
  type ClaimStatus,
} from "@/lib/billing";
import { jsonRequest } from "@/lib/client-http";
import { Button } from "./ui/Button";
import CashierShiftPanel from "@/components/CashierShiftPanel";
import { FacilityLetterhead } from "@/components/FacilityBrand";
import VisitCoveragePanel, { type VisitCoverageView } from "@/components/VisitCoveragePanel";
import PayerRegisterPanel from "@/components/PayerRegisterPanel";
import InvoiceDiscountPanel, { type InvoiceDiscountRow } from "@/components/InvoiceDiscountPanel";
import { discountTotal } from "@/lib/invoice-discounts";
import { REFILL_CLINIC } from "@/lib/refills";
type Visit = {
  /** Present for cash, non-emergency visits: what must be paid before laboratory or pharmacy service. */
  prepayment?: { dueBeforeService: number; medicineAdvance: number };
  queues?: { servicePoint: string; status: string }[];
  id: string;
  visitNumber: string;
  status: string;
  priority: string;
  clinicallyClosedAt?: string | null;
  clinic?: string;
  facility?: { name: string; code: string };
  patient: { fullName: string; patientNumber: string };
  invoice?: {
    id: string;
    invoiceNumber: string;
    status: string;
    currency: string;
    items: {
      id: string;
      serviceCode: string;
      description: string;
      quantity: string;
      unitPrice: string;
    }[];
    payments: {
      id: string;
      method: string;
      status: string;
      amount: string;
      externalReference?: string | null;
      receivedAt: string;
      receipt?: { receiptNumber: string; issuedAt: string } | null;
    }[];
    discounts?: InvoiceDiscountRow[];
    claims: {
      id: string;
      payer: string;
      memberNumber: string;
      claimNumber: string;
      amount: string;
      status: string;
      notes?: string | null;
      shaPreparation?: {
        fund?: string;
        contractVersion?: string;
        preparationOnly?: boolean;
        eligibilityReference?: string;
        referralReference?: string;
        preauthorisationRequired?: boolean;
        preauthorisationReference?: string;
        emergency?: boolean;
        emergencyNotificationReference?: string;
        emergencyNotificationDueAt?: string | null;
        pomsfEmployerId?: string;
        publicServiceGrade?: string;
        readinessIssues?: { code: string; message: string }[];
      } | null;
      createdAt: string;
      lines?: { invoiceItemId: string; amount: string }[];
    }[];
  } | null;
};
type ShaPreflight = {
  mode: "DRAFT_PREPARATION" | "LIVE_GATEWAY";
  draftReady: boolean;
  submissionReady: boolean;
  readyCount: number;
  totalCount: number;
  actionCount: number;
  externalHoldCount: number;
  checks: {
    code: string;
    group: "PATIENT" | "CLINICAL" | "COVERAGE" | "CONTRACT";
    label: string;
    status: "READY" | "ACTION_REQUIRED" | "EXTERNAL_HOLD" | "NOT_APPLICABLE";
    detail: string;
    blocksDraft: boolean;
  }[];
};
const money = (value: number, currency = "KES") =>
  `${currency} ${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function shaPreparationFromForm(form: FormData) {
  const optional = (name: string) => String(form.get(name) || "").trim() || undefined;
  return {
    fund: form.get("shaFund"),
    emergency: form.get("shaEmergency") === "on",
    eligibilityReference: optional("shaEligibilityReference"),
    referralReference: optional("shaReferralReference"),
    preauthorisationRequired: form.get("shaPreauthorisationRequired") === "on",
    preauthorisationReference: optional("shaPreauthorisationReference"),
    emergencyNotificationReference: optional("shaEmergencyNotificationReference"),
    pomsfEmployerId: optional("shaPomsfEmployerId"),
    publicServiceGrade: optional("shaPublicServiceGrade"),
  };
}

function emergencyDeadline(preparation: NonNullable<NonNullable<Visit["invoice"]>["claims"][number]["shaPreparation"]>, now: number) {
  if (!preparation.emergency) return null;
  if (preparation.emergencyNotificationReference) return { state: "RECORDED", text: `Emergency notification recorded · ${preparation.emergencyNotificationReference}` };
  if (!preparation.emergencyNotificationDueAt) return { state: "DUE", text: "Emergency notification deadline was not recorded" };
  const dueAt = new Date(preparation.emergencyNotificationDueAt);
  const remainingMs = dueAt.getTime() - now;
  const hours = Math.max(1, Math.ceil(Math.abs(remainingMs) / (60 * 60 * 1000)));
  return remainingMs < 0
    ? { state: "OVERDUE", text: `Emergency SHA notification overdue by ${hours} hour${hours === 1 ? "" : "s"}` }
    : { state: "DUE", text: `Emergency SHA notification due in ${hours} hour${hours === 1 ? "" : "s"} · ${dueAt.toLocaleString()}` };
}
export default function BillingWorkstation({
  visits,
  permissions,
  onUpdated,
  initialVisitId,
  onInitialVisitOpened,
}: {
  visits: Visit[];
  permissions: string[];
  onUpdated: () => Promise<void>;
  initialVisitId?: string | null;
  onInitialVisitOpened?: () => void;
}) {
  // End-of-visit billing, plus cash patients sent to pay before laboratory or pharmacy service.
  const queue = useMemo(() => visits.filter((v) => v.invoice && (["AWAITING_PAYMENT", "DISCHARGED", "REFERRED"].includes(v.status)
    || (v.prepayment?.dueBeforeService ?? 0) > 0.004
    || (v.queues ?? []).some(entry => entry.servicePoint === "BILLING" && ["WAITING", "CALLED", "IN_PROGRESS"].includes(entry.status)))), [visits]);
  const [active, setActive] = useState<Visit | null>(null);
  useEffect(() => { setActive(current => current ? visits.find(visit => visit.id === current.id) || null : null); }, [visits]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const completionInFlight = useRef(false);
  const paymentInFlight = useRef(false);
  const paymentAttempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const [lastReceipt, setLastReceipt] = useState("");
  const [discountNotice, setDiscountNotice] = useState("");
  useEffect(() => setDiscountNotice(""), [active?.id]);
  const [claimPayer, setClaimPayer] = useState("SHA");
  const [shaFund, setShaFund] = useState("PHF");
  const [shaEmergency, setShaEmergency] = useState(false);
  const [shaPreauthorisationRequired, setShaPreauthorisationRequired] = useState(false);
  const [shaPreflight, setShaPreflight] = useState<ShaPreflight | null>(null);
  const [query, setQuery] = useState("");
  const visibleQueue = useMemo(() => {
    const term = query.trim().toLowerCase();
    return queue.filter(v => !term || `${v.patient.fullName} ${v.patient.patientNumber} ${v.visitNumber} ${v.invoice?.invoiceNumber || ""}`.toLowerCase().includes(term)).slice(0, 50);
  }, [queue, query]);
  const [shaReadiness, setShaReadiness] = useState<{
    ready: boolean;
    contract: { phase: string; activationReady: boolean; draftVersion: string };
  } | null>(null);
  const shaReady = Boolean(shaReadiness?.ready);
  // Only staff who may prepare claims can read SHA readiness; others would only get a refused request.
  const canPrepareClaims = permissions.includes("claims.write");
  useEffect(() => { if (!canPrepareClaims) return; void jsonRequest<{ ready: boolean; contract: { phase: string; activationReady: boolean; draftVersion: string } }>("/api/integrations/sha/readiness", undefined, "SHA readiness could not be checked").then(setShaReadiness).catch(() => setShaReadiness(null)); }, [canPrepareClaims]);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 60_000); return () => window.clearInterval(timer); }, []);
  const emergencyNotifications = useMemo(() => {
    const actions: { visit: Visit; claimNumber: string; deadline: { state: string; text: string } }[] = [];
    for (const visit of visits) {
      for (const claim of visit.invoice?.claims || []) {
        if (!claim.shaPreparation) continue;
        const deadline = emergencyDeadline(claim.shaPreparation, clock);
        if (deadline && deadline.state !== "RECORDED") actions.push({ visit, claimNumber: claim.claimNumber, deadline });
      }
    }
    return actions.sort((left, right) => left.deadline.state === "OVERDUE" ? -1 : right.deadline.state === "OVERDUE" ? 1 : 0);
  }, [visits, clock]);
  const [receiptView, setReceiptView] = useState<{
    visit: Visit;
    payment: any;
  } | null>(null);
  useEffect(() => {
    if (!initialVisitId) return;
    const visit = queue.find(item => item.id === initialVisitId);
    if (visit) { setActive(visit); onInitialVisitOpened?.(); }
  }, [initialVisitId, queue, onInitialVisitOpened]);
  const invoice = active?.invoice;
  const total =
    invoice?.items.reduce(
      (s, i) => s + Number(i.quantity) * Number(i.unitPrice),
      0,
    ) || 0;
  const paid =
    invoice?.payments
      .filter((p) => p.status === "CONFIRMED")
      .reduce((s, p) => s + Number(p.amount), 0) || 0;
  const claimed = invoice?.claims.filter(c => ["SUBMITTED", "APPROVED", "PAID"].includes(c.status)).reduce((sum, c) => sum + Number(c.amount), 0) || 0;
  // Active discounts reduce what the patient owes, like a payment, but are never cash received.
  const discounted = discountTotal(invoice?.discounts);
  const balance = Math.max(0, Math.round((total - paid - discounted - claimed) * 100) / 100);
  // A refill pharmacy served alone reaches billing without a consultation; the server re-checks it.
  const refillReady = active?.clinic === REFILL_CLINIC && active.status === "AWAITING_PAYMENT" && !active.clinicallyClosedAt;
  // Payer cover for the open visit. With cover, only the decided patient share is collectible.
  const [coverageView, setCoverageView] = useState<VisitCoverageView | null>(null);
  const onCoverageLoaded = useCallback((view: VisitCoverageView | null) => setCoverageView(view), []);
  useEffect(() => setCoverageView(null), [active?.id]);
  const activeCoverage = coverageView?.visitId === active?.id ? coverageView?.coverage ?? null : null;
  const prepayment = !activeCoverage ? active?.prepayment : undefined;
  const credit = Math.max(0, Math.round((paid + discounted - total - (prepayment?.medicineAdvance ?? 0)) * 100) / 100);
  const patientDue = activeCoverage && coverageView?.split ? coverageView.split.patientBalance : Math.round(Math.max(0, total + (prepayment?.medicineAdvance ?? 0) - paid - discounted - claimed) * 100) / 100;
  const splitItem = (id: string) => coverageView?.split?.items.find(item => item.id === id);
  useEffect(() => { if (activeCoverage) { setClaimPayer(activeCoverage.payer.type); if (activeCoverage.shaFund) setShaFund(activeCoverage.shaFund); } }, [activeCoverage]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invoice || !active || busy || paymentInFlight.current) return;
    paymentInFlight.current = true;
    setError(""); setBusy(true);
    const form = new FormData(event.currentTarget);
    const input = { method: form.get("method"), amount: Number(form.get("amount")), externalReference: String(form.get("externalReference") || "").trim() || undefined };
    const fingerprint = JSON.stringify([invoice.id, input]);
    if (paymentAttempt.current?.fingerprint !== fingerprint)
      paymentAttempt.current = { fingerprint, key: crypto.randomUUID() };
    try {
      const data = await jsonRequest<any>(`/api/invoices/${invoice.id}/payments`, {
        method: "POST", body: JSON.stringify({ ...input, idempotencyKey: paymentAttempt.current.key }),
      }, "Payment could not be recorded");
      setLastReceipt(`Payment recorded · Receipt ${data.payment.receipt?.receiptNumber || "Not recorded"}`);
      setReceiptView({ visit: active, payment: data.payment });
      paymentAttempt.current = null;
      try { await onUpdated(); }
      catch { setError("Payment was recorded and the receipt is shown. The queue could not refresh; reload it before recording another payment."); }
    } catch (e) { setError((e as Error).message); }
    finally { paymentInFlight.current = false; setBusy(false); }
  }
  async function claim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invoice) return;
    setBusy(true);
    setError("");
    const f = new FormData(event.currentTarget);
    const payer = String(f.get("payer"));
    try {
      const d = await jsonRequest<any>(`/api/invoices/${invoice.id}/claims`, {
          method: "POST",
          body: JSON.stringify({
            payer,
            memberNumber: f.get("memberNumber"),
            coveredItemIds: f.getAll("coveredItemIds"),
            notes: f.get("claimNotes") || undefined,
            submit: payer === "SHA" ? shaReady : true,
            shaPreparation: payer === "SHA" ? shaPreparationFromForm(f) : undefined,
          }),
        }, "Claim could not be created");
      setLastReceipt(`Claim ${d.claim.claimNumber} ${d.claim.status === "DRAFT" ? "saved as draft; visit remains awaiting submission" : d.visitCompleted ? "submitted; visit completed" : "submitted; collect any patient-pay balance before completing the visit"}`);
      await onUpdated();
      setActive(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function reviewShaClaim(formElement: HTMLFormElement) {
    if (!invoice || !formElement.reportValidity()) return;
    setBusy(true);
    setError("");
    const form = new FormData(formElement);
    try {
      const data = await jsonRequest<{ preflight: ShaPreflight }>(`/api/invoices/${invoice.id}/claims/preflight`, {
        method: "POST",
        body: JSON.stringify({
          memberNumber: form.get("memberNumber"),
          coveredItemIds: form.getAll("coveredItemIds"),
          shaPreparation: shaPreparationFromForm(form),
        }),
      }, "SHA claim readiness could not be checked");
      setShaPreflight(data.preflight);
    } catch (reason) {
      setError((reason as Error).message);
      setShaPreflight(null);
    } finally {
      setBusy(false);
    }
  }
  async function reverse(paymentId: string, reason: string) {
    if (busy) return;
    if (reason.trim().length < 5)
      return setError("Enter a clear reversal reason");
    setBusy(true);
    setError("");
    try {
      await jsonRequest(`/api/payments/${paymentId}/reverse`, {
          method: "POST",
          body: JSON.stringify({ reason }),
        }, "Payment could not be reversed");
      await onUpdated();
      setActive(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function completeVisit() {
    if (!active || completionInFlight.current) return;
    completionInFlight.current = true;
    setBusy(true); setError("");
    try {
      await jsonRequest(`/api/visits/${active.id}/complete`, { method: "POST" }, "Visit could not be completed");
      setLastReceipt(`${active.visitNumber} completed and removed from active patient flow.`);
      setActive(null);
      try { await onUpdated(); } catch { setError("Visit completion is saved. The worklist could not refresh; reload it before continuing."); }
    } catch (reason) { setError((reason as Error).message); }
    finally { completionInFlight.current = false; setBusy(false); }
  }
  async function updateClaim(
    event: FormEvent<HTMLFormElement>,
    claimId: string,
  ) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const data = await jsonRequest<any>(`/api/claims/${claimId}/status`, {
        method: "POST",
        body: JSON.stringify({
          status: form.get("status"),
          notes: form.get("notes"),
        }),
      }, "Claim status could not be updated");
      setLastReceipt(`Claim ${data.claim.claimNumber} marked ${data.claim.status}`);
      await onUpdated();
      setActive(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (receiptView) {
    const v = receiptView.visit,
      p = receiptView.payment;
    return (
      <>
        <header className="noPrint">
          <div>
            <p className="eyebrow">Payment receipt</p>
            <h1>{p.receipt.receiptNumber}</h1>
          </div>
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                setReceiptView(null);
                setActive(null);
              }}
            >
              ← Billing
            </Button>{" "}
            <Button variant="primary" onClick={() => window.print()}>
              Print receipt
            </Button>
          </div>
        </header>
        {error && <div className="alert noPrint" role="alert">{error}</div>}
        <article className="visitSummaryPaper receiptPaper">
          <FacilityLetterhead
            facilityName={v.facility?.name}
            title="Official receipt"
            reference={p.receipt.receiptNumber}
            badge={<strong className="signedStatus">PAID</strong>}
          />
          <RecordFields fields={[
            { label: "Received from", value: v.patient.fullName }, { label: "Patient number", value: v.patient.patientNumber },
            { label: "Invoice", value: v.invoice!.invoiceNumber }, { label: "Visit", value: v.visitNumber },
            { label: "Payment method", value: p.method }, { label: "External reference", value: p.externalReference },
            { label: "Date", value: new Date(p.receivedAt).toLocaleString() },
            ...(discountTotal(v.invoice!.discounts) > 0.004 ? [{ label: "Discount on this invoice", value: money(discountTotal(v.invoice!.discounts), v.invoice!.currency) }] : []),
          ]} />
          <div className="receiptAmount">
            <small>Amount received</small>
            <strong>{money(Number(p.amount), v.invoice!.currency)}</strong>
          </div>
          <footer>
            <p>Computer-generated receipt. Payment reference: {p.reference}</p>
          </footer>
        </article>
      </>
    );
  }
  if (!active || !invoice)
    return (
      <>
        <header>
          <div>
            <p className="eyebrow">Billing workstation</p>
            <h1>Invoices awaiting settlement</h1>
            <p>
              Review automatically generated charges, receive payment and close
              eligible visits.
            </p>
          </div>
        </header>
        {error && <div className="alert" role="alert">{error}</div>}
        {visits.some(visit => visit.clinicallyClosedAt && !visit.invoice) && <section className="card"><h2>Billing review needed · no invoice</h2><p>These clinically discharged visits remain open for administrative review. Ask the billing administrator to resolve the missing invoice before completion.</p>{visits.filter(visit => visit.clinicallyClosedAt && !visit.invoice).map(visit => <p key={visit.id}>{visit.patient.fullName} · {visit.visitNumber}</p>)}</section>}
        {lastReceipt && (
          <div className="alert success" role="status">
            {lastReceipt}
          </div>
        )}
        {permissions.includes("billing.write") && <CashierShiftPanel permissions={permissions} />}
        {permissions.includes("payers.manage") && <PayerRegisterPanel />}
        {emergencyNotifications.length > 0 && <section className="card"><div className="cardHead"><div><h2>SHA emergency notifications</h2><p>Draft Part B3 requires emergency care to proceed without delay and notification to SHA within 24 hours.</p></div><strong>{emergencyNotifications.length}</strong></div><div className="queue">{emergencyNotifications.map(action => <button className={`row ${action.deadline.state === "OVERDUE" ? "urgent" : "priority"}`} type="button" onClick={() => setActive(action.visit)} key={action.claimNumber}><span className="dot"/><div><strong>{action.visit.patient.fullName} · {action.claimNumber}</strong><small>{action.deadline.text}</small></div><b>Open claim</b></button>)}</div></section>}
        <section className="card">
          <label className="listSearch">Find a visit<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Patient, patient number, visit or invoice" /></label>
          {visibleQueue.length ? (
            <div className="queue">
              {visibleQueue.map((v) => {
                const t = v.invoice!.items.reduce(
                    (s, i) => s + Number(i.quantity) * Number(i.unitPrice),
                    0,
                  ),
                  p = v
                    .invoice!.payments.filter((i) => i.status === "CONFIRMED")
                    .reduce((s, i) => s + Number(i.amount), 0) + discountTotal(v.invoice!.discounts);
                return (
                  <button
                    className={`row ${v.priority.toLowerCase()}`}
                    onClick={() => setActive(v)}
                    key={v.id}
                  >
                    <span className="dot" />
                    <div>
                      <strong>{v.patient.fullName}</strong>
                      <small>
                        {v.patient.patientNumber} · {v.invoice!.invoiceNumber} ·{" "}
                        {v.status.replaceAll("_", " ")}
                      </small>
                    </div>
                    <b>{money(Math.max(0, t - p), v.invoice!.currency)}</b>
                    <time>{v.invoice!.status.replaceAll("_", " ")}</time>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="empty">
              <strong>{query ? "No matching visit" : "No active visits awaiting billing closure"}</strong>
              <p>{query ? "Try a different patient name or reference." : "Settled visits disappear after they are completed."}</p>
            </div>
          )}
        </section>
      </>
    );
  return (
    <>
      <header>
        <div>
          <p className="eyebrow">Invoice settlement</p>
          <h1>{active.patient.fullName}</h1>
          <p>
            {active.patient.patientNumber} · {active.visitNumber}
          </p>
        </div>
        <Button variant="secondary" disabled={busy} onClick={() => setActive(null)}>
          ← Back to invoices
        </Button>
      </header>
      {error && <div className="alert" role="alert">{error}</div>}
      {discountNotice && <div className="alert success noPrint" role="status">{discountNotice}</div>}
      <section className="card billingDocument">
        <FacilityLetterhead
          facilityName={active.facility?.name}
          title="Invoice"
          reference={invoice.invoiceNumber}
          badge={<strong>{invoice.status.replaceAll("_", " ")}</strong>}
        />
        <div className="cardHead">
          <div>
            <h2>Patient invoice</h2>
            <p>{active.patient.fullName} · {active.patient.patientNumber} · {active.visitNumber}</p>
          </div>
          <Button variant="secondary" onClick={() => window.print()}>
            Print invoice
          </Button>
        </div>
        <table className="reportResults">
          <thead>
            <tr>
              <th>Code</th>
              <th>Service/item</th>
              <th>Qty</th>
              <th>Unit price</th>
              <th>Amount</th>
            </tr>
          </thead>
          <tbody>
            {invoice.items.map((i) => (
              <tr key={i.id}>
                <td>{i.serviceCode}</td>
                <td>{i.description}</td>
                <td>{Number(i.quantity)}</td>
                <td>{money(Number(i.unitPrice), invoice.currency)}</td>
                <td>
                  {money(
                    Number(i.quantity) * Number(i.unitPrice),
                    invoice.currency,
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="billingTotals">
          <span>
            Total <strong>{money(total, invoice.currency)}</strong>
          </span>
          <span>
            Paid <strong>{money(paid, invoice.currency)}</strong>
          </span>
          {discounted > 0.004 && <span>
            Discount <strong>− {money(discounted, invoice.currency)}</strong>
          </span>}
          <span>
            Insurance allocated <strong>{money(claimed, invoice.currency)}</strong>
          </span>
          <span>
            Patient pays <strong>{money(balance, invoice.currency)}</strong>
          </span>
        </div>
        {prepayment && prepayment.dueBeforeService > 0.004 && (
          <p className="alert prepaymentDue" role="status">
            <strong>Pay before service: {money(prepayment.dueBeforeService, invoice.currency)}</strong> Cash patients pay for consultation, laboratory tests and medicines before the laboratory or pharmacy serves them.
            {prepayment.medicineAdvance > 0.004 && <> Includes {money(prepayment.medicineAdvance, invoice.currency)} for prescribed medicines not yet supplied; pharmacy charges each supply against it.</>}
          </p>
        )}
        {credit > 0.004 && (
          <p className="alert" role="status">
            <strong>Credit due to patient: {money(credit, invoice.currency)}</strong> More was paid than was supplied. Refund by reversing the receipt and recording the correct amount.
          </p>
        )}
        {invoice.payments.length > 0 && (
          <div className="paymentHistory">
            <h3>Payments and receipts</h3>
            {invoice.payments.map((p) => (
              <div key={p.id}>
                <span>
                  {new Date(p.receivedAt).toLocaleString()} · {p.method}
                  {p.externalReference ? ` · ${p.externalReference}` : ""}
                </span>
                <strong>
                  {money(Number(p.amount), invoice.currency)} ·{" "}
                  {p.receipt?.receiptNumber} · {p.status}
                </strong>
                {permissions.includes("billing.reverse") && p.status === "CONFIRMED" && (
                  <span className="reversalControl noPrint">
                    <input
                      aria-label={`Reversal reason ${p.receipt?.receiptNumber}`}
                      placeholder="Reason to reverse"
                    />
                    <Button
                      type="button"
                      variant="danger"
                      disabled={busy}
                      onClick={(e) =>
                        reverse(
                          p.id,
                          (
                            e.currentTarget
                              .previousElementSibling as HTMLInputElement
                          ).value,
                        )
                      }
                    >
                      Reverse
                    </Button>
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
      {coverageView?.visitId === active.id && !activeCoverage && (permissions.includes("billing.write") || (invoice.discounts?.length ?? 0) > 0) && (
        <InvoiceDiscountPanel key={`${active.id}:${invoice.discounts?.length ?? 0}`} invoiceId={invoice.id} currency={invoice.currency} charges={total} discounted={discounted}
          balance={balance} discounts={invoice.discounts ?? []} canGive={permissions.includes("billing.write") && !["PAID", "VOID"].includes(invoice.status)}
          canReverse={permissions.includes("billing.reverse")}
          onChanged={async message => { setDiscountNotice(message); await onUpdated(); }} />
      )}
      {(permissions.includes("billing.read") || permissions.includes("billing.write")) && <VisitCoveragePanel key={active.id} visitId={active.id} invoiceId={invoice.id} lines={invoice.items} currency={invoice.currency} canWrite={permissions.includes("billing.write")} onLoaded={onCoverageLoaded} />}
      {permissions.includes("billing.write") && balance <= 0.001 && <section className="card noPrint visitClosure"><div><h2>Finish this visit</h2><p>Completion removes the patient from active queues. The system checks clinical closure, orders and financial cover before completing the visit.</p></div>{!active.clinicallyClosedAt && !refillReady && <p role="status">Awaiting clinician discharge and follow-up plan. Payment is recorded independently.</p>}{refillReady && <p role="status">Medicine refill served by pharmacy. No consultation to close.</p>}<Button variant="primary" type="button" disabled={busy || (!active.clinicallyClosedAt && !refillReady)} onClick={() => void completeVisit()}>{busy ? "Checking…" : "Complete visit"}</Button></section>}
      {permissions.includes("billing.write") && <form className="card dataForm noPrint" onSubmit={submit}>
        <div className="wide">
          <h2>Receive payment</h2>
          <p>Split payments are supported. The server prevents overpayment.</p>
        </div>
        <label>
          Method *
          <select name="method">
            <option value="CASH">Cash</option>
            <option value="MPESA">M-Pesa</option>
            <option value="CARD">Card</option>
            <option value="BANK">Bank transfer</option>
          </select>
        </label>
        <label>
          Amount *
          <input
            name="amount"
            type="number"
            min="0.01"
            step="0.01"
            max={patientDue}
            defaultValue={patientDue.toFixed(2)}
            key={patientDue.toFixed(2)}
            required
          />
        </label>
        <label className="wide">
          Transaction / approval reference
          <input
            name="externalReference"
            placeholder="Required for non-cash methods"
          />
        </label>
        <div className="wide submitBar">
          <span>
            A fully paid visit closes only after consultation is signed and all
            orders are resolved.
          </span>
          <Button type="submit" pending={busy} pendingLabel="Recording…" disabled={patientDue <= 0}>
            Record payment & issue receipt
          </Button>
        </div>
      </form>}
      {permissions.includes("claims.write") && <form className="card dataForm noPrint" onSubmit={claim} onChange={() => setShaPreflight(null)}>
        <div className="wide">
          <h2>Submit payer claim</h2>
          <p>
            SHA, insurer and employer balances are tracked as claims—not cash
            receipts.
          </p>
        </div>
        <label>
          Payer *
          <select name="payer" value={claimPayer} onChange={event => setClaimPayer(event.target.value)} disabled={Boolean(activeCoverage)}>
            <option value="SHA">SHA</option>
            <option value="PRIVATE_INSURER">Private insurer</option>
            <option value="EMPLOYER">Employer</option>
          </select>
        </label>
        <label>
          Member / policy number *<input name="memberNumber" required key={activeCoverage?.id || "manual"} defaultValue={activeCoverage?.memberNumber || ""} readOnly={Boolean(activeCoverage)} />
          {activeCoverage && <input type="hidden" name="payer" value={activeCoverage.payer.type} />}
        </label>
        {claimPayer === "SHA" && <>
          <label>
            Intended SHA fund *
            <select name="shaFund" value={shaFund} onChange={event => setShaFund(event.target.value)} required>
              <option value="PHF">PHF · Primary Healthcare Fund</option>
              <option value="SHIF">SHIF · Social Health Insurance Fund</option>
              <option value="ECCIF">ECCIF · Emergency, Chronic & Critical Illness Fund</option>
              <option value="POMSF">POMSF · Public Officers Medical Scheme Fund</option>
            </select>
          </label>
          <label>
            Eligibility verification reference
            <input name="shaEligibilityReference" placeholder="Pending until SHA verification is available" key={activeCoverage?.id || "manual"} defaultValue={activeCoverage?.eligibilityReference || ""} />
          </label>
          <label>
            Referral / access-exception reference
            <input name="shaReferralReference" placeholder="Required before non-emergency SHIF submission" />
          </label>
          <label className="checks">
            <input name="shaEmergency" type="checkbox" checked={shaEmergency} onChange={event => setShaEmergency(event.target.checked)} />
            Emergency care
          </label>
          {shaEmergency && <label>
            Emergency notification reference
            <input name="shaEmergencyNotificationReference" placeholder="Record after notifying SHA" />
          </label>}
          <label className="checks">
            <input name="shaPreauthorisationRequired" type="checkbox" checked={shaPreauthorisationRequired} onChange={event => setShaPreauthorisationRequired(event.target.checked)} />
            Pre-authorisation required under the draft benefit rules
          </label>
          {shaPreauthorisationRequired && <label>
            Pre-authorisation reference
            <input name="shaPreauthorisationReference" placeholder="Pending until authorised by SHA" />
          </label>}
          {shaFund === "POMSF" && <>
            <label>
              POMSF employer ID
              <input name="shaPomsfEmployerId" placeholder="From SHA eligibility response" />
            </label>
            <label>
              Principal member public-service grade
              <input name="shaPublicServiceGrade" placeholder="Grade returned by SHA" />
            </label>
          </>}
        </>}
        <fieldset className="wide coverageItems"><legend>Services covered by this insurer *</legend><p>{activeCoverage ? "Only the payer share recorded in the payment arrangement is claimed. Lines without a split, or paid fully by the patient, cannot be claimed." : "Untick anything the insurer does not cover. Unticked lines remain on the facility invoice and become payable by the patient."}</p>{invoice.items.map(item => { const allocated = invoice.claims.some(c => ["DRAFT", "SUBMITTED", "APPROVED", "PAID"].includes(c.status) && c.lines?.some(line => line.invoiceItemId === item.id)); const split = activeCoverage ? splitItem(item.id) : undefined; const noCharge = Number(item.quantity) * Number(item.unitPrice) <= 0; const blocked = noCharge || (Boolean(activeCoverage) && (!split?.decided || (split?.payerShare ?? 0) <= 0)); return <label key={`${item.id}:${split?.payerShare ?? "manual"}`}><input type="checkbox" name="coveredItemIds" value={item.id} defaultChecked={!allocated && !blocked} disabled={allocated || blocked}/><span><strong>{item.description}</strong><small>{activeCoverage && split?.decided ? `Payer ${money(split.payerShare, invoice.currency)} · Patient ${money(split.patientShare, invoice.currency)}` : money(Number(item.quantity) * Number(item.unitPrice), invoice.currency)}{allocated ? " · already allocated" : noCharge ? " · no charge, not claimed" : activeCoverage && !split?.decided ? " · split not recorded" : ""}</small></span></label>; })}</fieldset>
        <label>
          Claim note
          <input name="claimNotes" />
        </label>
        {claimPayer === "SHA" && <div className={`wide ${shaReady ? "privacyNotice" : "allergyAlert"}`}><strong>{shaReady ? "SHA gateway configured" : `SHA draft preparation · ${shaReadiness?.contract.draftVersion || "2026-09-09"}`}</strong><span>{shaReady ? "Submission will require verified identity, a signed encounter, ICD-11 coding and completed orders." : "Mwein has not signed the SHA contracts. This records preparation evidence only and cannot be represented as an eligible, authorised or submitted SHA claim."}</span></div>}
        {claimPayer === "SHA" && shaPreflight && <section className={`wide shaPreflightPanel ${shaPreflight.actionCount ? "needsAction" : "isReady"}`} aria-live="polite">
          <div className="shaPreflightSummary">
            <div>
              <span className="eyebrow">SHA claim readiness</span>
              <strong>{!shaPreflight.draftReady ? "Fix the clinical foundation before saving" : shaPreflight.submissionReady ? "Ready for submission" : "Draft can be saved safely"}</strong>
              <small>{shaPreflight.actionCount ? `${shaPreflight.actionCount} item${shaPreflight.actionCount === 1 ? "" : "s"} need attention` : "All facility-controlled checks are complete"}{shaPreflight.externalHoldCount ? ` · ${shaPreflight.externalHoldCount} external hold${shaPreflight.externalHoldCount === 1 ? "" : "s"}` : ""}</small>
            </div>
            <b>{shaPreflight.readyCount}/{shaPreflight.totalCount}</b>
          </div>
          <details className="shaPreflightDetails">
            <summary>View readiness details</summary>
            <div className="shaCheckList">
              {[...shaPreflight.checks].sort((left, right) => {
                const priority = { ACTION_REQUIRED: 0, EXTERNAL_HOLD: 1, READY: 2, NOT_APPLICABLE: 3 };
                return priority[left.status] - priority[right.status];
              }).map(check => <div className={`shaCheck ${check.status.toLowerCase()}`} key={check.code}>
                <span>{check.status === "READY" ? "✓" : check.status === "NOT_APPLICABLE" ? "—" : "!"}</span>
                <div><strong>{check.label}</strong><small>{check.detail}</small></div>
              </div>)}
            </div>
          </details>
        </section>}
        <div className="wide claimSubmitBar">
          {claimPayer === "SHA" && <Button variant="secondary" type="button" disabled={busy} onClick={event => {
            const form = event.currentTarget.form;
            if (form) void reviewShaClaim(form);
          }}>{busy ? "Checking…" : "Review SHA readiness"}</Button>}
          <Button type="submit" pending={busy} pendingLabel="Saving claim…">
            {claimPayer === "SHA" && !shaReady ? "Save SHA claim draft" : "Submit claim"}
          </Button>
        </div>
      </form>}
      {invoice.claims?.length > 0 && (
        <section className="card noPrint">
          <h2>Claims</h2>
          <div className="queue compact">
            {invoice.claims.map((c) => {
              const preparation = c.shaPreparation;
              const deadline = preparation ? emergencyDeadline(preparation, clock) : null;
              const issues = preparation?.readinessIssues || [];
              return <form
                className="row claimRow"
                key={c.id}
                onSubmit={(event) => updateClaim(event, c.id)}
              >
                <span className="dot" />
                <div>
                  <strong>{c.claimNumber}</strong>
                  <small>
                    {c.payer} · Member {c.memberNumber} · {c.status}
                  </small>
                  <small>{c.lines?.length || 0} covered invoice item{c.lines?.length === 1 ? "" : "s"}</small>
                  {c.payer === "SHA" && preparation && <>
                    <small>{preparation.fund || "SHA fund pending"} · draft contract {preparation.contractVersion || "not recorded"} · {issues.length} readiness item{issues.length === 1 ? "" : "s"}</small>
                    {deadline && <small className={deadline.state === "OVERDUE" ? "dangerText" : ""}>{deadline.text}</small>}
                    <details className="managementPanel compact"><summary><span><strong>SHA readiness checklist</strong><small>{issues.length ? `${issues.length} item${issues.length === 1 ? "" : "s"} pending` : "Preparation evidence complete"}</small></span></summary><div className="managementBody queue">
                      <div className="summaryLine"><strong>Clinical claim foundation</strong><span>SHA number matched · encounter signed · ICD-11 coded · orders resolved</span></div>
                      <div className="summaryLine"><strong>Intended fund</strong><span>{preparation.fund || "Pending"}</span></div>
                      <div className="summaryLine"><strong>Eligibility reference</strong><span>{preparation.eligibilityReference || "Pending"}</span></div>
                      {preparation.fund === "SHIF" && <div className="summaryLine"><strong>Referral / exception</strong><span>{preparation.referralReference || "Pending"}</span></div>}
                      {preparation.preauthorisationRequired && <div className="summaryLine"><strong>Pre-authorisation</strong><span>{preparation.preauthorisationReference || "Pending"}</span></div>}
                      {preparation.fund === "POMSF" && <><div className="summaryLine"><strong>POMSF employer ID</strong><span>{preparation.pomsfEmployerId || "Pending"}</span></div><div className="summaryLine"><strong>Public-service grade</strong><span>{preparation.publicServiceGrade || "Pending"}</span></div></>}
                      {issues.map(issue => <div className="alert" key={issue.code}>{issue.message}</div>)}
                      {!issues.length && <div className="alert success" role="status">All preparation evidence currently required by the draft workflow is recorded. Live submission remains disabled.</div>}
                    </div></details>
                  </>}
                </div>
                <b>{money(Number(c.amount), invoice.currency)}</b>
                {permissions.includes("claims.write") && allowedClaimStatuses(c.status as ClaimStatus).length > 0 && c.payer !== "SHA" && (
                  <div className="claimActions">
                    <select name="status" aria-label={`Status for ${c.claimNumber}`}>
                      {allowedClaimStatuses(c.status as ClaimStatus).map((status) => (
                        <option value={status} key={status}>
                          {status === "PAID"
                            ? "Mark paid"
                            : status.charAt(0) + status.slice(1).toLowerCase()}
                        </option>
                      ))}
                    </select>
                    <input name="notes" placeholder="Required note" minLength={2} required />
                    <Button type="submit" variant="secondary" pending={busy} pendingLabel="Updating…">Update</Button>
                  </div>
                )}
              </form>;
            })}
          </div>
        </section>
      )}
    </>
  );
}
