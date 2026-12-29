import type { PriceIncreaseLetter, PriceIncreaseLetterItem } from "@rl-one/domain";
import {
  AddressBlock,
  FactList,
  Letterhead,
  PrintSheet,
  SectionHeading,
} from "@/components/print/print-page";
import { linePrice, qty, todayIso } from "@/lib/format";
import { longDate, pctText } from "./increase-meta";

/**
 * The letter that tells a customer about a price increase (go-live questionnaire Q7): the %
 * and the date it starts, and each of their prices before and after. Never costs or margins.
 * Printed (or copied into an email); nothing is sent from RL One yet.
 */

const COMPANY = "RL Packaging";

/** A quoted lot is a price for that quantity; a price list has no one quantity, so it is each. */
const isLot = (item: PriceIncreaseLetterItem) =>
  item.priceUnitCode === "LOT" && item.basis === "break";

const unitText = (item: PriceIncreaseLetterItem) =>
  item.priceUnitCode === "THO" ? "per 1,000" : isLot(item) ? "lot" : "each";

/** "From 0" reads as "Any quantity"; a band starts at its quantity, a break is that quantity. */
const quantityText = (item: PriceIncreaseLetterItem) =>
  item.basis === "band"
    ? item.quantity <= 1
      ? "Any quantity"
      : `${qty(item.quantity)} and over`
    : qty(item.quantity);

/** Prices are per each in the database; a per-1,000 or a lot price reads as such. */
const shown = (item: PriceIncreaseLetterItem, value: number) =>
  item.priceUnitCode === "THO"
    ? linePrice(value * 1000, 1000)
    : isLot(item)
      ? linePrice(value * item.quantity, 0)
      : linePrice(value, 1);

const paragraphs = (letter: PriceIncreaseLetter) => {
  const starts = longDate(letter.effectiveDate);
  const change =
    letter.pct > 0
      ? `prices on your items will increase by ${pctText(letter.pct)}`
      : `prices on your items will change by ${pctText(letter.pct)}`;
  return [
    `Thank you for your business with ${COMPANY}. We are writing to let you know about a price adjustment on your orders.`,
    "Over the past year our corrugated board suppliers have raised their prices, and costs for labour, freight and other materials have gone up as well. We have held our prices as long as we could and kept this change as small as possible.",
    `Starting ${starts}, ${change}. Orders we receive before that date will be billed at your current pricing.${
      letter.items.length > 0 ? " Your new prices are listed below." : ""
    }`,
    "If you have any questions, or would like to talk about order quantities or scheduling that could help offset the change, please give us a call.",
    "We appreciate working with you.",
  ];
};

/** The letter as plain text, for an email. */
export const letterText = (letter: PriceIncreaseLetter, signedBy: string): string =>
  [
    longDate(todayIso()),
    "",
    letter.customerName,
    "",
    `Price adjustment effective ${longDate(letter.effectiveDate)}`,
    "",
    "Hello,",
    "",
    ...paragraphs(letter).flatMap((p) => [p, ""]),
    ...(letter.items.length > 0
      ? [
          ...letter.items.map(
            (i) =>
              `${i.partNo}${i.customerRef ? ` (${i.customerRef})` : ""} ${i.description}, ${quantityText(i)}: ${shown(i, i.oldPrice)} -> ${shown(i, i.newPrice)} ${unitText(i)} (${letter.currencyCode})`,
          ),
          "",
        ]
      : []),
    signedBy,
    COMPANY,
  ].join("\n");

export function IncreaseLetterDocument({
  letter,
  signedBy,
}: {
  readonly letter: PriceIncreaseLetter;
  readonly signedBy: string;
}) {
  return (
    <PrintSheet
      label={`Price increase letter for ${letter.customerName}`}
      className="space-y-5 text-[12px]"
    >
      <Letterhead title="Price adjustment">
        <FactList
          className="ml-auto w-fit text-[12px]"
          facts={[
            ["Date", longDate(todayIso())],
            ["Account", letter.customerCode],
            ["Effective", longDate(letter.effectiveDate)],
          ]}
        />
      </Letterhead>

      {letter.status === "draft" && (
        <p className="border-foreground rounded-sm border-2 px-3 py-1.5 text-center text-[13px] font-semibold tracking-[0.04em] uppercase">
          Draft: not approved yet
        </p>
      )}

      <div>
        <SectionHeading>To</SectionHeading>
        <AddressBlock address={letter.address} />
      </div>

      <div className="space-y-3 text-[13px] leading-relaxed">
        <p className="font-semibold">Price adjustment effective {longDate(letter.effectiveDate)}</p>
        <p>Hello,</p>
        {paragraphs(letter).map((p) => (
          <p key={p}>{p}</p>
        ))}
      </div>

      {letter.items.length > 0 && (
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="border-foreground border-b text-left">
              <th className="py-1 pr-2 font-semibold">Part</th>
              <th className="py-1 pr-2 font-semibold">Description</th>
              <th className="py-1 pr-2 font-semibold">Quantity</th>
              <th className="py-1 pr-2 text-right font-semibold">Current price</th>
              <th className="py-1 text-right font-semibold">
                From {longDate(letter.effectiveDate)}
              </th>
            </tr>
          </thead>
          <tbody className="tabular">
            {letter.items.map((i) => (
              <tr
                key={`${i.partNo}-${i.basis}-${i.quantity}`}
                className="border-border border-b align-top"
              >
                <td className="py-1 pr-2 font-mono">
                  {i.partNo}
                  {i.customerRef && (
                    <div className="text-muted-foreground font-sans">Your ref {i.customerRef}</div>
                  )}
                </td>
                <td className="py-1 pr-2">{i.description}</td>
                <td className="py-1 pr-2">{quantityText(i)}</td>
                <td className="py-1 pr-2 text-right">
                  {shown(i, i.oldPrice)} {unitText(i)}
                </td>
                <td className="py-1 text-right font-semibold">
                  {shown(i, i.newPrice)} {unitText(i)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {letter.items.length > 0 && (
        <p className="text-muted-foreground text-[11px]">
          Prices in {letter.currencyCode}, before taxes.
        </p>
      )}

      <div className="text-[13px]">
        <p>Sincerely,</p>
        <p className="mt-6 font-medium">{signedBy}</p>
        <p>{COMPANY}</p>
      </div>
    </PrintSheet>
  );
}
