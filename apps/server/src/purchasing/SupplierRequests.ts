import {
  Code,
  inchesText,
  MAX_REQUEST_SUPPLIERS,
  SupplierRequest,
  type SupplierRequestBreakInput,
  type SupplierRequestItemInput,
  type SupplierRequestRpcs,
  type ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { columnsOf } from "../customers/sqlHelpers.ts";
import { actorId } from "../shared/Actor.ts";
import { runAfterCommit } from "../shared/afterCommit.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { References } from "../shared/References.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import type { Payloads } from "./payload.ts";
import { SupplierRequestNotices } from "./SupplierRequestNotices.ts";
import { given } from "./sqlParts.ts";

const readRequests = rowsAs(SupplierRequest);
const readSpecs = rowsOf({ id: Schema.Int, description: Schema.String });
const readGrades = rowsOf({ grade: Schema.String });
const readSuppliers = rowsOf({ code: Schema.String, inactive: Schema.Boolean });
const readRequestNos = rowsOf({ requestNo: Schema.Int });
const readState = rowsOf({
  status: Schema.String,
  items: Schema.Int,
  seqs: Schema.Array(Schema.Int),
});

type Sent = Payloads<typeof SupplierRequestRpcs>;
interface ResolvedItem {
  readonly specId: number | null;
  readonly description: string;
  readonly board: NonNullable<SupplierRequestItemInput["board"]> | null;
  readonly breaks: ReadonlyArray<SupplierRequestBreakInput>;
}

const BOARD_PRICE_UNIT = Schema.decodeUnknownSync(Code)("MSF");

/** The unit a price is in, kept only when it isn't the quantity's own. */
const priceUnitOf = (b: SupplierRequestBreakInput) =>
  b.priceUnitCode === undefined || b.priceUnitCode === (b.unitCode ?? "EAC")
    ? null
    : b.priceUnitCode;

const STATUS = `(CASE WHEN r.cancelled_at IS NOT NULL THEN 'cancelled'
                      WHEN r.replied_on IS NOT NULL THEN 'replied'
                      WHEN r.sent_at IS NOT NULL THEN 'sent' ELSE 'draft' END)`;

/**
 * Supplier quote requests (domain SupplierRequest.ts; OrderlineBOX PCKt001dq, PCKt001dk, PCKp023).
 * The request row keeps its first item's spec and description, so a request reads the same with one
 * item or several.
 */
export class SupplierRequests extends Context.Service<SupplierRequests>()(
  "rl-one/purchasing/SupplierRequests",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const notices = yield* SupplierRequestNotices;

      const select = sql`
        SELECT r.request_no AS "requestNo", ${sql.literal(STATUS)} AS status,
               r.supplier_code AS "supplierCode", s.name AS "supplierName",
               coalesce(s.po_email, '') AS "supplierEmail",
               s.currency_code AS "currencyCode", r.group_no AS "groupNo",
               ARRAY(SELECT po.po_no FROM purchase_orders po
                     WHERE po.supplier_request_no = r.request_no ORDER BY po.po_no) AS orders,
               sp.item_no AS "specNo", sp.customer_code AS "customerCode",
               q.quote_no AS "quoteNo", q.reference AS "quoteReference",
               r.description, r.notes, r.reply_by::text AS "replyBy",
               coalesce((SELECT json_agg(json_build_object(
                          'seq', i.seq, 'specNo', x.item_no, 'customerCode', x.customer_code,
                          'description', i.description,
                          'details', CASE WHEN v.id IS NOT NULL THEN json_build_object(
                            'length16ths', v.length_16ths, 'width16ths', v.width_16ths,
                            'depth16ths', v.depth_16ths, 'grade', m.grade,
                            'fluteCode', m.flute_code, 'dieCut', v.die_cut,
                            'printed', v.printed, 'colours', v.colours) END,
                          'board', CASE WHEN bm.id IS NOT NULL THEN json_build_object(
                            'materialId', bm.id, 'grade', bm.grade,
                            'width16ths', i.width_16ths, 'length16ths', i.length_16ths) END)
                          ORDER BY i.seq)
                        FROM supplier_request_items i LEFT JOIN specs x ON x.id = i.spec_id
                        LEFT JOIN spec_versions v
                          ON v.spec_id = x.id AND v.version_no = x.latest_version
                        LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
                        LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
                        LEFT JOIN materials bm ON bm.id = i.material_id
                        LEFT JOIN materials m
                          ON m.id = coalesce(sm.material_id, bp.material_id)
                        WHERE i.request_no = r.request_no),
                        '[]'::json) AS items,
               coalesce((SELECT json_agg(json_build_object(
                          'seq', b.seq, 'itemSeq', b.item_seq, 'quantity', b.quantity::float8,
                          'unitCode', b.unit_code,
                          'priceUnitCode', coalesce(b.price_unit_code, b.unit_code), 'price', b.price::float8) ORDER BY b.seq)
                        FROM supplier_request_breaks b WHERE b.request_no = r.request_no),
                        '[]'::json) AS breaks,
               r.created_at AS "createdAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.created_by) AS "createdByName",
               r.sent_at AS "sentAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.sent_by) AS "sentByName",
               r.sent_method AS "sentMethod", r.sent_to AS "sentTo",
               r.replied_on::text AS "repliedOn", r.reply_note AS "replyNote",
               r.cancelled_at AS "cancelledAt"
        FROM supplier_requests r
        JOIN suppliers s ON s.code = r.supplier_code
        LEFT JOIN specs sp ON sp.id = r.spec_id
        LEFT JOIN quotes q ON q.id = r.quote_id
      `;

      const list = Effect.fn("SupplierRequests.list")(function* (
        input: Sent["listSupplierRequests"] & PageBounds,
      ) {
        const where = given(
          input.supplierCode && sql`r.supplier_code = ${input.supplierCode}`,
          input.specNo &&
            sql`EXISTS (SELECT 1 FROM supplier_request_items i JOIN specs x ON x.id = i.spec_id
                        WHERE i.request_no = r.request_no AND x.item_no = ${input.specNo})`,
          input.quoteNo && sql`q.quote_no = ${input.quoteNo}`,
          input.groupNo && sql`(r.group_no = ${input.groupNo} OR r.request_no = ${input.groupNo})`,
          input.status && sql`${sql.literal(STATUS)} = ${input.status}`,
          !input.includeClosed &&
            !input.status &&
            sql`r.cancelled_at IS NULL AND r.replied_on IS NULL`,
        );
        return yield* sql`
          ${select} WHERE ${sql.and(where)} ORDER BY r.request_no DESC
          LIMIT ${input.limit ?? 500} OFFSET ${input.offset ?? 0}
        `.pipe(readRequests);
      });

      const get = Effect.fn("SupplierRequests.get")(function* (requestNo: number) {
        const [request] = yield* sql`${select} WHERE r.request_no = ${requestNo}`.pipe(
          readRequests,
        );
        return request ?? (yield* notFound("SupplierRequest", requestNo));
      });

      /** Locks a request and says where it stands. */
      const lock = Effect.fn("SupplierRequests.lock")(function* (requestNo: number) {
        const [row] = yield* sql`
          SELECT ${sql.literal(STATUS)} AS status,
                 (SELECT count(*)::int FROM supplier_request_items i
                  WHERE i.request_no = r.request_no) AS items,
                 ARRAY(SELECT b.seq FROM supplier_request_breaks b
                       WHERE b.request_no = r.request_no ORDER BY b.seq) AS seqs
          FROM supplier_requests r WHERE r.request_no = ${requestNo} FOR UPDATE
        `.pipe(readState);
        return row ?? (yield* notFound("SupplierRequest", requestNo));
      });

      const refuse = (requestNo: number, message: string) =>
        invalidState("SupplierRequest", requestNo, message);

      const checkUnits = Effect.fn("SupplierRequests.checkUnits")(function* (
        breaks: ReadonlyArray<SupplierRequestBreakInput>,
      ) {
        for (const b of breaks) {
          yield* references.check("unitCode", "unit", b.unitCode ?? "EAC");
          yield* references.check("priceUnitCode", "unit", b.priceUnitCode);
        }
      });

      const resolveItems = Effect.fn("SupplierRequests.resolveItems")(function* (
        items: ReadonlyArray<SupplierRequestItemInput>,
      ) {
        const resolved: Array<ResolvedItem> = [];
        for (const [index, item] of items.entries()) {
          let spec: { readonly id: number; readonly description: string } | undefined;
          if (item.specNo !== undefined) {
            [spec] = yield* sql`
              SELECT s.id, coalesce(v.description, '') AS description
              FROM specs s
              LEFT JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
              WHERE s.item_no = ${item.specNo}
            `.pipe(readSpecs);
            if (!spec) return yield* notFound("Spec", item.specNo);
          }
          const { board } = item;
          let boardText = "";
          if (board !== undefined) {
            if (spec) {
              return yield* invalid("Ask for an item or for board sheets on one line, not both");
            }
            const [material] = yield* sql`
              SELECT grade FROM materials WHERE id = ${board.materialId}
            `.pipe(readGrades);
            if (!material) return yield* notFound("Material", board.materialId);
            boardText = `${material.grade} sheets, ${inchesText(board.width16ths / 16)}″ × ${inchesText(board.length16ths / 16)}″`;
          }
          const description = (item.description ?? "").trim() || spec?.description || boardText;
          if (description === "") {
            return yield* invalid(
              items.length === 1
                ? "Say what the supplier is to price"
                : `Say what item ${index + 1} is: an item number or a description`,
            );
          }
          yield* checkUnits(item.breaks);
          resolved.push({
            specId: spec?.id ?? null,
            description,
            board: board ?? null,
            breaks: item.breaks.map((b) =>
              board && b.priceUnitCode === undefined && b.unitCode === undefined
                ? { ...b, priceUnitCode: BOARD_PRICE_UNIT }
                : b,
            ),
          });
        }
        return resolved;
      });

      /** Adds an item's quantities, numbered on from `after`. */
      const insertBreaks = Effect.fn("SupplierRequests.insertBreaks")(function* (
        requestNo: number,
        itemSeq: number,
        breaks: ReadonlyArray<SupplierRequestBreakInput>,
        after = 0,
      ) {
        for (const [index, b] of breaks.entries()) {
          yield* sql`
            INSERT INTO supplier_request_breaks
              (request_no, seq, item_seq, quantity, unit_code, price_unit_code)
            VALUES (${requestNo}, ${after + index + 1}, ${itemSeq}, ${b.quantity},
                    ${b.unitCode ?? "EAC"}, ${priceUnitOf(b)})
          `;
        }
      });

      const writeItems = Effect.fn("SupplierRequests.writeItems")(function* (
        requestNo: number,
        items: ReadonlyArray<ResolvedItem>,
      ) {
        yield* sql`DELETE FROM supplier_request_breaks WHERE request_no = ${requestNo}`;
        yield* sql`DELETE FROM supplier_request_items WHERE request_no = ${requestNo}`;
        let seq = 0;
        for (const [index, item] of items.entries()) {
          yield* sql`
            INSERT INTO supplier_request_items ${sql.insert({
              request_no: requestNo,
              seq: index + 1,
              spec_id: item.specId,
              description: item.description,
              material_id: item.board?.materialId ?? null,
              width_16ths: item.board?.width16ths ?? null,
              length_16ths: item.board?.length16ths ?? null,
            })}
          `;
          yield* insertBreaks(requestNo, index + 1, item.breaks, seq);
          seq += item.breaks.length;
        }
        const first = items[0]!;
        yield* sql`
          UPDATE supplier_requests SET spec_id = ${first.specId}, description = ${first.description}
          WHERE request_no = ${requestNo}
        `;
      });

      /** One item given as `specNo`, `description` and `breaks`, or a kit list as `items`. */
      const itemsOf = ({
        specNo,
        description,
        breaks,
        items,
      }: Sent["createSupplierRequest"]): Effect.Effect<
        ReadonlyArray<SupplierRequestItemInput>,
        ValidationFailed
      > => {
        if (items !== undefined) {
          return (specNo ?? description ?? breaks) === undefined
            ? Effect.succeed(items)
            : Effect.fail(invalid("Give the items to price, or one item's quantities, not both"));
        }
        return breaks === undefined
          ? Effect.fail(invalid("Enter at least one quantity"))
          : Effect.succeed([
              { ...(specNo && { specNo }), ...(description && { description }), breaks },
            ]);
      };
      const checkSuppliers = Effect.fn("SupplierRequests.checkSuppliers")(function* (
        codes: ReadonlyArray<string>,
      ) {
        const twice = codes.find((code, i) => codes.indexOf(code) !== i);
        if (twice !== undefined) return yield* invalid(`Supplier ${twice} is named twice`);
        const known = yield* sql`
          SELECT code, inactive FROM suppliers WHERE code IN ${sql.in(codes)}
        `.pipe(readSuppliers);
        for (const code of codes) {
          const supplier = known.find((k) => k.code === code);
          if (!supplier) return yield* notFound("Supplier", code);
          if (supplier.inactive) {
            return yield* invalidState(
              "Supplier",
              code,
              codes.length > 1 ? `${code} is inactive` : "The supplier is inactive",
            );
          }
        }
      });

      /** A draft for each, in the same group. */
      const askOthers = Effect.fn("SupplierRequests.askOthers")(function* (
        requestNo: number,
        supplierCodes: ReadonlyArray<string>,
      ) {
        // The whole group, so two people adding to it don't ask a supplier twice.
        const from = yield* get(requestNo);
        const groupNo = from.groupNo ?? requestNo;
        yield* lock(groupNo);
        if (from.status === "cancelled") {
          return yield* refuse(requestNo, `Request ${requestNo} is cancelled`);
        }
        yield* checkSuppliers(supplierCodes);
        const asked = yield* list({ groupNo, includeClosed: true });
        const again = asked.find(
          (r) => r.status !== "cancelled" && supplierCodes.includes(r.supplierCode),
        );
        if (again) {
          return yield* invalid(
            `${again.supplierName} has already been asked, on request ${again.requestNo}`,
          );
        }
        const open = asked.filter((r) => r.status !== "cancelled").length;
        if (open + supplierCodes.length > MAX_REQUEST_SUPPLIERS) {
          return yield* invalid(
            `At most ${MAX_REQUEST_SUPPLIERS} suppliers can be asked for the same prices`,
          );
        }
        yield* sql`
            UPDATE supplier_requests SET group_no = ${groupNo} WHERE request_no = ${groupNo}
          `;
        const made: Array<SupplierRequest> = [];
        for (const supplierCode of supplierCodes) {
          const [row] = yield* sql`
              INSERT INTO supplier_requests
                (supplier_code, spec_id, description, notes, reply_by, quote_id, created_by, group_no)
              SELECT ${supplierCode}, spec_id, description, notes,
                     CASE WHEN reply_by >= current_date THEN reply_by END, quote_id,
                     ${yield* actorId}, ${groupNo}
              FROM supplier_requests WHERE request_no = ${requestNo}
              RETURNING request_no AS "requestNo"
            `.pipe(readRequestNos);
          yield* sql`
              INSERT INTO supplier_request_items
                (request_no, seq, spec_id, description, material_id, width_16ths, length_16ths)
              SELECT ${row!.requestNo}, seq, spec_id, description, material_id, width_16ths,
                     length_16ths
              FROM supplier_request_items WHERE request_no = ${requestNo}
            `;
          yield* sql`
              INSERT INTO supplier_request_breaks
                (request_no, seq, item_seq, quantity, unit_code, price_unit_code)
              SELECT ${row!.requestNo}, seq, item_seq, quantity, unit_code, price_unit_code
              FROM supplier_request_breaks WHERE request_no = ${requestNo}
            `;
          made.push(yield* get(row!.requestNo).pipe(Effect.orDie));
        }
        return made;
      }, atomic(sql));

      const create = Effect.fn("SupplierRequests.create")(function* (
        input: Sent["createSupplierRequest"],
      ) {
        const suppliers = [input.supplierCode, ...(input.otherSuppliers ?? [])];
        yield* checkSuppliers(suppliers);
        const { quoteNo } = input;
        const [quote] =
          quoteNo === undefined
            ? []
            : yield* sql`SELECT id FROM quotes WHERE quote_no = ${quoteNo}`.pipe(
                rowsOf({ id: Schema.Int }),
              );
        if (quoteNo !== undefined && !quote) {
          return yield* notFound("Quote", quoteNo);
        }
        const items = yield* resolveItems(yield* itemsOf(input));
        const made: Array<number> = [];
        for (const supplierCode of suppliers) {
          const [row] = yield* sql`
            INSERT INTO supplier_requests ${sql.insert({
              supplier_code: supplierCode,
              spec_id: items[0]!.specId,
              description: items[0]!.description,
              notes: (input.notes ?? "").trim(),
              reply_by: input.replyBy ?? null,
              quote_id: quote?.id ?? null,
              created_by: yield* actorId,
            })} RETURNING request_no AS "requestNo"
          `.pipe(readRequestNos);
          yield* writeItems(row!.requestNo, items);
          made.push(row!.requestNo);
        }
        if (suppliers.length > 1) {
          yield* sql`
              UPDATE supplier_requests SET group_no = ${made[0]!}
              WHERE request_no IN ${sql.in(made)}
            `;
        }
        return yield* get(made[0]!).pipe(Effect.orDie);
      }, atomic(sql));

      const updateOne = Effect.fn("SupplierRequests.updateOne")(function* (
        input: Sent["updateSupplierRequest"],
      ) {
        const state = yield* lock(input.requestNo);
        if (state.status !== "draft") {
          return yield* refuse(
            input.requestNo,
            `Request ${input.requestNo} is ${state.status}: only a draft can be changed`,
          );
        }
        const oneItem = input.description !== undefined || input.breaks !== undefined;
        if (input.items !== undefined && oneItem) {
          return yield* invalid("Give the items to price, or one item's changes, not both");
        }
        if (oneItem && state.items > 1) {
          return yield* invalid(
            `Request ${input.requestNo} lists ${state.items} items: change the list of items`,
          );
        }
        if (input.description !== undefined && input.description.trim() === "") {
          return yield* invalid("Say what the supplier is to price");
        }
        const patch = columnsOf({ notes: input.notes?.trim(), replyBy: input.replyBy });
        if (Object.keys(patch).length > 0) {
          yield* sql`
              UPDATE supplier_requests SET ${sql.update(patch)}
              WHERE request_no = ${input.requestNo}
            `;
        }
        if (input.items !== undefined) {
          yield* writeItems(input.requestNo, yield* resolveItems(input.items));
        }
        // A one-item request: its item keeps its spec; its description or quantities change.
        if (input.description !== undefined) {
          const description = input.description.trim();
          yield* sql`
              UPDATE supplier_request_items SET description = ${description}
              WHERE request_no = ${input.requestNo} AND seq = 1
            `;
          yield* sql`
              UPDATE supplier_requests SET description = ${description}
              WHERE request_no = ${input.requestNo}
            `;
        }
        if (input.breaks !== undefined) {
          yield* checkUnits(input.breaks);
          yield* sql`DELETE FROM supplier_request_breaks WHERE request_no = ${input.requestNo}`;
          yield* insertBreaks(input.requestNo, 1, input.breaks);
        }
        return yield* get(input.requestNo).pipe(Effect.orDie);
      });

      const update = Effect.fn("SupplierRequests.update")(function* (
        input: Sent["updateSupplierRequest"],
      ) {
        const saved = yield* updateOne(input);
        if (input.otherDrafts && saved.groupNo !== null) {
          const drafts = yield* list({ groupNo: saved.groupNo, status: "draft" });
          for (const draft of drafts) {
            if (draft.requestNo !== input.requestNo) {
              yield* updateOne({ ...input, requestNo: draft.requestNo });
            }
          }
        }
        return saved;
      }, atomic(sql));

      const recordSent = Effect.fn("SupplierRequests.recordSent")(function* (
        input: Sent["recordSupplierRequestSent"],
      ) {
        const state = yield* lock(input.requestNo);
        if (state.status === "cancelled" || state.status === "replied") {
          return yield* refuse(input.requestNo, `Request ${input.requestNo} is ${state.status}`);
        }
        yield* sql`
            UPDATE supplier_requests
            SET sent_at = now(), sent_by = ${yield* actorId}, sent_method = ${input.method},
                sent_to = ${input.sentTo?.trim() ?? ""}
            WHERE request_no = ${input.requestNo}
          `;
        return yield* get(input.requestNo).pipe(Effect.orDie);
      }, atomic(sql));

      const recordReply = Effect.fn("SupplierRequests.recordReply")(
        function* (input: Sent["recordSupplierRequestReply"]) {
          const state = yield* lock(input.requestNo);
          if (state.status === "cancelled") {
            return yield* refuse(input.requestNo, `Request ${input.requestNo} is cancelled`);
          }
          const unknown = input.prices.find((p) => !state.seqs.includes(p.seq));
          if (unknown) {
            return yield* invalid(`Request ${input.requestNo} has no quantity ${unknown.seq}`);
          }
          if (input.prices.length === 0) {
            return yield* invalid("Enter a price for at least one quantity");
          }
          // Only those left out, so a price corrected shows in History from what it was.
          yield* sql`
            UPDATE supplier_request_breaks SET price = NULL
            WHERE request_no = ${input.requestNo}
              AND seq NOT IN ${sql.in(input.prices.map((p) => p.seq))}
          `;
          for (const p of input.prices) {
            yield* sql`
              UPDATE supplier_request_breaks SET price = ${p.price}
              WHERE request_no = ${input.requestNo} AND seq = ${p.seq}
            `;
          }
          yield* sql`
            UPDATE supplier_requests
            SET replied_on = coalesce(${input.repliedOn ?? null}::date, current_date),
                reply_note = ${input.note?.trim() ?? ""}
            WHERE request_no = ${input.requestNo}
          `;
          // Correcting a price is no news.
          if (state.status !== "replied") yield* notices.replied(input.requestNo);
          return yield* get(input.requestNo).pipe(Effect.orDie);
        },
        atomic(sql),
        runAfterCommit,
      );

      const cancel = Effect.fn("SupplierRequests.cancel")(function* (requestNo: number) {
        const state = yield* lock(requestNo);
        if (state.status === "cancelled") {
          return yield* refuse(requestNo, `Request ${requestNo} is already cancelled`);
        }
        yield* sql`
            UPDATE supplier_requests SET cancelled_at = now() WHERE request_no = ${requestNo}
          `;
        return yield* get(requestNo).pipe(Effect.orDie);
      }, atomic(sql));

      return {
        list,
        get,
        create,
        update,
        askOthers,
        recordSent,
        recordReply,
        cancel,
      };
    }),
  },
) {
  static readonly layer = Layer.effect(SupplierRequests, SupplierRequests.make).pipe(
    Layer.provide(SupplierRequestNotices.layer),
  );
}
