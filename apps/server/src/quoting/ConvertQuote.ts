import {
  AlreadyExists,
  BelowMinimumOrderValue,
  type ConvertQuoteInput,
  ConvertQuoteResult,
  type CurrentUser,
  InvalidState,
  type IsoDate,
  type NotFound,
  type QuoteTypeId,
  type SpecChargeInput,
  type SpecQtyBreakInput,
  type SpecRouteOpInput,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import {
  type CalcColumn,
  type CalcResult,
  intText,
  r2,
  r4,
  type SpecDraft,
  sheetText,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { SalesOrderRepo } from "../sales/SalesOrderRepo.ts";
import { SpecRepo } from "../specs/SpecRepo.ts";
import { QuoteEngines } from "./QuoteEngines.ts";
import { QuoteRepo } from "./QuoteRepo.ts";

/** A spec holds at most this many quantity breaks. */
const MAX_SPEC_BREAKS = 10;

const finiteNonNeg = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

const sixteenths = (inches: number) =>
  Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : 0;

/**
 * Score parts in inches to sixteenths, dropping any that round to nothing (at most 12).
 * Each score's position along the blank is rounded, not each part, so the parts still add
 * up to the blank (and a laminated box's sleeve, cut to the same scores, lines up).
 */
const scoreParts = (inches: ReadonlyArray<number>) => {
  const out: Array<number> = [];
  let at = 0;
  let placed = 0;
  for (const part of inches) {
    at += Number.isFinite(part) && part > 0 ? part : 0;
    const next = Math.round(at * 16);
    if (next - placed > 0) out.push(next - placed);
    placed = next;
  }
  return out.slice(0, 12);
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The stored results as the engine wrote them; anything unreadable is empty. */
const storedResult = (v: unknown): CalcResult => {
  const r = isRecord(v) ? v : {};
  const arr = <T>(x: unknown) => (Array.isArray(x) ? (x as ReadonlyArray<T>) : []);
  return {
    columns: arr(r.columns),
    rows: arr(r.rows),
    summary: arr(r.summary),
    warnings: arr(r.warnings),
    nearBreaks: arr(r.nearBreaks),
    oneTime: arr(r.oneTime),
    alternatives: arr(r.alternatives),
  };
};

const decodeMachines = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);
const decodeToday = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ day: Schema.String })));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/**
 * Turns a won (or approved) quote into an RL One spec, and optionally a sales order for one
 * of its breaks, through the existing spec and sales-order services, in one transaction
 * (docs/quoting.md, "Convert").
 *
 * Mapping: description from the engine's `toSpec()` (else `describe()`), box and blank sizes
 * in sixteenths, number out across the deckle, die cut and print flags; the chosen breaks as
 * the spec's quantity breaks (cost per 1000 = unit cost × 1000, price each = the quoted unit
 * price, price pinned); one-time charges as LOT spec charges; the route rows whose rate row
 * names an active RL One machine; and the job notes: quote and board, print colours, the
 * engine's job lines, the sheets to order with scores, and route steps without a machine.
 * When it raises an order, the one-time charges also become that order's non-recurring
 * charges, so the first invoice bills them.
 * The spec starts pending; raising an order approves it first (only approved specs order).
 */
export class ConvertQuote extends Context.Service<
  ConvertQuote,
  {
    readonly convert: (
      input: ConvertQuoteInput,
    ) => Effect.Effect<
      ConvertQuoteResult,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/quoting/ConvertQuote") {
  static readonly layer = Layer.effect(
    ConvertQuote,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const quotes = yield* QuoteRepo;
      const engines = yield* QuoteEngines;
      const specs = yield* SpecRepo;
      const orders = yield* SalesOrderRepo;

      const convert = Effect.fn("ConvertQuote.convert")(function* (input: ConvertQuoteInput) {
        const result = yield* Effect.gen(function* () {
          const locked = yield* quotes.lock(input.quoteNo);
          const { row } = locked;
          const key = row.reference;
          const refuse = (message: string) =>
            Effect.fail(new InvalidState({ entity: "Quote", key, message }));
          if (row.specId !== null) {
            return yield* refuse(`The quote is already converted to spec ${row.specNo}`);
          }
          if (row.status === "lost") return yield* refuse("A lost quote cannot be converted");
          if (row.customerCode === null) {
            return yield* refuse("Pick a customer before converting the quote");
          }
          if (locked.needsApproval) {
            return yield* refuse("The quote needs approval before it is converted");
          }

          // The breaks the spec carries, in quantity order.
          const bySeq = new Map(locked.breaks.map((b) => [b.seq, b]));
          const seqs = input.breakSeqs ?? locked.breaks.map((b) => b.seq);
          const chosen = [];
          for (const seq of new Set(seqs)) {
            const b = bySeq.get(seq);
            if (!b)
              return yield* new ValidationFailed({ message: `The quote has no break ${seq}` });
            chosen.push(b);
          }
          chosen.sort((a, b) => a.quantity - b.quantity);
          if (chosen.length === 0) {
            return yield* new ValidationFailed({ message: "The quote has no priced breaks" });
          }
          if (chosen.length > MAX_SPEC_BREAKS) {
            return yield* new ValidationFailed({
              message: `A spec holds at most ${MAX_SPEC_BREAKS} quantity breaks; choose which to carry`,
            });
          }
          const qtyBreaks: Array<SpecQtyBreakInput> = [];
          for (const b of chosen) {
            const quantity = Math.round(b.quantity);
            if (quantity <= 0 || qtyBreaks.some((q) => q.quantity === quantity)) {
              return yield* new ValidationFailed({
                message: `Break ${b.seq} (${b.quantity}) cannot be a spec quantity break`,
              });
            }
            qtyBreaks.push({
              quantity,
              totalCostPer1000: r4(Math.max(0, b.unitCost) * 1000),
              priceEach: r4(Math.max(0, b.unitPrice)),
              priceFixed: true,
            });
          }
          const orderBreak =
            input.order === undefined ? undefined : bySeq.get(input.order.breakSeq);
          if (input.order !== undefined && orderBreak === undefined) {
            return yield* new ValidationFailed({
              message: `The quote has no break ${input.order.breakSeq} to order`,
            });
          }
          const orderQty =
            input.order === undefined || orderBreak === undefined
              ? undefined
              : (input.order.quantity ?? Math.round(orderBreak.quantity));
          if (orderQty !== undefined && orderQty <= 0) {
            return yield* new ValidationFailed({
              message: `Break ${orderBreak!.seq} (${orderBreak!.quantity}) has no order quantity`,
            });
          }

          // What the engine says the job is, for the ordered (or first chosen) break.
          const ctx = yield* quotes.context();
          const results = storedResult(row.results);
          const main = orderBreak ?? chosen[0]!;
          const column: CalcColumn | undefined = results.columns[main.seq - 1];
          const quoteType = row.quoteType as QuoteTypeId;
          const run = engines.run(quoteType, row.inputs, ctx);
          const draft: SpecDraft | null =
            column === undefined ? null : engines.toSpec(quoteType, run.inputs, column, ctx);

          // Route: rows on an active RL One machine; the rest go to the job notes.
          const routeDrafts = draft?.route ?? [];
          const codes = [
            ...new Set(routeDrafts.flatMap((r) => (r.machineCode ? [r.machineCode] : []))),
          ];
          const machines =
            codes.length === 0
              ? []
              : yield* sql`
                  SELECT code FROM machines WHERE active AND ${sql.in("code", codes)}
                `.pipe(Effect.flatMap(decodeMachines), Effect.orDie);
          const known = new Set(machines.map((m) => m.code));
          const numberUp = Math.max(
            1,
            Number.isFinite(draft?.numberUp) ? Math.round(draft!.numberUp) : 1,
          );
          const route: Array<SpecRouteOpInput> = [];
          const unrouted: Array<string> = [];
          for (const r of routeDrafts) {
            if (r.machineCode && known.has(r.machineCode)) {
              // A spec's run speed is blanks per hour; a sheet makes `numberUp` blanks.
              const perHour = r.basis === "sheets" ? r.runPerHour * numberUp : r.runPerHour;
              route.push({
                seq: (route.length + 1) * 10,
                machineCode: r.machineCode,
                ...(r.piece ? { piece: r.piece } : {}),
                setupMinutes: Math.round(finiteNonNeg(r.setupMinutes)),
                runSpeed: r2(finiteNonNeg(perHour)),
                operators: Math.round(finiteNonNeg(r.operators)),
              });
            } else {
              unrouted.push(
                `${r.label}${r.machineCode ? ` (machine ${r.machineCode} not in RL One)` : ""}: ` +
                  `set-up ${Math.round(r.setupMinutes)} min, ${intText(r.runPerHour)} ${r.basis}/h, ` +
                  `${r.operators} operator${r.operators === 1 ? "" : "s"}`,
              );
            }
          }

          const boardLabel = draft?.boardLabel ?? run.description.boardLabel;
          const notes: Array<string> = [
            `From quote ${row.reference}${row.title ? `: ${row.title}` : ""}`,
          ];
          if (draft?.style) notes.push(`Style: ${draft.style}`);
          if (boardLabel) notes.push(`Board: ${boardLabel}`);
          if (draft?.printed) {
            notes.push(`Print: ${draft.colours} colour${draft.colours === 1 ? "" : "s"}`);
          }
          notes.push(...(draft?.jobNotes ?? []));
          const sheets = draft?.sheets.length ? draft.sheets : (column?.orderSheets ?? []);
          if (sheets.length > 0) {
            notes.push(`Sheets to order for ${intText(column?.qty ?? main.quantity)}:`);
            for (const s of sheets) {
              notes.push(
                `- ${s.label ? `${s.label}: ` : ""}${sheetText(s)}${
                  s.boardLabel ? ` · ${s.boardLabel}` : ""
                }${s.scores ? ` · scores ${s.scores}` : ""}`,
              );
            }
          }
          if (unrouted.length > 0) {
            notes.push("Steps with no RL One machine:");
            notes.push(...unrouted.map((u) => `- ${u}`));
          }

          const description =
            draft?.description ||
            [run.description.title, boardLabel].filter((s) => !!s).join(" · ") ||
            row.description ||
            row.title;

          // A blank with scores is as long and wide as they add up to, so a cut to its
          // scores (a laminated box's sleeve) is the blank to the 1/16".
          const mill = draft?.scores ? scoreParts(draft.scores.mill) : [];
          const cross = draft?.scores ? scoreParts(draft.scores.cross) : [];
          const sum = (parts: ReadonlyArray<number>) => parts.reduce((a, b) => a + b, 0);
          const spec = yield* specs.create({
            customerCode: row.customerCode,
            description,
            altRef: `Quote ${row.reference}`,
            contactId: row.contactId,
            length16ths: sixteenths(draft?.lengthIn ?? run.description.dims?.length ?? 0),
            width16ths: sixteenths(draft?.widthIn ?? run.description.dims?.width ?? 0),
            depth16ths: sixteenths(draft?.depthIn ?? run.description.dims?.depth ?? 0),
            blankWidth16ths: mill.length ? sum(mill) : sixteenths(draft?.blankWidthIn ?? 0),
            blankLength16ths: cross.length ? sum(cross) : sixteenths(draft?.blankLengthIn ?? 0),
            ...(draft?.scores ? { millScores16ths: mill, crossScores16ths: cross } : {}),
            numberOutDeckle: numberUp,
            numberOutChop: 1,
            dieCut: draft?.dieCut ?? false,
            printed: draft?.printed ?? false,
            ...(draft?.innerSleeve ? { innerSleeve: true } : {}),
            jobNotes: notes.join("\n"),
            externalNotes: row.customerNotes,
            route,
          });
          const specRef = { specNo: spec.specNo };
          yield* specs.setQtyBreaks(specRef, qtyBreaks);
          const charges: Array<SpecChargeInput> = results.oneTime
            .filter((c) => Number.isFinite(c.amount) && c.amount > 0)
            .map((c) => ({ description: c.label.trim() || c.kind, price: r2(c.amount) }));
          if (charges.length > 0) yield* specs.setCharges(specRef, charges);

          let orderNo: number | null = null;
          if (input.order !== undefined && orderBreak !== undefined && orderQty !== undefined) {
            yield* specs.setStatus({ ...specRef, status: "approved" });
            const [today] = yield* sql`
              SELECT (current_date + ${ctx.settings.leadTimeDays}::int)::text AS day
            `.pipe(Effect.flatMap(decodeToday), Effect.orDie);
            const created = yield* orders
              .createFromSpec({
                specNo: spec.specNo,
                quantity: orderQty,
                price: r4(Math.max(0, orderBreak.unitPrice)),
                dueOn: input.order.requiredDate ?? (today!.day as IsoDate),
                ...(input.order.customerOrderRef === undefined
                  ? {}
                  : { customerPo: input.order.customerOrderRef }),
              })
              .pipe(
                // A new spec's breaks carry no minimum order value, so neither can happen.
                Effect.catchIf(
                  (e): e is AlreadyExists | BelowMinimumOrderValue =>
                    e instanceof AlreadyExists || e instanceof BelowMinimumOrderValue,
                  (e) => Effect.die(e),
                ),
              );
            orderNo = created.order.orderNo;
            // Plates, dies and tooling are billed once, on the order's first invoice
            // (rl-erp round 22; docs/orderline-departures.md, "Quote charges are billed on
            // the order").
            // Later orders from the spec, and repeat orders, get none.
            if (charges.length > 0) {
              yield* orders
                .setCharges({
                  orderNo,
                  charges: charges.map((c) => ({
                    description: c.description,
                    value: c.price,
                    recurring: false,
                  })),
                })
                .pipe(Effect.orDie);
            }
          }

          const [specRow] = yield* sql`SELECT id FROM specs WHERE spec_no = ${spec.specNo}`.pipe(
            Effect.flatMap(decodeIds),
            Effect.orDie,
          );
          yield* quotes.recordConverted(row, {
            specId: specRow!.id,
            specNo: spec.specNo,
            orderNo,
          });
          return { specNo: spec.specNo, orderNo };
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));

        const quote = yield* quotes.get(input.quoteNo).pipe(Effect.orDie);
        return new ConvertQuoteResult({
          quote,
          specNo: result.specNo,
          salesOrderNo: result.orderNo,
        });
      });

      return ConvertQuote.of({ convert });
    }),
  );
}
