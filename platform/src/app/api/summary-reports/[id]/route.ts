import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { appendAudit, auditValueFingerprint } from "@/lib/audit";
import { requireAnyPermission, requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { summaryForm } from "@/lib/forms";
import { apiError, privateJson } from "@/lib/http";
import { assertLocalReportTransition } from "@/lib/local-reports";
import { applyRecount, requireComplete, summaryPayloadHash, validatePayload, type SummaryFormCode } from "@/lib/summary-forms";
import { changeSchema, permissionFor, reportSelect, storedPayload, storedSnapshot } from "@/lib/summary-reports-api";
import { countEmr, snapshotForForm } from "@/lib/summary-reports-db";
import { workflowTransaction } from "@/lib/workflow-transaction";

const conflict = () => Object.assign(new Error("The report changed. Refresh before continuing."), { status: 409 });

/**
 * Save, recount, send for review, return, approve or correct a report. The approver must not have
 * prepared or edited the revision; an approved revision is corrected by a new revision.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Authenticate before reading the body.
    await requireAnyPermission(["reports.prepare", "reports.review"]);
    const id = z.uuid().parse((await params).id);
    const input = changeSchema.parse(await request.json());
    const user = await requirePermission(permissionFor(input.action));
    const current = await db.summaryReport.findFirst({ where: { id, facilityId: user.facilityId }, select: { formCode: true, month: true } });
    if (!current) throw Object.assign(new Error("Report not found"), { status: 404 });
    const form = summaryForm(current.formCode as SummaryFormCode);
    // Counting reads many rows, so it runs before the write; the version check keeps it safe.
    const recount = input.action === "RECOUNT" ? snapshotForForm(form, await countEmr(db, form, user.facilityId, user.facility.timezone, current.month)) : null;

    const report = await workflowTransaction(async tx => {
      const previous = await tx.summaryReport.findFirst({ where: { id, facilityId: user.facilityId }, select: reportSelect });
      if (!previous) throw Object.assign(new Error("Report not found"), { status: 404 });
      if (previous.version !== input.version) throw conflict();
      if (input.action === "RECOUNT") {
        if (previous.status !== "DRAFT") throw conflict();
      } else assertLocalReportTransition(previous.status, input.action, previous.contributorIds, user.id);
      if (previous.formVersion !== form.version) throw Object.assign(new Error("This report uses an older version of the form and cannot be changed here"), { status: 409 });
      const payload = storedPayload(previous.payload);
      const snapshot = storedSnapshot(previous.emrSnapshot);
      if (summaryPayloadHash(form.code, form.version, previous.month, payload) !== previous.payloadHash) throw new Error("Report integrity check failed");
      const contributors = [...new Set([...previous.contributorIds, user.id])];
      const hash = (value: typeof payload) => summaryPayloadHash(form.code, form.version, previous.month, value);

      let record;
      if (input.action === "CORRECT") {
        if (previous.successor) throw Object.assign(new Error("This revision has already been corrected. Open the latest revision."), { status: 409 });
        record = await tx.summaryReport.create({
          data: {
            facilityId: user.facilityId, formCode: form.code, formVersion: form.version, month: previous.month, revision: previous.revision + 1,
            previousId: previous.id, payload, emrSnapshot: snapshot, payloadHash: previous.payloadHash, preparedById: user.id,
            contributorIds: contributors, correctionReason: input.reason!,
          },
          select: reportSelect,
        });
      } else {
        const data: Prisma.SummaryReportUncheckedUpdateManyInput = { version: { increment: 1 } };
        if (input.action === "SAVE" || input.action === "RECOUNT") {
          const next = input.action === "SAVE" ? validatePayload(form, input.payload, snapshot) : applyRecount(form, payload, recount!);
          data.payload = next;
          data.payloadHash = hash(next);
          if (recount) data.emrSnapshot = recount;
          data.contributorIds = contributors;
          data.reviewedById = null; data.reviewedAt = null; data.reviewNote = null;
        } else if (input.action === "REQUEST_REVIEW") {
          requireComplete(form, validatePayload(form, payload, snapshot));
          data.status = "IN_REVIEW";
        } else {
          if (input.action === "APPROVE") requireComplete(form, payload);
          data.status = input.action === "APPROVE" ? "APPROVED" : "DRAFT";
          data.reviewedById = user.id; data.reviewedAt = new Date(); data.reviewNote = input.reason!;
        }
        const changed = await tx.summaryReport.updateMany({ where: { id: previous.id, facilityId: user.facilityId, version: input.version, status: previous.status }, data });
        if (changed.count !== 1) throw conflict();
        record = await tx.summaryReport.findUniqueOrThrow({ where: { id: previous.id }, select: reportSelect });
      }
      await appendAudit(tx, {
        facilityId: user.facilityId, userId: user.id, sessionId: user.sessionId, action: `SUMMARY_REPORT_${input.action}`,
        entityType: "SummaryReport", entityId: record.id, reason: input.reason || undefined,
        beforeHash: auditValueFingerprint({ id: previous.id, status: previous.status, hash: previous.payloadHash, version: previous.version }),
        afterHash: auditValueFingerprint({ id: record.id, status: record.status, hash: record.payloadHash, version: record.version, snapshot: recount ?? undefined }),
      });
      return record;
    });
    return privateJson({ report });
  } catch (error) {
    return apiError(error);
  }
}
