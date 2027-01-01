import { useAtomSet } from "@effect/atom-react";
import type { InvoiceExportPayload, IsoDate } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { CalculatorIcon, DownloadIcon, Loader2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AccountingExportsSection } from "@/components/finance/accounting-exports";
import { downloadInvoiceExport } from "@/components/finance/invoice-export";
import { PostingTotalsView } from "@/components/finance/posting-totals";
import { SetupGaps } from "@/components/finance/setup-gaps";
import { VoidNumbers } from "@/components/finance/void-numbers";
import { Page, Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, formatInteger, monthKey, todayIso } from "@/lib/format";
import { exportInvoiceLinesLookup, postingTotalsAtom } from "@/rpc/finance";
import { invoicesKey, markInvoicesExportedMutation } from "@/rpc/invoices";

export const Route = createFileRoute("/_staff/finance/export")({ component: ExportPage });

type DateUsed = "invoice" | "posting";

/**
 * PCKs013 Export Invoice Details: a CSV of issued and posted invoices and credit notes, one row
 * per line, by invoice date or posting date.
 */
function ExportPage() {
  const run = useAtomSet(exportInvoiceLinesLookup, { mode: "promiseExit" });
  const mark = useAtomSet(markInvoicesExportedMutation, { mode: "promiseExit" });
  const mayNote = useAccess().canCall("markInvoicesExported");
  const [given, setGiven] = useState(true);
  const note = mayNote && given;
  const [from, setFrom] = useState(`${monthKey(todayIso())}-01`);
  const [to, setTo] = useState(todayIso());
  const [dateUsed, setDateUsed] = useState<DateUsed>("invoice");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The download runs in the browser: the button waits until the page has hydrated.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const canTotal = useAccess().canCall("getPostingTotals");
  /** The dates the control totals below are of; null until asked for. */
  const [totalled, setTotalled] = useState<InvoiceExportPayload | null>(null);

  /**
   * The lines, noted as given to accounting first and then read again, so a change made in
   * between is in the file or is shown as corrected since, never neither. With them, how many
   * of the documents changed since an earlier file and are still to be corrected there.
   */
  const runExport = async (payload: InvoiceExportPayload) => {
    const found = await run({ payload });
    if (Exit.isFailure(found)) return { error: describeExit(found) };
    if (!note || found.value.length === 0) return { rows: found.value, toCorrect: 0 };
    const invoiceNos = [...new Set(found.value.map((row) => row.invoiceNo))];
    const noted = await mark({ payload: { invoiceNos }, reactivityKeys: [invoicesKey] });
    if (Exit.isFailure(noted)) return { error: describeExit(noted) };
    const again = await run({ payload: { invoiceNos } });
    if (Exit.isFailure(again)) return { error: describeExit(again) };
    const toCorrect = noted.value.filter((invoice) => invoice.changedSinceExport).length;
    return { rows: again.value, toCorrect };
  };

  /** What the form asks for, or null with what is wrong now on show. */
  const asked = (): InvoiceExportPayload | null => {
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      setError("Enter both dates.");
      return null;
    }
    return { from: from as IsoDate, to: to as IsoDate, dateUsed };
  };
  const download = async () => {
    const payload = asked();
    if (!payload) return;
    setBusy(true);
    const result = await runExport(payload);
    setBusy(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    const { rows, toCorrect } = result;
    if (rows.length === 0) {
      setError("No issued invoices or credit notes in those dates.");
      return;
    }
    downloadInvoiceExport(`invoice-lines-${from}-to-${to}.csv`, rows);
    const lines = `${formatInteger(rows.length)} invoice lines exported`;
    if (toCorrect === 0) toast.success(lines);
    else {
      toast.success(lines, {
        description: `${toCorrect === 1 ? "One document" : `${formatInteger(toCorrect)} documents`} changed since an earlier file: see Corrected since export on Invoices.`,
      });
    }
  };

  return (
    <Page
      title="Invoice export"
      description="Issued and posted invoices and credit notes as a CSV file, one row per line with the invoice's values, for accounting. Credit notes count negative."
    >
      <SetupGaps show={["incomeAccounts"]} />
      <Section title="Extract invoice details">
        <form
          noValidate
          className="grid max-w-xl gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void download();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="export-from">From</Label>
              <Input
                id="export-from"
                type="date"
                data-shows-only
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="export-to">To</Label>
              <Input
                id="export-to"
                type="date"
                data-shows-only
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="export-date-used">Date used</Label>
              <Select value={dateUsed} onValueChange={(v) => setDateUsed(v as DateUsed)}>
                <SelectTrigger id="export-date-used" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="invoice">Invoice date</SelectItem>
                  <SelectItem value="posting">Posting date</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <PeriodFilter
            from={from}
            to={to}
            week={false}
            onChange={(days) => {
              setFrom(days.from);
              setTo(days.to);
            }}
          />
          <p className="text-muted-foreground text-xs">
            By posting date, only invoices marked posted count. Pending and void invoices are never
            in the file.
          </p>
          {mayNote && (
            <div className="flex items-start gap-2 text-sm">
              <Checkbox
                id="export-given"
                checked={given}
                onCheckedChange={(next) => setGiven(next === true)}
                className="mt-0.5"
              />
              <Label htmlFor="export-given" className="grid gap-0.5 font-normal">
                <span>Note these as given to accounting</span>
                <span className="text-muted-foreground text-xs">
                  One amended or voided afterwards then shows on Invoices under Corrected since
                  export, to correct in QuickBooks. Untick for a file only you will read.
                </span>
              </Label>
            </div>
          )}
          <Refusal message={error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !ready}>
              {busy ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
              Download CSV
            </Button>
            {canTotal && (
              <Button
                type="button"
                variant="outline"
                disabled={!ready}
                onClick={() => setTotalled(asked())}
              >
                <CalculatorIcon />
                Control totals
              </Button>
            )}
          </div>
        </form>
      </Section>
      {totalled && (
        <Section
          title="Control totals"
          description={`What the file for ${date(totalled.from)} to ${date(totalled.to)}, by ${totalled.dateUsed === "posting" ? "posting" : "invoice"} date, comes to. Check these against QuickBooks after keying it.`}
        >
          <QueryView atom={postingTotalsAtom(totalled)}>
            {(totals) => (
              <PostingTotalsView
                totals={totals}
                accountHeading="Income account"
                documentLink={(e) => (
                  <Link
                    to="/invoices/$invoiceNo"
                    params={{ invoiceNo: String(e.id) }}
                    className="underline"
                  >
                    {e.documentNo}
                  </Link>
                )}
              />
            )}
          </QueryView>
        </Section>
      )}
      {ready && mayNote && <AccountingExportsSection />}
      {ready && <VoidNumbers />}
    </Page>
  );
}
