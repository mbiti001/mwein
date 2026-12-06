import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { clinicSeedRows } from "./clinic-registry";

type Client = Prisma.TransactionClient | typeof db;

/**
 * The facility's clinic registry. A facility created after the migration gets the seed rows
 * the first time the registry is read; existing rows are never overwritten.
 */
export async function facilityClinics(client: Client, facilityId: string) {
  const rows = await client.clinicService.findMany({ where: { facilityId }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
  if (rows.length) return rows;
  await client.clinicService.createMany({ data: clinicSeedRows(facilityId), skipDuplicates: true });
  return client.clinicService.findMany({ where: { facilityId }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
}
