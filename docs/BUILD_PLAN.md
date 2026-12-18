# Mwein HMIS — Phase 1 (General OPD) build plan

| | |
|---|---|
| Status | **DRAFT for human review.** Implemented so far: the payer slice (D4) and the Next.js upgrade (D7) on `claude/payer-coverage`; see §9 and `docs/HANDOFF.md`. |
| Author | Claude (requirements, architecture and review role, per AGENTS.md) |
| Date | 2026-12-06 |
| Audited baseline | `origin/codex/encounter-workspace` @ `8280430` (platform v1.8.0) |
| Plan branch | `claude/opd-phase1-plan` (docs only) |
| Scope | Gate 1, General OPD only. ANC/PNC/CWC/FP/NCD are named only where the data model must not block them later. |

Evidence: findings cite `platform/`-relative paths at the audited commit. Line numbers drift, so search for the symbol named if a line has moved.

---

## 0. Decisions needed from the human before Codex starts

| # | Decision | Recommendation |
|---|---|---|
| D1 | **Baseline branch.** `main` (`ffe292f`, 28 Sep) is 180 commits behind `codex/encounter-workspace` (v1.8.0, recorded as the pilot deployment). Should that branch be promoted to `main` first? | Yes. Merge `codex/encounter-workspace` into `main` by PR after CI passes. Branch Phase 1 from the result. |
| D2 | **Stray branches.** (a) `codex/visit-cancellation-access` is 1 commit off `main` with its own migration (`20261020120000_frontline_visit_cancellation`) and is not in encounter-workspace. (b) `feat/sha-benefit-engine` is 66 commits behind and changes `schema.prisma`. | (a) Owner decides: rebase onto the new baseline, or close. (b) Close as superseded unless its owner says otherwise. Delete the 9 fully-merged branches (list in HANDOFF). |
| D3 | **Multiple clinic encounters per visit, delivered in Phase 1?** Today one visit has one clinic and one signable encounter (§2.3). | Yes, schema and API contract only (§4.1). Only OPD is activated. A one-time change to `Encounter` semantics is cheaper now than after ANC/NCD data exists. |
| D4 | **[IMPLEMENTED on `claude/payer-coverage`; see §9]** **Payer capture at check-in.** Which payer types are offered, and who may change the payer after check-in? | Types: CASH, SHA, PRIVATE_INSURER, EMPLOYER, WAIVER. Reception sets the payer. Billing changes it, with a reason, until the first payment or claim. Eligibility is **recorded as staff entered/verified it, never inferred** (§4.2). |
| D5 | **OPD register definition.** Which register must the facility produce: MOH 204A (Outpatient Register), MOH 705A/B (summary), or a facility line list? What does "new" vs "revisit" mean? | Supply the current MOH forms in use at Mwein. Until a clinical/HRIO owner signs off the column mapping, Codex builds a **facility OPD line list** with no MOH labels (§4.6). |
| D6 | **Diagnosis coding.** The system writes ICD-11 only (`Diagnosis.icd10Code` is never written). Does any current Kenyan reporting or SHA workflow Mwein uses require ICD-10? | Keep ICD-11 as the coding system. Do not add an ICD-10 crosswalk without a verified source and an approval. |
| D7 | **[DONE: 16.4.6, commit d5e17ad]** **Next.js security upgrade.** `npm audit` lists 7 moderate Next.js advisories affecting `>=16.0.0 <=16.4.4`. The repo pins 16.4.3. | Upgrade to the latest 16.4.x patch (≥16.4.5) as the first Phase 1 commit, as a separate PR. |
| D8 | **Clinical sign-off owner** for the OPD history/ROS/exam/allergy content and for the follow-up rules. | Name one clinician. AGENTS.md requires human approval of clinical rules. |

---

## 1. Repository and environment findings

- **GitHub:** `mbiti001/mwein`. Checked and set aside: `mbiti001/Mwein-HMIS` has no commits. `mbiti001/mweinemr` is an unmodified OpenEMR fork, so it is not this codebase.
- **Canonical app:** `platform/`, built with Next.js 16.4.3 (App Router), React 19.2, Prisma 6.12, PostgreSQL, zod 4, vitest 4 and Playwright. The root `server.js`/`index.html` SQLite app is a legacy pilot (`README.md`). The stack is already Next.js/Prisma, so nothing is being replaced.
- **Size (baseline branch):** 74 API route files, 60 Prisma migrations, 2,072-line schema.
- **Existing docs:** they already cover an OPD workflow audit. `platform/WORKFLOW_MODEL_ALIGNMENT.md` (24 Oct) is the latest direction. Its key rules are "one patient record follows the encounter", role-focused next-action queues, and "do not enforce a rigid linear clinical pathway". This plan follows it.
- **CI:** `.github/workflows/ci.yml` runs "Platform verification": `npm ci`, generate, `tsc`, vitest, migration verification, build, the E2E outpatient script and Playwright. A legacy job runs too. Branch protection is not verified from here (`REMEDIATION_PLAN.md` says it must be configured by an admin).

### 1.1 Baseline verification run by Claude (2026-12-06, this container, Node 22.23.5)

| Command (in `platform/`) | `main` @ ffe292f | `codex/encounter-workspace` @ 8280430 |
|---|---|---|
| `npm ci` | pass | pass |
| `npm run db:generate` | pass | pass |
| `npm run lint` (tsc) | pass | pass |
| `npm test` | **86 files / 403 tests pass** | **133 files / 1361 tests pass** |
| `npm run test:migrations` (PGlite) | pass (49 migrations) | pass |
| `npm run vercel-build` | not run | pass. The first attempt was halted by Next's security-advisory notice; the retry built (see D7). |
| `E2E_PRODUCTION=1 npm run test:e2e` | fails: no build present (the script needs `next build` first; CI orders it that way) | **pass: 213 numbered checks** |
| `npm run test:browser` (Playwright) | not run | not run |
| `npm audit --omit=dev` | — | 7 moderate (next ≤16.4.4; glob/archiver chain via exceljs) |

Playwright browser tests were not run in this audit. They must run in CI before Phase 1 sign-off.

---

## 2. Current architecture (baseline branch)

### 2.1 Platform and security (reusable as-is)

| Concern | Implementation | Evidence |
|---|---|---|
| Sessions | Opaque 32-byte token. Only the SHA-256 is stored. Cookie is `__Host-`, httpOnly, secure, SameSite=strict. 8 h absolute and 30 min idle timeouts. | `src/lib/security.ts`, `src/lib/auth.ts`, `api/auth/login/route.ts` |
| Passwords and MFA | scrypt. TOTP secret encrypted with AES-GCM. Recovery codes stored hashed. Mandatory in production. Session rotated after MFA. | `src/lib/mfa.ts`, `mfa-policy.ts` |
| CSRF | Origin must equal APP_ORIGIN and `Sec-Fetch-Site` is checked on all mutating requests. Nonce CSP. `no-store` on `/api`. | `src/proxy.ts` |
| Authorization | `requirePermission(code)` is called in every route handler except health/ready/auth. 16 seeded roles. On the branch, staff can hold multiple roles and departments. SYSTEM_ADMIN is cut down at runtime to admin and audit permissions. | `src/lib/auth.ts`, `role-permissions.ts`, `scripts/bootstrap.mjs` |
| Audit | Hash-chained per facility. The chain head row is locked. A DB trigger blocks UPDATE/DELETE. Reads of clinical data are logged. No PHI in events (IDs, context code, response fingerprint). Disclosure is withheld if the audit write fails. | `src/lib/audit.ts`, `clinical-access.ts`, `disclosure-audit.ts` |
| Facility scoping | `facilityId` on about 38 root models. Children are scoped through relations. The session decides the facility. | schema; e.g. `invoices/[id]/payments/route.ts` |
| Transactions | Multi-write routes use `db.$transaction`, mostly Serializable, with idempotency keys on check-in, payments, addenda, discharge and prescriptions. | `visits/route.ts`, `consultation/route.ts`, `payments/route.ts` |

Minor security notes (not Phase 1 blockers; listed in the backlog):
- S1: The `order.write` permission is granted but never checked. Orders are created under `encounter.write`.
- S2: `api/health` is unauthenticated and returns the latest migration name and release identity. Confirm that this is intended.
- S3: Clearing the login throttle happens outside the session-creation transaction (`api/auth/login/route.ts`). The impact is low.

### 2.2 OPD workflow coverage against Gate 1

Legend: ✅ adequate for OPD · 🟡 partial · ❌ missing.

| Gate 1 item | State | Where | Gap |
|---|---|---|---|
| Registration and search | ✅ | `api/patients/route.ts`, `lib/domain.ts`, `lib/patient-identity.ts`, identity reconciliation | Exact duplicate matching only (ID, SHA number, normalised name + DOB). No phonetic matching. Acceptable for Phase 1. |
| Visit and payer | 🟡 | `api/visits/route.ts` (idempotent check-in, one open visit per patient enforced by `Visit_open_patient_key`) | **No payer/scheme on the visit.** The payer appears only when a claim is drafted (`api/invoices/[id]/claims`). |
| Triage | ✅ | `api/visits/[id]/triage`, `api/visits/[id]/vitals` (repeat `MeasuredVitals`) | BMI not stored. No paediatric MUAC or z-scores. Both deferred to CWC. |
| Complaints, HPI | ✅ | `lib/consultation.ts` (`presentingComplaintSchema`, `historyPresentingIllness`) | Free text stored as JSON in `Encounter.subjective`. |
| History | 🟡 | `pastMedicalHistory`, `currentMedicines`, `familySocialHistory` text. `PatientProblem` list. | **Allergies cannot be recorded: no code path writes `Allergy`.** Medication-safety allergy checks (`lib/medication-safety.ts`) therefore always see an empty list. No surgical history field. Family and social history share one field. |
| ROS | 🟡 | `ConsultationWorkstation.tsx` (`reviewKeysByClinic`) | Serialised into a text string. Not queryable. |
| Examination | 🟡 | `consultation.ts` general/systemic findings; `examinationOrderByClinic` | As for ROS. |
| Diagnoses | ✅ | `SAVE_DIAGNOSIS` with a signed WHO ICD-11 selection token; PROVISIONAL/DIFFERENTIAL/FINAL; primary required to sign | No explicit "confirm provisional → final" action. `icd10Code` unused (D6). |
| Orders and results | ✅ | `SUBMIT_INVESTIGATIONS`; `api/orders/[id]/{specimen,laboratory-result,imaging-result,diagnostic-review}` | Imaging items live in the PROCEDURE catalogue category. Keep as-is. |
| Treatment / prescriptions | ✅ | `SAVE_PRESCRIPTION` (safety rules, duplicate keys, idempotency); `api/orders/[id]/dispense` (FEFO) | Allergy check is ineffective until the allergy gap is fixed. |
| Procedures | 🟡 | `RECORD_PROCEDURE` creates a completed PROCEDURE order and an invoice line | The note is JSON inside `Encounter.plan`. Acceptable for Phase 1. |
| Disposition | ✅ | `lib/visit-disposition.ts`, `close-visit.ts`, `api/visits/[id]/discharge` | ADMIT sets a status only; there is no ward workflow (out of scope, documented). |
| Follow-up | 🟡 | `followUpDate` in plan JSON → `api/follow-ups` worklist; separate `api/appointments` | **A follow-up date does not create an Appointment.** There are two sources of truth. |
| Notes / signing | ✅ | DRAFT→SIGNED with optimistic revision; idempotent addenda (`api/encounters/[id]/addenda`) | `CORRECTED`/`correctsEncounterId` are in the schema but unused. Addenda are the correction path. Keep it that way. |
| Billing | ✅ | `CONSULT-<CLINIC>` tariff at check-in; order price snapshots (`lib/order-charges.ts`); claim lines claimed once; SHA preflight | One invoice per visit (good for "no duplicate fees"). No payer on the visit means claims cannot be pre-qualified. |
| OPD register | ❌ | `api/reports/moh-monthly` aggregates; `lib/local-reports.ts` | **No line-list register. No new/revisit flag. No per-clinic breakdown.** |
| End-to-end synthetic test | ✅ | `scripts/e2e-outpatient.mjs` (213 checks) | Extend it for the new behaviour. |

### 2.3 Clinic representation today (affects every later gate)

- `Visit.clinic` is **free text**. It is validated against `careClinicNames` (`src/lib/care-service-points.ts`): Outpatient, ANC, "MCH / PNC", Diabetes, Dialysis, Cancer care, Sickle-cell care, Walk-in, HTN, Paediatrics, Emergency, Other, plus `"DM"`. There is no code table. CWC, FP and NCD do not exist.
- The consultation tariff code is derived from the display name: `` `CONSULT-${clinic.toUpperCase()}` `` (`api/visits/route.ts`). This produces codes such as `CONSULT-MCH / PNC`, and renaming a clinic silently breaks billing.
- Specialty templates (`careServiceProfiles`: ANC, MCH_PNC, DIABETES, …) **already exist and are live**. They are stored as `ServicePointRecord` JSON (one per encounter, template-versioned) through `api/service-points`.
- **One visit = one clinic = one signable encounter.** The consultation route refuses all writes once *any* encounter on the visit is SIGNED (`api/visits/[id]/consultation/route.ts`, "This consultation is already signed").

Implication: the AGENTS.md architecture ("one visit may contain multiple clinic service encounters", combined DM/HTN without duplicate visits or fees, internal referral) cannot be met without changing the encounter model. Phase 1 should lay that foundation (D3) but activate only OPD. **The existing ANC/MCH_PNC/Diabetes templates must keep working unchanged and must not be extended in Phase 1.**

---

## 3. Reuse map

Reuse unchanged: auth, MFA, sessions, `requirePermission`, audit chain, clinical-access/disclosure audit, patient registration and identity reconciliation, check-in idempotency, queues/handoff (`lib/visit-handoff.ts`, `lib/queue-operations.ts`), triage/vitals, ICD-11 search and selection tokens, orders/results/diagnostic review, prescribing safety and dispensing, invoices/payments/claims/cashier shifts, referrals, addenda, visit closure/discharge, the E2E harness and the PGlite migration verifier.

Extend: `Visit` (payer, clinic code), `Encounter` (clinic code, per-encounter signing), consultation actions (allergies, structured ROS/exam), sign → appointment, reporting (OPD line list).

Do not touch in Phase 1: specialty templates (`care-service-points.ts` content), ANC admission rule, inventory/procurement, privacy-rights, legacy root app, SHA live submission.

---

## 4. Target domain model and interfaces (Phase 1 contract)

The contract must be agreed before Codex edits schema. Names are proposals; Codex may adjust spelling but not semantics without updating this section.

### 4.1 Clinic codes and service encounters (D3)

```prisma
model ClinicService {                 // configuration, per facility
  id            String   @id @default(uuid()) @db.Uuid
  facilityId    String   @db.Uuid
  code          String   // OPD | ANC | PNC | CWC | FP | NCD  (+ legacy codes, below)
  label         String
  parentCode    String?  // pathways: DM, HTN have parentCode = NCD
  active        Boolean  @default(false)   // only OPD + existing legacy clinics active in Phase 1
  directBooking Boolean  @default(false)
  tariffCode    String?  // explicit catalogue code; replaces CONSULT-${name} derivation
  legacyNames   String[] // e.g. ["Outpatient"], ["MCH / PNC"], ["Diabetes","DM"]
  @@unique([facilityId, code])
}
```

- `Visit.clinicCode String?` is the entry clinic. It is backfilled from `Visit.clinic` through `legacyNames`. `Visit.clinic` is kept, unchanged, for historical readability.
- `Encounter.clinicCode String?` is backfilled from the visit. `Encounter.kind` = `CONSULTATION | SERVICE_POINT`, with a default that preserves current rows.
- The rule changes from "any signed encounter blocks the visit" to "a signed encounter blocks **its own** edits". A second encounter for a **different** active clinic may be opened on the same open visit through internal referral (§4.5). A DB partial unique index allows at most one DRAFT encounter per (visit, clinicCode).
- Phase 1 seeds the codes OPD, ANC, PNC, CWC, FP, NCD, DM (parent NCD) and HTN (parent NCD). **Only OPD is newly activated.** Existing legacy clinic names keep working through their mapped rows. No ANC/PNC/CWC/FP/NCD clinical logic is added.
- Tariff lookup uses `ClinicService.tariffCode`. Existing `CONSULT-*` catalogue items are mapped, not renamed. The consultation fee stays **one per visit** (current behaviour). A second clinic encounter in the same visit adds no consultation fee unless a tariff rule says so, and no such rule is created in Phase 1.

### 4.2 Visit payer (D4)

> **Superseded by the implementation (§9).** The sketch below is kept for history only. As built, the payer is a `Payer` register row (SHA, PRIVATE_INSURER or EMPLOYER). Cash means no active cover. WAIVER is not built.

```prisma
model VisitCoverage {
  id                  String   @id @default(uuid()) @db.Uuid
  facilityId          String   @db.Uuid
  visitId             String   @db.Uuid
  payerType           String   // CASH | SHA | PRIVATE_INSURER | EMPLOYER | WAIVER
  payerName           String?  // insurer / employer; free text until a payer register exists
  memberNumber        String?
  eligibilityStatus   String   // NOT_CHECKED | VERIFIED_BY_STAFF | NOT_ELIGIBLE | PENDING
  eligibilityReference String? // reference as recorded by staff; never synthesised
  verifiedById        String?  @db.Uuid
  verifiedAt          DateTime?
  active              Boolean  @default(true)
  supersededReason    String?
  recordedById        String   @db.Uuid
  recordedAt          DateTime @default(now())
  // partial unique: one active coverage per visit
}
```

- Captured at check-in (`POST /api/visits`, new optional `coverage` object; CASH by default). Changes go through `PUT /api/visits/[id]/coverage`, which supersedes the active row and needs `billing.write` plus a reason. It is refused after a confirmed payment or a non-draft claim.
- Claims (`api/invoices/[id]/claims`) read the active coverage instead of taking a payer from the request. The current request field remains accepted for one release and is checked for consistency.
- **No eligibility or tariff is inferred.** SHA preflight stays as-is and adds "coverage is SHA and eligibility was verified by staff" as an informational check, not a blocker, until D4 says otherwise.

### 4.3 Allergies (patient safety; P0)

- `POST /api/patients/[id]/allergies` and `PATCH /api/patients/[id]/allergies/[allergyId]` (inactivate with a reason or correct; never hard delete). Add the columns `category` (DRUG/FOOD/ENVIRONMENT/OTHER), `verification` (UNCONFIRMED/CONFIRMED/REFUTED), `recordedById`, `recordedAt`, `inactivatedById`, `inactivatedAt` and `inactivationReason`. Existing rows stay readable with nulls.
- An explicit **"No known allergies"** assertion lives on the patient record with author and time, separate from "not asked".
- Permissions: `triage.write` or `encounter.write` to add. `encounter.write` to inactivate or refute. Audit `ALLERGY_RECORDED` / `ALLERGY_UPDATED`.
- Medication safety must read the new data. Add a test proving that a prescription matching a recorded drug allergy produces the existing ALLERGY finding.

### 4.4 Structured history, ROS and examination

- Keep the free-text fields for compatibility. Add a versioned JSON section on the encounter (`Encounter.clinicalSections Json?` with `sectionsVersion`) holding `surgicalHistory`, `familyHistory`, `socialHistory` (tobacco/alcohol as coded options plus text), `obstetricGynaeSummary` (only when sex at birth is female and age ≥ 10; optional), `ros` (system → {status: NOT_ASKED | NEGATIVE | POSITIVE, details}) and `exam` (system → {status: NOT_EXAMINED | NORMAL | ABNORMAL, findings}).
- Validation is in zod, server-side, and the same revision/optimistic-concurrency rules apply as for `SAVE_NOTES`. Existing serialised strings are rendered read-only for old encounters. **No back-conversion** of historical text.
- The visible clinical wording is drafted by Claude, approved by the D8 clinician, then implemented.

### 4.5 Internal referral within a visit

- New consultation action `REFER_INTERNAL { targetClinicCode, reason }`. It is allowed only to an **active** `ClinicService` other than the current encounter's clinic. It creates (or reuses) a DRAFT encounter for the target clinic, creates a queue entry for that clinic's consultation queue and writes an audit event. It adds no new visit and no new consultation fee.
- In Phase 1 the only active target that exists may be none (OPD → OPD is refused). The mechanism is therefore tested against a **test-only clinic seeded in the E2E fixture**, never in production seed data.
- External referrals keep using the existing `Referral` model.

### 4.6 Follow-up and OPD register

- On `SIGN`, a plan `followUpDate` creates **one** `Appointment` (clinic = the encounter's clinic code, idempotent on (encounterId)), or links to an existing scheduled appointment on that date. `api/follow-ups` reads Appointments. The old JSON-derived rows remain visible through a compatibility read until they age out.
- `GET /api/reports/opd-register?from&to[&clinicCode]&format=json|csv` returns a line list with one row per signed OPD encounter: date, visit number, patient number, age band, sex, residence (sub-county if captured), visit type, payer type, primary + other diagnoses (ICD-11 code + title), investigations, treatment summary (drug names only), disposition, follow-up date and clinician. It needs `reports.read`. The read is audited as a disclosure, CSV export is a separate audit action, and the patient name is **excluded by default**.
- `visitSequence`: whether the visit is first-ever at the facility, or first in the calendar year. This is a computed column named neutrally until D5 defines "new/revisit". **No MOH column labels until D5 is approved.**

### 4.7 Permissions

- Enforce `order.write` on `SUBMIT_INVESTIGATIONS` and `RECORD_PROCEDURE`, in addition to `encounter.write`. Check first that every role that today holds `encounter.write` and orders tests also holds `order.write` in `bootstrap.mjs` and the release role scripts. Otherwise this is a regression.
- New permissions: `coverage.write` (or reuse `billing.write`, decided in review) and `reports.opd_register`. Seed them through a release-role script, following the existing `scripts/release-*-permissions.mjs` pattern.

---

## 5. Proposed file touch list (for Codex; one owner per file)

| Area | Files |
|---|---|
| Schema | `platform/prisma/schema.prisma`; new migrations `2026121xxxxxxx_clinic_services`, `_visit_coverage`, `_allergy_lifecycle`, `_encounter_clinic_sections`. Additive only. Backfill in SQL. Rollback notes in each migration folder (`ROLLBACK.md`). |
| Domain libs | new `src/lib/clinic-services.ts`, `src/lib/visit-coverage.ts`, `src/lib/allergies.ts`, `src/lib/opd-register.ts`; edit `src/lib/consultation.ts`, `src/lib/follow-ups.ts`, `src/lib/medication-safety.ts` (read path only), `src/lib/visit-handoff.ts` |
| Routes | edit `api/visits/route.ts`, `api/visits/[id]/consultation/route.ts`, `api/invoices/[id]/claims/route.ts`, `api/follow-ups/route.ts`; new `api/visits/[id]/coverage/route.ts`, `api/patients/[id]/allergies/route.ts` (+`[allergyId]`), `api/reports/opd-register/route.ts`, `api/clinic-services/route.ts` (read) |
| UI | `ConsultationWorkstation.tsx` (sections; allergy panel; internal referral), the check-in form in `ClinicalApp.tsx` (payer), `BillingWorkstation.tsx` (coverage display/change), `ReportingWorkstation.tsx` (register). Keep forms keyboard-operable and labelled, and usable at 360 px. |
| Scripts / tests | `scripts/bootstrap.mjs`, a new `scripts/release-opd-phase1-permissions.mjs`, `scripts/e2e-outpatient.mjs`, `scripts/verify-migrations.mjs` (new constraints), a new `e2e/opd-phase1.spec.ts`, plus colocated `*.test.ts` |

`ConsultationWorkstation.tsx` (about 2,200 lines) is the conflict hotspot. Extract new sections into new components (`OpdHistorySections.tsx`, `AllergyPanel.tsx`) instead of growing it.

---

## 6. Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Building on `main` instead of the deployed branch causes massive conflicts or a regression of v1.8.0 | High | D1 first. |
| Relaxing "any signed encounter blocks the visit" re-opens signed notes or lets fees be duplicated | High | Per-encounter lock. DB partial unique index. Negative tests: edit a signed encounter → 409; second consultation fee → none. |
| Backfill of `clinicCode` misses legacy free-text values | Medium | Migration verifier asserts zero unmapped non-null `Visit.clinic`. Unknown values map to `LEGACY_OTHER` (inactive), never NULL silently. |
| Allergy data entered but not consulted by prescribing | High (safety) | Integration test through `SAVE_PRESCRIPTION`. |
| Payer change after payment corrupts the claim/invoice | High | Refuse after the first confirmed payment or non-draft claim. Tests for both. |
| Register leaks identifiable data | Medium | Names excluded by default; `reports.*` permission; disclosure audit; CSV export audited. |
| Inventing MOH/SHA definitions | High (compliance) | D5/D6 gates; neutral column names until approved. |
| Next.js advisories | Medium | D7 upgrade PR first. |
| Specialty templates regress | Medium | Existing tests stay green. No edits to `care-service-points.ts` content. |

---

## 7. Acceptance criteria (Gate 1)

Each must be shown by an automated test named in HANDOFF, unless marked (manual).

**Integration and regression**
1. All existing checks pass on the Phase 1 branch: `lint`, `npm test`, `test:migrations`, `vercel-build`, `test:e2e`, `test:browser` (CI green). No existing test is deleted or weakened without a written reason in HANDOFF.
2. All migrations are additive. Each has a `ROLLBACK.md` describing reversal and data impact. `test:migrations` asserts the backfill (no unmapped clinic values; existing visits readable).
3. Historical encounters (serialised ROS/exam strings, plan JSON follow-ups) still render read-only in the consultation view and the visit summary.

**Clinical workflow (E2E, synthetic data only)**
4. A synthetic adult patient flows through register → check in with payer SHA (eligibility recorded as VERIFIED_BY_STAFF with a reference) → triage → complaints/HPI → structured history incl. a new drug allergy → ROS/exam → provisional diagnosis → lab order → result → final diagnosis → prescription → procedure → sign with follow-up → dispense → payment → discharge. A second synthetic patient pays CASH.
5. Prescribing a drug matching the recorded allergy yields the ALLERGY safety finding, and the prescription needs the existing override path.
6. "No known allergies" and "not asked" are distinguishable in the API and the UI.
7. Signing with a follow-up date creates exactly one Appointment. Re-signing or replaying the request creates no second appointment.
8. Internal referral to the test-only clinic creates a second encounter on the **same** visit with **no** new visit and **no** additional consultation invoice line. The first encounter stays signed and immutable.
9. The OPD register returns exactly the signed OPD encounters in range, excludes cancelled visits, excludes names by default, and its CSV matches the JSON.

**Data integrity and billing**
10. One active coverage per visit (DB-enforced). A coverage change after a confirmed payment → 409. The claim payer is taken from the coverage.
11. One consultation fee per visit, regardless of the number of clinic encounters.
12. Every new write records author, timestamp, facility (direct or via relation) and status, and emits a hash-chained audit event with no clinical free text.

**Security (negative tests)**
13. Each new route rejects unauthenticated requests (401), MFA-pending sessions, users lacking the permission (403), and cross-facility IDs (404, with no existence leak).
14. `SUBMIT_INVESTIGATIONS` without `order.write` → 403. Roles that legitimately order keep the ability (positive test per role).
15. Register reads and exports appear in the audit chain. `verifyAuditChain` passes after the E2E run.

**Usability (manual plus automated where possible)**
16. Forms have programmatic labels and keyboard order, and errors are announced. The Playwright spec checks for labels and a 360 px viewport with no horizontal scroll on the consultation sections. (manual) A clinician walk-through with the D8 owner is recorded in HANDOFF.

Not in Gate 1 (record as known limitations): inpatient/ward, ANC/PNC/CWC/FP/NCD clinical content, MOH-labelled exports, SHA live submission, phonetic duplicate search, offline mode.

---

## 8. Sequenced OPD backlog (Codex implements; Claude reviews each PR)

| # | Item | Depends on | Size |
|---|---|---|---|
| 0 | Human: D1–D8. Promote the baseline. Branch `codex/opd-phase1` from it. | — | — |
| 1 | Next.js patch upgrade (D7). Full CI. **Done (d5e17ad)** | 0 | S |
| 2 | **Allergy lifecycle** (schema, API, UI panel in triage and consultation, NKA assertion, medication-safety integration test) | 0 | M |
| 3 | `ClinicService` table + backfill + explicit tariff mapping. Check-in uses `clinicCode`. No behaviour change for users. **Done (§12, branch `claude/clinic-registry`)** | 0 | M |
| 4 | `VisitCoverage` at check-in + change endpoint + claim reads coverage. **Done (§9), built ahead of item 3 at the owner's request** | — | M |
| 5 | Encounter `clinicCode`/`kind` + per-encounter signing lock + partial unique index + negative tests | 3 | M |
| 6 | Structured history/ROS/exam sections (after D8 approves the wording); read-only legacy rendering | 5 | L |
| 7 | Sign → Appointment (idempotent); follow-ups read Appointments | 5 | S |
| 8 | Internal referral action (test-only clinic in fixture) | 5 | M |
| 9 | Enforce `order.write`; release-role script | 2–8 | S |
| 10 | OPD register API + CSV + Reporting UI (neutral labels) | 4, 5 | M |
| 10b | OPD dashboard: queues, waiting times, pending investigations, referrals, outstanding tasks (MWEIN_HMIS §3) | 5, 8 | M |
| 11 | Extend `e2e-outpatient.mjs` + new Playwright spec covering §7; update HANDOFF with exact commands and results | all | M |
| 12 | Claude independent review → defects by severity → Codex fixes → human Gate 1 approval | 11 | — |

Items 2 and 3 are independent and may run in parallel worktrees. Items 4–8 touch `api/visits/**` and `ConsultationWorkstation.tsx`, so they are **sequential with a single owner**.

### Review classification (used for Codex PRs)
- **Blocker:** patient-safety error, data loss/corruption, authorization bypass, duplicate billing, a failing required check, or a destructive migration.
- **Major:** an acceptance criterion unmet, missing audit, a missing negative test, or a regression in an existing workflow.
- **Minor:** usability or accessibility defects with a workaround, or naming/consistency issues.
- **Nit:** style.
Approval requires zero Blocker/Major items and CI green on the PR head SHA.

---

## 9. Implemented: payer slice (SHA main cover, co-pay, cash, other insurers)

Branch `claude/payer-coverage`. Commits: f16b3f9 (schema and API), d5e17ad (Next 16.4.6), 4974554 (UI and E2E). The DHA compliance step for this slice is recorded in `docs/DHA_COMPLIANCE_MATRIX.md` I-1.

**Payment arrangements**
- **Cash:** the visit has no active cover, and the patient owes the full invoice.
- **SHA:** the main cover, using a seeded payer for each facility. The fund is PHF, SHIF, ECCIF or POMSF, from the draft SHA contract. The member number must match the patient's SHA identifier.
- **Private insurers and employer schemes:** registered by a finance manager.

**Billing rules**
- Before payment or claim, each invoice line on a covered visit gets a payer/patient split.
- A patient contribution of type SCHEME_COPAY or ABOVE_BENEFIT_LIMIT is allowed only when an approved contract rule with an evidence reference exists.
- NOT_COVERED and PATIENT_ELECTED apply to a whole line and need a note.
- Payments are capped at the patient's share.
- The claim payer amount is line total minus patient share.
- A claimed line is locked by a DB trigger.
- The payer can be changed (or the visit set to cash) only with a reason, and only before any payment or claim.

**Not built:** live SHA eligibility or claim submission, which remains preparation only; WAIVER; tariffs or benefit limits per scheme.

## 10. Reconciliation with MWEIN_HMIS.docx (owner's master requirements, received 2026-12-06)

The owner's document defines 8 phases: audit, OPD, ANC, PNC+CWC, FP, NCD, reporting and appointments, billing and interoperability, then security and readiness. This plan covers Phase 0 and Phase 1. Its Phase 1 backlog (§8) matches the document's OPD scope with the following additions and differences:

| MWEIN_HMIS requirement | Position in this plan | Action |
|---|---|---|
| Payment categories "Cash, SHA PHC, SHA POMF, other contracted insurers" (§3, §13) | Done (§9). "PHC" is mapped to SHA fund `PHF` (Primary Healthcare Fund) and "POMF" to `POMSF`. | Owner to confirm the fund-name mapping |
| Clinic registry with code, department, schedule, workers, templates, appointment types, registers, permissions, billing config and reporting categories (§4) | §4.1 covers code, parent, tariff and active. Schedule, assigned workers, templates and appointment types are not yet in the contract. | Extend §4.1 when item 3 starts. Keep it additive. |
| OPD: "24 hours, all ages, new and follow-up" (§3) | New/revisit definition awaits D5 | Owner to confirm the "new vs follow-up" definition |
| Triage: pain score, urgency classification, emergency alerts (§3) | The existing triage workstation has vitals and urgency. Pain score and the full list are to be verified against the baseline. | Audit item for backlog 6 |
| Differential diagnoses; definitive diagnosis (§3) | The baseline has provisional/final ICD-11 | Verify during backlog 6 |
| Disposition: admission, emergency transfer, external referral (§3) | The baseline has disposition; internal referral is backlog 8 | Verify the remaining dispositions in backlog 8 |
| OPD dashboard: waiting times, pending investigations, referrals, outstanding tasks (§3) | Not a separate backlog item | **Add backlog 10b: OPD dashboard** |
| MFA support, encryption, backup and recovery (§16) | Tracked in `platform/DHA_CERTIFICATION_READINESS.md`. MFA was paused by owner instruction (register, 22 Sep). | Owner to say whether MFA resumes in Phase 1 or Phase 8 |
| Branding "Mwein Medical Services, Exceptional care close to you" (§14) | Existing website and app branding | Verify only |
| Documentation set (§19) | `docs/BUILD_PLAN.md` = MASTER_BUILD_PLAN; `docs/HANDOFF.md` = DEVELOPMENT_PROGRESS and TEST_RESULTS; `docs/DHA_COMPLIANCE_MATRIX.md` = certification readiness for each increment. CLINICAL_WORKFLOWS, DATABASE_ARCHITECTURE, KNOWN_ISSUES, CHANGELOG and PRODUCTION_READINESS will be created as their phases produce content, rather than as empty files. | — |
| "Work independently; escalate clinical safety, destructive DB changes, significant architecture, uncertain regulation, production" (§20) | Consistent with AGENTS.md | D3 (multi-clinic encounters) is the one significant architecture change awaiting the owner |

Phases 2–8 (ANC, PNC/CWC, FP, NCD, reporting, interoperability, readiness) start only after Gate 1 acceptance (§7). They follow the same rule: no schedules, reporting definitions or benefit rules are activated without a verified current source and clinical approval.

---

## 11. Reconciliation with the UX/UI brief (`Mwein_HMIS_Claude_UX_UI_Prompt.md`, received 2026-12-06)

The brief keeps the OPD-first order and adds owner rules. Slade360 is a workflow reference only: Mwein keeps its own interface, and nothing from Slade360 is copied or integrated.

| Brief requirement | Repository position | Backlog |
|---|---|---|
| One KES 500 consultation per eligible visit, unique in storage, stable across retries, transfers and payer changes | Done: the single-charge migration (`20261206130000_single_charge_per_service`) refuses a second consultation line per visit; the bootstrap tariff is KES 500. Native E2E `scripts/e2e-consultation-charge.mjs` (item 10c) proves one line across concurrent replayed and repeated check-ins, queue transfers (consultation → triage → consultation), and cash → SHA → cash, and that a direct second insert is refused in storage. | — |
| Family Planning walk-ins: no consultation by default; a clinician may add one KES 500 charge with an audited reason; IUCD insertion KES 1,500, IUCD removal KES 500, implant removal KES 500 | Charging rule done (§15): per-clinic consultation rule; FP walk-ins open with no fee; a clinician adds the one KES 500 fee with an audited reason; the owner's FP prices are catalogue entries. FP clinical content (method records, follow-up schedules) is not built. | Phase 4: FP clinical module, after clinical approval |
| Discounts optional, capped at 10% cumulative, server-side, audited, visible before posting | **Done** (item 10d, §13) | — |
| Today & Queues: department queues with acuity, wait, stage, next action; anonymized public display | **Done** (item 10b, §14) | — |
| Visit workspace with a pinned patient header and fixed sections | `encounter-workspace` exists for consultation | Review against the brief during item 6 |
| Cash and SHA share the facility tariff; SHA live calls gated until activation | Done: payer cover (§9) keeps tariff, cover and patient share separate; SHA submission is preparation-only | — |
| Catalogue: SKU/service records, KNC identifiers, pack vs unit pricing, import preview | Catalogue manager and data imports exist | Gap review in Phase 7 |
| WCAG 2.2 AA, 390 px and 1440 px | Calm-blue UI work; Playwright phone-width checks on new screens | Every increment |

## 12. Implemented: clinic registry (item 3)

- `ClinicService` table per facility (migration `20261207090000_clinic_registry`, rollback in its `ROLLBACK.md`). The seed covers OPD, ANC, PNC, CWC, FP, NCD, DM and HTN (DM and HTN under NCD), plus the clinics check-in already offered. CWC, FP and NCD are inactive with no check-in name.
- Check-in reads the registry: it uses the clinic's tariff code (the same code as before), records `Visit.clinicCode`, and refuses a closed clinic except for emergencies.
- `GET /api/clinics` (`visit.read`) and `PATCH /api/clinics/{code}` (`admin.catalog`, audited, reason required). Emergency cannot be closed. A clinic without a built module cannot be opened.
- Administration → Clinics tab. The check-in clinic list hides closed clinics.

## 13. Implemented: invoice discounts (item 10d)

- **Rule (owner, UX/UI brief):** optional, at most 10% cumulative of the invoice charges, server-side, precise money, actor, reason and amounts recorded, visible before posting.
- **Scope decision:** cash visits only. With payer cover the payer's rules decide the patient share, so discounts are refused there.
- **Storage:** `InvoiceDiscount` (migration `20261207120000_invoice_discounts`, ROLLBACK.md). Trigger locks the invoice and enforces the cap; details are immutable; one permanent reversal; no deletes.
- **API:** `POST /api/invoices/[id]/discounts` (`billing.write`, idempotent, Serializable with retry) and `POST /api/invoices/[id]/discounts/[discountId]/reverse` (`billing.reverse`, reason required).
- **Balances:** active discounts count like confirmed payments in every balance check (payments, payment reversal, lab and pharmacy prepayment, worklist, claims, completion, admin outstanding, billing and summary screens). Cash takings exclude them.
- **UI:** Billing shows a Discount panel for cash visits: limit left, balance now, discount, balance after, review then post; history with who, when, why and reversal.
- **Not yet:** a discount line in finance reports.

## 14. Implemented: Today & Queues (item 10b)

- **Scope:** MWEIN_HMIS §3 OPD dashboard plus the brief's queue list. No schema change; a read-only view.
- **API:** `GET /api/today` (`visit.read`), the Nairobi calendar day plus visits still open from earlier (24-hour facility), at most 300 rows, access-audited, identity and workflow state only.
- **Logic:** `src/lib/today-queues.ts`: state (waiting, being seen, done, cancelled), stage from open queue tasks, wait from the oldest waiting task, overdue using the existing thresholds, next action, department summary, anonymized tokens per clinic by arrival.
- **UI:** "Today & Queues" under Home. Summary tiles, department filter with waiting and longest wait, search, clinic and status filters, table that stacks on phones, Open to the user's own department screen, 30-second refresh with a stale notice, and a waiting-room display with tokens only.
- **Not yet:** wait-time trends over days (reporting phase); a kiosk-only login for the display (uses a signed-in staff session today).

## 15. Implemented: Family Planning consultation exception (Phase 4 charging rule)

- `ClinicService.consultationRule`: `AT_CHECK_IN` (every clinic until now) or `ON_CLINICIAN_REQUEST`. Migration `20261208090000_fp_consultation_rule` (rollback in its `ROLLBACK.md`) gives Family Planning its check-in name, tariff code `CONSULT-FAMILY PLANNING` and the clinician-request rule, and **opens it for check-in** (owner confirmed the prices and asked for it to open, 2026-12-06) wherever its consultation tariff is an active KES item. An administrator can close it in the clinic registry like any clinic.
- Check-in to a clinician-request clinic posts no consultation fee. `POST /api/visits/[id]/consultation-charge` (needs `encounter.write`) adds the clinic's one fee with a reason of 10–300 characters, audited as `CONSULTATION_CHARGE_ADDED`. Asking again, or two clinicians at once, returns the fee already on the visit; storage keeps one consultation fee per visit.
- Catalogue (owner's prices, KES): Family Planning consultation 500, IUCD insertion 1,500, IUCD removal 500, implant removal 500. Seeded once per facility; an existing code or price is never overwritten. The procedures are recorded through the existing procedure form.
- Clinicians see a "Consultation fee" panel on the Procedures step of FP visits. Clinical users see only the consultation fee line of the invoice.
- Not built: FP clinical content (method choice, follow-up schedules, MOH FP register). Those need verified MOH guidance and clinical approval.


## 16. Implemented: ANC pregnancy episodes and register (Phase 2, first slice)

- `PregnancyEpisode` and `AncContact` (migration `20261209090000_anc_pregnancy_episodes`, rollback in its `ROLLBACK.md`). One open pregnancy per patient (partial unique index). A closed episode cannot be changed or deleted, and contacts cannot be moved or deleted (database triggers).
- The first ANC assessment saved for a patient with no open pregnancy registers it from that assessment: LNMP, EDD, dating method, gravida and parity. Audit event `ANC_PREGNANCY_REGISTERED`. Re-saving the opening visit's assessment updates the registration; later visits never change it. Each later ANC visit is linked as a contact. Contact numbers come from arrival order, and cancelled visits are left out.
- If the open pregnancy is past its EDD and a different pregnancy is being assessed, the save is refused with a request to record the outcome first.
- The ANC assessment screen shows a banner with the pregnancy, the contact number, the EDD, gestation today and G/P.
- `GET /api/anc/register` (needs `clinical.summary.read`, and the read is audited) is the ANC register and pregnancy dashboard. Views:
  - open pregnancies;
  - high risk: the latest assessed contact was graded HIGH or EMERGENCY by the clinician;
  - missed next contact: the latest contact's follow-up date has passed;
  - past EDD, outcome needed;
  - closed in the last 12 months.
- `POST /api/anc/episodes/[id]` (needs `encounter.write`) closes a pregnancy with an outcome: delivered, pregnancy loss, transferred out, lost to follow-up, or opened in error. Delivered, loss and transfer need a date; lost-to-follow-up and opened-in-error need a note. Audit event `ANC_PREGNANCY_CLOSED`; the note is not written to the audit trail.
- **Not built, and why:**
  - **The ANC contact schedule** stays unconfigured. It needs the current Kenyan schedule verified and clinically approved (§12, §20). Until then, next-contact dates are the clinician's own follow-up dates.
  - **Appointment reminders** for ANC: the existing appointment module and consent-gated reminders apply.
  - **Ultrasound re-dating** with the original estimate retained.
  - ~~Linkage to delivery and PNC records~~: built in §17.
  - **The MOH ANC register export (MOH 405)** needs verified forms and KHIS mapping.
  - **Investigation and preventive-care tracking** beyond the existing assessment text fields.

## 17. Implemented: delivery record, newborn linkage and postnatal register (Phase 2, second slice)

- Migration `20261210090000_delivery_pnc_linkage` (additive; rollback in its `ROLLBACK.md`):
  - `PregnancyEpisode` gains mode of delivery, place of delivery, live births and stillbirths.
  - New tables `PregnancyNewborn` (a baby's own patient record linked to the delivery) and `PncContact` (a postnatal visit linked to the delivery).
- **Delivery details.** Closing a pregnancy as delivered now needs:
  - the mode: spontaneous vaginal, assisted vaginal, caesarean, or not known;
  - the place: this facility, another health facility, home, or before arrival;
  - live births and stillbirths (0–10 each, at least one birth).
  Other outcomes cannot carry delivery details. A database CHECK enforces the same rules.
- **Mother and baby keep separate records** (MWEIN_HMIS §6). `POST /api/anc/episodes/[id]/newborns` (needs `encounter.write`) links a baby's existing patient record to the delivery and records the `MOTHER_OF` relationship. The link is refused when:
  - the pregnancy is not delivered;
  - the baby is the mother;
  - the baby belongs to another facility;
  - the baby's date of birth is more than a day from the delivery date;
  - more babies would be linked than live births.
  A repeat link is answered as already linked. Links cannot be changed or deleted. Audit event `NEWBORN_LINKED_TO_DELIVERY`.
- **PNC contacts.** An MCH/PNC assessment whose review type is a mother, newborn, or mother-and-newborn postnatal review is linked to the latest delivery of that patient (as mother or as a linked baby). Audit event `PNC_CONTACT_LINKED`.
  - Each person's contacts are numbered separately, so mother and baby are documented and billed at their own visits.
  - Child-welfare reviews are not counted as postnatal contacts.
  - The database refuses a contact for a person who is not the mother or a linked baby.
- The MCH/PNC screen shows a delivery banner: date and day postpartum, mode, place, births, and the mother or linked babies. A new PNC assessment pre-fills the delivery date from it.
- **Postnatal register.** `GET /api/pnc/register` (needs `clinical.summary.read`; reads are audited as `PNC_REGISTER`) is the dedicated postnatal register (§6). It has two views:
  - deliveries in the last 12 months, with babies still to link, postnatal contacts and the next contact;
  - every postnatal attendance, including those whose delivery date was only recorded at the visit.
- **Not built, and why:**
  - **The PNC contact schedule.** It needs the current Kenyan schedule verified and clinically approved (§12, §20). Until then, next-contact dates are the clinician's own follow-up dates.
  - ~~Recording a delivery for a mother with no ANC record here~~: built in §19.
  - **The MOH postnatal register export and KHIS mapping** need verified forms and approved indicators.
  - **Immunization and child welfare (CWC)** with the KEPI schedule.
  - **Labour and delivery (maternity) documentation** itself.

## 18. Implemented: simpler specialty clinics screen (owner request)

- The owner asked to replace the specialty clinic card format and chose the "tabs across the top" layout from two mock-ups (2026-12-06).
- The coloured cards, icons and long descriptions are gone. The screen is now "Specialty clinics":
  - one row of clinic tabs, each showing how many patients have an open visit there (Referral shows its waiting referrals);
  - a plain table of those patients (patient, visit, arrival time, priority) with an Open button on each row;
  - a search box;
  - a one-line summary for today.
  On a phone the tabs wrap and each table row becomes a stacked card.
- Layout only: no clinic, record, register, permission or API changed. The assessment screen opened from a row is unchanged.

## 19. Implemented: recording a delivery for a mother with no ANC pregnancy here

- A mother who delivered elsewhere, or never attended ANC here, can now have her delivery recorded from her own MCH/PNC visit. The delivery banner offers **Record the delivery**, which asks for:
  - the delivery date;
  - mode and place of delivery;
  - live births and stillbirths.
  It uses the same delivery fields as the ANC register, through a shared `DeliveryFields` component.
- Migration `20261211090000_delivery_without_anc` (additive; rollback in `ROLLBACK.md`, destructive once records exist).
  - The delivery is stored as a `PregnancyEpisode` with `source = 'DELIVERY_RECORD'`, created closed as DELIVERED, so it is final.
  - It has no EDD, LMP, gravida or parity. A database CHECK keeps ANC episodes fully dated and delivery records undated.
  - The database allows one delivery per mother per date, however it was recorded. ANC contacts cannot join a delivery record (trigger).
- After recording, the existing linkage applies: her postnatal reviews become numbered contacts, her baby is linked from the Postnatal register, and the register marks the row "Recorded at a postnatal visit (no ANC here)". The ANC register does not list these records.
- `POST /api/pnc/deliveries` (needs `encounter.write`; audit event `DELIVERY_RECORDED_WITHOUT_ANC`). It refuses:
  - visits outside MCH/PNC, and closed visits;
  - male patients, and patients linked as a baby;
  - a mother with an open ANC pregnancy here, whose outcome is recorded in the ANC register instead;
  - future dates, and dates more than 365 days ago (the register's window);
  - a second record for the same date.
- **Not built:** gravida and parity for these mothers (not asked, so no history is implied); the MOH postnatal register export; CWC/immunization.

## 20. Implemented: care schedules (ANC contacts, postnatal contacts, immunization), as editable drafts

- **Owner instruction (2026-12-18):** do not wait for approved schedules. "Make it as it should appear, we will sort it ourselves."
  - So each schedule ships as a standard **draft**, laid out as it normally appears, with a source note.
  - Nothing uses a schedule until a clinical-safety administrator (`admin.clinical_safety`, e.g. the medical director) switches it on and records who checked it and against which guidance.
  - The AGENTS.md rule ("verified against current Kenyan guidance before activation") is kept with the facility.
- **Administration → Care schedules**, three tabs: ANC contacts · Postnatal contacts · Immunization.
  - **Start a draft from the standard layout**, then edit rows: name; due day; window from/until; for vaccines, code, vaccine, dose, route, site and optional.
  - Rows can be added, removed and reordered.
  - **Save draft**, then **Switch on…**, which asks for an approval note and a confirmation.
  - A switched-on version is frozen. **Make a new draft from version N** starts the next version. Switching a new version on retires the old one in the same transaction.
- **Standard drafts** (`src/lib/care-schedules.ts`, `STANDARD_DRAFTS`):
  - ANC: eight contacts at ≤12, 20, 26, 30, 34, 36, 38 and 40 weeks (WHO 2016 model as used in Kenya).
  - Postnatal: within 48 hours, 1–2 weeks, 4–6 weeks, 4–6 months.
  - Immunization: the KEPI childhood schedule, from BCG/OPV0 at birth through Measles-Rubella 2 at 18 months, with vitamin A every 6 months to 54 months.
    - Malaria vaccine and yellow fever are marked optional (county-specific).
    - The source note asks the team to add a hepatitis B birth dose or HPV if current guidance includes them.
  - Every row must be checked by the facility before switching on.
- Migration `20261218090000_care_schedules`: additive; rollback in `ROLLBACK.md`.
  - Tables `CareSchedule` (versioned per facility and kind) and `CareScheduleItem`.
  - The database enforces:
    - a schedule is inserted only as a draft;
    - one switched-on schedule per facility and kind;
    - switching on needs an approver, a time and a note of at least 10 characters;
    - status moves only DRAFT → ACTIVE → RETIRED;
    - active and retired versions and their rows are frozen;
    - only immunization rows name a vaccine dose, each dose at most once per schedule.
- **APIs** (all need `admin.clinical_safety`; each write is audited in the same serializable transaction):

  | Route | Audit event |
  |---|---|
  | `GET/POST /api/care-schedules` | `CARE_SCHEDULE_DRAFTED` (POST) |
  | `PUT /api/care-schedules/[id]` | `CARE_SCHEDULE_DRAFT_UPDATED` |
  | `POST /api/care-schedules/[id]/activate` | `CARE_SCHEDULE_ACTIVATED`, with the approval note as its reason |
  | `POST /api/care-schedules/[id]/copy` | `CARE_SCHEDULE_DRAFTED` |

- **Registers:** once a schedule is switched on, the ANC and Postnatal registers show a "Scheduled:" line with the next scheduled contact and its date.
  - A contact inside or after a window covers it.
  - A missed contact is skipped once the next window opens.
  - It shows "window passed" when the window has ended.
  - The clinician's follow-up date is still shown as before. Without a switched-on schedule, the registers say the schedule is not switched on yet.
- **Not built here:** the immunization record and the Child Welfare clinic (next increment, §21); reminders; MOH reports.


## 21. Implemented: Child Welfare and Immunization clinic (MWEIN_HMIS §7)

- **Owner answers (2026-12-18):**
  - The clinic charges a **fixed consultation fee at check-in**. No price was given, so none is invented.
    - The migration names the clinic "Child Welfare" with tariff code `CONSULT-CWC` and leaves it **closed**.
    - An administrator creates `CONSULT-CWC` in Services & pricing, then opens the clinic in Administration → Clinics. The existing registry check refuses to open it until that price exists.
  - Vaccines record **the batch only**. There is no stock deduction.
- **Child welfare visit** (Specialty clinics → Child welfare, template `KE-CWC-2026.1`): caregiver, child's wellbeing, danger signs, feeding, growth and development review, vitamin A and deworming, education, care plan. Below the form, `ChildWelfarePanel.tsx` shows:
  - the child's immunization schedule (once the immunization schedule from §20 is switched on), with Given, Due, Overdue, Upcoming and Optional for each dose;
  - **Give dose**: today's date, batch and expiry required, route and site prefilled from the schedule;
  - **From booklet / Add from child health booklet**: doses given earlier or elsewhere, dated between birth and today;
  - **Entered in error**, with a reason; the entry stays, struck through;
  - **Growth**: weight, length or height, MUAC and head circumference, one set per visit (saving again updates it), with the last 6 measurements. No z-scores: WHO growth tables are not loaded.
  - Without a switched-on schedule, doses can still be recorded and the panel says no due dates are shown.
- **Child welfare register** (menu, `clinical.summary.read`): children under 5 seen at Child Welfare in the last 24 months, with age, mother (linked delivery or mother-of relationship), last visit, doses given, last weight, overdue and due doses, and the next dose. Views: All · Overdue · Due this week.
- Migration `20261218120000_cwc_immunization`: additive; rollback in `ROLLBACK.md`.
  - `ImmunizationDose`: a dose given here needs a visit, a batch and an unexpired batch; one valid dose per child, vaccine and dose number; no delete; the only change allowed is marking it entered in error once, with a reason; the visit must be the child's own at this facility; never before the date of birth.
  - `GrowthMeasurement`: one per visit; at least one value; plausible ranges; no delete; the visit must be the child's own.
- **APIs:**

  | Route | Permission | Audit |
  |---|---|---|
  | `POST /api/immunizations` | `encounter.write` | `IMMUNIZATION_DOSE_RECORDED` |
  | `POST /api/immunizations/[id]/entered-in-error` | `encounter.write` | `IMMUNIZATION_DOSE_ENTERED_IN_ERROR` |
  | `PUT /api/visits/[id]/growth` | `encounter.write` | `GROWTH_MEASUREMENT_RECORDED` / `_UPDATED` |
  | `GET /api/patients/[id]/immunizations` | `clinical.summary.read` | disclosure `IMMUNIZATION_RECORD` |
  | `GET /api/cwc/register` | `clinical.summary.read` | disclosure `CWC_REGISTER` |

  Doses and growth are recorded only on an open Child Welfare or MCH/PNC visit.
- **Not built:** WHO growth z-scores and charts; vaccine stock deduction; MOH 710 / 510 immunization reports (need verified forms, D5); reminders to caregivers; defaulter tracing. County-specific vaccines stay optional in the draft. Nurses do not hold `encounter.write` in the seeded roles, so only clinicians record doses until the facility decides who may.

## 22. Implemented: MOH 405 ANC register and postnatal register exports (MWEIN_HMIS §12)

- **Owner answers (2026-12-18):**
  - The official MOH 405 and postnatal register column lists could not be verified: the web search found no column list, and the KenyaEMR job aids on kenyahmis.org are not reachable from this environment. The owner chose a **draft layout**, as with the care schedules: build the register as it normally appears, and the facility checks it against its printed registers and verifies it.
  - Add the missing ANC fields as structured fields.
  - Export to **Excel**.
- **ANC visit form `KE-ANC-2026.5`** (Investigations and prevention), all optional:
  - HIV test this visit; syphilis test this visit; haemoglobin (g/dL, 2–25); IPTp-SP given this visit; Td/TT given this visit; IFAS given; LLIN given.
  - The dropdown values must be one of the listed options (`strictOptions`, checked on the server too) because they feed the register. Older ANC records keep their version and stay valid.
  - No clinical alert thresholds were added.
- **Reports → Register exports** (`RegisterExportsPanel.tsx`), tabs ANC register (MOH 405) · Postnatal register:
  - **Download Excel** for a period of up to 366 days: one row per ANC contact or postnatal review, at most 5,000 rows, in facility days.
  - **Column layout:** start a draft from the standard layout. Each column is a recorded field plus an editable heading; columns can be added, removed and reordered. Then **Verify against the printed register…**, with a note of who compared it with which register and version, and a confirmation.
  - Until a layout is verified, every file is named `…-DRAFT-LAYOUT.xlsx` and its second line reads "DRAFT LAYOUT – NOT FOR SUBMISSION". A verified file names the verifier, the date and the note.
- **Who can do what:**

  | Action | Permission |
  |---|---|
  | Download | `reports.clinical` **and** `clinical.summary.read` (patient-level data, including HIV results). The facility administrator can prepare layouts but cannot download. |
  | Prepare a layout | `reports.prepare` |
  | Verify a layout | `reports.review` |

- **What the export contains:** columns name only fields the system records (`REGISTER_SOURCES`). Values are what was recorded at the visit: patient details, latest measured vitals of the visit, the ANC or PNC assessment, and the delivery. Visit numbers are the 1st, 2nd, … contact of that pregnancy (or of that person after that delivery) at this facility. **No indicators or totals are computed.**
- **Migration `20261219090000_register_layouts`:** additive; rollback in `ROLLBACK.md`. The `RegisterLayout` table enforces:
  - inserted as a draft;
  - one verified layout per register;
  - verifying needs a reviewer, a time and a note of at least 10 characters;
  - forward-only status;
  - verified and retired versions are frozen;
  - only drafts can be deleted;
  - columns are a non-empty list.
- **APIs:**

  | Route | Audit |
  |---|---|
  | `GET/POST /api/register-layouts` | `REGISTER_LAYOUT_DRAFTED` |
  | `PUT /api/register-layouts/[id]` | `REGISTER_LAYOUT_DRAFT_UPDATED` |
  | `POST /api/register-layouts/[id]/verify` | `REGISTER_LAYOUT_VERIFIED` (the note is the reason) |
  | `POST /api/register-layouts/[id]/copy` | `REGISTER_LAYOUT_DRAFTED` |
  | `GET /api/reports/registers/[kind]?from&to` | disclosure `ANC_REGISTER_EXPORT` / `PNC_REGISTER_EXPORT`, fingerprinting every exported record, the period, the layout version and the columns |

- **Not built:**
  - KHIS / MOH 711 aggregate indicators: these need the verified definitions (D5).
  - PDF export.
  - Columns the register has but the system does not record, such as MUAC, blood group and Rhesus, urinalysis, partner testing, referral details and the register's own serial numbers. These columns are left out, not shown blank.
  - Child welfare (MOH 510) and immunization (MOH 710) registers.

## 23. Monthly MOH summary forms: shared engine and MOH 717 (I-15)

**Why:** the owner pointed out that MOH 711 sums up more than ANC, sent a photo of the facility's completed MOH 711, and supplied the MOH 717 Workload Summary (Revised April 2019) PDF, asking to "include this in reports". Owner decisions:
- boxes the EMR can count are filled in; the rest are typed in; a different person approves;
- family planning (MOH 711 D) is typed in until FP method recording is built;
- weight-for-age and height-for-age classes are typed in (no WHO growth tables);
- the output is Excel laid out like the form.

This increment builds the shared engine and MOH 717. MOH 711 follows as I-16 on the same engine.

- **Forms as data (`src/lib/summary-forms.ts`, `src/lib/forms/moh717.ts`):**
  - Structure: sections → tables → rows → cells.
  - Row codes and labels are copied from the printed form, including its own repeated codes ("A.1.5", "A.3.8").
  - Each cell is one of:
    - typed in;
    - counted from the EMR by a named rule, with a plain-English "how counted" text shown beside it;
    - a total;
    - shaded, as on the paper form.
  - Values: whole numbers, `NS` (no service) or `NR` (not recorded). The form says "leave no blanks", so review needs every box filled.
  - Totals treat NS and NR as zero.
  - The printed A.6 formula names A.3.7. The total uses A.3.8 (total special clinics) and says so on screen and in the file.
- **Data entered once, reused:**
  - Ages come from the date of birth recorded at registration, on the day of the visit; the estimate is used only when no date of birth exists.
  - Visits, deliveries, registrations and payments are counted from what each service already recorded. Nothing is asked again.
  - The county, sub-county and KMHFL code carry over from the facility's last report.
- **MOH 717 counts (proposed rules, checked by the facility):**

  | Rows | Counted from |
  |---|---|
  | A.1, A.2, A.3, A.4 | Visits by registry clinic. New = the patient's first visit to that service this calendar year. |
  | B.2 maternity | Delivery records |
  | F.1 | New registrations |
  | G.1 | Confirmed payments |

  Laboratory, imaging and dispensed-prescription totals are shown as hints for C and D. Everything else is typed in.
- **Migration `20261220090000_summary_reports`** (additive; ROLLBACK.md). Table `SummaryReport`, one revision chain per facility, form and month. Database guards:
  - inserted as a draft;
  - status moves DRAFT → IN_REVIEW → DRAFT or APPROVED only;
  - a report waiting for review cannot be edited;
  - approval needs a reviewer who did not prepare the report, a time and a note;
  - approved revisions are frozen;
  - a correction must follow the approved revision with a reason of at least 10 characters;
  - nothing is deleted.
- **APIs:**

  | Route | What it does | Permission | Audit |
  |---|---|---|---|
  | `GET /api/summary-reports?form&month` | List | `reports.prepare` or `reports.review` | — |
  | `POST /api/summary-reports` | Start a report | `reports.prepare` | `SUMMARY_REPORT_DRAFTED` |
  | `PATCH /api/summary-reports/[id]` | SAVE, RECOUNT, REQUEST_REVIEW, CORRECT | `reports.prepare` | `SUMMARY_REPORT_<action>` |
  | `PATCH /api/summary-reports/[id]` | RETURN, APPROVE | `reports.review` | `SUMMARY_REPORT_<action>` |
  | `GET /api/summary-reports/[id]/export` | Excel download | `reports.clinical` | Disclosure `SUMMARY_REPORT_EXPORT` |

  Stored figures are fingerprinted and checked on every change and download.
- **Reports → Monthly MOH forms** (`SummaryReportsPanel.tsx`):
  - form tabs and a month picker;
  - collapsible sections;
  - counted boxes in blue with the EMR figure beside them;
  - a "No service (NS)" button per table;
  - changed counts must be explained;
  - blank and invalid boxes are counted;
  - save, count again, send for review, approve or return, correct, and download.

  On a phone, the grids scroll inside their own box.
- **Not built:**
  - MOH 711 (next increment);
  - PDF;
  - KHIS submission;
  - inpatient, theatre, mortuary and dental data (typed in).

## 24. MOH 711 Integrated Programme Summary Report on the same engine (I-16)

**Why:** the owner said MOH 711 "sums up more than ANC" and sent a photo of the facility's completed November 2026 copy. The owner chose: counted boxes filled from the EMR and the rest typed in; FP typed in until FP method recording exists; growth classes typed in; Excel like the form. The photo, its figures and names are not stored in the repository.

- **Definition (`src/lib/forms/moh711.ts`, version `MOH711-facility-copy-2026-11`):** sections A–M as printed on the facility's copy:
  - A ANC/PMTCT;
  - B maternity (deliveries, complications alive/dead, newborns);
  - C SGBV by age band;
  - D family planning (pills, injectables, condoms, natural FP, implants and IUCDs, removals; shaded boxes as printed);
  - E post-abortal care;
  - F CHANIS (by sex) and disability;
  - G cervical cancer screening;
  - H PNC;
  - I–M rehabilitation, social work, physiotherapy, other and TB screening.
- **Transcribed from a photo, not an official template.** A "Wording to compare with your printed form" list is shown on screen. It names what could not be read clearly: C SGBV band split, C9 wording, F18–19 columns, J row numbers, rows after M2. The facility checks these before relying on the form.
- **Counted from what each service already recorded (no second entry):**

  | Rows | Counted from |
  |---|---|
  | A1/A2 new and re-visit | ANC forms on visits linked to a pregnancy episode. New = first contact of that pregnancy here. |
  | A3–A5, A6, A11–A13, A20 | ANC form fields: IPTp-SP dose, haemoglobin < 11, LLIN, syphilis test, IFAS. |
  | A7, A15–A17 | First contact only: gestation ≤ 12 weeks; age 10–14 / 15–19 / 20–24 from the registration date of birth on the visit day. |
  | A8, A9 | 4th and 8th contacts of the pregnancy. |
  | B1, B2, B4, B6 | Delivery records at this facility (mode, live births). |
  | H1/H2 new and revisit | Postnatal reviews linked to a delivery. New = this person's first review after that delivery. |
  | H5/H6 timing | Days from the delivery date to the review: ≤ 2 days, 3–42 days, > 42 days; mother or baby from the linked delivery (the family link). |
  | F weighed / measured | One per child per month, in age bands from the date of birth (0–<6, 6–23, 24–59 months), by sex at birth. |
  | F MUAC | Latest MUAC per child aged 6–59 months: red < 11.5 cm, yellow < 12.5 cm, else green (WHO cut-offs; to be confirmed against MOH guidance). |
  | F new CWC | Children under 5 whose first ever CWC visit here was in the month. |

  Everything else is typed in. The rules are proposals shown beside each box, and a changed count needs a reason.
- **Heading entered once:** county, sub-county and KMHFL code now carry over from the facility's latest report of any form (MOH 717 or MOH 711).
- **No schema change.** It uses the `SummaryReport` table, routes, approval flow and Excel export from §23.
