import { expect, layer } from "@effect/vitest";
import { BUSINESS_TIME_ZONE, businessDate, businessFormat } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { testLayer } from "./support.ts";

const stamp = businessFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "2026-12-25 00:30", as `to_char(…, 'YYYY-MM-DD HH24:MI')` writes it. */
const plantTime = (at: Date) => {
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    stamp.formatToParts(at).find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}`;
};

/**
 * The plant's date and time are worked out in two places: in JavaScript (`businessFormat`)
 * and in the database (its time zone setting). They must give the same answer, or a screen
 * and the query behind it disagree about what today is.
 */
layer(testLayer(RpcHandlers), { timeout: 30_000 })("the plant's date and time", (it) => {
  // Every hour of a winter day, a summer day, and the days around the last clock change.
  const instants = [
    ...Array.from({ length: 24 }, (_, hour) => new Date(Date.UTC(2026, 11, 25, hour, 30))),
    ...Array.from({ length: 24 }, (_, hour) => new Date(Date.UTC(2027, 6, 1, hour, 30))),
    new Date("2025-12-25T07:30:00Z"),
    new Date("2026-03-08T09:59:00Z"),
    new Date("2026-03-08T10:00:00Z"),
    new Date("2026-11-01T08:30:00Z"),
    new Date("2026-11-01T09:30:00Z"),
    new Date("2026-11-01T10:30:00Z"),
  ];

  it.effect("is the same in the application as in the database", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const at of instants) {
        const [row] = yield* sql<{ named: string; session: string }>`
          SELECT to_char(${at}::timestamptz AT TIME ZONE ${BUSINESS_TIME_ZONE}, 'YYYY-MM-DD HH24:MI') AS named,
                 to_char(${at}::timestamptz, 'YYYY-MM-DD HH24:MI') AS session`;
        expect(row, at.toISOString()).toEqual({ named: plantTime(at), session: plantTime(at) });
      }
    }),
  );

  it.effect("is the same today, whatever the hour", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [row] = yield* sql<{ now: Date; today: string }>`
        SELECT now() AS now, current_date::text AS today`;
      expect(businessDate(row!.now)).toBe(row!.today);
    }),
  );
});
