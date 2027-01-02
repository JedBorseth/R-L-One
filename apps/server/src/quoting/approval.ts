import type { ApprovalStatus, QuoteStatus, QuotingSettingsValue } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { activeWith, staffWhere } from "../notifications/recipients.ts";
import { settingsFrom } from "./QuotingSetupRepo.ts";

export interface ApprovalRules extends Readonly<QuotingSettingsValue["approval"]> {
  /**
   * None of the named approvers can approve: anyone holding `quotes.approve` then may, so no quote
   * waits for somebody who can't answer.
   */
  readonly anyoneMayApprove: boolean;
}

export const approvalRules = (
  settings: QuotingSettingsValue,
  approverAble: boolean,
): ApprovalRules => ({
  ...settings.approval,
  approvers: settings.approval.approvers.map((e) => e.trim().toLowerCase()),
  anyoneMayApprove: settings.approval.approvers.length > 0 && !approverAble,
});

export const isApprover = (rules: ApprovalRules, email: string | null | undefined) =>
  !!email && rules.approvers.includes(email.trim().toLowerCase());

/** docs/departures.md, "Fixed roles, not security groups". */
export const actsAsApprover = (
  rules: ApprovalRules,
  user: { readonly email: string; readonly can: (permission: "quotes.approve") => boolean },
) => (isApprover(rules, user.email) || rules.anyoneMayApprove) && user.can("quotes.approve");

export const approversUnder = (sql: SqlClient.SqlClient, rules: ApprovalRules) =>
  staffWhere(
    sql,
    sql`${sql.literal(activeWith("quotes.approve"))}
        AND ${
          rules.anyoneMayApprove || rules.approvers.length === 0
            ? sql`true`
            : sql`lower(btrim(u.email)) IN ${sql.in(rules.approvers)}`
        }`,
  );

export const approvalOn = (rules: ApprovalRules) =>
  rules.required === "all" && rules.approvers.length > 0;

export interface QuoteWorth {
  readonly topTotal: number;
  readonly lowestMargin: number | null;
  /** A break's cost leaves its board out, so its margin is not known. */
  readonly costMissing?: boolean;
}

export const worthOf = (
  breaks: ReadonlyArray<{ readonly total: number; readonly marginPct: number }>,
): QuoteWorth => {
  const priced = breaks.filter((b) => b.total > 0);
  return {
    topTotal: Math.max(0, ...priced.map((b) => b.total)),
    lowestMargin: priced.length === 0 ? null : Math.min(...priced.map((b) => b.marginPct)),
  };
};

/** docs/departures.md, "A quote under the minimum margin". */
export const approvalApplies = (
  rules: ApprovalRules,
  pricedByEmail: string | null,
  { topTotal, lowestMargin, costMissing }: QuoteWorth,
) =>
  approvalOn(rules) &&
  !isApprover(rules, pricedByEmail) &&
  !(
    rules.autoApproveUnder > 0 &&
    costMissing !== true &&
    topTotal > 0 &&
    topTotal < rules.autoApproveUnder &&
    !(rules.minMarginPct > 0 && lowestMargin !== null && lowestMargin < rules.minMarginPct)
  );

/**
 * Asking lasts until the quote is approved or withdrawn (back to `none`), so one sent back or
 * rejected is still held.
 */
export const needsApproval = (
  rules: ApprovalRules,
  q: {
    readonly status: QuoteStatus;
    readonly approvalStatus: ApprovalStatus;
    readonly approvalAsked: boolean;
    readonly pricedByEmail: string | null;
  } & QuoteWorth,
) =>
  (q.status === "draft" || q.status === "sent") &&
  q.approvalStatus !== "approved" &&
  ((approvalOn(rules) && q.approvalAsked && q.approvalStatus !== "none") ||
    approvalApplies(rules, q.pricedByEmail, q));

export const topTotalSql = (sql: SqlClient.SqlClient) =>
  sql`(SELECT coalesce(max(qb.total), 0) FROM quote_breaks qb WHERE qb.quote_id = q.id)`;

/**
 * `needsApproval` in SQL: `pu` is whoever priced quote `q` (an `auth_user` joined on
 * `coalesce(q.priced_by, q.created_by)`).
 */
export const needsApprovalSql = (sql: SqlClient.SqlClient, rules: ApprovalRules) =>
  !approvalOn(rules)
    ? sql`false`
    : sql`(q.status IN ('draft', 'sent') AND q.approval_status <> 'approved'
           AND ((q.approval_asked AND q.approval_status <> 'none')
             OR (NOT coalesce(lower(btrim(pu.email)) IN ${sql.in(rules.approvers)}, false)
                 ${
                   rules.autoApproveUnder > 0
                     ? sql`AND NOT (NOT q.cost_missing AND ${topTotalSql(sql)} > 0
                                    AND ${topTotalSql(sql)} < ${rules.autoApproveUnder}::numeric
                                    ${
                                      rules.minMarginPct > 0
                                        ? sql`AND NOT EXISTS (
                                            SELECT 1 FROM quote_breaks qb
                                            WHERE qb.quote_id = q.id AND qb.total > 0
                                              AND qb.margin_pct < ${rules.minMarginPct}::numeric)`
                                        : sql``
                                    })`
                     : sql``
                 })))`;

/** Today's rules as columns of any statement, for `rulesFrom`. Code, never input. */
export const RULES_COLUMNS = `
  (SELECT value FROM quoting_settings WHERE id = 1) AS "settingsValue",
  EXISTS (
    SELECT 1 FROM quoting_settings qs
    CROSS JOIN LATERAL jsonb_array_elements_text(qs.value -> 'approval' -> 'approvers') a (email)
    JOIN auth_user u ON lower(btrim(u.email)) = lower(btrim(a.email))
    WHERE qs.id = 1 AND ${activeWith("quotes.approve")}) AS "approverAble"`;

export const rulesFrom = (row: {
  readonly settingsValue?: unknown;
  readonly approverAble?: unknown;
}) =>
  Effect.map(settingsFrom(row.settingsValue), (settings) =>
    approvalRules(settings, row.approverAble === true),
  );

export const readApprovalRules = (sql: SqlClient.SqlClient) =>
  sql`SELECT ${sql.literal(RULES_COLUMNS)}`.pipe(
    Effect.orDie,
    Effect.flatMap(([row]) => rulesFrom(row!)),
  );
