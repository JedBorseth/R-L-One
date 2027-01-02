import { useAtomValue } from "@effect/atom-react";
import type { BoughtInLineToOrder } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Code, StatusBadge } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { CustomerLink, OrderRef } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { describeFailure } from "@/components/production/status";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { date, formatMoney, formatMoneyIn, qty } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { perWord } from "@/lib/units";
import { useSave } from "@/lib/use-save";
import { salesOrdersKey } from "@/rpc/orders";
import { purchasingKey } from "@/rpc/purchasing";
import { boughtInLinesToOrderAtom, raiseBoughtInPurchaseOrdersAtom } from "@/rpc/queues";
import { suppliersAtom } from "@/rpc/suppliers";
import { LinesToBuy } from "./lines-to-buy";

/** The draft's supplier, with its price on file and the unit that is per; else each. */
const withSupplier = (line: BoughtInLineToOrder, supplierCode: string) => {
  const onFile = line.suppliers.find((s) => s.supplierCode === supplierCode);
  return {
    supplierCode,
    price: onFile?.price == null ? "" : String(onFile.price),
    unitCode: onFile?.unitCode ?? "EAC",
  };
};

const draftOf = (line: BoughtInLineToOrder) => ({
  ticked: false,
  quantity: String(line.toOrderQty),
  dueOn: line.dueOn as string,
  // The cheapest supplier with a price on file comes first.
  ...withSupplier(line, line.suppliers[0]?.supplierCode ?? ""),
});

const nameOf = (l: BoughtInLineToOrder) => `${l.partNo} on ${orderText(l)}`;

/**
 * Order lines for bought-in products with something left to order (docs/quote-to-invoice-gaps.md
 * 3.8): raises back-to-back POs, one per supplier and order.
 */
export function BoughtInLinesToOrder() {
  if (!useAccess().canCall("listBoughtInLinesToOrder")) return null;
  return <BoughtInLinesList />;
}

function BoughtInLinesList() {
  const { buying } = useCadRates();
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).filter(
    (s) => !s.inactive,
  );
  return (
    <LinesToBuy
      id="bought-in"
      title="Bought-in order lines"
      description="Order lines for products bought from a supplier, less what is already on order or shipped. Each starts with the cheapest supplier price on file for the item. What arrives goes to stock for the order."
      failed="Couldn't load the bought-in order lines to order. Reload the page."
      result={useAtomValue(boughtInLinesToOrderAtom)}
      save={useSave(
        raiseBoughtInPurchaseOrdersAtom,
        [purchasingKey, salesOrdersKey],
        describeFailure,
      )}
      canRaise={useAccess().canCall("raiseBoughtInPurchaseOrders")}
      button="Order bought-in lines"
      keyOf={(l) => l.salesOrderLineId}
      nameOf={nameOf}
      draftOf={draftOf}
      lineOf={(l, d, asked) => ({
        ...asked,
        salesOrderLineId: l.salesOrderLineId,
        unitCode: d.unitCode,
      })}
      part={(l) => <Code>{l.partNo}</Code>}
      currencyOf={buying}
      columns={(lines, draft, change) => [
        lines.some((l) => l.boughtInType === "supplier_despatch") && {
          header: "Ships",
          priority: 1,
          cell: (l) =>
            l.boughtInType === "supplier_despatch" ? (
              <StatusBadge tone="neutral">Supplier ships</StatusBadge>
            ) : (
              "To stock"
            ),
        },
        {
          header: "For order",
          cell: (l) => (
            <OneLine text={orderText(l)} className="max-w-36 2xl:max-w-48">
              <OrderRef link customerPo={l.customerPo} orderNo={l.orderNo} lineNo={l.lineNo} />
            </OneLine>
          ),
          sort: (l) => l.orderNo,
        },
        {
          header: "Customer",
          priority: 1,
          cell: (l) => (
            <OneLine text={`${l.customerCode} ${l.customerName}`} className="max-w-40">
              <CustomerLink code={l.customerCode}>{l.customerName}</CustomerLink>
            </OneLine>
          ),
          sort: (l) => l.customerName,
        },
        {
          header: "Order qty",
          priority: 2,
          cell: (l) => qty(l.quantity),
          numeric: true,
          sort: (l) => l.quantity,
        },
        lines.some((l) => l.orderedQty > 0) && {
          header: "On order",
          priority: 2,
          cell: (l) => qty(l.orderedQty),
          numeric: true,
        },
        lines.some((l) => l.freeStock > 0) && {
          header: "Free in stock",
          priority: 2,
          cell: (l) => qty(l.freeStock),
          numeric: true,
        },
        {
          header: "To order",
          priority: 1,
          cell: (l) => qty(l.toOrderQty),
          numeric: true,
          sort: (l) => l.toOrderQty,
        },
        { header: "Order due", priority: 1, cell: (l) => date(l.dueOn), sort: (l) => l.dueOn },
        lines.some((l) => l.suppliers.length === 0) && {
          header: "Price on file",
          priority: 1,
          cell: (l) =>
            l.suppliers.length === 0 ? (
              <span className="text-warning-ink" title="No supplier price on file for this item">
                None
              </span>
            ) : (
              "Yes"
            ),
        },
        {
          header: "Supplier",
          cell: (l) => {
            const priced = new Set<string>(l.suppliers.map((s) => s.supplierCode));
            return (
              <Choice
                value={draft(l).supplierCode}
                onChange={(code) => change(l, withSupplier(l, code))}
                options={[
                  ...l.suppliers.map((s) => {
                    const price =
                      s.price !== null
                        ? ` · ${formatMoneyIn(s.price, s)} / ${perWord(s.unitCode)}`
                        : "";
                    return [s.supplierCode as string, s.supplierName + price] as const;
                  }),
                  ...suppliers.map((s) => !priced.has(s.code) && ([s.code, s.name] as const)),
                ]}
                placeholder="Choose a supplier"
                aria-label={`Supplier for ${nameOf(l)}`}
                className="w-40 2xl:w-52"
              />
            );
          },
        },
      ]}
      price={{
        header: "Price",
        currency: (l, { supplierCode }) =>
          buying(
            l.suppliers.find((s) => s.supplierCode === supplierCode) ??
              suppliers.find((s) => s.code === supplierCode),
          ),
        around: (box, l, d) => (
          <span className="grid gap-1">
            <span className="flex items-center gap-1.5">
              {box}
              <span className="text-muted-foreground text-xs">/ {perWord(d.unitCode)}</span>
            </span>
            {/* Here, not under Price on file: a narrow screen leaves that column out. */}
            {l.quotedCostEach !== null && (
              <span className="text-muted-foreground text-xs">
                Quoted on {formatMoney(l.quotedCostEach)} each
              </span>
            )}
          </span>
        ),
      }}
    />
  );
}
