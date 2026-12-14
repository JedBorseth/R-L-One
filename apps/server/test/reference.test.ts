import { describe, expect, it, layer } from "@effect/vitest";
import { ReferenceRpcs, StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ReferenceHandlers } from "../src/reference/handlers.ts";
import { as, asRoles, testLayer, testUser, zz } from "./support.ts";

/** Every message along an error's `cause` chain, for checking a database exception. */
const causeMessages = (error: unknown): string => {
  const messages: Array<string> = [];
  let current: unknown = error;
  while (current instanceof Error) {
    messages.push(current.message);
    current = current.cause;
  }
  return messages.join(" / ");
};

layer(testLayer(ReferenceHandlers))("reference RPCs", (it) => {
  it.effect("adds, changes, retires and restores a code", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(ReferenceRpcs);
      const code = zz("R");

      const created = yield* client.upsertReferenceCode({
        kind: "rep",
        code,
        description: "Test rep",
        attributes: { initials: "TR" },
      });
      expect(created).toMatchObject({ kind: "rep", code, active: true, sortOrder: 0 });
      expect(created.attributes).toEqual({ initials: "TR" });

      const changed = yield* client.upsertReferenceCode({ kind: "rep", code, sortOrder: 5 });
      expect(changed.description).toBe("Test rep");
      expect(changed.sortOrder).toBe(5);
      expect(changed.attributes).toEqual({ initials: "TR" });

      const retired = yield* client.setReferenceCodeActive({ kind: "rep", code, active: false });
      expect(retired.active).toBe(false);
      const active = yield* client.listReferenceCodes({ kind: "rep", limit: 500 });
      expect(active.map((c) => c.code)).not.toContain(code);
      const all = yield* client.listReferenceCodes({
        kind: "rep",
        includeInactive: true,
        limit: 500,
      });
      expect(all.map((c) => c.code)).toContain(code);

      const restored = yield* client.setReferenceCodeActive({ kind: "rep", code, active: true });
      expect(restored.active).toBe(true);

      const missing = yield* client
        .setReferenceCodeActive({ kind: "rep", code: zz("NOPE"), active: false })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("checks attributes against the kind", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(ReferenceRpcs);

      const unit = yield* client.upsertReferenceCode({
        kind: "unit",
        code: zz("U"),
        attributes: { unitType: "quantity", perValue: 1000 },
      });
      expect(unit.attributes).toEqual({ unitType: "quantity", perValue: 1000 });

      const tax = yield* client.upsertReferenceCode({
        kind: "tax_code",
        code: zz("T"),
        attributes: { ratePct: 13 },
      });
      expect(tax.attributes).toEqual({ ratePct: 13 });

      const delivery = yield* client.upsertReferenceCode({
        kind: "delivery_code",
        code: zz("D"),
        attributes: { price: 40, priceUnit: "PAL" },
      });
      expect(delivery.attributes).toEqual({ price: 40, priceUnit: "PAL" });

      const failures = yield* Effect.all(
        [
          client.upsertReferenceCode({ kind: "unit", code: zz("U") }),
          client.upsertReferenceCode({
            kind: "unit",
            code: zz("U"),
            attributes: { unitType: "quantity", perValue: "lots" },
          }),
          client.upsertReferenceCode({
            kind: "tax_code",
            code: zz("T"),
            attributes: { rate: 5 },
          }),
          client.upsertReferenceCode({
            kind: "classification",
            code: zz("C"),
            attributes: { marginFromPct: 20 },
          }),
          client.upsertReferenceCode({
            kind: "zone",
            code: zz("Z"),
            attributes: { prize: 10 },
          }),
        ].map(Effect.flip),
      );
      expect(failures.map((e) => e._tag)).toEqual(Array(5).fill("ValidationFailed"));

      // A change that leaves out the attributes keeps the stored (valid) ones.
      const renamed = yield* client.upsertReferenceCode({
        kind: "unit",
        code: unit.code,
        description: "Per thousand (test)",
      });
      expect(renamed.attributes).toEqual({ unitType: "quantity", perValue: 1000 });
    }),
  );

  it.effect("lists the number sequences and only raises them", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(ReferenceRpcs);
      const name = `zz_${zz().toLowerCase()}`;
      yield* sql`INSERT INTO number_sequences (name, next_value) VALUES (${name}, 1000)`;

      const sequences = yield* client.listNumberSequences();
      expect(sequences.map((s) => s.name)).toEqual(expect.arrayContaining(["spec", name]));

      const raised = yield* client.setNumberSequence({ name, nextValue: 5000 });
      expect(raised.nextValue).toBe(5000);
      const same = yield* client.setNumberSequence({ name, nextValue: 5000 });
      expect(same.nextValue).toBe(5000);

      const lowered = yield* client.setNumberSequence({ name, nextValue: 4999 }).pipe(Effect.flip);
      expect(lowered._tag).toBe("ValidationFailed");
      const missing = yield* client
        .setNumberSequence({ name: "zz_no_such_sequence", nextValue: 1 })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");

      const rows = yield* sql<{
        next: number;
      }>`SELECT next_number(${name}) AS next`;
      expect(rows[0]!.next).toBe(5000);
      yield* sql`DELETE FROM number_sequences WHERE name = ${name}`;
    }),
  );

  it.effect("keeps every series inside its range", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(ReferenceRpcs);
      const name = `zz_${zz().toLowerCase()}`;
      yield* sql`
        INSERT INTO number_sequences (name, next_value, max_value) VALUES (${name}, 98, 99)
      `;

      const sequences = yield* client.listNumberSequences();
      expect(sequences.find((s) => s.name === "despatch")?.maxValue).toBe(699999);
      expect(sequences.find((s) => s.name === "stock_job")?.maxValue).toBe(9999999);

      const past = yield* client.setNumberSequence({ name, nextValue: 101 }).pipe(Effect.flip);
      expect(past._tag).toBe("ValidationFailed");

      const first = yield* sql<{ next: number }>`SELECT next_number(${name}) AS next`;
      const last = yield* sql<{ next: number }>`SELECT next_number(${name}) AS next`;
      expect([first[0]!.next, last[0]!.next]).toEqual([98, 99]);
      // The range is used up: the next number is refused, never taken from another series.
      const exhausted = yield* sql`SELECT next_number(${name})`.pipe(Effect.flip);
      expect(causeMessages(exhausted)).toContain("has used its range");
      yield* sql`DELETE FROM number_sequences WHERE name = ${name}`;
    }),
  );
  it.effect("hides delivery prices and target margins from staff who can't see them", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(ReferenceRpcs);
      const delivery = zz("D");
      const classification = zz("K");
      yield* client.upsertReferenceCode({
        kind: "delivery_code",
        code: delivery,
        attributes: { price: 45, priceUnit: "PAL" },
      });
      yield* client.upsertReferenceCode({
        kind: "classification",
        code: classification,
        attributes: { marginFromPct: 20, marginToPct: 30 },
      });
      const find = (codes: ReadonlyArray<{ code: string; attributes: object }>, code: string) =>
        codes.find((c) => c.code === code)?.attributes;

      const readonly = yield* client
        .listReferenceCodes({ kind: "delivery_code", limit: 500 })
        .pipe(asRoles(["readonly"]));
      expect(find(readonly, delivery)).toEqual({ priceUnit: "PAL" });
      const sales = yield* client
        .listReferenceCodes({ kind: "delivery_code", limit: 500 })
        .pipe(asRoles(["sales"]));
      expect(find(sales, delivery)).toEqual({ price: 45, priceUnit: "PAL" });
      const margins = yield* client
        .listReferenceCodes({ kind: "classification", limit: 500 })
        .pipe(asRoles(["sales"]));
      expect(find(margins, classification)).toEqual({});

      // Someone who may edit codes but not see prices keeps the stored price when saving.
      const editor = new StaffUser({
        ...testUser,
        roles: ["manager"],
        permissions: ["setup.view", "setup.edit"],
      });
      const saved = yield* client
        .upsertReferenceCode({
          kind: "delivery_code",
          code: delivery,
          description: "ZZ zone",
          attributes: { priceUnit: "EAC" },
        })
        .pipe(as(editor));
      expect(saved.attributes).toEqual({ priceUnit: "EAC" });
      const all = yield* client.listReferenceCodes({ kind: "delivery_code", limit: 500 });
      expect(find(all, delivery)).toEqual({ price: 45, priceUnit: "EAC" });

      const refused = yield* client
        .upsertReferenceCode({ kind: "rep", code: zz("R") })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "setup.edit" });
    }),
  );
});

describe("schema", () => {
  it("has every reference RPC", () => expect(ReferenceRpcs.requests.size).toBe(5));
});
