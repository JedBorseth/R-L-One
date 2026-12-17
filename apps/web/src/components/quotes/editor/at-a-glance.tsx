import { useAtomValue } from "@effect/atom-react";
import type { CustomerCode } from "@rl-one/domain";
import {
  type CalcResult,
  inchesText,
  intText,
  priceBreaks,
  type QuoteDescription,
  type SpecDraft,
} from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { Panel } from "@/components/app/page";
import { useAccess } from "@/lib/access";
import { contactsAtom } from "@/rpc/customers";
import type { QuoteDraft } from "./draft";

/**
 * The quote at a glance, in the order sales read a quote card: who it is for (customer, the
 * buyer), what it is (title and the customer's name for it), then style, inside size, closure,
 * print, board, quantities, margins and pallet. Read from the live draft, so it follows every
 * edit; each line says "—" when the quote does not say.
 */
export function QuoteAtAGlance({
  draft,
  customerName,
  run,
  spec,
  showCosts,
}: {
  readonly draft: QuoteDraft;
  /** The customer's name, when the draft's customer is the saved one. */
  readonly customerName: string | null;
  readonly run: { readonly result: CalcResult; readonly description: QuoteDescription };
  /** What converting the first break would make: style, closure, print. Null if it fails. */
  readonly spec: SpecDraft | null;
  readonly showCosts: boolean;
}) {
  const { header, copy } = draft;
  const { result, description } = run;
  const seesContacts = useAccess().can("contacts.view");
  const breaks = priceBreaks(result, draft.priceOverrides).filter((b) => b.quantity > 0);
  const margins = breaks.map((b) => b.marginPct);
  const dims = description.dims;
  const pallet = result.pallet;
  const closure =
    copy.join ||
    (spec?.closure === "glue"
      ? "Glued"
      : spec?.closure === "stitch"
        ? "Stitched"
        : spec?.closure === "none"
          ? "None (flat)"
          : "");
  const print =
    copy.printed ||
    (spec === null
      ? ""
      : spec.printed
        ? `${spec.colours || 1} colour${spec.colours > 1 ? "s" : ""}`
        : "Plain");

  return (
    <Panel title="At a glance" description="What sales look for, as the quote stands now">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-2.5 text-sm sm:grid-cols-3 xl:grid-cols-4">
        <Fact label="Customer" wide>
          {header.customerCode === null
            ? ""
            : `${customerName ?? header.customerCode} (${header.customerCode})`}
        </Fact>
        {seesContacts && (
          <Fact label="Buyer">
            {header.customerCode !== null && header.contactId !== null ? (
              <ContactName
                customerCode={header.customerCode as CustomerCode}
                contactId={header.contactId}
              />
            ) : (
              ""
            )}
          </Fact>
        )}
        <Fact label="What it is">{header.title}</Fact>
        <Fact label="Customer ref">{copy.yourRef}</Fact>
        <Fact label="Style">{spec?.style ?? ""}</Fact>
        <Fact label={dims && description.dimsAre === "OD" ? "Outside size" : "Inside size"}>
          {dims && dims.length > 0
            ? `${[dims.length, dims.width, ...(dims.depth > 0 ? [dims.depth] : [])]
                .map(inchesText)
                .join(" × ")} in`
            : ""}
        </Fact>
        <Fact label="Closure / join">{closure}</Fact>
        <Fact label="Print">{print}</Fact>
        <Fact label="Board" wide>
          {description.boardLabel ?? ""}
        </Fact>
        <Fact label="Quantities">{breaks.map((b) => intText(b.quantity)).join(" / ")}</Fact>
        {showCosts && (
          <Fact label="Margin">
            {margins.length === 0
              ? ""
              : Math.min(...margins) === Math.max(...margins)
                ? `${margins[0]!.toFixed(1)}%`
                : `${Math.min(...margins).toFixed(1)}–${Math.max(...margins).toFixed(1)}%`}
          </Fact>
        )}
        <Fact label="Pallet">
          {pallet && pallet.perPallet > 0
            ? `${intText(pallet.perPallet)} per pallet, ${inchesText(pallet.load.pallet.w)} × ${inchesText(
                pallet.load.pallet.l,
              )} in`
            : ""}
        </Fact>
      </dl>
    </Panel>
  );
}

function ContactName({
  customerCode,
  contactId,
}: {
  readonly customerCode: CustomerCode;
  readonly contactId: number;
}) {
  const result = useAtomValue(contactsAtom(customerCode));
  if (!AsyncResult.isSuccess(result)) return null;
  const c = result.value.find((x) => x.id === contactId);
  return <>{c ? [c.forename, c.surname].filter(Boolean).join(" ") : `Contact #${contactId}`}</>;
}

function Fact({
  label,
  wide,
  children,
}: {
  readonly label: string;
  readonly wide?: boolean;
  readonly children: ReactNode;
}) {
  const empty = children === "" || children === null || children === undefined;
  return (
    <div className={wide ? "col-span-2 min-w-0" : "min-w-0"}>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      {/* Values wrap rather than cut off: a long customer name reads in full. */}
      <dd className="mt-0.5 break-words">
        {empty ? <span className="text-muted-foreground/60">—</span> : children}
      </dd>
    </div>
  );
}
