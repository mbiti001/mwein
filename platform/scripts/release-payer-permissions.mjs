import { PrismaClient } from "@prisma/client";

// Explicit role map, reviewed before release. Registers payers.manage and grants it only
// to finance managers. Billing staff record cover and splits under billing.write.
const grants = { "payers.manage": ["FINANCE_MANAGER"] };
const db = new PrismaClient();
try {
  if (process.env.APPROVE_PAYER_ROLE_MAP !== "true") throw new Error("Review the documented payer role map and set APPROVE_PAYER_ROLE_MAP=true to provision");
  await db.$transaction(async tx => {
    for (const [code, roleCodes] of Object.entries(grants)) {
      const roles = await tx.role.findMany({ where: { code: { in: roleCodes } } });
      if (roles.length !== roleCodes.length) throw new Error("Expected roles missing; refusing incomplete provisioning");
      const permission = await tx.permission.upsert({ where: { code }, update: {}, create: { code, description: "Register payers and approve patient-contribution rules" } });
      await tx.rolePermission.deleteMany({ where: { permissionId: permission.id, roleId: { notIn: roles.map(role => role.id) } } });
      for (const role of roles) await tx.rolePermission.upsert({ where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } }, update: {}, create: { roleId: role.id, permissionId: permission.id } });
    }
  });
  console.log("Reviewed payer role definitions synchronized; no users assigned or credentials changed.");
} finally { await db.$disconnect(); }
