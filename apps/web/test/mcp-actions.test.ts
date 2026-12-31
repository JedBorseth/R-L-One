import { isSave, RPC_PERMISSIONS, type RpcName } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { allActions, whyNot } from "../src/server/mcp/actions.ts";
import { READ_ONLY_CONNECTION } from "../src/server/mcp/server.ts";
import { callTool, handlerAs, staff, toolJson, zz } from "./support/mcp.ts";

const RPC_NAMES = Object.keys(RPC_PERMISSIONS) as Array<RpcName>;
const admin = handlerAs(() => staff(["admin"]));

describe("the rest of RL One, through findActions", () => {
  it("describes every staff RPC, from the API reference", () => {
    const missing = RPC_NAMES.filter((name) => !allActions().get(name)?.what);
    expect(missing).toEqual([]);
  });

  it("finds an action by what it does, gives its input, and runs it", async () => {
    const { actions } = await toolJson(admin, "findActions", { search: "add a supplier" });
    expect(actions.map((a: { name: string }) => a.name)).toContain("createSupplier");
    const [action] = await toolJson(admin, "findActions", { names: ["createSupplier"] });
    expect(action).toMatchObject({ kind: "change", input: { type: "object" } });
    expect(action.input.required).toEqual(["code", "name"]);

    const code = zz();
    const input = { code, name: "ZZ MCP Supplier" };
    await toolJson(admin, "runChange", { name: "createSupplier", input });
    expect(await toolJson(admin, "getSupplier", { code })).toMatchObject(input);
  });

  it("offers and runs only what the person's roles allow", async () => {
    const floor = handlerAs(() => staff(["shopfloor"]));
    const { actions } = await toolJson(floor, "findActions", { search: "supplier" });
    expect(actions.map((a: { name: string }) => a.name)).not.toContain("createSupplier");
    const refused = await callTool(floor, "runChange", {
      name: "createSupplier",
      input: { code: zz(), name: "ZZ" },
    });
    expect(refused).toEqual({ isError: true, text: expect.stringContaining('"purchasing.edit"') });
  });

  it("keeps lookups and changes apart", async () => {
    // A lookup is not asked about first, so a change must never pass for one.
    const change = { name: "createSupplier", input: { code: zz(), name: "ZZ" } };
    const asLookup = await callTool(admin, "runLookup", change);
    expect(asLookup).toEqual({ isError: true, text: expect.stringContaining("runChange") });
    const asChange = await callTool(admin, "runChange", { name: "listDrivers" });
    expect(asChange).toEqual({ isError: true, text: expect.stringContaining("runLookup") });

    const readOnly = handlerAs(() => staff(["admin"], ["offline_access"]));
    expect(await callTool(readOnly, "runChange", change)).toEqual({
      isError: true,
      text: READ_ONLY_CONNECTION,
    });
    expect((await callTool(readOnly, "getSupplier", { code: change.input.code })).text).toContain(
      "NotFound",
    );
  });

  it("leaves deletes and staff access to the screens, whatever is added later", () => {
    const open = RPC_NAMES.filter(
      (name) =>
        (name.startsWith("delete") ||
          ([RPC_PERMISSIONS[name]].flat().includes("users.manage") && isSave(name))) &&
        whyNot(name) === undefined,
    );
    expect(open).toEqual([]);
  });

  it("refuses an admin what is only done on screen, and says so", async () => {
    for (const name of [
      "issueInvoices",
      "createCreditOnAccount",
      "emailQuote",
      "decideQuote",
      "deleteQuote",
    ]) {
      const refused = await callTool(admin, "runChange", { name, input: {} });
      expect(refused, name).toEqual({
        isError: true,
        text: expect.stringContaining("on its screen"),
      });
    }
    const [action] = await toolJson(admin, "findActions", { names: ["issueInvoices"] });
    expect(action).toHaveProperty("onScreenOnly");
  });
});
