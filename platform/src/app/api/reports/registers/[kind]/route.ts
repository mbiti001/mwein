import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { recordDisclosure } from "@/lib/disclosure-audit";
import { apiError } from "@/lib/http";
import { exportQuerySchema, REGISTER_KINDS } from "@/lib/register-exports";
import { ancExportRows, exportLayout, pncExportRows, registerWorkbook } from "@/lib/register-exports-db";

/**
 * Register export as Excel: one row per ANC contact (MOH 405) or postnatal review, in the columns of
 * the verified layout (or the draft, marked "not for submission"). Patient-level: needs clinical
 * source reports and clinical summary access, and records a disclosure of every row exported.
 */
export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  try {
    const user = await requirePermission("reports.clinical");
    if (!user.permissions.includes("clinical.summary.read")) throw Object.assign(new Error("Register exports contain patient records: clinical record access is needed"), { status: 403 });
    const kind = z.enum(REGISTER_KINDS).parse((await params).kind);
    const search = new URL(request.url).searchParams;
    const { from, to } = exportQuerySchema.parse({ from: search.get("from"), to: search.get("to") });
    const timeZone = user.facility.timezone;
    const layout = await exportLayout(db, user.facilityId, kind);
    const { rows, truncated } = kind === "ANC_MOH405"
      ? await ancExportRows(db, user.facilityId, timeZone, from, to)
      : await pncExportRows(db, user.facilityId, timeZone, from, to);
    const generatedAt = new Intl.DateTimeFormat("en-GB", { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date());
    const file = await registerWorkbook({ kind, facility: { name: user.facility.name, code: user.facility.code }, from, to, generatedAt, generatedBy: user.displayName, layout, rows, truncated });
    await recordDisclosure(user, kind === "ANC_MOH405" ? "ANC_REGISTER_EXPORT" : "PNC_REGISTER_EXPORT", rows.map(row => row.id),
      { records: rows.map(row => row.id).sort(), from, to, rows: rows.length, layoutVersion: layout.version, verified: layout.verified, columns: layout.columns.map(item => item.source) });
    const name = `${kind === "ANC_MOH405" ? "MOH405-ANC-register" : "Postnatal-register"}-${user.facility.code}-${from}-to-${to}${layout.verified ? "" : "-DRAFT-LAYOUT"}.xlsx`;
    return new Response(new Uint8Array(file), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
        "X-Register-Rows": String(rows.length),
        "X-Register-Layout": layout.verified ? `verified-v${layout.version}` : "draft",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
