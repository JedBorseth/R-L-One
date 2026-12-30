import {
  type CreateDesignRequestInput,
  CurrentUser,
  DESIGN_REQUEST_STATUS_LABELS,
  DESIGNER_MOVES,
  type DesignRequest,
  DesignRequest as DesignRequestSchema,
  dateText,
  InvalidState,
  isDesignClosed,
  type ListDesignRequestsInput,
  type MoveDesignRequestInput,
  NotFound,
  UnknownReference,
  type UpdateDesignRequestInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { DesignRequestNotices } from "./DesignRequestNotices.ts";

const decodeRequests = Schema.decodeUnknownEffect(Schema.Array(DesignRequestSchema));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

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
export class DesignRequestRepo extends Context.Service<
  DesignRequestRepo,
  {
    readonly create: (
      input: CreateDesignRequestInput,
    ) => Effect.Effect<DesignRequest, UnknownReference | ValidationFailed, CurrentUser>;
    readonly update: (
      input: UpdateDesignRequestInput,
    ) => Effect.Effect<
      DesignRequest,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    readonly move: (
      input: MoveDesignRequestInput,
    ) => Effect.Effect<DesignRequest, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly list: (
      input: ListDesignRequestsInput & PageBounds,
    ) => Effect.Effect<ReadonlyArray<DesignRequest>>;
    readonly get: (requestNo: number) => Effect.Effect<DesignRequest, NotFound>;
  }
>()("rl-one/design-requests/DesignRequestRepo") {
  static readonly layer = Layer.effect(
    DesignRequestRepo,
    Effect.gen(function* () {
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
        const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
        const closed = sql`(r.status IN ('done', 'cancelled'))`;
        const where = [
          sql`true`,
          ...(input.status === undefined
            ? []
            : input.status === "open"
              ? [sql`NOT ${closed}`]
              : [sql`r.status = ${input.status}`]),
          ...(search === ""
            ? []
            : [
                sql`(r.id::text = ${search} OR r.title ILIKE ${like} OR r.details ILIKE ${like}
                     OR coalesce(c.name, r.company) ILIKE ${like} OR s.item_no ILIKE ${like}
                     OR r.cad_no ILIKE ${like})`,
              ]),
        ];
        return yield* sql`
          ${select} WHERE ${sql.and(where)}
          ORDER BY ${closed}, CASE WHEN ${closed} THEN r.moved_at END DESC, r.rush DESC,
                   r.due_on ASC NULLS LAST, r.id
          LIMIT ${input.limit ?? 100} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeRequests), Effect.orDie);
      });

      const get = Effect.fn("DesignRequestRepo.get")(function* (requestNo: number) {
        const [found] = yield* sql`${select} WHERE r.id = ${requestNo}`.pipe(
          Effect.flatMap(decodeRequests),
          Effect.orDie,
        );
        if (!found) return yield* new NotFound({ entity: "DesignRequest", key: String(requestNo) });
        return found;
      });

      /** The request as it stands, locked until the transaction ends. */
      const lock = (requestNo: number) =>
        sql`SELECT id FROM design_requests WHERE id = ${requestNo} FOR UPDATE`.pipe(
          Effect.orDie,
          Effect.andThen(get(requestNo)),
        );

      /** The columns `input` sets. Refuses an unknown customer or item, and a blank title. */
      const columns = Effect.fnUntraced(function* (input: Fields) {
        const set: Record<string, string | number | boolean | null> = {};
        if (input.title !== undefined) {
          set.title = input.title.trim();
          if (set.title === "") {
            return yield* new ValidationFailed({ message: "Say what to draw" });
          }
        }
        if (input.customerCode !== undefined) {
          const code = input.customerCode;
          if (code !== null) {
            const known = yield* sql`SELECT 1 FROM customers WHERE code = ${code}`.pipe(
              Effect.orDie,
            );
            if (known.length === 0) {
              return yield* new UnknownReference({ field: "customerCode", value: code });
            }
            // The account names it from here on.
            set.company = "";
          }
          set.customer_code = code;
        }
        if (input.company !== undefined && !input.customerCode) set.company = input.company.trim();
        if (input.itemNo !== undefined) {
          const itemNo = input.itemNo?.trim().toUpperCase() ?? "";
          if (itemNo === "") set.spec_id = null;
          else {
            const [spec] = yield* sql`SELECT id FROM specs WHERE item_no = ${itemNo}`.pipe(
              Effect.flatMap(decodeIds),
              Effect.orDie,
            );
            if (!spec) {
              return yield* new ValidationFailed({ message: `There is no item ${itemNo}` });
            }
            set.spec_id = spec.id;
          }
        }
        const text = {
          details: input.details,
          style: input.style,
          inside_size: input.insideSize,
          board: input.board,
          closure: input.closure,
          sheet_size: input.sheetSize,
          print: input.print,
          cad_no: input.cadNo,
        };
        for (const [column, value] of Object.entries(text)) {
          if (value !== undefined) set[column] = value.trim();
        }
        if (input.sampleNeeded !== undefined) set.sample_needed = input.sampleNeeded;
        if (input.rush !== undefined) set.rush = input.rush;
        if (input.dueOn !== undefined) set.due_on = input.dueOn;
        return set;
      });

      const create = Effect.fn("DesignRequestRepo.create")(
        function* (input: CreateDesignRequestInput) {
          const by = yield* actorId;
          const set = yield* columns(input);
          const [row] = yield* sql`
            INSERT INTO design_requests ${sql.insert({ ...set, created_by: by, moved_by: by })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const saved = yield* get(row!.id).pipe(Effect.orDie);
          yield* notices.tellDesigners(saved, `New: ${wanted(saved)}`);
          return saved;
        },
        (effect) => effect.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      );

      const update = Effect.fn("DesignRequestRepo.update")(
        function* ({ requestNo, ...input }: UpdateDesignRequestInput) {
          const before = yield* lock(requestNo);
          if (isDesignClosed(before.status)) {
            return yield* new InvalidState({
              entity: "DesignRequest",
              key: String(requestNo),
              message: `Design request ${requestNo} is ${DESIGN_REQUEST_STATUS_LABELS[
                before.status
              ].toLowerCase()}: open it again to change it`,
            });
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
        },
        (effect) => effect.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      );

      const move = Effect.fn("DesignRequestRepo.move")(
        function* ({ requestNo, status, note: typed, cadNo }: MoveDesignRequestInput) {
          const user = yield* CurrentUser;
          const before = yield* lock(requestNo);
          // Somebody got there first, or the button was pressed twice.
          if (before.status === status) return before;
          const note = typed?.trim() ?? "";
          if (!user.can("designs.edit")) {
            if (isDesignClosed(before.status) || !DESIGNER_MOVES.includes(status)) {
              return yield* new InvalidState({
                entity: "DesignRequest",
                key: String(requestNo),
                message: "Only R&L Packaging can close a request or open it again",
              });
            }
            if (status === "on_hold" && note === "") {
              return yield* new ValidationFailed({ message: "Say what you need to know" });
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
        },
        (effect) => effect.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      );

      return { create, update, move, list, get };
    }),
  ).pipe(Layer.provide(DesignRequestNotices.layer));
}
