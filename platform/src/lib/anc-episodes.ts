import { z } from "zod";

/**
 * ANC pregnancy episodes (MWEIN_HMIS §5). An episode groups the ANC contacts of one
 * pregnancy. The register only summarises what clinicians recorded: risk is the latest
 * contact's own risk level and the next contact is the clinician's own follow-up date.
 * No contact schedule is applied here; a schedule needs approved Kenyan guidance first.
 */

const DAY_MS = 86_400_000;
const TERM_DAYS = 280;

export const EPISODE_OUTCOMES = ["DELIVERED", "PREGNANCY_LOSS", "TRANSFERRED_OUT", "LOST_TO_FOLLOW_UP", "ENTERED_IN_ERROR"] as const;
export type EpisodeOutcome = (typeof EPISODE_OUTCOMES)[number];

export const episodeOutcomeLabels: Record<EpisodeOutcome, string> = {
  DELIVERED: "Delivered",
  PREGNANCY_LOSS: "Pregnancy loss",
  TRANSFERRED_OUT: "Transferred out",
  LOST_TO_FOLLOW_UP: "Lost to follow-up",
  ENTERED_IN_ERROR: "Opened in error",
};

/** Outcomes that happened on a date the clinician must give. */
const DATED_OUTCOMES = new Set<EpisodeOutcome>(["DELIVERED", "PREGNANCY_LOSS", "TRANSFERRED_OUT"]);
/** Outcomes that need a written explanation. */
const EXPLAINED_OUTCOMES = new Set<EpisodeOutcome>(["LOST_TO_FOLLOW_UP", "ENTERED_IN_ERROR"]);

export const closeEpisodeSchema = z.object({
  outcome: z.enum(EPISODE_OUTCOMES),
  outcomeDate: z.iso.date().optional(),
  note: z.string().trim().max(500).optional(),
}).strict().superRefine((value, context) => {
  if (DATED_OUTCOMES.has(value.outcome) && !value.outcomeDate)
    context.addIssue({ code: "custom", path: ["outcomeDate"], message: `Enter the date of the outcome (${episodeOutcomeLabels[value.outcome].toLowerCase()}).` });
  if (EXPLAINED_OUTCOMES.has(value.outcome) && (value.note?.length ?? 0) < 10)
    context.addIssue({ code: "custom", path: ["note"], message: "Explain the outcome in at least 10 characters." });
});

export type EpisodeRegistration = {
  lastMenstrualPeriod: string | null;
  estimatedDeliveryDate: string;
  datingMethod: string | null;
  gravida: number;
  para: number;
};

function isoDate(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : null;
}

function wholeNumber(value: unknown) {
  if (typeof value !== "string" || !/^\d{1,2}$/.test(value.trim())) return null;
  return Number(value.trim());
}

/** Registration fields from a validated ANC assessment, or a message saying what is missing. */
export function registrationFromAssessment(data: Record<string, string | boolean>): { registration: EpisodeRegistration } | { error: string } {
  const estimatedDeliveryDate = isoDate(data.edd);
  const gravida = wholeNumber(data.gravida);
  const para = wholeNumber(data.para);
  if (!estimatedDeliveryDate) return { error: "Enter the estimated delivery date to register this pregnancy." };
  if (gravida === null || gravida < 1 || para === null) return { error: "Enter gravida and parity to register this pregnancy." };
  if (para >= gravida) return { error: "Parity must be lower than gravida: gravida includes the current pregnancy." };
  return {
    registration: {
      lastMenstrualPeriod: isoDate(data.lmp),
      estimatedDeliveryDate,
      datingMethod: typeof data.datingMethod === "string" && data.datingMethod.trim() ? data.datingMethod.trim().slice(0, 40) : null,
      gravida,
      para,
    },
  };
}

function dayNumber(value: string) {
  return Math.floor(Date.parse(`${value}T00:00:00Z`) / DAY_MS);
}

/** Gestational age on `today` from the episode's EDD (EDD = LNMP or dating + 280 days). */
export function gestationOn(estimatedDeliveryDate: string, today: string) {
  const days = TERM_DAYS - (dayNumber(estimatedDeliveryDate) - dayNumber(today));
  if (days < 0) return null;
  return { weeks: Math.floor(days / 7), days: days % 7 };
}

export type RegisterContact = { visitId: string; visitNumber: string; date: string; riskLevel: string | null; followUpAt: string | null };

export type RegisterFlags = { highRisk: boolean; overdue: boolean; pastEdd: boolean; noFollowUp: boolean };

/**
 * Flags for one active episode. `contacts` are the non-cancelled contacts, oldest first.
 * High risk: the latest assessed contact was graded HIGH or EMERGENCY by the clinician.
 * Overdue: the latest contact's follow-up date has passed with no later contact.
 */
export function registerFlags(estimatedDeliveryDate: string, contacts: RegisterContact[], today: string): RegisterFlags {
  const latest = contacts.at(-1);
  const latestAssessed = [...contacts].reverse().find(contact => contact.riskLevel);
  return {
    highRisk: latestAssessed ? ["HIGH", "EMERGENCY"].includes(latestAssessed.riskLevel!) : false,
    overdue: Boolean(latest?.followUpAt && latest.followUpAt < today),
    pastEdd: estimatedDeliveryDate < today,
    noFollowUp: Boolean(latest && !latest.followUpAt),
  };
}

export const REGISTER_VIEWS = ["active", "high-risk", "overdue", "past-edd", "closed"] as const;
export type RegisterView = (typeof REGISTER_VIEWS)[number];

export function inRegisterView(view: RegisterView, flags: RegisterFlags) {
  if (view === "high-risk") return flags.highRisk;
  if (view === "overdue") return flags.overdue;
  if (view === "past-edd") return flags.pastEdd;
  return true;
}

export type AncEpisodeSummary = {
  id: string;
  status: string;
  openedAt: string;
  openedHere: boolean;
  lastMenstrualPeriod: string | null;
  estimatedDeliveryDate: string;
  datingMethod: string | null;
  gravida: number;
  para: number;
  outcome: string | null;
  outcomeDate: string | null;
  /** Contact number of this visit; null when this visit is not yet linked. */
  contactNumber: number | null;
  contactCount: number;
  gestationToday: { weeks: number; days: number } | null;
};
