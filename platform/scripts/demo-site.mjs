// Test site with made-up data only (never the live clinic). Run by the "Set up the test site"
// GitHub workflow against the separate test database:
//   node scripts/demo-site.mjs check   -> refuses any database that is not empty or already a test site
//   node scripts/demo-site.mjs users   -> one demo login per role at facility DEMO
// The bootstrap script (roles, catalogue, administrator) runs between the two with FACILITY_CODE=DEMO.
import pg from "pg";
import { randomBytes, scryptSync } from "node:crypto";

export const DEMO_FACILITY = "DEMO";
export const DEMO_DOMAIN = "demo.mwein.test";
export const DEMO_ROLES = [
  ["reception", "Reception (demo)", "RECEPTION"],
  ["nurse", "Nurse (demo)", "NURSE"],
  ["clinician", "Clinician (demo)", "CLINICIAN"],
  ["laboratory", "Laboratory (demo)", "LABORATORY"],
  ["imaging", "Imaging (demo)", "IMAGING"],
  ["pharmacy", "Pharmacy manager (demo)", "PHARMACY_MANAGER"],
  ["billing", "Billing (demo)", "BILLING"],
  ["finance", "Finance manager (demo)", "FINANCE_MANAGER"],
  ["admin", "Facility administrator (demo)", "FACILITY_ADMIN"],
  ["director", "Medical director (demo)", "MEDICAL_DIRECTOR"],
];
const BOOTSTRAP_ADMIN = "admin@mwein.local";

/**
 * Why a database may not be used as the test site, or null when it may. Only an empty database or
 * one that holds nothing but the DEMO facility and demo logins is accepted, so the live clinic's
 * database is refused even if its address is put in by mistake.
 */
export function refusal({ tables, facilities, emails }) {
  if (!tables.includes("Facility")) return tables.length ? `the database already has ${tables.length} other tables` : null;
  const other = facilities.filter(code => code !== DEMO_FACILITY);
  if (other.length) return `it holds facility ${other.join(", ")}, not only the ${DEMO_FACILITY} test facility`;
  const people = emails.filter(email => email !== BOOTSTRAP_ADMIN && !email.endsWith(`@${DEMO_DOMAIN}`));
  if (people.length) return `it holds ${people.length} login(s) that are not demo logins`;
  return null;
}

async function inspect(client) {
  const tables = (await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'`)).rows.map(row => row.table_name);
  if (!tables.includes("Facility")) return { tables, facilities: [], emails: [] };
  const facilities = (await client.query(`SELECT code FROM "Facility"`)).rows.map(row => row.code);
  const emails = tables.includes("User") ? (await client.query(`SELECT email FROM "User"`)).rows.map(row => row.email) : [];
  return { tables, facilities, emails };
}

const passwordHash = password => {
  const salt = randomBytes(24);
  return `scrypt$${salt.toString("base64url")}$${scryptSync(password, salt, 64).toString("base64url")}`;
};

async function main(command) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL (the test database) is not set");
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const why = refusal(await inspect(client));
    if (why) throw new Error(`Refusing to use this database as the test site: ${why}.`);
    if (command === "check") { console.log("Test database accepted: empty or test-site data only."); return; }
    if (command !== "users") throw new Error("Use: demo-site.mjs check | users");
    const password = (process.env.DEMO_PASSWORD || "").trim();
    if (password.length < 16) throw new Error("DEMO_PASSWORD must contain at least 16 characters");
    const facility = (await client.query(`SELECT id FROM "Facility" WHERE code = $1`, [DEMO_FACILITY])).rows[0];
    if (!facility) throw new Error(`Run the bootstrap with FACILITY_CODE=${DEMO_FACILITY} first`);
    for (const [name, displayName, roleCode] of DEMO_ROLES) {
      const email = `${name}@${DEMO_DOMAIN}`;
      const role = (await client.query(`SELECT id FROM "Role" WHERE code = $1`, [roleCode])).rows[0];
      if (!role) throw new Error(`Role ${roleCode} is missing; run the bootstrap first`);
      const user = (await client.query(
        `INSERT INTO "User" ("id", "facilityId", "email", "displayName", "passwordHash", "mustChangePassword", "passwordChangedAt", "updatedAt")
         VALUES (gen_random_uuid(), $1, $2, $3, $4, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
         ON CONFLICT ("facilityId", "email") DO UPDATE SET "passwordHash" = EXCLUDED."passwordHash", "updatedAt" = CURRENT_TIMESTAMP
         RETURNING id`, [facility.id, email, displayName, passwordHash(password)])).rows[0];
      await client.query(`INSERT INTO "UserRole" ("userId", "roleId") VALUES ($1, $2) ON CONFLICT DO NOTHING`, [user.id, role.id]);
    }
    console.log(`Demo logins ready at facility ${DEMO_FACILITY}: ${DEMO_ROLES.map(([name]) => `${name}@${DEMO_DOMAIN}`).join(", ")}`);
  } finally {
    await client.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main(process.argv[2]);
