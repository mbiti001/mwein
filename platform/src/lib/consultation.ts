import { additionalInstructionCodes, MAX_REFILLS } from "./eprescription";
import { prescribingDefaultsSchema } from "@/lib/prescribing-defaults";
import { z } from "zod";
import { consultationDispositionCodes, visitDispositionSchema } from "./visit-disposition";

export const complaintDurationUnits = [
  "HOURS",
  "DAYS",
  "WEEKS",
  "MONTHS",
  "YEARS",
] as const;

export const presentingComplaintSchema = z
  .object({
    complaint: z.string().trim().min(2).max(500),
    durationValue: z.number().positive().max(10000).optional(),
    durationUnit: z.enum(complaintDurationUnits).optional(),
  })
  .superRefine((value, context) => {
    if (value.durationValue !== undefined && !value.durationUnit)
      context.addIssue({
        code: "custom",
        path: ["durationUnit"],
        message: "Select a duration unit",
      });
    if (value.durationUnit && value.durationValue === undefined)
      context.addIssue({
        code: "custom",
        path: ["durationValue"],
        message: "Enter a duration value",
      });
  });

export const procedureRecordSchema = z.object({
  catalogCode: z.string().trim().min(2).max(40).optional(),
  idempotencyKey: z.uuid(),
  name: z.string().trim().min(2).max(200),
  indication: z.string().trim().min(2).max(1000),
  consent: z.enum(["OBTAINED", "EMERGENCY_EXCEPTION"]),
  consentNote: z.string().trim().min(2).max(1000),
  performedAt: z.iso.datetime({ offset: true }),
  anaesthesia: z.string().trim().min(2).max(1000),
  findings: z.string().trim().min(2).max(3000),
  complications: z.string().trim().min(2).max(1000),
  aftercare: z.string().trim().min(2).max(3000),
});

export const consultationNotesSchema = z.object({
  chiefComplaint: z.string().trim().min(2).max(1000),
  complaints: z.array(presentingComplaintSchema).max(8).default([]),
  historyPresentingIllness: z.string().trim().min(2).max(5000),
  symptomDuration: z.string().trim().max(120).optional(),
  reviewOfSystems: z.string().trim().max(3000).optional(),
  pastMedicalHistory: z.string().trim().max(3000).optional(),
  currentMedicines: z.string().trim().max(2000).optional(),
  familySocialHistory: z.string().trim().max(3000).optional(),
  generalExamination: z.string().trim().max(3000).optional(),
  systemicExamination: z.string().trim().max(5000).optional(),
  plan: z.string().trim().max(5000).optional(),
  confidentialNote: z.string().trim().max(3000).optional(),
  followUpDate: z.iso.date().optional(),
  disposition: z.enum(consultationDispositionCodes),
  dispositionDetails: z.string().trim().max(1000).optional(),
});

export const diagnosisSchema = z.object({
  code: z.string().trim().min(2).max(30),
  title: z.string().trim().min(2).max(500),
  selectionToken: z.string().trim().min(40).max(4096),
  type: z.enum(["PROVISIONAL", "DIFFERENTIAL", "FINAL"]).default("PROVISIONAL"),
  primary: z.boolean().default(false),
  foundationUri: z
    .url()
    .refine((value) => /^https?:\/\/id\.who\.int\/icd\/entity\//.test(value), "A valid WHO ICD-11 foundation URI is required")
    .optional(),
  linearizationUri: z
    .url()
    .refine((value) => /^https?:\/\/id\.who\.int\/icd\/release\/11\/.+\/mms\//.test(value), "A valid WHO ICD-11 MMS URI is required")
    .optional(),
  codingVersion: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});

export const investigationOrderSchema = z
  .object({
  labs: z
    .array(z.string().trim().min(2).max(40))
      .max(20)
      .default([]),
  imaging: z
    .array(z.string().trim().min(2).max(40))
      .max(20)
      .default([]),
  priority: z.enum(["ROUTINE", "PRIORITY", "URGENT", "EMERGENCY"]).default("ROUTINE"),
  indication: z.string().trim().min(2).max(240),
  })
  .refine(
    (value) => value.labs.length + value.imaging.length > 0,
    "Select at least one investigation",
  );

export const prescriptionSchema = z.object({
  submit: z.boolean().default(false),
  idempotencyKey: z.uuid(),
  duplicateAction: z.enum(["EDIT_EXISTING", "REPLACE_EXISTING", "KEEP_BOTH"]).optional(),
  duplicateReason: z.string().trim().min(10).max(500).optional(),
  priority: z.enum(["ROUTINE", "URGENT"]).default("ROUTINE"),
  prescriptions: z
    .array(
      z.object({
        existingOrderId: z.uuid().optional(),
        expectedPrescriptionKey: z.string().max(100).nullable().optional(),
        correctionReason: z.string().trim().min(10).max(500).optional(),
        medicineCode: z.string().trim().min(2).max(40),
        indication: z.string().trim().max(240).default(""),
        calculationDefaults: prescribingDefaultsSchema.optional(),
        issueUnit: z.enum(["tablet", "capsule", "mL"]).optional(),
        dose: z.string().trim().min(1).max(100),
        doseQuantity: z.coerce.number().positive().max(1000).optional(),
        route: z.string().trim().min(1).max(50),
        frequency: z.string().trim().min(1).max(100),
        frequencyPerDay: z.coerce.number().int().positive().max(24).optional(),
        duration: z.string().trim().min(1).max(100).optional(),
        durationDays: z.coerce.number().int().positive().max(3650).optional(),
        startDate: z.coerce.date(),
        stopDate: z.coerce.date().optional(),
        quantity: z.coerce.number().positive().max(10000),
        quantityConfirmed: z.boolean().default(false),
        instructions: z.string().trim().min(2).max(500),
        needsRefill: z.boolean().optional(),
        refillsAllowed: z.coerce.number().int().min(0).max(MAX_REFILLS).default(0),
        earliestRefillDate: z.coerce.date().optional(),
        refillValidUntil: z.coerce.date().optional(),
        refillIntervalDays: z.coerce.number().int().min(1).max(365).optional(),
        substitutionAllowed: z.boolean().default(true),
        substitutionReason: z.string().trim().max(240).optional(),
        additionalInstructionCodes: z.array(z.enum(additionalInstructionCodes)).max(6).default([]),
        isPrn: z.boolean().optional(),
        prnIndication: z.string().trim().max(240).optional(),
        doseTiming: z.enum(["SCHEDULED", "STAT", "STAT_THEN_SCHEDULED"]).default("SCHEDULED"),
        sequenceNote: z.string().trim().max(240).optional(),
      }),
    )
    .min(1, "Add at least one medicine")
    .max(20)
    .default([]),
}).superRefine((value, context) => {
  const codes = new Set<string>();
  value.prescriptions.forEach((item, index) => {
    const code = item.medicineCode.toUpperCase();
    if (codes.has(code)) context.addIssue({ code: "custom", path: ["prescriptions", index, "medicineCode"], message: "Each medicine must appear once in the prescription list" });
    codes.add(code);
    if (item.existingOrderId && item.expectedPrescriptionKey === undefined) context.addIssue({ code: "custom", path: ["prescriptions", index, "expectedPrescriptionKey"], message: "Reload the saved prescription before editing" });
    if (item.isPrn && !item.prnIndication) context.addIssue({ code: "custom", path: ["prescriptions", index, "prnIndication"], message: "Specify when the medicine should be taken as needed" });
    if (!item.duration && !item.stopDate) context.addIssue({ code: "custom", path: ["prescriptions", index, "duration"], message: "Duration or stop date is required" });
    if (item.stopDate && item.stopDate < item.startDate) context.addIssue({ code: "custom", path: ["prescriptions", index, "stopDate"], message: "Stop date cannot be before start date" });
    if (item.doseTiming === "STAT_THEN_SCHEDULED" && !item.sequenceNote) context.addIssue({ code: "custom", path: ["prescriptions", index, "sequenceNote"], message: "Document the intended STAT-to-course sequence" });
    if (item.earliestRefillDate && !item.refillsAllowed) context.addIssue({ code: "custom", path: ["prescriptions", index, "earliestRefillDate"], message: "Set the number of refills before the earliest refill date" });
    if (item.earliestRefillDate && item.earliestRefillDate < item.startDate) context.addIssue({ code: "custom", path: ["prescriptions", index, "earliestRefillDate"], message: "Earliest refill date cannot be before the start date" });
    if ((item.refillValidUntil || item.refillIntervalDays) && !item.refillsAllowed) context.addIssue({ code: "custom", path: ["prescriptions", index, "refillsAllowed"], message: "Set the number of refills before refill limits" });
    if (item.refillValidUntil && item.refillValidUntil < item.startDate) context.addIssue({ code: "custom", path: ["prescriptions", index, "refillValidUntil"], message: "Refills cannot expire before the start date" });
    if (item.refillValidUntil && item.earliestRefillDate && item.earliestRefillDate > item.refillValidUntil) context.addIssue({ code: "custom", path: ["prescriptions", index, "earliestRefillDate"], message: "The earliest refill date must be on or before refill expiry" });
    if (!item.substitutionAllowed && (item.substitutionReason?.length ?? 0) < 5) context.addIssue({ code: "custom", path: ["prescriptions", index, "substitutionReason"], message: "Give a reason why the generic cannot be substituted" });
    if (new Set(item.additionalInstructionCodes).size !== item.additionalInstructionCodes.length) context.addIssue({ code: "custom", path: ["prescriptions", index, "additionalInstructionCodes"], message: "Choose each standard instruction once" });
    if (item.doseQuantity && item.frequencyPerDay && item.durationDays && !item.quantityConfirmed) context.addIssue({ code: "custom", path: ["prescriptions", index, "quantityConfirmed"], message: "Confirm the calculated dispensing quantity" });
  });
  if (value.duplicateAction && value.prescriptions.length !== 1) context.addIssue({ code: "custom", path: ["duplicateAction"], message: "Review duplicate exceptions one medicine at a time" });
  if (value.duplicateAction && !value.duplicateReason) context.addIssue({ code: "custom", path: ["duplicateReason"], message: "Clinical justification is required" });
});

export const signConsultationSchema = visitDispositionSchema;
