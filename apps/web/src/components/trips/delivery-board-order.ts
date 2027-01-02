import type {
  BoardStop,
  DeliveryBoardItem,
  DeliveryCard,
  DeliveryNote,
  IsoDate,
} from "@rl-one/domain";

/** The pure half of the delivery board: what a card is called, where it goes, and lanes' order. */

/** On a day: on our trip `tripNo`, on courier trip `courierTripId`, or on the day alone (neither). */
interface DayPlace {
  readonly lane: "day";
  readonly date: string;
  readonly tripNo: number | null;
  readonly courierTripId?: number | null;
}
/** Where a note goes: anywhere but Unscheduled. */
export type NotePlace = { readonly lane: "hold" | "pickup" } | DayPlace;
export type Place = { readonly lane: "unscheduled" } | NotePlace;

/** A delivery, a stop that is not one (docs/transport.md, "Board stops"), or a note. */
export type Entry = DeliveryCard | BoardStop | DeliveryNote;
export const isStop = (e: Entry): e is BoardStop => "stopId" in e;
export const isNote = (e: Entry): e is DeliveryNote => "noteId" in e;

export const cardKey = (c: {
  readonly salesOrderLineId: number;
  readonly callOffSeq: number | null;
}) => `${c.salesOrderLineId}-${c.callOffSeq ?? 0}`;

export const entryKey = (e: Entry) =>
  isStop(e) ? `stop-${e.stopId}` : isNote(e) ? `note-${e.noteId}` : cardKey(e);

export const orderText = (c: Pick<DeliveryCard, "orderNo" | "lineNo" | "callOffSeq">) =>
  `${c.orderNo}/${c.lineNo}${c.callOffSeq === null ? "" : ` #${c.callOffSeq}`}`;

const BOARD_FLAGS: Partial<Record<DeliveryCard["board"] & string, string>> = {
  to_order: "Board to order",
  ordered: "Board on order",
  late: "Board late",
};
/** Why the job's board isn't in yet; null when it is, or none is needed. */
export const materialFlag = (c: Pick<DeliveryCard, "board">): string | null =>
  (c.board && BOARD_FLAGS[c.board]) ?? null;

/** A place as the server takes a stop's: never on a courier trip. */
export const stopPlaced = <P extends Place>(place: P) => ({
  lane: place.lane as P["lane"],
  ...(place.lane === "day" ? { date: place.date as IsoDate, tripNo: place.tripNo } : {}),
});

/** A place as the server takes a delivery's or a note's. */
export const placed = <P extends Place>(place: P) => ({
  ...stopPlaced(place),
  ...(place.lane === "day" ? { courierTripId: place.courierTripId ?? null } : {}),
});

/** Low first, then those nobody has put in order, as the board lists them (by due date). */
export const byPosition = <T>(
  cards: ReadonlyArray<T>,
  positionOf: (card: T) => number | null,
): Array<T> =>
  cards
    .map((card) => ({ card, at: positionOf(card) ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => (a.at === b.at ? 0 : a.at - b.at))
    .map((x) => x.card);

/** A lane with `card` taken out and put in front of the card keyed `before`, or last (null). */
export const putBefore = <T>(
  lane: ReadonlyArray<T>,
  card: T,
  before: string | null,
  keyOf: (card: T) => string,
): Array<T> => {
  const key = keyOf(card);
  const rest = lane.filter((c) => keyOf(c) !== key);
  const at = before === null ? -1 : rest.findIndex((c) => keyOf(c) === before);
  return at < 0 ? [...rest, card] : rest.toSpliced(at, 0, card);
};

export const sameKeys = <T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>, keyOf: (card: T) => string) =>
  a.length === b.length && a.every((c, i) => keyOf(c) === keyOf(b[i]!));

/** A lane's cards, stops and notes as the server takes an order. */
export const entryItems = (entries: ReadonlyArray<Entry>): Array<DeliveryBoardItem> =>
  entries.map((e) =>
    isStop(e)
      ? { kind: "stop", stopId: e.stopId }
      : isNote(e)
        ? { kind: "note", noteId: e.noteId }
        : {
            kind: "delivery",
            salesOrderLineId: e.salesOrderLineId,
            callOffSeq: e.callOffSeq,
          },
  );
