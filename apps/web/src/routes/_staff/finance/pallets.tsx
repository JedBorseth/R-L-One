import { useAtomSet } from "@effect/atom-react";
import type { PalletBalance, PalletCollection, PalletCreditDue } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { useId, useState } from "react";
import { toast } from "sonner";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { type Column, DataTable } from "@/components/data-table";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { FieldBox, Labelled } from "@/components/field-box";
import { FilterBar, SelectFilter } from "@/components/filters";
import { CustomerLink, DespatchLink, InvoiceLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { QueryView } from "@/components/query-view";
import { Refusal } from "@/components/refusal";
import { column, figures, lastColumn } from "@/components/setup/setup-parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, dateTime, formatMoneyIn, qty } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { useSave } from "@/lib/use-save";
import {
  palletBalancesAtom,
  palletBalancesKey,
  palletCollectionsList,
  settlePalletCollectionAtom,
} from "@/rpc/pallet-balances";

const palletSearch = searchParams({
  customer: string,
  show: literal(["done", "all"] as const),
});

export const Route = createFileRoute("/_staff/finance/pallets")({
  validateSearch: palletSearch,
  component: CustomerPalletsPage,
});

/** The customer of a row: their code and name. */
const codeColumn = column(
  "Code",
  (row: { readonly customerCode: string }) => row.customerCode,
  (code) => <CustomerLink code={code} />,
);
const nameColumn = (className: string) =>
  column(
    "Customer",
    (row: { readonly customerName: string }) => row.customerName,
    (name) => <OneLine fill>{name}</OneLine>,
    { className },
  );

const balanceColumns: ReadonlyArray<Column<PalletBalance>> = [
  codeColumn,
  nameColumn("w-1/3"),
  figures("Billed", (b) => b.billed),
  figures("Collected", (b) => b.collected),
  figures("Credited", (b) => b.credited),
  figures("Waiting", (b) => b.toCredit),
];

const sizesText = (c: PalletCollection) =>
  c.sizes.map((s) => `${s.quantity} × ${s.size}`).join(", ");

/** How many of a collection's pallets earn a credit. */
const dueQty = (c: PalletCollection) => c.creditDue.reduce((sum, due) => sum + due.quantity, 0);

/** "3 at $12.00 from invoice 100123", without the price for staff who don't see them. */
const dueText = (due: PalletCreditDue) =>
  `${qty(due.quantity)}${
    due.price === null ? "" : ` at ${formatMoneyIn(due.price, due)}`
  } from invoice ${due.invoiceNo}`;

/**
 * Empty pallets drivers collected, for accounts to credit or say why not, and each customer's
 * balance (docs/empty-pallets.md, "Pallets collected from customers").
 */
function CustomerPalletsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const customerId = useId();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const customerCode = search.customer?.toUpperCase();
  const maySettle = useAccess().canCall("settlePalletCollection");
  const [settling, setSettling] = useState<PalletCollection | null>(null);
  const list = palletCollectionsList({
    customerCode,
    waiting: search.show === undefined ? true : search.show === "done" ? false : undefined,
  });

  const columns: ReadonlyArray<Column<PalletCollection>> = [
    column("Collected", (c) => c.collectedOn, date),
    column(
      "BOL",
      (c) => c.despatchNo,
      (despatchNo) => <DespatchLink despatchNo={despatchNo} />,
    ),
    { ...codeColumn, priority: 3 },
    nameColumn("w-1/4"),
    figures("Pallets", (c) => c.quantity),
    {
      header: "Sizes",
      priority: 2,
      cell: (c) => <OneLine>{sizesText(c)}</OneLine>,
    },
    {
      header: "Credit due",
      sort: dueQty,
      csv: (c) => (c.settled === null ? c.creditDue.map(dueText).join("; ") || "None" : ""),
      cell: (c) =>
        c.settled !== null ? (
          "—"
        ) : c.creditDue.length === 0 ? (
          "None"
        ) : (
          <OneLine>{c.creditDue.map(dueText).join("; ")}</OneLine>
        ),
    },
    {
      header: "Credit",
      csv: (c) =>
        c.settled === null
          ? "To credit"
          : c.settled.creditNoteNo === null
            ? `Not needed: ${c.settled.reason}`
            : String(c.settled.creditNoteNo),
      cell: (c) => <Settled collection={c} />,
    },
    ...lastColumn<PalletCollection>(maySettle, (c) =>
      c.settled === null ? (
        <Button
          size="sm"
          variant="outline"
          aria-label={`Deal with pallets on BOL ${c.despatchNo}`}
          onClick={() => setSettling(c)}
        >
          Deal with it…
        </Button>
      ) : (
        <PutBackButton collection={c} />
      ),
    ),
  ];

  return (
    <Page
      title="Customer pallets"
      description="Empty pallets drivers collected, waiting for a credit or a reason why none is due, and what each customer was billed, gave back and was credited."
    >
      <Section title="Pallets collected">
        <div className="space-y-4">
          <FilterBar>
            <Labelled tight id={customerId} label="Customer" className="w-full sm:w-64">
              <CustomerPicker
                id={customerId}
                value={customerCode ?? null}
                onChange={(customer) => setSearch({ customer: customer ?? undefined })}
                placeholder="All customers"
                noneLabel="All customers"
              />
            </Labelled>
            <SelectFilter
              label="Show"
              value={search.show}
              allLabel="To credit"
              options={[
                ["done", "Dealt with"],
                ["all", "All"],
              ]}
              onChange={(show) => setSearch({ show })}
            />
          </FilterBar>
          <PagedView query={list} noun="collections">
            {(rows) => (
              <DataTable
                rows={rows}
                exportAs="pallets-collected"
                columns={columns}
                rowKey={(c) => c.despatchNo}
                empty={
                  search.show === undefined
                    ? "No collected pallets are waiting."
                    : "No pallets collected."
                }
              />
            )}
          </PagedView>
        </div>
      </Section>
      <Section
        title="Balance by customer"
        description="Billed is the pallet charges on invoices. Credited is the pallets on credit notes. Waiting is collected and not dealt with yet."
      >
        <QueryView atom={palletBalancesAtom(customerCode)}>
          {(rows) => (
            <DataTable
              rows={rows}
              exportAs="customer-pallets"
              columns={balanceColumns}
              rowKey={(b) => b.customerCode}
              empty="No customer has been billed for pallets or had any collected."
            />
          )}
        </QueryView>
      </Section>
      {settling && <SettleDialog collection={settling} onClose={() => setSettling(null)} />}
    </Page>
  );
}

function Settled({ collection: { settled } }: { readonly collection: PalletCollection }) {
  if (settled === null) return <span className="text-muted-foreground">To credit</span>;
  const who = `${settled.by ? `${settled.by}, ` : ""}${dateTime(settled.at)}`;
  return settled.creditNoteNo === null ? (
    <OneLine text={`Not needed: ${settled.reason} (${who})`}>Not needed: {settled.reason}</OneLine>
  ) : (
    <span title={who}>
      <InvoiceLink invoiceNo={settled.creditNoteNo} />
    </span>
  );
}

function PutBackButton({ collection: c }: { readonly collection: PalletCollection }) {
  const settle = useAtomSet(settlePalletCollectionAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      disabled={busy}
      aria-label={`Put back the pallets on BOL ${c.despatchNo}`}
      onClick={async () => {
        setBusy(true);
        const exit = await settle({
          payload: { despatchNo: c.despatchNo, creditNoteNo: null, reason: null },
          reactivityKeys: [palletBalancesKey],
        });
        setBusy(false);
        if (Exit.isFailure(exit)) toast.error(describeExit(exit) ?? "Could not save it");
        else toast.success(`Pallets on BOL ${c.despatchNo} wait for a credit again`);
      }}
    >
      Put back
    </Button>
  );
}

const NOT_BILLED = "Not billed to them, or credited already";

/** What the pallets earn: those billed and not credited yet, at the price billed. */
function CreditDue({ collection: c }: { readonly collection: PalletCollection }) {
  const none = c.quantity - dueQty(c);
  const [first] = c.creditDue;
  const total = c.creditDue.reduce((sum, due) => sum + (due.value ?? 0), 0);
  return (
    <section aria-label="Credit due" className="bg-muted/50 grid gap-1 rounded-md p-3 text-sm">
      {c.creditDue.map((due, i) => (
        <p key={i}>
          Credit {qty(due.quantity)}
          {due.price !== null && ` at ${formatMoneyIn(due.price, due)}`} from invoice{" "}
          <InvoiceLink invoiceNo={due.invoiceNo} />
        </p>
      ))}
      {first &&
        first.value !== null &&
        c.creditDue.every((d) => d.currencyCode === first.currencyCode) && (
          <p className="font-medium">{formatMoneyIn(total, first)} before tax</p>
        )}
      {none > 0 && (
        <p className="text-muted-foreground">
          No credit for {first ? `the other ${qty(none)}` : qty(none)}: not billed to this customer,
          or credited already.
        </p>
      )}
    </section>
  );
}

function SettleDialog({
  collection: c,
  onClose,
}: {
  readonly collection: PalletCollection;
  readonly onClose: () => void;
}) {
  const id = useId();
  const save = useSave(
    settlePalletCollectionAtom,
    [palletBalancesKey],
    (exit) => describeExit(exit) ?? "Could not save it",
  );
  const due = dueQty(c);
  const suggested = due === 0 ? NOT_BILLED : "";
  const [mode, setMode] = useState<"credit" | "none">(due === 0 ? "none" : "credit");
  const [creditNoteNo, setCreditNoteNo] = useState("");
  const [reason, setReason] = useState(suggested);

  const run = async () => {
    const no = Number(creditNoteNo);
    if (mode === "credit" && (!Number.isInteger(no) || no <= 0)) {
      return save.refuse("Enter the credit note number.");
    }
    if (mode === "none" && reason.trim() === "") return save.refuse("Say why no credit is due.");
    const done = await save.run({
      despatchNo: c.despatchNo,
      creditNoteNo: mode === "credit" ? no : null,
      reason: mode === "none" ? reason.trim() : null,
    });
    if (!done) return;
    toast.success(`Pallets on BOL ${c.despatchNo} dealt with`);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !save.busy && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        dirty={creditNoteNo.trim() !== "" || reason !== suggested}
      >
        <DialogHead
          title={
            <>
              {qty(c.quantity)} {c.quantity === 1 ? "pallet" : "pallets"} back on BOL {c.despatchNo}
            </>
          }
        >
          {c.customerName}, {sizesText(c)}
        </DialogHead>
        <div className="grid gap-4">
          <CreditDue collection={c} />
          <div className="grid gap-2 text-sm">
            {(
              [
                ["credit", "They are on a credit note"],
                ["none", "No credit is due"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex items-center gap-2">
                <input
                  type="radio"
                  name={`${id}-mode`}
                  checked={mode === value}
                  onChange={() => setMode(value)}
                />
                {label}
              </label>
            ))}
          </div>
          {mode === "credit" ? (
            <FieldBox id={`${id}-credit`} label="Credit note number">
              <Input
                reads="text"
                id={`${id}-credit`}
                inputMode="numeric"
                value={creditNoteNo}
                onChange={(e) => setCreditNoteNo(e.target.value)}
              />
              {due > 0 && (
                <p className="text-muted-foreground text-xs">
                  Not raised yet? Open the invoice above and credit its pallets, then enter the
                  credit note's number here.
                </p>
              )}
            </FieldBox>
          ) : (
            <FieldBox id={`${id}-reason`} label="Why no credit is due">
              <Textarea
                id={`${id}-reason`}
                rows={2}
                maxLength={500}
                placeholder="e.g. The customer was never charged for them"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </FieldBox>
          )}
        </div>
        <Refusal message={save.error} plain />
        <DialogButtons
          onCancel={onClose}
          locked={save.busy}
          save="Save"
          busy={save.busy}
          onSave={run}
        />
      </DialogContent>
    </Dialog>
  );
}
