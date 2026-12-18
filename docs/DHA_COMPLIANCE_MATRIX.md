# DHA compliance step per increment

Every increment (backlog item or slice) adds a row here before it is called done. The row records which **Kenya Digital Health Certification Framework** area it serves, the control it adds, the repository evidence and the test that proves it. It also lists what is still outstanding.

**Areas and weights** are taken from the repository's own register, `platform/DHA_CERTIFICATION_READINESS.md`:
- Functionality 35%
- Security, privacy and confidentiality 30%
- Reporting and public-health alerts 20%
- Information exchange and interoperability 15%

**Clause references are pending.** The signed framework PDF (`admin.dha.go.ke/uploads/DHA_Kenya_Digital_Health_Certification_Framework_Signed_…pdf`) could not be fetched from this session (DNS failure, 2026-12-06). Exact clause or criterion numbers are therefore marked `clause: pending`. Nothing here is a claim of DHA conformance. A row is an engineering self-assessment, which only the DHA laboratory can confirm (Evidence rule 5 in the register).

Legend:
- **Done**: implemented and tested in this repository.
- **Partial**: implemented, but evidence or approval is outstanding.
- **Gap**: not yet implemented.

---

## Standing controls every increment must keep

| Control | Area | How it is checked on each increment |
|---|---|---|
| Server-side authorization on every route (`requirePermission`) and facility scoping in every query | Security | Route unit tests with a 403 case for an under-privileged role. E2E check that another facility's records return 404. |
| Write audit (`appendAudit`) on every state change, hash-chained, with no identifiers or clinical free text in hashes | Security | Unit tests assert the audit action. E2E asserts the audit rows exist and contain no member or SHA numbers. |
| Read/disclosure audit (`recordDisclosure`) on every route that returns patient or payer data | Security | `certification/audit-route-review.json` is sha256-pinned per route. New or changed routes stay `requires-classification` until an independent reviewer pins them. |
| Serializable transactions with idempotency on financial and clinical writes | Functionality / Security | Concurrency and duplicate-submission tests in the E2E harness. |
| Additive, reversible migrations with `ROLLBACK.md`; DB constraints for invariants | Security (integrity) | `npm run test:migrations` runs on fresh PGlite and runs the constraint checks. |
| Synthetic data only | Security (privacy) | Fixtures use generated numbers. No production dump is used. |
| No clinical rule, code set, tariff, eligibility or reporting mapping activated without a cited source and human approval | All | Reviewer checks; `AGENTS.md`. |

---

## Increment register

### I-1 Payer arrangement: SHA as main cover, co-pay, cash, other insurers (branch `claude/payer-coverage`)

| Requirement (MWEIN_HMIS §13 / user instruction) | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| Cash patients | Functionality | No active cover means cash. The patient owes the whole invoice. | `src/lib/payer-coverage.ts` `invoiceSplit` | unit `payer-coverage.test.ts`; E2E scenario C | Done |
| SHA as the main payer (SHA PHC = fund `PHF`; SHA POMF = fund `POMSF`; also `SHIF`, `ECCIF`) | Functionality | A seeded SHA payer for each facility. The cover records the SHA fund. The member number must equal the patient's SHA identifier. | `prisma/migrations/20261206090000_payer_coverage`, `src/lib/visit-coverage-store.ts` | E2E scenario A (mismatch returns 422) | Done |
| Other contracted insurers and employer schemes | Functionality | Payer register (`/api/payers`). Only `payers.manage` may add an insurer or employer scheme. | `src/app/api/payers/**`, `PayerRegisterPanel.tsx` | `payers/route.test.ts`; E2E scenario B | Done |
| Co-payment / top-up only where the payer allows it | Functionality / Security | A co-pay reason requires an active `PayerContributionRule` with a contract or circular reference. Without one the request is refused. Whole-line patient-pay requires a reason and a note. | `shareDecisionProblem`, `invoices/[id]/shares/route.ts` | E2E A (unruled SHA co-pay returns 422); B (rule, then co-pay accepted) | Done |
| No balance-billing on covered services; no patient payment before a split decision | Security (financial integrity) | Payment is capped at the patient's decided share. Undecided lines on a covered visit block payment (409). | `invoices/[id]/payments/route.ts` | payments route tests; E2E A and B overpay (422) | Done |
| Eligibility and benefit validation, never inferred | Functionality | Eligibility is recorded as staff entered it. `VERIFIED_BY_STAFF` requires a reference, a time and a user (DB CHECK). A claim is refused when the cover reads NOT_ELIGIBLE. | migration CHECKs, `claims/route.ts` | `test:migrations`; claims route tests | Partial: live SHA eligibility API not integrated (SHA preparation only) |
| Claim tracking, duplicate billing prevention | Functionality / Security | A claim reads payer and member from the cover. The payer amount is line total minus patient share. Once a line is claimed its split and price are locked by a DB trigger. Payer change after a claim or payment is refused. | trigger `invoice_item_share_locked`; `claims/route.ts`; `visits/[id]/coverage/route.ts` | E2E B (claimed split 409, payer change 409, direct SQL update blocked) | Done |
| Audit of cover and split decisions without identifiers | Security | Actions VISIT_COVERAGE_RECORDED, VISIT_COVERAGE_ELIGIBILITY_RECORDED, VISIT_SET_TO_CASH, PATIENT_SHARE_DECIDED and PAYER_* are audited. Hashes carry codes and amounts, never member numbers. Reads are audited as VISIT_COVERAGE and PAYER_REGISTER disclosures. | routes listed | E2E audit assertions | Partial: route review pins pending independent review |
| Least privilege | Security | Reception can record a cover at check-in but cannot split or switch it. Billing can split and switch. Finance manager registers payers and approves rules. The release role script requires explicit approval. | `scripts/release-payer-permissions.mjs`, `bootstrap.mjs` | E2E (reception shares 403, reception switch 403) | Done |
| Billing kept separate from clinical documentation | Security (minimization) | Cover and split live on Visit and InvoiceItem only. No clinical tables change. | schema diff | — | Done |
| SHA claim submission / HIE exchange | Interoperability | Not implemented. Submission stays disabled (preparation only), as before. | `src/lib/sha.ts` | — | Gap (needs SHA/HIE credentials, conformance testing and approval) |
| Exact DHA criterion IDs | — | — | — | — | clause: pending |

**Outstanding before this increment can be claimed for certification:**
1. Independent route review pins for the new and changed routes.
2. A human-approved list of contracted insurers and their contribution rules, entered through the register with contract references.
3. Confirmation of current SHA co-payment policy for each fund. Example: reports in April 2026 say co-pays are prohibited for civil-servant (POMSF) members. The system refuses co-pays by default, and a rule should be recorded only with a cited circular.
4. Laboratory demonstration.

---

### I-2 Clinic registry (MWEIN_HMIS §4; BUILD_PLAN §8 item 3; branch `claude/clinic-registry`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| Clinic name, unique code, department, description, active status, operating schedule (§4) | Functionality | `ClinicService` per facility: code (format CHECK, unique per facility), name, department, description, hours, patients served, active. OPD is "General Outpatient Clinic", Outpatient Services, 24 hours, all ages (§3). | migration `20261207090000_clinic_registry`, `src/lib/clinic-registry.ts` | `clinic-registry.test.ts`; `test:migrations` | Done |
| OPD, ANC, PNC, CWC, FP, NCD with DM and HTN under NCD (§3–§9) | Functionality | All seeded for every facility. CWC, FP and NCD have no check-in name and cannot be opened (DB CHECK and API) until their module is built and clinically approved. | same | unit, migration, E2E, Playwright | Done (registration only; modules are later phases) |
| Billing configuration without inferring SHA reimbursability (§13) | Functionality | Each clinic names its consultation tariff code. Seeded codes equal the codes check-in already used, so no charge changes. Opening a clinic needs an active KES tariff. Nothing about SHA benefit is stored or inferred. | `api/clinics/[code]` | route tests | Done |
| Access permissions (§4, §16) | Security | Reading needs `visit.read`; changes need `admin.catalog`. Reception gets 403. Rows are facility-scoped. | routes | route tests; E2E 403 and cross-facility check | Done |
| Audit of configuration changes (§16) | Security | `CLINIC_SERVICE_UPDATED` with reason and before/after fingerprints. Code and check-in name are fixed by a trigger. | trigger, route | E2E (exactly one audit per change); `test:migrations` | Done |
| Patient safety at check-in | Functionality | A closed clinic refuses routine check-in with a clear message. Emergencies are always admitted, and Emergency cannot be switched off. | `api/visits/route.ts` | unit, E2E | Done |
| Visit linked to a clinic code for reporting (§12) | Reporting | `Visit.clinicCode` recorded at check-in and backfilled from the clinic name. No report uses it yet. | migration | `test:migrations`; E2E | Done (data only) |
| Assigned healthcare workers, templates, appointment types, registers, reporting categories (§4) | Functionality | Not yet. Added when the OPD dashboard, register and specialty phases need them. | — | — | Gap |

### I-3 Invoice discounts (UX/UI brief "Discounts"; BUILD_PLAN item 10d; branch `claude/invoice-discounts`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| Discounts optional, at most 10% cumulative of the eligible pre-discount amount (owner rule) | Functionality | `InvoiceDiscount` rows. The cap is checked in the API in whole cents and again by a trigger that locks the invoice row and compares active discounts with the charges. | migration `20261207120000_invoice_discounts`, `src/lib/invoice-discounts.ts` | unit (10% accepted, 10.01% refused, cumulative); `test:migrations`; native E2E | Done |
| Payer rules govern covered visits (AGENTS.md: preserve payer and benefit checks) | Functionality | Discounts are refused on any visit with active payer cover (SHA, insurer, employer). Nothing about SHA is changed or inferred. | `api/invoices/[id]/discounts` | route tests; Playwright (no panel when covered) | Done |
| Actor, reason and amounts recorded; reduction and final balance visible before posting | Security, Functionality | Row keeps who, when, amount, eligible charges and reason. Audit `INVOICE_DISCOUNT_GIVEN` and `INVOICE_DISCOUNT_REVERSED` with before/after amounts. The panel shows balance now, discount and balance after, then a review step before posting. | route, `InvoiceDiscountPanel.tsx` | route tests; E2E audit counts; Playwright | Done |
| Integrity: no silent edits or deletion | Security | Trigger blocks changes to amount, reason, actor and invoice; one permanent reversal with actor and reason; deletes refused. Idempotency key replays a repeated request. | trigger | `test:migrations`; E2E replay | Done |
| Balances everywhere count discounts; cash takings never do | Functionality | Payment limit, prepayment clearance (lab, pharmacy, cashier queue), claim drafting, visit completion, admin outstanding, worklist and summaries subtract active discounts. Cash-shift receipts and payment totals do not include them. | listed routes and components | E2E (overpayment refused, PAID after the discounted balance, receipts exclude discount) | Done |
| Permissions | Security | Give: `billing.write`. Reverse: `billing.reverse`. No new permission. | routes | route tests; E2E nurse 403 | Done |
| Discount reporting line in finance reports | Reporting | Not yet; discounts are visible per invoice and in the audit trail. | — | — | Gap (with the reporting phase) |

### I-4 Today & Queues / OPD dashboard (MWEIN_HMIS §3; UX/UI brief "Queue list"; BUILD_PLAN item 10b; branch `claude/today-queues`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| Waiting, in-progress and completed visits by department; waiting times, pending investigations, referrals, outstanding tasks (§3) | Functionality | `GET /api/today` lists the Nairobi day's visits plus any still open, with stage, wait, next action, clinician, pending lab/imaging orders and referral outcome. Department counts, longest wait, overdue and emergencies. | `src/lib/today-queues.ts`, `api/today` | unit (6); route (4); native E2E | Done |
| Queue list columns, search, clinic and status filters, priority then wait ordering, visible refresh state (brief) | Functionality | Screen "Today & Queues" under Home: patient and clinic ID, clinic and purpose, acuity, arrival and wait, stage, clinician, next action, Open. Auto-refresh every 30 s; a failed refresh keeps the last data and says how old it is. | `TodayQueues.tsx` | Playwright (5) incl. 390 px | Done |
| Public displays use anonymized tokens; sensitive details out of shared rows (brief) | Security | Waiting-room display shows only clinic tokens (OPD-001…) numbered by arrival, unrelated to patient or visit numbers. Rows carry identity and workflow state only; the API returns no notes, results, diagnoses or contact fields. | lib, route | unit; E2E field allowlist and unique tokens; Playwright (no names on display) | Done |
| Access control, facility scope, access audit (§16) | Security | `visit.read`; facility-scoped query; `SENSITIVE_DATA_ACCESSED` (TODAY_QUEUES) recorded before data is returned, fails closed. Capped at 300 rows. | route | route tests; E2E cross-facility and audit count | Done |
| Hand-off to the next queue from this view | Functionality | Open takes the user to the department screen they work in (existing permissions); transfers stay in the existing queue operations panel. | `openTarget` | Playwright | Done |
| Per-department wait-time averages over time | Reporting | Not yet (live view only). With the reporting phase. | — | — | Gap |

### I-5 One consultation charge per visit (UX/UI brief owner rule; BUILD_PLAN item 10c; branch `claude/today-queues`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| One KES 500 consultation per eligible visit, stable across retries, transfers and payer changes | Functionality, Integrity | Storage refuses a second consultation line per visit (single-charge migration). Check-in replays return the same visit and charge; transfers and coverage changes do not add or reprice it. | migration `20261206130000_single_charge_per_service`, `api/visits`, coverage route | native E2E `e2e-consultation-charge.mjs` (concurrent replay, repeated check-in 409, transfer loop, cash→SHA→cash, raw second insert refused) | Done |
| Concurrent registrations do not fail with a conflict (§16 transactional integrity) | Integrity | Patient registration now runs in `workflowTransaction`, so a known-aborted serialization conflict is retried as a whole new transaction instead of returning 409. | `api/patients/route.ts` | route test (retry); Playwright `payment-replay.spec.ts` | Done |

### I-6 Visit cancellation guards (ported from PR #11; branch `claude/cancellation-guards`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| A visit with delivered or documented care cannot be voided (§16 integrity) | Functionality, Integrity | Cancellation is also refused after clinical closure or a signed clinical document (sick sheet, maternity, delivery; gate passes excluded). | `lib/visit-cancellation.ts` | unit (20) | Done |
| Money and claims are resolved before a visit is voided | Integrity | Refused while a payment is PENDING or CONFIRMED, the invoice is PAID, or a claim is in any state but DRAFT/CANCELLED (e.g. REJECTED). A discount-only part-paid invoice does not block. | lib, cancel route | unit; native E2E | Done |
| Cancelled visits cannot be revived by stale writes | Integrity | Specimen, laboratory-result and imaging-result routes refuse a cancelled visit inside their transaction; claim status re-reads the claim, invoice and visit inside a retried serializable transaction; an unsigned clinic document on a cancelled visit cannot be saved or signed. Cancel only voids unstarted (DRAFT/REQUESTED) orders and only the facility's own appointment. | order, claim and clinic-document routes | route tests (`diagnostic-cancellation.test.ts`, claim status, clinic documents) | Done |
| Data minimization in operational messages | Security | Cancellation blockers no longer name completed clinical services. | lib | unit | Done |
| Emergency care is not cancelled for cover reasons | Clinical safety | The emergency safeguard now also covers "Other cover unavailable", not only SHA outcomes. | lib | unit | Done |
| Who may cancel | Security | Unchanged: reception, billing, finance manager, facility and system admins. Frontline clinical roles were not added (owner decision). | — | — | Decided |
### I-7 Family Planning consultation exception (UX/UI brief owner rule; BUILD_PLAN §15; branch `claude/fp-consultation`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| FP walk-ins pay no consultation by default | Functionality | Per-clinic `consultationRule`; check-in to an `ON_CLINICIAN_REQUEST` clinic posts no consultation line. Other clinics unchanged. | migration `20261208090000_fp_consultation_rule`, `api/visits` | unit; check-in route test; verify-migrations; native E2E | Done |
| A clinician-required consultation adds KES 500 with an audited reason | Functionality, Security | `encounter.write` only; reason 10–300 characters; `CONSULTATION_CHARGE_ADDED` audit with the reason; refused on closed, cancelled or void visits and on clinics that charge at check-in. | `api/visits/[id]/consultation-charge` | route tests (6); native E2E (reception 403, short reason 422) | Done |
| One fee per visit, stable across retries and concurrency (§16 transactional integrity) | Integrity | Existing single-consultation-fee index; repeat and concurrent requests return the stored fee. | route; storage index | native E2E (3 concurrent + replay → one line, one audit) | Done |
| Owner's FP prices, not invented | Functionality | IUCD insertion 1,500, IUCD removal 500, implant removal 500 and FP consultation 500 (KES), from the owner's brief; seeded once, never overwriting. | migration, bootstrap | unit; verify-migrations; native E2E | Done |
| Clinic opening is an owner decision | Governance | FP opens by migration only because the owner confirmed the prices and asked for it (2026-12-06), and only where its tariff is an active KES item; later open/close is the audited registry change. | migration, registry | verify-migrations (stays closed without a usable tariff); E2E | Done |
| Data minimization | Security | Clinical users see only the consultation fee line of the invoice. | `api/visits` | — | Done |
| FP clinical module and MOH FP reporting | Functionality, Reporting | Not built. Needs verified MOH guidance and clinical approval (§12, §20). | — | — | Gap |

### I-8 ANC pregnancy episodes and register (MWEIN_HMIS §5, Phase 2; BUILD_PLAN §16; branch `claude/anc-pregnancy-episode`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| Pregnancy registration and episode tracking | Functionality | The first ANC assessment registers the pregnancy from its own dating and obstetric history. Later ANC visits are linked as numbered contacts. One open pregnancy per patient is enforced in storage. | migration `20261209090000_anc_pregnancy_episodes`, `lib/anc-episodes-db.ts`, `api/service-points` | unit (anc-episodes, anc-episodes-db); verify-migrations; native E2E | Done |
| Pregnancy record integrity (§16) | Integrity | Registration changes only from the opening visit. A closed pregnancy and its outcome cannot be edited or deleted, and contacts cannot be moved or deleted (triggers). Linking runs inside the assessment's serializable transaction. A pregnancy past its EDD needs its outcome before the next one is registered. | migration triggers; lib | verify-migrations (direct SQL edits refused); native E2E | Done |
| ANC register and pregnancy dashboard | Functionality | Open, high-risk, missed-contact, past-EDD and closed views. Risk and next contact come only from what the clinician recorded; there is no derived scoring. | `api/anc/register`, `AncRegister.tsx` | route tests; native E2E; Playwright `anc-register.spec.ts` (including 390 px) | Done |
| Outcome recording | Functionality, Security | `encounter.write` is required. The outcome must be one of a fixed set, with a date or a note where needed. Audit event `ANC_PREGNANCY_CLOSED`; free-text notes are kept out of the audit trail. | `api/anc/episodes/[id]` | route tests; native E2E (422, repeat 409) | Done |
| Least privilege and audited reads | Security | The register needs `clinical.summary.read` (clinician and medical director), so reception gets 403. Every register read is a `SENSITIVE_DATA_ACCESSED` disclosure (`ANC_REGISTER`), and data is withheld if that audit fails. Rows show only name, number, G/P, dates and flags. | route | route tests; native E2E | Done |
| Configurable ANC contact schedule | Functionality, Clinical safety | Not configured. No schedule is invented; it needs verified current Kenyan guidance and clinical approval (§12, §20). The register says so. | — | — | Gap (needs clinical approval) |
| MOH ANC register (MOH 405) export | Reporting | Built in I-14 as an Excel export in a draft layout, marked not for submission until the facility verifies the layout against its printed register. | — | — | Done (I-14); verification is the facility's decision |
| KHIS indicators for ANC | Reporting | Not built. Needs approved KHIS mapping and definitions (D5). | — | — | Gap |
| Delivery and PNC linkage | Functionality | Built in I-9. | — | — | Done (I-9) |
| Ultrasound re-dating | Functionality | Not built. | — | — | Gap |

### I-9 Delivery record, newborn linkage and postnatal register (MWEIN_HMIS §5–6, Phase 2; BUILD_PLAN §17; branch `claude/delivery-pnc-linkage`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| Delivery outcome details | Functionality, Integrity | A delivered pregnancy must have a mode, place, live births and stillbirths, each from a fixed set or range; other outcomes cannot carry them. Validated in the API and by a database CHECK. | migration `20261210090000_delivery_pnc_linkage`, `lib/anc-episodes.ts`, `api/anc/episodes/[id]` | unit; route tests; verify-migrations; native E2E (422 without details) | Done |
| Separate mother and baby records, linked (§6) | Functionality, Integrity | A baby's own patient record is linked to the delivery and a `MOTHER_OF` relationship is recorded. The database refuses: links before delivery, the mother as her own baby, other facilities, more babies than live births, and changing or deleting a link. Dates of birth must match the delivery date to within one day. | `api/anc/episodes/[id]/newborns`, migration trigger | route tests; verify-migrations; native E2E; Playwright (twins) | Done |
| Integrated PNC with separate documentation and billing (§6) | Functionality, Billing | Postnatal reviews are linked per person and numbered per person. Each visit keeps its own record and invoice, and no combined charge is created. Child-welfare reviews are not counted. A contact can only belong to the mother or a linked baby (trigger). | `lib/pnc-db.ts`, `api/service-points` | unit; verify-migrations (forged contact refused); native E2E | Done |
| Dedicated postnatal register (§6) | Functionality | Deliveries (babies to link, contacts, next contact) and all postnatal attendances. The next contact comes only from clinicians' follow-up dates. | `api/pnc/register`, `PncRegister.tsx` | route tests; native E2E; Playwright `pnc-register.spec.ts` (including 390 px) | Done |
| Least privilege, audit and data minimization | Security | Linking needs `encounter.write` (so reception gets 403). The register needs `clinical.summary.read` and every read is a `SENSITIVE_DATA_ACCESSED` disclosure (`PNC_REGISTER`). Audit events: `NEWBORN_LINKED_TO_DELIVERY` and `PNC_CONTACT_LINKED`. Register rows show only names, numbers, dates and counts. | routes | route tests; native E2E | Done |
| PNC contact schedule | Functionality, Clinical safety | Built in I-12 as an editable draft. It is used only once the facility switches it on, with a recorded approval. | — | — | Done (I-12); switching on is the facility's clinical decision |
| Delivery for mothers with no ANC record here | Functionality | Built in I-11. | — | — | Done (I-11) |
| MOH postnatal register export | Reporting | Built in I-14, as for MOH 405. | — | — | Done (I-14); verification is the facility's decision |
| KHIS indicators for postnatal care | Reporting | Not built. Needs approved mapping (D5). | — | — | Gap |
| Immunization / CWC (KEPI schedule) | Functionality | Built in I-13: doses, growth and register, using the immunization schedule only once the facility switches it on (I-12). | — | — | Done (I-13) |
| Labour and delivery documentation | Functionality | Not built. | — | — | Gap |

### I-10 Specialty clinics screen layout (BUILD_PLAN §18; branch `claude/specialty-clinics-layout`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| Simple, usable interface for low-skilled users | Functionality, Usability | Owner-chosen layout: clinic tabs and a plain patient table with explicit "Open" buttons. Counts on the tabs match the table. Accessible names on tabs and buttons; works at 390 px. | `ServicePointsWorkstation.tsx`, `service-points.css` | Playwright full suite (service-assessment, authenticated-workflows, pnc-register specs drive the new layout) | Done |
| No change to data, permissions or audit | Security, Integrity | Presentation only. The same APIs, permission checks and audited reads are used. | diff limited to the component, its CSS and specs | vitest; Playwright | Done |
| Clinical dates judged in facility time | Integrity, Clinical safety | ANC check-in accepts a pregnancy test dated the facility's current calendar day at any hour (previously refused 00:00–03:00 Nairobi) and refuses impossible dates. | `lib/clinic-admission.ts`, `api/visits` | unit (01:00 Nairobi case); native E2E | Done |

### I-11 Delivery recorded for a mother with no ANC pregnancy here (MWEIN_HMIS §6; BUILD_PLAN §19; branch `claude/delivery-without-anc`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| Record a delivery for a mother first seen at PNC | Functionality | Recorded from her own MCH/PNC visit with date, mode, place and births. Postnatal contacts, newborn linking and the postnatal register then work as for any delivery. | `api/pnc/deliveries`, `lib/pnc-db.ts`, `PncBanner.tsx` | route tests; native E2E; Playwright (desktop and 390 px) | Done |
| Record integrity (§16) | Integrity | Created closed and final (trigger). A CHECK keeps delivery records undated and ANC episodes dated. One delivery per mother per date (unique index). No ANC contacts on a delivery record (trigger). Created in a serializable transaction. | migration `20261211090000_delivery_without_anc` | verify-migrations (direct SQL bypasses refused); native E2E (repeat 409) | Done |
| No implied clinical history | Clinical safety | No EDD, LMP, gravida or parity is stored or shown for these mothers; the ANC register does not list them. | lib, `api/anc/register` | unit; native E2E | Done |
| Least privilege, audit, minimization | Security | `encounter.write` is required (reception gets 403). Audit event `DELIVERY_RECORDED_WITHOUT_ANC` with ids only, no free text. A mother with an open ANC pregnancy is sent to the ANC register instead. | route, lib | route tests; native E2E | Done |
| Gravida/parity for these mothers; MOH postnatal register export | Functionality, Reporting | Not built. | — | — | Gap |

### I-12 Care schedules as editable drafts (MWEIN_HMIS §5–7, §12, §20; BUILD_PLAN §20; branch `claude/care-schedules`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| ANC, postnatal and immunization schedules | Functionality | Standard drafts laid out as the schedules normally appear (owner instruction 2026-12-18), each with a source note. The facility can edit rows, versions are kept, and next scheduled contacts appear in the ANC and Postnatal registers once a schedule is switched on. | `lib/care-schedules.ts`, `CareSchedulesPanel.tsx`, `api/anc/register`, `api/pnc/register` | unit (drafts valid, due-date rules); route tests; Playwright `care-schedules.spec.ts` (desktop and 390 px) | Done |
| Schedules verified before activation (AGENTS.md, §12, §20) | Clinical safety | Drafts are never used. Switching on needs `admin.clinical_safety`, a note of who checked it and against which guidance (at least 10 characters), and an explicit confirmation. The approver and time are stored with the version. Nothing is switched on by the software. | `api/care-schedules/[id]/activate`, migration CHECK | route tests; verify-migrations; Playwright | Done; switching on is the facility's decision |
| Versioning and integrity (§16) | Integrity | A schedule is inserted as a draft only. One switched-on version per kind. Status is forward-only. Active and retired versions and their rows are frozen (triggers). Each change is a new version; old versions stay. | migration `20261218090000_care_schedules` | verify-migrations (direct SQL bypasses refused) | Done |
| Least privilege and audit | Security | Every route needs `admin.clinical_safety` (clinicians get no Care schedules tab). Audit events: `CARE_SCHEDULE_DRAFTED`, `CARE_SCHEDULE_DRAFT_UPDATED`, and `CARE_SCHEDULE_ACTIVATED`, which carries the approval note and the versions retired and switched on. The reads are operational configuration, with no patient data. | routes | route tests; Playwright (clinician sees no tab) | Done |
| Immunization record, Child Welfare clinic; reminders; MOH immunization reports | Functionality, Reporting | Not built here. The immunization record and Child Welfare clinic are built in I-13. Reminders and reports remain gaps (reports need verified forms, D5). | — | — | See I-13 |

### I-13 Child Welfare and Immunization clinic (MWEIN_HMIS §7, §12, §13, §16; BUILD_PLAN §21; branch `claude/cwc-immunization`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| Child welfare visit, immunization record, growth and register | Functionality | Child welfare template `KE-CWC-2026.1`; schedule status per dose from the switched-on immunization schedule; doses given here or copied from the booklet; growth per visit; register of children under 5 with overdue and next doses. | `care-service-points.ts`, `ChildWelfarePanel.tsx`, `CwcRegister.tsx`, `lib/immunization*.ts`, `api/immunizations`, `api/cwc/register` | unit; route tests; native E2E `e2e-cwc.mjs`; Playwright `cwc.spec.ts` (desktop and 390 px) | Done |
| Schedule verified before use (AGENTS.md) | Clinical safety | Due dates appear only once a clinical-safety administrator switches the immunization schedule on (I-12). A dose linked to a schedule row must belong to the switched-on schedule. | `immunization-db.ts` | unit; native E2E (draft not used) | Done; switching on is the facility's decision |
| Consultation charge not assumed (§13) | Billing | Owner chose a fixed fee at check-in, without a price. The clinic is registered closed with tariff `CONSULT-CWC` and no catalogue item; it opens only after an administrator creates the price. No SHA eligibility or tariff is inferred. | migration, `clinic-registry.ts` | native E2E (refused before price, one charge after); verify-migrations | Done |
| Dose integrity and traceability (§16) | Integrity, Clinical safety | Batch and expiry required for doses given here, expiry not before the date given; no dose before birth or in the future; one valid dose per vaccine and dose number; no delete; entered-in-error once, with a reason; visit must be the child's own at this facility (triggers and CHECKs). | migration `20261218120000_cwc_immunization` | verify-migrations (direct SQL refused); native E2E | Done |
| Least privilege, audit and disclosure | Security | Writes need `encounter.write` and are audited in the same transaction (`IMMUNIZATION_DOSE_RECORDED`, `IMMUNIZATION_DOSE_ENTERED_IN_ERROR`, `GROWTH_MEASUREMENT_RECORDED/_UPDATED`). Reads need `clinical.summary.read` and record a disclosure (`IMMUNIZATION_RECORD`, `CWC_REGISTER`). Reception is refused. | routes | route tests; native E2E (reception 403) | Done |
| Growth z-scores; vaccine stock; MOH 710/510; reminders; defaulter tracing | Functionality, Reporting | Not built. WHO growth tables are not loaded; stock deduction was declined by the owner; reports need verified forms and approved mapping (D5); county-specific vaccines left optional. Nurses lack `encounter.write` in seeded roles: the facility decides who records doses. | — | — | Gap |

### I-14 MOH 405 ANC register and postnatal register exports (MWEIN_HMIS §12, §16; BUILD_PLAN §22; branch `claude/moh-405-pnc-export`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| ANC and postnatal register exports (Excel) | Reporting, Functionality | One row per ANC contact or postnatal review in a period, in the facility's days, in the columns of the layout. | `lib/register-exports*.ts`, `api/reports/registers/[kind]`, `RegisterExportsPanel.tsx` | unit (workbook, rows); route tests; native E2E `e2e-register-exports.mjs`; Playwright `register-exports.spec.ts` | Done |
| Verify official forms before use; do not invent indicators (§12) | Reporting, Clinical safety | The official column lists could not be verified. Layouts ship as drafts with a source note saying so. Every export from an unverified layout is marked "Draft layout – not for submission" in its file name and second line. A reviewer (`reports.review`) verifies a version with a note of who compared it with which printed register. Columns can only name recorded fields; no totals or indicators are computed. | `api/register-layouts/[id]/verify`, migration CHECK | route tests; verify-migrations; native E2E; Playwright | Done; verification is the facility's decision |
| Structured ANC data for the register | Functionality, Integrity | ANC template `KE-ANC-2026.5` adds HIV test, syphilis test, haemoglobin, IPTp-SP, Td/TT, IFAS and LLIN. Dropdown values are checked against the listed options on the server. No new alert thresholds. | `care-service-points.ts`, `care-assessment-validation.ts` | unit; native E2E (value outside options refused) | Done |
| Layout integrity and versioning (§16) | Integrity | Inserted as a draft only; one verified layout per register; forward-only status; verified and retired versions frozen; only drafts deleted (trigger). | migration `20261219090000_register_layouts` | verify-migrations (direct SQL refused) | Done |
| Least privilege, data minimization and disclosure | Security, Privacy | Patient-level downloads need `reports.clinical` and `clinical.summary.read`; the facility administrator prepares layouts but cannot download. Each download records a disclosure fingerprinting every exported record, the period, the layout version and the columns. Free-text care plans are not in the standard layouts. Files are served `no-store` and state that they contain patient information. Cell values are written as text, never as formulas. | routes | route tests; native E2E (reception and facility administrator 403) | Done |
| KHIS / MOH 711 aggregates; PDF; unrecorded register columns; MOH 510 / 710 | Reporting | Not built here. MOH 717 is built in I-15 and MOH 711 follows in I-16. Columns the system does not record are left out. | — | — | Gap |

### I-15 Monthly MOH summary forms: engine and MOH 717 (MWEIN_HMIS §12, §16; BUILD_PLAN §23; branch `claude/summary-reports-engine`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| MOH 717 monthly workload report (Excel like the form) | Reporting | The form (Revised April 2019, supplied by the facility) is transcribed row for row. Boxes are typed in, counted from the EMR, or totals. The Excel file mirrors the printed sections, codes, columns and shaded cells, with "Prepared by / Checked by / Received by". | `lib/summary-forms.ts`, `lib/forms/moh717.ts`, `lib/summary-reports-db.ts` | unit (definition, totals, workbook); native E2E `e2e-summary-reports.mjs`; Playwright `summary-reports.spec.ts` | Done |
| Do not invent indicators; verify definitions (§12) | Reporting, Clinical safety | Only rows printed on the form exist. Each EMR count names its rule in plain English on screen ("proposed rule – check against register"). A changed count needs a stated reason. Where the form's split is not recorded (laboratory, imaging, pharmacy), the EMR total is shown as a hint and the boxes are typed in. The printed A.6 formula (which names A.3.7) is shown beside the total that uses A.3.8. | form definition, `validatePayload` | unit; route tests; native E2E | Done; rules are proposals for the facility to confirm |
| Report verification, approval and revision history (§12) | Reporting, Integrity | No blanks before review (NS / NR). Approval by `reports.review`, never by a preparer or editor of that revision, with a note. Approved revisions are frozen. A correction is a new revision with a reason that points to the approved one. Unapproved files say "NOT APPROVED – DO NOT SUBMIT". | migration `20261220090000_summary_reports` (CHECKs, trigger), `api/summary-reports/[id]` | verify-migrations (direct SQL refused); route tests; native E2E | Done |
| Data reuse: no repeated data entry | Functionality, Integrity | Ages come from the registration date of birth on the visit day. Counts come from visits, delivery records, registrations and payments already recorded. The heading carries over from the last report. | `summary-reports-db.ts` | unit (age on the visit day, new vs re-attendance) | Done |
| Least privilege, audit, integrity | Security | Preparing needs `reports.prepare`, reviewing needs `reports.review`, downloading needs `reports.clinical`. Reception is refused. Every action is audited in the same transaction. Stored figures are fingerprinted and checked before every change and download. Downloads record a disclosure. Aggregate figures only; no patient identifiers. Cells are values, never formulas. | routes | route tests; native E2E | Done |
| MOH 711; PDF; KHIS submission; inpatient, theatre, mortuary and dental data | Reporting | MOH 711 is built in I-16. The rest is not built; those boxes are typed in. | — | — | Gap (MOH 711 done) |

### I-16 MOH 711 Integrated Programme Summary Report (MWEIN_HMIS §12, §16; BUILD_PLAN §24; branch `claude/moh-711`)

| Requirement | Area | Control implemented | Evidence | Test | Status |
|---|---|---|---|---|---|
| MOH 711 monthly summary (Excel like the form) | Reporting | Sections A–M transcribed from the facility's completed November 2026 copy, on the I-15 engine (approval, frozen revisions, corrections, NOT APPROVED marking). | `lib/forms/moh711.ts` | unit `moh711.test.ts` (structure, totals, no loops); native E2E; Playwright | Done |
| Verify official forms; do not invent indicators (§12) | Reporting, Clinical safety | Transcribed from a photo, so a "Wording to compare with your printed form" list names the five unclear places. Only printed rows exist. FP (D) and growth classes are typed in, because FP methods and WHO growth tables are not recorded. MUAC cut-offs are labelled WHO and to be confirmed. | form definition, `SummaryReportsPanel.tsx` | unit; Playwright (wording list, FP typed in) | Done; the facility confirms wording and rules |
| Data reuse across services and the mother–baby link | Functionality, Integrity | ANC counts come from the ANC form fields and the pregnancy episode. PNC counts come from postnatal reviews linked to the delivery (mother or baby via the episode). Growth comes from CWC measurements, with age in months from the registration date of birth. The heading carries over from any earlier monthly form. | `lib/moh711-counts.ts`, `summary-reports-db.ts`, `api/summary-reports` | unit (bands, timing, latest per child); route test (heading lookup across forms); native E2E (ANC and PNC equal database counts; weighed ≤ children weighed) | Done |
| Least privilege, audit, aggregates only | Security, Privacy | Same routes and permissions as I-15. Reception is refused. Draft downloads are marked NOT APPROVED. Aggregates only; no patient identifiers. | routes | native E2E (reception 403; draft download name) | Done |
| FP method recording; growth classes; PDF; KHIS | Reporting | Not built. FP methods are next, so D and MOH 717 A.4.4 can be counted. | — | — | Gap |

## Pending increments (from `docs/BUILD_PLAN.md` §8 and MWEIN_HMIS §18). Each gets a full row set when built.

| Backlog item | DHA compliance step to satisfy before "done" | Area |
|---|---|---|
| Allergy lifecycle (P0) | Recorded allergy fires the prescribing alert. NKA is an explicit assertion. Audited amendment history. Clinician-reviewed wording. | Functionality, Security |
| Multi-clinic encounters per visit | Per-encounter signing lock and signed-record amendment history. No duplicate consultation charge. | Functionality, Security |
| Structured history, ROS and examination | Clinician sign-off of the template (D8). Data minimization in exports. | Functionality |
| Follow-up → appointment, defaulter tracking, SMS | Consent and confidentiality controls for communications. Audited message history. | Functionality, Security |
| Internal referral and external referral | Referral records are exchangeable later (Kenya Core FHIR ServiceRequest mapping pending). | Functionality, Interoperability |
| Enforce `order.write` | Least privilege on orders. | Security |
| OPD register, MOH 705A/B | Use only verified current MOH forms and definitions (D5). Report verification, approval and revision history. KHIS mapping approved before submission. | Reporting |
| ANC / PNC / CWC / FP / NCD modules (ANC, PNC and CWC built; FP clinical module and NCD remain) | Schedules (ANC contacts, KEPI immunization) validated against current MOH guidance before activation. Mother–baby linkage through `PatientRelationship`. | Functionality, Reporting |
| Security and production readiness | MFA and OIDC in production; encryption in transit and at rest; backup and restore evidence; penetration test; DPIA. | Security |
| Interoperability | Client, facility and worker registry lookups; Kenya Core FHIR conformance; consent-aware exchange. | Interoperability |
