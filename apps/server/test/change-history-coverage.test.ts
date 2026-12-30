import { expect, layer } from "@effect/vitest";
import {
  CALLER_HEADER,
  type CustomerCode,
  HISTORY_AREA_TABLES,
  HISTORY_ROOT_TABLES,
  type HistoryArea,
  type IsoDate,
  RlOneRpcs,
  type Role,
  STAFF_USER_HEADER,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcClient, RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

/** Codes at most 6 long (machines). */
const short = () => zz("").slice(0, 6);

/** A Monday of a year no other test uses. */
const monday = () => {
  const day = new Date(Date.UTC(2050 + Math.floor(Math.random() * 40), 0, 1));
  day.setUTCDate(day.getUTCDate() + Math.floor(Math.random() * 300));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10) as IsoDate;
};

const client = RpcTest.makeClient(RlOneRpcs);

/** The newest changes of an area whose label or fields mention `text`. */
const areaChanges = (area: HistoryArea, text: string, roles?: ReadonlyArray<Role>) =>
  Effect.gen(function* () {
    const read = (yield* client).listAreaHistory({ area, limit: 200 });
    const page = yield* roles === undefined ? read : read.pipe(asRoles(roles));
    return page.entries.filter(
      (e) =>
        e.label?.includes(text) ||
        e.recordId === text ||
        e.fields.some((f) => f.before?.includes(text) || f.after?.includes(text)),
    );
  });

const steps = (
  entries: ReadonlyArray<{ action: string; table: string; label: string | null }>,
): Array<[string, string, string | null]> => entries.map((e) => [e.action, e.table, e.label]);

layer(testLayer(RpcHandlers), { timeout: 30_000 })("history of every save", (it) => {
  it.effect("names every recorded row by something Postgres can work out", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const tables = yield* sql<{ name: string; label: string | null; root: string | null }>`
        SELECT table_name AS name, label_column AS label, root_expr AS root
        FROM change_history_tables`;
      for (const { name, label, root } of tables) {
        for (const expression of [label, root]) {
          if (expression === null || /^[a-z_][a-z0-9_]*$/.test(expression)) continue;
          yield* sql.unsafe(`SELECT (${expression.replaceAll("$1", "'{}'::jsonb")})`).pipe(
            Effect.mapError((cause) => new Error(`${name}: ${expression}`, { cause })),
            Effect.orDie,
          );
        }
      }
    }),
  );

  it.effect("has a screen for every recorded table", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ name: string; root: string }>`
        SELECT table_name AS name, coalesce(root_table, table_name) AS root
        FROM change_history_tables`;
      const kinds: ReadonlyArray<string> = [...Object.values(HISTORY_ROOT_TABLES), "*"];
      const areas = Object.values(HISTORY_AREA_TABLES).flatMap((a) => a.tables);
      expect(
        rows.filter((r) => !kinds.includes(r.root) && !areas.includes(r.name)).map((r) => r.name),
        // A pallet's own page shows its stock movements instead.
      ).toEqual(["pallets"]);
    }),
  );

  it.effect("keeps only what differs in settings held as JSON", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const changed = (was: unknown, became: unknown) =>
        sql<{ out: unknown }>`
          SELECT jsonb_changed(${JSON.stringify(was)}::text::jsonb,
                               ${JSON.stringify(became)}::text::jsonb) AS out
        `.pipe(Effect.map(([row]) => row!.out));
      expect(yield* changed({ a: 1, b: { c: 2, d: 3 } }, { a: 1, b: { c: 5, d: 3 } })).toEqual([
        { b: { c: 2 } },
        { b: { c: 5 } },
      ]);
      expect(yield* changed({ a: 1 }, { a: 1, b: null })).toEqual([{}, { b: null }]);
      expect(yield* changed([1, 2, 3], [1, 3, 4])).toEqual([[2], [4]]);
      // The same entries in another order: all of them, or nothing would show.
      expect(yield* changed([1, 2], [2, 1])).toEqual([
        [1, 2],
        [2, 1],
      ]);
    }),
  );

  it.effect("keeps a supplier quote request's edits, reply and cancelling", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const supplierCode = yield* fixtures.supplier();
      const { requestNo } = yield* rpc.createSupplierRequest({
        supplierCode: supplierCode as never,
        description: "ZZ trays",
        breaks: [{ quantity: 500 }, { quantity: 1000 }],
      });
      const history = (roles?: ReadonlyArray<Role>) => {
        const read = rpc.listRecordHistory({ kind: "supplierRequest", key: String(requestNo) });
        return (roles === undefined ? read : read.pipe(asRoles(roles))).pipe(
          Effect.map((p) => p.entries),
        );
      };
      const made = (yield* history()).length;
      yield* rpc.updateSupplierRequest({
        requestNo,
        notes: "ZZ glued",
        breaks: [{ quantity: 500 }, { quantity: 2000 }],
      });
      const edited = yield* history();
      // The quantity kept is not said to have been taken off and put back.
      expect(edited.slice(0, edited.length - made).map((e) => [e.table, e.action])).toEqual(
        expect.arrayContaining([
          ["supplier_requests", "update"],
          ["supplier_request_breaks", "update"],
        ]),
      );
      expect(edited.length - made).toBe(2);
      expect(edited.flatMap((e) => e.fields)).toContainEqual(
        expect.objectContaining({ field: "quantity", before: "1000", after: "2000" }),
      );

      yield* rpc.recordSupplierRequestSent({ requestNo, method: "phone", sentTo: "ZZ 555-0100" });
      yield* rpc.recordSupplierRequestReply({
        requestNo,
        prices: [{ seq: 1, price: 1.25 }],
        note: "ZZ net 30",
      });
      yield* rpc.recordSupplierRequestReply({
        requestNo,
        prices: [{ seq: 1, price: 1.5 }],
        note: "ZZ net 30",
      });
      const price = (yield* history())
        .flatMap((e) => (e.table === "supplier_request_breaks" ? e.fields : []))
        .find((f) => f.field === "price");
      expect(price).toMatchObject({ before: "1.25", after: "1.5", hidden: false });
      const unpriced = (yield* history(["readonly"]))
        .flatMap((e) => e.fields)
        .filter((f) => f.field === "price");
      expect(unpriced.length).toBeGreaterThan(0);
      expect(unpriced.every((f) => f.hidden && f.after === null)).toBe(true);

      const other = yield* rpc.createSupplierRequest({
        supplierCode: supplierCode as never,
        description: "ZZ lids",
        breaks: [{ quantity: 10 }],
      });
      yield* rpc.cancelSupplierRequest({ requestNo: other.requestNo });
      const [cancelled] = (yield* rpc.listRecordHistory({
        kind: "supplierRequest",
        key: String(other.requestNo),
      })).entries;
      expect(cancelled!.fields.map((f) => f.field)).toContain("cancelled_at");
      const refused = yield* history(["shopfloor"]).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "purchasing.view" });
    }),
  );

  it.effect("names the flags put on and taken off an item, even when the flag itself goes", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const { specNo } = yield* fixtures.spec(yield* fixtures.customer());
      const [rush, fragile] = [zz("R"), zz("F")];
      const one = yield* rpc.saveItemFlag({ name: rush, colour: "red" } as never);
      const two = yield* rpc.saveItemFlag({ name: fragile, colour: "red" } as never);
      const flags = rpc
        .listRecordHistory({ kind: "spec", key: specNo })
        .pipe(Effect.map((p) => steps(p.entries.filter((e) => e.table === "spec_flags"))));
      yield* rpc.setSpecFlags({ specNo: specNo as never, flagIds: [one.id] });
      yield* rpc.setSpecFlags({ specNo: specNo as never, flagIds: [one.id, two.id] });
      // Saved again as it was: nothing happened.
      yield* rpc.setSpecFlags({ specNo: specNo as never, flagIds: [two.id, one.id] });
      expect(yield* flags).toEqual([
        ["insert", "spec_flags", fragile],
        ["insert", "spec_flags", rush],
      ]);
      yield* rpc.deleteItemFlag({ id: one.id });
      expect((yield* flags)[0]).toEqual(["delete", "spec_flags", rush]);
      expect(steps(yield* areaChanges("itemFlags", rush))).toEqual([
        ["delete", "item_flags", rush],
        ["insert", "item_flags", rush],
      ]);
    }),
  );

  it.effect("says a trip's stops were put in another order once, not once a stop", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const truckCode = short();
      yield* rpc.saveTruck({
        create: true,
        code: truckCode,
        name: `ZZ ${truckCode}`,
        floorSpots: 20,
        maxWeightLb: 9000,
      } as never);
      const customerCode = yield* fixtures.customer();
      const tripDate = monday();
      const bols: Array<number> = [];
      for (let i = 0; i < 4; i++) {
        const [row] = yield* sql<{ no: number }>`
          INSERT INTO despatch_notes (despatch_no, customer_code, despatch_date, delivery_method)
          VALUES (next_number('bol'), ${customerCode}, ${tripDate}::date, 'own_truck')
          RETURNING despatch_no AS no`;
        bols.push(row!.no);
      }
      const [a, b, c, d] = bols as [number, number, number, number];
      const { tripNo } = yield* rpc.createTrip({ tripDate, truckCode, despatchNos: [a, b, c] });
      const newest = (count: number) =>
        rpc
          .listRecordHistory({ kind: "trip", key: String(tripNo), limit: 50 })
          .pipe(Effect.map((p) => ({ all: p.entries.length, latest: p.entries.slice(0, count) })));
      const start = (yield* newest(0)).all;

      yield* rpc.setTripStops({ tripNo, stops: [c, a, b].map((despatchNo) => ({ despatchNo })) });
      const moved = yield* newest(1);
      expect(moved.all - start).toBe(1);
      expect(moved.latest[0]).toMatchObject({ table: "trips", action: "update" });
      expect(moved.latest[0]!.fields).toEqual([
        expect.objectContaining({
          field: "stop_order",
          before: `BOL ${a}, BOL ${b}, BOL ${c}`,
          after: `BOL ${c}, BOL ${a}, BOL ${b}`,
          hidden: false,
        }),
      ]);

      // One put in the middle and one taken off: those two, and no new order.
      yield* rpc.setTripStops({ tripNo, stops: [c, d, b].map((despatchNo) => ({ despatchNo })) });
      const swapped = yield* newest(2);
      expect(swapped.all - moved.all).toBe(2);
      expect(steps(swapped.latest)).toEqual(
        expect.arrayContaining([
          ["insert", "trip_stops", String(d)],
          ["delete", "trip_stops", String(a)],
        ]),
      );
      // Saved as it is: nothing.
      yield* rpc.setTripStops({ tripNo, stops: [c, d, b].map((despatchNo) => ({ despatchNo })) });
      expect((yield* newest(0)).all).toBe(swapped.all);

      const refused = yield* rpc
        .listAreaHistory({ area: "users" })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "users.manage" });
    }),
  );

  it.effect("says on both trips that a collection stop moved between them", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const truck = short();
      yield* sql`INSERT INTO trucks (code, name, floor_spots, max_weight_lb)
                 VALUES (${truck}, ${`ZZ ${truck}`}, 10, 9000)`;
      const trips = yield* sql<{ no: number }>`
        INSERT INTO trips (trip_no, trip_date, truck_code)
        SELECT next_number('trip'), '2071-01-01', ${truck}
        FROM generate_series(1, 2) RETURNING trip_no AS no`;
      const [from, to] = trips.map((t) => t.no) as [number, number];
      const supplierCode = yield* fixtures.supplier();
      const [stop] = yield* sql<{ id: number }>`
        INSERT INTO trip_pickups (trip_no, seq, supplier_code, notes)
        VALUES (${from}, 1, ${supplierCode}, '') RETURNING id`;
      yield* sql`UPDATE trip_pickups SET trip_no = ${to} WHERE id = ${stop!.id}`;
      for (const tripNo of [from, to]) {
        const { entries } = yield* (yield* client).listRecordHistory({
          kind: "trip",
          key: String(tripNo),
        });
        expect(entries[0]).toMatchObject({ table: "trip_pickups", label: supplierCode });
        expect(entries[0]!.fields).toEqual([
          expect.objectContaining({ field: "trip_no", before: String(from), after: String(to) }),
        ]);
      }
    }),
  );

  it.effect("shows a machine's old figures from Setup, its rates only to staff who see costs", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const code = yield* fixtures.machine();
      yield* rpc.updateMachine({ code, runSpeed: 1234, labourRate: 91 } as never);
      const [changed, made] = yield* areaChanges("machines", code);
      expect(made!.action).toBe("insert");
      expect(changed).toMatchObject({ action: "update", table: "machines", label: code });
      expect(changed!.fields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: "labour_rate", before: "80", after: "91" }),
          expect.objectContaining({ field: "run_speed", before: "1000", after: "1234" }),
        ]),
      );
      const [hidden] = yield* areaChanges("machines", code, ["production"]);
      expect(hidden!.fields.find((f) => f.field === "labour_rate")).toMatchObject({
        hidden: true,
        before: null,
        after: null,
      });
      expect(hidden!.fields.find((f) => f.field === "run_speed")?.after).toBe("1234");
      // A page at a time, across the area's tables.
      yield* rpc.updateMachine({ code, runSpeed: 1300 } as never);
      const first = yield* rpc.listAreaHistory({ area: "machines", limit: 1 });
      expect(first.entries).toHaveLength(1);
      const next = yield* rpc.listAreaHistory({
        area: "machines",
        limit: 1,
        before: first.nextBefore!,
      });
      expect(next.entries[0]!.id).toBeLessThan(first.entries[0]!.id);

      const refused = yield* rpc
        .listAreaHistory({ area: "machines" })
        .pipe(asRoles(["driver"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "setup.view" });
    }),
  );

  it.effect("says a code's price changed without saying what to, where Setup hides it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const code = yield* fixtures.referenceCode("zone", zz("Z"), { price: 10, days: 1 });
      const set = (attributes: object) =>
        sql`UPDATE reference_codes SET attributes = ${JSON.stringify(attributes)}::text::jsonb
            WHERE kind = 'zone' AND code = ${code}`;
      yield* set({ price: 77, days: 1 });
      yield* set({ price: 78, days: 2 });
      const attributes = (roles: ReadonlyArray<Role>) =>
        areaChanges("codes", code, roles).pipe(
          Effect.map((entries) =>
            entries
              .slice(0, 2)
              .map((e) => e.fields.find((f) => f.field === "attributes")!)
              .map((f) => [f.before, f.after, f.hidden]),
          ),
        );
      expect(yield* attributes(["admin"])).toEqual([
        ["days: 1; price: 77", "days: 2; price: 78", false],
        ["price: 10", "price: 77", false],
      ]);
      expect(yield* attributes(["production"])).toEqual([
        ["days: 1", "days: 2", false],
        [null, null, true],
      ]);
    }),
  );

  it.effect("keeps a week's crew and a day's tasks, changed or cleared", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const weekOf = monday();
      const machineCode = yield* fixtures.machine();
      const [ann, bob] = [zz("A").slice(0, 8), zz("B").slice(0, 8)];
      for (const code of [ann, bob]) yield* fixtures.referenceCode("operator", code);
      const crew = (operatorCodes: ReadonlyArray<string>) =>
        rpc.setMachineCrew({ weekOf, machineCode, operatorCodes } as never);
      yield* crew([ann]);
      yield* crew([ann, bob]);
      yield* crew([bob]);
      expect((yield* areaChanges("crew", machineCode)).map((e) => [e.action, e.label])).toEqual([
        ["delete", `${ann} on ${machineCode}`],
        ["insert", `${bob} on ${machineCode}`],
        ["insert", `${ann} on ${machineCode}`],
      ]);

      const word = zz("T");
      const track = (...texts: ReadonlyArray<string>) => ({
        people: [],
        temp: [],
        track: texts.map((text, i) => ({ id: `k${i}`, text })),
        reminders: [],
      });
      yield* rpc.saveDailyTasks({ day: weekOf, sheet: track(`${word} one`, `${word} two`) });
      yield* rpc.saveDailyTasks({ day: weekOf, sheet: track(`${word} one`, `${word} three`) });
      yield* rpc.clearDailyTasks({ day: weekOf });
      const [cleared, edited] = yield* areaChanges("dailyTasks", word);
      expect(cleared!.action).toBe("delete");
      expect(cleared!.fields[0]!.before).toContain(`${word} three`);
      expect(edited!.fields[0]!.before).toContain(`${word} two`);
      expect(edited!.fields[0]!.before).not.toContain(`${word} one`);
    }),
  );

  it.effect("keeps a delivery board note that was taken off, and its old words", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const word = zz("N");
      const day = monday();
      const note = { lane: "day", date: day } as const;
      const made = yield* rpc.saveDeliveryNote({ ...note, body: `${word} first` } as never);
      const noteId = (made as unknown as { id?: number; noteId?: number }).noteId ?? 0;
      yield* rpc.saveDeliveryNote({ ...note, noteId, body: `${word} second` } as never);
      yield* rpc.deleteDeliveryNote({ noteId } as never);
      const entries = yield* areaChanges("deliveryBoard", word);
      expect(entries.map((e) => e.action)).toEqual(["delete", "update", "insert"]);
      expect(entries[1]!.fields).toEqual([
        expect.objectContaining({
          field: "body",
          before: `${word} first`,
          after: `${word} second`,
        }),
      ]);
    }),
  );

  it.effect("shows a document number raised by hand, and not the numbers documents take", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const name = zz("Q").toLowerCase();
      yield* sql`INSERT INTO number_sequences (name, next_value) VALUES (${name}, 100)`;
      yield* sql`SELECT next_number(${name})`;
      yield* rpc.setNumberSequence({ name, nextValue: 500 });
      yield* rpc.setNumberSequence({ name, nextValue: 500 });
      const entries = yield* areaChanges("sequences", name);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ label: name, actorName: expect.any(String) });
      expect(entries[0]!.fields).toEqual([
        expect.objectContaining({ field: "next_value", before: "101", after: "500" }),
      ]);
    }),
  );

  it.effect("keeps a draft price increase that was deleted", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const customerCode = (yield* fixtures.customer()) as CustomerCode;
      const name = zz("I");
      const [made] = yield* sql<{ id: number }>`
        INSERT INTO price_increases (kind, name, effective_date, default_pct)
        VALUES ('customer', ${name}, '2071-01-01', 4) RETURNING id`;
      yield* sql`INSERT INTO price_increase_customers (increase_id, customer_code, pct, reason)
                 VALUES (${made!.id}, ${customerCode}, 6, 'ZZ')`;
      yield* (yield* client).deletePriceIncrease({ id: made!.id } as never);
      const [gone] = yield* areaChanges("priceIncreases", name);
      expect(gone).toMatchObject({ action: "delete", table: "price_increases", label: name });
      const page = yield* (yield* client).listRecordHistory({
        kind: "priceIncrease",
        key: String(made!.id),
      });
      expect(steps(page.entries)).toContainEqual([
        "delete",
        "price_increase_customers",
        customerCode,
      ]);
    }),
  );

  it.effect("says in the logs of their own which changes were made through an AI", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const viaAi = RpcClient.withHeaders({
        [CALLER_HEADER]: "claude",
        [STAFF_USER_HEADER]: JSON.stringify(testUser),
      });
      const { partId } = yield* fixtures.boardPart();
      const add = (quantityDelta: number) =>
        rpc.adjustStock({
          confirmSharedStock: true,
          partId,
          quantityDelta,
          reasonText: "ZZ found",
        });
      yield* add(5);
      yield* add(7).pipe(viaAi);
      const movements = yield* rpc.listStockMovements({ partId });
      expect(movements.map((m) => [m.quantityDelta, m.createdByName])).toEqual([
        [7, `${testUser.name} via AI MCP`],
        [5, testUser.name],
      ]);

      const { specNo } = yield* fixtures.spec(yield* fixtures.customer());
      yield* rpc.archiveSpec({ specNo, archived: true });
      yield* rpc.archiveSpec({ specNo, archived: false }).pipe(viaAi);
      const events = yield* rpc.listSpecEvents({ specNo });
      expect(events.map((e) => e.byName)).toEqual([`${testUser.name} via AI MCP`, testUser.name]);
    }),
  );
});
