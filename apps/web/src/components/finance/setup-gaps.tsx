import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { ReportWarning } from "@/components/report/valuation-notes";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { accountingCalendarAtom } from "@/rpc/finance";
import { companySettingsAtom, incomeAccountsAtom } from "@/rpc/invoices";

export type SetupGap = "gst" | "postcode" | "howToPay" | "incomeAccounts" | "calendar";

const link = "font-medium underline underline-offset-2";

/** What each one missing means, and where it is set. */
const gapText: Record<SetupGap, ReactNode> = {
  gst: (
    <>
      <Link to="/setup/company" className={link}>
        GST number
      </Link>
      : invoices print without it, and customers need it to claim the tax back.
    </>
  ),
  postcode: (
    <>
      <Link to="/setup/company" className={link}>
        Our postal code
      </Link>
      : the address customers send payment to prints without it. An Admin sets it.
    </>
  ),
  howToPay: (
    <>
      <Link to="/setup/company" className={link}>
        How to pay
      </Link>
      : invoices don't say how. An Admin sets it.
    </>
  ),
  incomeAccounts: (
    <>
      <Link to="/setup/codes" search={{ kind: "income_account" }} className={link}>
        Income accounts
      </Link>
      : invoice lines and the export file have no account to key them to.
    </>
  ),
  calendar: (
    <>
      <Link to="/finance/calendar" className={link}>
        Accounting periods
      </Link>
      : invoices are issued without a period, and there is no month-end checklist.
    </>
  ),
};

/** The number customers claim GST and HST with, under any of its names. */
const isGst = (name: string) => /\b(GST|HST)\b/i.test(name);

/**
 * Accounting setup that is still empty, of the kinds asked for (`show`), with a link to where each
 * is set. Nothing while it loads, when it is all there, or for staff who don't invoice.
 */
export function SetupGaps({
  show,
  gstPrinted = false,
}: {
  readonly show: ReadonlyArray<SetupGap>;
  /** The document has a GST number of its own, from its tax code. */
  readonly gstPrinted?: boolean;
}) {
  const { canCall, can } = useAccess();
  const invoicing = can("invoicing.edit");
  const wants = (gap: SetupGap) => invoicing && show.includes(gap);
  const company = AsyncResult.getOrElse(
    useAtomValue(
      queryIf(wants("gst") || wants("postcode") || wants("howToPay"), () => companySettingsAtom),
    ),
    () => null,
  );
  const accounts = AsyncResult.getOrElse(
    useAtomValue(queryIf(wants("incomeAccounts"), () => incomeAccountsAtom)),
    () => null,
  );
  const calendar = AsyncResult.getOrElse(
    useAtomValue(
      queryIf(wants("calendar") && canCall("getAccountingCalendar"), () => accountingCalendarAtom),
    ),
    () => null,
  );
  const missing: Record<SetupGap, boolean> = {
    gst: !gstPrinted && company !== null && !company.taxRegistrations.some((r) => isGst(r.name)),
    postcode: company !== null && company.postcode.trim() === "",
    howToPay: company !== null && company.paymentInstructions.trim() === "",
    incomeAccounts: accounts !== null && !accounts.some((a) => a.active),
    calendar: calendar !== null && calendar.years.length === 0,
  };
  const gaps = show.filter((gap) => missing[gap]);
  if (gaps.length === 0) return null;
  return (
    <ReportWarning>
      <p className="font-medium">Not set up yet</p>
      <ul className="mt-1 grid gap-0.5">
        {gaps.map((gap) => (
          <li key={gap}>{gapText[gap]}</li>
        ))}
      </ul>
    </ReportWarning>
  );
}
