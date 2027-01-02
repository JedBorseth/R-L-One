import { businessDate, type IsoDate, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { addDays } from "../production/Calendar.ts";
import type { Payloads } from "../shared/payload.ts";
import { rowsOf } from "../shared/rows.ts";
import { at, type Random, weekdayOnOrBefore } from "./catalogue.ts";

type Calls = Payloads<typeof RlOneRpcs>;

const readNumbers = rowsOf({ n: Schema.Number });

export const round2 = (n: number) => Math.round(n * 100) / 100;
export const customerPo = (rng: Random) => `PO${rng.int(10000, 99999)}`;
export const adviceNo = (rng: Random) => `ADV-${rng.int(100000, 999999)}`;

/** What the seed does again and again, through the server's own RPC handlers and in SQL. */
export const makeTools = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const today = businessDate();

  /** Moves what a service stamped with `now()` to the day it stands for. */
  const dated = (
    table: string,
    times: Readonly<Record<string, Date>>,
    [column, key]: readonly [column: string, key: string | number],
  ) =>
    sql`UPDATE ${sql(table)} SET ${sql.update(times)} WHERE ${sql(column)} = ${key}`.pipe(
      Effect.orDie,
    );

  /**
   * Run `effect`, then date the stock movements it wrote at `when`. While sales orders load
   * concurrently, `only` narrows the update to this call's own movements (by pallet or
   * reference), since other orders write movements at the same time.
   */
  const stamped = Effect.fn("seed.stamped")(function* <A, E, R>(
    when: Date,
    effect: Effect.Effect<A, E, R>,
    only: (result: A) => Statement.Fragment = () => sql`true`,
  ) {
    const [before] = yield* sql`
      SELECT coalesce(max(id), 0)::float8 AS n FROM stock_movements
    `.pipe(readNumbers);
    const result = yield* effect;
    yield* sql`
      UPDATE stock_movements SET occurred_at = ${when}, moved_on = ${businessDate(when)}::date
      WHERE id > ${before!.n} AND ${only(result)}
    `.pipe(Effect.orDie);
    return result;
  });
  const byPallet = (palletId: number) => sql`pallet_id = ${palletId}`;
  const byReference = (pattern: string) => sql`reference LIKE ${pattern}`;

  const adjustStock = (when: Date, input: Calls["adjustStock"]) =>
    stamped(when, client.adjustStock({ ...input, confirmSharedStock: true }), (pallet) =>
      byPallet(pallet.id),
    );

  /** Receives lines of a PO on `day`. */
  const receive = (
    poNo: number,
    day: IsoDate,
    hour: number,
    supplierAdviceNo: string,
    lines: Calls["receiveGoods"]["lines"],
  ) =>
    stamped(
      at(day, hour),
      client.receiveGoods({ poNo, receivedOn: day, supplierAdviceNo, lines }),
      () => byReference(`% / PO ${poNo}`),
    );

  return {
    sql,
    client,
    today,
    yesterday: weekdayOnOrBefore(addDays(today, -1)),
    dated,
    stamped,
    byPallet,
    byReference,
    adjustStock,
    receive,
  };
});
export type Tools = Effect.Success<typeof makeTools>;
