"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { SearchablePicker } from "./SearchablePicker";
import { chargeMoney, orderCharge, type OrderCharge } from "@/lib/order-charges";
import { directIssueConversion, frequencyLabel, prescriptionCalculation, readPrescribingDefaults, type PrescribingDefaults } from "@/lib/prescribing-defaults";
import { jsonRequest } from "@/lib/client-http";
import { RefillHistoryList, type HistoryRow } from "./RefillHistory";
import { additionalInstructions, instructionDisplay, MAX_REFILLS, prescriptionPriorities } from "@/lib/eprescription";

const prescriptionColumns = ["Duration", "Medication", "Instructions", "Quantity", "Unit price", "Total", "Status / action"] as const;

function PrescriptionCell({ label, children }: {
  label: typeof prescriptionColumns[number];
  children: ReactNode;
}) {
  return <td role="cell">
    <span className="rxCellLabel" aria-hidden="true">{label}</span>
    {children}
  </td>;
}

export function DispensingNotes({ prescription }: { prescription: { refillsAllowed?: number; earliestRefillDate?: string | null; refillValidUntil?: string | null; refillIntervalDays?: number | null; substitutionAllowed?: boolean; substitutionReason?: string | null } }) {
  const refillLimits = [
    prescription.earliestRefillDate ? `not before ${prescription.earliestRefillDate.slice(0, 10)}` : "",
    prescription.refillIntervalDays ? `at least ${prescription.refillIntervalDays} days apart` : "",
    prescription.refillValidUntil ? `expire ${prescription.refillValidUntil.slice(0, 10)}` : "",
  ].filter(Boolean).join(", ");
  const notes = [
    prescription.refillsAllowed ? `Refills: ${prescription.refillsAllowed}${refillLimits ? ` (${refillLimits})` : ""}` : "",
    prescription.substitutionAllowed === false ? `No generic substitution: ${prescription.substitutionReason || "reason not recorded"}` : "",
  ].filter(Boolean);
  return notes.length ? <small className="rxDispensingNotes">{notes.join(" · ")}</small> : null;
}

type Medicine = {
  code: string;
  name: string;
  category: string;
  active?: boolean;
  unitOfMeasure?: string | null;
  genericName?: string | null;
  strength?: string | null;
  dosageForm?: string | null;
  prescribingDefaults?: unknown;
};
type Line = {
  medicineCode: string;
  needsRefill: boolean;
  refillsAllowed: string;
  earliestRefillDate: string;
  refillValidUntil: string;
  refillIntervalDays: string;
  substitutionAllowed: boolean;
  substitutionReason: string;
  additionalInstructionCodes: string[];
  isPrn: boolean;
  prnIndication: string;
  calculationDefaults?: PrescribingDefaults;
  issueUnit?: string;
  indication: string;
  dose: string;
  doseQuantity: string;
  route: string;
  frequency: string;
  frequencyPerDay: string;
  durationDays: string;
  startDate: string;
  stopDate: string;
  quantity: string;
  quantityConfirmed: boolean;
  instructions: string;
  doseTiming: string;
  sequenceNote: string;
  existingOrderId?: string;
  expectedPrescriptionKey?: string | null;
  correctionReason?: string;
};
export type PrescriptionOrder = {
  id: string;
  charge?: OrderCharge;
  quotedUnitPrice?: string | number | null;
  invoiceItems?: { quantity: string; unitPrice: string }[];
  type: string;
  status: string;
  priority?: string;
  displayName: string;
  clinicalIndication?: string | null;
  requestedAt?: string;
  orderedBy?: { displayName: string };
  prescription?: {
    needsRefill?: boolean; isPrn?: boolean; prnIndication?: string | null;
    refillsAllowed?: number; earliestRefillDate?: string | null; substitutionAllowed?: boolean;
    substitutionReason?: string | null; additionalInstructionCodes?: string[];
    refillValidUntil?: string | null; refillIntervalDays?: number | null;
    genericName?: string | null;
    strength?: string | null;
    dosageForm?: string | null;
    medicineCode: string;
    dose: string;
    doseQuantity?: string | number | null;
    route: string;
    frequency: string;
    frequencyPerDay?: number | null;
    duration?: string | null;
    durationDays?: number | null;
    startDate?: string;
    stopDate?: string | null;
    quantity: string;
    instructions: string;
    doseTiming?: string;
    sequenceNote?: string | null;
    idempotencyKey?: string | null;
    dispenseStatus: string;
    dispensedQuantity?: string | null;
  } | null;
};
const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const blank = (indication: string): Line => ({
  medicineCode: "", needsRefill: false, isPrn: false, prnIndication: "",
  refillsAllowed: "0", earliestRefillDate: "", refillValidUntil: "", refillIntervalDays: "", substitutionAllowed: true, substitutionReason: "", additionalInstructionCodes: [],
  indication,
  dose: "",
  doseQuantity: "",
  route: "",
  frequency: "",
  frequencyPerDay: "",
  durationDays: "",
  startDate: today(),
  stopDate: "",
  quantity: "",
  quantityConfirmed: false,
  instructions: "",
  doseTiming: "SCHEDULED",
  sequenceNote: "",
});
const conversionFor = (line: Line) => line.calculationDefaults || directIssueConversion(line.issueUnit);
const codedInstructions = (line: Line) => line.additionalInstructionCodes.length ? line.additionalInstructionCodes.map(instructionDisplay).join(". ") + "." : "";
const instructionsFor = (line: Line) => [`${line.dose}; ${line.route}; ${line.frequency}; ${line.durationDays} days.`, line.isPrn ? `As needed for ${line.prnIndication}.` : "", codedInstructions(line), line.instructions.trim()].filter(Boolean).join(" ");
function payload(line: Line) {
  return {
    ...line,
    doseQuantity: Number(line.doseQuantity),
    instructions: instructionsFor(line),
    frequencyPerDay: Number(line.frequencyPerDay),
    durationDays: Number(line.durationDays),
    duration: line.durationDays + " days",
    quantity: Number(line.quantity), quantityConfirmed: true,
    stopDate: line.stopDate || undefined,
    sequenceNote: line.sequenceNote || undefined,
    correctionReason: line.correctionReason || undefined,
    refillsAllowed: Number(line.refillsAllowed || 0),
    earliestRefillDate: Number(line.refillsAllowed || 0) > 0 && line.earliestRefillDate ? line.earliestRefillDate : undefined,
    refillValidUntil: Number(line.refillsAllowed || 0) > 0 && line.refillValidUntil ? line.refillValidUntil : undefined,
    refillIntervalDays: Number(line.refillsAllowed || 0) > 0 && line.refillIntervalDays ? Number(line.refillIntervalDays) : undefined,
    substitutionReason: line.substitutionAllowed ? undefined : line.substitutionReason.trim(),
  };
}
function fromOrder(order: PrescriptionOrder): Line {
  const p = order.prescription!;
  const line: Line = {
    medicineCode: p.medicineCode, needsRefill: !!p.needsRefill, isPrn: !!p.isPrn, prnIndication: p.prnIndication || "",
    refillsAllowed: String(p.refillsAllowed ?? 0), earliestRefillDate: p.earliestRefillDate?.slice(0, 10) || "",
    refillValidUntil: p.refillValidUntil?.slice(0, 10) || "", refillIntervalDays: p.refillIntervalDays ? String(p.refillIntervalDays) : "",
    substitutionAllowed: p.substitutionAllowed !== false, substitutionReason: p.substitutionReason || "",
    additionalInstructionCodes: p.additionalInstructionCodes || [],
    indication: order.clinicalIndication || "",
    dose: p.dose,
    doseQuantity: String(p.doseQuantity ?? ""),
    route: p.route,
    frequency: p.frequency,
    frequencyPerDay: String(p.frequencyPerDay ?? ""),
    durationDays: String(p.durationDays ?? ""),
    startDate: p.startDate?.slice(0, 10) || today(),
    stopDate: p.stopDate?.slice(0, 10) || "",
    quantity: String(p.quantity),
    quantityConfirmed: false,
    instructions: p.instructions,
    doseTiming: p.doseTiming || "SCHEDULED",
    sequenceNote: p.sequenceNote || "",
    existingOrderId: order.id,
    expectedPrescriptionKey: p.idempotencyKey ?? null,
  };
  const directions = instructionsFor({ ...line, instructions: "" });
  // Directions and coded instructions are rebuilt on save, so the editor keeps only the free text.
  if (line.instructions.startsWith(directions)) {
    line.instructions = line.instructions.slice(directions.length).trimStart();
  }
  return line;
}

export type PrescriptionSummary = {
  patientName: string;
  patientNumber: string;
  ageSex?: string;
  cover: string;
  diagnosis?: string;
  allergies: string[];
};

function PrescriptionHeader({ summary, priority, onPriority, disabled }: {
  summary?: PrescriptionSummary; priority: string; onPriority: (value: "ROUTINE" | "URGENT") => void; disabled: boolean;
}) {
  return <section className="rxHeader" aria-label="Prescription details">
    {summary && <dl className="rxHeaderFacts">
      <div><dt>Patient</dt><dd><strong>{summary.patientName}</strong> <span>{summary.patientNumber}{summary.ageSex ? ` · ${summary.ageSex}` : ""}</span></dd></div>
      <div><dt>Cover</dt><dd>{summary.cover}</dd></div>
      <div><dt>Diagnosis</dt><dd>{summary.diagnosis || "Not recorded yet — add it in Diagnosis"}</dd></div>
      <div><dt>Allergies</dt><dd className={summary.allergies.length ? "rxAllergy" : undefined}>{summary.allergies.length ? summary.allergies.join(", ") : "None recorded — ask the patient"}</dd></div>
      <div><dt>Date</dt><dd>{today()}</dd></div>
    </dl>}
    <fieldset className="rxPriority" disabled={disabled}>
      <legend>Priority</legend>
      {prescriptionPriorities.map(option => <label key={option.value} className={option.value === "URGENT" ? "rxPriorityUrgent" : undefined}>
        <input type="radio" name="rxPriority" value={option.value} checked={priority === option.value} onChange={() => onPriority(option.value)} />{option.display}
      </label>)}
    </fieldset>
  </section>;
}

export default function PrescriptionComposer({
  visitId,
  catalogue,
  orders,
  indication,
  busy,
  onSave,
  onSaved,
  summary,
  patientId,
}: {
  summary?: PrescriptionSummary;
  /** When given, the printed prescription carries a refill record for medicines with refills. */
  patientId?: string;
  visitId: string;
  catalogue: Medicine[];
  orders: PrescriptionOrder[];
  indication: string;
  busy: boolean;
  onSave: (data: object) => Promise<any>;
  onSaved: () => void;
}) {
  const [saved, setSaved] = useState(
    orders.filter((o) => o.type === "MEDICATION" && o.prescription),
  );
  const [editor, setEditor] = useState<Line>(() => blank(indication));
  const [priority, setPriority] = useState<"ROUTINE" | "URGENT">(() => orders.some(order => order.type === "MEDICATION" && order.priority === "URGENT" && order.status !== "CANCELLED") ? "URGENT" : "ROUTINE");
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState<object | null>(null);
  const [loading, setLoading] = useState(false);
  const editorRef = useRef<HTMLFieldSetElement>(null);
  const pending = useRef(false);
  const focusNextSearch = useRef(false);
  const locked = busy || loading || !!uncertain;
  useLayoutEffect(() => {
    if (!focusNextSearch.current || locked || editor.medicineCode) return;
    focusNextSearch.current = false;
    const fieldset = editorRef.current;
    if (!fieldset || fieldset.closest("[hidden], [inert]")) return;
    fieldset.querySelector<HTMLInputElement>(".searchablePicker input:not([type=hidden])")?.focus();
  }, [locked, editor.medicineCode]);
  const selected = catalogue.find(item => item.code === editor.medicineCode);
  function change(patch: Partial<Line>) {
    setEditor((current) => {
      const next = { ...current, ...patch };
      if (["dose", "frequencyPerDay", "durationDays"].some(key => key in patch)) {
        const calculated = prescriptionCalculation(next.dose, next.frequencyPerDay, next.durationDays, conversionFor(next));
        next.doseQuantity = calculated ? String(calculated.doseQuantity) : "";
        next.quantity = calculated ? String(calculated.quantity) : "";
      }
      next.quantityConfirmed = !!prescriptionCalculation(next.dose, next.frequencyPerDay, next.durationDays, conversionFor(next));
      return next;
    });
  }
  function validate() {
    if (!editor.medicineCode) {
      setError("Choose a medicine first.");
      return false;
    }
    for (const element of editorRef.current?.querySelectorAll<
      HTMLInputElement | HTMLSelectElement
    >("input,select,textarea") || [])
      if (!element.checkValidity()) {
        const details = element.closest("details");
        if (details) details.open = true;
        element.reportValidity();
        return false;
      }
    const calculated = prescriptionCalculation(editor.dose, editor.frequencyPerDay, editor.durationDays, conversionFor(editor));
    if (!calculated || !editor.quantity) {
      setError("A valid dose and facility-configured dose conversion are required to calculate quantity. Review the medicine catalogue defaults.");
      return false;
    }
    return true;
  }
  async function save(retry?: object) {
    if (pending.current || busy) return;
    if (!retry && !validate()) return;
    const calculated = prescriptionCalculation(editor.dose, editor.frequencyPerDay, editor.durationDays, conversionFor(editor));
    if (!retry && !calculated) return;
    const body = retry || {
      submit: true,
      priority,
      idempotencyKey: crypto.randomUUID(),
      prescriptions: [payload({ ...editor, indication: editor.indication || indication,
        dose: calculated!.dose, doseQuantity: String(calculated!.doseQuantity), quantity: String(calculated!.quantity) })],
    };
    pending.current = true;
    setError("");
    try {
      const result = await onSave(body);
      if (!result || result.failed || !Array.isArray(result.orders)) {
        if (
          !result ||
          !result.failed ||
          result.status === 0 ||
          result.status >= 500
        )
          setUncertain(body);
        return;
      }
      focusNextSearch.current = true;
      setSaved(result.orders || saved);
      setEditor(blank(indication));
      setUncertain(null);
      onSaved();
    } finally {
      pending.current = false;
    }
  }
  async function reload() {
    if (locked || pending.current) return;
    setLoading(true);
    setError("");
    try {
      const data = await jsonRequest<{
        visit: { orders: PrescriptionOrder[] };
      }>("/api/visits/" + visitId + "/consultation");
      setSaved(data.visit.orders || []);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setLoading(false);
    }
  }
  function editSaved(order: PrescriptionOrder) {
    if (
      editor.medicineCode &&
      !window.confirm(
        "Replace the medicine currently being entered?",
      )
    )
      return;
    const line = fromOrder(order);
    const item = catalogue.find(item => item.code === line.medicineCode);
    const defaults = readPrescribingDefaults(item?.prescribingDefaults);
    const issueUnit = defaults ? undefined : directIssueConversion(item?.unitOfMeasure)?.doseUnit;
    const calculated = prescriptionCalculation(line.dose, line.frequencyPerDay, line.durationDays, defaults || directIssueConversion(issueUnit));
    setEditor({ ...line, issueUnit, calculationDefaults: defaults || undefined, quantity: calculated ? String(calculated.quantity) : "", doseQuantity: calculated ? String(calculated.doseQuantity) : "" });
    setError(calculated && calculated.quantity !== Number(line.quantity) ? "Supply quantity recalculated from current facility settings. Review it before resubmitting." : "");
    editorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  const activeCount = saved.filter(order => order.prescription && order.status !== "CANCELLED").length;
  const sentEdit =
    !!editor.existingOrderId &&
    saved.find((o) => o.id === editor.existingOrderId)?.status !== "DRAFT";
  return (
    <div className="prescriptionComposer span2">
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {uncertain && (
        <div className="alert" role="alert">
          <strong>Save confirmation is missing.</strong>
          <p>
            The list is locked so retry uses exactly the same medicines and
            quantities.
          </p>
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => void save(uncertain)}
          >
            Retry unchanged prescription
          </button>
        </div>
      )}
      <PrescriptionHeader summary={summary} priority={priority} onPriority={setPriority} disabled={locked} />
      <fieldset ref={editorRef} disabled={locked} className="rxEditor rxCompactEditor noPrint">
        <legend>
          {editor.existingOrderId ? "Review saved medicine" : `Add a medicine · item ${activeCount + 1}`}
        </legend>

        <label className="rxMedicine">
          Medicine *
          <SearchablePicker
            name="medicineCode"
            showUnfilteredOptions={false}
            value={editor.medicineCode}
            onChange={(value) => {
              if (editor.existingOrderId) return;
              const item = catalogue.find(item => item.code === value);
              const defaults = readPrescribingDefaults(item?.prescribingDefaults);
              setEditor({ ...blank(indication), medicineCode: value, issueUnit: defaults ? undefined : directIssueConversion(item?.unitOfMeasure)?.doseUnit, calculationDefaults: defaults || undefined,
                route: defaults?.route || "", frequencyPerDay: defaults ? String(defaults.frequencyPerDay) : "",
                frequency: defaults ? frequencyLabel(defaults.frequencyPerDay) : "", durationDays: defaults ? String(defaults.durationDays) : "" });
              requestAnimationFrame(() => editorRef.current?.querySelector<HTMLInputElement>('input[name="dose"]')?.focus());
            }}
            placeholder="Search medicine by generic, brand or strength…"
            options={catalogue
              .filter(
                (m) =>
                  m.category === "PHARMACEUTICAL" &&
                  m.active !== false &&
                  (!editor.existingOrderId || m.code === editor.medicineCode),
              )
              .map((m) => ({
                value: m.code,
                label: [m.genericName || m.name, m.strength, m.dosageForm]
                  .filter(Boolean)
                  .join(" · "),
                detail: m.name + " · " + m.code,
              }))}
          />

        </label>
        {editor.medicineCode && (
          <>
            <p className="wide rxStepTitle">How to take it</p>
            <label>Dose ({conversionFor(editor)?.doseUnit || selected?.dosageForm || "amount"}) *<input name="dose" value={editor.dose} onChange={event => change({ dose: event.target.value })} required maxLength={100} placeholder="Amount" /></label>
            <label>
              Route *
              <select
                name="route"
                value={editor.route}
                onChange={(e) => change({ route: e.target.value })}
                required
              >
                <option value="">Choose route</option>
                {([["Oral", "Oral (by mouth)"], ["Topical", "Topical (on the skin)"], ["Inhaled", "Inhaled"], ["IM", "IM (injection into muscle)"], ["IV", "IV (into a vein)"]] as const).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
                {editor.route &&
                  !["Oral", "Topical", "Inhaled", "IM", "IV"].includes(
                    editor.route,
                  ) && <option>{editor.route}</option>}
              </select>
            </label>
            <label>
              Frequency *
              <select
                aria-label="Frequency *"
                name="frequencyPerDay"
                value={editor.frequencyPerDay}
                required
                onChange={(e) =>
                  change({
                    frequencyPerDay: e.target.value,
                    frequency: e.target.selectedOptions[0].text,
                  })
                }
              >
                <option value="">Choose frequency</option>
                {[
                  [1, "Once daily"],
                  [2, "Twice daily"],
                  [3, "Three times daily"],
                  [4, "Four times daily"],
                ].map(([n, label]) => (
                  <option key={n} value={n}>
                    {label}
                  </option>
                ))}
                {editor.frequencyPerDay &&
                  !["1", "2", "3", "4"].includes(editor.frequencyPerDay) && (
                    <option value={editor.frequencyPerDay}>
                      {editor.frequency}
                    </option>
                  )}
              </select>
            </label>
            <label>
              Duration in days *
              <input
                name="durationDays"
                type="number"
                min="1"
                max="3650"
                required
                value={editor.durationDays}
                onChange={(e) => change({ durationDays: e.target.value })}
              />
            </label>
            {!conversionFor(editor) && <p className="wide error" role="status">Facility prescribing defaults are not configured for this medicine. Configure its route, frequency, duration and dose conversion in the catalogue.</p>}
            <label className="rxCheck"><input type="checkbox" name="isPrn" checked={editor.isPrn} onChange={e => change({ isPrn: e.target.checked })} />Only when needed (PRN)</label>
            <label className="rxCheck"><input type="checkbox" name="needsRefill" checked={editor.needsRefill} onChange={e => change({ needsRefill: e.target.checked })} />Needs refill review</label>
            {editor.isPrn && <label>Take as needed for<input required maxLength={240} name="prnIndication" value={editor.prnIndication} onChange={e => change({ prnIndication: e.target.value })} /></label>}
            <p className="wide rxStepTitle">Instructions for the patient</p>
            <label className="wide">Standard instruction
              <select name="additionalInstruction" value="" disabled={editor.additionalInstructionCodes.length >= 6} onChange={e => { const code = e.target.value; if (code && !editor.additionalInstructionCodes.includes(code)) change({ additionalInstructionCodes: [...editor.additionalInstructionCodes, code] }); }}>
                <option value="">{editor.additionalInstructionCodes.length >= 6 ? "Up to 6 instructions" : "Choose to add…"}</option>
                {additionalInstructions.filter(item => !editor.additionalInstructionCodes.includes(item.code)).map(item => <option key={item.code} value={item.code}>{item.display}</option>)}
              </select>
            </label>
            {editor.additionalInstructionCodes.length > 0 && <ul className="wide rxInstructionChips" aria-label="Chosen standard instructions">
              {editor.additionalInstructionCodes.map(code => <li key={code}>{instructionDisplay(code)}<button type="button" className="secondary" aria-label={`Remove ${instructionDisplay(code)}`} onClick={() => change({ additionalInstructionCodes: editor.additionalInstructionCodes.filter(item => item !== code) })}>×</button></li>)}
            </ul>}
            <label className="wide">Other instructions (optional)<textarea name="medicineInstructions" maxLength={500} value={editor.instructions} onChange={e => change({ instructions: e.target.value })} /></label>
            <p className="wide rxStepTitle">Dispensing</p>
            <label>Refills allowed
              <input name="refillsAllowed" type="number" min="0" max={MAX_REFILLS} step="1" required value={editor.refillsAllowed} onChange={e => { const some = Number(e.target.value) > 0; change({ refillsAllowed: e.target.value, earliestRefillDate: some ? editor.earliestRefillDate : "", refillValidUntil: some ? editor.refillValidUntil : "", refillIntervalDays: some ? editor.refillIntervalDays : "" }); }} />
            </label>
            {Number(editor.refillsAllowed) > 0 && <label>Earliest refill date (optional)
              <input name="earliestRefillDate" type="date" min={editor.startDate} max={editor.refillValidUntil || undefined} value={editor.earliestRefillDate} onChange={e => change({ earliestRefillDate: e.target.value })} />
            </label>}
            {Number(editor.refillsAllowed) > 0 && <label>Days between supplies (optional)
              <input name="refillIntervalDays" type="number" min="1" max="365" step="1" value={editor.refillIntervalDays} placeholder={editor.durationDays ? `Course is ${editor.durationDays} days` : "Days"} onChange={e => change({ refillIntervalDays: e.target.value })} />
            </label>}
            {Number(editor.refillsAllowed) > 0 && <label>Refills expire on (optional)
              <input name="refillValidUntil" type="date" min={editor.earliestRefillDate || editor.startDate} value={editor.refillValidUntil} onChange={e => change({ refillValidUntil: e.target.value })} />
            </label>}
            <label className="rxCheck wide"><input type="checkbox" name="substitutionAllowed" checked={editor.substitutionAllowed} onChange={e => change({ substitutionAllowed: e.target.checked, substitutionReason: e.target.checked ? "" : editor.substitutionReason })} />Pharmacy may give a generic (substitution allowed)</label>
            {!editor.substitutionAllowed && <label className="wide">Why no generic? *
              <input name="substitutionReason" required minLength={5} maxLength={240} value={editor.substitutionReason} onChange={e => change({ substitutionReason: e.target.value })} />
            </label>}
            <details className="rxCourseDetails wide">
              <summary>Course dates <span>Starts {editor.startDate || "Not set"}{editor.stopDate ? ` · Stops ${editor.stopDate}` : ""}</span></summary>
              <div className="rxEntryGroup">
            <label>
              Start date *
              <input
                name="startDate"
                type="date"
                required
                value={editor.startDate}
                onChange={(e) => change({ startDate: e.target.value })}
              />
            </label>
            <label>
              Stop date
              <input
                name="stopDate"
                type="date"
                min={editor.startDate}
                value={editor.stopDate}
                onChange={(e) => change({ stopDate: e.target.value })}
              />
            </label>
              </div>
            </details>
            {sentEdit && (
              <label className="wide">
                Reason for correction *
                <textarea
                  name="correctionReason"
                  required
                  minLength={10}
                  maxLength={500}
                  value={editor.correctionReason || ""}
                  onChange={(e) => change({ correctionReason: e.target.value })}
                />
              </label>
            )}
          </>
        )}
        <div className="wide rxSaveArea">
          {editor.quantity && <p className="wide rxSummary">Written prescription: {editor.dose} {/^([0-9.]+)$/.test(editor.dose.trim()) ? conversionFor(editor)?.doseUnit : ""} · {editor.route} · {editor.frequency} for {editor.durationDays} days.</p>}
          <div className="rxEditorActions">
            {editor.medicineCode && (<label>Quantity ({selected?.unitOfMeasure || "unit not configured"})
              <input name="quantity" type="number" required readOnly value={editor.quantity} aria-label="Calculated dispensing quantity" />
            </label>)}
            <button type="button" className="primary" disabled={locked || !editor.medicineCode || !conversionFor(editor)}
              onClick={() => void save()}>
              {busy ? "Saving…" : editor.existingOrderId ? "Save correction" : "Save prescription"}
            </button>
          </div>
        </div>
      </fieldset>
      <section className="rxSaved">
        <header className="rxHeading">
          <div>
            <h3>Saved prescriptions</h3>

          </div>
          <button
            type="button"
            className="secondary noPrint"
            disabled={locked}
            onClick={() => void reload()}
          >
            Refresh saved prescriptions
          </button>
        </header>
        {!saved.length && <p>No medicines saved for this visit yet.</p>}
        <div className="workflowTableScroll">
          <table className="workflowOrderTable" role="table" aria-label="Saved prescriptions">
            <thead role="rowgroup"><tr role="row">
              {prescriptionColumns.map(label => <th key={label} scope="col" role="columnheader">{label}</th>)}
            </tr></thead>
            <tbody role="rowgroup">
              {saved.filter(order => order.prescription && order.status !== "CANCELLED").map(order => {
                const charge = order.charge || orderCharge(order);
                const prescription = order.prescription!;
                const supplyStatus: Record<string, string> = { DISPENSED: "Dispensed", PARTIALLY_DISPENSED: "Partially dispensed", NOT_DISPENSED: "Not supplied" };
                const status = supplyStatus[prescription.dispenseStatus] || (order.status === "DRAFT" ? "Draft" : "Sent to pharmacy");
                const canCorrect = ["DRAFT", "REQUESTED"].includes(order.status) && prescription.dispenseStatus === "PENDING" && !Number(prescription.dispensedQuantity || 0);
                return <tr key={order.id} role="row">
                  <PrescriptionCell label="Duration">
                    {prescription.startDate?.slice(0, 10)}{prescription.stopDate && ` – ${prescription.stopDate.slice(0, 10)}`}
                  </PrescriptionCell>
                  <PrescriptionCell label="Medication"><strong>{order.displayName}</strong>{order.priority === "URGENT" && <span className="rxUrgentTag">Urgent</span>}</PrescriptionCell>
                  <PrescriptionCell label="Instructions">{prescription.instructions}<DispensingNotes prescription={prescription} /></PrescriptionCell>
                  <PrescriptionCell label="Quantity">{Number(prescription.quantity)}</PrescriptionCell>
                  <PrescriptionCell label="Unit price">{chargeMoney(charge.unitPrice)}</PrescriptionCell>
                  <PrescriptionCell label="Total">{chargeMoney(charge.total)}</PrescriptionCell>
                  <PrescriptionCell label="Status / action">
                    {status}
                    {canCorrect && <button type="button" className="secondary noPrint" disabled={locked} onClick={() => editSaved(order)}>Correct</button>}
                  </PrescriptionCell>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      </section>
      {patientId && <RefillRecord patientId={patientId} visitId={visitId} orders={saved} />}
    </div>
  );
}

/**
 * Printed with the prescription: for each medicine on this visit that has refills, how many were
 * authorised and used, each supply so far and the next allowed date. Read-only.
 */
function RefillRecord({ patientId, visitId, orders }: { patientId: string; visitId: string; orders: PrescriptionOrder[] }) {
  const withRefills = orders.filter(order => order.status !== "DRAFT" && order.status !== "CANCELLED" && Number(order.prescription?.refillsAllowed || 0) > 0);
  const key = withRefills.map(order => `${order.id}:${order.status}:${order.prescription?.dispenseStatus}:${order.prescription?.refillsAllowed}`).join("|");
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!key) { setRows(null); return; }
    let current = true;
    setError("");
    jsonRequest<{ prescriptions: HistoryRow[] }>(`/api/patients/${patientId}/refill-history?visitId=${visitId}`, undefined, "The refill record could not be loaded")
      .then(result => { if (current) setRows(result.prescriptions); })
      .catch(reason => { if (current) setError((reason as Error).message); });
    return () => { current = false; };
  }, [key, patientId, visitId]);
  if (!key) return null;
  return <section className="rxRefillRecord" aria-label="Refill record">
    <h3>Refill record</h3>
    {error ? <p className="alert noPrint" role="alert">{error}</p>
      : rows === null ? <p className="noPrint">Loading refill record…</p>
      : rows.length ? <RefillHistoryList rows={rows} compact />
      : <p>No refills recorded yet.</p>}
  </section>;
}
