import { useAtomSet } from "@effect/atom-react";
import type { InvoiceExportPayload, IsoDate } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CalculatorIcon, DownloadIcon, Loader2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { AccountingExportsSection } from "@/components/finance/accounting-exports";
import { isDay } from "@/components/finance/closed-date";
import { changedSince, GivenBox, linesForFile } from "@/components/finance/export-parts";
import { downloadInvoiceExport } from "@/components/finance/invoice-export";
import { PostingTotalsView } from "@/components/finance/posting-totals";
import { SetupGaps } from "@/components/finance/setup-gaps";
import { VoidNumbers } from "@/components/finance/void-numbers";
import { Page, Section } from "@/components/page";
import { PeriodFilter } from "@/components/period-filter";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { LabelledInput } from "@/components/setup/setup-parts";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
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
  const { canCall } = useAccess();
  const mayNote = canCall("markInvoicesExported");
  const [given, setGiven] = useState(true);
  const [{ from, to }, setDays] = useState(() => ({
    from: `${monthKey(todayIso())}-01`,
    to: todayIso(),
  }));
  const [dateUsed, setDateUsed] = useState<DateUsed>("invoice");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The download runs in the browser: the button waits until the page has hydrated.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const canTotal = canCall("getPostingTotals");
  /** The dates the control totals below are of; null until asked for. */
  const [totalled, setTotalled] = useState<InvoiceExportPayload | null>(null);

  /** What the form asks for, or null with what is wrong now on show. */
  const asked = (): InvoiceExportPayload | null => {
    setError(null);
    if (!isDay(from) || !isDay(to)) {
      setError("Enter both dates.");
      return null;
    }
    return { from: from as IsoDate, to: to as IsoDate, dateUsed };
  };
  const download = async () => {
    const payload = asked();
    if (!payload) return;
    setBusy(true);
    const result = await linesForFile(
      () => run({ payload }),
      mayNote && given
        ? {
            keyOf: (row) => row.invoiceNo,
            note: (invoiceNos) => mark({ payload: { invoiceNos }, reactivityKeys: [invoicesKey] }),
            readAgain: (invoiceNos) => run({ payload: { invoiceNos } }),
          }
        : null,
    );
    setBusy(false);
    if ("error" in result) return setError(result.error);
    const { rows, toCorrect } = result;
    if (rows.length === 0) return setError("No issued invoices or credit notes in those dates.");
    downloadInvoiceExport(`invoice-lines-${from}-to-${to}.csv`, rows);
    toast.success(
      `${formatInteger(rows.length)} invoice lines exported`,
      changedSince(toCorrect, "document", "see Corrected since export on Invoices."),
    );
  };

  return (
    <Page
      title="Invoice export"
      description="Issued and posted invoices and credit notes as a CSV file, one row per line with the invoice's values, for accounting. Credit notes count negative."
    >
      <SetupGaps show={["incomeAccounts"]} />
      <Section title="Extract invoice details">
        <form noValidate className="grid max-w-xl gap-4" onSubmit={submits(download)}>
          <div className="grid gap-4 sm:grid-cols-3">
            <LabelledInput
              id="export-from"
              label="From"
              type="date"
              data-shows-only
              value={from}
              onValue={(day) => setDays({ from: day, to })}
            />
            <LabelledInput
              id="export-to"
              label="To"
              type="date"
              data-shows-only
              value={to}
              onValue={(day) => setDays({ from, to: day })}
            />
            <Labelled id="export-date-used" label="Date used">
              <Choice
                value={dateUsed}
                onChange={setDateUsed}
                options={[
                  ["invoice", "Invoice date"],
                  ["posting", "Posting date"],
                ]}
                id="export-date-used"
                className="w-full"
              />
            </Labelled>
          </div>
          <PeriodFilter from={from} to={to} week={false} onChange={setDays} />
          <p className="text-muted-foreground text-xs">
            By posting date, only invoices marked posted count. Pending and void invoices are never
            in the file.
          </p>
          {mayNote && (
            <GivenBox id="export-given" given={given} onGiven={setGiven}>
              One amended or voided afterwards then shows on Invoices under Corrected since export,
              to correct in QuickBooks. Untick for a file only you will read.
            </GivenBox>
          )}
          <Refusal message={error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || !ready}>
              {busy ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
              Download CSV
            </Button>
            {canTotal && (
              <Button variant="outline" disabled={!ready} onClick={() => setTotalled(asked())}>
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
