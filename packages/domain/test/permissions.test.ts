import { describe, expect, it } from "vitest";
import { roleLabelsWith } from "../src/Permissions.ts";

describe("roleLabelsWith", () => {
  it("names the roles that may adjust stock, narrowest first", () => {
    expect(roleLabelsWith("stock.adjust")).toEqual(["Purchasing / Stores", "Manager", "Admin"]);
  });

  it("names only Admin for managing users", () => {
    expect(roleLabelsWith("users.manage")).toEqual(["Admin"]);
  });
});
