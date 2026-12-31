import type { PriceCurrency } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { ExternalLinkIcon, PackagePlusIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Code } from "@/components/app/page";
import { NewSpecDialog } from "@/components/specs/new-spec-dialog";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatMoneyIn } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BlankLineRow } from "./blank-line";
import { ChargesEditor } from "./charges-editor";
import { CELL, LINE_COLUMNS, LineCard } from "./line-card";
import { quantityOnOthers } from "./line-draft";
import type { EntryLines } from "./use-entry-lines";
import { WaitingLineRow } from "./waiting-line";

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
  const canApprove = useAccess().can("quotes.approve");
  /** Items made here this visit: pending, so they can't go on an order until approved. */
  const [created, setCreated] = useState<ReadonlyArray<string>>([]);
  /** Presses of "Add line": each puts the cursor on the empty line. */
  const [presses, setPresses] = useState(focusBlank ? 1 : 0);
  /** The line whose item was picked last, whose quantity is typed next. */
  const [picked, setPicked] = useState<number | null>(null);
  return (
    <>
      <section aria-label={title} className="bg-card shadow-card min-w-0 rounded-xl">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-(--panel-p) py-1.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="text-muted-foreground min-w-0 text-xs">{description}</p>}
        </div>
        <div
          aria-hidden
          className={`text-muted-foreground bg-muted/60 hidden border-y text-xs font-medium lg:grid ${LINE_COLUMNS}`}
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
                orderPo={orderPo}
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
              onPick={(item) => setPicked(entry.fillBlank(item))}
              onWait={entry.wait}
            />
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2 border-t px-(--panel-p) py-1.5">
          <NewItemButton
            customerCode={customerCode}
            onCreated={(specNo) => setCreated((prev) => [...prev, specNo])}
          />
          <Button
            type="button"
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
        {created.length > 0 && (
          <ul className="grid gap-1 border-t px-(--panel-p) py-2 text-xs" data-testid="new-items">
            {created.map((specNo) => (
              <li
                key={specNo}
                className="text-muted-foreground flex flex-wrap items-center gap-x-2"
              >
                <span>
                  Item <Code>{specNo}</Code> created, pending: add its board, route and prices
                  {canApprove
                    ? " and approve it, then add it with Add line."
                    : ", then add it with Add line and ask for its approval there."}
                </span>
                <Link
                  to="/specs/$specNo"
                  params={{ specNo }}
                  search={{}}
                  target="_blank"
                  className="text-brand inline-flex items-center gap-1 underline-offset-4 hover:underline"
                >
                  Open item {specNo}
                  <ExternalLinkIcon className="size-3" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ChargesEditor
        entry={entry}
        customerCode={customerCode}
        deliveryAddressId={deliveryAddressId}
        currency={currency}
      />

      {notice}

      <div className="bg-card/95 shadow-card sticky bottom-3 z-10 grid gap-2 rounded-xl border px-(--panel-p) py-1.5 backdrop-blur">
        {(entry.error ?? blocked) && (
          <p role="alert" className="text-destructive text-sm">
            {entry.error ?? blocked}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <Total
              label={`${count} line${count === 1 ? "" : "s"}`}
              value={entry.goods}
              currency={currency}
            />
            {entry.chargesValue !== 0 && (
              <Total label="Charges" value={entry.chargesValue} currency={currency} />
            )}
            <Total
              label="Total before tax"
              value={entry.goods + entry.chargesValue}
              currency={currency}
              strong
            />
          </dl>
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending || entry.pricing || count === 0 || Boolean(blocked)}
            >
              {pending ? "Saving…" : saveLabel}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * "New item": makes a pending item for the customer without leaving the order. It goes on an
 * order once it is approved (docs/departures.md, "Only approved and live specs are ordered").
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
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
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
}: {
  readonly label: string;
  readonly value: number;
  readonly currency: PriceCurrency;
  readonly strong?: boolean;
}) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={strong ? "font-semibold tabular" : "tabular"}>
        {formatMoneyIn(value, currency)}
      </dd>
    </div>
  );
}
