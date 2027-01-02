import { useAtomValue } from "@effect/atom-react";
import type { LoadTag } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { DownloadPdf, PdfFrame, usePdf, usePdfFrame } from "@/components/pdf/kit/print-view";
import {
  DocumentSkeleton,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import {
  aheadPallets,
  canBarcode,
  type LabelPallet,
  type LabelSheet,
  MAX_AHEAD_LABELS,
  MAX_COPIES,
} from "@/components/production/pallet-label-run";
import { makeLoadTagsPdf } from "@/components/production/production-pdf";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatInteger } from "@/lib/format";
import { loadTagsAtom } from "@/rpc/stock";

const TITLE = "Load tags";

interface Tag {
  readonly sheet: LabelSheet;
  readonly pallet: LabelPallet;
  readonly index: number;
  readonly count: number;
}

const placeNamed = (name: string) => ({
  name,
  lines: [],
  city: "",
  region: "",
  postcode: "",
  country: "",
  phone: "",
});

/**
 * What the barcode says: "P700". The letter tells a pallet from a count and from a job's number
 * wherever it is scanned. Tags printed before it had one say "700", and are read as well
 * (`palletNumber`).
 */
export const palletBarcode = (palletId: number) => `P${palletId}`;

const sheetOf = (tag: LoadTag): LabelSheet => ({
  ...tag,
  sample: null,
  deliveryAddress: tag.deliverTo === "" ? null : placeNamed(tag.deliverTo),
  invoiceAddress: null,
});

/**
 * Pallets that carry the same goods for the same order count together ("1 of 3"): pallets of
 * other goods in the same run are another load. A job's pallet counts among all its job's, as on
 * the job's own labels, so tags printed one at a time or after a split still tell them apart.
 */
const tagsOf = (rows: ReadonlyArray<LoadTag>, barcode: boolean): ReadonlyArray<Tag> => {
  const load = (t: LoadTag) => JSON.stringify([t.partNo, t.orderNo, t.lineNo, t.customerPo]);
  return rows.map((row) => {
    const together = rows.filter((other) => load(other) === load(row));
    return {
      sheet: sheetOf(row),
      pallet: {
        palletId: row.palletId,
        partNo: row.partNo,
        quantity: row.quantity,
        createdAt: row.createdAt,
        barcode: barcode ? palletBarcode(row.palletId) : undefined,
      },
      index: row.jobPallet?.no ?? together.indexOf(row) + 1,
      count: row.jobPallet?.of ?? together.length,
    };
  });
};

/**
 * Load tags for any pallets, whatever they came from: bought in, counted, adjusted or split
 * (a job's own pallets have their labels on the job), or typed by hand for a pallet that is not
 * in RL One at all. The same label as a job's, one to a letter page, with a barcode when ticked.
 */
export function LoadTagsPrint({
  palletIds,
  barcode,
  onBarcodeChange,
}: {
  /** The pallets to tag; null to type a tag. */
  readonly palletIds: ReadonlyArray<number> | null;
  readonly barcode: boolean;
  readonly onBarcodeChange: (barcode: boolean) => void;
}) {
  return palletIds === null ? (
    <TypedTags barcode={barcode} onBarcodeChange={onBarcodeChange} />
  ) : (
    <PalletTags palletIds={palletIds} barcode={barcode} onBarcodeChange={onBarcodeChange} />
  );
}

function BackToPallets() {
  return (
    <Link
      to="/stock/pallets"
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Finished stock
    </Link>
  );
}

function PalletTags({
  palletIds,
  barcode,
  onBarcodeChange,
}: {
  readonly palletIds: ReadonlyArray<number>;
  readonly barcode: boolean;
  readonly onBarcodeChange: (barcode: boolean) => void;
}) {
  const key = palletIds.join(",");
  const result = useAtomValue(useMemo(() => loadTagsAtom(palletIds), [key]));
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set());
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title={TITLE} back={<BackToPallets />}>
        {AsyncResult.isFailure(result) ? (
          <PrintNotice title="Can't print" reasons={["The pallets couldn't load."]} />
        ) : (
          <DocumentSkeleton />
        )}
      </PrintShell>
    );
  }
  const onHand = result.value.filter((t) => t.quantity > 0);
  const empty = palletIds.filter((id) => !onHand.some((t) => t.palletId === id));
  const tags = tagsOf(onHand, barcode).filter((t) => !skipped.has(t.pallet.palletId!));
  return (
    <TagRun
      tags={tags}
      barcode={barcode}
      onBarcodeChange={onBarcodeChange}
      nothing={
        onHand.length === 0 ? "These pallets have nothing left on them." : "Tick a pallet to tag."
      }
    >
      {onHand.length > 0 && (
        <fieldset className="bg-card shadow-card rounded-xl p-4 print:hidden">
          <legend className="sr-only">Pallets to tag</legend>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {onHand.map((t) => (
              <li key={t.palletId}>
                <Label className="font-normal">
                  <Checkbox
                    checked={!skipped.has(t.palletId)}
                    onCheckedChange={(v) => {
                      const next = new Set(skipped);
                      if (v === true) next.delete(t.palletId);
                      else next.add(t.palletId);
                      setSkipped(next);
                    }}
                  />
                  Pallet {t.palletId}
                  <span className="font-mono text-xs">{t.partNo}</span>
                  <span className="text-muted-foreground tabular">{formatInteger(t.quantity)}</span>
                </Label>
              </li>
            ))}
          </ul>
          {empty.length > 0 && (
            <p className="text-muted-foreground mt-2 text-sm">
              Nothing left on {empty.length === 1 ? "pallet" : "pallets"} {empty.join(", ")}.
            </p>
          )}
        </fieldset>
      )}
      <div className="flex justify-center print:hidden">
        <Link
          to="/stock/load-tags"
          className="text-primary text-sm underline-offset-4 hover:underline"
        >
          Type a tag by hand
        </Link>
      </div>
    </TagRun>
  );
}

const wholeOrNull = (text: string, max: number) => {
  const n = Number(text.trim());
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
};

const NO_TAG = {
  customer: "",
  customerPo: "",
  item: "",
  description: "",
  count: "1",
  quantity: "",
  last: "",
};

function TypedTags({
  barcode,
  onBarcodeChange,
}: {
  readonly barcode: boolean;
  readonly onBarcodeChange: (barcode: boolean) => void;
}) {
  const [typed, setTyped] = useState(NO_TAG);
  const item = typed.item.trim();
  const count = wholeOrNull(typed.count, MAX_AHEAD_LABELS);
  const quantity = wholeOrNull(typed.quantity, 10_000_000);
  const last = typed.last.trim() === "" ? quantity : wholeOrNull(typed.last, 10_000_000);
  const problem =
    item === "" && typed.description.trim() === ""
      ? "Enter the item or its description."
      : quantity === null
        ? "Quantity on each pallet: a whole number above 0."
        : count === null
          ? `Pallets: a whole number from 1 to ${MAX_AHEAD_LABELS}.`
          : last === null
            ? "Last pallet: a whole number above 0, or blank for a full one."
            : barcode && !canBarcode(item)
              ? "The barcode holds the item: up to 24 letters, digits and signs, no accents."
              : null;
  const sheet: LabelSheet = {
    woNo: null,
    orderNo: null,
    lineNo: null,
    sample: null,
    customerName: typed.customer.trim(),
    customerPo: typed.customerPo.trim(),
    customerRef: "",
    partNo: item,
    description: typed.description.trim(),
    length16ths: 0,
    width16ths: 0,
    depth16ths: 0,
    bundled: false,
    bundleQty: 0,
    deliveryAddress: null,
    invoiceAddress: null,
  };
  const tags: ReadonlyArray<Tag> =
    problem === null
      ? aheadPallets(item, count!, quantity!, last!).map((pallet, i) => ({
          sheet,
          pallet: { ...pallet, barcode: barcode ? item : undefined },
          index: i + 1,
          count: count!,
        }))
      : [];
  const box = (
    name: keyof typeof NO_TAG,
    text: string,
    className: string,
    placeholder?: string,
  ) => (
    <Label className={`grid gap-1.5 text-sm font-normal ${className}`}>
      {text}
      <Input
        value={typed[name]}
        placeholder={placeholder}
        {...(name === "count" || name === "quantity" || name === "last"
          ? { inputMode: "numeric" as const }
          : {})}
        onChange={(e) => setTyped({ ...typed, [name]: e.target.value })}
      />
    </Label>
  );
  return (
    <TagRun tags={tags} barcode={barcode} onBarcodeChange={onBarcodeChange} nothing={problem ?? ""}>
      <fieldset className="bg-card shadow-card flex flex-wrap items-end gap-4 rounded-xl p-4 print:hidden">
        <legend className="sr-only">What the tag says</legend>
        {box("customer", "Customer", "w-full sm:w-64")}
        {box("customerPo", "Customer PO", "w-full sm:w-40")}
        {box("item", "Item", "w-full sm:w-40")}
        {box("description", "Description", "w-full sm:w-72")}
        {box("quantity", "Quantity on each pallet", "w-40")}
        {box("count", "Pallets", "w-24")}
        {box("last", "Last pallet", "w-28", "Full")}
      </fieldset>
      <p className="text-muted-foreground text-center text-sm print:hidden">
        Typing a tag moves no stock. For a pallet already in stock, press Load tag beside it on
        Finished stock.
      </p>
    </TagRun>
  );
}

/** The tags as a PDF, with what decides how they print. */
function TagRun({
  tags,
  barcode,
  onBarcodeChange,
  nothing,
  children,
}: {
  readonly tags: ReadonlyArray<Tag>;
  readonly barcode: boolean;
  readonly onBarcodeChange: (barcode: boolean) => void;
  /** Why there is nothing to print. */
  readonly nothing: string;
  readonly children: React.ReactNode;
}) {
  const [blind, setBlind] = useState(false);
  const [copies, setCopies] = useState(1);
  const run = tags.flatMap((tag) => Array.from({ length: copies }, () => tag));
  const printKey = JSON.stringify([run, blind]);
  const make = useMemo(
    () => (run.length === 0 ? null : () => makeLoadTagsPdf(run, { blind })),
    [printKey],
  );
  const pdf = usePdf(make);
  const view = usePdfFrame(pdf);
  return (
    <PrintShell
      title={TITLE}
      back={<BackToPallets />}
      fileName={TITLE}
      actions={
        <>
          <Label className="text-sm font-normal">
            <Checkbox checked={barcode} onCheckedChange={(v) => onBarcodeChange(v === true)} />
            Barcode
          </Label>
          <Label className="text-sm font-normal">
            <Checkbox checked={blind} onCheckedChange={(v) => setBlind(v === true)} />
            Blind (no RL Packaging)
          </Label>
          <Label className="text-sm font-normal">
            Copies of each
            <Input
              type="number"
              min={1}
              max={MAX_COPIES}
              value={copies}
              onChange={(e) =>
                setCopies(
                  Math.min(MAX_COPIES, Math.max(1, Math.trunc(Number(e.target.value)) || 1)),
                )
              }
              className="w-16"
            />
          </Label>
          <DownloadPdf url={view.url} fileName={TITLE} />
          <PrintButton
            disabled={run.length === 0 || !view.ready}
            print={view.print}
            // A tag being typed must not print itself half written.
            printOnOpen={false}
            label={run.length === 1 ? "Print 1 tag" : `Print ${run.length} tags`}
          />
        </>
      }
    >
      {children}
      {run.length === 0 ? (
        <PrintNotice title="Nothing to print yet" reasons={[nothing]} />
      ) : (
        <PdfFrame pdf={pdf} frame={view.frame} onLoad={view.onLoad} title="Load tags PDF" />
      )}
    </PrintShell>
  );
}
