import type { ApprovalStatus, QuoteStatus, QuotingSettingsValue } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { activeWith, staffWhere } from "../notifications/recipients.ts";
import { settingsFrom } from "./QuotingSetupRepo.ts";

/*
 * Which quotes need approval, and who may give it (docs/quoting.md, "Approval").
 */

/** The approval settings as the rules read them: approvers lower-cased. */
export interface ApprovalRules {
  readonly required: "all" | "off";
  readonly approvers: ReadonlyArray<string>;
  readonly autoApproveUnder: number;
  /** A quote with a margin under this needs approval whatever it is worth; 0 = no minimum. */
  readonly minMarginPct: number;
  /**
   * Approvers are named but none of them can approve (their roles lack `quotes.approve`, their
   * account is disabled, or they never signed in): anyone holding `quotes.approve` then may, so
   * no quote waits for somebody who can't answer.
   */
  readonly anyoneMayApprove: boolean;
}

export const approvalRules = (
  settings: QuotingSettingsValue,
  /** Whether one of the named approvers can approve (`APPROVER_ABLE`). */
  approverAble: boolean,
): ApprovalRules => ({
  required: settings.approval.required,
  approvers: settings.approval.approvers.map((e) => e.trim().toLowerCase()),
  autoApproveUnder: settings.approval.autoApproveUnder,
  minMarginPct: settings.approval.minMarginPct,
  anyoneMayApprove: settings.approval.approvers.length > 0 && !approverAble,
});

export const isApprover = (rules: ApprovalRules, email: string | null | undefined) =>
  !!email && rules.approvers.includes(email.trim().toLowerCase());

/**
 * Whether the signed-in user acts as an approver: named in the quoting settings and holding
 * `quotes.approve` (docs/departures.md, "Fixed roles, not security groups"). A named
 * approver whose roles lack the permission is treated as anyone else; when that is all of
 * them, holding the permission is enough (`anyoneMayApprove`).
 */
export const actsAsApprover = (
  rules: ApprovalRules,
  user: { readonly email: string; readonly can: (permission: "quotes.approve") => boolean },
) => (isApprover(rules, user.email) || rules.anyoneMayApprove) && user.can("quotes.approve");

/**
 * Everyone who can approve a quote under `rules`: the named approvers, or everybody holding
 * `quotes.approve` when nobody is named or none of those named can.
 */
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

/** Whether quotes go through approval at all: it is required, and at least one approver is named. */
export const approvalOn = (rules: ApprovalRules) =>
  rules.required === "all" && rules.approvers.length > 0;

/** What a quote's breaks say to the rules. */
export interface QuoteWorth {
  /** The largest break total; 0 with no prices. */
  readonly topTotal: number;
  /** The lowest margin of its priced breaks; null with none. */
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

/**
 * Whether the rules send a quote to an approver: approval is on, whoever priced it
 * (`pricedByEmail`) is not an approver, and it is not one that approves itself: largest break
 * total under the auto-approve limit, with no margin under the minimum or that can't be worked
 * out (docs/departures.md, "A quote under the minimum margin").
 */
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
 * Approval applies, or was asked for on a quote the rules let through (`approvalAsked`), and has
 * not been given, on a quote still going to the customer. Asking lasts until the quote is
 * approved or withdrawn (back to `none`), so one sent back or rejected is still held.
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

/** SQL for a quote `q`'s largest break total. */
export const topTotalSql = (sql: SqlClient.SqlClient) =>
  sql`(SELECT coalesce(max(qb.total), 0) FROM quote_breaks qb WHERE qb.quote_id = q.id)`;

/**
 * `needsApproval` as a condition on a quote `q` and whoever priced it, `pu` (an `auth_user`
 * joined on `coalesce(q.priced_by, q.created_by)`), under `rules`.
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

/** The stored quoting settings (null without a row), for `settingsFrom`. */
export const SETTINGS_VALUE = "(SELECT value FROM quoting_settings WHERE id = 1)";

/** Whether one of the approvers named in the stored settings can approve. */
export const APPROVER_ABLE = `EXISTS (
  SELECT 1 FROM quoting_settings qs
  CROSS JOIN LATERAL jsonb_array_elements_text(qs.value -> 'approval' -> 'approvers') a (email)
  JOIN auth_user u ON lower(btrim(u.email)) = lower(btrim(a.email))
  WHERE qs.id = 1 AND ${activeWith("quotes.approve")})`;

/** Today's rules, from a row that selected `SETTINGS_VALUE` and `APPROVER_ABLE`. */
export const rulesFrom = (row: {
  readonly settingsValue?: unknown;
  readonly approverAble?: unknown;
}) =>
  Effect.map(settingsFrom(row.settingsValue), (settings) =>
    approvalRules(settings, row.approverAble === true),
  );

/** Today's approval rules. */
export const readApprovalRules = (sql: SqlClient.SqlClient) =>
  sql`
    SELECT ${sql.literal(SETTINGS_VALUE)} AS "settingsValue",
           ${sql.literal(APPROVER_ABLE)} AS "approverAble"
  `.pipe(
    Effect.orDie,
    Effect.flatMap(([row]) => rulesFrom(row!)),
  );
