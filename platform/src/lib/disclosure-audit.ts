import { randomUUID } from "node:crypto";
import { appendAudit, auditEntitySetFingerprint, auditValueFingerprint } from "./audit";
import { db } from "./db";

type Actor = { id: string; facilityId: string; sessionId: string };
export type DisclosureContext = `OPERATIONS_READ:${string}` | "AUDIT_EXPORT" | "STAFF_ACCESS" | "FOLLOW_UPS" | "QUEUES" | "SERVICE_POINTS" | "MEASURED_VITALS" | "SURVEILLANCE" | "CLINIC_DOCUMENT" | "LOCAL_REPORT" | "APPOINTMENTS" | "DISPENSING_DETAILS" | "PATIENT_PROBLEMS" | "PATIENT_ALLERGIES" | "PAYER_REGISTER" | "VISIT_COVERAGE" | "REFERRALS" | "MONTHLY_REPORT" | "OPERATIONS_REPORT" | "TODAY_QUEUES" | "ANC_REGISTER" | "PNC_REGISTER" | "CWC_REGISTER" | "IMMUNIZATION_RECORD" | "ANC_REGISTER_EXPORT" | "PNC_REGISTER_EXPORT" | "SUMMARY_REPORT_EXPORT";

// Do not retain query text, patient identifiers or report values in the audit record.
// Await this before returning data: an audit failure must prevent disclosure.
export async function recordDisclosure(actor: Actor, context: DisclosureContext, ids: string[], report?: unknown) {
  await db.$transaction(tx => appendAudit(tx, {
    facilityId: actor.facilityId, userId: actor.id, sessionId: actor.sessionId,
    action: "SENSITIVE_DATA_ACCESSED", entityType: "Disclosure", entityId: randomUUID(),
    reason: context, afterHash: report === undefined ? auditEntitySetFingerprint(ids) : auditValueFingerprint(report),
  }));
}
