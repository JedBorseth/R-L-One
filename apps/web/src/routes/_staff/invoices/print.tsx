import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode, IsoDate } from "@rl-one/domain";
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
import { CustomerCopyOnly } from "@/components/print/customer-copy";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { CustomerPicker } from "@/components/quotes/quote-header";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { day, onlyParams } from "@/lib/search-params";
import { invoiceRangeAtom } from "@/rpc/invoices";

/**
 * Several invoices and credit notes in one print run, one a page: picked on the register
 * (`?nos=500001,500002`), or a batch by invoice number range, invoice date and customer
 * (`?fromNo=&toNo=&from=&to=&customer=`, Print Invoice Batch / Reprint Invoices). `copy=1`
 * marks every page "Copy", for reprints; `signedBol=1` puts each shipment's signed BOL after its
 * invoice.
 */
interface InvoicesPrintSearch {
  readonly nos?: string;
  readonly fromNo?: number;
  readonly toNo?: number;
  readonly from?: string;
  readonly to?: string;
  /** Only this customer's documents. */
  readonly customer?: string;
  readonly copy?: boolean;
  readonly signedBol?: boolean;
}

const ticked = (v: unknown) => v === true || v === "1" || v === 1;
const isDate = (v: unknown): v is string => day(v) !== undefined;
const positive = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};
/** An invoice number as typed, "700,007" too; undefined when blank, null when it isn't one. */
const typedNo = (text: string) => {
  const digits = text.replace(/[,\s]/g, "");
  return digits === "" ? undefined : (positive(digits) ?? null);
};
/** An account code. One that is all digits arrives from the URL as a number. */
const accountCode = (v: unknown) => {
  const text = typeof v === "number" ? String(v) : v;
  return typeof text === "string" && text.trim() !== "" ? text.trim().toUpperCase() : undefined;
};

export const Route = createFileRoute("/_staff/invoices/print")({
  validateSearch: onlyParams((search: Record<string, unknown>): InvoicesPrintSearch => {
    const fromNo = positive(search.fromNo);
    const toNo = positive(search.toNo);
    const customer = accountCode(search.customer);
    return {
      ...(search.nos === undefined ? {} : { nos: String(search.nos) }),
      ...(fromNo === undefined ? {} : { fromNo }),
      ...(toNo === undefined ? {} : { toNo }),
      ...(isDate(search.from) ? { from: search.from } : {}),
      ...(isDate(search.to) ? { to: search.to } : {}),
      ...(customer === undefined ? {} : { customer }),
      ...(ticked(search.copy) ? { copy: true } : {}),
      ...(ticked(search.signedBol) ? { signedBol: true } : {}),
    };
  }),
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
  const signedBol = search.signedBol === true;
  const setSignedBol = (next: boolean) =>
    navigate({
      search: ({ signedBol: _signedBol, ...rest }) => (next ? { ...rest, signedBol: true } : rest),
      replace: true,
    });
  const ranged =
    search.fromNo !== undefined ||
    search.toNo !== undefined ||
    search.from !== undefined ||
    search.to !== undefined ||
    search.customer !== undefined;
  return (
    <CustomerCopyOnly title="Print invoices" back={<BackToInvoices invoiceNo={null} />}>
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
            signedBol={signedBol}
            onSignedBolChange={setSignedBol}
          />
        ) : ranged ? (
          <RangePrint
            search={search}
            copy={copy}
            onCopyChange={setCopy}
            onSignedBolChange={setSignedBol}
          />
        ) : (
          <PrintShell title="Print invoices" back={<BackToInvoices invoiceNo={null} />}>
            <RangeForm search={search} />
          </PrintShell>
        )}
      </ClientOnly>
    </CustomerCopyOnly>
  );
}

/** Every invoice and credit note in the range (one customer's, when given), lowest number first. */
function RangePrint({
  search,
  copy,
  onCopyChange,
  onSignedBolChange,
}: {
  readonly search: InvoicesPrintSearch;
  readonly copy: boolean;
  readonly onCopyChange: (copy: boolean) => void;
  readonly onSignedBolChange: (signedBol: boolean) => void;
}) {
  const result = useAtomValue(
    invoiceRangeAtom({
      ...(search.fromNo === undefined ? {} : { fromInvoiceNo: search.fromNo }),
      ...(search.toNo === undefined ? {} : { toInvoiceNo: search.toNo }),
      ...(search.from === undefined ? {} : { from: search.from as IsoDate }),
      ...(search.to === undefined ? {} : { to: search.to as IsoDate }),
      ...(search.customer === undefined ? {} : { customerCode: search.customer as CustomerCode }),
    }),
  );
  const numbersOrDates =
    search.fromNo !== undefined ||
    search.toNo !== undefined ||
    search.from !== undefined ||
    search.to !== undefined;
  const found = AsyncResult.isSuccess(result) ? result.value : null;
  // Void documents are never printed in a batch.
  const rows = found?.filter((r) => r.status !== "void") ?? null;
  const notice = AsyncResult.isFailure(result) ? (
    <PrintNotice title="Can't print" reasons={["The invoices couldn't be loaded."]} />
  ) : // The query asks for one more than a run takes: when it comes back full there are more
  // than were fetched, void or not, and printing what came would leave the later ones out.
  found !== null && found.length > MAX_INVOICES ? (
    <PrintNotice
      title="Too many to print at once"
      reasons={[`More than ${MAX_INVOICES} documents match. Narrow it down.`]}
    />
  ) : rows?.length === 0 ? (
    <PrintNotice
      title="Nothing to print"
      reasons={[
        search.customer === undefined
          ? "No invoices are in this range."
          : numbersOrDates
            ? `No invoices for ${search.customer} are in this range.`
            : `${search.customer} has no invoices.`,
      ]}
    />
  ) : undefined;
  // One view whatever has loaded, so the form above it is never rebuilt with what is typed in it.
  return (
    <InvoicesPrint
      invoiceNos={notice || rows === null ? null : rows.map((r) => r.invoiceNo)}
      copy={copy}
      onCopyChange={onCopyChange}
      signedBol={search.signedBol === true}
      onSignedBolChange={onSignedBolChange}
      title={
        notice || rows === null
          ? "Print invoices"
          : `${rows.length} ${rows.length === 1 ? "document" : "documents"} to print`
      }
      before={<RangeForm search={search} />}
      instead={notice}
    />
  );
}

/** A customer, invoice numbers from/to and invoice dates from/to; any may be left blank. */
function RangeForm({ search }: { readonly search: InvoicesPrintSearch }) {
  const navigate = Route.useNavigate();
  const [fromNo, setFromNo] = useState(search.fromNo?.toString() ?? "");
  const [toNo, setToNo] = useState(search.toNo?.toString() ?? "");
  const [from, setFrom] = useState(search.from ?? "");
  const [to, setTo] = useState(search.to ?? "");
  const [customer, setCustomer] = useState<string | null>(search.customer ?? null);
  const [copy, setCopy] = useState(search.copy === true);
  const [error, setError] = useState<string | null>(null);
  const empty =
    fromNo.trim() === "" && toNo.trim() === "" && from === "" && to === "" && customer === null;
  return (
    <form
      className="bg-card grid gap-4 rounded-xl border p-4 sm:grid-cols-4 print:hidden"
      onSubmit={(e) => {
        e.preventDefault();
        const a = typedNo(fromNo);
        const b = typedNo(toNo);
        // Leaving out a number that can't be read would print a different range.
        const unread = [a === null && fromNo, b === null && toNo].filter((t) => t !== false);
        if (a === null || b === null) {
          setError(`${unread.map((t) => `"${t.trim()}"`).join(" and ")} isn't an invoice number.`);
          return;
        }
        setError(null);
        navigate({
          search: {
            ...(a === undefined ? {} : { fromNo: a }),
            ...(b === undefined ? {} : { toNo: b }),
            ...(isDate(from) ? { from } : {}),
            ...(isDate(to) ? { to } : {}),
            ...(customer === null ? {} : { customer }),
            ...(copy ? { copy: true } : {}),
            ...(search.signedBol ? { signedBol: true } : {}),
          },
        });
      }}
    >
      <div className="grid gap-1.5 sm:col-span-4">
        <Label htmlFor="range-customer">Customer</Label>
        <CustomerPicker
          id="range-customer"
          className="sm:max-w-md"
          value={customer}
          onChange={setCustomer}
          placeholder="All customers"
          noneLabel="All customers"
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="range-from-no">From invoice no.</Label>
        <Input
          reads="text"
          id="range-from-no"
          inputMode="numeric"
          value={fromNo}
          onChange={(e) => setFromNo(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="range-to-no">To invoice no.</Label>
        <Input
          reads="text"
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
          data-shows-only
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="range-to-date">Dated to</Label>
        <Input
          id="range-to-date"
          type="date"
          data-shows-only
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
      </div>
      {error && (
        <div className="sm:col-span-4">
          <Refusal message={error} />
        </div>
      )}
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
