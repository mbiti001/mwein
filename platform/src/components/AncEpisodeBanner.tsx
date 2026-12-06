"use client";

import { episodeOutcomeLabels, type AncEpisodeSummary, type EpisodeOutcome } from "@/lib/anc-episodes";

const displayDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-KE", { timeZone: "UTC", dateStyle: "medium" });

/** Where this ANC visit sits in the patient's pregnancy: registration, contact number, EDD. */
export function AncEpisodeBanner({ episode }: { episode: AncEpisodeSummary | null }) {
  if (!episode)
    return <section className="ancEpisodeBanner" aria-label="Pregnancy record">
      <strong>New pregnancy</strong>
      <span>No open pregnancy is recorded for this patient. Saving this assessment registers the pregnancy and makes this visit ANC contact 1.</span>
    </section>;
  const closed = episode.status === "CLOSED";
  const contact = episode.contactNumber
    ? `ANC contact ${episode.contactNumber} of ${episode.contactCount}`
    : `Will be ANC contact ${episode.contactCount + 1} when this assessment is saved`;
  return <section className={`ancEpisodeBanner ${closed ? "closed" : ""}`} aria-label="Pregnancy record">
    <strong>{closed ? `Pregnancy closed: ${episodeOutcomeLabels[episode.outcome as EpisodeOutcome] ?? episode.outcome}` : contact}</strong>
    <dl>
      <div><dt>Registered</dt><dd>{displayDate(episode.openedAt.slice(0, 10))}{episode.openedHere ? " (this visit)" : ""}</dd></div>
      <div><dt>EDD</dt><dd>{displayDate(episode.estimatedDeliveryDate)}</dd></div>
      {episode.gestationToday && <div><dt>Gestation today</dt><dd>{episode.gestationToday.weeks} weeks {episode.gestationToday.days} days</dd></div>}
      <div><dt>Gravida / parity</dt><dd>G{episode.gravida} P{episode.para}</dd></div>
    </dl>
    {!closed && !episode.openedHere && <small>Pregnancy dates and gravida/parity stay as registered at the first contact. Record any re-dating in this assessment and the care plan.</small>}
    {!closed && episode.openedHere && <small>Changes to this assessment update the pregnancy registration until the visit is signed.</small>}
  </section>;
}
