import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode, IsoDate } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PrinterIcon } from "lucide-react";
import { useState } from "react";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { Labelled } from "@/components/field-box";
import {
  BackToInvoices,
  InvoicesPrint,
  MAX_INVOICES,
  type PrintMarks,
  parseInvoiceNos,
} from "@/components/invoices/invoice-print";
import {
  isRange,
  type PrintRange,
  positive,
  rangeOf,
  ticked,
} from "@/components/invoices/print-search";
import { RangeBoxes, typedRange } from "@/components/invoices/range-boxes";
import { CustomerCopyOnly } from "@/components/print/customer-copy";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { onlyParams } from "@/lib/search-params";
import { invoiceRangeAtom } from "@/rpc/invoices";

/**
 * Several invoices and credit notes in one print run, one a page: picked on the register
 * (`?nos=500001,500002`), or a batch by invoice number range, invoice date and customer
 * (`?fromNo=&toNo=&from=&to=&customer=`, Print Invoice Batch / Reprint Invoices). `copy=1`
 * marks every page "Copy", for reprints; `signedBol=1` puts each shipment's signed BOL after its
 * invoice.
 */
interface InvoicesPrintSearch extends PrintRange {
  readonly nos?: string;
  /** Only this customer's documents. */
  readonly customer?: string;
  readonly copy?: boolean;
  readonly signedBol?: boolean;
}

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
    const customer = accountCode(search.customer);
    return {
      ...(search.nos === undefined ? {} : { nos: String(search.nos) }),
      ...rangeOf(search),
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
  const mark = (name: "copy" | "signedBol") => (next: boolean) =>
    navigate({
      search: ({ [name]: _was, ...rest }) => (next ? { ...rest, [name]: true } : rest),
      replace: true,
    });
  const marks = {
    copy: search.copy === true,
    onCopyChange: mark("copy"),
    signedBol: search.signedBol === true,
    onSignedBolChange: mark("signedBol"),
  };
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
          <InvoicesPrint invoiceNos={parseInvoiceNos(search.nos)} {...marks} />
        ) : isRange(search) || search.customer !== undefined ? (
          <RangePrint search={search} marks={marks} />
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
  marks,
}: {
  readonly search: InvoicesPrintSearch;
  readonly marks: PrintMarks;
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
          : isRange(search)
            ? `No invoices for ${search.customer} are in this range.`
            : `${search.customer} has no invoices.`,
      ]}
    />
  ) : undefined;
  // One view whatever has loaded, so the form above it is never rebuilt with what is typed in it.
  return (
    <InvoicesPrint
      invoiceNos={notice || rows === null ? null : rows.map((r) => r.invoiceNo)}
      {...marks}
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
  const [typed, setTyped] = useState(typedRange(search));
  const [customer, setCustomer] = useState<string | null>(search.customer ?? null);
  const [copy, setCopy] = useState(search.copy === true);
  const [error, setError] = useState<string | null>(null);
  const empty = customer === null && Object.values(typed).every((text) => text.trim() === "");
  return (
    <form
      className="bg-card grid gap-4 rounded-xl border p-4 sm:grid-cols-4 print:hidden"
      onSubmit={(e) => {
        e.preventDefault();
        const a = typedNo(typed.fromNo);
        const b = typedNo(typed.toNo);
        // Leaving out a number that can't be read would print a different range.
        const unread = [a === null && typed.fromNo, b === null && typed.toNo].filter(
          (t) => t !== false,
        );
        if (a === null || b === null) {
          setError(`${unread.map((t) => `"${t.trim()}"`).join(" and ")} isn't an invoice number.`);
          return;
        }
        setError(null);
        navigate({
          search: {
            ...rangeOf({ ...typed, fromNo: a, toNo: b }),
            ...(customer === null ? {} : { customer }),
            ...(copy ? { copy: true } : {}),
            ...(search.signedBol ? { signedBol: true } : {}),
          },
        });
      }}
    >
      <Labelled tight id="range-customer" label="Customer" className="sm:col-span-4">
        <CustomerPicker
          id="range-customer"
          className="sm:max-w-md"
          value={customer}
          onChange={setCustomer}
          placeholder="All customers"
          noneLabel="All customers"
        />
      </Labelled>
      <RangeBoxes id="range" document="invoice" dated="Dated" typed={typed} onType={setTyped} />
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
