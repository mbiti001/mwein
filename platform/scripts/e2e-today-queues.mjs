// Only called by the isolated synthetic workflow fixture. Today & Queues: facility-scoped,
// access-audited, ordered by clinical priority then wait, no clinical content, anonymized tokens.
export async function verifyTodayQueues({ pg, requestWithCookie, authenticate, facility, assert, steps }) {
  const reception = await authenticate("MMS", "reception@example.test");
  const before = (await pg.query(`SELECT COUNT(*)::int AS count FROM "AuditEvent" WHERE "facilityId" = $1 AND "action" = 'SENSITIVE_DATA_ACCESSED'`, [facility.id])).rows[0].count;
  const today = await requestWithCookie("/api/today", reception.cookie);
  assert(today.response.ok && Array.isArray(today.body.rows) && today.body.rows.length > 0, `Today & Queues did not load: ${today.response.status}`);
  const ids = today.body.rows.map(row => row.id);
  const foreign = (await pg.query(`SELECT COUNT(*)::int AS count FROM "Visit" WHERE id = ANY($1::uuid[]) AND "facilityId" <> $2`, [ids, facility.id])).rows[0].count;
  assert(foreign === 0, "Today & Queues showed another facility's visits");
  const openIds = (await pg.query(`SELECT id FROM "Visit" WHERE "facilityId" = $1 AND status NOT IN ('COMPLETED','CANCELLED')`, [facility.id])).rows.map(row => row.id);
  const missing = openIds.filter(id => !ids.includes(id));
  assert(missing.length === 0 || today.body.truncated, `${missing.length} open visits were missing from Today & Queues`);
  const rank = { EMERGENCY: 0, URGENT: 1, PRIORITY: 2, ROUTINE: 3 };
  const live = today.body.rows.filter(row => row.state === "WAITING" || row.state === "IN_PROGRESS");
  assert(live.every((row, index) => index === 0 || rank[live[index - 1].priority] <= rank[row.priority]), "Live visits were not ordered by clinical priority");
  const allowed = ["id", "visitNumber", "patientName", "patientNumber", "clinic", "clinicCode", "purpose", "priority", "arrivedAt", "state", "departments", "stage", "waitMinutes", "overdue", "clinician", "nextAction", "pendingInvestigations", "referred", "token"];
  const extra = [...new Set(today.body.rows.flatMap(row => Object.keys(row)))].filter(key => !allowed.includes(key));
  assert(extra.length === 0, `Today & Queues exposed fields beyond identity and workflow state: ${extra.join(", ")}`);
  const tokens = today.body.rows.map(row => row.token);
  assert(tokens.every(token => /^[A-Z][A-Z0-9_]*-\d{3,}$/.test(token)) && new Set(tokens).size === tokens.length, "Public tokens were not unique anonymized clinic tokens");
  const after = (await pg.query(`SELECT COUNT(*)::int AS count FROM "AuditEvent" WHERE "facilityId" = $1 AND "action" = 'SENSITIVE_DATA_ACCESSED'`, [facility.id])).rows[0].count;
  assert(after === before + 1, "Reading Today & Queues was not access-audited");
  steps.push("list today's facility visits by priority and stage with anonymized tokens, no clinical content and an access audit");
}
