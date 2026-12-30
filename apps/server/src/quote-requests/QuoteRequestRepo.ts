import {
  type CreateQuoteRequestInput,
  CurrentUser,
  dateText,
  InvalidState,
  type ListQuoteRequestsInput,
  NotFound,
  permissionsFor,
  type QuoteRequest,
  QuoteRequest as QuoteRequestSchema,
  ROLES,
  type Role,
  UnknownReference,
  type UpdateQuoteRequestInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { excerptOf, NotificationRepo } from "../notifications/NotificationRepo.ts";
import { actorId } from "../shared/Actor.ts";
import type { PageBounds } from "../shared/Paging.ts";

const decodeRequests = Schema.decodeUnknownEffect(Schema.Array(QuoteRequestSchema));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeOwners = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ customerCode: Schema.String })),
);
const AssigneeRow = Schema.Struct({ userId: Schema.String, roles: Schema.Array(Schema.String) });
const decodeAssignees = Schema.decodeUnknownEffect(Schema.Array(AssigneeRow));

const isRole = (role: string): role is Role => (ROLES as ReadonlyArray<string>).includes(role);

/** Where a request stands, from its quotes (domain QuoteRequest.ts). */
const STATUS = `(CASE
  WHEN r.closed_at IS NOT NULL THEN 'closed'
  WHEN NOT EXISTS (SELECT 1 FROM quotes q WHERE q.quote_request_id = r.id) THEN 'new'
  WHEN EXISTS (SELECT 1 FROM quotes q WHERE q.quote_request_id = r.id AND q.status = 'draft')
    THEN 'quoting'
  ELSE 'quoted' END)`;

/** Who a request is from, once a change is applied. */
interface Party {
  readonly customerCode: string | null;
  readonly company: string;
  readonly contactId: number | null;
}

/**
 * Quote requests (domain QuoteRequest.ts): what somebody asked us to price, who has it and by
 * when. Quotes point at the request they answer (`QuoteRepo.create`), and its status follows
 * from them.
 */
export class QuoteRequestRepo extends Context.Service<
  QuoteRequestRepo,
  {
    readonly create: (
      input: CreateQuoteRequestInput,
    ) => Effect.Effect<QuoteRequest, UnknownReference | ValidationFailed, CurrentUser>;
    readonly update: (
      input: UpdateQuoteRequestInput,
    ) => Effect.Effect<
      QuoteRequest,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    readonly list: (
      input: ListQuoteRequestsInput & PageBounds,
    ) => Effect.Effect<ReadonlyArray<QuoteRequest>>;
    readonly get: (requestNo: number) => Effect.Effect<QuoteRequest, NotFound>;
  }
>()("rl-one/quote-requests/QuoteRequestRepo") {
  static readonly layer = Layer.effect(
    QuoteRequestRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notifications = yield* NotificationRepo;
      const STATUS_SQL = sql.literal(STATUS);

      const select = sql`
        SELECT r.id AS "requestNo", ${STATUS_SQL} AS status, r.customer_code AS "customerCode",
               coalesce(c.name, r.company) AS company, r.contact_id AS "contactId",
               r.contact_name AS "contactName", r.contact_email AS "contactEmail",
               r.contact_phone AS "contactPhone", r.title, r.details, r.due_on::text AS "dueOn",
               r.assigned_to AS "assignedTo",
               (SELECT u.name FROM auth_user u WHERE lower(u.email) = r.assigned_to LIMIT 1)
                 AS "assignedToName",
               r.closed_at AS "closedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.closed_by) AS "closedByName",
               r.close_note AS "closeNote", r.created_at AS "createdAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.created_by) AS "createdByName",
               coalesce((SELECT json_agg(json_build_object(
                          'quoteNo', q.quote_no, 'reference', q.reference, 'status', q.status)
                          ORDER BY q.id)
                         FROM quotes q WHERE q.quote_request_id = r.id), '[]'::json) AS quotes,
               (SELECT count(*)::int FROM attachments a WHERE a.quote_request_id = r.id) AS files
        FROM quote_requests r
        LEFT JOIN customers c ON c.code = r.customer_code
      `;
      const decode = (rows: ReadonlyArray<unknown>) =>
        decodeRequests(
          rows.map((row) => {
            const r = row as Record<string, unknown>;
            return typeof r.quotes === "string" ? { ...r, quotes: JSON.parse(r.quotes) } : r;
          }),
        ).pipe(Effect.orDie);

      const list = Effect.fn("QuoteRequestRepo.list")(function* (
        input: ListQuoteRequestsInput & PageBounds,
      ) {
        const search = input.search?.trim() ?? "";
        const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
        const where = [
          sql`true`,
          ...(input.status === undefined
            ? []
            : input.status === "open"
              ? [sql`${STATUS_SQL} IN ('new', 'quoting')`]
              : [sql`${STATUS_SQL} = ${input.status}`]),
          ...(input.customerCode ? [sql`r.customer_code = ${input.customerCode}`] : []),
          ...(input.assignedTo ? [sql`r.assigned_to = ${input.assignedTo.toLowerCase()}`] : []),
          ...(input.unassigned ? [sql`r.assigned_to IS NULL`] : []),
          ...(search === ""
            ? []
            : [
                sql`(r.id::text = ${search} OR r.title ILIKE ${like} OR r.details ILIKE ${like}
                     OR coalesce(c.name, r.company) ILIKE ${like} OR r.customer_code ILIKE ${like}
                     OR r.contact_name ILIKE ${like})`,
              ]),
        ];
        const rows = yield* sql`
          ${select} WHERE ${sql.and(where)}
          ORDER BY (r.closed_at IS NOT NULL), r.closed_at DESC, r.due_on ASC NULLS LAST, r.id
          LIMIT ${input.limit ?? 100} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.orDie);
        return yield* decode(rows);
      });

      const get = Effect.fn("QuoteRequestRepo.get")(function* (requestNo: number) {
        const rows = yield* sql`${select} WHERE r.id = ${requestNo}`.pipe(Effect.orDie);
        const [found] = yield* decode(rows);
        if (!found) return yield* new NotFound({ entity: "QuoteRequest", key: String(requestNo) });
        return found;
      });

      /** Refuses a request from nobody, an unknown customer, or another customer's contact. */
      const checkParty = Effect.fn("QuoteRequestRepo.checkParty")(function* (party: Party) {
        const { customerCode, company, contactId } = party;
        if (customerCode === null && company === "") {
          return yield* new ValidationFailed({
            message: "Say who is asking: a customer or a company",
          });
        }
        if (customerCode !== null) {
          const known = yield* sql`SELECT 1 FROM customers WHERE code = ${customerCode}`.pipe(
            Effect.orDie,
          );
          if (known.length === 0) {
            return yield* new UnknownReference({ field: "customerCode", value: customerCode });
          }
        }
        if (contactId === null) return;
        const [owner] = yield* sql`
          SELECT customer_code AS "customerCode" FROM contacts WHERE id = ${contactId}
        `.pipe(Effect.flatMap(decodeOwners), Effect.orDie);
        if (!owner) {
          return yield* new UnknownReference({ field: "contactId", value: String(contactId) });
        }
        if (owner.customerCode !== customerCode) {
          return yield* new ValidationFailed({ message: "That contact is another customer's" });
        }
      });

      /** Tells whoever has it now, unless they gave it to themselves or can't open it. */
      const tellAssignee = Effect.fn("QuoteRequestRepo.tellAssignee")(function* (
        request: QuoteRequest,
      ) {
        const user = yield* CurrentUser;
        const { assignedTo } = request;
        if (assignedTo === null || assignedTo === user.email.trim().toLowerCase()) return;
        const found = yield* sql`
          SELECT u.id AS "userId",
                 ARRAY(SELECT s.role FROM staff_roles s WHERE s.user_id = u.id) AS roles
          FROM auth_user u
          WHERE lower(u.email) = ${assignedTo}
            AND NOT EXISTS (SELECT 1 FROM staff_disabled d WHERE d.user_id = u.id)
        `.pipe(Effect.flatMap(decodeAssignees), Effect.orDie);
        yield* notifications.notify(
          found
            .filter((a) => permissionsFor(a.roles.filter(isRole)).includes("sales.view"))
            .map((a) => ({
              userId: a.userId,
              kind: "assigned" as const,
              actorId: user.id,
              actorName: user.name || user.email,
              recordKind: "quoteRequest" as const,
              recordKey: String(request.requestNo),
              recordLabel: `Quote request ${request.requestNo} · ${request.company}`,
              path: `/quote-requests/${request.requestNo}`,
              commentId: null,
              excerpt: excerptOf(
                `${request.title}${request.dueOn === null ? "" : `, due ${dateText(request.dueOn)}`}`,
              ),
            })),
        );
      });

      const create = Effect.fn("QuoteRequestRepo.create")(
        function* (input: CreateQuoteRequestInput) {
          const title = input.title.trim();
          if (title === "") return yield* new ValidationFailed({ message: "Say what is wanted" });
          const party: Party = {
            customerCode: input.customerCode ?? null,
            company: input.company?.trim() ?? "",
            contactId: input.contactId ?? null,
          };
          yield* checkParty(party);
          const [row] = yield* sql`
            INSERT INTO quote_requests ${sql.insert({
              customer_code: party.customerCode,
              company: party.customerCode === null ? party.company : "",
              contact_id: party.contactId,
              contact_name: input.contactName?.trim() ?? "",
              contact_email: input.contactEmail?.trim() ?? "",
              contact_phone: input.contactPhone?.trim() ?? "",
              title,
              details: input.details?.trim() ?? "",
              due_on: input.dueOn ?? null,
              assigned_to: input.assignedTo?.toLowerCase() ?? null,
              created_by: yield* actorId,
            })} RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const saved = yield* get(row!.id).pipe(Effect.orDie);
          yield* tellAssignee(saved);
          return saved;
        },
        (effect) => effect.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      );

      const update = Effect.fn("QuoteRequestRepo.update")(
        function* (input: UpdateQuoteRequestInput) {
          const { requestNo } = input;
          yield* sql`SELECT id FROM quote_requests WHERE id = ${requestNo} FOR UPDATE`.pipe(
            Effect.orDie,
          );
          const before = yield* get(requestNo);
          const { requestNo: _, closed, closeNote, ...changes } = input;
          const isClosed = before.closedAt !== null;
          if (isClosed && closed !== false && Object.keys(changes).length > 0) {
            return yield* new InvalidState({
              entity: "QuoteRequest",
              key: String(requestNo),
              message: `Quote request ${requestNo} is closed: open it again to change it`,
            });
          }
          if (input.title !== undefined && input.title.trim() === "") {
            return yield* new ValidationFailed({ message: "Say what is wanted" });
          }
          const customerCode =
            input.customerCode === undefined ? before.customerCode : input.customerCode;
          const party: Party = {
            customerCode,
            company:
              input.company?.trim() ??
              (customerCode === null && before.customerCode === null ? before.company : ""),
            // A contact is one customer's: changing the customer drops it.
            contactId:
              input.contactId !== undefined
                ? input.contactId
                : customerCode === before.customerCode
                  ? before.contactId
                  : null,
          };
          yield* checkParty(party);
          const by = yield* actorId;
          yield* sql`
            UPDATE quote_requests SET ${sql.update({
              customer_code: party.customerCode,
              company: party.customerCode === null ? party.company : "",
              contact_id: party.contactId,
              contact_name: input.contactName?.trim() ?? before.contactName,
              contact_email: input.contactEmail?.trim() ?? before.contactEmail,
              contact_phone: input.contactPhone?.trim() ?? before.contactPhone,
              title: input.title?.trim() ?? before.title,
              details: input.details?.trim() ?? before.details,
              due_on: input.dueOn === undefined ? before.dueOn : input.dueOn,
              assigned_to:
                input.assignedTo === undefined
                  ? before.assignedTo
                  : (input.assignedTo?.toLowerCase() ?? null),
              close_note: closeNote?.trim() ?? (closed === false ? "" : before.closeNote),
              updated_at: new Date(),
              ...(closed === undefined || closed === isClosed
                ? {}
                : closed
                  ? { closed_at: new Date(), closed_by: by }
                  : { closed_at: null, closed_by: null }),
            })} WHERE id = ${requestNo}
          `.pipe(Effect.orDie);
          const saved = yield* get(requestNo);
          if (saved.assignedTo !== before.assignedTo) yield* tellAssignee(saved);
          return saved;
        },
        (effect) => effect.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      );

      return { create, update, list, get };
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}

const RequestForQuote = Schema.Struct({
  customerCode: Schema.NullOr(Schema.String),
  company: Schema.String,
  contactId: Schema.NullOr(Schema.Int),
  contactName: Schema.String,
  contactEmail: Schema.String,
  contactPhone: Schema.String,
  title: Schema.String,
  details: Schema.String,
  closed: Schema.Boolean,
});
const decodeForQuote = Schema.decodeUnknownEffect(Schema.Array(RequestForQuote));

/**
 * The request a new quote answers, locked so it can't be closed meanwhile, with the internal
 * notes the quote starts with: what was asked for, and who asked when they are not on file.
 */
export const requestForQuote = Effect.fn("requestForQuote")(function* (requestNo: number) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`
    SELECT customer_code AS "customerCode", company, contact_id AS "contactId",
           contact_name AS "contactName", contact_email AS "contactEmail",
           contact_phone AS "contactPhone", title, details, closed_at IS NOT NULL AS closed
    FROM quote_requests WHERE id = ${requestNo} FOR UPDATE
  `.pipe(Effect.flatMap(decodeForQuote), Effect.orDie);
  if (!row) return yield* new UnknownReference({ field: "requestNo", value: String(requestNo) });
  if (row.closed) {
    return yield* new ValidationFailed({
      message: `Quote request ${requestNo} is closed: open it again to quote it`,
    });
  }
  const from =
    row.contactId !== null
      ? ""
      : [row.company, row.contactName, row.contactEmail, row.contactPhone]
          .filter((part) => part !== "")
          .join(", ");
  return {
    customerCode: row.customerCode,
    contactId: row.contactId,
    title: row.title,
    internalNotes: [from === "" ? "" : `Asked for by ${from}`, row.details]
      .filter((part) => part !== "")
      .join("\n\n"),
  };
});
