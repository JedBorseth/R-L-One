import { expect, layer } from "@effect/vitest";
import { ToolingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ToolingHandlers } from "../src/tooling/handlers.ts";
import { VERSION_NAMES_TOOL } from "../src/tooling/toolingSql.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

const client = RpcTest.makeClient(ToolingRpcs);

layer(testLayer(ToolingHandlers))("tooling RPCs", (it) => {
  it.effect("adds a die, edits it and finds it by search and condition", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const number = `${zz("D")}-0`;
      const die = yield* rpc.createTooling({
        kind: "die",
        number,
        description: "  ZZ test RSC die ",
        dieType: "flatbed",
        length16ths: 768,
        width16ths: 1280,
        numberUp: 2,
        location: "Shelf 3 B",
      });
      expect(die).toMatchObject({
        kind: "die",
        number,
        description: "ZZ test RSC die",
        dieType: "flatbed",
        colours: [],
        numberUp: 2,
        location: "Shelf 3 B",
        condition: "good",
        retiredOn: null,
        specNos: [],
      });

      const worn = yield* rpc.updateTooling({
        id: die.id,
        condition: "worn",
        conditionNote: "Nicks on the cutting rule",
        location: "Shelf 4 A",
      });
      expect(worn).toMatchObject({
        condition: "worn",
        conditionNote: "Nicks on the cutting rule",
        location: "Shelf 4 A",
      });

      const found = yield* rpc.listTooling({ kind: "die", search: number.toLowerCase() });
      expect(found.map((t) => t.id)).toEqual([die.id]);
      const byCondition = yield* rpc.listTooling({ condition: "worn", search: number });
      expect(byCondition.map((t) => t.id)).toEqual([die.id]);
      expect(yield* rpc.listTooling({ kind: "plate", search: number })).toEqual([]);
      expect((yield* rpc.getTooling({ id: die.id })).location).toBe("Shelf 4 A");
    }),
  );

  it.effect("refuses a number already in use, ignoring case, per kind", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const number = zz("D");
      yield* rpc.createTooling({ kind: "die", number });
      const duplicate = yield* rpc
        .createTooling({ kind: "die", number: number.toLowerCase() })
        .pipe(Effect.flip);
      expect(duplicate).toMatchObject({ _tag: "AlreadyExists", entity: "Die" });
      // A plate may share a die's number.
      const plate = yield* rpc.createTooling({ kind: "plate", number, colours: ["Black"] });
      expect(plate).toMatchObject({ kind: "plate", colours: ["Black"], dieType: null });

      const other = yield* rpc.createTooling({ kind: "plate", number: zz("P") });
      const renamed = yield* rpc.updateTooling({ id: other.id, number }).pipe(Effect.flip);
      expect(renamed).toMatchObject({ _tag: "AlreadyExists", entity: "Printing plate" });
    }),
  );

  it.effect("keeps die fields off plates and colours off dies", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const plate = yield* rpc
        .createTooling({ kind: "plate", number: zz("P"), dieType: "rotary" })
        .pipe(Effect.flip);
      expect(plate._tag).toBe("ValidationFailed");
      const die = yield* rpc
        .createTooling({ kind: "die", number: zz("D"), colours: ["Red"] })
        .pipe(Effect.flip);
      expect(die._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("retires a tool, frees its number and puts it back in use", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const number = zz("D");
      const die = yield* rpc.createTooling({ kind: "die", number, conditionNote: "Fine" });
      const retired = yield* rpc.retireTooling({ id: die.id, note: "Rule broken, scrapped" });
      expect(retired.condition).toBe("retired");
      expect(retired.conditionNote).toBe("Rule broken, scrapped");
      expect(retired.retiredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      expect(yield* rpc.listTooling({ search: number })).toEqual([]);
      const withRetired = yield* rpc.listTooling({ search: number, includeRetired: true });
      expect(withRetired.map((t) => t.id)).toEqual([die.id]);
      const retiredOnly = yield* rpc.listTooling({ search: number, condition: "retired" });
      expect(retiredOnly.map((t) => t.id)).toEqual([die.id]);

      // A remade die takes the old number; the retired one can then not come back.
      const remade = yield* rpc.createTooling({ kind: "die", number });
      const back = yield* rpc.updateTooling({ id: die.id, condition: "good" }).pipe(Effect.flip);
      expect(back._tag).toBe("AlreadyExists");
      yield* rpc.retireTooling({ id: remade.id });
      const reinstated = yield* rpc.updateTooling({ id: die.id, condition: "good" });
      expect(reinstated).toMatchObject({ condition: "good", retiredOn: null });

      const missing = yield* rpc.retireTooling({ id: 2_000_000_000 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("keeps a tool retired when a form opened before then is saved", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const number = zz("D");
      const opened = yield* rpc.createTooling({ kind: "die", number });
      yield* rpc.retireTooling({ id: opened.id, note: "Rule broken, scrapped" });
      const stale = yield* rpc
        .updateTooling({
          id: opened.id,
          seenUpdatedAt: opened.updatedAt,
          location: "Shelf 1",
          condition: "good",
        })
        .pipe(Effect.flip);
      expect(stale).toMatchObject({ _tag: "InvalidState" });
      const [kept] = yield* rpc.listTooling({ search: number, includeRetired: true });
      expect(kept).toMatchObject({
        condition: "retired",
        conditionNote: "Rule broken, scrapped",
        location: "",
      });
      // Opened retired, picking a condition puts it back.
      const back = yield* rpc.updateTooling({
        id: opened.id,
        seenUpdatedAt: kept!.updatedAt,
        condition: "worn",
      });
      expect(back).toMatchObject({ condition: "worn", retiredOn: null });
    }),
  );

  it.effect("lists the items whose current version names the die or plate", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const first = yield* fixtures.spec(customer);
      const second = yield* fixtures.spec(customer);
      const dieNumber = zz("D");
      const plateNumber = zz("P");
      yield* sql`
        UPDATE spec_versions SET die_ref = ${` ${dieNumber.toLowerCase()} `},
                                 print_ref = ${plateNumber}
        WHERE id IN (${first.specVersionId}, ${second.specVersionId})
      `.pipe(Effect.orDie);
      // An archived spec does not count.
      yield* sql`UPDATE specs SET archived = true WHERE id = ${second.specId}`.pipe(Effect.orDie);

      // Until it is on the register, it is listed as missing with the item that names it.
      const missing = (kind: "die" | "plate", number: string) =>
        rpc
          .listToolingGaps({ kind })
          .pipe(
            Effect.map((gaps) =>
              gaps.filter((g) => g.number.toUpperCase() === number.toUpperCase()),
            ),
          );
      expect(yield* missing("die", dieNumber)).toMatchObject([{ specNos: [first.specNo] }]);
      expect(yield* missing("plate", dieNumber)).toEqual([]);

      const die = yield* rpc.createTooling({ kind: "die", number: dieNumber });
      expect(die.specNos).toEqual([first.specNo]);
      expect(yield* missing("die", dieNumber)).toEqual([]);
      expect(yield* missing("plate", plateNumber)).toMatchObject([{ specNos: [first.specNo] }]);
      const plate = yield* rpc.createTooling({ kind: "plate", number: plateNumber });
      expect(plate.specNos).toEqual([first.specNo]);
    }),
  );

  it.effect("shows each item's customer, style and grade, and when a job last used the tool", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer(zz("C"), { name: "ZZ Tooling Customer" });
      const spec = yield* fixtures.spec(customer);
      const { partId: boardPartId } = yield* fixtures.boardPart();
      const dieNumber = zz("D");
      yield* sql`
        UPDATE spec_versions SET die_ref = ${dieNumber}, stock_board_part_id = ${boardPartId}
        WHERE id = ${spec.specVersionId}
      `.pipe(Effect.orDie);

      const unused = yield* rpc.createTooling({ kind: "die", number: dieNumber });
      expect(unused.lastUsedOn).toBeNull();
      expect(unused.specs).toEqual([
        expect.objectContaining({
          specNo: spec.specNo,
          customerCode: customer,
          customerName: "ZZ Tooling Customer",
          styleNo: null,
        }),
      ]);
      expect(unused.specs[0]!.grade).toMatch(/^ZZ/);

      const partId = yield* fixtures.finishedPart(spec.specVersionId, customer);
      const job = (status: string, completedAt: string | null) =>
        sql<{ woNo: number }>`
          INSERT INTO works_orders (wo_no, part_id, quantity, due_on, status, completed_at)
          VALUES (next_number('sales_order'), ${partId}, 1000, '2033-01-01', ${status},
                  ${completedAt}::timestamptz)
          RETURNING wo_no AS "woNo"
        `.pipe(
          Effect.orDie,
          Effect.map((rows) => rows[0]!.woNo),
        );
      // A completed job with no bookings counts by its completion date.
      yield* job("complete", "2033-02-10T12:00:00Z");
      // A cancelled job never counts, whatever it booked.
      const cancelled = yield* job("cancelled", null);
      const machine = yield* fixtures.machine();
      const operator = yield* fixtures.referenceCode("operator", "ZZOPT");
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code) VALUES (${cancelled}, 10, ${machine})
      `.pipe(Effect.orDie);
      yield* sql`
        INSERT INTO production_bookings (job_operation_id, good_qty, booked_at, operator_code)
        SELECT id, 10, '2033-09-01T12:00:00Z', ${operator} FROM job_operations WHERE wo_no = ${cancelled}
      `.pipe(Effect.orDie);
      expect((yield* rpc.getTooling({ id: unused.id })).lastUsedOn).toBe("2033-02-10");

      // A booking on a running job of the tool's spec is a later use.
      const running = yield* job("in_progress", null);
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code) VALUES (${running}, 10, ${machine})
      `.pipe(Effect.orDie);
      yield* sql`
        INSERT INTO production_bookings (job_operation_id, good_qty, booked_at, operator_code)
        SELECT id, 10, '2033-03-05T12:00:00Z', ${operator} FROM job_operations WHERE wo_no = ${running}
      `.pipe(Effect.orDie);
      const [listed] = yield* rpc.listTooling({ kind: "die", search: dieNumber });
      expect(listed?.lastUsedOn).toBe("2033-03-05");
      // The completed job and the running one; not the cancelled one.
      expect(listed?.jobsRun).toBe(2);
    }),
  );

  it.effect("finds a die by its own size or by the inside size of an item it makes", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const number = zz("D");
      const die = yield* rpc.createTooling({
        kind: "die",
        number,
        width16ths: 60 * 16,
        length16ths: 40 * 16,
      });
      const finds = (...inches: ReadonlyArray<number>) =>
        rpc
          .listTooling({ kind: "die", search: number, size16ths: inches.map((i) => i * 16) })
          .pipe(Effect.map((rows) => rows.length === 1));
      // Either way round, an inch out on each side and no more.
      expect(yield* finds(60, 40)).toBe(true);
      expect(yield* finds(41, 59)).toBe(true);
      expect(yield* finds(60, 41.5)).toBe(false);

      // Its item is 12 × 10 × 8 inside.
      expect(yield* finds(12, 10)).toBe(false);
      const spec = yield* fixtures.spec(yield* fixtures.customer());
      yield* sql`UPDATE spec_versions SET die_ref = ${number} WHERE id = ${spec.specVersionId}`.pipe(
        Effect.orDie,
      );
      expect(yield* finds(10, 12)).toBe(true);
      expect(yield* finds(12, 10, 8)).toBe(true);
      expect(yield* finds(12, 10, 5)).toBe(false);
      // Three sizes are an item's, never the die's own.
      expect(yield* finds(60, 40, 8)).toBe(false);
      expect(die.jobsRun).toBe(0);
    }),
  );

  it.effect("keeps dies two years after their last run until Setup says otherwise", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* RpcTest.makeClient(ToolingRpcs);
        expect(yield* rpc.getToolingSettings()).toMatchObject({ keepMonths: 24 });
        const refused = yield* rpc
          .setToolingSettings({ keepMonths: 36 })
          .pipe(asRoles(["production"]), Effect.flip);
        expect(refused).toMatchObject({ _tag: "Forbidden", permission: "setup.edit" });
        yield* rpc.setToolingSettings({ keepMonths: 36 });
        expect(yield* rpc.getToolingSettings()).toMatchObject({ keepMonths: 36 });
      }),
    ),
  );

  it.effect("lists dies nothing has run on for months, unless an open job needs them", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customer);
      const number = zz("D");
      const die = yield* rpc.createTooling({ kind: "die", number });
      const listed = (unusedMonths: number) =>
        rpc
          .listTooling({ kind: "die", search: number, unusedMonths })
          .pipe(Effect.map((rows) => rows.map((t) => t.id)));
      // Never used, but only just added.
      expect(yield* listed(24)).toEqual([]);
      yield* sql`
        UPDATE tooling SET created_at = now() - interval '5 years' WHERE id = ${die.id}
      `.pipe(Effect.orDie);
      expect(yield* listed(24)).toEqual([die.id]);

      yield* sql`UPDATE spec_versions SET die_ref = ${number} WHERE id = ${spec.specVersionId}`.pipe(
        Effect.orDie,
      );
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customer);
      const job = (status: string, monthsAgo: number | null) =>
        sql`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on, status, completed_at)
        VALUES (next_number('sales_order'), ${partId}, 100, current_date, ${status},
                now() - make_interval(months => ${monthsAgo}::int))
      `.pipe(Effect.orDie);
      yield* job("complete", 30);
      expect(yield* listed(24)).toEqual([die.id]);
      expect(yield* listed(36)).toEqual([]);
      // A job still to run needs it.
      yield* job("open", null);
      expect(yield* listed(24)).toEqual([]);
    }),
  );

  it.effect("finds the items and last use of a tool named with stray spaces and mixed case", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      // A die and a plate share the number: each is matched on its own reference only.
      const number = `${zz("T")}-Ab`;
      const die = yield* rpc.createTooling({ kind: "die", number });
      const plate = yield* rpc.createTooling({ kind: "plate", number });

      /** An item with these references and a job of it completed on `day`. */
      const item = (dieRef: string, printRef: string, day: string) =>
        Effect.gen(function* () {
          const spec = yield* fixtures.spec(customer);
          yield* sql`
            UPDATE spec_versions SET die_ref = ${dieRef}, print_ref = ${printRef}
            WHERE id = ${spec.specVersionId}
          `;
          const partId = yield* fixtures.finishedPart(spec.specVersionId, customer);
          yield* sql`
            INSERT INTO works_orders (wo_no, part_id, quantity, due_on, status, completed_at)
            VALUES (next_number('sales_order'), ${partId}, 1000, '2033-01-01', 'complete',
                    ${`${day}T20:00:00Z`}::timestamptz)
          `;
          return spec.specNo;
        }).pipe(Effect.orDie);
      const dieItem = yield* item(`  ${number.toLowerCase()} `, "", "2033-02-10");
      const plateItem = yield* item("   ", ` ${number.toUpperCase()}   `, "2033-03-05");
      yield* item("", "  ", "2033-04-01");
      yield* item(`${number}X`, `X${number}`, "2033-04-02");

      const listed = yield* rpc.listTooling({ search: number });
      expect(listed.map((t) => [t.id, t.specNos, t.lastUsedOn])).toEqual([
        [die.id, [dieItem], "2033-02-10"],
        [plate.id, [plateItem], "2033-03-05"],
      ]);
      const ofItem = (specNo: string) =>
        rpc.listTooling({ specNo }).pipe(Effect.map((tools) => tools.map((t) => t.id)));
      expect(yield* ofItem(dieItem)).toEqual([die.id]);
      expect(yield* ofItem(plateItem)).toEqual([plate.id]);

      // A retired tool still shows its items and last use.
      yield* rpc.retireTooling({ id: plate.id });
      const [retired] = yield* rpc.listTooling({ search: number, condition: "retired" });
      expect(retired).toMatchObject({ specNos: [plateItem], lastUsedOn: "2033-03-05" });
    }),
  );

  it.effect("looks a tool's items up through the die and plate reference indexes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const plan = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            // Empty copies with the same indexes stand in for the tables for this transaction: the
            // plan must not depend on what other tests have put in the real ones.
            yield* sql`CREATE TEMP TABLE tooling (LIKE public.tooling INCLUDING INDEXES)
                       ON COMMIT DROP`;
            yield* sql`CREATE TEMP TABLE spec_versions (LIKE public.spec_versions INCLUDING INDEXES)
                       ON COMMIT DROP`;
            // Leave only bitmap lookups, the one way both indexes can answer the join.
            yield* sql`SET LOCAL enable_seqscan = off`;
            yield* sql`SET LOCAL enable_indexscan = off`;
            yield* sql`SET LOCAL enable_indexonlyscan = off`;
            yield* sql`SET LOCAL enable_material = off`;
            return yield* sql`
              EXPLAIN (COSTS OFF)
              SELECT v.id FROM tooling t JOIN spec_versions v ON ${sql.literal(VERSION_NAMES_TOOL)}
            `;
          }),
        )
        .pipe(Effect.orDie);
      const text = JSON.stringify(plan);
      expect(text).toContain("Index Cond: (upper(btrim(die_ref)) = upper(t.number))");
      expect(text).toContain("Index Cond: (upper(btrim(print_ref)) = upper(t.number))");
    }),
  );

  it.effect("names a tool on an item and takes it off, and finds an item's tools", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customer);
      const die = yield* rpc.createTooling({ kind: "die", number: zz("D") });
      const plate = yield* rpc.createTooling({ kind: "plate", number: zz("P") });

      const linked = yield* rpc.linkToolingSpec({ id: die.id, specNo: spec.specNo, linked: true });
      expect(linked.specNos).toEqual([spec.specNo]);
      yield* rpc.linkToolingSpec({ id: plate.id, specNo: spec.specNo, linked: true });
      const [row] = yield* sql<{ dieRef: string; printRef: string }>`
        SELECT die_ref AS "dieRef", print_ref AS "printRef" FROM spec_versions
        WHERE id = ${spec.specVersionId}
      `.pipe(Effect.orDie);
      expect(row).toEqual({ dieRef: die.number, printRef: plate.number });

      const tools = yield* rpc.listTooling({ specNo: spec.specNo });
      expect(tools.map((t) => t.id).sort()).toEqual([die.id, plate.id].sort());

      // Unlinking another tool leaves the item's reference alone.
      const other = yield* rpc.createTooling({ kind: "die", number: zz("D") });
      yield* rpc.linkToolingSpec({ id: other.id, specNo: spec.specNo, linked: false });
      expect((yield* rpc.getTooling({ id: die.id })).specNos).toEqual([spec.specNo]);

      const unlinked = yield* rpc.linkToolingSpec({
        id: die.id,
        specNo: spec.specNo,
        linked: false,
      });
      expect(unlinked.specNos).toEqual([]);
      expect(yield* rpc.listTooling({ specNo: spec.specNo })).toHaveLength(1);

      const missing = yield* rpc
        .linkToolingSpec({ id: die.id, specNo: "ZZ999999", linked: true })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
      yield* rpc.retireTooling({ id: die.id });
      const retired = yield* rpc
        .linkToolingSpec({ id: die.id, specNo: spec.specNo, linked: true })
        .pipe(Effect.flip);
      expect(retired._tag).toBe("InvalidState");
    }),
  );

  it.effect("keeps die types: seeded, added, renamed, reordered and retired", () =>
    Effect.gen(function* () {
      const rpc = yield* client;
      const seeded = yield* rpc.listDieTypes();
      expect(seeded.find((t) => t.code === "jumbo")?.retired).toBe(true);

      const name = `ZZ Type ${zz("T")}`;
      const added = yield* rpc.saveDieType({ name });
      expect(added).toMatchObject({ name, retired: false, dieCount: 0 });
      const clash = yield* rpc.saveDieType({ name: name.toLowerCase() }).pipe(Effect.flip);
      expect(clash._tag).toBe("AlreadyExists");
      const renamed = yield* rpc.saveDieType({ code: added.code, name: `${name} B` });
      expect(renamed).toMatchObject({ code: added.code, name: `${name} B` });

      const die = yield* rpc.createTooling({ kind: "die", number: zz("D"), dieType: added.code });
      expect(die).toMatchObject({ dieType: added.code, dieTypeName: `${name} B` });
      expect((yield* rpc.listDieTypes()).find((t) => t.code === added.code)?.dieCount).toBe(1);

      const all = (yield* rpc.listDieTypes()).map((t) => t.code);
      const first = [added.code, ...all.filter((c) => c !== added.code)];
      const reordered = yield* rpc.reorderDieTypes({ codes: first });
      expect(reordered[0]?.code).toBe(added.code);
      const partial = yield* rpc.reorderDieTypes({ codes: [added.code] }).pipe(Effect.flip);
      expect(partial._tag).toBe("ValidationFailed");
      yield* rpc.reorderDieTypes({ codes: all });

      yield* rpc.setDieTypeRetired({ code: added.code, retired: true });
      // A die keeps a retired type, but no die can be given it.
      const kept = yield* rpc.updateTooling({ id: die.id, dieType: added.code, location: "ZZ" });
      expect(kept.dieType).toBe(added.code);
      const refused = yield* rpc
        .createTooling({ kind: "die", number: zz("D"), dieType: added.code })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
      const jumbo = yield* rpc
        .createTooling({ kind: "die", number: zz("D"), dieType: "jumbo" })
        .pipe(Effect.flip);
      expect(jumbo._tag).toBe("ValidationFailed");
      const unknown = yield* rpc
        .createTooling({ kind: "die", number: zz("D"), dieType: "zz_no_such_type" })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("ValidationFailed");
      const back = yield* rpc.setDieTypeRetired({ code: added.code, retired: false });
      expect(back.retired).toBe(false);
      yield* rpc.setDieTypeRetired({ code: added.code, retired: true });
    }),
  );
});
