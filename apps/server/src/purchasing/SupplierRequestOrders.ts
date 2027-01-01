import {
  answeredLine,
  boardLineValue,
  boardPerMsf,
  type CurrentUser,
  InvalidState,
  type IsoDate,
  itemNumber,
  type NewPurchaseOrderLine,
  type NotFound,
  type RequestOrderType,
  type SupplierRequestBreak,
  SupplierRequestChoice,
  type SupplierRequestItem,
  SupplierRequestOrder,
  sheetFt2Of,
  type UnknownReference,
  unitCount,
  unitPer,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { BoardList } from "../quoting/BoardList.ts";
import { actorId } from "../shared/Actor.ts";
import { StockRepo } from "../stock/StockRepo.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";
import { SupplierPartPrices } from "./SupplierPartPrices.ts";
import { SupplierRequests } from "./SupplierRequests.ts";

const decodeParts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      partId: Schema.NullOr(Schema.Int),
      versionNo: Schema.Int,
      boughtIn: Schema.Boolean,
      boughtInType: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeSheets = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeGrades = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ grade: Schema.String, fluteCode: Schema.NullOr(Schema.String) })),
);
const decodeUnits = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ price: Schema.Number, unitCode: Schema.String })),
);

/** A price on a reply, and what it buys. */
interface Answer {
  readonly item: SupplierRequestItem;
  readonly line: SupplierRequestBreak;
  readonly price: number;
}

/** What an item is bought as: the bought-in part it is kept as, or why it can't be bought. */
interface Bought {
  readonly orderType: RequestOrderType;
  readonly partId: number | null;
  readonly problem: string | null;
}

type Refused = NotFound | InvalidState | ValidationFailed;

/**
 * Buying at the prices a supplier gave (domain SupplierRequest.ts): what each one would order,
 * raising the purchase order, and keeping them as the supplier's price for the next one.
 */
export class SupplierRequestOrders extends Context.Service<
  SupplierRequestOrders,
  {
    readonly choices: (
      requestNo: number,
    ) => Effect.Effect<ReadonlyArray<SupplierRequestChoice>, NotFound, CurrentUser>;
    readonly keep: (
      requestNo: number,
      seqs: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyArray<SupplierRequestChoice>, Refused, CurrentUser>;
    readonly raise: (input: {
      readonly requestNo: number;
      readonly lines: ReadonlyArray<{ readonly seq: number; readonly quantity?: number }>;
      readonly dueOn?: IsoDate;
      readonly keepPrices?: boolean;
    }) => Effect.Effect<SupplierRequestOrder, Refused | UnknownReference, CurrentUser>;
  }
>()("rl-one/purchasing/SupplierRequestOrders") {
  static readonly layer = Layer.effect(
    SupplierRequestOrders,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const requests = yield* SupplierRequests;
      const purchasing = yield* PurchasingRepo;
      const boards = yield* BoardList;
      const prices = yield* SupplierPartPrices;
      const stock = yield* StockRepo;

      const answersOf = Effect.fn("SupplierRequestOrders.answersOf")(function* (requestNo: number) {
        const request = yield* requests.get(requestNo);
        const answers = request.breaks.flatMap((line): ReadonlyArray<Answer> => {
          const item = request.items.find((i) => i.seq === line.itemSeq);
          return item && line.price !== null ? [{ item, line, price: line.price }] : [];
        });
        return { request, answers };
      });

      const boughtAs = Effect.fn("SupplierRequestOrders.boughtAs")(function* (
        item: SupplierRequestItem,
      ) {
        if (item.board !== null) {
          return { orderType: "board", partId: null, problem: null } satisfies Bought;
        }
        if (item.specNo === null) {
          return { orderType: "sundry", partId: null, problem: null } satisfies Bought;
        }
        const [found] = yield* sql`
          SELECT p.id AS "partId", v.version_no AS "versionNo", v.bought_in AS "boughtIn",
                 v.bought_in_type AS "boughtInType"
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          LEFT JOIN parts p ON p.spec_version_id = v.id AND p.kind = 'finished' AND p.active
          WHERE s.item_no = ${item.specNo} ORDER BY p.id LIMIT 1
        `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
        const name = found ? itemNumber(item.specNo, found.versionNo) : item.specNo;
        const problem = !found?.boughtIn
          ? `${name} is made here, so it can't go on a purchase order: use the price on the quote, or mark the item as bought in`
          : found.boughtInType !== "receive_to_stock"
            ? `${name} is bought for each customer order: raise its purchase order from the order`
            : found.partId === null
              ? `${name} has no finished part to receive yet: order it once first, or raise a sundry purchase order`
              : null;
        return {
          orderType: "stocked_product",
          partId: problem === null ? (found?.partId ?? null) : null,
          problem,
        } satisfies Bought;
      });

      /** The order line an answer makes, at the quantity asked for or another. */
      const lineOf = ({ item, line, price }: Answer, orderType: RequestOrderType, qty?: number) => {
        const answer = { ...line, price };
        if (item.board !== null) {
          const perMsf = boardPerMsf(answer, item.board);
          return perMsf === null
            ? null
            : {
                quantity: Math.ceil(qty ?? line.quantity),
                unitCode: "EAC",
                price: perMsf,
                value: boardLineValue(
                  Math.ceil(qty ?? line.quantity),
                  sheetFt2Of(item.board.width16ths, item.board.length16ths),
                  perMsf,
                ),
              };
        }
        // A price for the lot is for the quantity it was given at, whatever is ordered.
        const priced = answeredLine(answer, orderType === "stocked_product");
        if (priced === null) return null;
        const quantity =
          priced.unitCode === "LOT" && line.unitCode !== "LOT"
            ? 1
            : (priced.quantity * (qty ?? line.quantity)) / line.quantity;
        return {
          quantity,
          unitCode: priced.unitCode,
          price: priced.price,
          value: Math.round(quantity * priced.price * 100) / 100,
        };
      };

      const unusable = (line: SupplierRequestBreak) =>
        `A price ${unitPer(line.priceUnitCode)} can't be turned into one for ${unitCount(line.unitCode)}: raise the purchase order by hand`;

      /** The prices kept on file for what an answer buys, now and with it; kept when `save`. */
      const keptOf = Effect.fn("SupplierRequestOrders.keptOf")(function* (
        request: { readonly requestNo: number; readonly supplierCode: string },
        answer: Answer,
        bought: Bought,
        save: boolean,
      ) {
        const priced = lineOf(answer, bought.orderType);
        if (priced === null) return null;
        const reason = `Supplier quote request ${request.requestNo}`;
        const { board } = answer.item;
        if (board !== null) {
          const [material] = yield* sql`
            SELECT grade, flute_code AS "fluteCode" FROM materials WHERE id = ${board.materialId}
          `.pipe(Effect.flatMap(decodeGrades), Effect.orDie);
          const kept = yield* boards.keepAnswer(
            {
              ...board,
              supplierCode: request.supplierCode,
              fluteCode: material?.fluteCode ?? null,
              ft2: priced.quantity * sheetFt2Of(board.width16ths, board.length16ths),
              perMsf: priced.price,
              reason,
            },
            { save, actor: yield* actorId },
          );
          return { unitCode: "MSF", ...kept };
        }
        if (bought.partId === null) return null;
        const [onFile] = yield* sql`
          SELECT price::float8 AS price, unit_code AS "unitCode" FROM supplier_part_prices
          WHERE supplier_code = ${request.supplierCode} AND part_id = ${bought.partId}
        `.pipe(Effect.flatMap(decodeUnits), Effect.orDie);
        // Shown per the unit it is now to be per, whatever the old one was in.
        const was = onFile
          ? answeredLine({
              quantity: 1000,
              unitCode: priced.unitCode,
              priceUnitCode: onFile.unitCode,
              price: onFile.price,
            })
          : null;
        if (save) {
          yield* prices
            .upsert({
              supplierCode: request.supplierCode,
              partId: bought.partId,
              price: priced.price,
              unitCode: priced.unitCode,
            })
            .pipe(Effect.catchTag(["NotFound", "UnknownReference", "InvalidState"], Effect.die));
        }
        const now =
          was === null ? null : Math.round(((was.quantity * was.price) / 1000) * 10_000) / 10_000;
        return {
          unitCode: priced.unitCode,
          orders: "",
          buyingNow: now,
          buyingThen: priced.price,
          quotingNow: now,
          quotingThen: priced.price,
          note: "",
        };
      });

      const choices = Effect.fn("SupplierRequestOrders.choices")(function* (requestNo: number) {
        const { request, answers } = yield* answersOf(requestNo);
        const out: Array<SupplierRequestChoice> = [];
        for (const answer of answers) {
          const bought = yield* boughtAs(answer.item);
          const line = lineOf(answer, bought.orderType);
          // A price that can't be kept says why, rather than hiding every other choice.
          const kept = yield* keptOf(request, answer, bought, false).pipe(
            Effect.catchTag("ValidationFailed", (e) =>
              Effect.succeed({
                unitCode: "MSF",
                orders: "",
                buyingNow: null,
                buyingThen: null,
                quotingNow: null,
                quotingThen: null,
                note: e.message,
              }),
            ),
          );
          out.push(
            new SupplierRequestChoice({
              seq: answer.line.seq,
              itemSeq: answer.item.seq,
              orderType: bought.orderType,
              orderProblem: bought.problem ?? (line === null ? unusable(answer.line) : null),
              quantity: line?.quantity ?? answer.line.quantity,
              unitCode: line?.unitCode ?? answer.line.unitCode,
              price: line?.price ?? null,
              value: line?.value ?? null,
              kept,
            }),
          );
        }
        return out;
      });

      /** The answers picked, one an item, of a request whose prices can still be used. */
      const picked = Effect.fn("SupplierRequestOrders.picked")(function* (
        requestNo: number,
        seqs: ReadonlyArray<number>,
      ) {
        yield* sql`
          SELECT request_no FROM supplier_requests WHERE request_no = ${requestNo} FOR UPDATE
        `.pipe(Effect.orDie);
        const { request, answers } = yield* answersOf(requestNo);
        if (request.status === "cancelled") {
          return yield* new InvalidState({
            entity: "SupplierRequest",
            key: String(requestNo),
            message: `Request ${requestNo} is cancelled`,
          });
        }
        if (seqs.length === 0) {
          return yield* new ValidationFailed({ message: "Pick at least one price" });
        }
        const chosen: Array<Answer> = [];
        for (const seq of seqs) {
          const answer = answers.find((a) => a.line.seq === seq);
          if (!answer) {
            return yield* new ValidationFailed({
              message: `Request ${requestNo} has no price for quantity ${seq}`,
            });
          }
          if (chosen.some((c) => c.item.seq === answer.item.seq)) {
            return yield* new ValidationFailed({
              message: `Pick one price for ${answer.item.description}`,
            });
          }
          chosen.push(answer);
        }
        return { request, chosen };
      });

      const keepAll = Effect.fn("SupplierRequestOrders.keepAll")(function* (
        request: { readonly requestNo: number; readonly supplierCode: string },
        chosen: ReadonlyArray<Answer>,
      ) {
        let kept = 0;
        for (const answer of chosen) {
          const bought = yield* boughtAs(answer.item);
          if ((yield* keptOf(request, answer, bought, true)) !== null) kept += 1;
        }
        return kept;
      });

      const keep = Effect.fn("SupplierRequestOrders.keep")(
        function* (requestNo: number, seqs: ReadonlyArray<number>) {
          const { request, chosen } = yield* picked(requestNo, seqs);
          if ((yield* keepAll(request, chosen)) === 0) {
            return yield* new ValidationFailed({
              message:
                "No price is kept for these: only board and bought-in items have a price on file",
            });
          }
          return yield* choices(requestNo);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      /** The board part of the grade and size, added as a stock sheet when there is none. */
      const boardPart = Effect.fn("SupplierRequestOrders.boardPart")(function* (
        board: NonNullable<SupplierRequestItem["board"]>,
      ) {
        const [part] = yield* sql`
          SELECT id FROM parts
          WHERE kind = 'board' AND NOT is_trim AND active AND material_id = ${board.materialId}
            AND deckle_16ths = ${board.width16ths} AND chop_16ths = ${board.length16ths}
          ORDER BY is_stock_board DESC, id LIMIT 1
        `.pipe(Effect.flatMap(decodeSheets), Effect.orDie);
        if (part) return part.id;
        const made = yield* stock
          .createPart({
            kind: "board",
            materialId: board.materialId,
            deckle16ths: board.width16ths,
            chop16ths: board.length16ths,
          })
          .pipe(
            Effect.catchTag("AlreadyExists", (e) =>
              Effect.fail(
                new ValidationFailed({
                  message: `Board ${e.key} is on file but not in use: make it active on the Inventory screen first`,
                }),
              ),
            ),
            Effect.catchTag("UnknownReference", Effect.die),
          );
        return made.id;
      });

      const raise = Effect.fn("SupplierRequestOrders.raise")(
        function* (input: {
          readonly requestNo: number;
          readonly lines: ReadonlyArray<{ readonly seq: number; readonly quantity?: number }>;
          readonly dueOn?: IsoDate;
          readonly keepPrices?: boolean;
        }) {
          const { request, chosen } = yield* picked(
            input.requestNo,
            input.lines.map((l) => l.seq),
          );
          const kinds = new Set<RequestOrderType>();
          const lines: Array<NewPurchaseOrderLine> = [];
          const pricesKept = input.keepPrices ? yield* keepAll(request, chosen) : 0;
          for (const [i, answer] of chosen.entries()) {
            const bought = yield* boughtAs(answer.item);
            if (bought.problem !== null) {
              return yield* new ValidationFailed({ message: bought.problem });
            }
            const line = lineOf(answer, bought.orderType, input.lines[i]!.quantity);
            if (line === null) {
              return yield* new ValidationFailed({ message: unusable(answer.line) });
            }
            kinds.add(bought.orderType);
            const { board } = answer.item;
            const partId = board === null ? bought.partId : yield* boardPart(board);
            // A supplier is only bought board from in the grades it is known to sell.
            if (board !== null) {
              yield* sql`
                INSERT INTO supplier_materials (material_id, supplier_code, currency_code)
                SELECT ${board.materialId}, code, currency_code FROM suppliers
                WHERE code = ${request.supplierCode}
                ON CONFLICT (material_id, supplier_code) DO UPDATE SET active = true
              `.pipe(Effect.orDie);
            }
            lines.push({
              ...(partId === null ? { description: answer.item.description } : { partId }),
              quantity: line.quantity,
              ...(board === null ? { unitCode: line.unitCode } : {}),
              price: line.price,
              ...(input.dueOn === undefined ? {} : { dueOn: input.dueOn }),
            } as NewPurchaseOrderLine);
          }
          const [type, other] = [...kinds];
          if (type === undefined || other !== undefined) {
            return yield* new ValidationFailed({
              message:
                "Board, bought-in items and other things go on separate purchase orders: pick one kind at a time",
            });
          }
          const order = yield* purchasing
            .createPurchaseOrder({
              type,
              supplierCode: request.supplierCode,
              notes: `Your quote on our request ${request.requestNo}`,
              lines,
            })
            .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die));
          yield* sql`
            UPDATE purchase_orders SET supplier_request_no = ${request.requestNo}
            WHERE po_no = ${order.poNo}
          `.pipe(Effect.orDie);
          return new SupplierRequestOrder({ poNo: order.poNo, pricesKept });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return SupplierRequestOrders.of({ choices, keep, raise });
    }),
  );
}
