import { expect, layer } from "@effect/vitest";
import { ReferenceRpcs, type Role, StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ReferenceHandlers } from "../src/reference/handlers.ts";
import { as, asRoles, fixtures, rolledBack, testLayer, testUser, zz } from "./support.ts";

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

  it.effect("refuses to add a code that is there already, retired or not", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(ReferenceRpcs);
      const code = zz("TX");
      const attributes = { ratePct: 5 };
      const add = { kind: "tax_code", code, create: true } as const;
      yield* client.upsertReferenceCode({ ...add, description: "ZZ tax", attributes });
      const again = client
        .upsertReferenceCode({ ...add, description: "ZZ typo", attributes: { ratePct: 50 } })
        .pipe(Effect.flip);
      expect(yield* again).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("nothing was changed"),
      });
      yield* client.setReferenceCodeActive({ kind: "tax_code", code, active: false });
      expect(yield* again).toMatchObject({ message: expect.stringContaining(", retired") });
      const kept = (yield* client.listReferenceCodes({
        kind: "tax_code",
        includeInactive: true,
        limit: 500,
      })).find((c) => c.code === code);
      expect(kept).toMatchObject({ description: "ZZ tax", active: false, attributes });
    }),
  );

  it.effect("says what still uses a code, leaving out what is finished with it", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(ReferenceRpcs);
      const tax = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
      const uses = client.referenceCodeUses({ kind: "tax_code", code: tax });
      expect(yield* uses).toEqual([]);
      const active = yield* fixtures.customer(zz("C"), { taxCode: tax });
      const gone = yield* fixtures.customer(zz("C"), { taxCode: tax });
      yield* sql`UPDATE customers SET inactive = true WHERE code = ${gone}`.pipe(Effect.orDie);
      for (const number of [1, 2]) {
        yield* sql`
          INSERT INTO delivery_addresses (customer_code, number, name, tax_code)
          VALUES (${active}, ${number}, 'ZZ dock', ${tax})
        `.pipe(Effect.orDie);
      }
      yield* fixtures.referenceCode("charge_type", zz("CH"), { taxCode: tax });
      expect(yield* uses).toEqual([
        { one: "delivery address", many: "delivery addresses", count: 2 },
        { one: "customer", many: "customers", count: 1 },
        { one: "other code", many: "other codes", count: 1 },
      ]);
      // The same letters in another table are another code.
      expect(yield* client.referenceCodeUses({ kind: "rep", code: tax })).toEqual([]);
      const refused = yield* client
        .referenceCodeUses({ kind: "tax_code", code: tax })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(refused._tag).toBe("Forbidden");
    }),
  );

  it.effect("keeps a rep's email and phone, and whatever else the code held", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(ReferenceRpcs);
      const code = zz("R");
      const attributes = { email: "zz.rep@example.com", phone: "555-0142", initials: "ZZ" };
      const rep = yield* client.upsertReferenceCode({ kind: "rep", code, attributes });
      expect(rep.attributes).toEqual(attributes);
      const refused = yield* client
        .upsertReferenceCode({ kind: "rep", code, attributes: { email: " " } })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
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
      expect(failures.map((e) => e._tag)).toEqual(Array(4).fill("ValidationFailed"));

      // A change that leaves out the attributes keeps the stored (valid) ones.
      const renamed = yield* client.upsertReferenceCode({
        kind: "unit",
        code: unit.code,
        description: "Per thousand (test)",
      });
      expect(renamed.attributes).toEqual({ unitType: "quantity", perValue: 1000 });
    }),
  );

  it.effect("types the set-up codes' attributes", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(ReferenceRpcs);
      const location = yield* fixtures.referenceCode("location", zz("L"));

      const classification = yield* client.upsertReferenceCode({
        kind: "classification",
        code: zz("K"),
        attributes: { marginFromPct: 20, marginToPct: 40, nominal: "4000" },
      });
      expect(classification.attributes).toEqual({
        marginFromPct: 20,
        marginToPct: 40,
        nominal: "4000",
      });
      const pallet = yield* client.upsertReferenceCode({
        kind: "pallet_type",
        code: zz("PT"),
        attributes: { weightKg: 18.5 },
      });
      expect(pallet.attributes).toEqual({ weightKg: 18.5 });
      const operation = yield* client.upsertReferenceCode({
        kind: "operation_code",
        code: zz("OP"),
        attributes: { manualTime: true, multiOp: false, outsideProcess: true },
      });
      expect(operation.attributes).toEqual({
        manualTime: true,
        multiOp: false,
        outsideProcess: true,
      });
      const process = yield* client.upsertReferenceCode({
        kind: "outside_process",
        code: zz("X"),
        attributes: { expenseCodes: ["5100", "5110"] },
      });
      expect(process.attributes).toEqual({ expenseCodes: ["5100", "5110"] });
      const costCentre = yield* rolledBack(
        Effect.gen(function* () {
          const inner = yield* RpcTest.makeClient(ReferenceRpcs);
          return yield* inner.upsertReferenceCode({
            kind: "cost_centre",
            code: zz("CC"),
            attributes: {
              locationCode: location,
              materialPct: 10,
              overheadPct: 15,
              subcontractPct: 5,
              dailyOrderBudget: 25000,
              dailyDespatchBudget: 20000,
            },
          });
        }),
      );
      expect(costCentre.attributes).toMatchObject({ locationCode: location, materialPct: 10 });

      const failures = yield* Effect.all(
        [
          client.upsertReferenceCode({
            kind: "pallet_type",
            code: zz("PT"),
            attributes: { weightKg: -1 },
          }),
          client.upsertReferenceCode({
            kind: "operation_code",
            code: zz("OP"),
            attributes: { passwordRequired: true },
          }),
          client.upsertReferenceCode({
            kind: "outside_process",
            code: zz("X"),
            attributes: { expenseCodes: ["1", "2", "3", "4"] },
          }),
          client.upsertReferenceCode({
            kind: "classification",
            code: zz("K"),
            attributes: { marginFromPct: 20, marginToPct: 40, nominal: "  " },
          }),
          client.upsertReferenceCode({
            kind: "cost_centre",
            code: zz("CC"),
            attributes: { locationCode: "ZZNOWHERE" },
          }),
          // The price unit must be a unit code (OrderlineBOX's ValidateUnit).
          client.upsertReferenceCode({
            kind: "delivery_code",
            code: zz("D"),
            attributes: { price: 10, priceUnit: "ZZNOUNIT" },
          }),
          client.upsertReferenceCode({
            kind: "zone",
            code: zz("Z"),
            attributes: { price: 10, priceUnit: "ZZNOUNIT" },
          }),
        ].map(Effect.flip),
      );
      expect(failures.map((e) => e._tag)).toEqual(Array(7).fill("ValidationFailed"));
      expect(failures[5]?.message).toContain("not an active unit");
    }),
  );

  it.effect("keeps exactly one default warehouse", () =>
    rolledBack(
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(ReferenceRpcs);
        const sql = yield* SqlClient.SqlClient;
        // Start from no warehouses, as a new database would.
        yield* sql`UPDATE reference_codes SET active = false, attributes = '{}'
                   WHERE kind = 'warehouse'`;
        const defaults = () =>
          client
            .listReferenceCodes({ kind: "warehouse", limit: 500 })
            .pipe(
              Effect.map((codes) =>
                codes.filter((c) => c.attributes.isDefault === true).map((c) => c.code),
              ),
            );
        const [first, second] = [zz("W"), zz("W")];

        // The first warehouse becomes the default by itself.
        yield* client.upsertReferenceCode({ kind: "warehouse", code: first });
        expect(yield* defaults()).toEqual([first]);
        yield* client.upsertReferenceCode({ kind: "warehouse", code: second, attributes: {} });
        expect(yield* defaults()).toEqual([first]);

        // Marking another moves the flag.
        yield* client.upsertReferenceCode({
          kind: "warehouse",
          code: second,
          attributes: { isDefault: true },
        });
        expect(yield* defaults()).toEqual([second]);

        // The default can't just be unmarked: another must be marked instead.
        const unmarked = yield* client
          .upsertReferenceCode({ kind: "warehouse", code: second, attributes: {} })
          .pipe(Effect.flip);
        expect(unmarked.message).toContain("make another warehouse the default");

        // Retiring the default moves it to the next active warehouse.
        yield* client.setReferenceCodeActive({ kind: "warehouse", code: second, active: false });
        expect(yield* defaults()).toEqual([first]);
        yield* client.setReferenceCodeActive({ kind: "warehouse", code: second, active: true });
        expect(yield* defaults()).toEqual([first]);

        // The database refuses a second default however it is written.
        const twice = yield* sql`
          UPDATE reference_codes SET attributes = '{"isDefault": true}'
          WHERE kind = 'warehouse' AND code = ${second}
        `.pipe(Effect.flip);
        expect(causeMessages(twice)).toContain("reference_codes_one_default_idx");
      }),
    ),
  );

  it.effect("marks at most one CRM task type as the initial default task", () =>
    rolledBack(
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(ReferenceRpcs);
        const [first, second] = [zz("K"), zz("K")];
        const flagged = () =>
          client
            .listReferenceCodes({ kind: "crm_task_type", limit: 500 })
            .pipe(
              Effect.map((codes) =>
                codes.filter((c) => c.attributes.defaultTask === true).map((c) => c.code),
              ),
            );
        yield* client.upsertReferenceCode({
          kind: "crm_task_type",
          code: first,
          description: "ZZ call",
          attributes: { defaultTask: true },
        });
        expect(yield* flagged()).toEqual([first]);
        yield* client.upsertReferenceCode({
          kind: "crm_task_type",
          code: second,
          description: "ZZ visit",
          attributes: { defaultTask: true },
        });
        expect(yield* flagged()).toEqual([second]);
        // Unmarking leaves none marked, and `false` is not stored.
        const cleared = yield* client.upsertReferenceCode({
          kind: "crm_task_type",
          code: second,
          attributes: { defaultTask: false },
        });
        expect(cleared.attributes).toEqual({});
        expect(yield* flagged()).toEqual([]);
        const wrong = yield* client
          .upsertReferenceCode({ kind: "crm_task_type", code: first, attributes: { days: 5 } })
          .pipe(Effect.flip);
        expect(wrong._tag).toBe("ValidationFailed");
      }),
    ),
  );

  it.effect("keeps supplier contracts per outside process", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(ReferenceRpcs);
      const process = yield* fixtures.referenceCode("outside_process", zz("X"));
      const [one, two] = [yield* fixtures.supplier(), yield* fixtures.supplier()];

      const first = yield* client.upsertOutsideProcessContract({
        processCode: process,
        supplierCode: one,
        cost: 0.12,
        preferred: true,
        blanketPo: " ZZ-BL1 ",
      });
      expect(first).toMatchObject({
        processCode: process,
        supplierCode: one,
        cost: 0.12,
        unitCode: "EAC",
        preferred: true,
        blanketPo: "ZZ-BL1",
        currencyCode: "CAD",
      });
      yield* client.upsertOutsideProcessContract({
        processCode: process,
        supplierCode: two,
        cost: 95,
        unitCode: "THO",
        preferred: true,
      });
      const listed = yield* client.listOutsideProcessContracts({ processCode: process });
      // Marking the second preferred cleared the first; preferred comes first.
      expect(listed.map((c) => [c.supplierCode, c.preferred])).toEqual([
        [two, true],
        [one, false],
      ]);

      // A change that leaves out `preferred` and `blanketPo` keeps them.
      const repriced = yield* client.upsertOutsideProcessContract({
        processCode: process,
        supplierCode: one,
        cost: 0.15,
      });
      expect(repriced).toMatchObject({ cost: 0.15, preferred: false, blanketPo: "ZZ-BL1" });
      // Adding one the supplier has already changes nothing.
      const twice = yield* client
        .upsertOutsideProcessContract({
          processCode: process,
          supplierCode: one,
          cost: 99,
          create: true,
        })
        .pipe(Effect.flip);
      expect(twice._tag).toBe("ValidationFailed");

      const costs = yield* client
        .listOutsideProcessContracts({ processCode: process })
        .pipe(asRoles(["sales"]));
      expect(costs.map((c) => c.cost)).toEqual([null, null]);

      const refused = yield* Effect.all(
        [
          client.upsertOutsideProcessContract({
            processCode: zz("NOPE"),
            supplierCode: one,
            cost: 1,
          }),
          client.upsertOutsideProcessContract({
            processCode: process,
            supplierCode: "ZZNOSUPP",
            cost: 1,
          }),
          client.upsertOutsideProcessContract({
            processCode: process,
            supplierCode: one,
            cost: 1,
            unitCode: "ZZNOUNIT",
          }),
        ].map(Effect.flip),
      );
      expect(refused.map((e) => [e._tag, "field" in e ? e.field : ""])).toEqual([
        ["UnknownReference", "processCode"],
        ["UnknownReference", "supplierCode"],
        ["UnknownReference", "unitCode"],
      ]);

      yield* client.deleteOutsideProcessContract({ processCode: process, supplierCode: one });
      const left = yield* client.listOutsideProcessContracts({ processCode: process });
      expect(left.map((c) => c.supplierCode)).toEqual([two]);
      const missing = yield* client
        .deleteOutsideProcessContract({ processCode: process, supplierCode: one })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("lists the number sequences and only raises them", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(ReferenceRpcs);
      const name = `zz_${zz().toLowerCase()}`;
      yield* sql`INSERT INTO number_sequences (name, next_value) VALUES (${name}, 1000)`;

      const sequences = yield* client.listNumberSequences();
      expect(sequences.map((s) => s.name)).toEqual(expect.arrayContaining(["job", name]));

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

      // What a rep is paid is for whoever runs the commission report, not for Sales or the
      // order desk, who issues invoices.
      const rep = zz("R");
      yield* client.upsertReferenceCode({
        kind: "rep",
        code: rep,
        attributes: { phone: "555-0100", commissionPct: 5 },
      });
      const repsAs = (role: Role) =>
        client.listReferenceCodes({ kind: "rep", limit: 500 }).pipe(asRoles([role]));
      expect(find(yield* repsAs("sales"), rep)).toEqual({ phone: "555-0100" });
      expect(find(yield* repsAs("orderdesk"), rep)).toEqual({ phone: "555-0100" });
      expect(find(yield* repsAs("accounts"), rep)).toEqual({
        phone: "555-0100",
        commissionPct: 5,
      });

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

      // A cost centre's costing percentages are costs.
      const costCentre = yield* rolledBack(
        Effect.gen(function* () {
          const inner = yield* RpcTest.makeClient(ReferenceRpcs);
          yield* inner.upsertReferenceCode({
            kind: "cost_centre",
            code: zz("CC"),
            attributes: { materialPct: 10, dailyOrderBudget: 5000 },
          });
          return yield* inner
            .listReferenceCodes({ kind: "cost_centre", limit: 500 })
            .pipe(asRoles(["sales"]));
        }),
      );
      expect(costCentre.every((c) => !("materialPct" in c.attributes))).toBe(true);
      expect(costCentre.some((c) => c.attributes.dailyOrderBudget === 5000)).toBe(true);
    }),
  );
});
