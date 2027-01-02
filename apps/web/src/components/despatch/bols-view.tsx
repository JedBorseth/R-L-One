import { useAtomSet } from "@effect/atom-react";
import {
  businessDate,
  DELIVERY_OUTCOME_LABELS,
  DespatchStatus,
  type DespatchSummary,
  type IsoDate,
  MAX_PROOFS_ON_FILE,
  type ProofStatus,
} from "@rl-one/domain";
import { ClientOnly } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArchiveIcon, CircleAlertIcon, FilesIcon, Loader2Icon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyMessage } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { ListRows } from "@/components/data-table/export-context";
import { MoreRowsToCome } from "@/components/data-table/growing";
import { DataTableLoadMore } from "@/components/data-table/infinite";
import { deliveryMethodText } from "@/components/delivery/delivery-terms";
import { PickAllBox, PickBox, usePicked } from "@/components/email/picked";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, DespatchLink, InvoiceLink, TripLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { OneLine } from "@/components/one-line";
import { PeriodFilter } from "@/components/period-filter";
import { LoadingRows } from "@/components/query-view";
import { StatusBadge, statusText } from "@/components/status-badge";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { cents } from "@/lib/csv";
import { describeCause } from "@/lib/errors";
import { date, dateTime, dateTimeForCsv, daysBetween, qty, todayIso } from "@/lib/format";
import { type PagedPayload, useInfiniteList } from "@/lib/paged-list";
import { openedLater } from "@/lib/preloadable";
import { despatchHistoryPaging, despatchKey, setProofOnFileAtom } from "@/rpc/despatch";
import { type BolsViewProps, CustomerFilter, positive } from "./bols-search";
import { PrintBolsButton } from "./despatch-notes-print";
import { invoiceIn } from "./model";

const ProofsDialog = openedLater(() => import("./proofs-dialog").then((m) => m.ProofsDialog));

/** Where a signed proof of delivery stands, when no file says when it came. */
const PROOF_TEXT: Record<ProofStatus, string> = {
  uploaded: "Uploaded",
  on_file: "On paper",
  missing: "Missing",
  not_needed: "Not needed",
};

const columns: ReadonlyArray<Column<DespatchSummary>> = [
  {
    header: "BOL",
    sort: (d) => d.despatchNo,
    cell: (d) => <DespatchLink despatchNo={d.despatchNo} />,
  },
  { header: "Date", sort: (d) => d.despatchDate, cell: (d) => date(d.despatchDate) },
  {
    header: "Code",
    sort: (d) => d.customerCode,
    cell: (d) => <CustomerLink code={d.customerCode} />,
  },
  {
    header: "Customer",
    className: "w-1/4",
    sort: (d) => d.customerName,
    cell: (d) => <OneLine fill>{d.customerName}</OneLine>,
  },
  {
    header: "Customer PO",
    priority: "phone",
    sort: (d) => d.customerPos[0],
    csv: (d) => d.customerPos.join(", "),
    cell: (d) => (
      <OneLine className="max-w-40">
        {d.customerPos.length > 0 ? d.customerPos.join(", ") : "—"}
      </OneLine>
    ),
  },
  {
    header: "Lines",
    priority: 3,
    sort: (d) => d.lineCount,
    cell: (d) => d.lineCount,
    numeric: true,
  },
  {
    header: "Quantity",
    priority: 2,
    sort: (d) => d.totalQuantity,
    cell: (d) => qty(d.totalQuantity),
    numeric: true,
  },
  {
    header: "Delivery",
    priority: 2,
    // Which carrier.
    manyLines: true,
    className: "min-w-24",
    sort: (d) => deliveryMethodText(d.deliveryMethod, d.haulier, d.supplierDelivers),
    cell: (d) => <>{deliveryMethodText(d.deliveryMethod, d.haulier, d.supplierDelivers)}</>,
  },
  {
    header: "Trip",
    priority: "phone",
    sort: (d) => d.tripNo,
    cell: (d) => (d.tripNo === null ? "—" : <TripLink tripNo={d.tripNo} tripDate={d.tripDate} />),
  },
  {
    header: "Invoice",
    sort: (d) => d.invoiceNo,
    cell: (d) => (d.invoiceNo ? <InvoiceLink invoiceNo={d.invoiceNo} /> : "—"),
  },
  {
    header: "Invoice status",
    priority: 2,
    sort: (d) => d.invoiceStatus,
    csv: (d) => d.invoiceStatus && statusText(d.invoiceStatus, "invoice"),
    cell: (d) => (d.invoiceStatus ? <StatusBadge kind="invoice" status={d.invoiceStatus} /> : "—"),
  },
  {
    header: "Invoice total",
    priority: 2,
    sort: (d) => d.invoiceTotal,
    csv: (d) => cents(d.invoiceTotal),
    cell: (d) => moneyIn(d.invoiceTotal, invoiceIn(d)),
    numeric: true,
  },
  {
    header: "Status",
    sort: (d) => d.status,
    csv: (d) => statusText(d.status, "despatch"),
    cell: (d) => <StatusBadge kind="despatch" status={d.status} />,
  },
  {
    header: "Proof of delivery",
    priority: 1,
    sort: (d) => d.proofUploadedAt,
    csv: (d) =>
      d.status !== "confirmed"
        ? null
        : d.proofUploadedAt
          ? dateTimeForCsv(d.proofUploadedAt)
          : PROOF_TEXT[d.proofStatus],
    cell: (d) =>
      d.status !== "confirmed" ? (
        "—"
      ) : d.proofUploadedAt ? (
        dateTime(d.proofUploadedAt)
      ) : d.proofStatus === "missing" ? (
        <span className="text-warning-ink font-medium">{PROOF_TEXT.missing}</span>
      ) : (
        PROOF_TEXT[d.proofStatus]
      ),
  },
];

/** Without `prices.view` the server sends no invoice totals. */
const columnsWithoutPrices = columns.filter((c) => c.header !== "Invoice total");

/** What went wrong, in the list of deliveries with a problem. */
const problemColumn: Column<DespatchSummary> = {
  header: "Problem",
  className: "w-1/4",
  sort: (d) => d.deliveryProblem?.outcome,
  csv: [
    {
      header: "Problem",
      value: (d) => d.deliveryProblem && DELIVERY_OUTCOME_LABELS[d.deliveryProblem.outcome],
    },
    { header: "Problem note", value: (d) => d.deliveryProblem?.note },
  ],
  cell: (d) =>
    d.deliveryProblem === null ? (
      "—"
    ) : (
      <OneLine fill>
        <span className="text-warning-ink font-medium">
          {DELIVERY_OUTCOME_LABELS[d.deliveryProblem.outcome]}
        </span>{" "}
        {d.deliveryProblem.note}
      </OneLine>
    ),
};
const withProblem = (all: ReadonlyArray<Column<DespatchSummary>>) => [
  ...all.slice(0, 4),
  problemColumn,
  ...all.slice(4),
];

/** "Today", "1 day", "3 days": how long goods have waited for the customer. */
const waitingText = (since: Date) => {
  const days = daysBetween(businessDate(since), todayIso());
  return days <= 0 ? "Today" : `${days} ${days === 1 ? "day" : "days"}`;
};

/** How long a pickup has been ready, in the list of those not collected. */
const waitingColumn: Column<DespatchSummary> = {
  header: "Waiting",
  sort: (d) => d.readyForPickupAt,
  csv: [
    {
      header: "Ready since",
      value: (d) => d.readyForPickupAt && dateTimeForCsv(d.readyForPickupAt),
    },
    { header: "Waiting", value: (d) => d.readyForPickupAt && waitingText(d.readyForPickupAt) },
  ],
  cell: (d) =>
    d.readyForPickupAt === null ? (
      "—"
    ) : (
      <span title={`Ready since ${dateTime(d.readyForPickupAt)}`} className="font-medium">
        {waitingText(d.readyForPickupAt)}
      </span>
    ),
};
const withWaiting = (all: ReadonlyArray<Column<DespatchSummary>>) => [
  ...all.slice(0, 4),
  waitingColumn,
  ...all.slice(4),
];

/** Every BOL, newest first, a row each. */
export function BolsView({ search, setSearch }: BolsViewProps) {
  return (
    <div className="space-y-4">
      <FilterBar>
        <SearchFilter
          label="Search"
          placeholder="BOL, PO, invoice, name"
          value={search.q ?? ""}
          onChange={(q) => setSearch({ q: q.trim() || undefined })}
        />
        <CustomerFilter search={search} setSearch={setSearch} />
        <SelectFilter
          label="Status"
          value={search.status}
          options={DespatchStatus.literals}
          onChange={(status) => setSearch({ status })}
        />
        <SearchFilter
          label="Sales order"
          placeholder="Order number"
          className="grid w-full gap-1.5 sm:w-36"
          value={search.order ? String(search.order) : ""}
          onChange={(order) => setSearch({ order: positive(order) })}
        />
        <DateFilter label="From" value={search.from} onChange={(from) => setSearch({ from })} />
        <DateFilter label="To" value={search.to} onChange={(to) => setSearch({ to })} />
        <PeriodFilter
          from={search.from}
          to={search.to}
          onChange={setSearch}
          onClear={() => setSearch({ from: undefined, to: undefined })}
        />
        <SelectFilter
          label="Proof of delivery"
          value={search.proof}
          options={[["missing", "Missing"]]}
          onChange={(proof) => setSearch({ proof })}
        />
        <SelectFilter
          label="Delivery problem"
          value={search.problem}
          options={[["open", "To deal with"]]}
          onChange={(problem) => setSearch({ problem })}
        />
        <SelectFilter
          label="Pickup"
          value={search.pickup}
          options={[["waiting", "Ready, not collected"]]}
          onChange={(pickup) => setSearch({ pickup })}
        />
      </FilterBar>
      <ClientOnly fallback={<LoadingRows />}>
        <Bols search={search} />
      </ClientOnly>
    </div>
  );
}

/** The BOLs that print: a cancelled one shipped nothing. */
const printable = (rows: ReadonlyArray<DespatchSummary>) =>
  rows.filter((d) => d.status !== "cancelled").map((d) => d.despatchNo);

/** A tick on each BOL, to print those together or mark their signed copies on file. */
const pickColumn = (
  rows: ReadonlyArray<DespatchSummary>,
  picked: ReadonlySet<number>,
  pick: ReturnType<typeof usePicked>["pick"],
): Column<DespatchSummary> => ({
  header: (
    <PickAllBox label="Tick all BOLs listed" nos={printable(rows)} picked={picked} pick={pick} />
  ),
  className: "w-8",
  keep: true,
  cell: (d) => (
    <PickBox
      label={`Tick BOL ${d.despatchNo}`}
      no={d.despatchNo}
      disabled={d.status === "cancelled"}
      picked={picked}
      pick={pick}
    />
  ),
});

function Bols({ search }: Pick<BolsViewProps, "search">) {
  const { can, canCall } = useAccess();
  const prices = can("prices.view");
  const clearing = search.proof === "missing" && canCall("setProofOnFile");
  const { picked, pick, clear } = usePicked();
  const { q, customer, status, order, from, to, proof, problem, pickup } = search;
  // The whole list is every BOL there is: only a part of it can print in one go.
  const narrowed = [q, customer, order, from, to, proof, problem, pickup].some(Boolean);
  const payload = useMemo(
    (): PagedPayload<"pageDespatches"> => ({
      ...(q ? { search: q } : {}),
      ...(customer ? { customerCode: customer.toUpperCase() } : {}),
      ...(status ? { statuses: [status] } : {}),
      ...(order ? { orderNo: order } : {}),
      ...(from ? { from: from as IsoDate } : {}),
      ...(to ? { to: to as IsoDate } : {}),
      ...(proof === "missing" ? { missingProof: true } : {}),
      ...(problem === "open" ? { openProblem: true } : {}),
      // The longest wait first: those the customer has most likely forgotten.
      ...(pickup === "waiting"
        ? { readyForPickup: true, sort: { by: "despatchDate" as const, desc: false } }
        : {}),
    }),
    [q, customer, status, order, from, to, proof, problem, pickup],
  );
  const seen = prices ? columns : columnsWithoutPrices;
  const list = useInfiniteList("pageDespatches", payload, despatchHistoryPaging);
  return AsyncResult.builder(list.result)
    .onInitial(() => <LoadingRows />)
    .onFailure((cause) => (
      <EmptyMessage
        icon={CircleAlertIcon}
        title="Couldn't load the BOLs"
        description={describeCause(cause)}
      />
    ))
    .onSuccess(({ rows }) => (
      <>
        <div className="flex flex-wrap items-center gap-2">
          {clearing && (
            <ClearProofs
              // Only what is on screen: a BOL that has left the list is no longer counted.
              ticked={rows.filter((d) => picked.has(d.despatchNo)).map((d) => d.despatchNo)}
              onDone={clear}
            />
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {picked.size > 0 ? (
              <>
                <Button variant="ghost" onClick={clear}>
                  Clear {picked.size} ticked
                </Button>
                <PrintBolsButton despatchNos={[...picked]} />
              </>
            ) : narrowed || !list.hasMore ? (
              <PrintBolsButton
                despatchNos={printable(rows)}
                {...(list.hasMore
                  ? { fetchAll: async (onProgress) => printable(await list.fetchAll(onProgress)) }
                  : {})}
              />
            ) : (
              <p className="text-muted-foreground text-sm">
                To print several, tick them or narrow the list down.
              </p>
            )}
          </div>
        </div>
        <ListRows value={list}>
          <MoreRowsToCome value={list.hasMore}>
            <DataTable
              rows={rows}
              exportAs="bols"
              columns={[
                pickColumn(rows, picked, pick),
                ...(problem === "open"
                  ? withProblem(seen)
                  : pickup === "waiting"
                    ? withWaiting(seen)
                    : seen),
              ]}
              rowKey={(d) => d.despatchNo}
              linkRows
              empty="No BOLs match."
            />
          </MoreRowsToCome>
        </ListRows>
        {rows.length > 0 && <DataTableLoadMore list={list} noun="BOLs" />}
      </>
    ))
    .render();
}

/** Clears many missing proofs at once: scans dropped together, or copies already filed on paper. */
function ClearProofs({
  ticked,
  onDone,
}: {
  readonly ticked: ReadonlyArray<number>;
  readonly onDone: () => void;
}) {
  const setOnFile = useAtomSet(setProofOnFileAtom, { mode: "promiseExit" });
  const mayUpload = useAccess().canCall("uploadProofOfDelivery");
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const mark = async (despatchNos: ReadonlyArray<number>, onFile: boolean) => {
    setBusy(true);
    const exit = await setOnFile({
      payload: { despatchNos: [...despatchNos], onFile },
      reactivityKeys: [despatchKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      toast.error(mutationErrorMessage(exit.cause));
      return;
    }
    const { changed } = exit.value;
    const bols = changed.length === 1 ? "1 BOL" : `${changed.length} BOLs`;
    if (!onFile) toast.success(`${bols} missing a proof of delivery again`);
    else {
      onDone();
      toast.success(`Signed copy on file for ${bols}`, {
        ...(changed.length > 0
          ? { action: { label: "Undo", onClick: () => void mark(changed, false) } }
          : {}),
      });
    }
  };
  const many = ticked.length > MAX_PROOFS_ON_FILE;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {mayUpload && (
        <Button variant="outline" size="sm" onClick={() => setUploading(true)}>
          <FilesIcon />
          Upload signed BOLs…
        </Button>
      )}
      <Button
        variant="outline"
        size="sm"
        disabled={busy || ticked.length === 0 || many}
        onClick={() => void mark(ticked, true)}
      >
        {busy ? <Loader2Icon className="animate-spin" /> : <ArchiveIcon />}
        Signed copy on file{ticked.length > 0 && ` (${ticked.length})`}
      </Button>
      <p className="text-muted-foreground text-xs">
        {many
          ? `At most ${MAX_PROOFS_ON_FILE} at a time.`
          : "Tick the BOLs whose signed copy is in the filing cabinet."}
      </p>
      <ProofsDialog open={uploading} onOpenChange={setUploading} />
    </div>
  );
}
