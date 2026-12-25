import { useAtomValue } from "@effect/atom-react";
import type { JobSheet } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type CSSProperties, type ReactNode, useState } from "react";
import { ItemFlags } from "@/components/item-flags";
import {
  Barcode,
  DocumentSkeleton,
  LABEL_PAGE,
  LABEL_PRINT_SCALE,
  PrintButton,
  PrintNotice,
  PrintShell,
} from "@/components/print/print-page";
import { PrinterReminder } from "@/components/print/printer-reminder";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, formatInteger } from "@/lib/format";
import { jobSheetQuery } from "@/rpc/production";

/**
 * Production tags (Trello card 103): a tag on each pallet of work in process, so it can be
 * followed from station to station. It is a label only: printing one makes no pallet and moves
 * no stock, and nobody scans it at each move (pallets are tracked only for finished boxes,
 * Trello card 71). It is drawn unlike the finished-goods pallet label, with a striped band
 * saying it is not for shipping, so work in process is never loaded by mistake.
 */

/** The most tags printed at once. */
export const MAX_TAGS = 50;

export interface TagRun {
  /** How many pallets, one tag each. */
  readonly pallets: number;
  /** The quantity on each pallet; null to write it in. */
  readonly each: number | null;
  /** The quantity on the last pallet, when it differs. */
  readonly last: number | null;
  /** The job's step the work comes off (`seq`); the next step is where it goes. */
  readonly seq: number | null;
}

/** Where the work goes next: the step after `seq`, or the first one not done. */
export const nextPlace = (sheet: JobSheet, seq: number | null) => {
  const next =
    seq === null
      ? sheet.operations.find((o) => o.completedAt === null)
      : sheet.operations.find((o) => o.seq > seq);
  if (!next) return { code: "Stock", description: "Book to stock" };
  if (next.outsideProcess !== null) return { code: "Outwork", description: next.outsideProcess };
  return { code: next.machineCode, description: next.machineDescription };
};

const fromPlace = (sheet: JobSheet, seq: number | null) =>
  seq === null ? null : (sheet.operations.find((o) => o.seq === seq)?.machineCode ?? null);

/** One production tag, 4 x 6 inches on screen, enlarged to fill a letter page in print. */
export function ProductionTag({
  sheet,
  index,
  count,
  quantity,
  seq,
}: {
  readonly sheet: JobSheet;
  readonly index: number;
  readonly count: number;
  readonly quantity: number | null;
  readonly seq: number | null;
}) {
  const next = nextPlace(sheet, seq);
  const from = fromPlace(sheet, seq);
  const item = sheet.specNo !== null ? itemNumber(sheet.specNo, sheet.versionNo) : sheet.partNo;
  return (
    <article
      aria-label={`Production tag ${index} of ${count}`}
      data-testid="production-tag"
      className="print-document bg-card text-card-foreground shadow-card flex h-[6in] w-[4in] shrink-0 flex-col overflow-hidden rounded-md border-[6px] border-black text-[11px] leading-tight print:mx-auto print:rounded-none print:shadow-none print:[zoom:var(--label-scale)]"
      style={{ "--label-scale": LABEL_PRINT_SCALE } as CSSProperties}
    >
      {/* Black and white stripes: nothing like the finished-goods label, even photocopied. */}
      <div
        className="flex h-[0.55in] shrink-0 items-center justify-center bg-white [print-color-adjust:exact]"
        style={{
          backgroundImage: "repeating-linear-gradient(135deg, #000 0 14px, #fff 14px 28px)",
        }}
      >
        <span className="bg-white px-2 py-0.5 text-[13px] font-extrabold tracking-[0.08em] text-black uppercase">
          Work in process · not for shipping
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 px-[0.16in] pt-[0.08in] pb-[0.1in]">
        <header className="flex items-start justify-between gap-2 border-b-2 border-black pb-1">
          <div className="leading-none">
            <Caption>Production tag · Job</Caption>
            <div className="font-mono text-[44px] font-extrabold tracking-[-0.02em]">
              {sheet.woNo}
            </div>
          </div>
          <div className="text-right leading-none">
            <Caption>Pallet</Caption>
            <div className="text-4xl font-extrabold whitespace-nowrap tabular">
              {index} <span className="text-xl font-bold">of</span> {count}
            </div>
          </div>
        </header>

        {/* Where it goes: read from the seat of a forklift. */}
        <section className="rounded-sm bg-black px-2 py-1 text-white [print-color-adjust:exact]">
          <div className="text-[11px] font-bold tracking-[0.06em] uppercase">
            Next{from && <span className="font-semibold opacity-80"> · from {from}</span>}
          </div>
          <div className="truncate font-mono text-[40px] leading-none font-extrabold">
            {next.code}
          </div>
          {next.description && (
            <div className="truncate text-sm font-semibold">{next.description}</div>
          )}
        </section>

        <section className="grid grid-cols-2 gap-x-2 gap-y-1">
          <Field label="Item" mono>
            {item}
          </Field>
          <Field label="Due">{formatDate(sheet.dueOn)}</Field>
          <div className="col-span-2 min-w-0">
            <Field label="Customer">{sheet.customerName ?? "Stock job"}</Field>
          </div>
          <div className="col-span-2 min-w-0">
            <Field label="Customer PO">{sheet.customerPo || "—"}</Field>
          </div>
        </section>
        <ItemFlags ids={sheet.flagIds} variant="print" className="text-[13px]" />

        <section className="mt-auto flex items-end justify-between gap-2 border-t-2 border-black pt-1">
          <div className="min-w-0">
            <Caption>Quantity on pallet</Caption>
            {quantity === null ? (
              <div className="mt-6 h-0 w-[1.6in] border-b-2 border-black">
                <span className="sr-only">Write in</span>
              </div>
            ) : (
              <div className="text-5xl leading-none font-extrabold tabular">
                {formatInteger(quantity)}
              </div>
            )}
          </div>
          {/* The job sheet's code: a tablet's scanner opens the job from it. */}
          <Barcode value={String(sheet.woNo)} showText={false} className="h-[0.6in] w-[1.6in]" />
        </section>
      </div>
    </article>
  );
}

function Caption({ children }: { readonly children: ReactNode }) {
  return <div className="text-[11px] font-bold tracking-[0.06em] uppercase">{children}</div>;
}

function Field({
  label,
  mono = false,
  children,
}: {
  readonly label: string;
  readonly mono?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <Caption>{label}</Caption>
      <div className={`truncate text-lg leading-tight font-extrabold ${mono ? "font-mono" : ""}`}>
        {children}
      </div>
    </div>
  );
}

/** The tags' quantities: `each` on every pallet, `last` on the last when given. */
export const tagQuantities = (run: TagRun): ReadonlyArray<number | null> =>
  Array.from({ length: run.pallets }, (_, i) =>
    i === run.pallets - 1 && run.last !== null ? run.last : run.each,
  );

const whole = (text: string, max: number) => {
  const n = Number(text.trim());
  return Number.isInteger(n) && n > 0 && n <= max ? n : null;
};

/** Left blank on purpose, not something the browser can't read as a number. */
const isEmptyBox = (box: HTMLInputElement) => box.value === "" && !box.validity.badInput;

/** The print page: how many pallets and how many on each, then the tags, one to a page. */
export function ProductionTagsPrint({
  woNo,
  run,
  back,
  autoPrint,
  onRunChange,
}: {
  readonly woNo: number;
  readonly run: TagRun;
  readonly back: ReactNode;
  readonly autoPrint: boolean;
  readonly onRunChange: (run: TagRun) => void;
}) {
  const result = useAtomValue(jobSheetQuery(woNo));
  // The boxes that can't be read: the tags still show the last good figures, so none print.
  const [bad, setBad] = useState<ReadonlySet<keyof TagRun>>(new Set());
  const mark = (field: keyof TagRun, isBad: boolean) =>
    setBad((was) => {
      const next = new Set(was);
      if (isBad) next.add(field);
      else next.delete(field);
      return next;
    });
  const title = `Production tags for job ${woNo}`;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Can't print" reasons={[`Job ${woNo} was not found.`]} />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const sheet = result.value;
  const quantities = tagQuantities(run);
  return (
    <PrintShell
      title={title}
      back={back}
      page={LABEL_PAGE}
      fileName={`Production tags ${woNo}`}
      actions={
        <>
          <Label className="text-sm font-normal">
            Pallets
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_TAGS}
              className="h-9 w-20"
              aria-label="Pallets"
              aria-invalid={bad.has("pallets") || undefined}
              defaultValue={run.pallets}
              onChange={(e) => {
                const pallets = whole(e.target.value, MAX_TAGS);
                mark("pallets", pallets === null);
                if (pallets !== null) onRunChange({ ...run, pallets });
              }}
            />
          </Label>
          <Label className="text-sm font-normal">
            On each
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              className="h-9 w-28"
              aria-label="Quantity on each pallet"
              aria-invalid={bad.has("each") || undefined}
              placeholder="Write in"
              defaultValue={run.each ?? ""}
              onChange={(e) => {
                const each = whole(e.target.value, 10_000_000);
                mark("each", each === null && !isEmptyBox(e.target));
                onRunChange({ ...run, each });
              }}
            />
          </Label>
          <Label className="text-sm font-normal">
            On the last
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              className="h-9 w-28"
              aria-label="Quantity on the last pallet"
              aria-invalid={bad.has("last") || undefined}
              placeholder="Same"
              defaultValue={run.last ?? ""}
              onChange={(e) => {
                const last = whole(e.target.value, 10_000_000);
                mark("last", last === null && !isEmptyBox(e.target));
                onRunChange({ ...run, last });
              }}
            />
          </Label>
          <PrinterReminder use="tag" />
          <PrintButton autoPrint={autoPrint} disabled={bad.size > 0} />
        </>
      }
    >
      {bad.size > 0 && (
        <p role="alert" className="text-critical-ink text-sm print:hidden">
          {bad.has("pallets")
            ? `Pallets: a whole number from 1 to ${MAX_TAGS}. Print more in another run.`
            : "Quantities are whole numbers above 0, or blank to write in."}
        </p>
      )}
      <p className="text-muted-foreground text-sm print:hidden">
        A label only: printing tags changes no stock. Finished boxes get their pallet labels when
        they are booked to stock.
      </p>
      <div className="flex flex-wrap justify-center gap-6 print:block">
        {quantities.map((quantity, i) => (
          <div
            // Tags have no identity of their own; the index is their place in the run.
            key={i}
            className={i < quantities.length - 1 ? "print:break-after-page" : undefined}
          >
            <ProductionTag
              sheet={sheet}
              index={i + 1}
              count={quantities.length}
              quantity={quantity}
              seq={run.seq}
            />
          </div>
        ))}
      </div>
    </PrintShell>
  );
}
