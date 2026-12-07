import { randomUUID } from "node:crypto";

// Only called by the isolated synthetic workflow fixture. Delivery and postnatal linkage
// (MWEIN_HMIS §5–6): a delivered pregnancy keeps its delivery details, the baby's own record
// is linked to the delivery, and postnatal visits of mother and baby become its contacts.
export async function verifyPncLinkage({ pg, requestWithCookie, authenticate, facility, assert, steps }) {
  const reception = await authenticate("MMS", "reception@example.test");
  const clinician = await authenticate("MMS", "clinician@example.test");
  // Dates in the facility's own time zone, as the application counts them.
  const isoDay = offset => { const day = new Date(`${new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" })}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + offset); return day.toISOString().slice(0, 10); };
  const newPatient = async (label, sex, dateOfBirth = null, age = 26) => {
    const id = randomUUID();
    await pg.query(`INSERT INTO "Patient" (id,"facilityId","patientNumber","fullName","normalizedName","sexAtBirth","dateOfBirth","estimatedAgeYears","updatedAt") VALUES ($1,$2,$3,$4,lower($4),$5,$6,$7,now())`,
      [id, facility.id, `E2E-PNC-${id.slice(0, 8)}`, `Synthetic PNC ${label}`, sex, dateOfBirth, dateOfBirth ? null : age]);
    return id;
  };
  const checkIn = async (patientId, clinic, extra = {}) => {
    const result = await requestWithCookie("/api/visits", reception.cookie, { method: "POST", body: JSON.stringify({ idempotencyKey: randomUUID(), patientId, clinic, priority: "ROUTINE", visitType: "WALK_IN", ...extra }) });
    assert(result.response.status === 201, `${clinic} check-in failed: ${result.response.status} ${JSON.stringify(result.body)}`);
    return result.body.visit.id;
  };
  const save = (visitId, servicePoint, templateVersion, data, followUpAt) => requestWithCookie("/api/service-points", clinician.cookie, { method: "POST", body: JSON.stringify({
    action: "SAVE_ASSESSMENT", expectedRevision: null, visitId, servicePoint, templateVersion, data, riskLevel: "ROUTINE", followUpAt }) });

  // A pregnancy followed in ANC and delivered three days ago.
  const motherId = await newPatient("Mother", "FEMALE");
  const ancVisit = await checkIn(motherId, "ANC", { ancEvidence: { result: "POSITIVE", method: "FACILITY_LAB", testedAt: isoDay(0), evidenceReference: "UPT-E2E-PNC", consentConfirmed: true } });
  const anc = await save(ancVisit, "ANC", "KE-ANC-2026.4", { gravida: "1", para: "0", abortions: "0", livingChildren: "0", lmp: isoDay(-270), edd: "1900-01-01", gestationWeeks: "1", dangerSigns: "Reviewed — none reported", birthPreparedness: "Synthetic birth plan", carePlan: "Synthetic care plan" });
  assert(anc.response.status === 200, `ANC registration failed: ${anc.response.status} ${JSON.stringify(anc.body)}`);
  await pg.query(`UPDATE "Visit" SET status = 'COMPLETED', "completedAt" = now() - interval '5 days', "arrivedAt" = now() - interval '5 days' WHERE id = $1`, [ancVisit]);
  const episodeId = anc.body.ancEpisode.id;
  const closed = await requestWithCookie(`/api/anc/episodes/${episodeId}`, clinician.cookie, { method: "POST", body: JSON.stringify({
    outcome: "DELIVERED", outcomeDate: isoDay(-3), delivery: { mode: "CAESAREAN", place: "OTHER_HEALTH_FACILITY", liveBirths: 1, stillbirths: 0 } }) });
  assert(closed.response.status === 200, `Delivery could not be recorded: ${closed.response.status} ${JSON.stringify(closed.body)}`);
  const stored = (await pg.query(`SELECT "deliveryMode", "deliveryPlace", "liveBirths", "stillbirths" FROM "PregnancyEpisode" WHERE id = $1`, [episodeId])).rows[0];
  assert(stored.deliveryMode === "CAESAREAN" && stored.deliveryPlace === "OTHER_HEALTH_FACILITY" && stored.liveBirths === 1 && stored.stillbirths === 0, `Delivery details were not kept: ${JSON.stringify(stored)}`);
  steps.push("record a delivery with its mode, place, live births and stillbirths when the pregnancy is closed");

  // Link the baby's own record.
  const babyId = await newPatient("Baby", "FEMALE", isoDay(-3));
  const wrongBaby = await newPatient("Other Baby", "MALE", isoDay(-40));
  const link = (cookie, newbornPatientId) => requestWithCookie(`/api/anc/episodes/${episodeId}/newborns`, cookie, { method: "POST", body: JSON.stringify({ newbornPatientId }) });
  assert((await link(reception.cookie, babyId)).response.status === 403, "Reception linked a baby to a delivery");
  const mismatched = await link(clinician.cookie, wrongBaby);
  assert(mismatched.response.status === 422, `A baby born on another day was linked: ${mismatched.response.status}`);
  const linked = await link(clinician.cookie, babyId);
  assert(linked.response.status === 201, `Baby could not be linked: ${linked.response.status} ${JSON.stringify(linked.body)}`);
  const repeat = await link(clinician.cookie, babyId);
  assert(repeat.response.status === 200 && repeat.body.alreadyLinked, "Linking the same baby again did not return the existing link");
  const extraBaby = await newPatient("Extra Baby", "MALE", isoDay(-3));
  assert((await link(clinician.cookie, extraBaby)).response.status === 409, "More babies than live births were linked");
  const relationship = (await pg.query(`SELECT count(*)::int AS n FROM "PatientRelationship" WHERE "patientId" = $1 AND "relatedPatientId" = $2 AND relationship = 'MOTHER_OF'`, [motherId, babyId])).rows[0].n;
  assert(relationship === 1, "The mother-of relationship was not recorded once");
  steps.push("link the baby's own record to the delivery once, for clinicians only, with matching birth date, within live births, and record the mother-of relationship");

  // Postnatal visits of mother and baby become contacts of the delivery.
  const motherPnc = await checkIn(motherId, "MCH / PNC");
  const before = await requestWithCookie(`/api/service-points?visitId=${motherPnc}`, clinician.cookie);
  assert(before.body.pncContext?.episodeId === episodeId && before.body.pncContext.role === "MOTHER" && before.body.pncContext.daysSinceDelivery === 3 && before.body.pncContext.newborns.length === 1,
    `Mother's postnatal visit did not show her delivery: ${JSON.stringify(before.body.pncContext)}`);
  const pncData = reviewType => ({ reviewType, deliveryDate: isoDay(-3), maternalWellbeing: "Normal / stable", feeding: "Synthetic breastfeeding well", carePlan: "Synthetic postnatal plan" });
  const motherSaved = await save(motherPnc, "MCH_PNC", "KE-MCH-PNC-2026.1", pncData("Mother postnatal review"), isoDay(4));
  assert(motherSaved.response.status === 200 && motherSaved.body.pncContext?.contactNumber === 1, `Mother's postnatal review was not contact 1: ${motherSaved.response.status} ${JSON.stringify(motherSaved.body.pncContext ?? motherSaved.body)}`);
  const babyPnc = await checkIn(babyId, "MCH / PNC");
  const babySaved = await save(babyPnc, "MCH_PNC", "KE-MCH-PNC-2026.1", pncData("Newborn review"));
  assert(babySaved.response.status === 200 && babySaved.body.pncContext?.role === "NEWBORN" && babySaved.body.pncContext.mother.id === motherId && babySaved.body.pncContext.contactNumber === 1,
    `Baby's newborn review was not linked to the mother's delivery: ${JSON.stringify(babySaved.body.pncContext ?? babySaved.body)}`);
  const contacts = (await pg.query(`SELECT "patientId" FROM "PncContact" WHERE "episodeId" = $1`, [episodeId])).rows.map(row => row.patientId).sort();
  assert(JSON.stringify(contacts) === JSON.stringify([motherId, babyId].sort()), `Expected one postnatal contact each for mother and baby, found ${JSON.stringify(contacts)}`);
  let forged = false;
  try { await pg.query(`INSERT INTO "PncContact" (id, "episodeId", "visitId", "patientId") VALUES (gen_random_uuid(), $1, $2, $3)`, [episodeId, motherPnc, extraBaby]); forged = true; } catch { /* refused */ }
  assert(!forged, "The database accepted a postnatal contact for a patient who is not the mother or a linked baby");
  steps.push("count postnatal reviews of mother and linked baby as separate contacts of the delivery, refused in storage for anyone else");

  // Postnatal register.
  assert((await requestWithCookie("/api/pnc/register", reception.cookie)).response.status === 403, "Reception opened the postnatal register");
  const register = await requestWithCookie("/api/pnc/register?view=deliveries", clinician.cookie);
  const row = register.body.deliveries?.find(item => item.id === episodeId);
  assert(row && row.babiesToLink === 0 && row.pncContacts === 2 && row.nextContact === isoDay(4) && row.deliveryMode === "CAESAREAN" && row.newborns[0].id === babyId,
    `Postnatal register delivery row is wrong: ${JSON.stringify(row)}`);
  const attendances = await requestWithCookie("/api/pnc/register?view=visits", clinician.cookie);
  const babyRow = attendances.body.visits?.find(item => item.visitId === babyPnc);
  assert(babyRow && babyRow.deliverySource === "LINKED" && babyRow.daysPostpartum === 3 && babyRow.mother?.id === motherId, `Baby's postnatal attendance is wrong: ${JSON.stringify(babyRow)}`);
  steps.push("list deliveries with linked babies and postnatal contacts, and every postnatal attendance, for clinical staff only");

  // A mother who delivered elsewhere with no ANC pregnancy here: her delivery is recorded at
  // her postnatal visit, then her reviews and her baby link to it as for any delivery.
  const elsewhereId = await newPatient("Elsewhere Mother", "FEMALE");
  const elsewherePnc = await checkIn(elsewhereId, "MCH / PNC");
  const recordDelivery = (cookie, deliveryDate, visitId = elsewherePnc) => requestWithCookie("/api/pnc/deliveries", cookie, { method: "POST", body: JSON.stringify({
    visitId, deliveryDate, delivery: { mode: "SPONTANEOUS_VAGINAL", place: "HOME", liveBirths: 1, stillbirths: 0 } }) });
  assert((await recordDelivery(reception.cookie, isoDay(-6))).response.status === 403, "Reception recorded a delivery");
  assert((await recordDelivery(clinician.cookie, isoDay(1))).response.status === 422, "A delivery dated in the future was recorded");
  const recorded = await recordDelivery(clinician.cookie, isoDay(-6));
  assert(recorded.response.status === 201 && recorded.body.pncContext?.source === "DELIVERY_RECORD" && recorded.body.pncContext.role === "MOTHER" && recorded.body.pncContext.daysSinceDelivery === 6,
    `Delivery without ANC was not recorded: ${recorded.response.status} ${JSON.stringify(recorded.body)}`);
  const recordedId = recorded.body.episodeId;
  const stored2 = (await pg.query(`SELECT source, status, outcome, "estimatedDeliveryDate", gravida FROM "PregnancyEpisode" WHERE id = $1`, [recordedId])).rows[0];
  assert(stored2.source === "DELIVERY_RECORD" && stored2.status === "CLOSED" && stored2.outcome === "DELIVERED" && stored2.estimatedDeliveryDate === null && stored2.gravida === null,
    `Delivery record stored wrongly: ${JSON.stringify(stored2)}`);
  assert((await recordDelivery(clinician.cookie, isoDay(-6))).response.status === 409, "The same delivery was recorded twice");
  const audited = (await pg.query(`SELECT count(*)::int AS n FROM "AuditEvent" WHERE action = 'DELIVERY_RECORDED_WITHOUT_ANC' AND "entityId" = $1`, [recordedId])).rows[0].n;
  assert(audited === 1, `Expected one audit event for the delivery record, found ${audited}`);
  steps.push("record a delivery for a mother with no ANC pregnancy here, for clinicians only, once per date, closed and undated, with an audit event");

  const elsewhereSaved = await save(elsewherePnc, "MCH_PNC", "KE-MCH-PNC-2026.1", { ...pncData("Mother postnatal review"), deliveryDate: isoDay(-6) });
  assert(elsewhereSaved.response.status === 200 && elsewhereSaved.body.pncContext?.episodeId === recordedId && elsewhereSaved.body.pncContext.contactNumber === 1,
    `The mother's review did not become a contact of her recorded delivery: ${JSON.stringify(elsewhereSaved.body.pncContext ?? elsewhereSaved.body)}`);
  const elsewhereBaby = await newPatient("Elsewhere Baby", "FEMALE", isoDay(-6));
  const linkedElsewhere = await requestWithCookie(`/api/anc/episodes/${recordedId}/newborns`, clinician.cookie, { method: "POST", body: JSON.stringify({ newbornPatientId: elsewhereBaby }) });
  assert(linkedElsewhere.response.status === 201, `The baby could not be linked to the recorded delivery: ${linkedElsewhere.response.status} ${JSON.stringify(linkedElsewhere.body)}`);
  const ancClosed = await requestWithCookie("/api/anc/register?view=closed", clinician.cookie);
  assert(ancClosed.response.ok && !ancClosed.body.closed?.some(item => item.id === recordedId), "The ANC register listed a delivery recorded without ANC");
  const pncRow = (await requestWithCookie("/api/pnc/register?view=deliveries", clinician.cookie)).body.deliveries?.find(item => item.id === recordedId);
  assert(pncRow && pncRow.source === "DELIVERY_RECORD" && pncRow.babiesToLink === 0 && pncRow.pncContacts === 1, `Postnatal register row for the recorded delivery is wrong: ${JSON.stringify(pncRow)}`);

  // A mother with an open ANC pregnancy here records its outcome in the ANC register instead.
  const openAncId = await newPatient("Open ANC Mother", "FEMALE");
  const openAncPnc = await checkIn(openAncId, "MCH / PNC");
  const openEpisode = randomUUID();
  await pg.query(`INSERT INTO "PregnancyEpisode" (id, "facilityId", "patientId", "openedVisitId", "openedById", "estimatedDeliveryDate", gravida, para, "updatedAt")
    VALUES ($1, $2, $3, $4, (SELECT id FROM "User" WHERE email = 'clinician@example.test' AND "facilityId" = $2), $5::date, 1, 0, now())`, [openEpisode, facility.id, openAncId, openAncPnc, isoDay(30)]);
  assert((await recordDelivery(clinician.cookie, isoDay(-1), openAncPnc)).response.status === 409, "A delivery was recorded alongside an open ANC pregnancy");
  await pg.query(`UPDATE "PregnancyEpisode" SET status = 'CLOSED', "closedAt" = now(), "closedById" = "openedById", outcome = 'ENTERED_IN_ERROR', "outcomeNote" = 'Synthetic E2E check' WHERE id = $1`, [openEpisode]);
  steps.push("link a recorded delivery's postnatal reviews and baby like any delivery, keep it out of the ANC register, and refuse it while an ANC pregnancy is open");

  for (const visitId of [motherPnc, babyPnc, elsewherePnc, openAncPnc]) {
    const cancelled = await requestWithCookie(`/api/visits/${visitId}/cancel`, reception.cookie, { method: "POST", body: JSON.stringify({ reasonCode: "PATIENT_LEFT_BEFORE_CARE", details: "Synthetic postnatal linkage check closed." }) });
    assert(cancelled.response.ok, `Postnatal check visit could not be cancelled: ${cancelled.response.status} ${JSON.stringify(cancelled.body)}`);
  }
}
