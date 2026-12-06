# Mwein HMIS — Shared Agent Contract

## Mission
Extend the existing Mwein HMIS for Mwein Medical Services, Kenya. Build General OPD first, then ANC, PNC, CWC/immunization, family planning, and NCD (DM/HTN). Do not integrate or configure SLADE360 as part of this task.

## Start here
Inspect repository, existing framework, schema, routes, authentication, patient/encounter, billing, tests and deployment. Preserve existing functionality. Do not assume Next.js/Prisma or replace the stack without approval. Report findings in docs/BUILD_PLAN.md and maintain docs/HANDOFF.md. Use synthetic test data only; never send real patient data, credentials or production dumps to agents. Do not deploy or run destructive migrations without explicit approval.

## Collaboration
Claude leads requirements, architecture, clinical UX and independent review; Codex leads implementation, migrations, integration and automated testing. Either may review the other's work. Use separate branches/worktrees for parallel tasks, small commits, and one owner per file/module at a time. Agree interface/schema contracts before parallel changes. Never merge unresolved conflicting changes. Record commit SHA, changes, tests, blockers and next task in docs/HANDOFF.md. Human approves production deployment and clinical rules. Neither agent should claim tests or reviews that did not occur.

## Architecture
One patient ID and longitudinal record; one visit may contain multiple clinic service encounters. Separate linked mother and infant records. Shared triage, orders, results, diagnoses, prescriptions, pharmacy, billing, appointments, referrals and reporting. Reuse existing domain entities. Introduce configurable clinic codes OPD, ANC, PNC, CWC, FP, NCD with DM and HTN as NCD pathways. Support combined DM/HTN review without duplicate visits or fees. OPD is default only for ordinary outpatient visits; allow direct specialized booking and internal referral. Preserve payer and benefit checks; do not infer SHA eligibility or tariffs. Record author, timestamps, facility and status. Enforce server-side authorization, audit trails, data minimization, secure logging, and transactional integrity. Clinical rules and reporting mappings must be verified against current Kenyan guidance before activation; do not invent codes or schedules.

## Delivery gates
1. OPD: registration/search, visit and payer, triage, complaints, HPI, history, ROS, examination, diagnoses, orders/results, treatment, procedures, disposition, follow-up, notes, billing integration and register. End-to-end synthetic patient test. No specialized clinic implementation until OPD gate is reviewed and approved.
2. ANC: pregnancy episode, obstetric history, LMP/EDD/GA, vitals, exam, fetal assessment, lab/ultrasound, preventive interventions, risk and follow-up; configurable validated schedules.
3. PNC/CWC: linked mother and baby with distinct records and encounters; maternal examination, breastfeeding, postpartum complications, newborn examination, growth and development, immunization history, vaccine lot/expiry/dose, due dates, referrals and follow-up. Support FP counselling and referral in same visit.
4. FP: reproductive history, pregnancy exclusion, medical eligibility, counselling, chosen method, procedure, consent where required, follow-up and adverse effects.
5. NCD: diagnoses, serial BP/glucose/HbA1c, medication adherence, risk, complications screening, individualized targets, follow-up and longitudinal trends; combined DM/HTN encounters.
6. Reporting: clinic registers, dashboards, defaulter lists and exports; validated MOH mappings and supported SHA workflow; no fabricated claims or reporting definitions.

## Definition of done per gate
Code integrates with existing app; reviewed migration and rollback strategy; unit/integration/E2E tests and negative authorization tests; no regression in existing workflow; accessible responsive forms; no duplicate records or billing; historical data remains readable; clinical validation and human approval before production. Record exact commands/results, known limitations and pending items. Stop at the current approved gate.

## Repository notes (added during the Phase 1 audit, 2026-12-06)
- Canonical application: `platform/` (Next.js 16, React 19, Prisma 6, PostgreSQL). The root `server.js`/`index.html` SQLite app is a legacy pilot; do not extend it.
- `platform/AGENTS.md` carries framework-specific rules (this Next.js version differs from training data; read `platform/node_modules/next/dist/docs/` before writing code). Both files apply.
- Development baseline is `codex/encounter-workspace` (v1.8.0), not `main`; see docs/BUILD_PLAN.md §1 until the human promotes it.
- Verification commands (from `platform/`): `npm ci`, `npm run db:generate`, `npm run lint`, `npm test`, `npm run test:migrations`, `npm run vercel-build`, `E2E_PRODUCTION=1 npm run test:e2e` (needs a prior build), `npm run test:browser`. CI runs the same sequence (`.github/workflows/ci.yml`).
- New migrations must sort after `20261109183000_order_price_handoff` and be additive; destructive steps need explicit human approval.
