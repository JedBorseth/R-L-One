import { useAtomValue } from "@effect/atom-react";
import type {
  IsoDate,
  ItemProblem,
  LastOrder,
  LinePriceOption,
  OrderLinePreview,
  PreviewOrderLineInput,
  PriceCurrency,
  SalesOrderEntryType,
} from "@rl-one/domain";
import { fluteMismatch, palletEstimate } from "@rl-one/domain";
import { itemNumber, LINE_INSTRUCTION_LABELS } from "@rl-one/domain/literals";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ChevronDownIcon, Trash2Icon, TriangleAlertIcon, Undo2Icon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Code, StatusBadge } from "@/components/app/page";
import { CountedInput } from "@/components/counted-input";
import { CallOffRows, callOffTotal } from "@/components/orders/call-off-rows";
import { LineShipToSelect } from "@/components/orders/delivery-address-select";
import { ItemOrderingNote } from "@/components/orders/item-ordering-note";
import { MinimumWarning } from "@/components/orders/minimum-warning";
import { orderTypeLabel } from "@/components/orders/order-status";
import { ClosedDayHint, PastDueWarning } from "@/components/orders/po-warnings";
import { PriceCutReason } from "@/components/orders/price-cut-reason";
import { PriceInput } from "@/components/price-input";
import { increasePctText } from "@/components/quotes/requote-dialog";
import { ItemGapsNote } from "@/components/specs/item-gaps-note";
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
import { describeCause } from "@/lib/errors";
import { fillsBox } from "@/lib/fills-box";
import {
  formatDate,
  formatExchangeRate,
  formatInteger,
  formatMoney,
  formatMoneyIn,
  moneyUnit,
} from "@/lib/format";
import { countPallets, palletPriceText, readPalletPrice } from "@/lib/pallet-charge";
import { cadTwin } from "@/lib/price-twin";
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
  priceNote,
  rollBackOf,
  savedPriceText,
} from "./line-draft";
import { lineElementId } from "./use-entry-lines";

const notAsked = Atom.make(AsyncResult.initial<OrderLinePreview>());

/**
 * The line table's columns on a wide screen: #, item, quantity, due, price, value, last
 * ordered, buttons.
 */
const LINE_COLUMNS =
  "lg:grid-cols-[1.75rem_minmax(0,1fr)_4.5rem_8rem_4.75rem_5.75rem_10.5rem_3.75rem]";
/** In another currency the price is two boxes, and the value says both. */
const FOREIGN_LINE_COLUMNS =
  "lg:grid-cols-[1.75rem_minmax(0,1fr)_4.5rem_8rem_7.75rem_7.5rem_10.5rem_3.75rem]";
export const lineColumns = (currencyCode: string) =>
  currencyCode === "CAD" ? LINE_COLUMNS : FOREIGN_LINE_COLUMNS;

/** A ruled table cell on a wide screen, like the compact tables elsewhere. */
export const CELL =
  "flex items-center lg:h-full lg:border-r lg:border-foreground/10 lg:px-1.5 lg:py-1 lg:last:border-r-0";
export const CELL_FIELD =
  "lg:h-full lg:content-center lg:border-r lg:border-foreground/10 lg:px-1 lg:py-1";

/** "each", "per 1,000", "for the lot": what the typed price is for. */
const priceUnit = (units: PriceUnits, code: string) => {
  const per = units.perValue(code);
  return per === 0 ? "for the lot" : per === 1 ? "each" : `per ${formatInteger(per)}`;
};

const PROBLEM_LABELS = { complaint: "Complaint", return: "Return", redo: "Redo job" } as const;

/** A past problem's page, in a new tab so the order being typed stays. */
function ProblemLink({ problem }: { readonly problem: ItemProblem }) {
  const no = String(problem.no);
  const label = `${PROBLEM_LABELS[problem.kind]} ${no}`;
  const props = {
    target: "_blank",
    className: "font-medium underline underline-offset-2",
    children: label,
  } as const;
  switch (problem.kind) {
    case "complaint":
      return <Link to="/complaints/$complaintNo" params={{ complaintNo: no }} {...props} />;
    case "return":
      return <Link to="/returns/$returnNo" params={{ returnNo: no }} {...props} />;
    case "redo":
      return <Link to="/production/$woNo" params={{ woNo: no }} {...props} />;
  }
}

/** What went wrong with the item before, and what its last job was told, to put right this time. */
function ItemHistoryNote({ history }: { readonly history: OrderLinePreview["itemHistory"] }) {
  const { problems, problemCount, lastJobNote } = history;
  return (
    <>
      {problems.length > 0 && (
        <p
          role="note"
          aria-label="Past problems"
          className="text-warning-ink flex flex-wrap gap-x-3 gap-y-0.5 text-xs"
        >
          <span className="font-medium">Past problems:</span>
          {problems.map((p) => (
            <span key={`${p.kind}-${p.no}`}>
              <ProblemLink problem={p} /> {formatDate(p.on)}, {p.reason}
            </span>
          ))}
          {problemCount > problems.length && (
            <span>and {formatInteger(problemCount - problems.length)} more</span>
          )}
        </p>
      )}
      {lastJobNote && (
        <p role="note" aria-label="Last job's notes" className="text-muted-foreground text-xs">
          Notes on job{" "}
          <Link
            to="/production/$woNo"
            params={{ woNo: String(lastJobNote.woNo) }}
            target="_blank"
            className="underline underline-offset-2"
          >
            {lastJobNote.woNo}
          </Link>
          : <span className="whitespace-pre-line">{lastJobNote.note}</span>
        </p>
      )}
    </>
  );
}

/** One order line being entered: what, how many, when, and the price with its source. */
export function LineCard({
  line,
  number,
  customerCode,
  orderNo,
  deliveryAddressId,
  orderDate,
  orderDueOn,
  orderPo,
  otherQuantity = 0,
  focus = false,
  columns,
  currency,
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
  /** The day a new order is required by, whose own hint says when the plant is shut on it. */
  readonly orderDueOn?: string | undefined;
  /** The saved order's customer PO, which the line takes unless it has its own. */
  readonly orderPo?: string | undefined;
  /** How many of the item the other lines being entered take: they share its price break. */
  readonly otherQuantity?: number;
  /** Its item has just been picked: the cursor goes to its quantity. */
  readonly focus?: boolean;
  /** `lineColumns` of the order's currency. */
  readonly columns: string;
  /** What the order is in, for the price box to show before the line's first price arrives. */
  readonly currency: PriceCurrency;
  readonly problem: string | null;
  readonly onChange: (key: number, patch: Partial<LineDraft>) => void;
  readonly onRemove: (key: number) => void;
  /** The price for exactly what is typed, or null while it is being worked out. */
  readonly onPriced: (key: number, preview: OrderLinePreview | null, failed: boolean) => void;
}) {
  const id = useId();
  const units = usePriceUnits();
  const { unitPrice } = units;
  /** Rolling an increase back and setting a price per pallet need `prices.edit`. */
  const canEditPrices = useAccess().can("prices.edit");
  const { item, key } = line;
  const change = (patch: Partial<LineDraft>) => onChange(key, patch);
  const quantityRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focus) quantityRef.current?.focus();
  }, [focus]);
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
          ...(otherQuantity > 0 ? { otherQuantity } : {}),
          ...(asked === undefined ? {} : { price: asked }),
          deliveryAddressId:
            line.deliveryAddressId === undefined ? deliveryAddressId : line.deliveryAddressId,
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
  const note = shown && !rolledBack ? priceNote(line, shown) : null;
  const others = shown && !rolledBack ? shown.options.filter((o) => o !== option) : [];
  const showMore =
    more ||
    line.callOffs.length > 0 ||
    line.orderBoard ||
    line.buy ||
    line.deliveryAddressId !== undefined ||
    line.boardRequiredOn !== "";
  const priceChoices =
    shown !== null && !rolledBack && (others.length > 0 || line.priceText !== null);
  const optionsLabel = "Call-offs, line PO, ship-to, board and job options, price choices";
  const sizeText = itemSize(item);
  const itemTitle = [
    item.description || "No description",
    sizeText,
    item.lastOrderedOn ? "Repeat" : "First order",
    item.customerRef && !item.stockItem ? item.customerRef : "",
    item.freeStockQty > 0 ? `${formatInteger(item.freeStockQty)} in free stock` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  // The same box from the start: one that gained its C$ box with the first price would be a new
  // box, and whoever was typing in it would lose their place.
  const pricedIn = shown ?? currency;
  const unitText = `${priceUnit(units, item.priceUnitCode)}${
    pricedIn.currencyCode === "CAD" ? "" : ` (${pricedIn.currencyCode})`
  }`;

  return (
    <section
      id={lineElementId(key)}
      aria-label={`Line ${number}`}
      className={cn(
        `grid grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 px-(--panel-p) py-2 lg:gap-0 lg:p-0 ${columns}`,
        problem && "bg-destructive/5",
      )}
    >
      <span className={cn(CELL, "text-muted-foreground text-xs font-medium tabular")}>
        {number}
      </span>
      <div className={cn(CELL, "min-w-0 gap-1.5 text-[13px]")} title={itemTitle}>
        <Code>{item.partNo}</Code>
        {item.stockItem && <StockItemBadge />}
        {item.kit && <StatusBadge tone="info">Kit</StatusBadge>}
        {item.boughtIn && <StatusBadge tone="neutral">Bought in</StatusBadge>}
        <span className="min-w-0 truncate">
          {item.description || "No description"}
          <span className="text-muted-foreground">
            {" "}
            {sizeText} · {item.lastOrderedOn ? "Repeat" : "First order"}
            {item.customerRef && !item.stockItem && <> · {item.customerRef}</>}
          </span>
        </span>
      </div>

      <div className="order-last col-span-full grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4 lg:contents">
        <Labelled
          label="Quantity"
          labelClassName="lg:sr-only"
          id={`${id}-qty`}
          className={CELL_FIELD}
        >
          <Input
            reads="quantity"
            ref={quantityRef}
            id={`${id}-qty`}
            inputMode="numeric"
            autoComplete="off"
            className="tabular"
            value={line.quantity}
            onChange={(e) => change({ quantity: e.target.value, acceptBelowMinimum: false })}
          />
        </Labelled>
        <Labelled
          label="Due date"
          labelClassName="lg:sr-only"
          id={`${id}-due`}
          className={CELL_FIELD}
        >
          <Input
            id={`${id}-due`}
            type="date"
            value={line.dueOn}
            onChange={(e) => change({ dueOn: e.target.value })}
          />
        </Labelled>
        <Labelled
          label={`Price ${unitText}`}
          labelClassName="lg:sr-only"
          id={`${id}-price`}
          className={CELL_FIELD}
        >
          <PriceInput
            twin={cadTwin(pricedIn)}
            id={`${id}-price`}
            inputMode="decimal"
            autoComplete="off"
            className="tabular"
            readOnly={rolledBack !== null}
            title={unitText}
            aria-describedby={note ? `${id}-price-note` : undefined}
            placeholder={shown && shown.price === null ? "Price" : undefined}
            value={
              rolledBack
                ? String(rolledBack.priceBefore)
                : (line.priceText ?? (shown?.proposed ? String(shown.proposed.price) : ""))
            }
            onChange={(e) => change({ priceText: e.target.value, acceptBelowMinimum: false })}
            onBlur={() => {
              if (line.priceText === null) return;
              // Emptied: back to the price on file. Else it shows what the order will save.
              const kept = line.priceText.trim() === "" ? null : savedPriceText(line.priceText);
              if (kept !== line.priceText) change({ priceText: kept });
            }}
          />
          {shown && (
            <span className="sr-only">
              <PriceSourceNote
                preview={shown}
                option={option}
                rolledBackFrom={rolledBack?.name ?? null}
              />
            </span>
          )}
        </Labelled>
        <div className={cn(CELL, "grid gap-1 lg:flex lg:justify-end")}>
          <span className="text-sm font-medium lg:sr-only">Value</span>
          <output
            className={cn(
              "flex min-h-(--control-h) flex-wrap content-center items-center gap-x-1 text-sm font-medium tabular lg:justify-end",
              !current && "opacity-50",
            )}
          >
            {shown?.lineValue == null ? "—" : <LineValue value={shown.lineValue} line={shown} />}
          </output>
        </div>
        <div className={cn(CELL, "col-span-2 min-w-0 text-xs sm:col-span-4 lg:col-span-1")}>
          {shown?.lastOrder ? (
            <LastOrderCell
              lastOrder={shown.lastOrder}
              priceUnitCode={item.priceUnitCode}
              current={shown}
              {...(rolledBack
                ? {}
                : {
                    onUsePrice: (price: number) =>
                      change({ priceText: String(price), acceptBelowMinimum: false }),
                  })}
            />
          ) : (
            <span className="text-muted-foreground">
              {item.lastOrderedOn ? "…" : "Not ordered yet"}
            </span>
          )}
        </div>
      </div>

      <div className={cn(CELL, "-mr-1.5 lg:mr-0 lg:justify-end lg:px-0.5")}>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="text-muted-foreground relative size-(--control-h)"
          aria-label={optionsLabel}
          title={
            priceChoices
              ? "Price choices, call-offs, line PO, ship-to, board and job"
              : optionsLabel
          }
          aria-expanded={showMore}
          onClick={() => setMore(!showMore)}
        >
          <ChevronDownIcon className={cn("transition-transform", showMore && "rotate-180")} />
          {priceChoices && !showMore && (
            <span className="bg-brand absolute top-1 right-1 size-1.5 rounded-full" aria-hidden />
          )}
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

      {/* Under the price on a wide screen, which its column is too narrow to hold. */}
      {note && (
        <p
          id={`${id}-price-note`}
          role="note"
          aria-label="Price note"
          className={cn(
            "order-last col-span-full text-xs lg:col-[5/-1] lg:px-1.5 lg:pt-1",
            note.check ? "text-warning-ink font-medium" : "text-muted-foreground",
          )}
        >
          {note.text}
        </p>
      )}
      <PastDueWarning
        dueOn={line.dueOn}
        what={`Line ${number}'s due date`}
        className="order-last col-span-full lg:px-1.5 lg:pt-1"
      />
      {line.dueOn !== orderDueOn && (
        <ClosedDayHint
          dueOn={line.dueOn}
          what={`Line ${number}'s due date`}
          className="order-last col-span-full lg:px-1.5 lg:pt-1"
        />
      )}
      {/* An increase is billed by the day goods ship, so a line due after it starts pays it. */}
      {shown && option?.toCome && isDate(line.dueOn) && line.dueOn >= option.toCome.from && (
        <p
          role="note"
          aria-label="Price increase to come"
          className="text-warning-ink order-last col-span-full text-xs font-medium lg:col-[5/-1] lg:px-1.5 lg:pt-1"
        >
          Bills {unitPrice(option.toCome.price, item.priceUnitCode, shown)} if it ships on or after{" "}
          {formatDate(option.toCome.from)}, when the customer's increase starts
        </p>
      )}

      <div className="order-last col-span-full grid gap-1.5 empty:hidden lg:col-[2/-1] lg:px-1.5 lg:py-1.5 lg:empty:hidden">
        {item.latestVersion > item.versionNo && (
          <p className="text-muted-foreground text-xs">
            {itemNumber(item.specNo, item.latestVersion)} is not approved yet; this orders{" "}
            {itemNumber(item.specNo, item.versionNo)}.
          </p>
        )}
        {makesJob(line) && <ItemGapsNote gaps={item.gaps} specNo={item.specNo} newTab />}
        {shown && <ItemHistoryNote history={shown.itemHistory} />}
        {showMore && shown && (
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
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
              <LinkButton onClick={() => change({ priceText: null, acceptBelowMinimum: false })}>
                Back to {unitPrice(shown.proposed.price, item.priceUnitCode, shown)}
              </LinkButton>
            )}
            {others
              .filter((o) => o !== shown.proposed)
              .map((o) => (
                <LinkButton
                  key={`${o.source}/${o.fromQuantity}/${o.deliverTo?.id}`}
                  onClick={() => change({ priceText: String(o.price), acceptBelowMinimum: false })}
                >
                  Use {optionLabel(o).toLowerCase()}:{" "}
                  {unitPrice(o.price, item.priceUnitCode, shown)}
                </LinkButton>
              ))}
            {option?.increase && canEditPrices && (
              <LinkButton
                onClick={() =>
                  change({
                    rollBack: { source: option.source, reason: "" },
                    acceptBelowMinimum: false,
                  })
                }
              >
                <Undo2Icon className="size-3" />
                Roll back to {unitPrice(option.increase.priceBefore, item.priceUnitCode, shown)}
              </LinkButton>
            )}
          </div>
        )}
        {AsyncResult.isFailure(result) && (
          <p role="alert" className="text-destructive text-sm">
            Couldn't check the price. {describeCause(result.cause)} Change the quantity to check it
            again.
          </p>
        )}

        {rolledBack && line.rollBack && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid min-w-60 flex-1 gap-1">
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

        {shown?.priceCut && !rolledBack && (
          <PriceCutReason
            from={unitPrice(shown.priceCut.from, item.priceUnitCode, shown)}
            needsApproval={shown.priceCut.needsApproval}
            value={line.priceReason}
            onChange={(priceReason) => change({ priceReason })}
          />
        )}
        {shown?.belowCost && (
          <p role="note" aria-label="Below cost" className="text-warning-ink text-xs font-medium">
            Below what it costs to make this many: check the price.
          </p>
        )}
        {shown?.belowMinimum && shown.minimum && (
          <MinimumWarning
            lineValue={shown.orderQuantityValue ?? 0}
            minimum={shown.minimum}
            currency={shown}
            accepted={line.acceptBelowMinimum}
            onAccept={(acceptBelowMinimum) => change({ acceptBelowMinimum })}
          />
        )}

        {shown && line.orderType !== "works_only" && (
          <PalletCharge
            line={line}
            preview={shown}
            quantity={quantity}
            canEdit={canEditPrices}
            onChange={change}
          />
        )}
        {makesJob(line) && fluteMismatch(item.flutes) !== null && (
          <p role="note" className="text-warning-ink flex gap-2 text-sm">
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            {fluteMismatch(item.flutes)} Check the item before a job is made for it.
          </p>
        )}
        <ItemOrderingNote ordering={item.ordering} quantity={quantity} />
        <FreeStockNote line={line} quantity={quantity} onChange={change} />

        {makesJob(line) && (
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${id}-board-decision`}
              checked={line.sendForBoardDecision}
              onCheckedChange={(checked) =>
                change({
                  sendForBoardDecision: checked === true,
                  ...(checked === true ? { orderBoard: false } : {}),
                })
              }
            />
            <Label htmlFor={`${id}-board-decision`} className="text-xs font-normal">
              Send for a board decision: stock sheets or an order, and from which supplier
            </Label>
          </div>
        )}

        {showMore && (
          <LineOptions
            line={line}
            customerCode={customerCode}
            orderPo={orderPo}
            quantity={quantity}
            onChange={change}
          />
        )}

        {problem && (
          <p role="alert" className="text-destructive text-sm">
            {problem}
          </p>
        )}
      </div>
    </section>
  );
}

/** A line's value: in another currency, what it is in Canadian goes under it. */
function LineValue({
  value,
  line,
}: {
  readonly value: number;
  readonly line: Pick<OrderLinePreview, "currencyCode" | "exchangeRate">;
}) {
  const own = formatMoneyIn(value, { ...line, exchangeRate: null });
  const inCanadian = formatMoneyIn(value, line).slice(own.length).trim();
  return (
    <>
      <span className="whitespace-nowrap">{own}</span>{" "}
      {inCanadian && (
        <span className="text-muted-foreground text-xs whitespace-nowrap">{inCanadian}</span>
      )}
    </>
  );
}

/**
 * The last order in one table cell: when and at what price, the details on hover (and for
 * screen readers), and that price, with any increases since, in one click.
 */
function LastOrderCell({
  lastOrder: o,
  priceUnitCode,
  current,
  onUsePrice,
}: {
  readonly lastOrder: LastOrder;
  readonly priceUnitCode: string;
  /** The line's price now, and what it is in: the last price is offered when it is another. */
  readonly current: Pick<OrderLinePreview, "price" | "currencyCode">;
  readonly onUsePrice?: (price: number) => void;
}) {
  const { unitPrice } = usePriceUnits();
  const unit = o.priceUnitCode;
  const offered = o.priceWithIncreases ?? o.price;
  const increases = o.increasesSince
    .map((i) => `${i.name} ${increasePctText(i.pct)} (${formatDate(i.effectiveDate)})`)
    .join(", ");
  const details = `Last ordered ${formatDate(o.orderDate)} on order ${o.orderNo}: ${formatInteger(
    o.quantity,
  )}${o.price !== null ? ` at ${unitPrice(o.price, unit, o)}` : ""}${
    o.price === null
      ? ""
      : increases
        ? `. Increases since: ${increases}`
        : ". No price increase since."
  }`;
  return (
    <div
      role="note"
      aria-label="Last order"
      title={details}
      // The offer goes under the last price where both don't fit: two currencies fill the cell.
      className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5"
    >
      <span className="sr-only">{details}</span>
      <span aria-hidden className="max-w-full truncate">
        {formatDate(o.orderDate)}
        {o.price !== null && (
          <span className="text-muted-foreground"> · {unitPrice(o.price, unit, o)}</span>
        )}
      </span>
      {offered !== null &&
        offered > 0 &&
        offered !== current.price &&
        o.currencyCode === current.currencyCode &&
        onUsePrice &&
        priceUnitCode === unit && (
          <button
            type="button"
            {...fillsBox}
            onClick={() => onUsePrice(offered)}
            className="text-brand min-w-0 text-left underline-offset-4 hover:underline"
          >
            Use {unitPrice(offered, unit, o)}
          </button>
        )}
    </div>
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
        {preview.orderQuantity > preview.quantity && (
          <> · {formatInteger(preview.orderQuantity)} of the item on this order</>
        )}
        {option.increase && (
          <span className="text-muted-foreground">
            {" "}
            · includes {option.increase.name}, was{" "}
            {unitPrice(option.increase.priceBefore, preview.priceUnitCode, preview)}
          </span>
        )}
      </span>
    );
  }
  if (preview.price !== null) {
    return <span className="text-foreground">Typed price: the price list is not changed</span>;
  }
  return <span>No price on file</span>;
}

/**
 * What the line charges for pallets, in the order's currency: the item's price converted, or the
 * one typed here for this order only, and what the pallets should come to.
 */
function PalletCharge({
  line,
  preview,
  quantity,
  canEdit,
  onChange,
}: {
  readonly line: LineDraft;
  readonly preview: OrderLinePreview;
  readonly quantity: number | null;
  readonly canEdit: boolean;
  readonly onChange: (patch: Partial<LineDraft>) => void;
}) {
  const id = useId();
  const { currencyCode, exchangeRate, palletPriceCad } = preview;
  const standard = preview.palletPriceFrom === "usd_standard";
  const typed = line.palletText === null ? undefined : readPalletPrice(line.palletText);
  const price = line.palletText === null ? preview.palletPrice : (typed ?? null);
  if (!canEdit && price === null) return null;
  const estimate = palletEstimate({
    quantity: quantity ?? 0,
    palletPrice: price,
    palletQty: preview.palletQty,
  });
  const rate = formatExchangeRate(currencyCode, exchangeRate);
  return (
    <fieldset
      aria-label="Pallet charge"
      className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
    >
      {canEdit ? (
        <div className="flex items-center gap-2">
          <Label htmlFor={`${id}-pallet`} className="text-xs font-normal">
            Price per pallet ({moneyUnit(currencyCode)})
          </Label>
          <PriceInput
            twin={cadTwin(preview)}
            decimals={2}
            id={`${id}-pallet`}
            inputMode="decimal"
            autoComplete="off"
            placeholder="None"
            className="w-20 text-right tabular"
            aria-invalid={(line.palletText !== null && typed === undefined) || undefined}
            value={
              line.palletText ?? (preview.palletPrice === null ? "" : String(preview.palletPrice))
            }
            onChange={(e) => onChange({ palletText: e.target.value })}
          />
        </div>
      ) : (
        <span>Pallets: {palletPriceText(price, preview)}</span>
      )}
      {estimate !== null && estimate.pallets !== null && (
        <span className="tabular">
          About {countPallets(estimate.pallets)}, {formatMoneyIn(estimate.total, preview)}
        </span>
      )}
      {standard && <span>The standard US$ price per pallet</span>}
      {!standard && rate !== null && palletPriceCad !== null && palletPriceCad > 0 && (
        <span>
          The item's {formatMoney(palletPriceCad)} CAD is {formatMoney(preview.palletPrice)}{" "}
          {currencyCode} at {rate}
        </span>
      )}
      {line.palletText !== null && (
        <LinkButton onClick={() => onChange({ palletText: null })}>
          Back to {standard ? "the standard" : "the item's"} (
          {palletPriceText(preview.palletPrice, preview)})
        </LinkButton>
      )}
    </fieldset>
  );
}

/**
 * Boxes of the item already in stock and held for no job, so they aren't made a second time: one
 * press sells them instead. The count doesn't take off what other orders will sell from stock.
 */
function FreeStockNote({
  line,
  quantity,
  onChange,
}: {
  readonly line: LineDraft;
  readonly quantity: number | null;
  readonly onChange: (patch: Partial<LineDraft>) => void;
}) {
  const { freeStockQty: free, boughtIn } = line.item;
  const selling = line.orderType === "sales_only";
  if (boughtIn || line.orderType === "works_only" || (free <= 0 && !selling)) return null;
  const short = quantity !== null && quantity > free;
  if (selling) {
    return (
      <p
        className={cn("text-xs", short ? "text-warning-ink font-medium" : "text-muted-foreground")}
      >
        {short
          ? `Only ${formatInteger(free)} in stock for the ${formatInteger(quantity)} ordered, and no job is raised for the rest.`
          : `Sold from the ${formatInteger(free)} in stock: no job is raised.`}{" "}
        <button
          type="button"
          className="text-primary font-medium underline-offset-4 hover:underline"
          onClick={() => onChange({ orderType: "sales_and_works" })}
        >
          Make them instead
        </button>
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      <span className="font-medium">{formatInteger(free)} in stock, held for no job</span>
      {short ? (
        <span className="text-muted-foreground">
          Not enough for {formatInteger(quantity)}. This line makes them all: enter fewer to make,
          and sell the stock on a line of its own.
        </span>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange({ orderType: "sales_only", orderBoard: false })}
        >
          Sell from stock
        </Button>
      )}
    </div>
  );
}

/** Order type, plan date, the line's own PO, references and ship-to, kit stock and call-offs. */
function LineOptions({
  line,
  customerCode,
  orderPo,
  quantity,
  onChange,
}: {
  readonly line: LineDraft;
  readonly customerCode: string;
  readonly orderPo: string | undefined;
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
            placeholder={orderPo || undefined}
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
        <Labelled label="Ship to" id={`${id}-ship-to`} className="w-60">
          <LineShipToSelect
            id={`${id}-ship-to`}
            customerCode={customerCode}
            value={line.deliveryAddressId}
            onChange={(deliveryAddressId) =>
              onChange({ deliveryAddressId, acceptBelowMinimum: false })
            }
          />
        </Labelled>
        <Labelled
          label="Description on documents"
          id={`${id}-description`}
          className="max-w-xl min-w-64 flex-1"
        >
          <CountedInput
            id={`${id}-description`}
            value={line.description}
            maxLength={200}
            onChange={(e) => onChange({ description: e.target.value })}
          />
        </Labelled>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {(
          [
            "rush",
            "exactQty",
            "disposablePallets",
            ...(makes ? ["vOnFlats" as const] : []),
          ] as const
        ).map((flag) => (
          <div key={flag} className="flex items-center gap-2">
            <Checkbox
              id={`${id}-${flag}`}
              checked={line[flag]}
              onCheckedChange={(checked) => onChange({ [flag]: checked === true })}
            />
            <Label
              htmlFor={`${id}-${flag}`}
              className="font-normal"
              title={flag === "exactQty" ? "Ship no more than ordered" : undefined}
            >
              {flag === "rush" ? "Rush" : LINE_INSTRUCTION_LABELS[flag]}
            </Label>
          </div>
        ))}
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
              reads="text"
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
                Order the board now: the item's board supplier, the sheets the job needs, at the
                price on file or the last one paid
              </Label>
            </div>
          )}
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
        <CallOffRows
          rows={line.callOffs}
          left={quantity === null ? null : Math.max(quantity - callOffTotal(line.callOffs), 0)}
          onChange={(callOffs) => onChange({ callOffs })}
        />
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
    <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-1", className)}>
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
