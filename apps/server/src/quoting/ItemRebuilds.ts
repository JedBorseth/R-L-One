import {
  type ApplyItemRebuildInput,
  type CurrentUser,
  describePartNo,
  InvalidState,
  ItemRebuildPreview,
  ItemRebuildStart,
  itemNumber,
  type NeedsConfirming,
  type NotFound,
  type Quote,
  type QuoteTypeId,
  type RebuildSide,
  rebuildChangesSize,
  rebuildRows,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import { unroutedText } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { SalesOrderRepo } from "../sales/SalesOrderRepo.ts";
import { SaidYes } from "../shared/AskFirst.ts";
import { boardNameSql } from "../shared/boardName.ts";
import { SpecCostingRepo } from "../specs/SpecCostingRepo.ts";
import { SpecRepo, type SpecWithoutHistory } from "../specs/SpecRepo.ts";
import { ConvertQuote } from "./ConvertQuote.ts";
import { QuoteRepo, type QuoteRow, rebuildOf } from "./QuoteRepo.ts";
import { replacedSql } from "./replaced.ts";

const decodeOpen = decodeRows(Schema.Struct({ quoteNo: Schema.Int, reference: Schema.String }));
const decodeNames = decodeRows(
  Schema.Struct({
    versionId: Schema.Int,
    style: Schema.String,
    board: Schema.String,
    innerBoard: Schema.String,
    deliverTo: Schema.String,
    components: Schema.Array(Schema.String),
  }),
);

/** "Stock board ECT 32 C-0768x1536 · ECT 32 C" with its size in inches, as staff read it. */
const stockBoardInWords = (board: string) =>
  board.replace(/^(Stock board )(.+?)( · .*)?$/, (_, stock: string, partNo: string, grade = "") => {
    const said = describePartNo(partNo);
    return said === partNo ? `${stock}${partNo}${grade}` : `${stock}${said}`;
  });

/** A preview, rolled back on purpose. */
class TriedOut extends Data.TaggedError("TriedOut")<{ readonly value: ItemRebuildPreview }> {}

interface Applied {
  readonly old: SpecWithoutHistory;
  readonly specNo: string;
  readonly versionNo: number;
  /** Unstarted jobs still on an older version, which can be switched to this one. */
  readonly jobsToStart: ReadonlyArray<number>;
}
type ApplyError = NeedsConfirming | NotFound | InvalidState | UnknownReference | ValidationFailed;

/**
 * "Rebuild from quote" (docs/quoting.md, "Rebuild an item from a quote"): an item from before
 * RL One quoted it is quoted again from what it has, and the quote becomes its next version,
 * with the blank, scores, sheet, board, timed steps, packing and pieces a converted quote gives.
 * The item keeps its number, orders, files and stock, and its prices unless told otherwise.
 */
export class ItemRebuilds extends Context.Service<
  ItemRebuilds,
  {
    readonly get: (ref: {
      readonly specNo: string;
      readonly versionNo?: number;
    }) => Effect.Effect<ItemRebuildStart, NotFound>;
    readonly start: (input: {
      readonly specNo: string;
      readonly versionNo: number;
      readonly quoteType: QuoteTypeId;
      readonly discardNewer?: boolean;
    }) => Effect.Effect<Quote, Exclude<ApplyError, NeedsConfirming>, CurrentUser>;
    /** Applies it, reads what it did and undoes it. */
    readonly preview: (
      input: ApplyItemRebuildInput,
    ) => Effect.Effect<ItemRebuildPreview, NotFound | InvalidState, CurrentUser>;
    readonly apply: (
      input: ApplyItemRebuildInput,
    ) => Effect.Effect<Applied & { readonly quote: Quote }, ApplyError, CurrentUser>;
  }
>()("rl-one/quoting/ItemRebuilds") {
  static readonly layer = Layer.effect(
    ItemRebuilds,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const quotes = yield* QuoteRepo;
      const specs = yield* SpecRepo;
      const costing = yield* SpecCostingRepo;
      const converter = yield* ConvertQuote;
      const orders = yield* SalesOrderRepo;

      /** The item's rebuild that is begun and not applied, whichever version it is from. */
      const openOf = (specNo: string) =>
        decodeOpen(sql`
          SELECT q.quote_no AS "quoteNo", q.reference
          FROM quotes q
          JOIN spec_versions v ON v.id = q.rebuild_spec_version_id
          JOIN specs s ON s.id = v.spec_id
          WHERE s.item_no = ${specNo} AND q.spec_id IS NULL AND q.status <> 'lost'
            AND NOT ${sql.literal(replacedSql("q"))}
          ORDER BY q.quote_no DESC LIMIT 1
        `).pipe(Effect.map((rows) => rows[0] ?? null));

      const refusalOf = (spec: SpecWithoutHistory): string | null =>
        spec.archived
          ? "The item is archived: bring it back before it is rebuilt"
          : spec.boughtIn
            ? "The item is bought in, not made here, so there is nothing to rebuild"
            : null;

      /** The version orders use; null when none is approved. */
      const usedVersion = (spec: SpecWithoutHistory): number | null =>
        spec.versions
          .filter((v) => v.status === "approved" || v.status === "live")
          .reduce<number | null>((latest, v) => Math.max(latest ?? 0, v.versionNo), null);

      /** Later versions of the item nobody has approved. */
      const newerOf = (spec: SpecWithoutHistory) =>
        spec.versions
          .filter(
            (v) =>
              v.versionNo > spec.versionNo && (v.status === "pending" || v.status === "unapproved"),
          )
          .map((v) => ({ versionNo: v.versionNo, status: v.status, reason: v.versionReason }))
          .sort((a, b) => b.versionNo - a.versionNo);

      /**
       * The version whose stock is asked about: the one rebuilt from, but the one orders use when
       * that is still pending, as stock is made to an approved version.
       */
      const stockVersion = (old: SpecWithoutHistory): number =>
        old.status === "pending" || old.status === "unapproved"
          ? (usedVersion(old) ?? old.versionNo)
          : old.versionNo;

      /** The version asked for, else the one orders use, else the latest. */
      const sourceOf = Effect.fn("ItemRebuilds.sourceOf")(function* (ref: {
        readonly specNo: string;
        readonly versionNo?: number;
      }) {
        const spec = yield* specs.getWithoutHistory(ref);
        if (ref.versionNo !== undefined) return spec;
        const used = usedVersion(spec);
        return used === null || used === spec.versionNo
          ? spec
          : yield* specs.getWithoutHistory({ specNo: spec.specNo, versionNo: used });
      });

      const get = Effect.fn("ItemRebuilds.get")(function* (ref: {
        readonly specNo: string;
        readonly versionNo?: number;
      }) {
        const spec = yield* sourceOf(ref);
        return new ItemRebuildStart({
          specNo: spec.specNo,
          versionNo: spec.versionNo,
          quoteType: (yield* costing.rebuild(spec)).quoteType,
          newer: newerOf(spec),
          open: yield* openOf(spec.specNo),
          refusal: refusalOf(spec),
        });
      });

      const start = Effect.fn("ItemRebuilds.start")(function* (input: {
        readonly specNo: string;
        readonly versionNo: number;
        readonly quoteType: QuoteTypeId;
        readonly discardNewer?: boolean;
      }) {
        return yield* Effect.gen(function* () {
          const spec = yield* specs.getWithoutHistory(input);
          const [version] = yield* sql<{ id: number; specId: number }>`
            SELECT v.id, s.id AS "specId" FROM specs s JOIN spec_versions v ON v.spec_id = s.id
            WHERE s.item_no = ${spec.specNo} AND v.version_no = ${spec.versionNo}
            FOR UPDATE OF s
          `.pipe(Effect.orDie);
          const item = itemNumber(spec.specNo, spec.versionNo);
          const refuse = (message: string) =>
            Effect.fail(new InvalidState({ entity: "Spec", key: item, message }));
          const refusal = refusalOf(spec);
          if (refusal !== null) return yield* refuse(refusal);
          const open = yield* openOf(spec.specNo);
          if (open !== null) {
            return yield* refuse(
              `Quote ${open.reference} already rebuilds this item: carry on with it, or delete it to start again`,
            );
          }
          const newer = newerOf(spec);
          if (input.discardNewer) {
            for (const { versionNo } of newer) {
              yield* specs.unread.setStatus({ specNo: spec.specNo, versionNo, status: "dead" });
            }
          }
          const seed = yield* (yield* costing.rebuild(spec)).seed(input.quoteType);
          return yield* quotes.createRebuild({
            itemNo: spec.specNo,
            specId: version!.specId,
            versionId: version!.id,
            item,
            customerCode: spec.customerCode,
            contactId: spec.contactId,
            title: spec.description,
            copy: {
              yourRef: spec.customerRef,
              priceUnit: spec.priceUnitCode === "THO" ? "per_m" : "each",
              shipToAddressId: spec.deliveryAddressId,
              palletPrice: spec.palletPrice,
            },
            ordering: spec.ordering,
            quoteType: input.quoteType,
            inputs: seed.inputs,
            newlyPriced: seed.fresh,
            notes: [
              ...(input.discardNewer ? [] : newer).map(
                (v) =>
                  `${itemNumber(spec.specNo, v.versionNo)} is a later version nobody has approved${
                    v.reason.trim() === "" ? "" : ` ("${v.reason.trim()}")`
                  }: its changes are not in this quote.`,
              ),
              ...seed.notes,
            ],
          });
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      /** The item version a rebuild quote came from; refused for any other quote. */
      const oldOf = Effect.fn("ItemRebuilds.oldOf")(function* (row: QuoteRow) {
        const rebuilds = rebuildOf(row);
        const refuse = (message: string) =>
          Effect.fail(new InvalidState({ entity: "Quote", key: row.reference, message }));
        if (rebuilds === null) {
          return yield* refuse("The quote rebuilds no item: convert it to make one");
        }
        const old = yield* specs.getWithoutHistory(rebuilds).pipe(Effect.orDie);
        return { old, refuse };
      });

      /** The whole of applying it, in the caller's transaction. */
      const put = Effect.fn("ItemRebuilds.put")(function* (input: ApplyItemRebuildInput) {
        const { row } = yield* quotes.lock(input.quoteNo);
        const { old, refuse } = yield* oldOf(row);
        const refusal = refusalOf(old);
        if (refusal !== null) return yield* refuse(refusal);
        if (old.customerCode !== row.customerCode) {
          return yield* refuse(
            `Item ${old.specNo} is now ${old.customerName}'s, not this quote's customer's`,
          );
        }
        const { prices, approve, moveStock, keep = [], keepSteps = [], ...conversion } = input;
        if (prices === "item" && old.qtyBreaks.length === 0) {
          return yield* new ValidationFailed({
            message: "The item has no prices to keep: take the quote's",
          });
        }
        if (moveStock && !approve) {
          return yield* new ValidationFailed({
            message: "Stock moves only to an approved version: approve it too, or leave the stock",
          });
        }
        const made = yield* converter.convertOnto(conversion, {
          old,
          keepPrices: prices === "item",
          keep,
          keepSteps,
        });
        const ref = { specNo: made.specNo, versionNo: made.versionNo };
        if (approve) {
          for (const piece of made.pieces) {
            yield* specs.unread.setStatus({ ...piece, status: "approved" });
          }
          yield* specs.unread.setStatus({ ...ref, status: "approved" });
        }
        if (moveStock) {
          yield* specs.moveStock({
            specNo: ref.specNo,
            fromVersionNo: stockVersion(old),
            toVersionNo: ref.versionNo,
          });
        }
        const lines = approve ? yield* orders.listOutdated({ specNo: ref.specNo }) : [];
        return {
          old,
          ...ref,
          jobsToStart: lines.flatMap((l) =>
            l.woNo !== null && l.lockedReason === null ? [l.woNo] : [],
          ),
        } satisfies Applied;
      });

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const machineNames = sql<{ code: string; description: string }>`
        SELECT code, description FROM machines
      `.pipe(
        Effect.map((rows) => new Map(rows.map((m) => [m.code, m.description]))),
        Effect.orDie,
      );

      /** A version with the names of its style, boards, address and components. */
      const sideOf = Effect.fn("ItemRebuilds.sideOf")(function* (spec: SpecWithoutHistory) {
        const board = (material: string, part: string) => `
          coalesce(
            (SELECT concat_ws(' · ', ${boardNameSql("m.grade", "m.flute_code")}, su.name)
             FROM supplier_materials sm JOIN materials m ON m.id = sm.material_id
             JOIN suppliers su ON su.code = sm.supplier_code WHERE sm.id = v.${material}),
            (SELECT concat_ws(' · ', 'Stock board ' || p.part_no, m.grade)
             FROM parts p LEFT JOIN materials m ON m.id = p.material_id WHERE p.id = v.${part}),
            '')`;
        const [names] = yield* decodeNames(sql`
          SELECT v.id AS "versionId",
                 coalesce((SELECT concat_ws(' ', st.style_no, st.description,
                                            '(' || st.flute_code || ')')
                           FROM styles st WHERE st.id = v.style_id), '') AS style,
                 ${sql.literal(board("supplier_material_id", "stock_board_part_id"))} AS board,
                 ${sql.literal(
                   board("inner_supplier_material_id", "inner_stock_board_part_id"),
                 )} AS "innerBoard",
                 coalesce((SELECT concat_ws(' ', a.number::text, a.name)
                           FROM delivery_addresses a WHERE a.id = v.delivery_address_id), '')
                   AS "deliverTo",
                 ARRAY(SELECT c.qty_per_kit::float8 || ' × '
                              || concat_ws(' ', coalesce(cs.item_no, bp.part_no),
                                           nullif(c.notes, ''))
                       FROM spec_components c
                       LEFT JOIN specs cs ON cs.id = c.component_spec_id
                       LEFT JOIN parts bp ON bp.id = c.component_part_id
                       WHERE c.spec_version_id = v.id ORDER BY c.seq) AS components
          FROM spec_versions v JOIN specs s ON s.id = v.spec_id
          WHERE s.item_no = ${spec.specNo} AND v.version_no = ${spec.versionNo}
        `);
        const { versionId: _, ...named } = names!;
        return {
          spec,
          ...named,
          board: stockBoardInWords(named.board),
          innerBoard: stockBoardInWords(named.innerBoard),
          machines: yield* machineNames,
        } satisfies RebuildSide;
      });

      const preview = Effect.fn("ItemRebuilds.preview")(function* (input: ApplyItemRebuildInput) {
        return yield* transaction(
          Effect.gen(function* () {
            const { row } = yield* quotes.lock(input.quoteNo);
            const { old } = yield* oldOf(row);
            const stockVersionNo = stockVersion(old);
            const about = {
              specNo: old.specNo,
              fromVersionNo: old.versionNo,
              stockVersionNo,
              freeStock: old.versions.find((v) => v.versionNo === stockVersionNo)?.freeStock ?? 0,
            };
            const refused = (refusal: string) =>
              Effect.succeed(
                new ItemRebuildPreview({
                  ...about,
                  toVersionNo: null,
                  refusal,
                  rows: [],
                  breaks: [],
                  sizeChanged: false,
                  jobsToStart: [],
                  stepsOff: "",
                }),
              );
            const value = yield* Effect.gen(function* () {
              const before = yield* sideOf(old);
              // Only a look: what applying it asks is asked then.
              const done = yield* put(input).pipe(
                Effect.provideService(SaidYes, null),
                Effect.catchTag("NeedsConfirming", Effect.die),
              );
              const made = yield* specs.getWithoutHistory(done);
              const stocked =
                stockVersionNo === old.versionNo
                  ? old
                  : yield* specs.getWithoutHistory({
                      specNo: old.specNo,
                      versionNo: stockVersionNo,
                    });
              return new ItemRebuildPreview({
                ...about,
                toVersionNo: made.versionNo,
                refusal: null,
                rows: rebuildRows(before, yield* sideOf(made)),
                breaks: made.qtyBreaks.map(({ quantity, totalCostPer1000, priceEach }) => ({
                  quantity,
                  totalCostPer1000,
                  priceEach,
                })),
                sizeChanged: rebuildChangesSize(stocked, made),
                jobsToStart: done.jobsToStart,
                stepsOff: unroutedText(made.jobNotes) ?? "",
              });
            }).pipe(
              Effect.catchTags({
                InvalidState: (e) => refused(e.message),
                ValidationFailed: (e) => refused(e.message),
                UnknownReference: (e) => refused(`${e.value} is not on file`),
              }),
            );
            // Always undone, whatever it found.
            return yield* new TriedOut({ value });
          }),
        ).pipe(Effect.catchTag("TriedOut", ({ value }) => Effect.succeed(value)));
      });

      const apply = Effect.fn("ItemRebuilds.apply")(function* (input: ApplyItemRebuildInput) {
        const applied = yield* transaction(put(input));
        return { ...applied, quote: yield* quotes.get(input.quoteNo).pipe(Effect.orDie) };
      });

      return ItemRebuilds.of({ get, start, preview, apply });
    }),
  );
}
