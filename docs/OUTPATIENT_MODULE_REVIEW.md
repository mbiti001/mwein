# Outpatient module review (rebuild baseline)

Date: 2026-12-06. This reviews the outpatient HMIS/EMR module by module, against two references:
- standard outpatient EMR workflow;
- the owner's MWEIN_HMIS requirements: §3 OPD, §4 clinic registry, §10–13, and §14 navigation.

This is Mwein's own design. No third-party HMIS is integrated, copied or configured (AGENTS.md). Each change ships with tests and a DHA compliance step.

The **Action** column uses these terms:

| Term | Meaning |
|---|---|
| **Keep** | Works; no change needed. |
| **Modify** | Exists, but the workflow is incomplete or unsafe. |
| **Add** | Missing. |
| **Owner** | Needs an owner or clinician decision first. |

## Front office
| Module | State | Action |
|---|---|---|
| Patient registration, identifiers, duplicate checks, consent | Exists | Keep |
| Check-in and payer selection (cash, SHA, co-pay, private insurer) | Built in mbiti001/mwein#14, which is in review | **Modify.** The SHA fund names and the co-pay policy wait on owner decision B5. |
| Appointments: book, reschedule, missed, reminders | Exists | Keep |
| **Clinical follow-up → appointment** | Review dates stayed in the plan text and were never booked | **Modify; done in this change.** Front office books the review from the follow-up worklist; each booking links one-to-one to its signed plan. |
| Queues and service points | Exists | Keep |
| Clinic registry (§4: clinics as configured services, not free text) | Clinics are a fixed list in code | **Add; Owner:** decision D3 (clinic list and tariffs) comes first. |

## Clinical care
| Module | State | Action |
|---|---|---|
| Triage and vitals | Exists | Keep |
| **Allergies** | The table existed, but nothing wrote to it | **Modify** in mbiti001/mwein#17 |
| Consultation: complaints, history, examination, ICD-11 diagnosis, plan, disposition | Exists; history, review of systems and examination are free text | **Modify** into structured sections. **Owner:** clinician sign-off on the clinical content (D8) first. |
| Problem list | Exists | Keep; next, link it to the diagnosis at sign-off |
| Prescribing with safety rules | Exists | Keep; allergy data now flows in through #17 |
| Orders: lab, imaging, procedures | Exists | **Modify:** require a dedicated `order.write` permission |
| Referral to another facility | Exists | Keep |
| Internal referral to another clinic in the facility | Missing | **Add** |
| Clinic forms (ANC, PNC, CWC, FP, NCD) | Exist | Keep; verify the register mappings against current MoH tools before activation |
| Visit summary and record | Exists | Keep |

## Diagnostics, pharmacy, billing, reporting
| Module | State | Action |
|---|---|---|
| Laboratory and imaging results | Exist | Keep; concurrency hardened in mbiti001/mwein#15 |
| Pharmacy dispensing, inventory, supply | Exist | Keep |
| Billing, payments, cashier shifts, claims | Exist | **Modify** through the payer slice in #14 |
| OPD register and daily OPD dashboard (§3, backlog 10b) | Partial: operations report and MoH monthly report only | **Add.** The MoH 705A/B column mapping must be verified against current MoH tools, not invented. |
| IDSR surveillance | Exists | Keep |

## Order of work
1. Clinical follow-up → appointment (this change).
2. Internal referral between clinics.
3. `order.write` permission on investigation and procedure orders.
4. OPD register and dashboard (needs verified MoH mappings).
5. Clinic registry (needs D3).
6. Structured history, review of systems and examination (needs D8).
