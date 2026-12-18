import { useAtomValue } from "@effect/atom-react";
import type {
  IsoDate,
  LinePriceOption,
  OrderLinePreview,
  PreviewOrderLineInput,
  SalesOrderEntryType,
} from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ChevronDownIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Code, StatusBadge } from "@/components/app/page";
import { CallOffRows, callOffTotal } from "@/components/orders/call-off-rows";
import { LastOrderNote } from "@/components/orders/last-order-note";
import { MinimumWarning } from "@/components/orders/minimum-warning";
import { orderTypeLabel } from "@/components/orders/order-status";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { type PriceUnits, usePriceUnits } from "@/hooks/use-price-units";
import { useSettled } from "@/hooks/use-settled";
import { useAccess } from "@/lib/access";
import { formatExchangeRate, formatInteger, formatMoneyIn } from "@/lib/format";
import { cn } from "@/lib/utils";
import { orderLinePreviewQuery } from "@/rpc/order-entry";
import { itemSize, StockItemBadge } from "./item-picker";
import {
  isDate,
  type LineDraft,
  makesJob,
  optionAt,
  optionLabel,
  parsePrice,
  parseQuantity,
  rollBackOf,
} from "./line-draft";
import { lineElementId } from "./use-entry-lines";

const notAsked = Atom.make(AsyncResult.initial<OrderLinePreview>());

/** The line table's columns on a wide screen: #, item, quantity, due, price, value, buttons. */
export const LINE_COLUMNS = "lg:grid-cols-[1.25rem_minmax(0,1fr)_5.5rem_8.5rem_6rem_6.5rem_3.5rem]";

/** "each", "per 1,000", "for the lot": what the typed price is for. */
const priceUnit = (units: PriceUnits, code: string) => {
  const per = units.perValue(code);
  return per === 0 ? "for the lot" : per === 1 ? "each" : `per ${formatInteger(per)}`;
};

/** One order line being entered: what, how many, when, and the price with its source. */
export function LineCard({
  line,
  number,
  customerCode,
  orderNo,
  deliveryAddressId,
  orderDate,
  problem,
  onChange,
  onRemove,
  onPriced,
}: {
  readonly line: LineDraft;
  readonly number: number;
  /** Who is ordering: a stock item is priced with their price list. */
  readonly customerCode: string;
  /** The saved order the line is added to: priced in its currency at its rate. */
  readonly orderNo?: number;
  readonly deliveryAddressId: number | null;
  readonly orderDate: string;
  readonly problem: string | null;
  readonly onChange: (key: number, patch: Partial<LineDraft>) => void;
  readonly onRemove: (key: number) => void;
  /** The price for exactly what is typed, or null while it is being worked out. */
  readonly onPriced: (key: number, preview: OrderLinePreview | null, failed: boolean) => void;
}) {
  const id = useId();
  const units = usePriceUnits();
  const { unitPrice } = units;
  /** Rolling an increase back changes a selling price on file, so it needs `prices.edit`. */
  const canRollBack = useAccess().can("prices.edit");
  const { item, key } = line;
  const change = (patch: Partial<LineDraft>) => onChange(key, patch);
  const [more, setMore] = useState(false);
  /** The latest answer, kept on show while the next one loads. */
  const [last, setLast] = useState<OrderLinePreview | null>(null);

  const rolledBack = rollBackOf(line, last);
  const typed = line.priceText === null ? undefined : parsePrice(line.priceText);
  const asked = rolledBack ? rolledBack.priceBefore : typed;
  const quantity = parseQuantity(line.quantity);
  const ask: PreviewOrderLineInput | null =
    quantity === null || asked === null
      ? null
      : {
          specNo: item.specNo,
          versionNo: item.versionNo,
          customerCode,
          quantity,
          ...(asked === undefined ? {} : { price: asked }),
          deliveryAddressId,
          ...(isDate(orderDate) ? { orderDate: orderDate as IsoDate } : {}),
          ...(orderNo === undefined ? {} : { orderNo }),
        };
  const settled = useSettled(ask);
  const result = useAtomValue(settled === null ? notAsked : orderLinePreviewQuery(settled));
  const answer = AsyncResult.isSuccess(result) ? result.value : null;
  const current = JSON.stringify(ask) === JSON.stringify(settled) ? answer : null;
  const failed = AsyncResult.isFailure(result);

  useEffect(() => {
    if (answer) setLast(answer);
  }, [answer]);
  useEffect(() => onPriced(key, current, failed), [key, current, failed, onPriced]);

  const shown = quantity === null ? null : (current ?? last);
  const option = shown && !rolledBack ? optionAt(shown, shown.price) : null;
  const others = shown && !rolledBack ? shown.options.filter((o) => o !== option) : [];
  const showMore =
    more ||
    line.callOffs.length > 0 ||
    line.orderBoard ||
    line.sendForBoardDecision ||
    line.buy ||
    line.boardRequiredOn !== "";

  const optionsLabel = "Call-offs, line PO, board and job options";
  return (
    <section
      id={lineElementId(key)}
      aria-label={`Line ${number}`}
      className={cn(
        `grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1.5 px-(--panel-p) py-2 ${LINE_COLUMNS}`,
        problem && "bg-destructive/5",
      )}
    >
      <span className="text-muted-foreground pt-1 text-xs font-medium tabular">{number}</span>
      <div className="min-w-0 text-[13px] leading-tight">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <Code>{item.partNo}</Code>
          {item.stockItem && <StockItemBadge />}
          {item.kit && <StatusBadge tone="info">Kit</StatusBadge>}
          {item.boughtIn && <StatusBadge tone="neutral">Bought in</StatusBadge>}
          <span className="text-muted-foreground text-xs">
            {item.lastOrderedOn ? "Repeat" : "First order"}
            {item.customerRef && !item.stockItem && <> · {item.customerRef}</>}
            {item.freeStockQty > 0 && <> · {formatInteger(item.freeStockQty)} in free stock</>}
          </span>
        </div>
        <p className="mt-0.5 line-clamp-2">
          {item.description || "No description"}
          <span className="text-muted-foreground"> {itemSize(item)}</span>
        </p>
        {item.latestVersion > item.versionNo && (
          <p className="text-muted-foreground mt-0.5 text-xs">
            {itemNumber(item.specNo, item.latestVersion)} is not approved yet; this orders{" "}
            {itemNumber(item.specNo, item.versionNo)}.
          </p>
        )}
      </div>

      <div className="order-last col-span-full grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4 lg:contents">
        <Labelled label="Quantity" labelClassName="lg:sr-only" id={`${id}-qty`}>
          <Input
            id={`${id}-qty`}
            inputMode="numeric"
            autoComplete="off"
            className="tabular"
            value={line.quantity}
            onChange={(e) => change({ quantity: e.target.value, acceptBelowMinimum: false })}
          />
        </Labelled>
        <Labelled label="Due date" labelClassName="lg:sr-only" id={`${id}-due`}>
          <Input
            id={`${id}-due`}
            type="date"
            value={line.dueOn}
            onChange={(e) => change({ dueOn: e.target.value })}
          />
        </Labelled>
        <Labelled
          label={`Price ${priceUnit(units, item.priceUnitCode)}${
            shown && shown.currencyCode !== "CAD" ? ` (${shown.currencyCode})` : ""
          }`}
          labelClassName="lg:sr-only"
          id={`${id}-price`}
          hint={
            priceUnit(units, item.priceUnitCode) === "each" ? undefined : (
              <span className="hidden lg:inline">{priceUnit(units, item.priceUnitCode)}</span>
            )
          }
        >
          <Input
            id={`${id}-price`}
            inputMode="decimal"
            autoComplete="off"
            className="tabular"
            readOnly={rolledBack !== null}
            placeholder={shown && shown.price === null ? "Type a price" : undefined}
            value={
              rolledBack
                ? String(rolledBack.priceBefore)
                : (line.priceText ?? (shown?.proposed ? String(shown.proposed.price) : ""))
            }
            onChange={(e) => change({ priceText: e.target.value, acceptBelowMinimum: false })}
          />
        </Labelled>
        <div className="grid gap-1 lg:text-right">
          <span className="text-sm font-medium lg:sr-only">Value</span>
          <output
            className={cn(
              "flex h-(--control-h) items-center text-sm font-medium tabular lg:justify-end",
              !current && "opacity-50",
            )}
          >
            {shown?.lineValue == null ? "—" : formatMoneyIn(shown.lineValue, shown.currencyCode)}
          </output>
        </div>
      </div>

      <div className="-mr-1.5 flex">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="text-muted-foreground size-(--control-h)"
          aria-label={optionsLabel}
          title={optionsLabel}
          aria-expanded={showMore}
          onClick={() => setMore(!showMore)}
        >
          <ChevronDownIcon className={cn("transition-transform", showMore && "rotate-180")} />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="text-muted-foreground size-(--control-h)"
          aria-label={`Remove line ${number}`}
          title="Remove line"
          onClick={() => onRemove(key)}
        >
          <Trash2Icon />
        </Button>
      </div>

      <div className="order-last col-span-full grid gap-1.5 empty:hidden lg:col-[2/-1]">
        {(shown || item.breaks.length > 0) && (
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {item.breaks.length > 0 && (
              <span>Quoted at {item.breaks.map((b) => formatInteger(b.quantity)).join(", ")}</span>
            )}
            {shown && (
              <>
                <PriceSourceNote
                  preview={shown}
                  option={option}
                  rolledBackFrom={rolledBack?.name ?? null}
                />
                {shown.currencyCode !== "CAD" && (
                  <span data-testid="line-currency">
                    In {shown.currencyCode}
                    {shown.exchangeRate !== null &&
                      `: Canadian prices converted at ${formatExchangeRate(shown.currencyCode, shown.exchangeRate)}`}
                  </span>
                )}
                {line.priceText !== null && !rolledBack && shown.proposed && (
                  <LinkButton
                    onClick={() => change({ priceText: null, acceptBelowMinimum: false })}
                  >
                    Back to {unitPrice(shown.proposed.price, item.priceUnitCode)}
                  </LinkButton>
                )}
                {others
                  .filter((o) => o !== shown.proposed)
                  .map((o) => (
                    <LinkButton
                      key={o.source}
                      onClick={() =>
                        change({ priceText: String(o.price), acceptBelowMinimum: false })
                      }
                    >
                      Use {optionLabel(o).toLowerCase()}: {unitPrice(o.price, item.priceUnitCode)}
                    </LinkButton>
                  ))}
                {option?.increase && canRollBack && (
                  <LinkButton
                    onClick={() =>
                      change({
                        rollBack: { source: option.source, reason: "" },
                        acceptBelowMinimum: false,
                      })
                    }
                  >
                    <Undo2Icon className="size-3" />
                    Roll back to {unitPrice(option.increase.priceBefore, item.priceUnitCode)}
                  </LinkButton>
                )}
              </>
            )}
          </div>
        )}
        {shown?.lastOrder && (
          <LastOrderNote
            lastOrder={shown.lastOrder}
            priceUnitCode={item.priceUnitCode}
            {...(rolledBack
              ? {}
              : {
                  onUsePrice: (price: number) =>
                    change({ priceText: String(price), acceptBelowMinimum: false }),
                })}
          />
        )}
        {failed && (
          <p role="alert" className="text-destructive text-sm">
            Couldn't check the price. Check your connection and change the quantity to try again.
          </p>
        )}

        {rolledBack && line.rollBack && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid min-w-60 flex-1 gap-1.5">
              <Label htmlFor={`${id}-reason`}>Why {rolledBack.name} is rolled back</Label>
              <Input
                id={`${id}-reason`}
                value={line.rollBack.reason}
                maxLength={200}
                placeholder="Kept on the line"
                onChange={(e) =>
                  change({ rollBack: { source: line.rollBack!.source, reason: e.target.value } })
                }
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => change({ rollBack: null })}
            >
              Keep the increase
            </Button>
          </div>
        )}

        {shown?.belowMinimum && shown.minimum && (
          <MinimumWarning
            lineValue={shown.lineValue ?? 0}
            minimum={shown.minimum}
            accepted={line.acceptBelowMinimum}
            onAccept={(acceptBelowMinimum) => change({ acceptBelowMinimum })}
          />
        )}

        {showMore && <LineOptions line={line} quantity={quantity} onChange={change} />}

        {problem && (
          <p role="alert" className="text-destructive text-sm">
            {problem}
          </p>
        )}
      </div>
    </section>
  );
}

function PriceSourceNote({
  preview,
  option,
  rolledBackFrom,
}: {
  readonly preview: OrderLinePreview;
  readonly option: LinePriceOption | null;
  readonly rolledBackFrom: string | null;
}) {
  const { unitPrice } = usePriceUnits();
  if (rolledBackFrom !== null) {
    return <span className="text-foreground">Rolled back: before {rolledBackFrom}</span>;
  }
  if (option) {
    return (
      <span className="text-foreground">
        {optionLabel(option)}
        {option.increase && (
          <span className="text-muted-foreground">
            {" "}
            · includes {option.increase.name}, was{" "}
            {unitPrice(option.increase.priceBefore, preview.priceUnitCode)}
          </span>
        )}
      </span>
    );
  }
  if (preview.price !== null) {
    return <span className="text-foreground">Typed price: the price list is not changed</span>;
  }
  return (
    <span>
      {preview.firstOrder
        ? "Not a quoted quantity, so there is no price to propose."
        : "The customer has no price for this quantity."}
    </span>
  );
}

/** Order type, plan date, the line's own PO and references, kit stock and call-offs. */
function LineOptions({
  line,
  quantity,
  onChange,
}: {
  readonly line: LineDraft;
  readonly quantity: number | null;
  readonly onChange: (patch: Partial<LineDraft>) => void;
}) {
  const id = useId();
  const { item } = line;
  const makes = makesJob(line);
  const canBuy = useAccess().can("purchasing.edit");
  const types: ReadonlyArray<SalesOrderEntryType> = ["sales_and_works", "works_only", "sales_only"];
  return (
    <div className="mt-0.5 grid gap-2.5 border-t pt-2">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        {item.boughtIn ? (
          <div className="grid w-44 gap-1 text-sm">
            <span className="font-medium">Order type</span>
            <span className="text-muted-foreground flex h-(--control-h) items-center">
              {orderTypeLabel.bought_in}: no job
            </span>
          </div>
        ) : (
          <Labelled label="Order type" id={`${id}-type`} className="w-44">
            <Select
              value={line.orderType}
              onValueChange={(value) => onChange({ orderType: value as SalesOrderEntryType })}
            >
              <SelectTrigger id={`${id}-type`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {types.map((type) => (
                  <SelectItem key={type} value={type}>
                    {orderTypeLabel[type]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Labelled>
        )}
        {makes && (
          <Labelled label="Plan date" id={`${id}-plan`} className="w-36" hint="Empty: the due date">
            <Input
              id={`${id}-plan`}
              type="date"
              value={line.planOn}
              onChange={(e) => onChange({ planOn: e.target.value })}
            />
          </Labelled>
        )}
        <Labelled label="Line PO" id={`${id}-po`} className="w-40" hint="Empty: the order's PO">
          <Input
            id={`${id}-po`}
            value={line.customerPo}
            maxLength={60}
            autoComplete="off"
            onChange={(e) => onChange({ customerPo: e.target.value })}
          />
        </Labelled>
        <Labelled label="Delivery reference" id={`${id}-ref`} className="w-40">
          <Input
            id={`${id}-ref`}
            value={line.deliveryRef}
            maxLength={60}
            autoComplete="off"
            onChange={(e) => onChange({ deliveryRef: e.target.value })}
          />
        </Labelled>
        <Labelled
          label="Description on documents"
          id={`${id}-description`}
          className="max-w-xl min-w-64 flex-1"
        >
          <Input
            id={`${id}-description`}
            value={line.description}
            maxLength={200}
            onChange={(e) => onChange({ description: e.target.value })}
          />
        </Labelled>
      </div>
      {item.kit && makes && (
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${id}-kit`}
            checked={line.useComponentStock}
            onCheckedChange={(checked) => onChange({ useComponentStock: checked === true })}
          />
          <Label htmlFor={`${id}-kit`} className="font-normal">
            Use component stock on hand before making more
          </Label>
        </div>
      )}
      {makes && (
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <Labelled
            label="Board required"
            id={`${id}-board-on`}
            className="w-36"
            hint="Empty: the job's first planned step"
          >
            <Input
              id={`${id}-board-on`}
              type="date"
              value={line.boardRequiredOn}
              onChange={(e) => onChange({ boardRequiredOn: e.target.value })}
            />
          </Labelled>
          {canBuy && (
            <div className="flex items-center gap-2 pb-5">
              <Checkbox
                id={`${id}-order-board`}
                checked={line.orderBoard}
                onCheckedChange={(checked) =>
                  onChange({
                    orderBoard: checked === true,
                    ...(checked === true ? { sendForBoardDecision: false } : {}),
                  })
                }
              />
              <Label htmlFor={`${id}-order-board`} className="font-normal">
                Order the board now: the item's board supplier, the sheets the job needs, its price
              </Label>
            </div>
          )}
          <div className="flex items-center gap-2 pb-5">
            <Checkbox
              id={`${id}-board-decision`}
              checked={line.sendForBoardDecision}
              onCheckedChange={(checked) =>
                onChange({
                  sendForBoardDecision: checked === true,
                  ...(checked === true ? { orderBoard: false } : {}),
                })
              }
            />
            <Label htmlFor={`${id}-board-decision`} className="font-normal">
              Send for a board decision: stock sheets or an order, and from which supplier
            </Label>
          </div>
        </div>
      )}
      {item.boughtIn && canBuy && (
        <div className="flex items-center gap-2">
          <Checkbox
            id={`${id}-buy`}
            checked={line.buy}
            onCheckedChange={(checked) => onChange({ buy: checked === true })}
          />
          <Label htmlFor={`${id}-buy`} className="font-normal">
            Raise the supplier PO now, from the cheapest supplier with a price on file
          </Label>
        </div>
      )}
      <fieldset className="grid max-w-2xl gap-1.5">
        <legend className="mb-0.5 text-sm font-medium">Call-offs</legend>
        <p className="text-muted-foreground text-xs">
          For a line delivered in instalments. The job makes the whole quantity; each instalment
          ships and invoices on its own.
        </p>
        <CallOffRows rows={line.callOffs} onChange={(callOffs) => onChange({ callOffs })} />
        {line.callOffs.length > 0 && quantity !== null && (
          <p className="text-muted-foreground text-xs tabular">
            {formatInteger(callOffTotal(line.callOffs))} of {formatInteger(quantity)} scheduled
          </p>
        )}
      </fieldset>
    </div>
  );
}

export function Labelled({
  label,
  id,
  hint,
  className,
  labelClassName,
  children,
}: {
  readonly label: ReactNode;
  readonly id: string;
  readonly hint?: ReactNode | undefined;
  readonly className?: string | undefined;
  readonly labelClassName?: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <div className={cn("grid min-w-0 content-start gap-1", className)}>
      <Label htmlFor={id} className={labelClassName}>
        {label}
      </Label>
      {children}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

function LinkButton({
  onClick,
  children,
}: {
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-brand inline-flex items-center gap-1 underline-offset-4 hover:underline"
    >
      {children}
    </button>
  );
}
