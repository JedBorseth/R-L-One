import {
  DELIVERY_OUTCOME_LABELS,
  type ShortLine,
  type SignedOutcome,
  type StopLine,
  type TripStop,
} from "@rl-one/domain";
import { receiverLabel } from "@/components/delivery/delivery-record-dialogs";
import { dateTime, formatPlace, qty } from "@/lib/format";

/** What a delivery's signed copies and its screen at the door say (docs/transport.md, "Driver mode"). */

/** What the paper that went with a load calls itself: a blind one never says BOL (`bolLabel`). */
export const paperName = (stop: Pick<TripStop, "blind" | "despatchNo">) =>
  stop.blind ? `Packing slip ${stop.despatchNo}` : `BOL ${stop.despatchNo}`;

/** Who the stop is for, to anyone at the door: a blind load names only the consignee. */
export const stopName = (stop: Pick<TripStop, "blind" | "customerName" | "deliverTo">) =>
  stop.blind ? stop.deliverTo.name : stop.customerName;

/**
 * The goods as the paper with them names them: a blind packing slip has the description and not
 * our item number.
 */
export const shownLines = (stop: Pick<TripStop, "blind" | "lines">): ReadonlyArray<StopLine> =>
  (stop.lines ?? []).map((line) =>
    stop.blind && line.description !== ""
      ? { ...line, partNo: line.description, description: "" }
      : line,
  );

/** A line a piece of the load: "150 × ZZ-1 Tray", or "Short: 140 of 150 × ZZ-1 Tray". */
export const goodsLines = (
  lines: ReadonlyArray<StopLine>,
  shortLines: ReadonlyArray<ShortLine>,
): ReadonlyArray<string> =>
  lines.map((line) => {
    const short = shortLines.find((s) => s.despatchLineId === line.despatchLineId);
    const what = [line.partNo, line.description].filter((s) => s !== "").join(" ");
    return short
      ? `Short: ${qty(short.delivered)} of ${qty(line.quantity)} × ${what}`
      : `${qty(line.quantity)} × ${what}`;
  });

const CUSTOMER_OUTCOMES: Record<SignedOutcome, string> = {
  delivered: "Delivered",
  short: "Delivered short",
  damaged: `Delivered, ${DELIVERY_OUTCOME_LABELS.damaged.toLowerCase()}`,
  refused: "Refused",
};

/**
 * The customer's copy: where it went, the goods and how it went, when and who signed. Never the
 * photo, the location, the note or who drove ("Emailing the proof of delivery").
 */
export const customerCopyLines = (
  stop: Pick<TripStop, "blind" | "customerPos" | "deliverTo" | "lines">,
  signed: {
    readonly outcome: SignedOutcome;
    readonly receiverName: string;
    readonly capturedAt: Date;
    readonly shortLines: ReadonlyArray<ShortLine>;
  },
): ReadonlyArray<string> =>
  [
    stop.customerPos.length > 0 ? `PO ${stop.customerPos.join(", ")}` : "",
    `Ship to: ${[stop.deliverTo.name, ...stop.deliverTo.lines, ...formatPlace(stop.deliverTo)]
      .filter((part) => part.trim() !== "")
      .join(", ")}`,
    ...goodsLines(shownLines(stop), signed.shortLines),
    `${CUSTOMER_OUTCOMES[signed.outcome]}: ${dateTime(signed.capturedAt)}`,
    signed.receiverName ? `${receiverLabel(signed.outcome)}: ${signed.receiverName}` : "",
  ].filter((line) => line !== "");
