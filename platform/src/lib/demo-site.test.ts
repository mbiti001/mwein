import { describe, expect, it } from "vitest";
import { isDemoSite } from "./demo-site";

describe("isDemoSite", () => {
  it("is on only when the deployment is marked as the demo test site", () => {
    expect(isDemoSite({ DEPLOYMENT_PURPOSE: "demo" })).toBe(true);
    expect(isDemoSite({ DEPLOYMENT_PURPOSE: " Demo " })).toBe(true);
    expect(isDemoSite({})).toBe(false);
    expect(isDemoSite({ DEPLOYMENT_PURPOSE: "production" })).toBe(false);
  });
});
