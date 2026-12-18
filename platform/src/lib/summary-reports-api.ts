import { z } from "zod";
import { emptyHeader, headerSchema, payloadSchema, SUMMARY_FORM_CODES, summaryMonthSchema, type EmrSnapshot, type SummaryPayload } from "@/lib/summary-forms";

export const reportSelect = {
  id: true, formCode: true, formVersion: true, month: true, revision: true, previousId: true, version: true, status: true,
  payload: true, emrSnapshot: true, payloadHash: true, contributorIds: true, reviewedAt: true, reviewNote: true, correctionReason: true,
  createdAt: true, updatedAt: true,
  preparedBy: { select: { displayName: true } }, reviewedBy: { select: { displayName: true } }, successor: { select: { id: true } },
} as const;

export const listQuerySchema = z.object({ form: z.enum(SUMMARY_FORM_CODES), month: summaryMonthSchema }).strict();
export const createSchema = z.object({ form: z.enum(SUMMARY_FORM_CODES), month: summaryMonthSchema, header: headerSchema.optional() }).strict();

export const SUMMARY_ACTIONS = ["SAVE", "RECOUNT", "REQUEST_REVIEW", "RETURN", "APPROVE", "CORRECT"] as const;
export const changeSchema = z.object({
  version: z.number().int().positive(),
  action: z.enum(SUMMARY_ACTIONS),
  payload: z.unknown().optional(),
  reason: z.string().trim().max(500).optional(),
}).strict().superRefine((value, context) => {
  if ((value.action === "SAVE") !== (value.payload !== undefined))
    context.addIssue({ code: "custom", message: "Only saving a draft sends the figures, and a save needs them", path: ["payload"] });
  const minimum = value.action === "CORRECT" ? 10 : ["RETURN", "APPROVE"].includes(value.action) ? 3 : 0;
  if (minimum && (value.reason ?? "").length < minimum)
    context.addIssue({ code: "custom", message: value.action === "CORRECT" ? "Say what needs correcting (at least 10 characters)" : value.action === "APPROVE" ? "Add a review note (at least 3 characters)" : "Say what needs changing (at least 3 characters)", path: ["reason"] });
});

export const permissionFor = (action: (typeof SUMMARY_ACTIONS)[number]) => (action === "RETURN" || action === "APPROVE" ? "reports.review" : "reports.prepare");

export const storedPayload = (value: unknown): SummaryPayload => {
  const parsed = payloadSchema.safeParse(value);
  if (!parsed.success) throw new Error("Report integrity check failed");
  return parsed.data;
};
export const storedSnapshot = (value: unknown): EmrSnapshot => {
  const snapshot = value as EmrSnapshot;
  if (!snapshot || typeof snapshot !== "object" || typeof snapshot.cells !== "object" || typeof snapshot.hints !== "object") throw new Error("Report integrity check failed");
  return snapshot;
};
export { emptyHeader };
