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
| `dispenseRequest.validityPeriod` / `dispenseInterval` | `Prescription.refillValidUntil`, `refillIntervalDays` | Stored and enforced at refill (see below) |
| `extension:RefillAuthorization.earliestRefillDate` | `Prescription.earliestRefillDate` (only when refills > 0, not before start) | Stored |
| `substitution.allowed[x]` / `substitution.reason` | `Prescription.substitutionAllowed`, `substitutionReason` (reason required when not allowed) | Stored |
| `dosageInstruction.additionalInstruction` (`additional-instruction-cs`, 25 codes) | `Prescription.additionalInstructionCodes` (up to 6), codes copied verbatim in `src/lib/eprescription.ts` | Stored; display text also added to the written instructions |
| `extension:InsurancePreAuthorization` | — | Not built (not requested) |
| `route` (DHA route codes RT10001–RT10039) | `Prescription.route` keeps local values Oral/Topical/Inhaled/IM/IV | Not yet mapped. Mapping needs clinical review before use |
| `medication[x]` bound to PPB Generic Products | catalogue code | Not yet mapped |

Pharmacy enforces "no generic": when `substitutionAllowed` is false, the dispense preview offers only
the prescribed product, the product choice is locked with the prescriber's reason shown, and the
dispense API refuses any other product (409) before stock moves.

## Refill dispensing

Reception checks the patient in under **Medicine refill**. The visit goes straight to the pharmacy queue,
with no triage or consultation. Pharmacy sees the refills the prescriber authorised and issues the next one.
The refill becomes a normal pharmacy order (`Prescription.refillOfId`, `refillNumber`) and is supplied
through the usual stock, label, counselling and billing steps. After supply the visit goes to billing.

A refill is refused, and the patient is sent to a clinician, when:
- the prescriber authorised no refills, or all of them are used;
- the original supply is not complete, or a refill is still waiting to be supplied;
- it is before `earliestRefillDate` (Kenya date);
- it is after `refillValidUntil` (expiry);
- fewer than `refillIntervalDays` days have passed since the most recent supply (Kenya dates);
- an active allergy now recorded matches the medicine;
- the medicine is no longer active in the formulary.

A cancelled refill, or one recorded as not supplied, does not use up the authorisation. Refill numbers are
never reused (unique per original). Each issue is audited as `PRESCRIPTION_REFILL_ISSUED`. The authorising
prescriber stays on the order.

Refill limits set by the prescriber (both optional, only with refills):

| IG element | Mwein field | Rule |
|---|---|---|
| `dispenseRequest.validityPeriod` (end) | `Prescription.refillValidUntil` | No refill after this date; not before the start date or the earliest refill date |
| `dispenseRequest.dispenseInterval` | `Prescription.refillIntervalDays` (1–365) | Next refill no sooner than this many days after the most recent completed supply |

There are no defaults: an empty field means no limit. The form only hints at the course length.
`remainingRefills` is derived rather than stored.

## Refill appointments and reminders

After supply, pharmacy can book the patient's next refill as an appointment in the **Medicine refill**
clinic (`Appointment.refillPrescriptionId` links it to the original prescription). The date must fall
inside the refill limits above:
- not before tomorrow, `earliestRefillDate`, or the end of `refillIntervalDays` after the latest supply;
- not after `refillValidUntil`, and at most 90 days ahead (a local booking horizon, not a DHA rule).

The suggested date is when the current supply runs out (last supply + course days), moved inside that
window. No booking is offered when refills are used up, expired, or a supply or refill is still waiting.
Only one open appointment per prescription is allowed (database unique index). A reschedule must stay
inside the window, and the appointment cannot be moved to another clinic.

The reminder uses the existing consent-gated flow: reception prepares it from Appointments, only with a
current messaging consent and a primary contact, and only a masked destination and a message hash are
stored. No SMS is sent automatically, because no SMS provider is configured. For data minimisation, the
refill reminder and the appointment notes **do not name the medicine**, since phones are often shared.

DHA mapping: none. The ePrescription IG has no appointment profile, so these bookings stay local. Booking
time defaults to 09:00 (Kenya time), which needs owner sign-off. HIE `Appointment` submission is not done.

Evidence: migration `20261206210000_refill_appointments` (with `ROLLBACK.md`), checked by
`npm run test:migrations`; window and wording tests in `src/lib/refills.test.ts`; the booking, refusal,
reschedule and reminder steps in `scripts/e2e-outpatient.mjs`; the card in
`e2e/refill-appointments.spec.ts`.

## Patient refill history (pharmacy)

Pharmacy can open a read-only **Refill history** for the patient on any visit. It lists every prescription
with authorised refills (up to 50, newest first), each with:
- its state in plain words: refills left, all refills used, expired, or cancelled;
- the count used and left, the gap and expiry limits, and the next allowed date;
- every supply in order (original, then refills): the visit, when it was issued, its status
  (supplied, part supplied, waiting, not supplied, cancelled), when it was supplied, the quantity and who supplied it;
- refill appointments.

The counts come from the same rule as refill issuing, so the history and the refill buttons always agree.
It is collapsed by default and loads only when opened. Each opening is recorded as a `DISPENSING_DETAILS`
disclosure, and only staff with `pharmacy.dispense` can read it.

The same history appears in the patient's **clinical record** (the consultation side panel, next to the
problem list and timeline). There it is read through the patient (`/api/patients/{id}/refill-history`),
needs `clinical.history.read`, and each opening is logged as `CLINICAL_RECORDS_ACCESSED` with context
`REFILL_HISTORY`, naming the patient and the orders read. Pharmacy and reception cannot use that route.
Both views use one shared query (`src/lib/refill-history.ts`), so they always show the same data.

The **visit summary** (Patient records, `clinical.summary.read`) has a "Refill history" section that covers
only the medicines on that visit: prescriptions written there with refills, and earlier prescriptions
refilled there. It shows their status today in the compact layout and prints with the summary. Each
medicine card also shows "N authorised" or "Refill N of an earlier prescription". The summary's existing
`VISIT_SUMMARIES` clinical access record now also names the refill orders it disclosed.

The **printed prescription** (consultation → Prescription, printed from the browser) has a "Refill record"
under the medicines. For each sent medicine with refills it shows the refills authorised and used, the
limits, and each supply so far, so the paper copy matches the record. It reads
`/api/patients/{id}/refill-history?visitId=…`, which returns only the prescriptions behind that visit's
medicines (404 for another patient's visit), and the `REFILL_HISTORY` access record also names the visit.
Drafts and medicines without refills print no record. On-screen buttons are hidden in print.

The **dispensing label** prints one refill line after a supply of a medicine with refills, for example
"Refill 1 of 2 · 1 left · Next from 2027-01-03 · Until 2027-03-31", or "No refills left. See a clinician
for a new prescription." The server works it out after the supply commits, using the same rule that issues
refills, and returns it as `refill` in the dispense response. The dates are the prescriber's limits, never
estimates. If that read fails the supply still stands and the label simply has no refill line. Medicines
without refills print no line.

DHA mapping: this is a local view over the fields above. In the IG, each supply corresponds to a
`MedicationDispense` against the `MedicationRequest`. Sending dispenses to the HIE is not done.

Evidence: `refillHistory` tests in `src/lib/refills.test.ts`; the refill history step in
`scripts/e2e-outpatient.mjs`; `e2e/refill-history.spec.ts`, `e2e/record-refill-history.spec.ts`, `e2e/summary-refill-history.spec.ts` and `e2e/prescription-refill-record.spec.ts`.

Not done here: sending prescriptions to the HIE, QR/reference to the patient, digital signature,
controlled-substance schedule.

Evidence: migration `20261206150000_eprescription_portal_fields` (with `ROLLBACK.md`) checked by
`npm run test:migrations`; schema rules in `src/lib/eprescription.test.ts`; browser checks in
`e2e/prescription-list.spec.ts`.

## App-wide review fixes

A role-by-role review of every section (13 staff roles, synthetic data only) found three working faults.
None changes a prescription field, so the DHA mapping above is unchanged.

- **Sign-in at shift start.** When many staff sign in together, the sign-in transaction now retries up to
  six times. If it is still busy, staff see "Sign-in is busy. Please try again in a moment." (HTTP 503 with
  `Retry-After`), not a message about a record changing. No session or cookie is created when it fails.
  Each retry reruns the whole transaction, so the sign-in audit is written once.
- **Billing for staff without claim rights.** The billing screen asks for SHA claim readiness only when the
  user may prepare claims (`claims.write`). Before this, it showed a permission error to facility
  administrators. Server-side checks are unchanged. No SHA eligibility or tariff is inferred.
- **Test data.** The end-to-end script now reads the facility code with the facility id, so document
  references in test data read `MMS-DELIVERY-…`, not `undefined-DELIVERY-…`.

Evidence: `src/app/api/auth/login/login-transaction.test.ts` (busy path: six attempts, 503, no session);
the full `scripts/e2e-outpatient.mjs` journey (224 steps); the 13-role section crawl with no errors
apart from the expected 401 before sign-in.
