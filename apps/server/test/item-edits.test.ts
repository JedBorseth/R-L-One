import { expect, layer } from "@effect/vitest";
import { type IsoDate, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * An approved or ordered item changed in place (docs/departures.md, "An item is edited in
 * place"): jobs not started follow it, started jobs and issued paperwork stay as they were.
 */

const day = (s: string) => s as IsoDate;
const DUE = day("2033-05-02");

/** An item with a customer ref and a pallet quantity, on two orders of 1,000, each with a job. */
const ordered = Effect.gen(function* () {
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
  const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
  const { specNo, specVersionId } = yield* fixtures.spec(customerCode, {
    machines: [yield* fixtures.machine()],
  });
  const customerRef = zz("OLD");
  yield* client.updateSpecVersion({
    specNo,
    customerRef,
    palletQty: 250,
    priceUnitCode: "EAC",
    joint: "internal",
  });
  const order = () =>
    client
      .createOrderFromSpec({ specNo, quantity: 1000, dueOn: DUE })
      .pipe(Effect.map(({ line }) => ({ line, woNo: line.worksOrderNo! })));
  const started = yield* order();
  const waiting = yield* order();
  yield* client.markJobSheetPrinted({ woNo: started.woNo });
  yield* client.markJobSheetPrinted({ woNo: waiting.woNo });
  yield* client.bookToStock({ woNo: started.woNo, quantity: 400 });
  return { client, customerCode, specNo, specVersionId, customerRef, started, waiting };
});

layer(testLayer(RpcHandlers), { timeout: 30_000 })("items changed in place", (it) => {
  it.effect("changes the packing of an ordered item without a reason", () =>
    Effect.gen(function* () {
      const { client, specNo, started, waiting } = yield* ordered;
      const before = yield* client.getSpec({ specNo });
      expect(before.inUse).toEqual({
        ordered: true,
        jobsToStart: [waiting.woNo],
        jobsStarted: [started.woNo],
        boardPoNos: [],
      });
      const saved = yield* client.updateSpecVersion({
        specNo,
        seen: before.revisions.design,
        palletQty: 300,
        straps: 2,
        altRef: "ZZ-ALT",
      });
      expect(saved).toMatchObject({ versionNo: 1, status: "live", palletQty: 300, straps: 2 });
      expect(saved.outdated).toEqual({ costing: [], route: [] });

      // The job not started is packed the new way, on a new sheet; the other finishes as it began.
      const sheet = (woNo: number) => client.getJobSheet({ woNo });
      expect((yield* sheet(waiting.woNo)).palletQty).toBe(300);
      expect((yield* sheet(started.woNo)).palletQty).toBe(250);
      const job = yield* client.getWorksOrder({ woNo: waiting.woNo });
      expect(job.jobSheetPrintedAt).toBeNull();
      expect(job.jobSheetVoidNote).toContain("changed (pallet and packing)");
      expect(
        (yield* client.getWorksOrder({ woNo: started.woNo })).jobSheetPrintedAt,
      ).not.toBeNull();

      // A colleague's save since this one was opened is not written over.
      const stale = yield* client
        .updateSpecVersion({ specNo, seen: before.revisions.design, palletQty: 200 })
        .pipe(Effect.flip);
      expect(stale._tag).toBe("InvalidState");
    }),
  );

  it.effect("asks why what is made changes, and keeps started jobs as they were", () =>
    Effect.gen(function* () {
      const { client, specNo, started, waiting } = yield* ordered;
      const change = { specNo, length16ths: 200, joint: "external" } as const;
      const unexplained = yield* client.updateSpecVersion(change).pipe(Effect.flip);
      expect(unexplained).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("give a reason for changing its size and joint"),
      });
      expect((yield* client.getSpec({ specNo })).length16ths).toBe(192);

      const saved = yield* client.updateSpecVersion({ ...change, reason: "ZZ longer contents" });
      expect(saved).toMatchObject({ versionNo: 1, length16ths: 200, joint: "external" });
      const sheet = (woNo: number) => client.getJobSheet({ woNo });
      expect(yield* sheet(waiting.woNo)).toMatchObject({ length16ths: 200, joint: "external" });
      expect(yield* sheet(started.woNo)).toMatchObject({ length16ths: 192, joint: "internal" });
      const job = (woNo: number) => client.getWorksOrder({ woNo });
      expect((yield* job(waiting.woNo)).jobSheetVoidNote).toContain("(size and joint)");
      expect((yield* job(started.woNo)).jobSheetPrintedAt).not.toBeNull();

      // A second change still leaves the started job on the design it began with.
      yield* client.updateSpecVersion({ specNo, length16ths: 208, reason: "ZZ longer still" });
      expect((yield* sheet(started.woNo)).length16ths).toBe(192);
      // So does the tag on the pallet it made.
      const sql = yield* SqlClient.SqlClient;
      const pallets = yield* sql<{ id: number }>`
        SELECT id FROM pallets WHERE works_order_no = ${started.woNo}
      `;
      const tags = yield* client.listLoadTags({ palletIds: pallets.map((p) => p.id) });
      expect(tags.map((t) => t.length16ths)).toEqual([192]);
      expect((yield* sheet(waiting.woNo)).length16ths).toBe(208);

      const events = yield* client.listSpecEvents({ specNo });
      expect(events.map((e) => [e.kind, e.note])).toEqual([
        ["design_changed", `${specNo}, size: ZZ longer still`],
        ["design_changed", `${specNo}, size and joint: ZZ longer contents`],
      ]);
    }),
  );

  it.effect("says the costing and route are out of date until each is seen to", () =>
    Effect.gen(function* () {
      const { client, specNo } = yield* ordered;
      const reason = "ZZ test";
      const saved = yield* client.updateSpecVersion({
        specNo,
        joint: "external",
        length16ths: 200,
        reason,
      });
      expect(saved.outdated).toEqual({ costing: ["size", "joint"], route: ["joint"] });

      // Raised from here, the new version is as far out of date.
      const machine = yield* fixtures.machine();
      const routed = yield* client.setSpecRoute({
        specNo,
        route: [{ seq: 10, machineCode: machine }],
      });
      expect(routed.route.map((op) => op.machineCode)).toEqual([machine]);
      expect(routed.outdated.route).toEqual([]);
      // Nothing left to put right: the approved route is fixed again.
      const refused = yield* client
        .setSpecRoute({ specNo, route: [] })
        .pipe(asRoles(["estimating"]), Effect.flip);
      expect(refused._tag).toBe("InvalidState");
      const next = yield* client.raiseSpecVersion({ specNo, versionReason: reason });
      expect(next.outdated).toEqual({ costing: ["size", "joint"], route: [] });
      const checked = yield* client.markSpecChecked({ specNo, versionNo: 1, part: "costing" });
      expect(checked.outdated.costing).toEqual([]);
    }),
  );

  it.effect(
    "gives an ordered item with no steps, and its waiting jobs, their route in one save",
    () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const customerCode = yield* fixtures.customer();
        const { specNo } = yield* fixtures.spec(customerCode, { machines: [] });
        const [first, second] = [yield* fixtures.machine(), yield* fixtures.machine()];
        const order = (dueOn: IsoDate) =>
          client
            .createOrderFromSpec({ specNo, quantity: 1000, dueOn })
            .pipe(Effect.map(({ line }) => line.worksOrderNo!));
        const woNo = yield* order(DUE);
        const repeat = yield* order(DUE);
        yield* client.markJobSheetPrinted({ woNo });
        const input = {
          woNos: [woNo, repeat] as const,
          steps: [
            { seq: 10, machineCode: first },
            { seq: 20, machineCode: second },
          ] as const,
          saveToItem: true,
        };
        yield* client.setJobSteps(input).pipe(asRoles(["production"]));

        for (const each of [woNo, repeat]) {
          const job = yield* client.getWorksOrder({ woNo: each });
          expect(job.operations.map((op) => op.machineCode)).toEqual([first, second]);
          expect(job.operations.every((op) => op.plannedOn !== null)).toBe(true);
        }
        expect((yield* client.getWorksOrder({ woNo })).jobSheetPrintedAt).toBeNull();
        // The next order copies them, and the item says who gave it a route after it was ordered.
        const next = yield* client.getWorksOrder({ woNo: yield* order(DUE) });
        expect(next.operations.map((op) => op.machineCode)).toEqual([first, second]);
        const events = yield* client.listSpecEvents({ specNo });
        expect(events.map((e) => e.note)).toEqual([
          `${specNo}, route: no steps to ${first}, ${second}`,
        ]);

        // Pressed again, it adds nothing; and jobs of two items are not one route.
        const again = yield* client.setJobSteps(input).pipe(Effect.flip);
        expect(again._tag).toBe("InvalidState");
        const other = yield* fixtures.spec(customerCode, { machines: [] });
        const { line } = yield* client.createOrderFromSpec({
          specNo: other.specNo,
          quantity: 10,
          dueOn: DUE,
        });
        const mixed = yield* client
          .setJobSteps({ ...input, woNos: [woNo, line.worksOrderNo!] })
          .pipe(Effect.flip);
        expect(mixed._tag).toBe("ValidationFailed");

        // Planning changes the route of an ordered item later too; Sales does not.
        const route = [{ seq: 10, machineCode: second }];
        const refused = yield* client
          .setSpecRoute({ specNo, route })
          .pipe(asRoles(["sales"]), Effect.flip);
        expect(refused._tag).toBe("InvalidState");
        const changed = yield* client.setSpecRoute({ specNo, route }).pipe(asRoles(["production"]));
        expect(changed.route.map((op) => op.machineCode)).toEqual([second]);
      }),
  );

  it.effect("leaves issued papers with the customer's old reference", () =>
    Effect.gen(function* () {
      const { client, customerCode, specNo, customerRef, started } = yield* ordered;
      const shipped = yield* client.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: started.line.id, quantity: 400 }],
      });
      yield* client.issueInvoices({ invoiceNos: [shipped.invoiceNo!] });
      yield* client.updateSpecVersion({ specNo, customerRef: zz("NEW") });
      const despatch = yield* client.getDespatch({ despatchNo: shipped.despatchNo });
      expect(despatch.lines.map((l) => l.customerRef)).toEqual([customerRef]);
      const invoice = yield* client.getInvoice({ invoiceNo: shipped.invoiceNo! });
      expect(invoice.lines.filter((l) => !l.isCharge).map((l) => l.customerRef)).toEqual([
        customerRef,
      ]);
    }),
  );

  it.effect("keeps an approved item from staff who may not change prices", () =>
    Effect.gen(function* () {
      const { client, specNo, customerCode } = yield* ordered;
      const refused = yield* client
        .updateSpecVersion({ specNo, palletQty: 300 })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(refused._tag).toBe("InvalidState");
      const archived = yield* fixtures.spec(customerCode);
      yield* client.archiveSpec({ specNo: archived.specNo, archived: true });
      expect(
        yield* client
          .updateSpecVersion({ specNo: archived.specNo, palletQty: 300 })
          .pipe(Effect.flip),
      ).toMatchObject({ _tag: "InvalidState", message: "The item is archived" });
    }),
  );

  it.effect("raises a new version with the change instead", () =>
    Effect.gen(function* () {
      const { client, specNo, waiting } = yield* ordered;
      const { revisions } = yield* client.getSpec({ specNo });
      const next = yield* client.raiseSpecVersion({
        specNo,
        versionReason: "ZZ longer contents",
        seen: revisions.design,
        design: { length16ths: 200 },
      });
      expect(next).toMatchObject({ versionNo: 2, status: "pending", length16ths: 200 });
      expect((yield* client.getSpec({ specNo, versionNo: 1 })).length16ths).toBe(192);
      expect((yield* client.getJobSheet({ woNo: waiting.woNo })).length16ths).toBe(192);
      const badDesign = yield* client
        .raiseSpecVersion({ specNo, versionReason: "ZZ", design: { priceUnitCode: "ZZNONE" } })
        .pipe(Effect.flip);
      expect(["UnknownReference", "ValidationFailed", "InvalidState"]).toContain(badDesign._tag);
      const sql = yield* SqlClient.SqlClient;
      const versions = yield* sql`
        SELECT 1 FROM spec_versions v JOIN specs s ON s.id = v.spec_id WHERE s.item_no = ${specNo}
      `;
      expect(versions).toHaveLength(2);
    }),
  );
});
