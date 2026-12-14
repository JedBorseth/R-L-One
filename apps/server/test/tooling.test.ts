import { expect, layer } from "@effect/vitest";
import { ToolingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ToolingHandlers } from "../src/tooling/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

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

  it.effect("lists the specs whose current version names the die or plate", () =>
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

      const die = yield* rpc.createTooling({ kind: "die", number: dieNumber });
      expect(die.specNos).toEqual([first.specNo]);
      const plate = yield* rpc.createTooling({ kind: "plate", number: plateNumber });
      expect(plate.specNos).toEqual([first.specNo]);
      // The die's number on a plate matches nothing.
      const plateWithDieNumber = yield* rpc.createTooling({ kind: "plate", number: dieNumber });
      expect(plateWithDieNumber.specNos).toEqual([]);
    }),
  );
});
