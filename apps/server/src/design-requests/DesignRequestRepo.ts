import {
  type CreateDesignRequestInput,
  CurrentUser,
  DESIGN_REQUEST_STATUS_LABELS,
  DESIGNER_MOVES,
  DesignRequest,
  dateText,
  isDesignClosed,
  type ListDesignRequestsInput,
  type MoveDesignRequestInput,
  type UpdateDesignRequestInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { columnsOf, containsPattern } from "../customers/sqlHelpers.ts";
import { actorId } from "../shared/Actor.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { given, oneOr, requireAccount } from "../shared/sqlParts.ts";
import { DesignRequestNotices } from "./DesignRequestNotices.ts";

const readRequests = rowsAs(DesignRequest);
const readIds = rowsOf({ id: Schema.Int });

type Fields = Omit<UpdateDesignRequestInput, "requestNo">;

/** What the bell calls each thing that can change on a request. */
const FIELD_WORDS: { readonly [K in keyof Required<Fields>]: string } = {
  title: "what to draw",
  details: "details",
  customerCode: "customer",
  company: "customer",
  itemNo: "item",
  style: "style",
  insideSize: "inside size",
  board: "board",
  closure: "closure",
  sheetSize: "sheet size",
  print: "print",
  sampleNeeded: "sample",
  rush: "rush",
  cadNo: "CAD number",
  dueOn: "due date",
};

/** "ZZ tray, due 12/21/26. Rush." */
const wanted = (request: DesignRequest) =>
  `${request.title}${request.dueOn === null ? "" : `, due ${dateText(request.dueOn)}`}${
    request.rush ? ". Rush." : ""
  }`;

/** Design requests (domain DesignRequest.ts): what we ask the outside designer to draw. */
export class DesignRequestRepo extends Context.Service<DesignRequestRepo>()(
  "rl-one/design-requests/DesignRequestRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notices = yield* DesignRequestNotices;

      const select = sql`
        SELECT r.id AS "requestNo", r.status, r.title, r.details,
               r.customer_code AS "customerCode", coalesce(c.name, r.company) AS company,
               s.item_no AS "itemNo", r.style, r.inside_size AS "insideSize", r.board, r.closure,
               r.sheet_size AS "sheetSize", r.print, r.sample_needed AS "sampleNeeded", r.rush,
               r.cad_no AS "cadNo", r.due_on::text AS "dueOn", r.created_at AS "createdAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.created_by) AS "createdByName",
               r.moved_at AS "movedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.moved_by) AS "movedByName",
               (SELECT count(*)::int FROM attachments a WHERE a.design_request_id = r.id) AS files,
               (SELECT count(*)::int FROM comments k
                WHERE k.record_kind = 'designRequest' AND k.record_key = r.id::text) AS comments
        FROM design_requests r
        LEFT JOIN customers c ON c.code = r.customer_code
        LEFT JOIN specs s ON s.id = r.spec_id
      `;

      const list = Effect.fn("DesignRequestRepo.list")(function* (
        input: ListDesignRequestsInput & PageBounds,
      ) {
        const search = input.search?.trim() ?? "";
        const like = containsPattern(search);
        const closed = sql`(r.status IN ('done', 'cancelled'))`;
        const where = given(
          sql`true`,
          input.status &&
            (input.status === "open" ? sql`NOT ${closed}` : sql`r.status = ${input.status}`),
          search &&
            sql`(r.id::text = ${search} OR r.title ILIKE ${like} OR r.details ILIKE ${like}
                 OR coalesce(c.name, r.company) ILIKE ${like} OR s.item_no ILIKE ${like}
                 OR r.cad_no ILIKE ${like})`,
        );
        return yield* sql`
          ${select} WHERE ${sql.and(where)}
          ORDER BY ${closed}, CASE WHEN ${closed} THEN r.moved_at END DESC, r.rush DESC,
                   r.due_on ASC NULLS LAST, r.id
          LIMIT ${input.limit ?? 100} OFFSET ${input.offset ?? 0}
        `.pipe(readRequests);
      });

      const get = Effect.fn("DesignRequestRepo.get")(function* (requestNo: number) {
        return yield* sql`${select} WHERE r.id = ${requestNo}`.pipe(
          readRequests,
          oneOr(notFound("DesignRequest", requestNo)),
        );
      });

      /** The request as it stands, locked until the transaction ends. */
      const lock = (requestNo: number) =>
        sql`SELECT id FROM design_requests WHERE id = ${requestNo} FOR UPDATE`.pipe(
          Effect.orDie,
          Effect.andThen(get(requestNo)),
        );

      /** The columns `input` sets. Refuses an unknown customer or item, and a blank title. */
      const columns = Effect.fnUntraced(function* (input: Fields) {
        const trimmed = Object.entries(input).map(([field, value]) => [
          field,
          typeof value === "string" ? value.trim() : value,
        ]);
        const set = columnsOf(Object.fromEntries(trimmed), ["itemNo"]);
        if (set.title === "") return yield* invalid("Say what to draw");
        if (input.customerCode) {
          yield* requireAccount(sql, "customerCode", input.customerCode);
          // The account names it from here on.
          set.company = "";
        }
        if (input.itemNo !== undefined) {
          const itemNo = input.itemNo?.trim().toUpperCase() ?? "";
          const [spec] = itemNo
            ? yield* sql`SELECT id FROM specs WHERE item_no = ${itemNo}`.pipe(readIds)
            : [];
          if (itemNo && !spec) return yield* invalid(`There is no item ${itemNo}`);
          set.spec_id = spec?.id ?? null;
        }
        return set;
      });

      const create = Effect.fn("DesignRequestRepo.create")(function* (
        input: CreateDesignRequestInput,
      ) {
        const by = yield* actorId;
        const set = yield* columns(input);
        const [row] = yield* sql`
            INSERT INTO design_requests ${sql.insert({ ...set, created_by: by, moved_by: by })}
            RETURNING id
          `.pipe(readIds);
        const saved = yield* get(row!.id).pipe(Effect.orDie);
        yield* notices.tellDesigners(saved, `New: ${wanted(saved)}`);
        return saved;
      }, atomic(sql));

      const update = Effect.fn("DesignRequestRepo.update")(function* ({
        requestNo,
        ...input
      }: UpdateDesignRequestInput) {
        const before = yield* lock(requestNo);
        if (isDesignClosed(before.status)) {
          return yield* invalidState(
            "DesignRequest",
            requestNo,
            `Design request ${requestNo} is ${DESIGN_REQUEST_STATUS_LABELS[
              before.status
            ].toLowerCase()}: open it again to change it`,
          );
        }
        const set = yield* columns(input);
        if (Object.keys(set).length === 0) return before;
        yield* sql`
            UPDATE design_requests SET ${sql.update({ ...set, updated_at: new Date() })}
            WHERE id = ${requestNo}
          `.pipe(Effect.orDie);
        const saved = yield* get(requestNo);
        const changed = new Set(
          (Object.keys(FIELD_WORDS) as Array<keyof Fields>)
            .filter((field) => saved[field] !== before[field])
            .map((field) => FIELD_WORDS[field]),
        );
        if (changed.size > 0) {
          yield* notices.tellDesigners(saved, `Changed: ${[...changed].join(", ")}`);
        }
        return saved;
      }, atomic(sql));

      const move = Effect.fn("DesignRequestRepo.move")(function* ({
        requestNo,
        status,
        note: typed,
        cadNo,
      }: MoveDesignRequestInput) {
        const user = yield* CurrentUser;
        const before = yield* lock(requestNo);
        // Somebody got there first, or the button was pressed twice.
        if (before.status === status) return before;
        const note = typed?.trim() ?? "";
        if (!user.can("designs.edit")) {
          if (isDesignClosed(before.status) || !DESIGNER_MOVES.includes(status)) {
            return yield* invalidState(
              "DesignRequest",
              requestNo,
              "Only R&L Packaging can close a request or open it again",
            );
          }
          if (status === "on_hold" && note === "") {
            return yield* invalid("Say what you need to know");
          }
        }
        yield* sql`
            UPDATE design_requests SET ${sql.update({
              status,
              cad_no: cadNo?.trim() ?? before.cadNo,
              moved_by: yield* actorId,
              moved_at: new Date(),
              updated_at: new Date(),
            })} WHERE id = ${requestNo}
          `.pipe(Effect.orDie);
        // Straight in, not through CommentRepo: the notice below already carries the note.
        if (note !== "") {
          yield* sql`
              INSERT INTO comments (record_kind, record_key, author_id, body)
              VALUES ('designRequest', ${String(requestNo)}, ${user.id}, ${note})
            `.pipe(Effect.orDie);
        }
        const saved = yield* get(requestNo);
        yield* notices.tellAll(
          saved,
          `${DESIGN_REQUEST_STATUS_LABELS[status]}${note === "" ? "" : `: ${note}`}`,
        );
        return saved;
      }, atomic(sql));

      return { create, update, move, list, get };
    }),
  },
) {
  static readonly layer = Layer.effect(DesignRequestRepo, DesignRequestRepo.make).pipe(
    Layer.provide(DesignRequestNotices.layer),
  );
}
