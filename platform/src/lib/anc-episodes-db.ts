import type { Prisma, PrismaClient } from "@prisma/client";
import { gestationOn, registrationFromAssessment, type AncEpisodeSummary } from "@/lib/anc-episodes";

export type { AncEpisodeSummary };

type Client = PrismaClient | Prisma.TransactionClient;

const day = (value: Date | null) => value ? value.toISOString().slice(0, 10) : null;

const episodeSelect = {
  id: true, status: true, openedAt: true, openedVisitId: true, lastMenstrualPeriod: true,
  estimatedDeliveryDate: true, datingMethod: true, gravida: true, para: true, outcome: true, outcomeDate: true,
  contacts: { where: { visit: { status: { not: "CANCELLED" } } }, select: { visitId: true, visit: { select: { arrivedAt: true } } } },
} as const satisfies Prisma.PregnancyEpisodeSelect;

type EpisodeRow = Prisma.PregnancyEpisodeGetPayload<{ select: typeof episodeSelect }>;


/** ANC episodes always carry dating and history (database check PregnancyEpisode_source_check). */
function summarise(episode: EpisodeRow, visitId: string, today: string): AncEpisodeSummary {
  const ordered = [...episode.contacts].sort((a, b) => a.visit.arrivedAt.getTime() - b.visit.arrivedAt.getTime() || a.visitId.localeCompare(b.visitId));
  const position = ordered.findIndex(contact => contact.visitId === visitId);
  const edd = day(episode.estimatedDeliveryDate)!;
  return {
    id: episode.id, status: episode.status, openedAt: episode.openedAt.toISOString(), openedHere: episode.openedVisitId === visitId,
    lastMenstrualPeriod: day(episode.lastMenstrualPeriod), estimatedDeliveryDate: edd, datingMethod: episode.datingMethod,
    gravida: episode.gravida!, para: episode.para!, outcome: episode.outcome, outcomeDate: day(episode.outcomeDate),
    contactNumber: position >= 0 ? position + 1 : null, contactCount: ordered.length,
    gestationToday: episode.status === "ACTIVE" ? gestationOn(edd, today) : null,
  };
}

/** The episode this ANC visit belongs to, or the patient's open episode it would join. */
export async function ancEpisodeForVisit(client: Client, facilityId: string, visitId: string, patientId: string, today: string) {
  const linked = await client.ancContact.findUnique({ where: { visitId }, select: { episode: { select: episodeSelect } } });
  if (linked) return summarise(linked.episode, visitId, today);
  const open = await client.pregnancyEpisode.findFirst({ where: { facilityId, patientId, status: "ACTIVE", source: "ANC" }, select: episodeSelect });
  return open ? summarise(open, visitId, today) : null;
}

const conflict = (message: string, status = 409) => Object.assign(new Error(message), { status });

/**
 * Link a saved ANC assessment to its pregnancy episode, inside the assessment transaction.
 * First ANC assessment with no open episode registers the pregnancy. The opening visit's
 * later saves refresh the registration; other visits never change it.
 */
export async function linkAncAssessment(
  tx: Prisma.TransactionClient,
  input: { facilityId: string; visitId: string; patientId: string; userId: string; today: string; data: Record<string, string | boolean> },
) {
  const parsed = registrationFromAssessment(input.data);
  if ("error" in parsed) throw conflict(parsed.error, 422);
  const registration = parsed.registration;
  const registrationData = {
    lastMenstrualPeriod: registration.lastMenstrualPeriod ? new Date(registration.lastMenstrualPeriod) : null,
    estimatedDeliveryDate: new Date(registration.estimatedDeliveryDate),
    datingMethod: registration.datingMethod, gravida: registration.gravida, para: registration.para,
  };
  const linked = await tx.ancContact.findUnique({ where: { visitId: input.visitId }, select: { episode: { select: { id: true, status: true, openedVisitId: true } } } });
  if (linked) {
    if (linked.episode.status === "ACTIVE" && linked.episode.openedVisitId === input.visitId)
      await tx.pregnancyEpisode.update({ where: { id: linked.episode.id, status: "ACTIVE" }, data: registrationData });
    return { episodeId: linked.episode.id, registered: false };
  }
  const open = await tx.pregnancyEpisode.findFirst({
    where: { facilityId: input.facilityId, patientId: input.patientId, status: "ACTIVE", source: "ANC" },
    select: { id: true, estimatedDeliveryDate: true },
  });
  if (open) {
    const openEdd = day(open.estimatedDeliveryDate)!;
    if (openEdd < input.today && registration.estimatedDeliveryDate !== openEdd)
      throw conflict(`This patient's open pregnancy had an expected delivery date of ${openEdd}. Record its outcome in the ANC register before registering a new pregnancy.`, 422);
    await tx.ancContact.create({ data: { episodeId: open.id, visitId: input.visitId } });
    return { episodeId: open.id, registered: false };
  }
  const episode = await tx.pregnancyEpisode.create({
    data: { facilityId: input.facilityId, patientId: input.patientId, openedVisitId: input.visitId, openedById: input.userId, ...registrationData },
    select: { id: true },
  });
  await tx.ancContact.create({ data: { episodeId: episode.id, visitId: input.visitId } });
  return { episodeId: episode.id, registered: true };
}
