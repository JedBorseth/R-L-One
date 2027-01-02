import type { OrderItem, PriceCurrency } from "@rl-one/domain";
import { PackagePlusIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Refusal } from "@/components/refusal";

import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatMoneyIn } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { cn } from "@/lib/utils";
import { BlankLineRow } from "./blank-line";
import { ChargesEditor } from "./charges-editor";
import { CELL, LineCard, lineColumns } from "./line-card";
import { quantityOnOthers } from "./line-draft";
import { type WaitingItem, WaitingItems } from "./new-items";
import type { EntryLines } from "./use-entry-lines";
import { WaitingLineRow } from "./waiting-line";

const NewSpecDialog = openedLater(() =>
  import("@/components/specs/new-spec-dialog").then((m) => m.NewSpecDialog),
);

/**
 * The lines, charges, totals and save button a new order and lines added to a saved one share.
 * "Add line" puts an empty line at the foot of them, ready to type.
 */
export function LinesEditor({
  entry,
  title = "Lines",
  description,
  customerCode,
  currency,
  orderNo,
  deliveryAddressId,
  orderDate,
  orderPo,
  focusBlank = false,
  firstNumber = 1,
  taken = [],
  blocked,
  notice,
  pending,
  saveLabel,
  onCancel,
}: {
  readonly entry: EntryLines;
  /** What the lines are called where the order's own are on the page too. */
  readonly title?: string;
  readonly description?: ReactNode;
  readonly customerCode: string;
  /** The currency the order is in: the order's, else the customer's (docs/sales.md). */
  readonly currency: PriceCurrency;
  /** The saved order lines are added to: priced in its currency at its rate. */
  readonly orderNo?: number;
  readonly deliveryAddressId: number | null;
  readonly orderDate: string;
  /** The saved order's customer PO: the lines take it. */
  readonly orderPo?: string | undefined;
  /** Opens with the cursor on the empty line, for a form opened to add one. */
  readonly focusBlank?: boolean;
  /** The number the first new line will take. */
  readonly firstNumber?: number;
  /** Part numbers already on the saved order. */
  readonly taken?: ReadonlyArray<string>;
  /** Why nothing can be saved for this customer, if so. */
  readonly blocked?: string | null;
  /** What saving also changes, shown above the save button. */
  readonly notice?: ReactNode;
  readonly pending: boolean;
  readonly saveLabel: string;
  readonly onCancel: () => void;
}) {
  const used = new Set([...taken, ...entry.lines.map((l) => l.item.partNo)]);
  const count = entry.lines.length;
  /** Items made here, or picked before they were approved: each joins the order once it is. */
  const [waiting, setWaiting] = useState<ReadonlyArray<WaitingItem>>([]);
  const [settingUp, setSettingUp] = useState<string | null>(null);
  const stopWaiting = (specNo: string) => {
    setWaiting((prev) => prev.filter((w) => w.specNo !== specNo));
    setSettingUp((prev) => (prev === specNo ? null : prev));
  };
  const waitFor = (item: WaitingItem) => {
    setWaiting((prev) => [...prev.filter((w) => w.specNo !== item.specNo), item]);
    setSettingUp(item.specNo);
  };
  /** Presses of "Add line": each puts the cursor on the empty line. */
  const [presses, setPresses] = useState(focusBlank ? 1 : 0);
  /** The line whose item was picked last, whose quantity is typed next. */
  const [picked, setPicked] = useState<number | null>(null);
  const columns = lineColumns(currency.currencyCode);
  const fill = useRef(entry.fillBlank);
  useEffect(() => {
    fill.current = entry.fillBlank;
  });
  const onReady = useCallback((item: OrderItem) => {
    setPicked(fill.current(item));
    setWaiting((prev) => prev.filter((w) => w.specNo !== item.specNo));
    setSettingUp((prev) => (prev === item.specNo ? null : prev));
  }, []);
  return (
    <>
      <section aria-label={title} className="bg-card shadow-card min-w-0 rounded-xl">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-(--panel-p) py-1.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="text-muted-foreground min-w-0 text-xs">{description}</p>}
        </div>
        <div
          aria-hidden
          className={`text-muted-foreground bg-muted/60 hidden border-y text-xs font-medium lg:grid ${columns}`}
        >
          {["#", "Item", "Quantity", "Due date", "Price", "Value", "Last ordered", ""].map(
            (title, i) => (
              <span key={title || i} className={cn(CELL, i === 5 && "justify-end")}>
                {title}
              </span>
            ),
          )}
        </div>
        {count === 0 && entry.waiting.length === 0 && entry.blank === null ? (
          <p className="text-muted-foreground flex items-center gap-2 border-t px-(--panel-p) py-2 text-sm lg:border-t-0">
            <PackagePlusIcon className="size-4 shrink-0" aria-hidden />
            No lines yet: add the customer's approved or live items.
          </p>
        ) : (
          <div className="divide-foreground/10 divide-y border-t lg:border-t-0">
            {entry.lines.map((line, i) => (
              <LineCard
                key={line.key}
                line={line}
                number={firstNumber + i}
                customerCode={customerCode}
                {...(orderNo === undefined ? {} : { orderNo })}
                deliveryAddressId={deliveryAddressId}
                orderDate={orderDate}
                orderDueOn={orderNo === undefined ? entry.proposedDue : undefined}
                orderPo={orderPo}
                columns={columns}
                currency={currency}
                focus={line.key === picked}
                otherQuantity={quantityOnOthers(line, entry.lines)}
                problem={entry.problemOf(line)}
                onChange={entry.update}
                onRemove={entry.remove}
                onPriced={entry.priced}
              />
            ))}
            {entry.waiting.map((line, i) => (
              <WaitingLineRow
                key={line.key}
                entry={entry}
                line={line}
                number={firstNumber + count + i}
                customerCode={customerCode}
                orderNo={orderNo}
                columns={columns}
                onReady={(item) => {
                  entry.approved(line, item);
                  toast.success(`Item ${line.number} is approved: its line is ready`);
                }}
              />
            ))}
            <BlankLineRow
              entry={entry}
              number={firstNumber + count + entry.waiting.length}
              customerCode={customerCode}
              orderNo={orderNo}
              taken={used}
              focus={presses}
              columns={columns}
              onSetUp={waitFor}
              onPick={(item) => setPicked(entry.fillBlank(item))}
              onWait={entry.wait}
            />
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t px-(--panel-p) py-1.5">
          <NewItemButton
            customerCode={customerCode}
            onCreated={(specNo) => waitFor({ specNo, versionNo: 1 })}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              entry.addBlank();
              setPresses((n) => n + 1);
            }}
          >
            <PlusIcon />
            Add line
          </Button>
        </div>
        <WaitingItems
          items={waiting}
          customerCode={customerCode}
          orderNo={orderNo}
          open={settingUp}
          onOpen={setSettingUp}
          onReady={onReady}
          onRemove={stopWaiting}
        />
      </section>

      <ChargesEditor
        entry={entry}
        customerCode={customerCode}
        deliveryAddressId={deliveryAddressId}
        currency={currency}
      />

      {notice}

      {/* Over a panel's heading and buttons (z-13), which scroll under it. */}
      <div className="bg-card/95 shadow-card sticky bottom-3 z-15 grid gap-2 rounded-xl border px-(--panel-p) py-1.5 backdrop-blur">
        {pending && <StillSaving />}
        <Refusal message={entry.error} plain />
        {blocked && (
          <p role="alert" className="text-destructive text-sm">
            {blocked}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <Total
              label={`${count} line${count === 1 ? "" : "s"}`}
              value={entry.goods}
              currency={currency}
              working={entry.pricing}
            />
            {entry.chargesValue !== 0 && (
              <Total label="Charges" value={entry.chargesValue} currency={currency} />
            )}
            <Total
              label="Total before tax"
              value={entry.goods + entry.chargesValue}
              currency={currency}
              working={entry.pricing}
              strong
            />
          </dl>
          <div className="flex items-center gap-2">
            {count + entry.waiting.length === 0 && !pending && !blocked && (
              <p className="text-muted-foreground text-sm">Add a line first.</p>
            )}
            <Button variant="ghost" onClick={onCancel} disabled={pending}>
              Cancel
            </Button>
            <Button
              type="submit"
              // With only lines waiting for approval, pressing it says what they wait for.
              disabled={
                pending || entry.pricing || count + entry.waiting.length === 0 || Boolean(blocked)
              }
            >
              {pending ? "Saving…" : saveLabel}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}

/** After this long a save is not just slow: it is waiting for someone else's to finish. */
const SLOW_SAVE_MS = 6_000;

/** Says why "Saving…" is taking so long, so nobody leaves the page and enters it again. */
function StillSaving() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_SAVE_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!slow) return null;
  return (
    <p role="status" className="text-muted-foreground text-sm">
      Still saving. It may be waiting for another save to finish. Keep this page open: closing it
      doesn't tell you whether the order was saved.
    </p>
  );
}

/**
 * "New item": makes a pending item for the customer without leaving the order. It goes on the
 * order once it is approved (`WaitingItems`; docs/departures.md, "Only approved and live specs
 * are ordered").
 */
function NewItemButton({
  customerCode,
  onCreated,
}: {
  readonly customerCode: string;
  readonly onCreated: (specNo: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!useAccess().canCall("createSpec")) return null;
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <PackagePlusIcon />
        New item
      </Button>
      <NewSpecDialog
        open={open}
        onOpenChange={setOpen}
        customerCode={customerCode}
        onCreated={onCreated}
      />
    </>
  );
}

function Total({
  label,
  value,
  currency,
  strong = false,
  working = false,
}: {
  readonly label: string;
  readonly value: number;
  readonly currency: PriceCurrency;
  readonly strong?: boolean;
  /** A line is still being priced, so the sum so far is not the total. */
  readonly working?: boolean;
}) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? "font-semibold tabular" : "tabular"}>
        {working ? (
          <span className="text-muted-foreground font-normal">Working out…</span>
        ) : (
          formatMoneyIn(value, currency)
        )}
      </dd>
    </div>
  );
}
