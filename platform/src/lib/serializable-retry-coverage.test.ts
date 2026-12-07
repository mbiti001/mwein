import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Every audited Serializable writer shares the facility AuditChainHead row with concurrent
// disclosure reads, so PostgreSQL can abort it with 40001 at any time. A route that calls
// db.$transaction(..., Serializable) directly must re-run it itself; otherwise use
// workflowTransaction. This guard keeps new routes from surfacing those aborts as 409s.
const SELF_RETRYING = new Set([
  "encounters/[id]/addenda/route.ts",
  "invoices/[id]/discounts/route.ts",
  "invoices/[id]/payments/route.ts",
  "orders/[id]/dispense/route.ts",
  "visits/route.ts",
  "visits/[id]/refills/route.ts",
  "clinic-documents/route.ts",
]);
// Deliberately not retried: an aborted assessment save is returned to the clinician
// (see "does not silently retry an aborted assessment transaction").
const NO_RETRY_BY_DESIGN = new Set(["service-points/route.ts"]);

function routes(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routes(full, base);
    return entry.name === "route.ts" ? [path.relative(base, full).split(path.sep).join("/")] : [];
  });
}

describe("Serializable transaction retry coverage", () => {
  const root = "src/app/api";
  const bare = routes(root).filter(route => /db\.\$transaction\([\s\S]*?TransactionIsolationLevel\.Serializable/.test(readFileSync(path.join(root, route), "utf8")));

  it("routes with a bare Serializable transaction retry it themselves or are excepted by design", () => {
    expect(bare.filter(route => !SELF_RETRYING.has(route) && !NO_RETRY_BY_DESIGN.has(route))).toEqual([]);
  });
  it("the self-retrying list stays accurate", () => {
    for (const route of SELF_RETRYING) {
      const source = readFileSync(path.join(root, route), "utf8");
      expect(source, route).toMatch(/isRetryableTransactionConflict|retryDocumentTransaction/);
    }
  });
});
