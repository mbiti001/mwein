# Patient flow: entry to exit (one visit, one record, one invoice)

Date: 2026-12-06. This describes how Mwein's departments hand a patient on, so nobody enters data twice and no service is charged twice in a visit.

Mwein's modules work like a department-based Kenyan outpatient HMIS. This is Mwein's own design, with its own look and branding: it does not copy any vendor's screens and does not connect to SLADE360.

## The journey
| Step | Department module | What happens | Who acts next, and how they find out |
|---|---|---|---|
| 1 | **Reception → Registration** | Patient found or registered once (duplicate checks, identifiers, consent). | Same screen continues to check-in. |
| 2 | **Reception → Patient check-in** | One visit and one invoice are opened. The consultation fee is charged here once, and optional reception vitals are captured. | Triage queue (count shown on the Triage module). |
| 3 | **Triage** | Triage assessment, using reception vitals without re-entry. Allergy record checked or recorded. | Consultation queue. |
| 4 | **Consultation** | Notes, ICD-11 diagnosis, lab, imaging and procedure orders, prescription, and the follow-up date. | Each order joins its department queue. The visit waits for results. |
| 5 | **Laboratory / Radiology** | Collect, result, verify. | Results go back to the consultation queue automatically when the last pending one is done. |
| 6 | **Consultation** (results review) | Review results, sign the consultation, choose the disposition. | Pharmacy queue if medicines are pending, otherwise Cashier. |
| 7 | **Pharmacy** | Dispense. A partial supply is charged only for what was supplied. | Cashier queue once all medicines are resolved. |
| 8 | **Cashier & claims** | Payment, receipt, and the insurance claim built from the same invoice lines. | Visit completed. |
| 9 | **Reception → Follow-up work** | The follow-up date from step 4 is booked as one linked appointment (mbiti001/mwein#18). | The appointment comes back to check-in on the day. |

## No double entry
Each fact is entered once and reused downstream:
- **Demographics, identifiers and SHA number:** from registration. Check-in and claims read them.
- **Reception vitals:** flow into triage without re-entry.
- **Allergies:**
  - recorded once and read by triage, consultation, prescribing safety checks and pharmacy (mbiti001/mwein#17);
  - "no known allergies" is attributed to the person who recorded it.
- **Payer:**
  - chosen at check-in (cash, SHA, co-pay or private insurer; mbiti001/mwein#14);
  - billing and claims use that choice instead of asking again.
- **Diagnosis:** from the signed consultation. The SHA claim requires that coded diagnosis and doesn't ask for it again.
- **Orders:** placed once in consultation and appear in the department's worklist. Results return to the same visit.
- **Follow-up date:** set by the clinician and booked from that plan, not re-typed.

## No double charge in a visit
Two layers protect each charge: the application avoids the duplicate, and the database refuses it even when two requests race.

| Charge | Application rule | Database guarantee |
|---|---|---|
| Visit and consultation fee | A patient with an open visit is sent to that visit, not a new one | One open visit per patient (`Visit_open_patient_key`); one consultation fee per invoice (`InvoiceItem_single_consultation_fee_key`) |
| Lab test, imaging exam, procedure | A repeat request in the same visit is skipped | One invoice line per order (`InvoiceItem_single_order_charge_key`); the same test or exam cannot be requested again while one is outstanding (trigger) |
| Medicines | Charged at dispensing, for the quantity supplied | Each supply is its own line at its own price, so medicines are deliberately not limited to one line. A prescription is unique per medicine per visit (`Prescription_visitMedicationKey_key`). |
| Insurance claim | Lines already on an active claim cannot be claimed again | One active claim per invoice line (trigger); a rejected or cancelled claim releases its lines |
| Payments | Unique receipt reference | Unique payment reference |

Migration `20261206130000_single_charge_per_service` adds the database guarantees in this table that weren't already there. It never deletes or re-prices existing charges: if duplicates already exist, it stops so a person can review them.

## Modules talk to each other
- **Queue counts:** each department module shows how many patients wait in its queue. Every department reads the same live visit list.
- **Automatic handoffs:** a department's last task completes its queue entry and moves the patient on (`src/lib/visit-handoff.ts`). There is no "send to next desk" step to forget.
- **Same visit everywhere:** the visit number, invoice and record are the same in every department.

## Owner decisions still open
- **When cash patients pay:** at the end of the visit (current behaviour), or before lab, imaging and pharmacy services ("pay before service").
  - "Pay before service" changes queue order. It needs an explicit owner rule for emergencies (never blocked) and for SHA or insurer cover.
- **Repeat tests in one visit after a result** (e.g. serial glucose):
  - The database allows them.
  - The current consultation screen does not, and changing that needs clinical sign-off (D8).
