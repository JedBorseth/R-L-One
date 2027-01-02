import { isSave, RPC_PERMISSIONS, type RpcName } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { allActions, whyNot } from "../src/server/mcp/actions.ts";
import { READ_ONLY_CONNECTION } from "../src/server/mcp/server.ts";
import { as, callTool, handlerAs, refused, staff, toolJson, zz } from "./support/mcp.ts";

const RPC_NAMES = Object.keys(RPC_PERMISSIONS) as Array<RpcName>;
const admin = as("admin");

const namesOf = (actions: ReadonlyArray<{ name: string }>) => actions.map((a) => a.name);

describe("the rest of RL One, through findActions", () => {
  it("describes every staff RPC, from the API reference", () => {
    const missing = RPC_NAMES.filter((name) => !allActions().get(name)?.what);
    expect(missing).toEqual([]);
  });

  it("finds an action by what it does, gives its input, and runs it", async () => {
    const { actions } = await toolJson(admin, "findActions", { search: "add a supplier" });
    expect(namesOf(actions)).toContain("createSupplier");
    const [action] = await toolJson(admin, "findActions", { names: ["createSupplier"] });
    expect(action).toMatchObject({ kind: "change", input: { type: "object" } });
    expect(action.input.required).toEqual(["code", "name"]);

    const code = zz();
    const input = { code, name: "ZZ MCP Supplier" };
    await toolJson(admin, "runChange", { name: "createSupplier", input });
    expect(await toolJson(admin, "getSupplier", { code })).toMatchObject(input);
  });

  it("offers and runs only what the person's roles allow", async () => {
    const floor = as("shopfloor");
    const { actions } = await toolJson(floor, "findActions", { search: "supplier" });
    expect(namesOf(actions)).not.toContain("createSupplier");
    const change = { name: "createSupplier", input: { code: zz(), name: "ZZ" } };
    await refused(floor, "runChange", change, '"purchasing.edit"');
  });

  it("keeps lookups and changes apart", async () => {
    // A lookup is not asked about first, so a change must never pass for one.
    const change = { name: "createSupplier", input: { code: zz(), name: "ZZ" } };
    await refused(admin, "runLookup", change, "runChange");
    await refused(admin, "runChange", { name: "listDrivers" }, "runLookup");

    const readOnly = handlerAs(() => staff(["admin"], ["offline_access"]));
    expect(await callTool(readOnly, "runChange", change)).toEqual({
      isError: true,
      text: READ_ONLY_CONNECTION,
    });
    await refused(readOnly, "getSupplier", { code: change.input.code }, "NotFound");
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

  it.each(["issueInvoices", "createCreditOnAccount", "emailQuote", "decideQuote", "deleteQuote"])(
    "refuses an admin what is only done on screen, and says so: %s",
    async (name) => {
      await refused(admin, "runChange", { name, input: {} }, "on its screen");
    },
  );

  it("says of an action found that it is only done on screen", async () => {
    const [action] = await toolJson(admin, "findActions", { names: ["issueInvoices"] });
    expect(action).toHaveProperty("onScreenOnly");
  });
});
