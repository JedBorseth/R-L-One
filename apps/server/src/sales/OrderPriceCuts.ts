import { CurrentUser, roundLinePrice, ValidationFailed } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { excerptOf, NotificationRepo } from "../notifications/NotificationRepo.ts";
import { canOpen, staffWhere } from "../notifications/recipients.ts";
import {
  type ApprovalRules,
  actsAsApprover,
  approvalOn,
  approversUnder,
  readApprovalRules,
} from "../quoting/approval.ts";
import { isForeign, type SaleCurrency } from "./currency.ts";
import { type LinePricing, OrderPricing } from "./OrderPricing.ts";

/** A line's typed price beside the one on file. */
export interface TypedPrice {
  readonly specVersionId: number | null;
  readonly quantity: number;
  readonly priceUnitCode: string;
  readonly currency: SaleCurrency;
  readonly pricing: LinePricing;
  /** The quoted break or the customer's price for the quantity; null when nothing prices it. */
  readonly onFile: number | null;
}

/** A price typed below the one on file. */
export interface PriceCut {
  readonly from: number;
  readonly price: number;
  /** Why it waits for an approver ("its margin would be 3.1%, ..."); null when it does not. */
  readonly needsApproval: string | null;
}

/** Whether `price` is below `onFile`, both to the 3 decimals a line keeps. */
export const isCut = (price: number, onFile: number | null): onFile is number =>
  onFile !== null && roundLinePrice(price) < roundLinePrice(onFile);

/**
 * Order line prices typed below the quoted or approved price (docs/sales.md, "A price below the
 * quoted one"): they take a reason, the people who approve quotes are told, and one under the
 * minimum margin waits for one of them, as a quote at that price would.
 */
export class OrderPriceCuts extends Context.Service<
  OrderPriceCuts,
  {
    /** The cut a typed price makes, for the signed-in user; null when it is none. */
    readonly judge: (typed: TypedPrice) => Effect.Effect<PriceCut | null, never, CurrentUser>;
    /** The reason given for `cut`; refused without one. */
    readonly reasonFor: (
      cut: PriceCut,
      reason: string | undefined,
    ) => Effect.Effect<string, ValidationFailed>;
    /**
     * Keeps a line's cut with its reason, in the caller's transaction, and tells the people who
     * approve quotes. One that needs approval waits, in place of any other the line had waiting.
     */
    readonly record: (
      lineId: number,
      cut: PriceCut,
      reason: string,
    ) => Effect.Effect<void, never, CurrentUser>;
    /** Takes back the line's cut that still waits: its price was settled another way. */
    readonly withdraw: (lineId: number) => Effect.Effect<void, never, CurrentUser>;
    /** Whether the signed-in user may approve a cut: whoever may approve a quote. */
    readonly mayDecide: Effect.Effect<boolean, never, CurrentUser>;
    /** Tells whoever asked for a cut what became of it. */
    readonly answered: (
      line: { readonly orderNo: number; readonly lineNo: number },
      askedBy: string | null,
      approved: boolean,
    ) => Effect.Effect<void, never, CurrentUser>;
  }
>()("rl-one/sales/OrderPriceCuts") {
  static readonly layer = Layer.effect(
    OrderPriceCuts,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const prices = yield* OrderPricing;
      const notifications = yield* NotificationRepo;

      /** Why a price this low goes to an approver, or null when it may be taken. */
      const approvalReason = Effect.fn("OrderPriceCuts.approvalReason")(function* (
        typed: TypedPrice,
        rules: ApprovalRules,
      ) {
        const user = yield* CurrentUser;
        const minimum = rules.minMarginPct;
        if (!approvalOn(rules) || !(minimum > 0) || actsAsApprover(rules, user)) return null;
        if (!(typed.pricing.price > 0)) return "it would be free";
        const cost =
          typed.specVersionId === null
            ? null
            : yield* prices.cost(typed.specVersionId, typed.quantity);
        if (cost === null || !(cost > 0)) {
          return "the item has no cost on file, so its margin can't be worked out";
        }
        const each = yield* prices.piecePrice(typed.pricing, typed.priceUnitCode, typed.quantity);
        const cad = isForeign(typed.currency) ? each * (typed.currency.rate ?? 1) : each;
        const margin = ((cad - cost) / cad) * 100;
        return margin < minimum
          ? `its margin would be ${margin.toFixed(1)}%, below the ${minimum}% minimum`
          : null;
      });

      const judge = Effect.fn("OrderPriceCuts.judge")(function* (typed: TypedPrice) {
        const { pricing, onFile } = typed;
        // A price on file, a lower quantity's or the customer's list, was agreed.
        if (pricing.source !== "manual" || !isCut(pricing.price, onFile)) return null;
        return {
          from: onFile,
          price: pricing.price,
          needsApproval: yield* approvalReason(typed, yield* readApprovalRules(sql)),
        } satisfies PriceCut;
      });

      const reasonFor = (cut: PriceCut, reason: string | undefined) => {
        const given = reason?.trim() ?? "";
        return given === ""
          ? Effect.fail(
              new ValidationFailed({
                message: `Say why the price is below the ${cut.from} on file: the reason is kept on the order`,
              }),
            )
          : Effect.succeed(given);
      };

      const orderOf = (orderNo: number) =>
        sql<{ customerName: string }>`
          SELECT c.name AS "customerName" FROM sales_orders so
          JOIN customers c ON c.code = so.customer_code WHERE so.order_no = ${orderNo}
        `.pipe(
          Effect.map(([row]) => ({
            recordKind: "salesOrder" as const,
            recordKey: String(orderNo),
            recordLabel: `Sales order ${orderNo}${row ? ` · ${row.customerName}` : ""}`,
            path: `/orders/${orderNo}`,
            commentId: null,
          })),
          Effect.orDie,
        );

      const withdraw = Effect.fn("OrderPriceCuts.withdraw")(function* (lineId: number) {
        yield* sql`
          UPDATE order_line_price_changes
          SET status = 'withdrawn', decided_at = now(), decided_by = ${(yield* CurrentUser).id}
          WHERE sales_order_line_id = ${lineId} AND status = 'pending' AND kind = 'cut'
        `.pipe(Effect.orDie);
      });

      const record = Effect.fn("OrderPriceCuts.record")(function* (
        lineId: number,
        cut: PriceCut,
        reason: string,
      ) {
        const user = yield* CurrentUser;
        const waits = cut.needsApproval !== null;
        yield* withdraw(lineId);
        const [line] = yield* sql<{
          orderNo: number;
          lineNo: number;
          partNo: string;
          currencyCode: string;
        }>`
          WITH line AS (
            SELECT l.id, l.order_no, l.line_no, l.part_id, p.part_no, so.currency_code
            FROM sales_order_lines l JOIN parts p ON p.id = l.part_id
            JOIN sales_orders so ON so.order_no = l.order_no
            WHERE l.id = ${lineId}
          ), kept AS (
            INSERT INTO order_line_price_changes
              (sales_order_line_id, line_no, from_part_no, to_part_id, old_price, new_price,
               price_source, kind, reason, approval_why, status, requested_by, decided_at,
               decided_by)
            SELECT line.id, line.line_no, line.part_no, line.part_id, ${cut.from}, ${cut.price},
                   'manual', 'cut', ${reason}, ${cut.needsApproval ?? ""},
                   ${waits ? "pending" : "applied"}, ${user.id},
                   ${waits ? sql`NULL` : sql`now()`}, ${waits ? null : user.id}
            FROM line
          )
          SELECT order_no AS "orderNo", line_no AS "lineNo", part_no AS "partNo",
                 currency_code AS "currencyCode"
          FROM line
        `.pipe(Effect.orDie);
        const { orderNo, lineNo, partNo, currencyCode } = line!;
        const rules = yield* readApprovalRules(sql);
        const about = yield* orderOf(orderNo);
        const money = (value: number) => `${currencyCode === "USD" ? "US$" : "$"}${value}`;
        const what = `Line ${lineNo}, ${partNo}: ${money(cut.from)} to ${money(cut.price)}`;
        const people = (yield* approversUnder(sql, rules)).filter(
          (person) => person.id !== user.id && canOpen("salesOrder", person),
        );
        yield* notifications.notify(
          people.map((person) => ({
            ...about,
            userId: person.id,
            kind: "approval" as const,
            actorId: user.id,
            actorName: user.name || user.email,
            excerpt: excerptOf(
              waits
                ? `Price cut to approve. ${what}: ${cut.needsApproval}. Reason: ${reason}`
                : `Price cut. ${what}. Reason: ${reason}`,
            ),
          })),
        );
      });

      const answered = Effect.fn("OrderPriceCuts.answered")(function* (
        line: { readonly orderNo: number; readonly lineNo: number },
        askedBy: string | null,
        approved: boolean,
      ) {
        const user = yield* CurrentUser;
        if (askedBy === null || askedBy === user.id) return;
        const about = yield* orderOf(line.orderNo);
        const name = user.name || user.email;
        const people = yield* staffWhere(sql, sql`u.id = ${askedBy}`);
        yield* notifications.notify(
          people
            .filter((person) => canOpen("salesOrder", person))
            .map((person) => ({
              ...about,
              userId: person.id,
              kind: "approval" as const,
              actorId: user.id,
              actorName: name,
              excerpt: approved
                ? `Line ${line.lineNo}'s price was approved by ${name}`
                : `Line ${line.lineNo}'s price was refused by ${name}: the line keeps the price it had`,
            })),
        );
      });

      const mayDecide = Effect.gen(function* () {
        return actsAsApprover(yield* readApprovalRules(sql), yield* CurrentUser);
      });

      return { judge, reasonFor, record, withdraw, mayDecide, answered };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
