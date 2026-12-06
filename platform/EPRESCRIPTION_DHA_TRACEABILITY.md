# ePrescription fields: DHA traceability

Source: Kenya Digital Health Agency, *Kenya ePrescription FHIR Implementation Guide* v0.1.0, **draft**,
published 2026-09-11 at https://fhir.dha.go.ke/ig/erx/ (profile `KenyaEPrescriptionMedicationRequest`).
Read on 2026-12-06. The guide is a draft: re-check every row below when DHA publishes a new version.

The prescription screen is laid out like a payer provider-portal prescription (header with patient,
cover, diagnosis and priority, then one entry per medicine) but uses Mwein's own styling. It does not
use SHA branding, does not call SHA, and does not check SHA eligibility.

| IG element | Mwein field | Status |
|---|---|---|
| `MedicationRequest.priority` (routine, urgent; `medication-request-priorityCS`) | `ClinicalOrder.priority` = `ROUTINE` / `URGENT`, chosen once per prescription | Stored |
| `extension:RefillAuthorization.authorizedRefills` | `Prescription.refillsAllowed` (0–12) | Stored. The ceiling of 12 is a local safety limit awaiting clinical sign-off, not a DHA rule |
| `extension:RefillAuthorization.earliestRefillDate` | `Prescription.earliestRefillDate` (only when refills > 0, not before start) | Stored |
| `substitution.allowed[x]` / `substitution.reason` | `Prescription.substitutionAllowed`, `substitutionReason` (reason required when not allowed) | Stored |
| `dosageInstruction.additionalInstruction` (`additional-instruction-cs`, 25 codes) | `Prescription.additionalInstructionCodes` (up to 6), codes copied verbatim in `src/lib/eprescription.ts` | Stored; display text also added to the written instructions |
| `extension:InsurancePreAuthorization` | — | Not built (not requested) |
| `route` (DHA route codes RT10001–RT10039) | `Prescription.route` keeps local values Oral/Topical/Inhaled/IM/IV | Not yet mapped. Mapping needs clinical review before use |
| `medication[x]` bound to PPB Generic Products | catalogue code | Not yet mapped |

Pharmacy enforces "no generic": when `substitutionAllowed` is false, the dispense preview offers only
the prescribed product, the product choice is locked with the prescriber's reason shown, and the
dispense API refuses any other product (409) before stock moves.

Not done here: sending prescriptions to the HIE, QR/reference to the patient, digital signature,
controlled-substance schedule, refill dispensing workflow.

Evidence: migration `20261206150000_eprescription_portal_fields` (with `ROLLBACK.md`) checked by
`npm run test:migrations`; schema rules in `src/lib/eprescription.test.ts`; browser checks in
`e2e/prescription-list.spec.ts`.
