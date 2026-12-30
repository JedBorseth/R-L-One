import { businessDate } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { SupplierPriceChangeRepo } from "../price-changes/SupplierPriceChangeRepo.ts";
import { PriceBookRepo } from "./PriceBookRepo.ts";
import { PriceIncreaseRepo } from "./PriceIncreaseRepo.ts";
import { RatesSchedule } from "./RatesSchedule.ts";

export interface DuePricesApplied {
  readonly books: number;
  readonly increases: number;
  readonly supplierChanges: number;
  readonly rates: number;
}

/**
 * Puts in the prices whose day has come (docs/quoting.md, "Prices with a date to come"): price
 * books and rate tables saved ahead, supplier increases approved ahead and supplier price
 * changes dated ahead.
 * The backend runs it just after midnight, business time. Running it again does nothing.
 */
export class DuePrices extends Context.Service<
  DuePrices,
  { readonly apply: (today?: string) => Effect.Effect<DuePricesApplied> }
>()("rl-one/quoting/DuePrices") {
  static readonly layer = Layer.effect(
    DuePrices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const books = yield* PriceBookRepo;
      const increases = yield* PriceIncreaseRepo;
      const changes = yield* SupplierPriceChangeRepo;
      const rates = yield* RatesSchedule;
      const decodeDays = decodeRows(Schema.Struct({ day: Schema.String }));

      const apply = Effect.fn("DuePrices.apply")(function* (today: string = businessDate()) {
        // Day by day, so after a missed run a book's new list and an increase of it still go in
        // the order of their dates; on one day the list goes first.
        const days = yield* decodeDays(sql`
          SELECT DISTINCT day::text AS day FROM (
            SELECT effective_date AS day FROM board_price_book_scheduled
            UNION SELECT starts_on FROM board_price_books WHERE starts_on IS NOT NULL
            UNION SELECT effective_date FROM price_increases WHERE book_pending
          ) d WHERE day <= ${today}::date ORDER BY 1
        `);
        let applied = 0;
        let raised = 0;
        for (const { day } of days) {
          applied += yield* books.applyDue(day);
          raised += yield* increases.applyDue(day);
        }
        return {
          books: applied,
          increases: raised,
          supplierChanges: yield* changes.applyDue(today),
          rates: yield* rates.applyDue(today),
        };
      });
      return DuePrices.of({ apply });
    }),
  );

  /** With the repos it calls; needs `SqlClient`. */
  static readonly live = DuePrices.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        PriceBookRepo.layer,
        PriceIncreaseRepo.layer,
        SupplierPriceChangeRepo.layer,
        RatesSchedule.layer,
      ),
    ),
  );
}
