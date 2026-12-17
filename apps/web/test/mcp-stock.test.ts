import { businessDate, type Role } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { addDays } from "../src/lib/format.ts";
import { callRpc, callTool, handlerAs, pool, staff, toolJson, zz } from "./support/mcp.ts";

// Stock's tools over the real handlers, each narrowed to this run's own ZZ parts.

const today = businessDate();
const as = (...roles: ReadonlyArray<Role>) => handlerAs(() => staff(roles));
const stores = as("purchasing");

const newPart = (kind: "other" | "board", fields: object = {}) =>
  callRpc(["admin"], "createPart", {
    kind,
    ...(kind === "other" ? { partNo: zz(), description: "ZZ glue" } : {}),
    ...fields,
  });

/** Puts stock of a part on a new pallet, as a stock adjustment does. */
const putIn = (partId: number, quantity: number, fields: object = {}) =>
  callRpc(["admin"], "adjustStock", {
    partId,
    quantityDelta: quantity,
    reasonText: "ZZ opening stock",
    confirmSharedStock: true,
    ...fields,
  });

const boardGrade = async () => {
  const grade = `ZZG${zz().slice(3, 9)}`;
  const { rows } = await pool.query<{ id: number }>(
    "INSERT INTO materials (grade, description) VALUES ($1, 'ZZ MCP board') RETURNING id",
    [grade],
  );
  return { grade, materialId: rows[0]!.id };
};

describe("the stock tools", () => {
  it("find a part, where it is, and how its stock got there", async () => {
    const part = await newPart("other");
    const empty = await newPart("other");
    const location = `ZZ${zz().slice(3, 8)}`;
    await pool.query(
      `INSERT INTO reference_codes (kind, code, description, attributes)
       VALUES ('location', $1, 'ZZ rack', '{}') ON CONFLICT DO NOTHING`,
      [location],
    );
    const pallet = await putIn(part.id, 40, { locationCode: location });
    await callRpc(["admin"], "adjustStock", {
      partId: part.id,
      palletId: pallet.id,
      quantityDelta: -15,
      reasonText: "ZZ damaged",
      confirmSharedStock: true,
    });

    const found = await toolJson(stores, "pageParts", { search: part.partNo });
    expect(found).toMatchObject({
      rows: [{ id: part.id, physical: 25, free: 25, allocated: 0 }],
      next: null,
    });
    const stocked = await toolJson(stores, "pageParts", {
      search: empty.partNo,
      inStockOnly: true,
    });
    expect(stocked.rows).toEqual([]);

    const pallets = await toolJson(stores, "listPallets", { partId: part.id });
    expect(pallets).toEqual([
      expect.objectContaining({ id: pallet.id, quantity: 25, worksOrderNo: null }),
    ]);
    const here = await toolJson(stores, "locationStock", { locationCode: location });
    expect(here).toEqual([
      expect.objectContaining({ partId: part.id, pallets: 1, physical: 25, free: 25 }),
    ]);

    const movements = await toolJson(stores, "listStockMovements", { partId: part.id });
    expect(
      movements.map((m: Record<string, unknown>) => [m.quantityDelta, m.stockAfter, m.reasonText]),
    ).toEqual([
      [-15, 25, "ZZ damaged"],
      [40, 40, "ZZ opening stock"],
    ]);
    const before = { partId: part.id, to: addDays(today, -1) };
    expect(await toolJson(stores, "listStockMovements", before)).toEqual([]);
    const within = { partId: part.id, from: today, to: today, type: "adjustment" };
    expect(await toolJson(stores, "listStockMovements", within)).toHaveLength(2);
  });

  it("set a part's minimum, which then lists it as due a re-order", async () => {
    const part = await newPart("other");
    await putIn(part.id, 40);
    const range = { partFrom: part.partNo, partTo: part.partNo };
    expect(await toolJson(stores, "minimumStockList", range)).toEqual([]);

    // Its cost and the rest are not this tool's to change.
    const cost = await callTool(stores, "setPartMinimums", { id: part.id, sheetCost: 9 });
    expect(cost.text).toContain("Invalid arguments");

    const levels = { id: part.id, minStock: 100, reorderLevel: 150 };
    const refused = await callTool(as("sales"), "setPartMinimums", levels);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('"stock.edit"');
    const changed = await toolJson(stores, "setPartMinimums", levels);
    expect(changed).toMatchObject({
      minStock: 100,
      reorderLevel: 150,
      description: "ZZ glue",
      physical: 40,
      active: true,
    });
    expect(await toolJson(stores, "minimumStockList", range)).toEqual([
      expect.objectContaining({ partId: part.id, free: 40, shortfall: 60, toReorder: true }),
    ]);

    // One left out stays, and 0 turns a level off.
    const lower = await toolJson(stores, "setPartMinimums", { id: part.id, minStock: 10 });
    expect(lower).toMatchObject({ minStock: 10, reorderLevel: 150 });
    await toolJson(stores, "setPartMinimums", { id: part.id, reorderLevel: 0 });
    expect(await toolJson(stores, "minimumStockList", range)).toEqual([]);
    expect(await toolJson(stores, "minimumStockList", { ...range, mode: "all" })).toEqual([
      expect.objectContaining({ partId: part.id, toReorder: false }),
    ]);
  });

  it("list stock sheets due a re-order, leaving out those with enough", async () => {
    const { grade, materialId } = await boardGrade();
    const sheet = (deckle16ths: number, minStock: number) =>
      newPart("board", {
        materialId,
        deckle16ths,
        chop16ths: 1536,
        isStockBoard: true,
        minStock,
      });
    const short = await sheet(768, 100);
    const plenty = await sheet(960, 10);
    await putIn(short.id, 30);
    await putIn(plenty.id, 30);

    // Every size RL One has due a re-order, other tests' among them: too many to return only
    // if those pile up, which the tool then says.
    const due = await callTool(stores, "listStockBoard", {});
    if (due.isError) expect(due.text).toContain("too large");
    else {
      const ours = JSON.parse(due.text).filter((l: { grade: string }) => l.grade === grade);
      expect(ours).toEqual([
        expect.objectContaining({
          partId: short.id,
          level: "below_min",
          available: 30,
          reorderSheets: 70,
        }),
      ]);
    }
    // One grade's sizes come from pageParts.
    const sizes = await toolJson(stores, "pageParts", { search: grade, stockBoardOnly: true });
    expect(new Set(sizes.rows.map((p: { id: number }) => p.id))).toEqual(
      new Set([short.id, plenty.id]),
    );
  });

  it("weigh one customer's stock against their orders", async () => {
    const customer = async (ordered: number) => {
      const customerCode = zz();
      await pool.query("INSERT INTO customers (code, name) VALUES ($1, 'ZZ MCP Customer')", [
        customerCode,
      ]);
      const itemNo = `ZZP${zz().slice(3)}`;
      const { rows: parts } = await pool.query<{ id: number }>(
        `WITH s AS (INSERT INTO specs (item_no, customer_code) VALUES ($1, $2) RETURNING id),
              v AS (INSERT INTO spec_versions (spec_id, version_no, status, description)
                    SELECT id, 1, 'approved', 'ZZ box' FROM s RETURNING id)
         INSERT INTO parts (part_no, kind, description, spec_version_id, customer_code)
         SELECT $1, 'finished', 'ZZ box', id, $2 FROM v RETURNING id`,
        [itemNo, customerCode],
      );
      const partId = parts[0]!.id;
      const { rows: orders } = await pool.query<{ order_no: number }>(
        `INSERT INTO sales_orders (order_no, customer_code)
         VALUES (next_number('sales_order'), $1) RETURNING order_no`,
        [customerCode],
      );
      await pool.query(
        `INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
         VALUES ($1, 1, $2, 'sales_only', $3, 2, $4)`,
        [orders[0]!.order_no, partId, ordered, addDays(today, 7)],
      );
      await putIn(partId, 300);
      return { customerCode, partId, orderNo: orders[0]!.order_no };
    };
    const ours = await customer(500);
    await customer(100);
    const status = await toolJson(as("shopfloor"), "customerStockStatus", {
      customerCode: ours.customerCode,
    });
    expect(status).toEqual([
      expect.objectContaining({
        partId: ours.partId,
        physical: 300,
        ordered: 500,
        balance: -200,
        orders: [expect.objectContaining({ orderNo: ours.orderNo, outstanding: 500 })],
      }),
    ]);
  });
});
