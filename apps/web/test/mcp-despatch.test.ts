import { businessDate, type Role } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { addDays } from "../src/lib/format.ts";
import { trimTripBoard } from "../src/server/mcp/tools/despatch.ts";
import { callRpc, callTool, handlerAs, pool, staff, toolJson, zz } from "./support/mcp.ts";

const as = (...roles: ReadonlyArray<Role>) => handlerAs(() => staff(roles));
// Planning plans deliveries; read-only staff look.
const planner = as("production");
const looker = as("readonly");
const today = businessDate();

// biome-ignore lint/suspicious/noExplicitAny: rows of a tool's JSON, checked by each test.
type Row = any;

const insert = async (sql: string, values: ReadonlyArray<unknown>): Promise<number> =>
  (await pool.query<{ id: number }>(sql, [...values])).rows[0]!.id;

/** A customer whose goods go by `deliveryMethod`, with a finished part of its own. */
const customer = async (deliveryMethod = "own_truck") => {
  const code = zz();
  const taxCode = zz();
  await pool.query(
    `INSERT INTO reference_codes (kind, code, description, attributes)
     VALUES ('tax_code', $1, 'ZZ tax', '{"ratePct": 5}')`,
    [taxCode],
  );
  await pool.query(
    `INSERT INTO customers (code, name, tax_code, delivery_method, call_ahead)
     VALUES ($1, 'ZZ MCP Deliveries', $2, $3, true)`,
    [code, taxCode, deliveryMethod],
  );
  return { code, partId: await part(code) };
};

/** A finished part, with the spec it is made to. */
const part = async (customerCode: string) => {
  const specId = await insert(
    "INSERT INTO specs (item_no, customer_code) VALUES ($1, $2) RETURNING id",
    [zz(), customerCode],
  );
  const versionId = await insert(
    `INSERT INTO spec_versions (spec_id, version_no, status, description)
     VALUES ($1, 1, 'approved', 'ZZ box') RETURNING id`,
    [specId],
  );
  return insert(
    `INSERT INTO parts (part_no, kind, description, spec_version_id, customer_code)
     VALUES ($1, 'finished', 'ZZ box', $2, $3) RETURNING id`,
    [zz(), versionId, customerCode],
  );
};

/** The next document number of a series, as the backend draws it. */
const nextNo = (series: "sales_order" | "job") => insert("SELECT next_number($1) AS id", [series]);

/** An open order line for 100 due on `dueOn`. */
const orderLine = async (customerCode: string, partId: number, dueOn: string) => {
  const orderNo = await nextNo("sales_order");
  await pool.query(
    "INSERT INTO sales_orders (order_no, customer_code, customer_po) VALUES ($1, $2, 'ZZ-PO')",
    [orderNo, customerCode],
  );
  const id = await insert(
    `INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
     VALUES ($1, 1, $2, 'sales_and_works', 100, 2, $3) RETURNING id`,
    [orderNo, partId, dueOn],
  );
  return { id, orderNo };
};

/** The line's job, due when the line is. */
const job = async (lineId: number, status = "open") => {
  const woNo = await nextNo("job");
  await pool.query(
    `INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on, status)
     SELECT $1, id, part_id, quantity, due_on, $3 FROM sales_order_lines WHERE id = $2`,
    [woNo, lineId, status],
  );
  return woNo;
};

const stock = (partId: number, quantity: number) =>
  pool.query("INSERT INTO pallets (part_id, quantity) VALUES ($1, $2)", [partId, quantity]);

/** A truck with a usual driver. */
const truck = async () => {
  const driver = await callRpc(["admin"], "saveDriver", { code: zz(), name: "ZZ Driver" });
  return callRpc(["admin"], "saveTruck", {
    code: zz(),
    name: "ZZ Truck",
    floorSpots: 10,
    maxWeightLb: 10_000,
    usualDriverCode: driver.code,
  });
};

/** A confirmed despatch note for a new order of the customer's, with stock to ship it. */
const despatch = async (c: { code: string; partId: number }, dueOn: string = today) => {
  const line = await orderLine(c.code, c.partId, dueOn);
  await stock(c.partId, 100);
  const note = await callRpc(["production"], "createDespatch", {
    customerCode: c.code,
    lines: [{ salesOrderLineId: line.id, quantity: 100 }],
  });
  return { ...line, despatchNo: note.despatchNo as number, lines: note.lines as Row[] };
};

const refusedFor = async (handler: ReturnType<typeof as>, name: string, args: object) => {
  const answer = await callTool(handler, name, args);
  expect(answer.isError, name).toBe(true);
  expect(answer.text).toContain('"despatch.edit"');
};

describe("the MCP despatch tools: what is due", () => {
  it("give the week's deliveries at risk: on no trip", async () => {
    const c = await customer();
    const short = await orderLine(c.code, c.partId, addDays(today, 7));
    const later = await orderLine(c.code, c.partId, addDays(today, 8));
    const overdue = await orderLine(c.code, c.partId, addDays(today, -1));
    const inStock = await part(c.code);
    await stock(inStock, 100);
    const covered = await orderLine(c.code, inStock, today);
    const { code: truckCode } = await truck();
    const trip = await toolJson(planner, "createTrip", { tripDate: today, truckCode });
    await toolJson(planner, "planOrderLines", {
      tripNo: trip.tripNo,
      salesOrderLineIds: [covered.id],
    });
    const mine = (rows: Row[]) =>
      rows.filter((r) => r.customerCode === c.code).map((r) => r.salesOrderLineId);

    // Left out, the range is today to 7 days on: not tomorrow week, not what is overdue.
    const rows: Row[] = await toolJson(looker, "deliverySchedule");
    expect(mine(rows).sort()).toEqual([short.id, covered.id].sort());
    expect(rows.find((r) => r.salesOrderLineId === covered.id)).toMatchObject({
      covered: true,
      late: false,
      tripNo: trip.tripNo,
    });
    const unplanned = await toolJson(looker, "deliverySchedule", { planned: "unplanned" });
    expect(mine(unplanned)).toEqual([short.id]);

    // An earlier `from` adds what is overdue, marked late; `to` keeps its default.
    const since: Row[] = await toolJson(looker, "deliverySchedule", { from: addDays(today, -1) });
    expect(mine(since)).toContain(overdue.id);
    expect(mine(since)).not.toContain(later.id);
    expect(since.find((r) => r.salesOrderLineId === overdue.id)).toMatchObject({ late: true });
  });

  it("call a delivery late when stock is short and its job is planned to finish after it", async () => {
    const c = await customer("carrier");
    const due = addDays(today, 3);
    const line = await orderLine(c.code, c.partId, due);
    const woNo = await job(line.id);
    const machine = `ZZ${zz().slice(3, 7)}`;
    await pool.query(
      "INSERT INTO machines (code, description) VALUES ($1, 'ZZ machine') ON CONFLICT DO NOTHING",
      [machine],
    );
    const plan = (day: string) =>
      pool.query("UPDATE job_operations SET planned_on = $2 WHERE wo_no = $1", [woNo, day]);
    await pool.query("INSERT INTO job_operations (wo_no, seq, machine_code) VALUES ($1, 10, $2)", [
      woNo,
      machine,
    ]);
    const row = async () =>
      ((await toolJson(looker, "deliverySchedule")) as Row[]).find(
        (r) => r.salesOrderLineId === line.id,
      );
    await plan(due);
    expect(await row()).toMatchObject({ late: false, covered: false, worksOrderNo: woNo });
    await plan(addDays(due, 1));
    // A carrier takes it, so being on no trip is not a fault.
    expect(await row()).toMatchObject({ late: true, deliveryMethod: "carrier", tripNo: null });
    await stock(c.partId, 100);
    expect(await row()).toMatchObject({ late: false, covered: true });
  });
});

describe("the MCP despatch tools: moving due dates", () => {
  it("move a line and its live job, or one instalment alone", async () => {
    const c = await customer();
    const line = await orderLine(c.code, c.partId, today);
    const finished = await orderLine(c.code, c.partId, today);
    const called = await orderLine(c.code, c.partId, today);
    const woNo = await job(line.id);
    const doneWoNo = await job(finished.id, "complete");
    const calledWoNo = await job(called.id);
    const callOff = await insert(
      `INSERT INTO sales_order_call_offs (sales_order_line_id, seq, due_on, quantity)
       VALUES ($1, 1, $2, 100) RETURNING id`,
      [called.id, today],
    );
    // The id an instalment is moved by comes from listDespatchableLines.
    const rows: Row[] = await toolJson(looker, "listDespatchableLines", {
      customerCode: c.code,
      includeWithoutStock: true,
    });
    expect(rows.find((r) => r.salesOrderLineId === called.id)).toMatchObject({
      callOffId: callOff,
    });

    const dueOn = addDays(today, 5);
    const move = {
      dueOn,
      targets: [
        { salesOrderLineId: line.id },
        { salesOrderLineId: finished.id },
        { salesOrderLineId: called.id, callOffId: callOff },
      ],
    };
    await refusedFor(looker, "rescheduleDeliveries", move);
    // Planning moves them, but only saying why.
    const unexplained = await callTool(planner, "rescheduleDeliveries", move);
    expect(unexplained.isError).toBe(true);
    expect(unexplained.text).toContain("say why the date moves");
    expect(
      await toolJson(planner, "rescheduleDeliveries", { ...move, reason: "capacity" }),
    ).toEqual({ moved: 3 });

    const dates = async (sql: string, ids: number[]) =>
      (await pool.query<{ due: string }>(sql, [ids])).rows.map((r) => r.due);
    expect(
      await dates(
        "SELECT due_on::text AS due FROM sales_order_lines WHERE id = ANY($1) ORDER BY id",
        [line.id, finished.id, called.id],
      ),
    ).toEqual([dueOn, dueOn, today]);
    // The live job follows; the finished one and the instalment's line's job stay.
    expect(
      await dates(
        "SELECT due_on::text AS due FROM works_orders WHERE wo_no = ANY($1) ORDER BY wo_no",
        [woNo, doneWoNo, calledWoNo],
      ),
    ).toEqual([dueOn, today, today]);
    expect(
      await dates("SELECT due_on::text AS due FROM sales_order_call_offs WHERE id = ANY($1)", [
        callOff,
      ]),
    ).toEqual([dueOn]);

    // One closed line and nothing moves.
    await pool.query("UPDATE sales_order_lines SET status = 'complete' WHERE id = $1", [
      finished.id,
    ]);
    const closed = await callTool(planner, "rescheduleDeliveries", {
      dueOn: today,
      reason: "capacity",
      targets: [{ salesOrderLineId: line.id }, { salesOrderLineId: finished.id }],
    });
    expect(closed.isError).toBe(true);
    expect(closed.text).toContain("InvalidState");
    expect(
      await dates("SELECT due_on::text AS due FROM sales_order_lines WHERE id = ANY($1)", [
        line.id,
      ]),
    ).toEqual([dueOn]);
  });
});

describe("the MCP despatch tools: trips", () => {
  it("give a day's trips, and only the first BOLs waiting with how many more there are", async () => {
    expect(await toolJson(looker, "getTripBoard")).toMatchObject({ date: today });

    const board = (n: number) =>
      ({
        date: today,
        trips: [],
        waiting: Array.from({ length: n }, (_, i) => ({ despatchNo: i + 1 })),
      }) as unknown as Parameters<typeof trimTripBoard>[0];
    expect(trimTripBoard(board(50))).toEqual(board(50));
    const cut = trimTripBoard(board(1300));
    expect(cut.waiting).toEqual(board(50).waiting);
    expect(cut).toMatchObject({
      waitingTotal: 1300,
      waitingNote: expect.stringContaining("1250 more are left out"),
    });
  });

  it("plan a trip: truck, driver, stops, order lines and the call-ahead", async () => {
    const c = await customer();
    const lorry = await truck();
    expect(await toolJson(looker, "listTrucks")).toContainEqual(
      expect.objectContaining({ code: lorry.code, usualDriverCode: lorry.usualDriverCode }),
    );
    expect(await toolJson(looker, "listDrivers")).toContainEqual(
      expect.objectContaining({ code: lorry.usualDriverCode, name: "ZZ Driver" }),
    );
    const first = await despatch(c);
    const second = await despatch(c);
    const waiting = async () =>
      // The whole list, not the tool's first 50: the database may hold others of today's.
      ((await callRpc(["production"], "getTripBoard", { date: today })).waiting as Row[])
        .filter((s) => s.customerCode === c.code)
        .map((s) => s.despatchNo);
    expect(await waiting()).toEqual([first.despatchNo, second.despatchNo]);

    const newTrip = {
      tripDate: today,
      truckCode: lorry.code,
      despatchNos: [first.despatchNo],
    };
    await refusedFor(looker, "createTrip", newTrip);
    const { tripNo, ...trip } = await toolJson(planner, "createTrip", newTrip);
    expect(trip).toMatchObject({ status: "planned", driverCode: lorry.usualDriverCode });
    const read = () => toolJson(looker, "getTrip", { tripNo });
    const stops = async () => ((await read()).stops as Row[]).map((s) => s.despatchNo);
    expect(await stops()).toEqual([first.despatchNo]);
    expect(await waiting()).toEqual([second.despatchNo]);

    const called = { tripNo, despatchNo: first.despatchNo, called: true };
    await refusedFor(looker, "setStopCalled", called);
    await toolJson(planner, "setStopCalled", called);
    expect((await read()).stops[0]).toMatchObject({
      callAhead: true,
      calledAt: expect.any(String),
    });

    const inOrder = {
      tripNo,
      stops: [{ despatchNo: second.despatchNo, spots: 2 }, { despatchNo: first.despatchNo }],
    };
    await refusedFor(looker, "setTripStops", inOrder);
    await toolJson(planner, "setTripStops", inOrder);
    expect(await stops()).toEqual([second.despatchNo, first.despatchNo]);
    // One left out comes off and waits again; the other keeps the spots set for it.
    const one = await toolJson(planner, "setTripStops", {
      tripNo,
      stops: [{ despatchNo: second.despatchNo }],
    });
    expect(one.stops).toEqual([
      expect.objectContaining({ despatchNo: second.despatchNo, spots: 2 }),
    ]);
    expect(await waiting()).toEqual([first.despatchNo]);

    const change = { tripNo, driverCode: null, notes: "ZZ back door" };
    await refusedFor(looker, "updateTrip", change);
    expect(await toolJson(planner, "updateTrip", change)).toMatchObject({
      driverCode: null,
      notes: "ZZ back door",
      truckCode: lorry.code,
    });

    const line = await orderLine(c.code, c.partId, today);
    const plan = { tripNo, salesOrderLineIds: [line.id] };
    await refusedFor(looker, "planOrderLines", plan);
    await toolJson(planner, "planOrderLines", plan);
    expect((await read()).lines).toEqual([
      expect.objectContaining({ salesOrderLineId: line.id, quantity: 100 }),
    ]);
    await toolJson(planner, "planOrderLines", { ...plan, tripNo: null });
    expect((await read()).lines).toEqual([]);

    // Outstanding trips unless asked for done ones; a trip that has left can't change.
    const numbers = async (args: object) =>
      ((await toolJson(looker, "listTrips", { truckCode: lorry.code, ...args })) as Row[]).map(
        (t) => t.tripNo,
      );
    expect(await numbers({})).toEqual([tripNo]);
    await callRpc(["production"], "setTripStatus", { tripNo, status: "dispatched" });
    const left = await callTool(planner, "updateTrip", change);
    expect(left.isError).toBe(true);
    expect(left.text).toContain("InvalidState");
    await callRpc(["production"], "setTripStatus", { tripNo, status: "done" });
    expect(await numbers({})).toEqual([]);
    expect(await numbers({ status: "done" })).toEqual([tripNo]);
  });
});

describe("the MCP despatch tools: what went out and came back", () => {
  it("find what customers sent back", async () => {
    const c = await customer();
    const sent = await despatch(c);
    await despatch(c);
    const back = await callRpc(["production"], "recordCustomerReturn", {
      despatchNo: sent.despatchNo,
      reason: "damaged",
      lines: [{ despatchLineId: sent.lines[0].id, quantity: 10, disposition: "scrap" }],
    });
    const mine = { customerCode: c.code };
    expect(await toolJson(looker, "listCustomerReturns", { ...mine, credited: false })).toEqual([
      expect.objectContaining({
        returnNo: back.returnNo,
        despatchNo: sent.despatchNo,
        reason: "damaged",
        totalQuantity: 10,
      }),
    ]);
    expect(await toolJson(looker, "listCustomerReturns", { ...mine, credited: true })).toEqual([]);
  });
});
