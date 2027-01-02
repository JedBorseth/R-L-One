import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcHandlers } from "../src/handlers.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/**
 * An approved or ordered item changed in place (docs/departures.md, "An item is edited in
 * place"): jobs not started follow it, started jobs and issued paperwork stay as they were.
 */

const day = (s: string) => s as IsoDate;
const DUE = day("2033-05-02");

/** An item with a customer ref and a pallet quantity, on two orders of 1,000, each with a job. */
const ordered = Effect.gen(function* () {
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
  const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
  const { specNo, specVersionId } = yield* fixtures.spec(customerCode, {
    machines: [yield* fixtures.machine()],
  });
  const customerRef = zz("OLD");
  yield* rpc.updateSpecVersion({
    specNo,
    customerRef,
    palletQty: 250,
    priceUnitCode: "EAC",
    joint: "internal",
  });
  const order = () =>
    rpc
      .createOrderFromSpec({ specNo, quantity: 1000, dueOn: DUE })
      .pipe(Effect.map(({ line }) => ({ line, woNo: line.worksOrderNo! })));
  const started = yield* order();
  const waiting = yield* order();
  yield* rpc.markJobSheetPrinted({ woNo: started.woNo });
  yield* rpc.markJobSheetPrinted({ woNo: waiting.woNo });
  yield* rpc.bookToStock({ woNo: started.woNo, quantity: 400 });
  return { client: rpc, customerCode, specNo, specVersionId, customerRef, started, waiting };
});

layer(testLayer(RpcHandlers), { timeout: 30_000 })("items changed in place", (it) => {
  it("changes the packing of an ordered item without a reason", function* () {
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
    expect((yield* client.getWorksOrder({ woNo: started.woNo })).jobSheetPrintedAt).not.toBeNull();

    // A colleague's save since this one was opened is not written over.
    yield* client
      .updateSpecVersion({ specNo, seen: before.revisions.design, palletQty: 200 })
      .pipe(refusedAs("InvalidState"));
  });

  it("asks why what is made changes, and keeps started jobs as they were", function* () {
    const { client, specNo, started, waiting } = yield* ordered;
    const change = { specNo, length16ths: 200, joint: "external" } as const;
    yield* client
      .updateSpecVersion(change)
      .pipe(refusedAs("ValidationFailed", "give a reason for changing its size and joint"));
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
  });

  it("says the costing and route are out of date until each is seen to", function* () {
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
    yield* client
      .setSpecRoute({ specNo, route: [] })
      .pipe(asRoles(["estimating"]), refusedAs("InvalidState"));
    const next = yield* client.raiseSpecVersion({ specNo, versionReason: reason });
    expect(next.outdated).toEqual({ costing: ["size", "joint"], route: [] });
    const checked = yield* client.markSpecChecked({ specNo, versionNo: 1, part: "costing" });
    expect(checked.outdated.costing).toEqual([]);
  });

  it("gives an ordered item with no steps, and its waiting jobs, their route in one save", function* () {
    const customerCode = yield* fixtures.customer();
    const { specNo } = yield* fixtures.spec(customerCode, { machines: [] });
    const [first, second] = [yield* fixtures.machine(), yield* fixtures.machine()];
    const order = (dueOn: IsoDate) =>
      rpc
        .createOrderFromSpec({ specNo, quantity: 1000, dueOn })
        .pipe(Effect.map(({ line }) => line.worksOrderNo!));
    const woNo = yield* order(DUE);
    const repeat = yield* order(DUE);
    yield* rpc.markJobSheetPrinted({ woNo });
    const input = {
      woNos: [woNo, repeat] as const,
      steps: [
        { seq: 10, machineCode: first },
        { seq: 20, machineCode: second },
      ] as const,
      saveToItem: true,
    };
    yield* rpc.setJobSteps(input).pipe(asRoles(["production"]));

    for (const each of [woNo, repeat]) {
      const job = yield* rpc.getWorksOrder({ woNo: each });
      expect(job.operations.map((op) => op.machineCode)).toEqual([first, second]);
      expect(job.operations.every((op) => op.plannedOn !== null)).toBe(true);
    }
    expect((yield* rpc.getWorksOrder({ woNo })).jobSheetPrintedAt).toBeNull();
    // The next order copies them, and the item says who gave it a route after it was ordered.
    const next = yield* rpc.getWorksOrder({ woNo: yield* order(DUE) });
    expect(next.operations.map((op) => op.machineCode)).toEqual([first, second]);
    const events = yield* rpc.listSpecEvents({ specNo });
    expect(events.map((e) => e.note)).toEqual([
      `${specNo}, route: no steps to ${first}, ${second}`,
    ]);

    // Pressed again, it adds nothing; and jobs of two items are not one route.
    yield* rpc.setJobSteps(input).pipe(refusedAs("InvalidState"));
    const other = yield* fixtures.spec(customerCode, { machines: [] });
    const { line } = yield* rpc.createOrderFromSpec({
      specNo: other.specNo,
      quantity: 10,
      dueOn: DUE,
    });
    yield* rpc
      .setJobSteps({ ...input, woNos: [woNo, line.worksOrderNo!] })
      .pipe(refusedAs("ValidationFailed"));

    // Planning changes the route of an ordered item later too; Sales does not.
    const route = [{ seq: 10, machineCode: second }];
    yield* rpc.setSpecRoute({ specNo, route }).pipe(asRoles(["sales"]), refusedAs("InvalidState"));
    const changed = yield* rpc.setSpecRoute({ specNo, route }).pipe(asRoles(["production"]));
    expect(changed.route.map((op) => op.machineCode)).toEqual([second]);
  });

  it("leaves issued papers with the customer's old reference", function* () {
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
  });

  it("keeps an approved item from staff who may not change prices", function* () {
    const { client, specNo, customerCode } = yield* ordered;
    yield* client
      .updateSpecVersion({ specNo, palletQty: 300 })
      .pipe(asRoles(["sales"]), refusedAs("InvalidState"));
    const archived = yield* fixtures.spec(customerCode);
    yield* client.archiveSpec({ specNo: archived.specNo, archived: true });
    expect(
      yield* client
        .updateSpecVersion({ specNo: archived.specNo, palletQty: 300 })
        .pipe(Effect.flip),
    ).toMatchObject({ _tag: "InvalidState", message: "The item is archived" });
  });

  it("raises a new version with the change instead", function* () {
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
    const versions = yield* sql`
        SELECT 1 FROM spec_versions v JOIN specs s ON s.id = v.spec_id WHERE s.item_no = ${specNo}
      `;
    expect(versions).toHaveLength(2);
  });
});
