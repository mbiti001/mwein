import { appendAudit, auditValueFingerprint } from "@/lib/audit";
import { requireAnyPermission, requirePermission } from "@/lib/auth";
import { auditedOperationalJson } from "@/lib/audited-json";
import { db } from "@/lib/db";
import { summaryForm } from "@/lib/forms";
import { apiError, privateJson } from "@/lib/http";
import { dateInTimeZone } from "@/lib/pregnancy-dating";
import { flattenForm, initialPayload, summaryPayloadHash } from "@/lib/summary-forms";
import { createSchema, emptyHeader, listQuerySchema, reportSelect, storedPayload } from "@/lib/summary-reports-api";
import { countEmr, snapshotForForm } from "@/lib/summary-reports-db";
import { workflowTransaction } from "@/lib/workflow-transaction";

/** Every revision of one form for one month, newest first. Aggregate figures only. */
export async function GET(request: Request) {
  try {
    const user = await requireAnyPermission(["reports.prepare", "reports.review"]);
    const search = new URL(request.url).searchParams;
    const { form, month } = listQuerySchema.parse({ form: search.get("form"), month: search.get("month") });
    const definition = summaryForm(form);
    const reports = await db.summaryReport.findMany({ where: { facilityId: user.facilityId, formCode: form, month }, orderBy: { revision: "desc" }, select: reportSelect });
    // The boxes a preparer fills (typed in or counted), for clients that do not carry the definition.
    const editable = flattenForm(definition).filter(cell => cell.def.kind === "manual" || cell.def.kind === "emr").map(cell => cell.id);
    return await auditedOperationalJson(user, "summary-reports", { form, formVersion: definition.version, month, editable, reports });
  } catch (error) {
    return apiError(error);
  }
}

/** Start the month's report: EMR-countable boxes are filled in, the rest are left blank. */
export async function POST(request: Request) {
  try {
    const user = await requirePermission("reports.prepare");
    const input = createSchema.parse(await request.json());
    const form = summaryForm(input.form);
    const timeZone = user.facility.timezone;
    if (input.month > dateInTimeZone(new Date(), timeZone).slice(0, 7)) throw Object.assign(new Error("A report cannot be started for a month that has not begun"), { status: 422 });
    const snapshot = snapshotForForm(form, await countEmr(db, form, user.facilityId, timeZone, input.month));
    const report = await workflowTransaction(async tx => {
      const existing = await tx.summaryReport.findFirst({ where: { facilityId: user.facilityId, formCode: form.code, month: input.month }, select: { id: true } });
      if (existing) throw Object.assign(new Error("This month's report has already been started. Open it instead."), { status: 409 });
      // County, sub-county and KMHFL code carry over from the facility's latest monthly report of any form, so they are typed once.
      const last = input.header ? null : await tx.summaryReport.findFirst({ where: { facilityId: user.facilityId }, orderBy: [{ month: "desc" }, { createdAt: "desc" }], select: { payload: true } });
      const header = input.header ?? (last ? storedPayload(last.payload).header : emptyHeader);
      const payload = initialPayload(form, snapshot, header);
      const created = await tx.summaryReport.create({
        data: {
          facilityId: user.facilityId, formCode: form.code, formVersion: form.version, month: input.month, payload, emrSnapshot: snapshot,
          payloadHash: summaryPayloadHash(form.code, form.version, input.month, payload), preparedById: user.id, contributorIds: [user.id],
        },
        select: reportSelect,
      });
      await appendAudit(tx, {
        facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId, action: "SUMMARY_REPORT_DRAFTED",
        entityType: "SummaryReport", entityId: created.id, afterHash: auditValueFingerprint({ hash: created.payloadHash, snapshot }),
      });
      return created;
    });
    return privateJson({ report }, { status: 201 });
  } catch (error) {
    return apiError(error);
  }
}
