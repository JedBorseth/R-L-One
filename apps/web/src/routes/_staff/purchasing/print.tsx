import { useAtomValue } from "@effect/atom-react";
import type { BoardOrderKind, IsoDate, PurchaseOrder } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { LockIcon, SearchIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { DataTable } from "@/components/data-table";
import { submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { PurchaseOrderLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { useMadePdf, usePdfViewer } from "@/components/pdf/kit/pdf-frame";
import { BackLink } from "@/components/print/back-link";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { EmailPosButton } from "@/components/purchasing/email-po";
import { inToast } from "@/components/purchasing/in-toast";
import { LabelledInput } from "@/components/purchasing/labelled-input";
import { UnpricedLines } from "@/components/purchasing/no-price-notice";
import { poPdfTitle } from "@/components/purchasing/pdf/po-pdf-data";
import { makePurchaseOrdersPdf, usePoPdfInputs } from "@/components/purchasing/pdf/use-po-pdf";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { day, literal, searchParams } from "@/lib/search-params";
import { useSave } from "@/lib/use-save";
import {
  markPurchaseOrdersPrintedAtom,
  purchaseOrdersToPrintAtom,
  purchasingKey,
} from "@/rpc/purchasing";

/**
 * Board orders in one print run, as one PDF, each order starting a page (OrderlineBOX Board Orders, Batch `PCKp005` and
 * Select `PCKp045`). The batch is every board order not printed yet, narrowed by supplier and
 * order dates (`?supplier=&from=&to=`, `all=1` takes printed ones too) and to one tab of
 * Print board orders (`?kind=stock|job`, its "Print all"); unticking orders prints just the
 * ones left (`?nos=`), which also takes POs of any type. "Mark printed" locks them against
 * changes, as printing does in OrderlineBOX. "Email suppliers" emails the run, one email for
 * each supplier.
 */
const isDate = (v: unknown): v is string => day(v) !== undefined;

/** "70001,70002" (or 70001, or ["70001"]) → [70001, 70002]: positive whole numbers, no repeats. */
const parseNos = (raw: unknown): ReadonlyArray<number> => {
  const parts = Array.isArray(raw) ? raw.map(String) : String(raw).split(/[\s,]+/);
  const nos = parts.map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return [...new Set(nos)].slice(0, 100);
};

const printSearch = searchParams({
  nos: (v) => parseNos(v).join(",") || undefined,
  kind: literal<BoardOrderKind>(["stock", "job"]),
  supplier: (v) => (typeof v === "string" && v ? v : undefined),
  from: day,
  to: day,
  all: (v) => v === true || v === "1" || v === 1 || undefined,
});
type PrintSearch = ReturnType<typeof printSearch>;

export const Route = createFileRoute("/_staff/purchasing/print")({
  validateSearch: printSearch,
  component: BoardOrdersPrintPage,
});

const TITLE = "Print board orders";

/** Back to the list of board orders to print, on the tab the run came from. */
function BackToBoardOrders({ kind }: { readonly kind?: BoardOrderKind | undefined }) {
  return (
    <BackLink to="/purchasing/board-orders" search={kind ? { tab: kind } : {}}>
      Print board orders
    </BackLink>
  );
}

function BoardOrdersPrintPage() {
  const search = Route.useSearch();
  return (
    <ClientOnly
      fallback={
        <PrintShell title={TITLE} back={<BackToBoardOrders kind={search.kind} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <BatchPrint search={search} />
    </ClientOnly>
  );
}

function BatchPrint({ search }: { readonly search: PrintSearch }) {
  const picked = parseNos(search.nos);
  const result = useAtomValue(
    purchaseOrdersToPrintAtom(
      picked.length > 0
        ? { poNos: picked }
        : {
            type: "board",
            ...(search.kind ? { boardKind: search.kind } : {}),
            ...(search.supplier ? { supplierCode: search.supplier } : {}),
            ...(search.from ? { orderedFrom: search.from as IsoDate } : {}),
            ...(search.to ? { orderedTo: search.to as IsoDate } : {}),
            ...(search.all ? {} : { unprintedOnly: true }),
          },
    ),
  );
  const back = <BackToBoardOrders kind={search.kind} />;
  const form = <BatchForm search={search} />;
  const orders = AsyncResult.isSuccess(result) ? result.value : [];
  if (orders.length > 0) {
    return <BatchPdf orders={orders} picked={picked} back={back} form={form} />;
  }
  return (
    <PrintShell title={TITLE} back={back}>
      {form}
      {AsyncResult.isFailure(result) ? (
        <PrintNotice title="Can't print" reasons={["The orders couldn't be loaded."]} />
      ) : !AsyncResult.isSuccess(result) ? (
        <DocumentSkeleton />
      ) : (
        <PrintNotice
          title="Nothing to print"
          reasons={[
            picked.length > 0
              ? "None of the orders picked can be printed (cancelled or not found)."
              : search.all
                ? "No board orders match."
                : "Every board order that matches has been printed.",
          ]}
        />
      )}
    </PrintShell>
  );
}

/** The orders as one PDF, each starting a page, with Mark printed, Download and Print. */
function BatchPdf({
  orders,
  picked,
  back,
  form,
}: {
  readonly orders: ReadonlyArray<PurchaseOrder>;
  readonly picked: ReadonlyArray<number>;
  readonly back: ReactNode;
  readonly form: ReactNode;
}) {
  const inputs = usePoPdfInputs(orders);
  const pdf = useMadePdf(inputs, makePurchaseOrdersPdf);
  const fileName = inputs === null ? "Board orders" : poPdfTitle(inputs);
  const view = usePdfViewer(pdf, { fileName, title: "Board orders PDF" });
  return (
    <PrintShell
      title={`${orders.length} ${orders.length === 1 ? "order" : "orders"} to print`}
      fileName={fileName}
      back={back}
      actions={
        <>
          <MarkPrintedButton orders={orders} />
          <EmailPosButton orders={orders} />
          {view.download}
          {view.print}
        </>
      }
    >
      {form}
      <OrderPicker orders={orders} picked={picked} />
      <UnpricedLines orders={orders} />
      {view.frame}
    </PrintShell>
  );
}

/** The orders in the run, each with a tick: unticking one prints only those still ticked. */
function OrderPicker({
  orders,
  picked,
}: {
  readonly orders: ReadonlyArray<PurchaseOrder>;
  readonly picked: ReadonlyArray<number>;
}) {
  const navigate = Route.useNavigate();
  const nos = orders.map((o) => o.poNo);
  const keep = (next: ReadonlyArray<number>) =>
    navigate({ search: (prev) => ({ ...prev, nos: next.join(",") }), replace: true });
  return (
    <section
      aria-label="Orders in this run"
      className="bg-card shadow-card flex flex-col gap-2 rounded-xl p-4 print:hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">
          Untick an order to leave it out of this run.
        </p>
        {picked.length > 0 && (
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            onClick={() => navigate({ search: ({ nos: _nos, ...rest }) => rest, replace: true })}
          >
            Back to the whole batch
          </Button>
        )}
      </div>
      <DataTable
        rows={orders}
        rowKey={(o) => o.poNo}
        label="Orders in this run"
        columns={[
          {
            header: <span className="sr-only">Print</span>,
            className: "w-8",
            cell: (o) => (
              <Checkbox
                checked
                disabled={orders.length === 1}
                aria-label={`Print PO ${o.poNo}`}
                onCheckedChange={() => void keep(nos.filter((n) => n !== o.poNo))}
              />
            ),
          },
          { header: "PO", cell: (o) => <PurchaseOrderLink poNo={o.poNo} />, sort: (o) => o.poNo },
          {
            header: "Supplier",
            className: fillColumn,
            cell: (o) => <OneLine fill text={o.supplierName} />,
            sort: (o) => o.supplierName,
          },
          {
            header: "Ordered",
            cell: (o) => formatDate(o.orderDate),
            sort: (o) => o.orderDate,
          },
          {
            header: "Printed",
            cell: (o) =>
              o.printedAt ? (
                <span className="inline-flex items-center gap-1">
                  <LockIcon className="text-muted-foreground size-3" />
                  {formatDate(o.printedAt)}
                </span>
              ) : (
                "Not yet"
              ),
            sort: (o) => o.printedAt,
          },
        ]}
      />
    </section>
  );
}

function MarkPrintedButton({ orders }: { readonly orders: ReadonlyArray<PurchaseOrder> }) {
  const mark = useSave(
    markPurchaseOrdersPrintedAtom,
    [purchasingKey],
    inToast("Couldn't mark them printed"),
  );
  const navigate = Route.useNavigate();
  const { canCall } = useAccess();
  const unprinted = orders.filter((o) => o.printedAt === null).map((o) => o.poNo);
  if (unprinted.length === 0 || !canCall("markPurchaseOrdersPrinted")) return null;
  return (
    <Button
      variant="outline"
      disabled={mark.busy}
      onClick={async () => {
        const marked = await mark.run({ poNos: unprinted });
        if (!marked) return;
        // Keep these orders on screen: printed, they leave the "not printed" batch.
        void navigate({
          search: (prev) => ({ ...prev, nos: orders.map((o) => o.poNo).join(",") }),
          replace: true,
        });
        const n = marked.value.marked;
        toast.success(`${n} ${n === 1 ? "order" : "orders"} marked printed and locked`);
      }}
    >
      <LockIcon />
      Mark {unprinted.length} printed
    </Button>
  );
}

/** Supplier and order dates for the batch, and whether to take orders already printed. */
function BatchForm({ search }: { readonly search: PrintSearch }) {
  const navigate = Route.useNavigate();
  const id = useId();
  const [supplier, setSupplier] = useState(search.supplier ?? "");
  const [from, setFrom] = useState(search.from ?? "");
  const [to, setTo] = useState(search.to ?? "");
  const [all, setAll] = useState(search.all === true);
  return (
    <form
      aria-label="Board orders to print"
      className="bg-card grid gap-4 rounded-xl border p-4 sm:grid-cols-4 print:hidden"
      onSubmit={submits(() =>
        navigate({
          search: {
            ...(search.kind ? { kind: search.kind } : {}),
            ...(supplier ? { supplier } : {}),
            ...(isDate(from) ? { from } : {}),
            ...(isDate(to) ? { to } : {}),
            ...(all ? { all: true } : {}),
          },
        }),
      )}
    >
      <Labelled tight id={`${id}-supplier`} label="Supplier" className="sm:col-span-2">
        <SupplierSelect
          id={`${id}-supplier`}
          value={supplier}
          onChange={setSupplier}
          anyLabel="Every supplier"
        />
      </Labelled>
      <LabelledInput
        label="Ordered from"
        type="date"
        data-shows-only
        value={from}
        onValue={setFrom}
      />
      <LabelledInput label="Ordered to" type="date" data-shows-only value={to} onValue={setTo} />
      <div className="flex items-center gap-2 sm:col-span-3">
        <Checkbox
          id={`${id}-all`}
          checked={all}
          onCheckedChange={(checked) => setAll(checked === true)}
        />
        <Label htmlFor={`${id}-all`} className="font-normal">
          Include orders already printed
        </Label>
      </div>
      <div className="flex justify-end">
        <Button type="submit">
          <SearchIcon />
          Show orders
        </Button>
      </div>
    </form>
  );
}
