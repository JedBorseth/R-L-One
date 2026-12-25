import { describe, expect, it } from "vitest";
import { roleLabelsWith } from "../src/Permissions.ts";

describe("roleLabelsWith", () => {
  it("names only Admin for managing users", () => {
    expect(roleLabelsWith("users.manage")).toEqual(["Admin"]);
  });
});
