import {
  type CreateQuoteRequestInput,
  cleanIntake,
  type ItemOrdering,
  intakeLines,
  type ListQuoteRequestsInput,
  NO_ORDERING,
  QuoteIntake,
  QuoteRequest,
  UnknownReference,
  type UpdateQuoteRequestInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern } from "../customers/sqlHelpers.ts";
import { actorId } from "../shared/Actor.ts";
import type { PageBounds } from "../shared/Paging.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { given, oneOr, requireAccount } from "../shared/sqlParts.ts";
import { QUOTE_REQUEST_STATUS, QuoteRequestNotices } from "./QuoteRequestNotices.ts";

const readRequests = rowsAs(QuoteRequest);
const readIds = rowsOf({ id: Schema.Int });
const readOwners = rowsOf({ customerCode: Schema.String });

/** What a new request starts from. */
const BLANK = {
  customerCode: null,
  company: "",
  contactId: null,
  contactName: "",
  contactEmail: "",
  contactPhone: "",
  title: "",
  details: "",
  intake: {},
  dueOn: null,
  assignedTo: null,
};

/**
 * Quote requests (domain QuoteRequest.ts): what somebody asked us to price, who has it and by
 * when. Quotes point at the request they answer (`QuoteRepo.create`), and its status follows
 * from them.
 */
export class QuoteRequestRepo extends Context.Service<QuoteRequestRepo>()(
  "rl-one/quote-requests/QuoteRequestRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const notices = yield* QuoteRequestNotices;
      const STATUS_SQL = sql.literal(QUOTE_REQUEST_STATUS);

      const select = sql`
        SELECT r.id AS "requestNo", ${STATUS_SQL} AS status, r.customer_code AS "customerCode",
               coalesce(c.name, r.company) AS company, r.contact_id AS "contactId",
               coalesce(nullif(concat_ws(' ', nullif(k.forename, ''), k.surname), ''), r.contact_name)
                 AS "contactName",
               coalesce(k.email, r.contact_email) AS "contactEmail",
               coalesce(nullif(k.phone, ''), k.mobile, r.contact_phone) AS "contactPhone", r.title, r.details, r.intake, r.due_on::text AS "dueOn",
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
        LEFT JOIN contacts k ON k.id = r.contact_id
      `;
      const list = Effect.fn("QuoteRequestRepo.list")(function* (
        input: ListQuoteRequestsInput & PageBounds,
      ) {
        const search = input.search?.trim() ?? "";
        const like = containsPattern(search);
        const where = given(
          sql`true`,
          input.status &&
            (input.status === "open"
              ? sql`${STATUS_SQL} IN ('new', 'quoting')`
              : sql`${STATUS_SQL} = ${input.status}`),
          input.customerCode && sql`r.customer_code = ${input.customerCode}`,
          input.assignedTo && sql`r.assigned_to = ${input.assignedTo.toLowerCase()}`,
          input.unassigned && sql`r.assigned_to IS NULL`,
          input.dueBefore && sql`r.due_on < ${input.dueBefore}::date`,
          search &&
            sql`(r.id::text = ${search} OR r.title ILIKE ${like} OR r.details ILIKE ${like}
                 OR coalesce(c.name, r.company) ILIKE ${like} OR r.customer_code ILIKE ${like}
                 OR r.contact_name ILIKE ${like}
                 OR concat_ws(' ', k.forename, k.surname) ILIKE ${like})`,
        );
        return yield* sql`
          ${select} WHERE ${sql.and(where)}
          ORDER BY (r.closed_at IS NOT NULL), r.closed_at DESC, r.due_on ASC NULLS LAST, r.id
          LIMIT ${input.limit ?? 100} OFFSET ${input.offset ?? 0}
        `.pipe(readRequests);
      });

      const get = Effect.fn("QuoteRequestRepo.get")(function* (requestNo: number) {
        return yield* sql`${select} WHERE r.id = ${requestNo}`.pipe(
          readRequests,
          oneOr(notFound("QuoteRequest", requestNo)),
        );
      });

      /**
       * The columns of a request `before` once `input` is applied. Refuses one that asks for
       * nothing, or is from nobody, an unknown customer, or another customer's contact.
       */
      const columnsFrom = Effect.fn("QuoteRequestRepo.columnsFrom")(function* (
        input: Partial<CreateQuoteRequestInput> | UpdateQuoteRequestInput,
        before: QuoteRequest | typeof BLANK,
      ) {
        const title = input.title?.trim() ?? before.title;
        if (title === "") return yield* invalid("Say what is wanted");
        const customerCode =
          input.customerCode === undefined ? before.customerCode : input.customerCode;
        const company =
          input.company?.trim() ??
          (customerCode === null && before.customerCode === null ? before.company : "");
        // A contact is one customer's: changing the customer drops it.
        const contactId =
          input.contactId !== undefined
            ? input.contactId
            : customerCode === before.customerCode
              ? before.contactId
              : null;
        if (customerCode === null && company === "") {
          return yield* invalid("Say who is asking: a customer or a company");
        }
        yield* requireAccount(sql, "customerCode", customerCode);
        if (contactId !== null) {
          const owner = yield* sql`
            SELECT customer_code AS "customerCode" FROM contacts WHERE id = ${contactId}
          `.pipe(
            readOwners,
            oneOr(new UnknownReference({ field: "contactId", value: String(contactId) })),
          );
          if (owner.customerCode !== customerCode) {
            return yield* invalid("That contact is another customer's");
          }
        }
        const { dueOn, assignedTo } = input;
        return {
          customer_code: customerCode,
          company: customerCode === null ? company : "",
          contact_id: contactId,
          contact_name: input.contactName?.trim() ?? before.contactName,
          contact_email: input.contactEmail?.trim() ?? before.contactEmail,
          contact_phone: input.contactPhone?.trim() ?? before.contactPhone,
          title,
          details: input.details?.trim() ?? before.details,
          intake: JSON.stringify(cleanIntake(input.intake ?? before.intake)),
          due_on: dueOn === undefined ? before.dueOn : dueOn,
          assigned_to:
            assignedTo === undefined ? before.assignedTo : (assignedTo?.toLowerCase() ?? null),
        };
      });

      const create = Effect.fn("QuoteRequestRepo.create")(function* (
        input: CreateQuoteRequestInput,
      ) {
        const columns = { ...(yield* columnsFrom(input, BLANK)), created_by: yield* actorId };
        const [row] = yield* sql`
            INSERT INTO quote_requests ${sql.insert(columns)} RETURNING id
          `.pipe(readIds);
        const saved = yield* get(row!.id).pipe(Effect.orDie);
        yield* notices.waiting(saved);
        return saved;
      }, atomic(sql));

      const update = Effect.fn("QuoteRequestRepo.update")(function* (
        input: UpdateQuoteRequestInput,
      ) {
        const { requestNo } = input;
        yield* sql`SELECT id FROM quote_requests WHERE id = ${requestNo} FOR UPDATE`.pipe(
          Effect.orDie,
        );
        const before = yield* get(requestNo);
        const { requestNo: _, closed, closeNote, ...changes } = input;
        const isClosed = before.closedAt !== null;
        if (isClosed && closed !== false && Object.keys(changes).length > 0) {
          return yield* invalidState(
            "QuoteRequest",
            requestNo,
            `Quote request ${requestNo} is closed: open it again to change it`,
          );
        }
        yield* sql`
            UPDATE quote_requests SET ${sql.update({
              ...(yield* columnsFrom(input, before)),
              close_note: closeNote?.trim() ?? (closed === false ? "" : before.closeNote),
              updated_at: new Date(),
              ...(closed !== undefined &&
                closed !== isClosed && {
                  closed_at: closed ? new Date() : null,
                  closed_by: closed ? yield* actorId : null,
                }),
            })} WHERE id = ${requestNo}
          `.pipe(Effect.orDie);
        const saved = yield* get(requestNo);
        if (!isClosed && closed === true) yield* notices.closed(saved);
        else if (
          saved.assignedTo !== before.assignedTo &&
          (saved.status === "new" || saved.status === "quoting")
        ) {
          yield* notices.waiting(saved);
        }
        return saved;
      }, atomic(sql));

      return { create, update, list, get };
    }),
  },
) {
  static readonly layer = Layer.effect(QuoteRequestRepo, QuoteRequestRepo.make).pipe(
    Layer.provide(QuoteRequestNotices.layer),
  );
}

const readForQuote = rowsOf({
  customerCode: Schema.NullOr(Schema.String),
  company: Schema.String,
  contactId: Schema.NullOr(Schema.Int),
  contactName: Schema.String,
  contactEmail: Schema.String,
  contactPhone: Schema.String,
  title: Schema.String,
  details: Schema.String,
  intake: QuoteIntake,
  closed: Schema.Boolean,
});

/**
 * The request a new quote answers, locked so it can't be closed meanwhile, with the internal
 * notes the quote starts with: what was asked for, and who asked when they are not on file.
 */
export const requestForQuote = Effect.fn("requestForQuote")(function* (requestNo: number) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`
    SELECT customer_code AS "customerCode", company, contact_id AS "contactId",
           contact_name AS "contactName", contact_email AS "contactEmail",
           contact_phone AS "contactPhone", title, details, intake, closed_at IS NOT NULL AS closed
    FROM quote_requests WHERE id = ${requestNo} FOR UPDATE
  `.pipe(readForQuote);
  if (!row) return yield* new UnknownReference({ field: "requestNo", value: String(requestNo) });
  if (row.closed) {
    return yield* invalid(`Quote request ${requestNo} is closed: open it again to quote it`);
  }
  const from =
    row.contactId !== null
      ? ""
      : [row.company, row.contactName, row.contactEmail, row.contactPhone]
          .filter((part) => part !== "")
          .join(", ");
  const asked = intakeLines(row.intake).map(({ label, text }) => `${label}: ${text}`);
  const ordering: ItemOrdering = {
    ...NO_ORDERING,
    reorderFrequency: row.intake.repeat === "one_time" ? "One time" : "",
  };
  return {
    customerCode: row.customerCode,
    contactId: row.contactId,
    title: row.title,
    intake: row.intake,
    ordering,
    internalNotes: [from === "" ? "" : `Asked for by ${from}`, asked.join("\n"), row.details]
      .filter((part) => part !== "")
      .join("\n\n"),
  };
});
