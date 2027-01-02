import { FloorNotice, FloorNoticeRead, FloorNoticeStatus } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";
import { notFound } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import { FloorRepo, NOTICE_COLUMNS, SHOWING } from "./FloorRepo.ts";

const readNotices = rowsAs(FloorNotice);
const readReads = rowsOf({ noticeId: Schema.Int, ...FloorNoticeRead.fields });

/**
 * Notices from planning to the shop floor. Each tablet shows a notice until it is closed
 * there by hand; a line (a machine and those it carries) closes it once for its tablet.
 */
export class FloorNotices extends Context.Service<FloorNotices>()("rl-one/floor/FloorNotices", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const floor = yield* FloorRepo;
    const references = yield* References;

    const statuses = Effect.fn("FloorNotices.statuses")(function* (
      where: ReturnType<typeof sql.and>,
    ) {
      const notices = yield* sql`
          SELECT ${sql.literal(NOTICE_COLUMNS)}
          FROM floor_notices n
          LEFT JOIN auth_user u ON u.id = n.sent_by
          WHERE ${where}
          ORDER BY n.sent_at DESC, n.id DESC
        `.pipe(readNotices);
      if (notices.length === 0) return [];
      const reads = yield* sql`
          SELECT r.notice_id AS "noticeId", r.machine_code AS "machineCode",
                 coalesce(nullif(ru.name, ''), ru.email, '') AS "readBy",
                 coalesce(nullif(op.description, ''), op.code) AS "operatorName",
                 r.read_at AS "readAt"
          FROM floor_notice_reads r
          LEFT JOIN auth_user ru ON ru.id = r.read_by
          LEFT JOIN reference_codes op ON op.kind = 'operator' AND op.code = r.operator_code
          WHERE r.notice_id IN ${sql.in(notices.map((n) => n.id))}
          ORDER BY r.read_at, r.machine_code
        `.pipe(readReads);
      return notices.map(
        (n) =>
          new FloorNoticeStatus({
            ...n,
            reads: reads
              .filter((r) => r.noticeId === n.id)
              .map(({ noticeId: _, ...read }) => new FloorNoticeRead(read)),
          }),
      );
    });

    /** Notices still showing, newest first, with the lines that closed each. */
    const list = statuses(sql.and([sql.literal(SHOWING)]));

    /** To the lines of `machineCodes`, or to every tablet. */
    const send = Effect.fn("FloorNotices.send")(function* (
      message: string,
      machineCodes?: ReadonlyArray<string>,
    ) {
      const sentBy = yield* actorId;
      // A carried machine's tablet is its line's.
      const lines =
        machineCodes === undefined
          ? null
          : [...new Set((yield* Effect.forEach(machineCodes, floor.line)).map((l) => l.code))];
      const [row] = yield* sql<{ id: number }>`
          INSERT INTO floor_notices (message, machine_codes, sent_by)
          VALUES (${message}, ${lines}::text[], ${sentBy})
          RETURNING id
        `.pipe(Effect.orDie);
      return (yield* statuses(sql.and([sql`n.id = ${row!.id}`])))[0]!;
    });

    const withdraw = Effect.fn("FloorNotices.withdraw")(function* (noticeId: number) {
      const by = yield* actorId;
      const rows = yield* sql`
          UPDATE floor_notices SET withdrawn_at = now(), withdrawn_by = ${by}
          WHERE id = ${noticeId} AND withdrawn_at IS NULL RETURNING id
        `.pipe(Effect.orDie);
      if (rows.length === 0) {
        return yield* notFound("FloorNotice", noticeId);
      }
    });

    const close = Effect.fn("FloorNotices.close")(function* (input: {
      readonly noticeId: number;
      readonly machineCode: string;
      readonly operatorCode?: string;
    }) {
      yield* references.check("operatorCode", "operator", input.operatorCode);
      const line = yield* floor.line(input.machineCode);
      const readBy = yield* actorId;
      const [notice] = yield* sql`SELECT id FROM floor_notices WHERE id = ${input.noticeId}`.pipe(
        Effect.orDie,
      );
      if (!notice) {
        return yield* notFound("FloorNotice", input.noticeId);
      }
      // Closing twice (two presses, or a retry) keeps the first.
      yield* sql`
          INSERT INTO floor_notice_reads ${sql.insert({
            notice_id: input.noticeId,
            machine_code: line.code,
            read_by: readBy,
            operator_code: input.operatorCode ?? null,
          })}
          ON CONFLICT DO NOTHING
        `.pipe(Effect.orDie);
    });

    return { list, send, withdraw, close };
  }),
}) {
  static readonly layer = Layer.effect(FloorNotices, FloorNotices.make);
}
