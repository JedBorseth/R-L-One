import {
  type CloseOutJobInput,
  type CurrentUser,
  closeOutFigures,
  closeOutWarnings,
  type InsufficientStock,
  InvalidState,
  type JobCheckFacts,
  JobCloseOut,
  NotFound,
  palletsFor,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { BoardLotRepo } from "../stock/BoardLotRepo.ts";
import { BookingService } from "./BookingService.ts";
import { isOwnBoard, numberUpOf, readJobCheckFacts } from "./checkFacts.ts";
import { StockReceipts } from "./StockReceipts.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const LockedJob = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
  isKit: Schema.Boolean,
  palletTypeCode: Schema.NullOr(Schema.String),
});
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(LockedJob));

const BoardPart = Schema.Struct({
  id: Schema.Int,
  kind: Schema.String,
  partNo: Schema.String,
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  materialId: Schema.NullOr(Schema.Int),
});
const decodeParts = Schema.decodeUnknownEffect(Schema.Array(BoardPart));

const Returnable = Schema.Struct({ id: Schema.Int, returnable: Schema.Number });
const decodeReturnable = Schema.decodeUnknownEffect(Schema.Array(Returnable));

const Step = Schema.Struct({ id: Schema.Int, scrapped: Schema.Number });
const decodeSteps = Schema.decodeUnknownEffect(Schema.Array(Step));

const Receipt = Schema.Struct({ id: Schema.Int, net: Schema.Number, inStock: Schema.Number });
const decodeReceipts = Schema.decodeUnknownEffect(Schema.Array(Receipt));

const CloseOutRow = Schema.Struct({
  ...JobCloseOut.fields,
  warnings: Schema.String,
});
const decodeCloseOuts = Schema.decodeUnknownEffect(Schema.Array(CloseOutRow));

const EPSILON = 0.000_001;
/** To the hundredth a quantity is stored to. */
const round2 = (n: number) => Math.round(n * 100) / 100;

const COLUMNS = `
  c.id, c.wo_no AS "woNo",
  (SELECT pp.part_no FROM parts pp WHERE pp.id = c.planned_board_part_id) AS "plannedBoardPartNo",
  (SELECT ap.part_no FROM parts ap WHERE ap.id = c.actual_board_part_id) AS "actualBoardPartNo",
  c.board_switched AS "boardSwitched",
  c.planned_number_up::float8 AS "plannedNumberUp", c.actual_number_up::float8 AS "actualNumberUp",
  c.planned_sheets::float8 AS "plannedSheets", c.issued_sheets::float8 AS "issuedSheets",
  c.actual_sheets::float8 AS "actualSheets", c.planned_good::float8 AS "plannedGood",
  c.booked_good::float8 AS "bookedGood", c.actual_good::float8 AS "actualGood",
  c.booked_scrap::float8 AS "bookedScrap", c.actual_scrap::float8 AS "actualScrap",
  c.planned_pallets AS "plannedPallets", c.booked_pallets AS "bookedPallets",
  c.actual_pallets AS "actualPallets", c.expected_good::float8 AS "expectedGood",
  c.unaccounted::float8 AS unaccounted, c.variance_pct::float8 AS "variancePct",
  c.tolerance_pct::float8 AS "tolerancePct", c.last_off_initials AS "lastOffInitials",
  c.warnings, c.reason, u.name AS "createdBy", c.created_at AS "createdAt"`;

/**
 * Splits `quantity` over `count` pallets: full pallets of the item's pallet quantity when the
 * count is what that makes, else as evenly as whole boxes allow.
 */
export const splitPallets = (quantity: number, count: number, palletQty: number) => {
  const planned = palletsFor(quantity, palletQty);
  const n = Math.max(1, Math.min(count > 0 ? count : (planned ?? 1), Math.floor(quantity) || 1));
  if (planned !== null && n === planned) {
    const pallets: Array<number> = [];
    let left = quantity;
    while (left > EPSILON) {
      const take = Math.min(left, palletQty);
      pallets.push(round2(take));
      left = round2(left - take);
    }
    return pallets;
  }
  const each = Math.floor(quantity / n);
  const pallets = Array.from({ length: n }, () => each);
  pallets[0] = round2(quantity - each * (n - 1));
  return pallets;
};

/**
 * Reconciling a job: planned against actual, and the moves that make stock and the job's cost
 * agree with what really happened, all in one transaction made of the same issues, returns,
 * bookings and receipt amendments staff make by hand (docs/departures.md, "Close-out checks").
 */
export class JobCloseOutService extends Context.Service<
  JobCloseOutService,
  {
    readonly facts: (woNo: number) => Effect.Effect<JobCheckFacts, NotFound>;
    readonly list: (woNo: number) => Effect.Effect<ReadonlyArray<JobCloseOut>>;
    readonly save: (
      input: CloseOutJobInput,
    ) => Effect.Effect<
      JobCloseOut,
      NotFound | InvalidState | ValidationFailed | InsufficientStock | UnknownReference,
      CurrentUser
    >;
  }
>()("rl-one/production/JobCloseOut") {
  static readonly layer = Layer.effect(
    JobCloseOutService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const bookings = yield* BookingService;
      const receipts = yield* StockReceipts;
      const boardLots = yield* BoardLotRepo;

      const facts = Effect.fn("JobCloseOut.facts")(function* (woNo: number) {
        const read = yield* readJobCheckFacts(sql, woNo).pipe(Effect.orDie);
        if (!read) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        return read.facts;
      });

      const select = (by: { readonly id: number } | { readonly woNo: number }) =>
        sql`
          SELECT ${sql.literal(COLUMNS)}
          FROM job_close_outs c LEFT JOIN auth_user u ON u.id = c.created_by
          WHERE ${"id" in by ? sql`c.id = ${by.id}` : sql`c.wo_no = ${by.woNo}`}
          ORDER BY c.id DESC
        `.pipe(
          Effect.flatMap(decodeCloseOuts),
          Effect.map((rows) =>
            rows.map(
              (row) =>
                new JobCloseOut({
                  ...row,
                  warnings: row.warnings === "" ? [] : row.warnings.split("\n"),
                }),
            ),
          ),
          Effect.orDie,
        );

      const list = (woNo: number) => select({ woNo }).pipe(Effect.withSpan("JobCloseOut.list"));

      /** Returns `quantity` of a part issued to the job, from its latest issues back. */
      const returnBoard = Effect.fn("JobCloseOut.returnBoard")(function* (
        woNo: number,
        partId: number,
        quantity: number,
      ) {
        const issues = yield* sql`
          SELECT i.id,
                 (i.quantity + coalesce((SELECT sum(r.quantity) FROM material_issues r
                                         WHERE r.reversal_of = i.id), 0))::float8 AS returnable
          FROM material_issues i
          WHERE i.wo_no = ${woNo} AND i.part_id = ${partId} AND i.reversal_of IS NULL
          ORDER BY i.issued_at DESC, i.id DESC
        `.pipe(Effect.flatMap(decodeReturnable), Effect.orDie);
        let left = round2(quantity);
        for (const issue of issues) {
          if (left <= EPSILON) break;
          if (issue.returnable <= EPSILON) continue;
          const take = round2(Math.min(left, issue.returnable));
          yield* bookings.reverseIssue({ issueId: issue.id, quantity: take });
          left = round2(left - take);
        }
      });

      const save = Effect.fn("JobCloseOut.save")(function* (input: CloseOutJobInput) {
        const id = yield* Effect.gen(function* () {
          const [job] = yield* sql`
            SELECT w.wo_no AS "woNo", w.status,
                   EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)
                     AS "isKit",
                   v.pallet_type_code AS "palletTypeCode"
            FROM works_orders w
            JOIN parts p ON p.id = w.part_id
            LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
            WHERE w.wo_no = ${input.woNo}
            FOR UPDATE OF w
          `.pipe(Effect.flatMap(decodeJobs));
          if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(input.woNo) });
          const refuse = (message: string) =>
            new InvalidState({ entity: "WorksOrder", key: String(job.woNo), message });
          if (job.status === "cancelled") return yield* refuse("job is cancelled");
          if (job.isKit) {
            return yield* refuse("a kit job's kits go to stock with assembleKits");
          }
          const read = yield* readJobCheckFacts(sql, job.woNo);
          if (!read) return yield* new NotFound({ entity: "WorksOrder", key: String(job.woNo) });
          const { facts, own } = read;

          // The board really run, and what a sheet of it gives.
          let board: typeof BoardPart.Type | null = null;
          let switched = false;
          let numberUp: number | null = null;
          if (input.boardPartId !== null) {
            if (!facts.needsBoard) {
              return yield* new ValidationFailed({ message: "the job's item names no board" });
            }
            const [part] = yield* sql`
              SELECT id, kind, part_no AS "partNo", nullif(deckle_16ths, 0) AS "width16ths",
                     nullif(chop_16ths, 0) AS "length16ths", material_id AS "materialId"
              FROM parts WHERE id = ${input.boardPartId}
            `.pipe(Effect.flatMap(decodeParts));
            if (!part)
              return yield* new NotFound({ entity: "Part", key: String(input.boardPartId) });
            if (part.kind !== "board") {
              return yield* new ValidationFailed({ message: `${part.partNo} is not board` });
            }
            board = part;
            const isOwn = isOwnBoard(own, part);
            switched = !isOwn;
            numberUp = input.numberUp ?? numberUpOf(facts, isOwn, part);
          } else if (facts.needsBoard && (input.sheets > 0 || facts.boards.length > 0)) {
            return yield* new ValidationFailed({ message: "choose the board the job ran on" });
          } else if (input.sheets > 0) {
            return yield* new ValidationFailed({ message: "the job's item names no board" });
          }

          const goodBefore = facts.sample ? facts.madeQty : facts.bookedToStockQty;
          const check = {
            boardPartId: board?.id ?? null,
            switched,
            sheets: input.sheets,
            numberUp,
            goodQty: input.goodQty,
            scrapQty: input.scrapQty,
            pallets: input.pallets,
            lastOffInitials: input.lastOffInitials ?? "",
          };
          const figures = closeOutFigures(facts, check);
          const warnings = closeOutWarnings(facts, check).map((w) => w.message);
          const reason = input.reason?.trim() ?? "";
          if (warnings.length > 0 && reason === "") {
            return yield* new ValidationFailed({
              message: `Say why, or put it right: ${warnings.join(" ")}`,
            });
          }
          const note = reason === "" ? "Reconciled" : `Reconciled: ${reason}`;

          // 1. Board: what was not run goes back; the board run is issued up to what was used.
          const issuedSheets = facts.boards.reduce((sum, b) => sum + b.sheets, 0);
          // Unused sheets the leftovers moved to trim were cut from.
          let trimmedSheets = 0;
          if (board !== null) {
            for (const issued of facts.boards) {
              if (issued.partId !== board.id) {
                yield* returnBoard(job.woNo, issued.partId, issued.sheets);
              }
            }
            const net = facts.boards.find((b) => b.partId === board.id)?.sheets ?? 0;
            const delta = round2(input.sheets - net);
            if (delta > EPSILON) {
              yield* bookings.issue(
                {
                  woNo: job.woNo,
                  partId: board.id,
                  quantity: delta,
                  substitute: true,
                  notes: note,
                },
                { closingOut: true },
              );
            } else if (delta < -EPSILON) {
              // Leftovers moved to trim stay with the job (not a return), so its cost stands.
              trimmedSheets = Math.min(
                -delta,
                input.toTrim?.fromSheets ?? input.toTrim?.quantity ?? 0,
              );
              const toStock = round2(-delta - trimmedSheets);
              if (toStock > EPSILON) yield* returnBoard(job.woNo, board.id, toStock);
            }
          }
          if (input.toTrim !== undefined) {
            yield* boardLots.moveToTrim(
              {
                source: "job",
                woNo: job.woNo,
                materialId: input.toTrim.materialId,
                width16ths: input.toTrim.width16ths,
                length16ths: input.toTrim.length16ths,
                quantity: input.toTrim.quantity,
                poRef: input.toTrim.poRef,
                reason: note,
                ...(input.toTrim.acceptBelowCutOff ? { acceptBelowCutOff: true } : {}),
              },
              board === null ? undefined : { partId: board.id, sheets: trimmedSheets },
            );
          }
          if (input.rackTrim !== undefined) {
            yield* boardLots.markRackTrim({
              woNo: job.woNo,
              poRef: input.rackTrim.poRef,
              note,
            });
          }

          // 2. Scrap on the steps, and good made on the last (a sample's count, or stock booked
          // beyond what the machine was booked with, as when the floor booked on paper).
          const steps = yield* sql`
            SELECT id, scrapped_qty::float8 AS scrapped FROM job_operations
            WHERE wo_no = ${job.woNo} ORDER BY seq DESC
          `.pipe(Effect.flatMap(decodeSteps));
          const scrapDelta = round2(input.scrapQty - facts.scrapQty);
          const goodDelta = facts.sample
            ? round2(input.goodQty - facts.madeQty)
            : Math.max(0, round2(input.goodQty - facts.madeQty));
          if (Math.abs(scrapDelta) > EPSILON || Math.abs(goodDelta) > EPSILON) {
            const [last] = steps;
            if (!last) {
              if (Math.abs(scrapDelta) > EPSILON || facts.sample) {
                return yield* new ValidationFailed({
                  message: "the job has no steps to book scrap or good on",
                });
              }
            } else {
              // Less scrap comes off the steps that have it, from the last back.
              const changes = new Map<number, number>();
              if (scrapDelta > 0) changes.set(last.id, scrapDelta);
              else {
                let left = -scrapDelta;
                for (const step of steps) {
                  if (left <= EPSILON) break;
                  const take = round2(Math.min(left, step.scrapped));
                  if (take > EPSILON) changes.set(step.id, -take);
                  left = round2(left - take);
                }
              }
              const lastScrap = changes.get(last.id) ?? 0;
              changes.delete(last.id);
              if (Math.abs(lastScrap) > EPSILON || Math.abs(goodDelta) > EPSILON) {
                yield* bookings.adjustOperation({
                  operationId: last.id,
                  goodQty: goodDelta,
                  scrapQty: lastScrap,
                  notes: note,
                  operatorCode: input.operatorCode,
                });
              }
              for (const [operationId, scrap] of changes) {
                yield* bookings.adjustOperation({
                  operationId,
                  goodQty: 0,
                  scrapQty: scrap,
                  notes: note,
                });
              }
            }
          }

          // 3. Finished goods: the count corrected on its receipts, or booked when none were.
          if (!facts.sample) {
            const change = round2(input.goodQty - facts.bookedToStockQty);
            const open = yield* sql`
              SELECT r.id,
                     (r.quantity + coalesce((SELECT sum(ra.quantity) FROM job_receipts ra
                                             WHERE ra.amends_id = r.id), 0))::float8 AS net,
                     coalesce((SELECT sum(pl.quantity) FROM pallets pl
                               JOIN pallets src ON src.id = coalesce(pl.split_from, pl.id)
                               WHERE src.source_job_receipt_id = r.id AND pl.quantity > 0
                                 AND NOT EXISTS (SELECT 1 FROM despatch_pallets dp
                                                 WHERE dp.pallet_id = pl.id)), 0)::float8
                       AS "inStock"
              FROM job_receipts r
              WHERE r.wo_no = ${job.woNo} AND r.reversal_of IS NULL AND r.amends_id IS NULL
                AND NOT EXISTS (SELECT 1 FROM job_receipts rr WHERE rr.reversal_of = r.id)
              ORDER BY r.id DESC
            `.pipe(Effect.flatMap(decodeReceipts));
            if (change > EPSILON) {
              const [latest] = open;
              if (latest) {
                yield* receipts.amend({
                  receiptId: latest.id,
                  quantity: round2(latest.net + change),
                  reason: note,
                });
              } else {
                const pallets = splitPallets(change, input.pallets, facts.palletQty);
                yield* bookings.bookToStock({
                  woNo: job.woNo,
                  quantity: change,
                  pallets: pallets.map((quantity) => ({
                    quantity,
                    ...(job.palletTypeCode ? { palletTypeCode: job.palletTypeCode } : {}),
                  })),
                  reason: note,
                });
              }
            } else if (change < -EPSILON) {
              // Only stock still on the job's pallets can come back off; what has shipped
              // can't be un-made here (docs/departures.md, "Close-out checks").
              let left = -change;
              const canTake = open.reduce((sum, r) => sum + Math.min(r.inStock, r.net), 0);
              if (canTake + EPSILON < left) {
                return yield* refuse(
                  `only ${round2(canTake)} of the job's ${facts.bookedToStockQty} in stock is still on its pallets: the rest has shipped or been moved, so the count can come down by at most ${round2(canTake)}. Take the rest back with a customer return`,
                );
              }
              for (const receipt of open) {
                if (left <= EPSILON) break;
                const take = round2(Math.min(left, receipt.inStock, receipt.net));
                if (take <= EPSILON) continue;
                yield* receipts.amend({
                  receiptId: receipt.id,
                  quantity: round2(receipt.net - take),
                  reason: note,
                });
                left = round2(left - take);
              }
            }
          }

          // 4. The reconciliation itself, on the job's History.
          const [inserted] = yield* sql`
            INSERT INTO job_close_outs ${sql.insert({
              wo_no: job.woNo,
              planned_board_part_id: facts.plannedBoardPartId,
              actual_board_part_id: board?.id ?? null,
              board_switched: switched,
              planned_number_up: facts.needsBoard ? facts.plannedNumberUp : null,
              actual_number_up: numberUp,
              planned_sheets: facts.plannedSheets,
              issued_sheets: round2(issuedSheets),
              actual_sheets: input.sheets,
              planned_good: facts.jobQty,
              booked_good: goodBefore,
              actual_good: input.goodQty,
              booked_scrap: facts.scrapQty,
              actual_scrap: input.scrapQty,
              planned_pallets: palletsFor(facts.jobQty, facts.palletQty),
              booked_pallets: facts.palletsBooked,
              actual_pallets: input.pallets,
              expected_good: figures.expected,
              unaccounted: figures.unaccounted === null ? null : round2(figures.unaccounted),
              variance_pct: figures.variancePct,
              tolerance_pct: facts.tolerancePct,
              last_off_initials: input.lastOffInitials?.trim().toUpperCase() ?? "",
              warnings: warnings.join("\n"),
              reason,
              created_by: yield* actorId,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          return inserted!.id;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        const [row] = yield* select({ id });
        return row!;
      });

      return JobCloseOutService.of({ facts, list, save });
    }),
  );
}
