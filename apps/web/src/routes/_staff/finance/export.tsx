import { useAtomSet } from "@effect/atom-react";
import type { IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { DownloadIcon, Loader2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { downloadInvoiceExport } from "@/components/finance/invoice-export";
import { Page, Section } from "@/components/page";
import { FormAlert } from "@/components/stock/form-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { describeExit } from "@/lib/errors";
import { formatInteger, monthKey, todayIso } from "@/lib/format";
import { exportInvoiceLinesLookup } from "@/rpc/finance";

export const Route = createFileRoute("/_staff/finance/export")({ component: ExportPage });

type DateUsed = "invoice" | "posting";

/**
 * PCKs013 Export Invoice Details: a CSV of issued and posted invoices and credit notes, one row
 * per line, by invoice date or posting date.
 */
function ExportPage() {
  const run = useAtomSet(exportInvoiceLinesLookup, { mode: "promiseExit" });
  const [from, setFrom] = useState(`${monthKey(todayIso())}-01`);
  const [to, setTo] = useState(todayIso());
  const [dateUsed, setDateUsed] = useState<DateUsed>("invoice");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The download runs in the browser: the button waits until the page has hydrated.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const download = async () => {
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      setError("Enter both dates.");
      return;
    }
    setBusy(true);
    const exit = await run({ payload: { from: from as IsoDate, to: to as IsoDate, dateUsed } });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeExit(exit));
      return;
    }
    if (exit.value.length === 0) {
      setError("No issued invoices or credit notes in those dates.");
      return;
    }
    downloadInvoiceExport(`invoice-lines-${from}-to-${to}.csv`, exit.value);
    toast.success(`${formatInteger(exit.value.length)} invoice lines exported`);
  };

  return (
    <Page
      title="Invoice export"
      description="Issued and posted invoices and credit notes as a CSV file, one row per line with the invoice's values, for accounting. Credit notes count negative."
    >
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
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="export-to">To</Label>
              <Input
                id="export-to"
                type="date"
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
          <p className="text-muted-foreground text-xs">
            By posting date, only invoices marked posted count. Pending and void invoices are never
            in the file.
          </p>
          <FormAlert message={error} />
          <div>
            <Button type="submit" disabled={busy || !ready}>
              {busy ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
              Download CSV
            </Button>
          </div>
        </form>
      </Section>
    </Page>
  );
}
