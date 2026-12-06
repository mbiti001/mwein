import { randomUUID } from "node:crypto";

// Only called by the isolated synthetic workflow fixture. ANC pregnancy episodes (MWEIN_HMIS §5):
// the first ANC assessment registers the pregnancy, later visits become numbered contacts, the
// register shows risk and missed contacts from the clinician's own record, and closure is final.
export async function verifyAncEpisodes({ pg, requestWithCookie, authenticate, facility, assert, steps }) {
  const reception = await authenticate("MMS", "reception@example.test");
  const clinician = await authenticate("MMS", "clinician@example.test");
  // Dates in the facility's own time zone, as the application counts them.
  const isoDay = offset => { const day = new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" })}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + offset); return day.toISOString().slice(0, 10); };

  const newPatient = async label => {
    const id = randomUUID();
    await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","estimatedAgeYears","updatedAt") VALUES ($1,$2,$3,$4,lower($4),'FEMALE',27,now())`,
      [id, facility.id, `E2E-ANC-${id.slice(0, 8)}`, `Synthetic ANC ${label}`]);
    return id;
  };
  const checkIn = async patientId => {
    const result = await requestWithCookie("/api/visits", reception.cookie, { method: "POST", body: JSON.stringify({
      idempotencyKey: randomUUID(), patientId, clinic: "ANC", priority: "ROUTINE", visitType: "WALK_IN",
      ancEvidence: { result: "POSITIVE", method: "FACILITY_LAB", testedAt: isoDay(0), evidenceReference: `UPT-E2E-${randomUUID().slice(0, 6)}`, consentConfirmed: true },
    }) });
    assert(result.response.status === 201, `ANC check-in failed: ${result.response.status} ${JSON.stringify(result.body)}`);
    return result.body.visit.id;
  };
  const assessment = (visitId, { lmpDaysAgo, gravida = "2", para = "1", riskLevel = "ROUTINE", followUpAt, expectedRevision = null }) =>
    requestWithCookie("/api/service-points", clinician.cookie, { method: "POST", body: JSON.stringify({
      action: "SAVE_ASSESSMENT", expectedRevision, visitId, servicePoint: "ANC", templateVersion: "KE-ANC-2026.4", riskLevel, followUpAt,
      data: { gravida, para, abortions: "0", livingChildren: para, lmp: isoDay(-lmpDaysAgo), edd: "1900-01-01", gestationWeeks: "1",
        dangerSigns: "Reviewed — none reported", birthPreparedness: "Synthetic birth plan discussed", carePlan: "Synthetic continued ANC" },
    }) });
  // Fixture shortcut: finish a visit directly so the patient can be checked in again.
  const finishVisit = (visitId, daysAgo) => pg.query(`UPDATE "Visit" SET status = 'COMPLETED', "completedAt" = now() - make_interval(days => $2), "arrivedAt" = now() - make_interval(days => $2) WHERE id = $1`, [visitId, daysAgo]);
  const episodes = async patientId => (await pg.query(`SELECT id, status, gravida, para, "estimatedDeliveryDate"::text AS edd, outcome FROM "PregnancyEpisode" WHERE "patientId" = $1 ORDER BY "openedAt"`, [patientId])).rows;
  const register = async (view, cookie = clinician.cookie) => requestWithCookie(`/api/anc/register?view=${view}`, cookie);

  // 1. Registration at the first ANC assessment.
  const motherId = await newPatient("Mother");
  const firstVisit = await checkIn(motherId);
  const first = await assessment(firstVisit, { lmpDaysAgo: 98, gravida: "2", para: "1" });
  assert(first.response.status === 200, `First ANC assessment failed: ${first.response.status} ${JSON.stringify(first.body)}`);
  assert(first.body.ancEpisode?.contactNumber === 1 && first.body.ancEpisode.openedHere && first.body.ancEpisode.estimatedDeliveryDate === isoDay(182),
    `First ANC assessment did not register the pregnancy as contact 1: ${JSON.stringify(first.body.ancEpisode)}`);
  const resaved = await assessment(firstVisit, { lmpDaysAgo: 98, gravida: "3", para: "2", expectedRevision: first.body.assessmentRevision });
  assert(resaved.response.status === 200 && (await episodes(motherId)).length === 1 && (await episodes(motherId))[0].gravida === 3,
    `Re-saving the opening assessment did not update its one pregnancy registration: ${resaved.response.status} ${JSON.stringify(resaved.body.reason)}`);
  const registered = (await pg.query(`SELECT count(*)::int AS n FROM "AuditEvent" WHERE action = 'ANC_PREGNANCY_REGISTERED' AND "entityId" = $1`, [(await episodes(motherId))[0].id])).rows[0].n;
  assert(registered === 1, `Expected one registration audit, found ${registered}`);
  steps.push("register a pregnancy once from the first ANC assessment and keep its registration in step with that visit");

  // 2. A later visit is contact 2 and does not change the registration.
  await finishVisit(firstVisit, 28);
  const secondVisit = await checkIn(motherId);
  const before = await requestWithCookie(`/api/service-points?visitId=${secondVisit}`, clinician.cookie);
  assert(before.body.ancEpisode?.contactNumber === null && before.body.ancEpisode.contactCount === 1, `Second visit did not show the open pregnancy it will join: ${JSON.stringify(before.body.ancEpisode)}`);
  const second = await assessment(secondVisit, { lmpDaysAgo: 126, gravida: "4", para: "3", riskLevel: "HIGH", followUpAt: isoDay(14) });
  assert(second.response.status === 200 && second.body.ancEpisode?.contactNumber === 2 && second.body.ancEpisode.contactCount === 2, `Second visit was not contact 2: ${JSON.stringify(second.body.ancEpisode)}`);
  const [episode] = await episodes(motherId);
  assert(episode.gravida === 3 && episode.para === 2 && episode.edd === isoDay(182), `A later contact changed the pregnancy registration: ${JSON.stringify(episode)}`);
  steps.push("link a later ANC visit as contact 2 without changing the registered dates or obstetric history");

  // 3. Register views from the clinician's record.
  const denied = await register("active", reception.cookie);
  assert(denied.response.status === 403, `Reception opened the ANC register: ${denied.response.status}`);
  const highRisk = await register("high-risk");
  const row = highRisk.body.episodes?.find(item => item.id === episode.id);
  assert(row && row.contacts === 2 && row.latestRisk === "HIGH" && row.nextContact === isoDay(14) && !row.flags.overdue,
    `High-risk view did not list the pregnancy from its latest contact: ${JSON.stringify(row)}`);
  await pg.query(`UPDATE "ServicePointRecord" SET "followUpAt" = $2::date WHERE "encounterId" IN (SELECT id FROM "Encounter" WHERE "visitId" = $1)`, [secondVisit, isoDay(-1)]);
  const overdue = await register("overdue");
  assert(overdue.body.episodes?.some(item => item.id === episode.id && item.flags.overdue), "A passed next-contact date was not listed as missed");
  const disclosures = (await pg.query(`SELECT count(*)::int AS n FROM "AuditEvent" WHERE action = 'SENSITIVE_DATA_ACCESSED' AND reason = 'ANC_REGISTER'`)).rows[0].n;
  assert(disclosures >= 2, "ANC register reads were not audited");
  steps.push("list high-risk and missed-contact pregnancies from the clinician's own risk and follow-up dates, for clinical staff only, with audited reads");

  // 4. Closing is final.
  const close = body => requestWithCookie(`/api/anc/episodes/${episode.id}`, clinician.cookie, { method: "POST", body: JSON.stringify(body) });
  const unexplained = await close({ outcome: "ENTERED_IN_ERROR" });
  assert(unexplained.response.status === 422, `A pregnancy was closed as an error without explanation: ${unexplained.response.status}`);
  const undetailed = await close({ outcome: "DELIVERED", outcomeDate: isoDay(0) });
  assert(undetailed.response.status === 422, `A delivery was recorded without mode, place and births: ${undetailed.response.status}`);
  const delivered = await close({ outcome: "DELIVERED", outcomeDate: isoDay(0), delivery: { mode: "SPONTANEOUS_VAGINAL", place: "OTHER_HEALTH_FACILITY", liveBirths: 1, stillbirths: 0 } });
  assert(delivered.response.status === 200, `Pregnancy could not be closed: ${delivered.response.status} ${JSON.stringify(delivered.body)}`);
  const again = await close({ outcome: "TRANSFERRED_OUT", outcomeDate: isoDay(0) });
  assert(again.response.status === 409, `A closed pregnancy was closed again: ${again.response.status}`);
  let edited = false;
  try { await pg.query(`UPDATE "PregnancyEpisode" SET outcome = 'PREGNANCY_LOSS' WHERE id = $1`, [episode.id]); edited = true; } catch { /* refused by the database */ }
  assert(!edited, "The database allowed a closed pregnancy outcome to be edited");
  const closedView = await register("closed");
  assert(closedView.body.closed?.some(item => item.id === episode.id && item.outcome === "DELIVERED" && item.contacts === 2), "Closed pregnancy is missing from the closed view");
  assert(!(await register("active")).body.episodes.some(item => item.id === episode.id), "A closed pregnancy is still listed as open");
  steps.push("close a pregnancy once with a dated outcome that the database keeps unchanged");

  // 5. An overdue pregnancy needs its outcome before a new one is registered.
  const otherId = await newPatient("Overdue");
  const oldVisit = await checkIn(otherId);
  assert((await assessment(oldVisit, { lmpDaysAgo: 300, gravida: "1", para: "0" })).response.status === 200, "Could not register the earlier pregnancy");
  await finishVisit(oldVisit, 20);
  const newVisit = await checkIn(otherId);
  const blocked = await assessment(newVisit, { lmpDaysAgo: 56, gravida: "2", para: "1" });
  assert(blocked.response.status === 422 && /Record its outcome/.test(blocked.body.reason || blocked.body.error || ""), `A new pregnancy was registered over an overdue one: ${blocked.response.status} ${JSON.stringify(blocked.body)}`);
  const pastEdd = await register("past-edd");
  const overdueEpisode = (await episodes(otherId))[0];
  assert(pastEdd.body.episodes?.some(item => item.id === overdueEpisode.id), "The overdue pregnancy is missing from the past-EDD view");
  const lost = await requestWithCookie(`/api/anc/episodes/${overdueEpisode.id}`, clinician.cookie, { method: "POST", body: JSON.stringify({ outcome: "LOST_TO_FOLLOW_UP", note: "Synthetic: three tracing calls unanswered" }) });
  assert(lost.response.status === 200, `Overdue pregnancy could not be closed: ${lost.response.status}`);
  const fresh = await assessment(newVisit, { lmpDaysAgo: 56, gravida: "2", para: "1" });
  assert(fresh.response.status === 200 && fresh.body.ancEpisode?.contactNumber === 1 && (await episodes(otherId)).length === 2, "The new pregnancy was not registered after the outcome was recorded");
  steps.push("require the outcome of a pregnancy past its EDD before registering the next one");

  // Leave the shared fixture as it was.
  for (const visitId of [secondVisit, newVisit]) {
    const cancelled = await requestWithCookie(`/api/visits/${visitId}/cancel`, reception.cookie, { method: "POST", body: JSON.stringify({ reasonCode: "PATIENT_LEFT_BEFORE_CARE", details: "Synthetic ANC episode check closed." }) });
    assert(cancelled.response.ok, `ANC check visit could not be cancelled: ${cancelled.response.status} ${JSON.stringify(cancelled.body)}`);
  }
}
