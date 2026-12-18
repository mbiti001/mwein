import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { summaryForm } from "@/lib/forms";
import { apiError } from "@/lib/http";
import { dateInTimeZone } from "@/lib/pregnancy-dating";
import { storedPayload } from "@/lib/summary-reports-api";
import { summaryWorkbook } from "@/lib/summary-reports-db";
import { summaryPayloadHash, type SummaryFormCode } from "@/lib/summary-forms";

/** The report as Excel, laid out like the printed form. Unapproved revisions carry a "do not submit" banner. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("reports.clinical");
    const id = z.uuid().parse((await params).id);
    const report = await db.summaryReport.findFirst({
      where: { id, facilityId: user.facilityId },
      select: {
        id: true, formCode: true, formVersion: true, month: true, revision: true, status: true, payload: true, payloadHash: true,
        createdAt: true, reviewedAt: true, reviewNote: true, preparedBy: { select: { displayName: true } }, reviewedBy: { select: { displayName: true } },
      },
    });
    if (!report) throw Object.assign(new Error("Report not found"), { status: 404 });
    const form = summaryForm(report.formCode as SummaryFormCode);
    if (report.formVersion !== form.version) throw Object.assign(new Error("This report uses an older version of the form"), { status: 409 });
    const payload = storedPayload(report.payload);
    if (summaryPayloadHash(form.code, form.version, report.month, payload) !== report.payloadHash) throw new Error("Report integrity check failed");
    const timeZone = user.facility.timezone;
    const generatedAt = new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date());
    const file = await summaryWorkbook({
      form, facilityName: user.facility.name, month: report.month, revision: report.revision, status: report.status, payload,
      preparedBy: report.preparedBy.displayName, preparedOn: dateInTimeZone(report.createdAt, timeZone),
      reviewedBy: report.reviewedBy?.displayName ?? null, reviewedOn: report.reviewedAt ? dateInTimeZone(report.reviewedAt, timeZone) : null, reviewNote: report.reviewNote,
      generatedAt, generatedBy: user.displayName,
    });
    await recordDisclosure(user, "SUMMARY_REPORT_EXPORT", [report.id], { report: report.id, form: form.code, month: report.month, revision: report.revision, status: report.status, hash: report.payloadHash });
    const approved = report.status === "APPROVED";
    const name = `${form.code}-${user.facility.code}-${report.month}-rev${report.revision}${approved ? "" : "-NOT-APPROVED"}.xlsx`;
    return new Response(new Uint8Array(file), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
        "X-Summary-Report-Status": report.status,
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
