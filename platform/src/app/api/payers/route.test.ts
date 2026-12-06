import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ permission: vi.fn(), transaction: vi.fn(), create: vi.fn(), findMany: vi.fn(), audit: vi.fn(), payer: vi.fn(), rule: vi.fn() }));
vi.mock("@/lib/auth", () => ({ requirePermission: mocks.permission }));
vi.mock("@/lib/audit", () => ({ appendAudit: mocks.audit }));
vi.mock("@/lib/disclosure-audit", () => ({ recordDisclosure: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction, payerRecord: { findMany: mocks.findMany } } }));
import { GET, POST } from "./route";
import { POST as POST_RULE } from "./[id]/rules/route";

const actor = { id: "finance", facilityId: "facility-a", sessionId: "session" };
beforeEach(() => {
  vi.resetAllMocks();
  mocks.permission.mockResolvedValue(actor);
  mocks.create.mockImplementation(async ({ data }) => ({ id: "payer", ...data }));
  mocks.rule.mockImplementation(async ({ data }) => ({ id: "rule", ...data }));
  mocks.transaction.mockImplementation(async (callback) => callback({ payerRecord: { create: mocks.create, findFirst: mocks.payer }, payerContributionRule: { create: mocks.rule } }));
});
const post = (body: unknown) => POST(new Request("https://test", { method: "POST", body: JSON.stringify(body) }));
const postRule = (body: unknown) => POST_RULE(new Request("https://test", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: "payer" }) });

describe("payer register", () => {
  it("lists only the caller's facility payers", async () => {
    mocks.findMany.mockResolvedValue([]);
    await GET();
    expect(mocks.findMany.mock.calls[0][0].where).toEqual({ facilityId: "facility-a" });
  });

  it("requires payers.manage to register a payer", async () => {
    mocks.permission.mockRejectedValue(Object.assign(new Error("Denied"), { status: 403 }));
    expect((await post({ code: "JUBILEE", name: "Synthetic insurer", type: "PRIVATE_INSURER" })).status).toBe(403);
    expect(mocks.permission).toHaveBeenCalledWith("payers.manage");
  });

  it("registers a private insurer and refuses a second SHA or an SHA type", async () => {
    expect((await post({ code: "synth-ins", name: "Synthetic insurer", type: "PRIVATE_INSURER" })).status).toBe(201);
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ facilityId: "facility-a", code: "SYNTH-INS", createdById: "finance" });
    expect((await post({ code: "SHA", name: "Duplicate", type: "PRIVATE_INSURER" })).status).toBe(422);
    expect((await post({ code: "SHA2", name: "Duplicate", type: "SHA" })).status).toBe(422);
  });
});

describe("contribution rules", () => {
  it("needs a contract evidence reference and a governed reason", async () => {
    mocks.payer.mockResolvedValue({ id: "payer", code: "SHA", type: "SHA" });
    expect((await postRule({ reason: "NOT_COVERED", evidenceReference: "Contract B3 clause" })).status).toBe(422);
    expect((await postRule({ reason: "ABOVE_BENEFIT_LIMIT" })).status).toBe(422);
    const response = await postRule({ reason: "ABOVE_BENEFIT_LIMIT", fund: "ECCIF", evidenceReference: "Synthetic contract reference" });
    expect(response.status).toBe(201);
    expect(mocks.rule.mock.calls[0][0].data).toMatchObject({ approvedById: "finance", fund: "ECCIF" });
    expect(mocks.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "PAYER_CONTRIBUTION_RULE_APPROVED" }));
  });

  it("refuses an SHA fund on a non-SHA payer and foreign payers", async () => {
    mocks.payer.mockResolvedValue({ id: "payer", code: "INS", type: "PRIVATE_INSURER" });
    expect((await postRule({ reason: "SCHEME_COPAY", fund: "PHF", evidenceReference: "Scheme rules" })).status).toBe(422);
    mocks.payer.mockResolvedValue(null);
    expect((await postRule({ reason: "SCHEME_COPAY", evidenceReference: "Scheme rules" })).status).toBe(404);
  });
});
