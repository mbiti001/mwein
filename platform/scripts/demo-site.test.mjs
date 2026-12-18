import { describe, expect, it } from "vitest";
import { refusal } from "./demo-site.mjs";

describe("test-site database check", () => {
  it("accepts an empty database and one holding only the test facility and demo logins", () => {
    expect(refusal({ tables: [], facilities: [], emails: [] })).toBeNull();
    expect(refusal({ tables: ["Facility", "User"], facilities: ["DEMO"], emails: ["admin@mwein.local", "nurse@demo.mwein.test"] })).toBeNull();
  });
  it("refuses the live clinic's database or any other database", () => {
    expect(refusal({ tables: ["Facility", "User"], facilities: ["MMS"], emails: ["admin@mwein.local"] })).toMatch(/facility MMS/);
    expect(refusal({ tables: ["Facility", "User"], facilities: ["DEMO"], emails: ["real.person@example.com"] })).toMatch(/not demo logins/);
    expect(refusal({ tables: ["orders"], facilities: [], emails: [] })).toMatch(/other tables/);
  });
});
