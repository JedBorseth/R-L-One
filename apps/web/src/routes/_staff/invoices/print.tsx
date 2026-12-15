import { useAtomValue } from "@effect/atom-react";
import type { IsoDate } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PrinterIcon } from "lucide-react";
import { useState } from "react";
import {
  BackToInvoices,
  InvoicesPrint,
  MAX_INVOICES,
  parseInvoiceNos,
} from "@/components/invoices/invoice-print";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { invoiceRangeAtom } from "@/rpc/invoices";

/**
 * Several invoices and credit notes in one print run, one a page: picked on the register
 * (`?nos=500001,500002`), or a batch by invoice number range and invoice date
 * (`?fromNo=&toNo=&from=&to=`, Print Invoice Batch / Reprint Invoices). `copy=1` marks every
 * page "Copy", for reprints.
 */
interface InvoicesPrintSearch {
  readonly nos?: string;
  readonly fromNo?: number;
  readonly toNo?: number;
  readonly from?: string;
  readonly to?: string;
  readonly copy?: boolean;
}

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const positive = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

export const Route = createFileRoute("/_staff/invoices/print")({
  validateSearch: (search: Record<string, unknown>): InvoicesPrintSearch => {
    const fromNo = positive(search.fromNo);
    const toNo = positive(search.toNo);
    return {
      ...(search.nos === undefined ? {} : { nos: String(search.nos) }),
      ...(fromNo === undefined ? {} : { fromNo }),
      ...(toNo === undefined ? {} : { toNo }),
      ...(isDate(search.from) ? { from: search.from } : {}),
      ...(isDate(search.to) ? { to: search.to } : {}),
      ...(search.copy === true || search.copy === "1" || search.copy === 1 ? { copy: true } : {}),
    };
  },
  component: InvoicesPrintPage,
});

function InvoicesPrintPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const copy = search.copy === true;
  const setCopy = (next: boolean) =>
    navigate({
      search: ({ copy: _copy, ...rest }) => (next ? { ...rest, copy: true } : rest),
      replace: true,
    });
  const ranged =
    search.fromNo !== undefined ||
    search.toNo !== undefined ||
    search.from !== undefined ||
    search.to !== undefined;
  return (
    <ClientOnly
      fallback={
        <PrintShell title="Invoices" back={<BackToInvoices invoiceNo={null} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      {search.nos !== undefined ? (
        <InvoicesPrint
          invoiceNos={parseInvoiceNos(search.nos)}
          copy={copy}
          onCopyChange={setCopy}
        />
      ) : ranged ? (
        <RangePrint search={search} copy={copy} onCopyChange={setCopy} />
      ) : (
        <PrintShell title="Print invoices" back={<BackToInvoices invoiceNo={null} />}>
          <RangeForm search={search} />
        </PrintShell>
      )}
    </ClientOnly>
  );
}

/** Every invoice and credit note in the range, lowest number first. */
function RangePrint({
  search,
  copy,
  onCopyChange,
}: {
  readonly search: InvoicesPrintSearch;
  readonly copy: boolean;
  readonly onCopyChange: (copy: boolean) => void;
}) {
  const result = useAtomValue(
    invoiceRangeAtom({
      ...(search.fromNo === undefined ? {} : { fromInvoiceNo: search.fromNo }),
      ...(search.toNo === undefined ? {} : { toInvoiceNo: search.toNo }),
      ...(search.from === undefined ? {} : { from: search.from as IsoDate }),
      ...(search.to === undefined ? {} : { to: search.to as IsoDate }),
    }),
  );
  const form = <RangeForm search={search} />;
  const back = <BackToInvoices invoiceNo={null} />;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title="Print invoices" back={back}>
        {form}
        <PrintNotice title="Can't print" reasons={["The invoices couldn't be loaded."]} />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title="Print invoices" back={back}>
        {form}
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  // Void documents are never printed in a batch.
  const rows = result.value.filter((r) => r.status !== "void");
  if (rows.length > MAX_INVOICES) {
    return (
      <PrintShell title="Print invoices" back={back}>
        {form}
        <PrintNotice
          title="Too many to print at once"
          reasons={[`More than ${MAX_INVOICES} documents are in this range. Narrow it down.`]}
        />
      </PrintShell>
    );
  }
  if (rows.length === 0) {
    return (
      <PrintShell title="Print invoices" back={back}>
        {form}
        <PrintNotice title="Nothing to print" reasons={["No invoices are in this range."]} />
      </PrintShell>
    );
  }
  return (
    <InvoicesPrint
      invoiceNos={rows.map((r) => r.invoiceNo)}
      copy={copy}
      onCopyChange={onCopyChange}
      title={`${rows.length} ${rows.length === 1 ? "document" : "documents"} to print`}
      before={form}
    />
  );
}

/** Invoice numbers from/to and invoice dates from/to; any may be left blank. */
function RangeForm({ search }: { readonly search: InvoicesPrintSearch }) {
  const navigate = Route.useNavigate();
  const [fromNo, setFromNo] = useState(search.fromNo?.toString() ?? "");
  const [toNo, setToNo] = useState(search.toNo?.toString() ?? "");
  const [from, setFrom] = useState(search.from ?? "");
  const [to, setTo] = useState(search.to ?? "");
  const [copy, setCopy] = useState(search.copy === true);
  const empty = fromNo === "" && toNo === "" && from === "" && to === "";
  return (
    <form
      className="bg-card grid gap-4 rounded-xl border p-4 sm:grid-cols-4 print:hidden"
      onSubmit={(e) => {
        e.preventDefault();
        const a = positive(fromNo);
        const b = positive(toNo);
        navigate({
          search: {
            ...(a === undefined ? {} : { fromNo: a }),
            ...(b === undefined ? {} : { toNo: b }),
            ...(isDate(from) ? { from } : {}),
            ...(isDate(to) ? { to } : {}),
            ...(copy ? { copy: true } : {}),
          },
        });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="range-from-no">From invoice no.</Label>
        <Input
          id="range-from-no"
          inputMode="numeric"
          value={fromNo}
          onChange={(e) => setFromNo(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="range-to-no">To invoice no.</Label>
        <Input
          id="range-to-no"
          inputMode="numeric"
          value={toNo}
          onChange={(e) => setToNo(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="range-from-date">Dated from</Label>
        <Input
          id="range-from-date"
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="range-to-date">Dated to</Label>
        <Input id="range-to-date" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <div className="flex items-center gap-2 sm:col-span-3">
        <Checkbox
          id="range-copy"
          checked={copy}
          onCheckedChange={(checked) => setCopy(checked === true)}
        />
        <Label htmlFor="range-copy" className="font-normal">
          Reprint: mark every page "Copy"
        </Label>
      </div>
      <div className="flex justify-end">
        <Button type="submit" disabled={empty}>
          <PrinterIcon />
          Show invoices
        </Button>
      </div>
    </form>
  );
}
