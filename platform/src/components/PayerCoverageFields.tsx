"use client";

import { useState } from "react";
import { useWorklist } from "@/lib/use-worklist";
import { relationshipsToPrincipal, shaFunds } from "@/lib/payer-coverage";
import { SHA_DRAFT_CONTRACT } from "@/lib/sha";

export type PayerOption = { id: string; code: string; name: string; type: "SHA" | "PRIVATE_INSURER" | "EMPLOYER"; active: boolean };

const payerTypeLabel = { SHA: "SHA", PRIVATE_INSURER: "Private insurer", EMPLOYER: "Employer scheme" } as const;
const relationshipLabel: Record<(typeof relationshipsToPrincipal)[number], string> = { SELF: "Principal member", SPOUSE: "Spouse", CHILD: "Child", OTHER_DEPENDANT: "Other dependant" };

/** Builds the `coverage` request object from the check-in form, or undefined for cash. */
export function coverageFromForm(form: FormData) {
  const payerId = String(form.get("payerId") || "");
  if (!payerId) return undefined;
  const text = (name: string) => {
    const value = String(form.get(name) || "").trim();
    return value || undefined;
  };
  return {
    payerId,
    memberNumber: text("memberNumber"),
    shaFund: text("shaFund"),
    schemeName: text("schemeName"),
    relationshipToPrincipal: text("relationshipToPrincipal"),
    principalMemberNumber: text("principalMemberNumber"),
    eligibilityStatus: text("eligibilityStatus") || "NOT_CHECKED",
    eligibilityReference: text("eligibilityReference"),
    preauthorisationReference: text("preauthorisationReference"),
  };
}

/**
 * Payment arrangement at check-in: cash / self-pay, SHA (statutory cover), a private
 * insurer or an employer scheme. Eligibility is recorded as the payer confirmed it.
 */
export default function PayerCoverageFields({ shaNumber }: { shaNumber?: string | null }) {
  const payers = useWorklist<{ payers: PayerOption[] }>("/api/payers");
  const options = (payers.data?.payers || []).filter((payer) => payer.active);
  const [payerId, setPayerId] = useState("");
  const [eligibility, setEligibility] = useState("NOT_CHECKED");
  const [relationship, setRelationship] = useState("SELF");
  const payer = options.find((option) => option.id === payerId);
  const isSha = payer?.type === "SHA";
  return (
    <fieldset className="coverageItems wide payerCoverage">
      <legend>Payment arrangement</legend>
      {payers.error && <p role="alert">{payers.error}</p>}
      <label>
        Who pays for this visit? *
        <select name="payerId" value={payerId} onChange={(event) => setPayerId(event.target.value)} aria-describedby="payer-help">
          <option value="">Cash / self-pay</option>
          {options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name} ({payerTypeLabel[option.type]})
            </option>
          ))}
        </select>
      </label>
      <p id="payer-help" className="wide">
        {payer
          ? "Billing records how each service is split between the payer and the patient before any payment is taken. A co-payment is only allowed where the payer's contract permits it."
          : "The patient pays for all services. Choose SHA or another payer if the patient is covered."}
      </p>
      {payer && (
        <>
          <label>
            {isSha ? "SHA number *" : "Member / policy number *"}
            <input name="memberNumber" required minLength={2} maxLength={100} defaultValue={isSha ? shaNumber || "" : ""} readOnly={isSha && Boolean(shaNumber)} autoComplete="off" />
            {isSha && !shaNumber && <span role="alert">Record the patient&apos;s SHA number in the patient record first.</span>}
          </label>
          {isSha ? (
            <label>
              SHA fund
              <select name="shaFund" defaultValue="">
                <option value="">Confirm at claim preparation</option>
                {shaFunds.map((fund) => (
                  <option key={fund} value={fund}>
                    {SHA_DRAFT_CONTRACT.funds.find((item) => item.code === fund)?.name} ({fund})
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              Scheme or plan name
              <input name="schemeName" maxLength={160} />
            </label>
          )}
          <label>
            Patient is the
            <select name="relationshipToPrincipal" value={relationship} onChange={(event) => setRelationship(event.target.value)}>
              {relationshipsToPrincipal.map((value) => (
                <option key={value} value={value}>{relationshipLabel[value]}</option>
              ))}
            </select>
          </label>
          {relationship !== "SELF" && (
            <label>
              Principal member number *
              <input name="principalMemberNumber" required minLength={2} maxLength={100} autoComplete="off" />
            </label>
          )}
          <label>
            Eligibility *
            <select name="eligibilityStatus" value={eligibility} onChange={(event) => setEligibility(event.target.value)}>
              <option value="NOT_CHECKED">Not yet checked</option>
              <option value="PENDING">Check in progress</option>
              <option value="VERIFIED_BY_STAFF">Confirmed by the payer</option>
              <option value="NOT_ELIGIBLE">Payer reports not eligible</option>
            </select>
          </label>
          <label>
            Eligibility confirmation reference{eligibility === "VERIFIED_BY_STAFF" ? " *" : ""}
            <input name="eligibilityReference" maxLength={160} required={eligibility === "VERIFIED_BY_STAFF"} autoComplete="off" />
          </label>
          <label>
            Pre-authorisation reference
            <input name="preauthorisationReference" maxLength={160} autoComplete="off" />
          </label>
          {eligibility === "NOT_ELIGIBLE" && (
            <div className="alert wide" role="status">
              The payer reports the patient is not eligible. Discuss cash payment or another payer with the patient before services are given; emergency care must not be delayed.
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}
