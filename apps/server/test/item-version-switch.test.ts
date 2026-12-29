import { expect, layer } from "@effect/vitest";
import { type IsoDate, itemNumber, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * Trello card 60: an open line and its unstarted job switched to the latest version of their
 * item from a notice, the old printed job sheet voided, a new price approved before the line
 * takes it, and the switch readable in History.
 */

const day = (s: string) => s as IsoDate;

const rows = <A extends object>(query: Effect.Effect<ReadonlyArray<A>, unknown, unknown>) =>
  query as Effect.Effect<ReadonlyArray<A>>;

/** An approved item ordered with a job whose sheet has been printed, and a corrected v2. */
const ordered = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const customerCode = yield* fixtures.customer();
  const machine = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
  const { line } = yield* client.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 1000,
    dueOn: day("2033-03-04"),
  });
  const woNo = line.worksOrderNo!;
  yield* sql`UPDATE works_orders SET job_sheet_printed_at = now() WHERE wo_no = ${woNo}`;
  // The corrected design: 1/16" more of length, and dearer at 1,000 (1.60 each, was 1.50).
  const [version] = yield* rows(sql<{ id: number }>`
    INSERT INTO spec_versions (spec_id, version_no, status, description, length_16ths,
                               width_16ths, depth_16ths, blank_width_16ths, blank_length_16ths)
    VALUES (${spec.specId}, 2, 'approved', 'Test RSC corrected', 200, 160, 128, 293, 752)
    RETURNING id
  `);
  yield* sql`UPDATE specs SET latest_version = 2 WHERE id = ${spec.specId}`;
  yield* sql`
    INSERT INTO spec_qty_breaks (spec_version_id, seq, quantity, total_cost_per_1000,
                                 markup_pct, price_each)
    VALUES (${version!.id}, 1, 500, 1400, 50, 2.10), (${version!.id}, 2, 1000, 1100, 45, 1.60)
  `;
  yield* sql`
    INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, setup_minutes, run_speed,
                                operators)
    SELECT ${version!.id}, r.seq, r.machine_code, r.setup_minutes, r.run_speed, r.operators
    FROM spec_route_ops r JOIN spec_versions v ON v.id = r.spec_version_id
    WHERE v.spec_id = ${spec.specId} AND v.version_no = 1
  `;
  const to = itemNumber(spec.specNo, 2);
  return { sql, client, spec, line, woNo, to };
}).pipe(Effect.orDie);

const booked = (woNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const operator = yield* fixtures.referenceCode("operator", zz("O"));
    yield* sql`
      INSERT INTO production_bookings (job_operation_id, good_qty, operator_code)
      SELECT id, 10, ${operator} FROM job_operations WHERE wo_no = ${woNo} ORDER BY seq LIMIT 1
    `;
  }).pipe(Effect.orDie);

layer(testLayer(RpcHandlers), { timeout: 30_000 })("switching to the latest version", (it) => {
  it.effect("lists the line on the older version, and locks it once the job starts", () =>
    Effect.gen(function* () {
      const { client, spec, line, woNo, to } = yield* ordered;
      const [outdated] = yield* client.listOutdatedOrderLines({ specNo: spec.specNo });
      expect(outdated).toMatchObject({
        lineId: line.id,
        partNo: spec.specNo,
        latestVersionNo: 2,
        latestPartNo: to,
        woNo,
        lockedReason: null,
      });
      expect(yield* client.listOutdatedOrderLines({ woNo })).toHaveLength(1);
      expect(yield* client.listOutdatedOrderLines({ orderNo: line.orderNo })).toHaveLength(1);

      yield* booked(woNo);
      const [locked] = yield* client.listOutdatedOrderLines({ woNo });
      expect(locked!.lockedReason).toContain(`Job ${woNo} has started`);
      const preview = yield* client.previewOrderLineItemChange({
        lineId: line.id,
        specNo: spec.specNo,
        versionNo: 2,
      });
      expect(preview.refusal).toContain(`job ${woNo} has started`);
    }),
  );

  it.effect("previews the switch without making it", () =>
    Effect.gen(function* () {
      const { sql, client, spec, line, woNo, to } = yield* ordered;
      const preview = yield* client.previewOrderLineItemChange({
        lineId: line.id,
        specNo: spec.specNo,
        versionNo: 2,
      });
      expect(preview).toMatchObject({
        fromPartNo: spec.specNo,
        toPartNo: to,
        refusal: null,
        jobFollows: true,
        priceDiffers: true,
        price: line.price,
        costPrice: line.costPrice,
        newCostPrice: 1.1,
      });
      expect(preview.newPrice).toBeGreaterThan(line.price!);
      expect(preview.notes[0]).toContain("is void");

      // Rolled back: the line, its job and the version are as they were.
      const order = yield* client.getSalesOrder({ orderNo: line.orderNo });
      expect(order.lines[0]!.partNo).toBe(spec.specNo);
      const [job] = yield* rows(sql<{ partId: number; printed: boolean; note: string }>`
        SELECT part_id AS "partId", job_sheet_printed_at IS NOT NULL AS printed,
               job_sheet_void_note AS note
        FROM works_orders WHERE wo_no = ${woNo}
      `);
      expect(job).toEqual({ partId: line.partId, printed: true, note: "" });
      const [status] = yield* rows(sql<{ status: string }>`
        SELECT status FROM spec_versions WHERE spec_id = ${spec.specId} AND version_no = 2
      `);
      expect(status!.status).toBe("approved");
    }),
  );

  it.effect("voids the printed job sheet until it is printed again", () =>
    Effect.gen(function* () {
      const { client, spec, line, woNo, to } = yield* ordered;
      yield* client.changeOrderLineItem({ lineId: line.id, specNo: spec.specNo, versionNo: 2 });
      expect(yield* client.listOutdatedOrderLines({ woNo })).toEqual([]);

      const job = yield* client.getWorksOrder({ woNo });
      expect(job.jobSheetPrintedAt).toBeNull();
      expect(job.jobSheetVoidNote).toMatch(
        new RegExp(`^Job sheet printed \\d\\d/\\d\\d/\\d\\d is void: item changed to ${to}$`),
      );
      const sheet = yield* client.getJobSheet({ woNo });
      expect(sheet.jobSheetVoidNote).toBe(job.jobSheetVoidNote);

      // Printed again: no longer waiting, and the new sheet still says what it replaces.
      const printed = yield* client.markJobSheetPrinted({ woNo });
      expect(printed.jobSheetPrintedAt).not.toBeNull();
      expect(printed.jobSheetVoidNote).toBe(job.jobSheetVoidNote);
    }),
  );

  it.effect("frees stock of the old item held for the job", () =>
    Effect.gen(function* () {
      const { sql, client, spec, line, woNo } = yield* ordered;
      // 400 of the old item put aside for the job from stock: the job now makes another item.
      yield* client.adjustStock({
        partId: line.partId!,
        quantityDelta: 400,
        reasonText: "found",
        worksOrderNo: woNo,
      });
      const held = sql<{ woNo: number | null; quantity: number }>`
        SELECT works_order_no AS "woNo", quantity::float8 AS quantity
        FROM pallets WHERE part_id = ${line.partId!} AND quantity > 0
      `.pipe(Effect.orDie);
      expect(yield* held).toEqual([{ woNo, quantity: 400 }]);

      yield* client.changeOrderLineItem({ lineId: line.id, specNo: spec.specNo, versionNo: 2 });
      expect(yield* held).toEqual([{ woNo: null, quantity: 400 }]);
    }),
  );

  it.effect("puts the line on the new price with prices.edit", () =>
    Effect.gen(function* () {
      const { client, spec, line } = yield* ordered;
      const preview = yield* client.previewOrderLineItemChange({
        lineId: line.id,
        specNo: spec.specNo,
        versionNo: 2,
      });
      const changed = yield* client.changeOrderLineItem({
        lineId: line.id,
        specNo: spec.specNo,
        versionNo: 2,
        useNewPrice: true,
      });
      expect(changed.price).toBe("changed");
      expect(changed.line.price).toBe(preview.newPrice);
      const order = yield* client.getSalesOrder({ orderNo: line.orderNo });
      expect(order.priceChanges).toEqual([]);
      expect(order.amendments[0]).toMatchObject({
        oldPrice: line.price,
        newPrice: preview.newPrice,
      });
    }),
  );

  it.effect("takes the new item's price per pallet with its price", () =>
    Effect.gen(function* () {
      const { sql, client, spec, line, to } = yield* ordered;
      // The corrected item goes on a dearer pallet, at the price each the line already has.
      yield* sql`
        UPDATE spec_versions SET pallet_price = 40 WHERE spec_id = ${spec.specId} AND version_no = 2
      `;
      yield* sql`
        UPDATE spec_qty_breaks SET price_each = ${line.price}
        WHERE quantity = 1000 AND spec_version_id =
          (SELECT id FROM spec_versions WHERE spec_id = ${spec.specId} AND version_no = 2)
      `;
      const target = { lineId: line.id, specNo: spec.specNo, versionNo: 2 };
      expect(yield* client.previewOrderLineItemChange(target)).toMatchObject({
        priceDiffers: true,
        price: line.price,
        newPrice: line.price,
        palletPrice: null,
        newPalletPrice: 40,
      });

      const asked = yield* client
        .changeOrderLineItem({ ...target, useNewPrice: true })
        .pipe(asRoles(["sales"]));
      expect(asked).toMatchObject({ price: "awaiting_approval", line: { palletPrice: null } });
      const order = yield* client.getSalesOrder({ orderNo: line.orderNo });
      expect(order.priceChanges).toMatchObject([
        { toPartNo: to, oldPalletPrice: null, newPalletPrice: 40 },
      ]);
      const hidden = yield* client
        .getSalesOrder({ orderNo: line.orderNo })
        .pipe(asRoles(["production"]));
      expect(hidden.priceChanges).toMatchObject([{ newPrice: null, newPalletPrice: null }]);
      const approved = yield* client.decideOrderLinePriceChange({
        id: order.priceChanges[0]!.id,
        approve: true,
      });
      expect(approved).toMatchObject({ price: line.price, palletPrice: 40 });

      // With prices.edit it is taken at once: here back to the first item, which has none.
      const back = yield* client.changeOrderLineItem({
        ...target,
        versionNo: 1,
        useNewPrice: true,
      });
      expect(back).toMatchObject({ price: "changed", line: { palletPrice: null } });
    }),
  );

  it.effect("asks for the new price without prices.edit, and keeps the line's until approved", () =>
    Effect.gen(function* () {
      const { client, spec, line, to } = yield* ordered;
      const changed = yield* client
        .changeOrderLineItem({
          lineId: line.id,
          specNo: spec.specNo,
          versionNo: 2,
          useNewPrice: true,
        })
        .pipe(asRoles(["sales"]));
      expect(changed.price).toBe("awaiting_approval");
      expect(changed.line.price).toBe(line.price);

      const order = yield* client.getSalesOrder({ orderNo: line.orderNo });
      const [asked] = order.priceChanges;
      expect(asked).toMatchObject({
        lineId: line.id,
        fromPartNo: spec.specNo,
        toPartNo: to,
        oldPrice: line.price,
      });
      // Deciding needs prices.edit.
      const refused = yield* client
        .decideOrderLinePriceChange({ id: asked!.id, approve: true })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden" });

      const approved = yield* client.decideOrderLinePriceChange({ id: asked!.id, approve: true });
      expect(approved.price).toBe(asked!.newPrice);
      const after = yield* client.getSalesOrder({ orderNo: line.orderNo });
      expect(after.priceChanges).toEqual([]);
      const again = yield* client
        .decideOrderLinePriceChange({ id: asked!.id, approve: false })
        .pipe(Effect.flip);
      expect(again).toMatchObject({ _tag: "InvalidState" });
    }),
  );

  it.effect("keeps the line's price when the new one is rejected", () =>
    Effect.gen(function* () {
      const { client, spec, line } = yield* ordered;
      yield* client
        .changeOrderLineItem({
          lineId: line.id,
          specNo: spec.specNo,
          versionNo: 2,
          useNewPrice: true,
        })
        .pipe(asRoles(["sales"]));
      const order = yield* client.getSalesOrder({ orderNo: line.orderNo });
      const rejected = yield* client.decideOrderLinePriceChange({
        id: order.priceChanges[0]!.id,
        approve: false,
      });
      expect(rejected.price).toBe(line.price);
    }),
  );

  it.effect("records the switch in the order's and the job's History by item number", () =>
    Effect.gen(function* () {
      const { client, spec, line, woNo, to } = yield* ordered;
      yield* client.changeOrderLineItem({ lineId: line.id, specNo: spec.specNo, versionNo: 2 });

      const switched = (fields: ReadonlyArray<{ field: string; before: string | null }>) =>
        fields.find((f) => f.field === "part_id");
      const order = yield* client.listRecordHistory({
        kind: "salesOrder",
        key: String(line.orderNo),
      });
      const lineEntry = order.entries.find((e) => switched(e.fields) !== undefined);
      expect(lineEntry).toMatchObject({ table: "sales_order_lines" });
      expect(switched(lineEntry!.fields)).toMatchObject({ before: spec.specNo, after: to });

      const job = yield* client.listRecordHistory({ kind: "job", key: String(woNo) });
      const jobEntry = job.entries.find((e) => switched(e.fields) !== undefined);
      expect(switched(jobEntry!.fields)).toMatchObject({ before: spec.specNo, after: to });
      expect(jobEntry!.fields.find((f) => f.field === "job_sheet_void_note")?.after).toContain(
        `is void: item changed to ${to}`,
      );
    }),
  );
});
