import { describe, expect, it } from "vitest";
import { suggestStaff } from "../src/lib/staff-suggestions.ts";

const staff = [
  { name: "ZZ Ada Moss", email: "zz-ada@rlpackaging.ca" },
  { name: "ZZ Bo Adair", email: "zz-bo@rlpackaging.ca" },
  { name: "ZZ Cy Lund", email: "cy@rlpackaging.ca" },
];
const emails = (...args: Parameters<typeof suggestStaff>) =>
  suggestStaff(...args).map((s) => s.email);

describe("suggestStaff", () => {
  it("suggests everyone before anything is typed, the signed-in user first", () => {
    expect(emails(staff, "", { me: "CY@rlpackaging.ca" })).toEqual([
      "cy@rlpackaging.ca",
      "zz-ada@rlpackaging.ca",
      "zz-bo@rlpackaging.ca",
    ]);
  });

  it("matches part of a name or of the email before the @", () => {
    expect(emails(staff, " ADA")).toEqual(["zz-ada@rlpackaging.ca", "zz-bo@rlpackaging.ca"]);
    expect(emails(staff, "zz-b")).toEqual(["zz-bo@rlpackaging.ca"]);
  });

  it("does not match the domain everyone shares", () => {
    expect(emails(staff, "rlpack")).toEqual([]);
  });

  it("matches a typed email from its start, so another's ending in it is not offered", () => {
    expect(emails(staff, "cy@rl")).toEqual(["cy@rlpackaging.ca"]);
    expect(emails(staff, "bo@rlpackaging.ca")).toEqual([]);
  });

  it("leaves out those already chosen", () => {
    expect(emails(staff, "zz", { exclude: ["zz-ada@rlpackaging.ca"] })).toEqual([
      "zz-bo@rlpackaging.ca",
      "cy@rlpackaging.ca",
    ]);
  });
});
