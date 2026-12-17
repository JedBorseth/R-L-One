import { CurrentUser } from "@rl-one/domain";
import type * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/*
 * "My customers", a rep's customers and "Starred only" (`FollowFilters` in the domain,
 * docs/sales.md "Following orders"), the same on every list of orders, jobs and deliveries.
 */

/** The filters of a list, and whose "my customers" and stars they are. */
export interface Followed {
  readonly repCode?: string | undefined;
  readonly myCustomers?: boolean | undefined;
  readonly starredOnly?: boolean | undefined;
  /** The signed-in user (`forViewer`). Without one, "mine" and "starred" list nothing. */
  readonly viewerId?: string | undefined;
}

/** `input` for the signed-in user, for a list that takes `FollowFilters`. */
export const forViewer = <Input extends object, A, E, R>(
  input: Input,
  list: (input: Input & { readonly viewerId: string }) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R | CurrentUser> =>
  CurrentUser.use((user) => list({ ...input, viewerId: user.id }));

/** The numbers of the `kind` records `userId` watches, as a subquery. */
const watched = (sql: SqlClient.SqlClient, userId: string, kind: "salesOrder" | "job") =>
  sql`(SELECT rw.record_key::int FROM record_watches rw
       WHERE rw.user_id = ${userId} AND rw.record_kind = ${kind} AND rw.watching)`;

/** The customers of the rep `userId` is linked to, as a subquery; none when linked to none. */
export const customersOfUser = (sql: SqlClient.SqlClient, userId: string) =>
  sql`(SELECT rc.code FROM customers rc
       JOIN staff_preferences rp ON rp.rep_code = rc.rep_code WHERE rp.user_id = ${userId})`;

/**
 * The conditions `input` puts on a list, whose rows' customer code, sales order number and
 * (for jobs) job number are the SQL expressions in `columns`.
 */
export const followFilters = (
  sql: SqlClient.SqlClient,
  input: Followed,
  columns: { readonly customer: string; readonly order: string; readonly job?: string },
): ReadonlyArray<Statement.Fragment> => {
  const viewer = input.viewerId ?? "";
  const customer = sql.literal(columns.customer);
  const order = sql.literal(columns.order);
  return [
    ...(input.repCode === undefined
      ? []
      : [
          sql`${customer} IN (SELECT rc.code FROM customers rc WHERE rc.rep_code = ${input.repCode})`,
        ]),
    ...(input.myCustomers ? [sql`${customer} IN ${customersOfUser(sql, viewer)}`] : []),
    ...(input.starredOnly
      ? [
          columns.job === undefined
            ? sql`${order} IN ${watched(sql, viewer, "salesOrder")}`
            : sql`(${order} IN ${watched(sql, viewer, "salesOrder")}
                   OR ${sql.literal(columns.job)} IN ${watched(sql, viewer, "job")})`,
        ]
      : []),
  ];
};
