import { useAtomValue } from "@effect/atom-react";
import { type KitPartProposal, kitPartPriceEach } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CustomerLink, JobLink, OrderRef, PartLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { describeFailure } from "@/components/production/status";
import { SupplierSelect } from "@/components/purchasing/supplier-select";
import { useAccess } from "@/lib/access";
import { useCadRates } from "@/lib/cad-rates";
import { date, formatMoney, qty } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { useSave } from "@/lib/use-save";
import { kitsKey } from "@/rpc/kits";
import {
  kitPartProposalsAtom,
  purchasingKey,
  raiseKitPartPurchaseOrdersAtom,
} from "@/rpc/purchasing";
import { suppliersAtom } from "@/rpc/suppliers";
import { type BuyDraft, LinesToBuy } from "./lines-to-buy";

/** The part's buying terms, when it has any: "Min. order 1,500 · 5% overs · $50.00 set-up". */
const termsOf = (p: KitPartProposal) =>
  [
    p.moq > 0 && `Min. order ${qty(p.moq)}`,
    p.oversPct > 0 && `${p.oversPct}% overs`,
    p.setupCost > 0 && `${formatMoney(p.setupCost)} set-up in the price`,
  ]
    .filter(Boolean)
    .join(" · ");

const draftOf = (p: KitPartProposal): BuyDraft => ({
  ticked: false,
  supplierCode: p.supplierCode ?? "",
  quantity: String(p.quantity),
  price: undefined,
  dueOn: p.requiredBy,
});

const nameOf = (p: KitPartProposal) => `${p.partNo} on job ${p.kitWoNo}`;

/**
 * Bought-in components open kit jobs are short of (docs/departures.md, "Kits"); what arrives is
 * held for the kit.
 */
export function KitPartsToOrder() {
  const suppliers = AsyncResult.getOrElse(useAtomValue(suppliersAtom), () => []).filter(
    (s) => !s.inactive,
  );
  const { buying } = useCadRates();
  /** The currency of the supplier a line goes to; the proposal's own rate for its own supplier. */
  const currencyOf = (p: KitPartProposal, { supplierCode }: BuyDraft) => {
    const code = suppliers.find((s) => s.code === supplierCode)?.currencyCode ?? p.currencyCode;
    return buying(code === p.currencyCode ? p : { currencyCode: code });
  };
  return (
    <LinesToBuy
      title="Bought-in parts for kits"
      description="Kit components that are bought rather than made, less what is in stock or on order for the kit. What arrives is held for the kit."
      failed="Couldn't load the parts to order for kits. Reload the page."
      result={useAtomValue(kitPartProposalsAtom)}
      save={useSave(raiseKitPartPurchaseOrdersAtom, [purchasingKey, kitsKey], describeFailure)}
      canRaise={useAccess().canCall("raiseKitPartPurchaseOrders")}
      button="Order kit parts"
      keyOf={(p) => `${p.kitWoNo}/${p.partId}`}
      nameOf={nameOf}
      draftOf={draftOf}
      lineOf={(p, _, asked) => ({ ...asked, kitWoNo: p.kitWoNo, partId: p.partId })}
      part={(p) => <PartLink partId={p.partId}>{p.partNo}</PartLink>}
      columns={(proposals, draft, change) => [
        {
          header: "Kit job",
          cell: (p) => <JobLink woNo={p.kitWoNo}>{p.kitWoNo}</JobLink>,
          sort: (p) => p.kitWoNo,
        },
        {
          header: "For order",
          priority: 1,
          cell: (p) =>
            p.salesOrderNo === null ? (
              "—"
            ) : (
              <OneLine text={orderText({ ...p, orderNo: p.salesOrderNo })}>
                <OrderRef
                  link
                  customerPo={p.customerPo}
                  orderNo={p.salesOrderNo}
                  lineNo={p.lineNo}
                />
              </OneLine>
            ),
          sort: (p) => p.salesOrderNo,
        },
        {
          header: "Customer",
          priority: 2,
          cell: (p) => (
            <OneLine
              text={p.customerCode && `${p.customerCode} ${p.customerName ?? ""}`}
              className="max-w-40"
            >
              {p.customerCode && (
                <CustomerLink code={p.customerCode}>
                  {p.customerName ?? p.customerCode}
                </CustomerLink>
              )}
            </OneLine>
          ),
          sort: (p) => p.customerName ?? p.customerCode,
        },
        { header: "Kits", priority: 3, cell: (p) => qty(p.kitQuantity), numeric: true },
        {
          header: "Needs",
          priority: 1,
          cell: (p) => qty(p.requiredQty),
          numeric: true,
          sort: (p) => p.requiredQty,
        },
        {
          header: "Wanted",
          priority: 1,
          cell: (p) => date(p.requiredBy),
          sort: (p) => p.requiredBy,
        },
        proposals.some((p) => termsOf(p)) && {
          header: "Buying terms",
          priority: 2,
          cell: (p) => <OneLine text={termsOf(p)} className="max-w-xs" />,
        },
        {
          header: "Supplier",
          cell: (p) => (
            <SupplierSelect
              label={`Supplier for ${nameOf(p)}`}
              className="w-40 2xl:w-52"
              value={draft(p).supplierCode}
              onChange={(supplierCode) => change(p, { supplierCode })}
            />
          ),
        },
      ]}
      price={{
        header: "$ each",
        currency: currencyOf,
        hasOnFile: (p) => p.unitCost !== null,
        onFile: (p, d) => String(kitPartPriceEach(p, currencyOf(p, d), Number(d.quantity)) ?? ""),
      }}
    />
  );
}
