import {
  type Announcements,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  MeasuringStrategy,
  pointerWithin,
  rectIntersection,
  useDndContext,
  useDraggable,
  useDroppable,
} from "@dnd-kit/core";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoardStop,
  type CameBackBol,
  COURIER_CARRIER_MAX,
  type CourierTrip,
  DELIVERY_NOTE_COLOURS,
  DELIVERY_NOTE_MAX,
  type DeliveryBoard,
  type DeliveryBoardItem,
  type DeliveryBoardTrip,
  type DeliveryCard,
  type DeliveryLane,
  type DeliveryNote,
  type DeliveryNoteColour,
  type DeliveryTag,
  dayTripName,
  type IsoDate,
  type OffTripBol,
  type RouteStop,
  type ScheduleStock,
  TRIP_STATUS_LABELS,
  tripLabel,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ExternalLinkIcon,
  LockIcon,
  MoreHorizontalIcon,
  MoveIcon,
  PackageIcon,
  PencilIcon,
  PlusIcon,
  StickyNoteIcon,
  Trash2Icon,
  TriangleAlertIcon,
  TruckIcon,
} from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { toast } from "sonner";
import { DespatchLink } from "@/components/links";
import { shownRects } from "@/components/planning/dnd";
import { grabCard, useCardSensors } from "@/components/planning/sensors";
import { RushTag } from "@/components/rush";
import {
  AddStopButton,
  PoPickupDialog,
  type PoPickupRequest,
  QuickStopDialog,
  type QuickStopRequest,
  StopBody,
  StopCard,
  type StopDrag,
  stopKey,
  stopTitle,
} from "@/components/trips/board-stops";
import { columnUnder } from "@/components/trips/column-under";
import { AppointmentButton, AppointmentChip } from "@/components/trips/delivery-card-appointment";
import {
  CardBolButton,
  CardBolHint,
  CardShipButton,
  useRestoreBoardScroll,
} from "@/components/trips/delivery-card-bol";
import {
  CardTagsMenu,
  DeliveryTagsDialog,
  TagChip,
  tagsOf,
} from "@/components/trips/delivery-card-tags";
import { LeftFromEarlier } from "@/components/trips/left-from-earlier";
import { MoveStopMenu } from "@/components/trips/move-stop-menu";
import { sidewaysAutoScroll, useVerticalSlide } from "@/components/trips/vertical-slide";
import { warnOfTrip } from "@/components/trips/warn-of-trip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger } from "@/lib/format";
import { useOpenOnToday } from "@/lib/planning-back";
import { cn } from "@/lib/utils";
import { driversAtom, trucksAtom } from "@/rpc/transport";
import {
  createTripMutation,
  deleteCourierTripMutation,
  deleteDeliveryNoteMutation,
  deleteTripMutation,
  moveBoardStopMutation,
  moveDeliveryCardMutation,
  moveDeliveryNoteMutation,
  orderDeliveryLaneMutation,
  saveCourierTripMutation,
  saveDeliveryNoteMutation,
  tripsKey,
  updateTripMutation,
} from "@/rpc/trips";
import { byPosition, placeItems, putBefore, sameKeys } from "./delivery-board-order";
import { PinnedScrollStrip } from "./pinned-scroll-strip";
import { RouteMapsMenu } from "./route-maps";

/**
 * The delivery board (Trello card 62; docs/transport.md, "Delivery board"): the delivery
 * schedule as lanes, as the shop planned deliveries on its Trello board. Unscheduled, Hold and
 * Customer pick-up / courier on the left, then a lane per weekday of this week and next, each
 * with its trips. Cards drag between lanes; a drop on a day with trips asks which one.
 */

/**
 * Where a card or note goes. On a day: on our trip `tripNo`, on courier trip `courierTripId`,
 * or on the day alone (neither).
 */
export type Place =
  | { readonly lane: "unscheduled" | "hold" | "pickup" }
  | {
      readonly lane: "day";
      readonly date: string;
      readonly tripNo: number | null;
      readonly courierTripId?: number | null;
    };

type DragData =
  | { readonly kind: "card"; readonly card: DeliveryCard }
  | { readonly kind: "note"; readonly note: DeliveryNote }
  | StopDrag;

export type DropData =
  /** A holding lane. */
  | { readonly kind: "lane"; readonly lane: "unscheduled" | "hold" | "pickup" }
  /** A day lane: on a day with trips, which one is asked. */
  | { readonly kind: "day"; readonly date: string }
  /** A day's "no trip yet" part. */
  | { readonly kind: "day-free"; readonly date: string }
  /** One of a day's trips; `name` as staff say it, "Trip 1". */
  | { readonly kind: "trip"; readonly date: string; readonly tripNo: number; readonly name: string }
  /** One of a day's courier trips. */
  | {
      readonly kind: "courier";
      readonly date: string;
      readonly courierTripId: number;
      readonly name: string;
    }
  /** The Trips tab's "Not on a trip": off its trip, staying on its day. */
  | { readonly kind: "off-trip" }
  /** In front of a card, where it sits (Trello card 75): `key` is the card's, `label` names it. */
  | {
      readonly kind: "before";
      readonly place: Place;
      readonly key: string;
      readonly label: string;
    };

/** The holding lanes that lead the days; Unscheduled stays beside them all. */
const HOLDING: ReadonlyArray<{ lane: "hold" | "pickup"; title: string }> = [
  { lane: "hold", title: "Hold" },
  { lane: "pickup", title: "Customer pick-up / courier" },
];

const LANE_TITLES: Record<DeliveryLane, string> = {
  unscheduled: "Unscheduled",
  hold: "Hold",
  pickup: "Customer pick-up / courier",
  day: "Day",
};

const weekday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
/** "Mon 12/21/26". */
export const dayText = (iso: string) =>
  `${weekday.format(new Date(`${iso}T00:00:00Z`))} ${formatDate(iso)}`;

export const cardKey = (c: {
  readonly salesOrderLineId: number;
  readonly callOffSeq: number | null;
}) => `${c.salesOrderLineId}-${c.callOffSeq ?? 0}`;

/**
 * A card in a lane: a delivery, a stop that is not one (docs/transport.md, "Board stops"), or a
 * note (Trello card 81).
 */
export type Entry = DeliveryCard | BoardStop | DeliveryNote;
export const isStop = (e: Entry): e is BoardStop => "stopId" in e;
export const isNote = (e: Entry): e is DeliveryNote => "noteId" in e;
export const noteKey = (n: DeliveryNote) => `note-${n.noteId}`;
const entryKey = (e: Entry) => (isStop(e) ? stopKey(e) : isNote(e) ? noteKey(e) : cardKey(e));

/** A lane's cards, stops and notes as the server takes an order (Trello cards 75 and 81). */
const entryItems = (entries: ReadonlyArray<Entry>): Array<DeliveryBoardItem> =>
  entries.map((e) =>
    isStop(e)
      ? { kind: "stop", stopId: e.stopId }
      : isNote(e)
        ? { kind: "note", noteId: e.noteId }
        : placeItems([e])[0]!,
  );

export const orderText = (c: DeliveryCard) =>
  `${c.orderNo}/${c.lineNo}${c.callOffSeq === null ? "" : ` #${c.callOffSeq}`}`;

/** A trip that has left can't take or give up lines. */
const locked = (c: DeliveryCard) => c.tripNo !== null && c.tripStatus !== "planned";

/** The place a card shows in on this board. */
const placeOf = (c: DeliveryCard, days: ReadonlySet<string>): Place => {
  if (c.lane === "day" && c.plannedOn !== null && days.has(c.plannedOn))
    return { lane: "day", date: c.plannedOn, tripNo: c.tripNo, courierTripId: c.courierTripId };
  if (c.lane === "hold" || c.lane === "pickup") return { lane: c.lane };
  return { lane: "unscheduled" };
};

/** The place a note shows in on this board; null for a day the board doesn't show. */
const noteHome = (n: DeliveryNote, days: ReadonlySet<string>): Place | null =>
  n.lane === "day"
    ? n.noteDate !== null && days.has(n.noteDate)
      ? { lane: "day", date: n.noteDate, tripNo: n.tripNo, courierTripId: n.courierTripId }
      : null
    : { lane: n.lane };

/** The place a stop shows in on this board. */
const stopHome = (s: BoardStop, days: ReadonlySet<string>): Place =>
  s.lane === "day" && s.plannedOn !== null && days.has(s.plannedOn)
    ? { lane: "day", date: s.plannedOn, tripNo: s.tripNo }
    : s.lane === "hold" || s.lane === "pickup"
      ? { lane: s.lane }
      : { lane: "unscheduled" };

const samePlace = (a: Place, b: Place) =>
  a.lane === b.lane &&
  (a.lane !== "day" ||
    (b.lane === "day" &&
      a.date === b.date &&
      a.tripNo === b.tripNo &&
      (a.courierTripId ?? null) === (b.courierTripId ?? null)));

/** "Trip 1 (RT-101)": how staff say it, then its number. */
export const ourTripName = (trip: DeliveryBoardTrip) =>
  `${dayTripName(trip)} (${tripLabel(trip.tripNo)})`;

const describePlace = (place: Place, board: Pick<DeliveryBoard, "trips" | "courierTrips">) => {
  if (place.lane !== "day") return LANE_TITLES[place.lane];
  const trip = board.trips.find((t) => t.tripNo === place.tripNo);
  const courier = board.courierTrips.find((t) => t.courierTripId === place.courierTripId);
  const name = trip ? ourTripName(trip) : courier ? dayTripName(courier) : null;
  return `${dayText(place.date)}${name ? `, ${name}` : ""}`;
};

const describeDrag = (data: DragData | undefined) =>
  data?.kind === "card"
    ? `Order ${orderText(data.card)}`
    : data?.kind === "note"
      ? "Note"
      : data?.kind === "stop"
        ? `Stop ${stopTitle(data.stop)}`
        : "Card";

const describeDrop = (data: DropData | undefined) => {
  switch (data?.kind) {
    case "lane":
      return LANE_TITLES[data.lane];
    case "day":
      return dayText(data.date);
    case "day-free":
      return `${dayText(data.date)}, no trip`;
    case "trip":
    case "courier":
      return `${dayText(data.date)}, ${data.name}`;
    case "off-trip":
      return "Not on a trip";
    case "before":
      return `the place of ${data.label}`;
    default:
      return "nothing";
  }
};

/** Anything goes in front of a card; a note goes anywhere but Unscheduled (Trello card 81). */
const accepts = (drag: DragData | undefined, drop: DropData | undefined) =>
  (drag?.kind === "card" && drop !== undefined) ||
  // Courier trips are the board's own grouping of deliveries: a stop needs our truck.
  (drag?.kind === "stop" &&
    drop !== undefined &&
    drop.kind !== "courier" &&
    !(drop.kind === "before" && drop.place.lane === "day" && drop.place.courierTripId != null)) ||
  (drag?.kind === "note" &&
    drop !== undefined &&
    !(drop.kind === "lane" && drop.lane === "unscheduled") &&
    !(drop.kind === "before" && drop.place.lane === "unscheduled"));

/** A card before its trip or lane, a trip before its day. */
const rank = (drop: DropData | undefined) =>
  drop?.kind === "before" ? 0 : drop?.kind === "day" ? 2 : 1;

/**
 * What is under the pointer (the dragged card's box for the keyboard), among targets that show
 * on screen; a day's trip before the day itself. Below a short lane, that lane.
 */
const boardCollisions: CollisionDetection = (args) => {
  const drag = args.active.data.current as DragData | undefined;
  const accepted = args.droppableContainers.filter((c) =>
    accepts(drag, c.data.current as DropData | undefined),
  );
  const droppableRects = shownRects(args.droppableRects, accepted);
  const droppableContainers = accepted.filter((c) => droppableRects.has(c.id));
  const scoped = { ...args, droppableContainers, droppableRects };
  const dataOf = (id: string | number) =>
    droppableContainers.find((c) => c.id === id)?.data.current as DropData | undefined;
  const pointer = args.pointerCoordinates;
  const hits = pointer ? pointerWithin(scoped) : [];
  if (pointer && hits.length === 0) {
    const under = columnUnder(
      pointer,
      droppableContainers.flatMap((c) => {
        const box = droppableRects.get(c.id);
        return box && dataOf(c.id)?.kind !== "before" ? [{ id: c.id, box }] : [];
      }),
    );
    if (under) return [{ id: under.id }];
  }
  const found = hits.length > 0 ? hits : rectIntersection(scoped);
  return [...found].sort((a, b) => rank(dataOf(a.id)) - rank(dataOf(b.id)));
};

interface BoardContextValue {
  readonly today: string;
  readonly days: ReadonlyArray<string>;
  readonly trips: ReadonlyArray<DeliveryBoardTrip>;
  readonly cards: ReadonlyArray<DeliveryCard>;
  readonly tags: ReadonlyArray<DeliveryTag>;
  readonly courierTrips: ReadonlyArray<CourierTrip>;
  /** BOLs already shipped, on their trips: no longer cards. */
  readonly shipped: DeliveryBoard["shipped"];
  readonly canEdit: boolean;
  /** Where a card shows, counting moves the board has not caught up with. */
  readonly placeOfCard: (card: DeliveryCard) => Place;
  /**
   * Cards of one lane or trip as shown: in the lane's order (Trello card 75) and through the
   * Stock filter (card 74).
   */
  readonly shown: (cards: ReadonlyArray<DeliveryCard>) => Array<DeliveryCard>;
  /** Whether a card passes the Stock filter. */
  readonly shows: (card: DeliveryCard) => boolean;
  readonly onMoveCard: (card: DeliveryCard) => void;
  readonly onManageTags: () => void;
  /** Straight onto a place, without the move dialog (the card's Trip picker). */
  readonly onPlaceCard: (card: DeliveryCard, place: Place) => void;
  /** Add a trip on a day: on one of our trucks, or a courier trip (null). */
  readonly onAddTrip: (date: string, truckCode: string | null) => void;
  readonly onSetDriver: (trip: DeliveryBoardTrip, driverCode: string | null) => void;
  readonly onDeleteTrip: (trip: DeliveryBoardTrip) => void;
  readonly onNameCourier: (trip: CourierTrip) => void;
  readonly onDeleteCourier: (trip: CourierTrip) => void;
  /** Add a note at `place` (null `note`), or change one's words and colour. */
  readonly onEditNote: (note: DeliveryNote | null, place: Place) => void;
  readonly onColourNote: (note: DeliveryNote, colour: DeliveryNoteColour) => void;
  readonly onMoveNote: (note: DeliveryNote) => void;
  readonly onDeleteNote: (note: DeliveryNote) => void;
  /** Where a note shows, counting moves the board has not caught up with. */
  readonly placeOfNote: (note: DeliveryNote) => Place;
  /** A note nobody has put in order: at the top where it sits (Trello card 81). */
  readonly unplaced: (note: DeliveryNote) => boolean;
  /** Stops that are not deliveries, by where they show (`laneKey`), in its order. */
  readonly stopsAt: (key: string) => ReadonlyArray<BoardStop>;
  /**
   * A lane's cards, stops and notes together, in its order; the Stock filter hides only cards.
   * On a trip its stops come last, in the trip's order of stops.
   */
  readonly entriesAt: (key: string) => ReadonlyArray<Entry>;
  /** Each courier trip's deliveries where they go, for Google Maps (Trello card 82). */
  readonly courierRoute: (courierTripId: number) => ReadonlyArray<RouteStop>;
  /** Where a stop shows, counting moves the board has not caught up with. */
  readonly placeOfStop: (stop: BoardStop) => Place;
  readonly onAddStop: (place: Place, po: boolean) => void;
  readonly onEditStop: (stop: BoardStop) => void;
  readonly onMoveStop: (stop: BoardStop) => void;
}

const BoardContext = createContext<BoardContextValue | null>(null);
export const useBoard = () => {
  const value = useContext(BoardContext);
  if (!value) throw new Error("useBoard outside the delivery board");
  return value;
};

interface Pending {
  readonly board: DeliveryBoard;
  /** Cards and stops just moved (by `entryKey`): where they went. */
  readonly places: ReadonlyMap<string, Place>;
  /** Lanes just put in order: their cards' and stops' keys, top first. */
  readonly orders: ReadonlyMap<string, ReadonlyArray<string>>;
}

/** What the move dialog asks about: a card, note or stop, and where it starts. */
interface MoveRequest {
  readonly card?: DeliveryCard;
  readonly note?: DeliveryNote;
  readonly stop?: BoardStop;
  readonly place: Place;
  /** Dropped on a day with trips: which trip is the question. */
  readonly askTrip: boolean;
}

interface NoteRequest {
  readonly note: DeliveryNote | null;
  readonly place: Place;
}

export function DeliveryBoardView({
  board,
  today,
  layout,
  stock,
}: {
  readonly board: DeliveryBoard;
  readonly today: string;
  /** Another way to lay the cards out than lanes, such as the Trips tab. */
  readonly layout?: () => ReactNode;
  /** Only the deliveries its stock covers (ready to go), or only those short (Trello card 74). */
  readonly stock?: ScheduleStock | undefined;
}) {
  const canEdit = useAccess().canCall("moveDeliveryCard");
  const move = useAtomSet(moveDeliveryCardMutation, { mode: "promiseExit" });
  const orderLane = useAtomSet(orderDeliveryLaneMutation, { mode: "promiseExit" });
  const saveNote = useAtomSet(saveDeliveryNoteMutation, { mode: "promiseExit" });
  const moveNoteRpc = useAtomSet(moveDeliveryNoteMutation, { mode: "promiseExit" });
  const deleteNote = useAtomSet(deleteDeliveryNoteMutation, { mode: "promiseExit" });
  const createTrip = useAtomSet(createTripMutation, { mode: "promiseExit" });
  const moveStopRpc = useAtomSet(moveBoardStopMutation, { mode: "promiseExit" });
  const [stopAsked, setStopAsked] = useState<QuickStopRequest | null>(null);
  const [poAsked, setPoAsked] = useState<PoPickupRequest | null>(null);
  const updateTrip = useAtomSet(updateTripMutation, { mode: "promiseExit" });
  const deleteTrip = useAtomSet(deleteTripMutation, { mode: "promiseExit" });
  const saveCourier = useAtomSet(saveCourierTripMutation, { mode: "promiseExit" });
  const deleteCourier = useAtomSet(deleteCourierTripMutation, { mode: "promiseExit" });
  const [courierAsked, setCourierAsked] = useState<CourierTrip | null>(null);
  const [dragged, setDragged] = useState<DragData | null>(null);
  useVerticalSlide(dragged !== null);
  const [asked, setAsked] = useState<MoveRequest | null>(null);
  const [noteAsked, setNoteAsked] = useState<NoteRequest | null>(null);
  const [tagsOpen, setTagsOpen] = useState(false);
  useOpenOnToday(board.days, today);
  useRestoreBoardScroll();
  /** Where cards were just put, and lanes just put in order, shown until the board catches up. */
  const [pending, setPending] = useState<Pending>({ board, places: new Map(), orders: new Map() });
  const fresh = pending.board === board;
  const pendingPlaces = fresh ? pending.places : new Map<string, Place>();
  const pendingOrders = fresh ? pending.orders : new Map<string, ReadonlyArray<string>>();
  const later = (change: (p: Pending) => Partial<Omit<Pending, "board">>) =>
    setPending((p) => {
      const base: Pending = p.board === board ? p : { board, places: new Map(), orders: new Map() };
      return { ...base, ...change(base) };
    });

  const days = board.days;
  const daySet = useMemo(() => new Set<string>(days), [days]);
  const sensors = useCardSensors();

  const shownPlace = (c: DeliveryCard) => pendingPlaces.get(cardKey(c)) ?? placeOf(c, daySet);
  /** Where a stop shows, counting a move the board has not caught up with. */
  const stopPlace = (s: BoardStop) => pendingPlaces.get(stopKey(s)) ?? stopHome(s, daySet);
  /** Where a note shows, counting a move the board has not caught up with. */
  const notePlace = (n: DeliveryNote): Place =>
    pendingPlaces.get(noteKey(n)) ?? noteHome(n, daySet) ?? { lane: "hold" };
  /** Where an entry shows. */
  const entryPlace = (e: Entry) =>
    isStop(e) ? stopPlace(e) : isNote(e) ? notePlace(e) : shownPlace(e);
  const plannedTrips = (date: string) => [
    ...board.trips.filter((t) => t.tripDate === date && t.status === "planned"),
    ...board.courierTrips.filter((t) => t.tripDate === date),
  ];

  /** A place's lane on the board: a holding lane, or a day's trip, courier trip or neither. */
  const laneKey = (place: Place) =>
    place.lane === "day"
      ? `day:${place.date}:${
          place.tripNo !== null && board.trips.some((t) => t.tripNo === place.tripNo)
            ? place.tripNo
            : place.courierTripId != null &&
                board.courierTrips.some((t) => t.courierTripId === place.courierTripId)
              ? `c${place.courierTripId}`
              : "free"
        }`
      : place.lane;

  // Each card in its lane, in the lane's order (Trello card 75); a day's cards by trip. Stops
  // that are not deliveries share a lane's order; on a trip they follow its cards, in the
  // trip's order of stops (docs/transport.md, "Board stops"). Notes share the order too, on a
  // trip the trip's; one nobody has put in order sits at the top (Trello card 81).
  const byLane = new Map<string, Array<Entry>>();
  const tripLanes = new Set<string>();
  const addTo = (place: Place, entry: Entry) => {
    const key = laneKey(place);
    if (place.lane === "day" && place.tripNo !== null && !key.endsWith(":free")) tripLanes.add(key);
    const list = byLane.get(key) ?? [];
    list.push(entry);
    byLane.set(key, list);
  };
  for (const card of board.cards) addTo(shownPlace(card), card);
  for (const stop of board.stops) addTo(stopPlace(stop), stop);
  for (const note of board.notes)
    if (pendingPlaces.has(noteKey(note)) || noteHome(note, daySet) !== null)
      addTo(notePlace(note), note);
  /** Notes nobody has put in order where they sit, by key: at the top. */
  const unplacedNotes = new Set<string>();
  for (const [key, list] of byLane) {
    // A lane just put in order shows that order; a card just moved in, last; a note, first.
    const wanted = pendingOrders.get(key);
    const at = new Map(wanted?.map((k, i) => [k, i]));
    const position = (e: Entry) =>
      wanted ? (at.get(entryKey(e)) ?? null) : pendingPlaces.has(entryKey(e)) ? null : e.position;
    const top = list.filter((e) => isNote(e) && position(e) === null);
    for (const n of top) unplacedNotes.add(entryKey(n));
    const rest = list.filter((e) => !unplacedNotes.has(entryKey(e)));
    byLane.set(
      key,
      tripLanes.has(key)
        ? [
            ...top,
            ...byPosition(
              rest.filter((e) => !isStop(e)),
              position,
            ),
            ...byPosition(rest.filter(isStop), (s) =>
              pendingPlaces.has(stopKey(s)) ? null : s.position,
            ),
          ]
        : [...top, ...byPosition(rest, position)],
    );
  }
  /** Each card's place in its lane's order. */
  const rankIn = new Map<string, number>();
  for (const list of byLane.values())
    for (const [i, e] of list.entries()) rankIn.set(entryKey(e), i);
  /**
   * Every card in a lane, the stock filter's hidden ones too: a new order lists them all. A
   * trip's order is its deliveries' only.
   */
  const allIn = (place: Place) => {
    const key = laneKey(place);
    const list = byLane.get(key) ?? [];
    return tripLanes.has(key) ? list.filter((e) => !isStop(e)) : list;
  };
  // Ready to go: its stock covers it. Short: it doesn't (Trello card 74).
  const shows = (c: DeliveryCard) =>
    stock === undefined || (stock === "sufficient" ? c.covered : !c.covered);

  const moveCard = async (
    card: DeliveryCard,
    place: Place,
    newTruck?: string,
    order?: ReadonlyArray<Entry>,
  ) => {
    let target = place;
    if (place.lane === "day" && newTruck !== undefined) {
      const made = await createTrip({
        payload: { tripDate: place.date as IsoDate, truckCode: newTruck },
        reactivityKeys: [tripsKey],
      });
      if (!Exit.isSuccess(made)) {
        toast.error(describeExit(made) ?? "Could not make the trip");
        return;
      }
      target = { ...place, tripNo: made.value.tripNo };
      warnOfTrip(made.value);
    }
    if (samePlace(target, placeOf(card, daySet))) return;
    const key = cardKey(card);
    const lane = laneKey(target);
    later((p) => ({
      places: new Map(p.places).set(key, target),
      orders: order ? new Map(p.orders).set(lane, order.map(entryKey)) : p.orders,
    }));
    const exit = await move({
      payload: {
        salesOrderLineId: card.salesOrderLineId,
        callOffSeq: card.callOffSeq,
        lane: target.lane,
        ...(target.lane === "day"
          ? {
              date: target.date as IsoDate,
              tripNo: target.tripNo,
              courierTripId: target.courierTripId ?? null,
            }
          : {}),
        ...(order ? { order: entryItems(order) } : {}),
      },
      reactivityKeys: [tripsKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(`Order ${orderText(card)} to ${describePlace(target, board)}`);
    } else {
      later((p) => {
        const places = new Map(p.places);
        places.delete(key);
        const orders = new Map(p.orders);
        if (order) orders.delete(lane);
        return { places, orders };
      });
      toast.error(describeExit(exit) ?? "Could not move it");
    }
  };

  /** Puts a lane's cards in a new order: on a trip, the trip's (Trello card 75). */
  const reorder = async (place: Place, order: ReadonlyArray<Entry>) => {
    const lane = laneKey(place);
    later((p) => ({ orders: new Map(p.orders).set(lane, order.map(entryKey)) }));
    const exit = await orderLane({
      payload: {
        lane: place.lane,
        ...(place.lane === "day"
          ? {
              date: place.date as IsoDate,
              tripNo: place.tripNo,
              courierTripId: place.courierTripId ?? null,
            }
          : {}),
        items: entryItems(order),
      },
      reactivityKeys: [tripsKey],
    });
    if (!Exit.isSuccess(exit)) {
      later((p) => {
        const orders = new Map(p.orders);
        orders.delete(lane);
        return { orders };
      });
      toast.error(describeExit(exit) ?? "Could not change the order");
    }
  };

  /**
   * A card or stop let go in a lane: in front of the card `before`, or last (null). In its own
   * lane that is a new order; in another, a move to where it was let go.
   */
  const placeEntry = (entry: Entry, place: Place, before: string | null) => {
    const list = allIn(place);
    const order = putBefore(list, entry, before, entryKey);
    if (samePlace(place, entryPlace(entry))) {
      if (!sameKeys(order, list, entryKey)) void reorder(place, order);
      return;
    }
    const wanted = before === null ? undefined : order;
    if (isStop(entry)) void moveStop(entry, place, undefined, wanted);
    else if (isNote(entry)) {
      // Let go in a lane, not in front of a card: last there, as a card goes; a trip that has
      // left keeps its order, so there it goes at the top.
      const left =
        place.lane === "day" &&
        board.trips.some((t) => t.tripNo === place.tripNo && t.status !== "planned");
      void moveNote(entry, place, left ? undefined : order);
    } else void moveCard(entry, place, undefined, wanted);
  };

  /** Puts a note somewhere, among the cards there as `order` says (Trello card 81). */
  const moveNote = async (note: DeliveryNote, place: Place, order?: ReadonlyArray<Entry>) => {
    if (place.lane === "unscheduled") return;
    if (samePlace(place, notePlace(note)) && order === undefined) return;
    const key = noteKey(note);
    const lane = laneKey(place);
    later((p) => ({
      places: new Map(p.places).set(key, place),
      orders: order ? new Map(p.orders).set(lane, order.map(entryKey)) : p.orders,
    }));
    const exit = await moveNoteRpc({
      payload: {
        noteId: note.noteId,
        lane: place.lane,
        ...(place.lane === "day"
          ? {
              date: place.date as IsoDate,
              tripNo: place.tripNo,
              courierTripId: place.courierTripId ?? null,
            }
          : {}),
        ...(order ? { order: entryItems(order) } : {}),
      },
      reactivityKeys: [tripsKey],
    });
    if (!Exit.isSuccess(exit)) {
      later((p) => {
        const places = new Map(p.places);
        places.delete(key);
        const orders = new Map(p.orders);
        if (order) orders.delete(lane);
        return { places, orders };
      });
      toast.error(describeExit(exit) ?? "Could not move the note");
    }
  };

  /** A note's words and colour, where it sits. */
  const saveNoteAt = (
    note: DeliveryNote | null,
    place: Place,
    body: string,
    colour: DeliveryNoteColour,
  ) =>
    place.lane === "unscheduled"
      ? Promise.resolve(false)
      : saveNote({
          payload: {
            ...(note ? { noteId: note.noteId } : {}),
            lane: place.lane,
            ...(place.lane === "day"
              ? {
                  date: place.date as IsoDate,
                  tripNo: place.tripNo,
                  courierTripId: place.courierTripId ?? null,
                }
              : {}),
            colour,
            body,
          },
          reactivityKeys: [tripsKey],
        }).then((exit) => {
          if (!Exit.isSuccess(exit)) toast.error(describeExit(exit) ?? "Could not save the note");
          return Exit.isSuccess(exit);
        });

  const moveStop = async (
    stop: BoardStop,
    place: Place,
    newTruck?: string,
    order?: ReadonlyArray<Entry>,
  ) => {
    let target = place;
    if (place.lane === "day" && newTruck !== undefined) {
      const made = await createTrip({
        payload: { tripDate: place.date as IsoDate, truckCode: newTruck },
        reactivityKeys: [tripsKey],
      });
      if (!Exit.isSuccess(made)) {
        toast.error(describeExit(made) ?? "Could not make the trip");
        return;
      }
      target = { ...place, tripNo: made.value.tripNo };
      warnOfTrip(made.value);
    }
    if (samePlace(target, stopHome(stop, daySet))) return;
    // On a trip it follows the trip's cards, in the trip's order of stops.
    const ordered = target.lane === "day" && target.tripNo !== null ? undefined : order;
    const key = stopKey(stop);
    const lane = laneKey(target);
    later((p) => ({
      places: new Map(p.places).set(key, target),
      orders: ordered ? new Map(p.orders).set(lane, ordered.map(entryKey)) : p.orders,
    }));
    const exit = await moveStopRpc({
      payload: {
        stopId: stop.stopId,
        lane: target.lane,
        ...(target.lane === "day" ? { date: target.date as IsoDate, tripNo: target.tripNo } : {}),
        ...(ordered ? { order: entryItems(ordered) } : {}),
      },
      reactivityKeys: [tripsKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(`Stop to ${describePlace(target, board)}`);
    } else {
      later((p) => {
        const places = new Map(p.places);
        places.delete(key);
        const orders = new Map(p.orders);
        if (ordered) orders.delete(lane);
        return { places, orders };
      });
      toast.error(describeExit(exit) ?? "Could not move the stop");
    }
  };

  const onDragEnd = (event: DragEndEvent) => {
    setDragged(null);
    const drag = event.active.data.current as DragData | undefined;
    const drop = event.over?.data.current as DropData | undefined;
    if (!drag || !drop) return;
    if (drop.kind === "off-trip") {
      // Off its trip, staying on its day; one on no day stays where it is.
      const current =
        drag.kind === "card"
          ? shownPlace(drag.card)
          : drag.kind === "note"
            ? notePlace(drag.note)
            : stopPlace(drag.stop);
      if (current.lane !== "day") return;
      const free: Place = { lane: "day", date: current.date, tripNo: null };
      if (drag.kind === "card") void moveCard(drag.card, free);
      else if (drag.kind === "note") void moveNote(drag.note, free);
      else void moveStop(drag.stop, free);
      return;
    }
    const place: Place =
      drop.kind === "before"
        ? drop.place
        : drop.kind === "lane"
          ? { lane: drop.lane }
          : {
              lane: "day",
              date: drop.date,
              tripNo: drop.kind === "trip" ? drop.tripNo : null,
              courierTripId: drop.kind === "courier" ? drop.courierTripId : null,
            };
    if (drag.kind === "note") {
      const note = drag.note;
      if (drop.kind === "before") {
        if (drop.key !== noteKey(note)) placeEntry(note, drop.place, drop.key);
        return;
      }
      // On a day, not on one of its trips: the day's no-trip part, unless it is on the day.
      if (drop.kind === "day") {
        const current = notePlace(note);
        if (current.lane === "day" && current.date === drop.date) return;
      }
      placeEntry(note, place, null);
      return;
    }
    if (drag.kind === "stop") {
      const stop = drag.stop;
      if (drop.kind === "courier") return;
      const stopTrip =
        drop.kind === "trip"
          ? drop.tripNo
          : drop.kind === "before" && drop.place.lane === "day"
            ? drop.place.tripNo
            : null;
      if (stopTrip !== null) {
        const trip = board.trips.find((t) => t.tripNo === stopTrip);
        if (trip && trip.status !== "planned") {
          toast.error(`${ourTripName(trip)} has left: put it back to planned to add to it`);
          return;
        }
        // On a trip: after its cards, in the trip's order of stops.
        void moveStop(stop, place);
        return;
      }
      if (drop.kind === "day") {
        const current = stopPlace(stop);
        if (current.lane === "day" && current.date === drop.date) return;
        if (board.trips.some((t) => t.tripDate === drop.date && t.status === "planned")) {
          setAsked({ stop, place, askTrip: true });
          return;
        }
      }
      if (drop.kind === "before") {
        if (drop.key !== stopKey(stop)) placeEntry(stop, drop.place, drop.key);
        return;
      }
      placeEntry(stop, place, null);
      return;
    }
    const card = drag.card;
    const tripNo =
      drop.kind === "trip"
        ? drop.tripNo
        : drop.kind === "before" && drop.place.lane === "day"
          ? drop.place.tripNo
          : null;
    if (tripNo !== null) {
      const trip = board.trips.find((t) => t.tripNo === tripNo);
      if (trip && trip.status !== "planned") {
        toast.error(`${ourTripName(trip)} has left: put it back to planned to add to it`);
        return;
      }
    }
    // Dropped on a day that has trips, not on one of them: ask which.
    if (drop.kind === "day") {
      const current = shownPlace(card);
      if (current.lane === "day" && current.date === drop.date) return;
      if (plannedTrips(drop.date).length > 0) {
        setAsked({ card, place, askTrip: true });
        return;
      }
    }
    if (drop.kind === "before") {
      if (drop.key !== cardKey(card)) placeEntry(card, drop.place, drop.key);
      return;
    }
    placeEntry(card, place, null);
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${describeDrag(active.data.current as DragData)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${describeDrag(active.data.current as DragData)} is over ${describeDrop(over.data.current as DropData)}.`
        : `${describeDrag(active.data.current as DragData)} is not over a drop target.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `${describeDrag(active.data.current as DragData)} dropped on ${describeDrop(over.data.current as DropData)}.`
        : `${describeDrag(active.data.current as DragData)} put back.`,
    onDragCancel: ({ active }) =>
      `Cancelled moving ${describeDrag(active.data.current as DragData)}.`,
  };

  const addTrip = async (date: string, truckCode: string | null) => {
    if (truckCode === null) {
      const exit = await saveCourier({
        payload: { date: date as IsoDate },
        reactivityKeys: [tripsKey],
      });
      if (Exit.isSuccess(exit))
        toast.success(`${dayTripName(exit.value)} added on ${dayText(date)}`);
      else toast.error(describeExit(exit) ?? "Could not add the courier trip");
      return;
    }
    const exit = await createTrip({
      payload: { tripDate: date as IsoDate, truckCode },
      reactivityKeys: [tripsKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(
        `${tripLabel(exit.value.tripNo)} added on ${dayText(date)}: ${exit.value.truckName}`,
      );
      warnOfTrip(exit.value);
    } else toast.error(describeExit(exit) ?? "Could not add the trip");
  };

  const context: BoardContextValue = {
    today,
    days,
    trips: board.trips,
    cards: board.cards,
    tags: board.tags,
    courierTrips: board.courierTrips,
    shipped: board.shipped,
    canEdit,
    placeOfCard: shownPlace,
    shown: (cards) =>
      cards
        .filter(shows)
        .sort((a, b) => (rankIn.get(cardKey(a)) ?? 0) - (rankIn.get(cardKey(b)) ?? 0)),
    shows,
    onPlaceCard: (card, place) => void moveCard(card, place),
    onAddTrip: (date, truckCode) => void addTrip(date, truckCode),
    onSetDriver: (trip, driverCode) =>
      void updateTrip({
        payload: { tripNo: trip.tripNo, driverCode },
        reactivityKeys: [tripsKey],
      }).then((exit) => {
        if (Exit.isSuccess(exit)) warnOfTrip(exit.value);
        else toast.error(describeExit(exit) ?? "Could not change the driver");
      }),
    onDeleteTrip: (trip) =>
      void deleteTrip({ payload: { tripNo: trip.tripNo }, reactivityKeys: [tripsKey] }).then(
        (exit) => {
          if (Exit.isSuccess(exit)) toast.success(`${ourTripName(trip)} deleted`);
          else toast.error(describeExit(exit) ?? "Could not delete the trip");
        },
      ),
    onNameCourier: (trip) => setCourierAsked(trip),
    onDeleteCourier: (trip) =>
      void deleteCourier({
        payload: { courierTripId: trip.courierTripId },
        reactivityKeys: [tripsKey],
      }).then((exit) => {
        if (Exit.isSuccess(exit)) toast.success(`${dayTripName(trip)} deleted`);
        else toast.error(describeExit(exit) ?? "Could not delete the courier trip");
      }),
    onMoveCard: (card) => setAsked({ card, place: shownPlace(card), askTrip: false }),
    onManageTags: () => setTagsOpen(true),
    onEditNote: (note, place) => setNoteAsked({ note, place }),
    onColourNote: (note, colour) => void saveNoteAt(note, notePlace(note), note.body, colour),
    onMoveNote: (note) => setAsked({ note, place: notePlace(note), askTrip: false }),
    placeOfNote: notePlace,
    unplaced: (note) => unplacedNotes.has(noteKey(note)),
    onDeleteNote: (note) =>
      void deleteNote({ payload: { noteId: note.noteId }, reactivityKeys: [tripsKey] }).then(
        (exit) => {
          if (Exit.isSuccess(exit)) toast.success("Note deleted");
          else toast.error(describeExit(exit) ?? "Could not delete the note");
        },
      ),
    stopsAt: (key) => (byLane.get(key) ?? []).filter(isStop),
    entriesAt: (key) => (byLane.get(key) ?? []).filter((e) => isStop(e) || isNote(e) || shows(e)),
    courierRoute: (id) => board.courierRoutes.find((r) => r.courierTripId === id)?.stops ?? [],
    placeOfStop: stopPlace,
    onAddStop: (place, po) => {
      const where = describePlace(place, board);
      if (po) setPoAsked({ place, where });
      else setStopAsked({ stop: null, place, where });
    },
    onEditStop: (stop) =>
      setStopAsked({
        stop,
        place: stopPlace(stop),
        where: describePlace(stopPlace(stop), board),
      }),
    onMoveStop: (stop) => setAsked({ stop, place: stopPlace(stop), askTrip: false }),
  };

  /** The cards a lane shows: in its order, through the stock filter. */
  const cardsIn = (key: string) =>
    (byLane.get(key) ?? []).filter((e): e is DeliveryCard => !isStop(e) && !isNote(e) && shows(e));

  return (
    <BoardContext.Provider value={context}>
      <DndContext
        sensors={sensors}
        collisionDetection={boardCollisions}
        onDragStart={({ active }) => setDragged(active.data.current as DragData)}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragged(null)}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        autoScroll={sidewaysAutoScroll}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              "To pick up a card, press space or enter. Use the arrow keys to move it between lanes, then press space or enter to drop it, or escape to cancel.",
          },
        }}
      >
        <CameBackSection bols={board.cameBack} canEdit={canEdit} />
        <OffTripSection bols={board.offTrip} />
        {board.left.length > 0 && (
          <div className="mb-3">
            <LeftFromEarlier left={board.left} />
          </div>
        )}
        {layout ? (
          layout()
        ) : (
          <section aria-label="Delivery board">
            {/* What waits to be planned stays put beside the days, so a delivery and the trip it
                goes on are on screen together however far the day is. The other lanes run on past
                the screen, like the planning board's, with the strip's scroll bar pinned at the
                top and bottom of the screen (Trello card 73). */}
            <BesideStrip
              fixed={
                <HoldingLane
                  lane="unscheduled"
                  title={LANE_TITLES.unscheduled}
                  cards={cardsIn("unscheduled")}
                />
              }
              name="delivery-board"
            >
              <div className="flex min-w-max items-start gap-3">
                {HOLDING.map((h) => (
                  <HoldingLane key={h.lane} lane={h.lane} title={h.title} cards={cardsIn(h.lane)} />
                ))}
                {days.map((date) => (
                  <DayLane
                    key={date}
                    date={date}
                    trips={board.trips.filter((t) => t.tripDate === date)}
                    couriers={board.courierTrips.filter((t) => t.tripDate === date)}
                    free={cardsIn(`day:${date}:free`)}
                    cardsOn={(tripNo) => cardsIn(`day:${date}:${tripNo}`)}
                    cardsOnCourier={(id) => cardsIn(`day:${date}:c${id}`)}
                  />
                ))}
              </div>
            </BesideStrip>
          </section>
        )}
        <DragOverlay dropAnimation={null}>
          {dragged?.kind === "card" ? (
            <CardBody card={dragged.card} className="w-64 rotate-1 shadow-lg" />
          ) : dragged?.kind === "note" ? (
            <NoteBody note={dragged.note} className="w-64 rotate-1 shadow-lg" />
          ) : dragged?.kind === "stop" ? (
            <StopBody stop={dragged.stop} className="bg-card w-64 rotate-1 shadow-lg" />
          ) : null}
        </DragOverlay>
      </DndContext>
      <MoveDialog
        request={asked}
        days={days}
        trips={board.trips}
        courierTrips={board.courierTrips}
        onCancel={() => setAsked(null)}
        onConfirm={(place, newTruck) => {
          const request = asked;
          setAsked(null);
          if (request?.card) void moveCard(request.card, place, newTruck);
          else if (request?.stop) void moveStop(request.stop, place, newTruck);
          else if (request?.note) void moveNote(request.note, place);
        }}
      />
      <QuickStopDialog request={stopAsked} onClose={() => setStopAsked(null)} />
      <PoPickupDialog request={poAsked} onClose={() => setPoAsked(null)} />
      <NoteDialog
        request={noteAsked}
        where={noteAsked ? describePlace(noteAsked.place, board) : ""}
        onCancel={() => setNoteAsked(null)}
        onSave={async (body, colour) => {
          const request = noteAsked;
          if (!request) return;
          if (await saveNoteAt(request.note, request.place, body, colour)) setNoteAsked(null);
        }}
      />
      <DeliveryTagsDialog open={tagsOpen} onOpenChange={setTagsOpen} />
      <CourierDialog
        trip={courierAsked}
        onCancel={() => setCourierAsked(null)}
        onSave={async (carrier) => {
          const trip = courierAsked;
          if (!trip) return;
          const exit = await saveCourier({
            payload: { courierTripId: trip.courierTripId, carrier },
            reactivityKeys: [tripsKey],
          });
          if (Exit.isSuccess(exit)) setCourierAsked(null);
          else toast.error(describeExit(exit) ?? "Could not save the carrier");
        }}
      />
    </BoardContext.Provider>
  );
}

/**
 * BOLs that came back undelivered and are on no other trip (docs/transport.md, "Not delivered").
 * They have shipped, so they are no card: they go on a trip from its day on Trips.
 */
function CameBackSection({
  bols,
  canEdit,
}: {
  readonly bols: ReadonlyArray<CameBackBol>;
  readonly canEdit: boolean;
}) {
  if (bols.length === 0) return null;
  return (
    <section
      aria-label="Came back undelivered"
      className="bg-warning-soft mb-3 rounded-lg px-3.5 py-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">
          Came back undelivered: {bols.length === 1 ? "1 BOL needs" : `${bols.length} BOLs need`}{" "}
          another trip
        </h2>
        {canEdit && (
          <Button variant="outline" size="sm" asChild>
            <Link to="/trips">Put on a trip</Link>
          </Button>
        )}
      </div>
      <ul className="mt-1 space-y-0.5">
        {bols.map((b) => (
          <li key={b.despatchNo}>
            <DespatchLink despatchNo={b.despatchNo}>BOL {b.despatchNo}</DespatchLink> ·{" "}
            {b.customerName} · {b.reason}
            <span className="text-muted-foreground">
              {" "}
              · {b.tripNo !== null && `${tripLabel(b.tripNo)}, `}
              {formatDate(b.at)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * BOLs taken off a trip after they shipped, on no other yet (docs/transport.md, "Shipped, not on
 * a trip"): they stay in sight, and go on another trip without touching the BOL or its invoice.
 */
function OffTripSection({ bols }: { readonly bols: ReadonlyArray<OffTripBol> }) {
  if (bols.length === 0) return null;
  return (
    <section
      aria-label="Shipped, not on a trip"
      className="bg-warning-soft mb-3 rounded-lg px-3.5 py-3 text-sm"
    >
      <h2 className="font-medium">
        Shipped, not on a trip: {bols.length === 1 ? "1 BOL needs" : `${bols.length} BOLs need`} a
        trip
      </h2>
      <ul className="mt-1 space-y-1">
        {bols.map((b) => (
          <li key={b.despatchNo} className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              <DespatchLink despatchNo={b.despatchNo}>BOL {b.despatchNo}</DespatchLink> ·{" "}
              {b.customerName}
              <span className="text-muted-foreground">
                {" "}
                · taken off {tripLabel(b.tripNo)}
                {b.tripDate !== null && `, ${formatDate(b.tripDate)}`}
              </span>
            </span>
            <MoveStopMenu despatchNo={b.despatchNo} tripNo={null} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The BOLs on a trip that have shipped: no longer cards, but still what the truck carries. */
export function ShippedOnTrip({ trip }: { readonly trip: DeliveryBoardTrip }) {
  const board = useBoard();
  const bols = board.shipped.filter((b) => b.tripNo === trip.tripNo);
  if (bols.length === 0) return null;
  return (
    <ul aria-label={`Shipped on ${tripLabel(trip.tripNo)}`} className="flex flex-col gap-1">
      {bols.map((b) => (
        <li
          key={b.despatchNo}
          className="bg-success-soft/60 flex flex-wrap items-center gap-x-1.5 rounded-md px-2 py-1 text-[11px]"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{b.customerName}</span>
            <span className="text-muted-foreground">
              <DespatchLink despatchNo={b.despatchNo}>BOL {b.despatchNo}</DespatchLink>
              {b.customerPos.length > 0 && ` · PO ${b.customerPos.join(", ")}`} · {b.pallets} plt ·
              shipped
            </span>
          </span>
          {trip.status === "planned" && !b.done && (
            <MoveStopMenu despatchNo={b.despatchNo} tripNo={trip.tripNo} from={trip.tripDate} />
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * How tall a lane's own list gets before it scrolls: about the screen, less the page's top bar and
 * the lane's heading. A long lane then never carries the days' trips off the screen.
 */
export const LANE_LIST =
  "max-h-[calc(100dvh-var(--app-header-h)-8.5rem)] overflow-x-hidden overflow-y-auto overscroll-y-auto pt-1";

/**
 * The board's strip of lanes with one lane fixed at its left, on screen with whichever day the
 * strip is scrolled to: a card dragged out of it always has the trips beside it. On a phone the
 * fixed lane is above the strip, and shorter.
 */
export function BesideStrip({
  name,
  fixed,
  children,
}: {
  readonly name: string;
  readonly fixed: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-start">
      <div className="max-md:[&_[data-scroll-y]]:max-h-[45dvh] md:pt-3">{fixed}</div>
      <div className="min-w-0 md:flex-1">
        <PinnedScrollStrip
          name={name}
          className="-mx-5 px-5 pb-2 md:ml-0 md:pl-0"
          barClassName="-mx-5 md:ml-0"
        >
          {children}
        </PinnedScrollStrip>
      </div>
    </div>
  );
}

/** Highlights a drop target while something it takes is held over it. */
export function useTarget(id: string, data: DropData) {
  const board = useBoard();
  const drop = useDroppable({ id, data, disabled: !board.canEdit });
  const { active } = useDndContext();
  const ok = accepts(active?.data.current as DragData | undefined, data);
  return { drop, highlight: drop.isOver && ok };
}

function LaneShell({
  title,
  label,
  dropRef,
  highlight,
  muted,
  header,
  children,
  laneKey,
}: {
  readonly title: ReactNode;
  readonly label: string;
  readonly dropRef: (node: HTMLElement | null) => void;
  readonly highlight: boolean;
  readonly muted?: boolean;
  readonly header?: ReactNode;
  readonly children: ReactNode;
  readonly laneKey: string;
}) {
  return (
    <section
      ref={dropRef}
      aria-label={label}
      data-delivery-lane={laneKey}
      className={cn(
        "bg-muted/60 flex w-64 shrink-0 flex-col rounded-xl border transition-colors",
        highlight && "bg-brand-soft/60 ring-brand/50 ring-2",
        muted && "opacity-75",
      )}
    >
      <header className="flex flex-col gap-0.5 px-3 pt-3 pb-2">
        <h3 className="text-[13px] leading-snug font-semibold">{title}</h3>
        {header}
      </header>
      <div
        data-scroll-y={laneKey}
        className={cn("flex min-h-16 flex-1 flex-col gap-2 px-2 pb-2 [&>*]:shrink-0", LANE_LIST)}
      >
        {children}
      </div>
    </section>
  );
}

export const palletsOf = (cards: ReadonlyArray<DeliveryCard>) =>
  cards.reduce((n, c) => n + c.pallets, 0);

export function LaneCount({ cards }: { readonly cards: ReadonlyArray<DeliveryCard> }) {
  return (
    <span className="text-muted-foreground text-[11px] tabular">
      {cards.length} {cards.length === 1 ? "delivery" : "deliveries"} · {palletsOf(cards)} plt
    </span>
  );
}

function HoldingLane({
  lane,
  title,
  cards,
}: {
  readonly lane: "unscheduled" | "hold" | "pickup";
  readonly title: string;
  readonly cards: ReadonlyArray<DeliveryCard>;
}) {
  const board = useBoard();
  const { drop, highlight } = useTarget(`lane:${lane}`, { kind: "lane", lane });
  return (
    <LaneShell
      title={title}
      label={`${title} lane`}
      laneKey={lane}
      dropRef={drop.setNodeRef}
      highlight={highlight}
      header={<LaneCount cards={cards} />}
    >
      {board.entriesAt(lane).length === 0 && (
        <span className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-center text-xs">
          {lane === "unscheduled" ? "Nothing waiting." : "Nothing here. Drop a delivery here."}
        </span>
      )}
      <LaneEntries laneKey={lane} />
      {board.canEdit && (
        <span className="flex flex-wrap">
          {lane !== "unscheduled" && <AddNoteButton place={{ lane }} />}
          <AddStopAt place={{ lane }} />
        </span>
      )}
    </LaneShell>
  );
}

function DayLane({
  date,
  trips,
  couriers,
  free,
  cardsOn,
  cardsOnCourier,
}: {
  readonly date: string;
  readonly trips: ReadonlyArray<DeliveryBoardTrip>;
  readonly couriers: ReadonlyArray<CourierTrip>;
  readonly free: ReadonlyArray<DeliveryCard>;
  readonly cardsOn: (tripNo: number) => ReadonlyArray<DeliveryCard>;
  readonly cardsOnCourier: (courierTripId: number) => ReadonlyArray<DeliveryCard>;
}) {
  const board = useBoard();
  const { drop, highlight } = useTarget(`day:${date}`, { kind: "day", date });
  const all = [
    ...free,
    ...trips.flatMap((t) => cardsOn(t.tripNo)),
    ...couriers.flatMap((t) => cardsOnCourier(t.courierTripId)),
  ];
  const isToday = date === board.today;
  const freeKey = `day:${date}:free`;
  // The day's notes nobody has put in order head the day, above its trips, as they always did.
  const dayNotes = board
    .entriesAt(freeKey)
    .filter((e): e is DeliveryNote => isNote(e) && board.unplaced(e));
  return (
    <LaneShell
      title={
        <span className={cn(isToday && "text-brand-ink")}>
          {dayText(date)}
          {isToday ? " · Today" : ""}
        </span>
      }
      label={`${dayText(date)} lane`}
      laneKey={date}
      dropRef={drop.setNodeRef}
      highlight={highlight}
      muted={date < board.today}
      header={
        <span className="flex items-center gap-2">
          <LaneCount cards={all} />
          {board.canEdit && <AddTripButton date={date} className="ml-auto" />}
        </span>
      }
    >
      {trips.length + couriers.length > 0 ? (
        <>
          {dayNotes.map((n) => (
            <NoteCard key={n.noteId} note={n} />
          ))}
          {trips.map((t) => (
            <TripSection key={t.tripNo} trip={t} />
          ))}
          {couriers.map((t) => (
            <CourierSection
              key={t.courierTripId}
              trip={t}
              cards={cardsOnCourier(t.courierTripId)}
            />
          ))}
          <FreeSection date={date} />
        </>
      ) : (
        <>
          {board.entriesAt(freeKey).length === 0 && (
            <span className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-center text-xs">
              Nothing planned. Drop a delivery here.
            </span>
          )}
          <LaneEntries laneKey={freeKey} />
        </>
      )}
      {board.canEdit && (
        <span className="flex flex-wrap">
          <AddNoteButton place={{ lane: "day", date, tripNo: null }} />
          <AddStopAt place={{ lane: "day", date, tripNo: null }} />
        </span>
      )}
    </LaneShell>
  );
}

/** Its driver or truck is on another trip then, or it is back after trucks should be. */
export function TripWarnings({ trip }: { readonly trip: DeliveryBoardTrip }) {
  return trip.warnings?.map((warning) => (
    <span key={warning} className="text-warning-ink flex items-start gap-1 px-1 text-[11px]">
      <TriangleAlertIcon className="mt-px size-3 shrink-0" aria-hidden />
      {warning}
    </span>
  ));
}

function TripSection({ trip }: { readonly trip: DeliveryBoardTrip }) {
  const board = useBoard();
  const { drop, highlight } = useTarget(`trip:${trip.tripNo}`, tripDrop(trip));
  const over = trip.spotsUsed > trip.spots;
  return (
    <fieldset
      ref={drop.setNodeRef}
      aria-label={`${dayTripName(trip)}, ${tripLabel(trip.tripNo)}`}
      data-trip={trip.tripNo}
      className={cn(
        "group/trip bg-background/60 relative flex min-w-0 flex-col gap-1.5 rounded-lg border p-1.5 transition-colors",
        highlight && "ring-brand/50 bg-brand-soft/50 ring-2",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-1.5 pr-5 pl-1 text-[11px]">
        <TruckIcon className="text-muted-foreground size-3.5" aria-hidden />
        <span className="font-semibold">{dayTripName(trip)}</span>
        <span className="truncate">{trip.truckName}</span>
        <Link
          to="/trips"
          search={{ date: trip.tripDate, trip: trip.tripNo }}
          className="text-muted-foreground font-mono text-[10px] hover:underline"
        >
          {tripLabel(trip.tripNo)}
        </Link>
        {trip.status !== "planned" && (
          <span className="bg-muted rounded px-1 font-medium">
            {TRIP_STATUS_LABELS[trip.status]}
          </span>
        )}
        <span
          className={cn(
            "ml-auto tabular",
            over ? "text-critical-ink font-semibold" : "text-muted-foreground",
          )}
          title="Pallet spaces used of the truck's"
        >
          {trip.spotsUsed}/{trip.spots}
        </span>
        <RouteMapsMenu stops={trip.route} name={dayTripName(trip)} />
      </div>
      <TripMenu trip={trip} />
      {(trip.driverName || trip.stops > 0) && (
        <span className="text-muted-foreground px-1 text-[10.5px]">
          {[
            trip.driverName,
            trip.departAt && `leaves ${trip.departAt}`,
            trip.stops > 0 && `${trip.stops} BOL${trip.stops === 1 ? "" : "s"}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      )}
      <TripWarnings trip={trip} />
      {board.entriesAt(`day:${trip.tripDate}:${trip.tripNo}`).length === 0 && (
        <span className="text-muted-foreground px-1 py-1 text-[11px]">No order lines on it.</span>
      )}
      <TripEntries laneKey={`day:${trip.tripDate}:${trip.tripNo}`} />
      <StopsAt laneKey={`day:${trip.tripDate}:${trip.tripNo}`} />
      <ShippedOnTrip trip={trip} />
      {board.canEdit && trip.status === "planned" && (
        <AddStopAt place={{ lane: "day", date: trip.tripDate, tripNo: trip.tripNo }} />
      )}
    </fieldset>
  );
}

/**
 * A lane on no trip: its delivery cards, the stops that are not deliveries and its notes, in
 * the lane's one order (Trello cards 75, 77 and 81). On a day with trips, the notes nobody has
 * put in order head the day instead (`DayLane`).
 */
function LaneEntries({ laneKey }: { readonly laneKey: string }) {
  const board = useBoard();
  const headed = laneKey.startsWith("day:") && laneKey.endsWith(":free");
  return (
    <>
      {board
        .entriesAt(laneKey)
        .map((e) =>
          isStop(e) ? (
            <StopEntry key={stopKey(e)} stop={e} />
          ) : isNote(e) ? (
            headed && board.unplaced(e) && dayHasTrips(board, laneKey) ? null : (
              <NoteCard key={noteKey(e)} note={e} />
            )
          ) : (
            <DeliveryCardView key={cardKey(e)} card={e} />
          ),
        )}
    </>
  );
}

/** Whether the day of a `day:<date>:free` lane key has trips, so its notes head the day. */
const dayHasTrips = (board: BoardContextValue, laneKey: string) => {
  const date = laneKey.slice(4, 14);
  return (
    board.trips.some((t) => t.tripDate === date) ||
    board.courierTrips.some((t) => t.tripDate === date)
  );
};

/**
 * A trip's order lines and notes, in the trip's order (Trello cards 75 and 81); its stops
 * follow (`StopsAt`). The Trips tab's columns show the same.
 */
export function TripEntries({ laneKey }: { readonly laneKey: string }) {
  const board = useBoard();
  return (
    <>
      {board
        .entriesAt(laneKey)
        .map((e) =>
          isStop(e) ? null : isNote(e) ? (
            <NoteCard key={noteKey(e)} note={e} />
          ) : (
            <DeliveryCardView key={cardKey(e)} card={e} />
          ),
        )}
    </>
  );
}

/**
 * The stops that are not deliveries shown at `laneKey`, as the board placed them: on a trip,
 * after its cards. `orderable` as `DeliveryCardView`'s.
 */
export function StopsAt({
  laneKey,
  orderable = true,
}: {
  readonly laneKey: string;
  readonly orderable?: boolean;
}) {
  const board = useBoard();
  return (
    <>
      {board.stopsAt(laneKey).map((s) => (
        <StopEntry key={stopKey(s)} stop={s} orderable={orderable} />
      ))}
    </>
  );
}

/**
 * A stop on the board. A card let go on it goes in front of it, as on a delivery card; not on
 * a trip, where stops keep the trip's order of stops (reordered on the trips board).
 */
function StopEntry({
  stop,
  orderable = true,
}: {
  readonly stop: BoardStop;
  readonly orderable?: boolean;
}) {
  const board = useBoard();
  const place = board.placeOfStop(stop);
  const onTrip = place.lane === "day" && place.tripNo !== null;
  const before = useDroppable({
    id: `before:${stopKey(stop)}`,
    data: {
      kind: "before",
      place,
      key: stopKey(stop),
      label: `Stop ${stopTitle(stop)}`,
    } satisfies DropData,
    disabled: !board.canEdit || onTrip || !orderable,
  });
  const { active } = useDndContext();
  const showLine = before.isOver && active?.id !== `stop:${stop.stopId}`;
  return (
    <StopCard
      stop={stop}
      canEdit={board.canEdit}
      onEdit={board.onEditStop}
      onMove={board.onMoveStop}
      target={
        <>
          {/* The target reaches up over the gap above, as a delivery card's does. */}
          <span
            ref={before.setNodeRef}
            aria-hidden
            className="pointer-events-none absolute inset-x-0 -top-2 bottom-0"
          />
          {showLine && (
            <span
              aria-hidden
              className="bg-brand absolute inset-x-1 -top-[5px] h-[3px] rounded-full"
            />
          )}
        </>
      }
    />
  );
}

/** What a trip is as a drop target. */
export const tripDrop = (trip: DeliveryBoardTrip): DropData => ({
  kind: "trip",
  date: trip.tripDate,
  tripNo: trip.tripNo,
  name: ourTripName(trip),
});

export const courierDrop = (trip: CourierTrip): DropData => ({
  kind: "courier",
  date: trip.tripDate,
  courierTripId: trip.courierTripId,
  name: dayTripName(trip),
});

/** A courier trip in its day (Trello card 76): no truck or driver of ours. */
function CourierSection({
  trip,
  cards,
}: {
  readonly trip: CourierTrip;
  readonly cards: ReadonlyArray<DeliveryCard>;
}) {
  const board = useBoard();
  const laneKey = `day:${trip.tripDate}:c${trip.courierTripId}`;
  const { drop, highlight } = useTarget(`courier:${trip.courierTripId}`, courierDrop(trip));
  return (
    <fieldset
      ref={drop.setNodeRef}
      aria-label={dayTripName(trip)}
      data-courier-trip={trip.courierTripId}
      className={cn(
        "group/trip bg-background/60 relative flex min-w-0 flex-col gap-1.5 rounded-lg border p-1.5 transition-colors",
        highlight && "ring-brand/50 bg-brand-soft/50 ring-2",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-1.5 pr-5 pl-1 text-[11px]">
        <PackageIcon className="text-muted-foreground size-3.5" aria-hidden />
        <span className="font-semibold">{dayTripName(trip)}</span>
        {trip.carrier && <span className="truncate">{trip.carrier}</span>}
        <span className="text-muted-foreground ml-auto tabular">{palletsOf(cards)} plt</span>
        <RouteMapsMenu
          stops={board.courierRoute(trip.courierTripId)}
          name={dayTripName(trip)}
          back={false}
        />
      </div>
      <CourierMenu trip={trip} />
      {board.entriesAt(laneKey).length === 0 && (
        <span className="text-muted-foreground px-1 py-1 text-[11px]">Nothing on it yet.</span>
      )}
      <TripEntries laneKey={laneKey} />
    </fieldset>
  );
}

/**
 * Add a trip on a day (Trello card 76): on one of our trucks, the ones not out that day first,
 * with the truck's usual driver; or a courier trip.
 */
export function AddTripButton({
  date,
  className,
}: {
  readonly date: string;
  readonly className?: string;
}) {
  const board = useBoard();
  const [open, setOpen] = useState(false);
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(false)), () => []);
  const busy = new Set(board.trips.filter((t) => t.tripDate === date).map((t) => t.truckCode));
  const sorted = [...trucks].sort((a, b) => Number(busy.has(a.code)) - Number(busy.has(b.code)));
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={`Add trip on ${dayText(date)}`}
          className={cn("h-6 gap-1 px-1.5 text-[11px]", className)}
        >
          <PlusIcon className="size-3" />
          Add trip
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="text-muted-foreground text-xs">
          A trip on our truck
        </DropdownMenuLabel>
        {sorted.length === 0 && (
          <DropdownMenuItem disabled>No trucks: add one in Setup</DropdownMenuItem>
        )}
        {sorted.map((t) => (
          <DropdownMenuItem key={t.code} onSelect={() => board.onAddTrip(date, t.code)}>
            <TruckIcon />
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{t.name}</span>
              <span className="text-muted-foreground truncate text-[11px]">
                {[t.usualDriverName ?? "No usual driver", busy.has(t.code) && "has a trip"]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => board.onAddTrip(date, null)}>
          <PackageIcon />
          Courier trip
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A trip's ⋯ menu: open it on the trips board, change its driver, delete it while planned. */
export function TripMenu({ trip }: { readonly trip: DeliveryBoardTrip }) {
  const board = useBoard();
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(false)), () => []);
  const planned = trip.status === "planned";
  return (
    <DropdownMenu>
      <MenuButton label={`Actions: ${dayTripName(trip)}, ${tripLabel(trip.tripNo)}`} trip />
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem asChild>
          <Link to="/trips" search={{ date: trip.tripDate, trip: trip.tripNo }}>
            <ExternalLinkIcon />
            Open {tripLabel(trip.tripNo)}
          </Link>
        </DropdownMenuItem>
        {board.canEdit && (
          <DropdownMenuItem
            onSelect={() =>
              board.onEditNote(null, { lane: "day", date: trip.tripDate, tripNo: trip.tripNo })
            }
          >
            <StickyNoteIcon />
            Add a note…
          </DropdownMenuItem>
        )}
        {board.canEdit && planned && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-muted-foreground text-xs">Driver</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={trip.driverCode ?? ""}
              onValueChange={(v) => board.onSetDriver(trip, v === "" ? null : v)}
            >
              {drivers.map((d) => (
                <DropdownMenuRadioItem key={d.code} value={d.code}>
                  {d.name}
                </DropdownMenuRadioItem>
              ))}
              <DropdownMenuRadioItem value="">No driver yet</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={trip.stops > 0}
              onSelect={() => board.onDeleteTrip(trip)}
            >
              <Trash2Icon />
              Delete trip
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A courier trip's ⋯ menu: name the carrier, or delete it (its deliveries stay on the day). */
export function CourierMenu({ trip }: { readonly trip: CourierTrip }) {
  const board = useBoard();
  if (!board.canEdit) return null;
  return (
    <DropdownMenu>
      <MenuButton label={`Actions: ${dayTripName(trip)}`} trip />
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onSelect={() => board.onNameCourier(trip)}>
          <PencilIcon />
          Carrier…
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            board.onEditNote(null, {
              lane: "day",
              date: trip.tripDate,
              tripNo: null,
              courierTripId: trip.courierTripId,
            })
          }
        >
          <StickyNoteIcon />
          Add a note…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => board.onDeleteCourier(trip)}>
          <Trash2Icon />
          Delete courier trip
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The card's Trip picker (Trello card 76): onto one of its day's trips straight from its ⋯
 * menu. Its day is the one it is planned for, else its due day when the board shows it.
 */
function TripPicker({ card }: { readonly card: DeliveryCard }) {
  const board = useBoard();
  const place = board.placeOfCard(card);
  const date =
    place.lane === "day" ? place.date : board.days.includes(card.dueOn) ? card.dueOn : null;
  if (date === null) return null;
  const trips = board.trips.filter((t) => t.tripDate === date && t.status === "planned");
  const couriers = board.courierTrips.filter((t) => t.tripDate === date);
  const value =
    place.lane !== "day"
      ? ""
      : place.tripNo !== null
        ? `t${place.tripNo}`
        : place.courierTripId != null
          ? `c${place.courierTripId}`
          : "none";
  const pick = (v: string) => {
    if (v === value) return;
    board.onPlaceCard(card, {
      lane: "day",
      date,
      tripNo: v.startsWith("t") ? Number(v.slice(1)) : null,
      courierTripId: v.startsWith("c") ? Number(v.slice(1)) : null,
    });
  };
  return (
    <>
      <DropdownMenuLabel className="text-muted-foreground text-xs">
        Trip on {dayText(date)}
      </DropdownMenuLabel>
      <DropdownMenuRadioGroup value={value} onValueChange={pick}>
        {trips.map((t) => (
          <DropdownMenuRadioItem key={t.tripNo} value={`t${t.tripNo}`} disabled={locked(card)}>
            {dayTripName(t)}
            <span className="text-muted-foreground truncate text-xs">{t.truckName}</span>
          </DropdownMenuRadioItem>
        ))}
        {couriers.map((t) => (
          <DropdownMenuRadioItem
            key={t.courierTripId}
            value={`c${t.courierTripId}`}
            disabled={locked(card)}
          >
            {dayTripName(t)}
            {t.carrier && (
              <span className="text-muted-foreground truncate text-xs">{t.carrier}</span>
            )}
          </DropdownMenuRadioItem>
        ))}
        <DropdownMenuRadioItem value="none" disabled={locked(card)}>
          No trip yet
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
    </>
  );
}

/**
 * Add to trip… on a card: every trip still to go out on the days shown, by day, so a delivery
 * goes on one without dragging it there. Another day, or a trip not made yet, is the move dialog.
 */
function AddToTripButton({ card }: { readonly card: DeliveryCard }) {
  const board = useBoard();
  const [open, setOpen] = useState(false);
  const place = board.placeOfCard(card);
  const at = place.lane === "day" ? place : null;
  const on = at !== null && (at.tripNo !== null || at.courierTripId != null);
  const days = board.days
    .filter((date) => date >= board.today)
    .map((date) => ({
      date,
      trips: board.trips.filter((t) => t.tripDate === date && t.status === "planned"),
      couriers: board.courierTrips.filter((t) => t.tripDate === date),
    }))
    .filter((d) => d.trips.length + d.couriers.length > 0);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`${on ? "Change trip" : "Add to trip"}: order ${orderText(card)}`}
          className="text-muted-foreground h-6 gap-1 px-1.5 text-[11px] has-[>svg]:px-1.5"
        >
          <TruckIcon className="size-3" />
          {on ? "Change trip…" : "Add to trip…"}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {days.length === 0 && (
          <DropdownMenuItem disabled>No trips made yet on the days shown</DropdownMenuItem>
        )}
        {days.map(({ date, trips, couriers }) => (
          <DropdownMenuGroup key={date} aria-label={dayText(date)}>
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              {dayText(date)}
              {date === board.today ? " · Today" : ""}
            </DropdownMenuLabel>
            {trips.map((t) => (
              <DropdownMenuItem
                key={t.tripNo}
                disabled={at?.tripNo === t.tripNo}
                onSelect={() => board.onPlaceCard(card, { lane: "day", date, tripNo: t.tripNo })}
              >
                <TruckIcon />
                <span className="min-w-0 flex-1 truncate">
                  {ourTripName(t)} · {t.truckName}
                </span>
                <span
                  className={cn(
                    "text-xs tabular",
                    t.spotsUsed > t.spots ? "text-critical-ink" : "text-muted-foreground",
                  )}
                  title="Pallet spaces used of the truck's"
                >
                  {t.spotsUsed}/{t.spots}
                </span>
              </DropdownMenuItem>
            ))}
            {couriers.map((t) => (
              <DropdownMenuItem
                key={`c${t.courierTripId}`}
                disabled={at?.courierTripId === t.courierTripId}
                onSelect={() =>
                  board.onPlaceCard(card, {
                    lane: "day",
                    date,
                    tripNo: null,
                    courierTripId: t.courierTripId,
                  })
                }
              >
                <PackageIcon />
                <span className="min-w-0 flex-1 truncate">
                  {dayTripName(t)}
                  {t.carrier ? ` · ${t.carrier}` : ""}
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => board.onMoveCard(card)}>
          <PlusIcon />
          Another day, or a new trip…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AddStopAt({ place }: { readonly place: Place }) {
  const board = useBoard();
  return (
    <AddStopButton
      where={describePlace(place, board)}
      onQuick={() => board.onAddStop(place, false)}
      onPo={() => board.onAddStop(place, true)}
    />
  );
}

/** A day's deliveries (and stops) on no trip yet, under its trips. */
function FreeSection({ date }: { readonly date: string }) {
  const { drop, highlight } = useTarget(`day-free:${date}`, { kind: "day-free", date });
  return (
    <fieldset
      ref={drop.setNodeRef}
      aria-label={`${dayText(date)}, no trip yet`}
      className={cn(
        "flex min-w-0 flex-col gap-1.5 rounded-lg border border-dashed p-1.5 transition-colors",
        highlight && "ring-brand/50 bg-brand-soft/50 ring-2",
      )}
    >
      <span className="text-muted-foreground px-1 text-[11px] font-medium">No trip yet</span>
      <LaneEntries laneKey={`day:${date}:free`} />
    </fieldset>
  );
}

export function DeliveryCardView({
  card,
  orderable = true,
}: {
  readonly card: DeliveryCard;
  /** Whether a card let go on this one goes in front of it; not where cards of many lanes mix. */
  readonly orderable?: boolean;
}) {
  const board = useBoard();
  const fixed = locked(card);
  const drag = useDraggable({
    id: `card:${cardKey(card)}`,
    data: { kind: "card", card } satisfies DragData,
    disabled: !board.canEdit || fixed,
  });
  // A card let go on this one goes in front of it (Trello card 75).
  const before = useDroppable({
    id: `before:${cardKey(card)}`,
    data: {
      kind: "before",
      place: board.placeOfCard(card),
      key: cardKey(card),
      label: `Order ${orderText(card)}`,
    } satisfies DropData,
    disabled: !board.canEdit || fixed || !orderable,
  });
  const showLine = before.isOver && !drag.isDragging;
  return (
    <div className="group/card relative" data-delivery-card={cardKey(card)}>
      {/* The target reaches up over the gap above, so a card let go between two goes there. */}
      <span
        ref={before.setNodeRef}
        aria-hidden
        className="pointer-events-none absolute inset-x-0 -top-2 bottom-0"
      />
      {showLine && (
        <span aria-hidden className="bg-brand absolute inset-x-1 -top-[5px] h-[3px] rounded-full" />
      )}
      <button
        type="button"
        ref={drag.setNodeRef}
        {...drag.listeners}
        {...drag.attributes}
        aria-label={`${card.rush ? "Rush: " : ""}Order ${orderText(card)} for ${card.customerName}, due ${formatDate(card.dueOn)}`}
        className={cn(
          "focus-visible:ring-ring/50 block w-full rounded-lg text-left outline-none focus-visible:ring-[3px]",
          board.canEdit && !fixed && grabCard,
          drag.isDragging && "opacity-35",
        )}
      >
        <CardBody
          card={card}
          className="hover:border-foreground/25 rounded-b-none transition-[border-color]"
        />
      </button>
      <CardFooter card={card} />
      <CardMenu card={card} />
    </div>
  );
}

/**
 * Under a card: its tags and appointment to change, its BOL to print and Ship (cards 78, 80, 83).
 * Two rows, so they fit a lane's width (Trello card 84): Tag, Appt and which BOL it is on, then
 * Print BOL and Ship side by side across the card, each half its width. A row with nothing in it
 * (staff who may only look) takes no room; the strip itself still closes the card.
 */
function CardFooter({ card }: { readonly card: DeliveryCard }) {
  const board = useBoard();
  return (
    <div
      className="bg-card -mt-px grid gap-1 rounded-b-lg border px-1 pt-0.5 pb-1"
      data-card-actions
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-0.5 empty:hidden">
        {board.canEdit && (
          <>
            <CardTagsMenu card={card} tags={board.tags} onManage={board.onManageTags} />
            <AppointmentButton card={card} />
            {!locked(card) && <AddToTripButton card={card} />}
          </>
        )}
        <CardBolHint card={card} />
      </div>
      <div className="flex min-w-0 gap-1 empty:hidden">
        <CardBolButton card={card} cards={board.cards} tags={board.tags} today={board.today} />
        <CardShipButton card={card} cards={board.cards} />
      </div>
    </div>
  );
}

const METHOD_TAGS = { own_truck: null, carrier: "Carrier", pickup: "Picks up" } as const;

/**
 * What a card shows: customer, order and item, quantity and pallets, due date (red when
 * overdue), labels and flags, and where it goes.
 */
function CardBody({
  card,
  className,
}: {
  readonly card: DeliveryCard;
  readonly className?: string;
}) {
  const { today, days, tags } = useBoard();
  const cardTags = tagsOf(card, tags);
  const overdue = card.dueOn < today;
  const offBoard = card.plannedOn !== null && !days.includes(card.plannedOn);
  const flags = [
    card.late && !overdue ? "Late" : null,
    card.covered ? null : "Stock short",
    card.board === "to_order"
      ? "Board to order"
      : card.board === "ordered"
        ? "Board on order"
        : card.board === "late"
          ? "Board late"
          : null,
  ].filter((f): f is string => f !== null);
  const method = METHOD_TAGS[card.deliveryMethod];
  return (
    <span
      className={cn(
        "bg-card relative block overflow-hidden rounded-lg border px-2.5 py-2 text-left shadow-[0_1px_0_0_rgb(0_0_0/0.04)]",
        className,
      )}
    >
      {(card.rush || cardTags.length > 0 || card.appointment || method) && (
        <span className="mb-1 flex flex-wrap gap-1">
          <RushTag rush={card.rush} />
          {cardTags.map((t) => (
            <TagChip key={t.tagId} tag={t} />
          ))}
          {card.appointment && <AppointmentChip appointment={card.appointment} />}
          {method && (
            <span className="bg-muted text-foreground/80 rounded px-1.5 text-[10px] font-medium">
              {method}
            </span>
          )}
        </span>
      )}
      <span className="flex items-start gap-1">
        <span className="line-clamp-2 flex-1 text-[13px] leading-snug font-semibold">
          {card.customerName}
        </span>
        {locked(card) && (
          <LockIcon
            className="text-muted-foreground mt-0.5 size-3 shrink-0"
            aria-label="On a trip that has left"
          />
        )}
      </span>
      <span className="mt-0.5 block truncate text-[11.5px]">
        <span className="font-mono font-semibold">{orderText(card)}</span>
        <span className="text-muted-foreground"> · {card.partNo}</span>
      </span>
      {card.customerPo !== "" && (
        <span className="text-muted-foreground block truncate text-[11px]">
          PO {card.customerPo}
        </span>
      )}
      {card.orderLineCount > 1 && (
        <span className="text-info-ink block text-[11px] font-medium">
          Line {card.orderLineIndex} of {card.orderLineCount} on the order
        </span>
      )}
      <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] tabular">
        <span>
          {formatInteger(card.quantity)} · {card.pallets} plt
        </span>
        <span
          className={cn(
            "rounded px-1",
            overdue ? "bg-critical-soft text-critical-ink font-medium" : "text-muted-foreground",
          )}
        >
          Due {formatDate(card.dueOn)}
        </span>
      </span>
      {(card.deliverToName !== card.customerName || card.city) && (
        <span className="text-muted-foreground block truncate text-[11px]">
          To {[card.deliverToName, card.city].filter(Boolean).join(", ")}
        </span>
      )}
      {card.specialInstructions.trim() !== "" && (
        <span
          className="bg-info-soft text-info-ink mt-1 line-clamp-2 rounded px-1 text-[11px]"
          title={card.specialInstructions}
        >
          {card.specialInstructions}
        </span>
      )}
      {offBoard && (
        <span className="text-muted-foreground block text-[11px]">
          {card.tripNo !== null ? `${tripLabel(card.tripNo)} ` : "Planned "}
          {formatDate(card.plannedOn)}
        </span>
      )}
      {flags.length > 0 && (
        <span className="text-critical-ink mt-1 block text-[10px] font-semibold tracking-wide uppercase">
          {flags.join(" · ")}
        </span>
      )}
    </span>
  );
}

function MenuButton({ label, trip }: { readonly label: string; readonly trip?: boolean }) {
  return (
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        aria-label={label}
        className={cn(
          "bg-card text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 data-[state=open]:opacity-100 absolute top-0.5 right-0.5 inline-flex size-5 items-center justify-center rounded opacity-0 shadow-sm outline-none focus-visible:opacity-100 focus-visible:ring-[3px]",
          trip ? "group-hover/trip:opacity-100" : "group-hover/card:opacity-100",
        )}
      >
        <MoreHorizontalIcon className="size-3.5" />
      </button>
    </DropdownMenuTrigger>
  );
}

function CardMenu({ card }: { readonly card: DeliveryCard }) {
  const board = useBoard();
  return (
    <DropdownMenu>
      <MenuButton label={`Actions: order ${orderText(card)}`} />
      <DropdownMenuContent align="end" className="w-56">
        {board.canEdit && <TripPicker card={card} />}
        <DropdownMenuItem asChild>
          <Link to="/orders/$orderNo" params={{ orderNo: String(card.orderNo) }}>
            <ExternalLinkIcon />
            Open order {card.orderNo}
          </Link>
        </DropdownMenuItem>
        {board.canEdit && (
          <DropdownMenuItem disabled={locked(card)} onSelect={() => board.onMoveCard(card)}>
            <MoveIcon />
            Move to…
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** How a note of each colour looks, light and dark (Trello card 81). */
const NOTE_CLASSES: Record<DeliveryNoteColour, { readonly body: string; readonly icon: string }> = {
  yellow: { body: "border-warning/40 bg-warning-soft", icon: "text-warning-ink" },
  green: { body: "border-success/40 bg-success-soft", icon: "text-success-ink" },
  blue: { body: "border-info/40 bg-info-soft", icon: "text-info-ink" },
  pink: {
    body: "border-pink-300 bg-pink-50 dark:border-pink-800 dark:bg-pink-950",
    icon: "text-pink-700 dark:text-pink-300",
  },
  purple: {
    body: "border-purple-300 bg-purple-50 dark:border-purple-800 dark:bg-purple-950",
    icon: "text-purple-700 dark:text-purple-300",
  },
  grey: { body: "border-border bg-muted", icon: "text-muted-foreground" },
};
const NOTE_COLOURS = Object.keys(DELIVERY_NOTE_COLOURS) as ReadonlyArray<DeliveryNoteColour>;

/**
 * A note on the board (Trello card 81): dragged among the cards like one, and a card let go on
 * it goes in front of it. `orderable` as `DeliveryCardView`'s.
 */
export function NoteCard({
  note,
  orderable = true,
}: {
  readonly note: DeliveryNote;
  readonly orderable?: boolean;
}) {
  const board = useBoard();
  const drag = useDraggable({
    id: `note:${note.noteId}`,
    data: { kind: "note", note } satisfies DragData,
    disabled: !board.canEdit,
  });
  const place = board.placeOfNote(note);
  const before = useDroppable({
    id: `before:${noteKey(note)}`,
    data: { kind: "before", place, key: noteKey(note), label: "a note" } satisfies DropData,
    disabled: !board.canEdit || !orderable,
  });
  const showLine = before.isOver && !drag.isDragging;
  return (
    <div
      className="group/card relative"
      data-delivery-note={note.noteId}
      data-note-colour={note.colour}
    >
      <span
        ref={before.setNodeRef}
        aria-hidden
        className="pointer-events-none absolute inset-x-0 -top-2 bottom-0"
      />
      {showLine && (
        <span aria-hidden className="bg-brand absolute inset-x-1 -top-[5px] h-[3px] rounded-full" />
      )}
      <button
        type="button"
        ref={drag.setNodeRef}
        {...drag.listeners}
        {...drag.attributes}
        aria-label={`Note: ${note.body}`}
        className={cn(
          "focus-visible:ring-ring/50 block w-full rounded-lg text-left outline-none focus-visible:ring-[3px]",
          board.canEdit && grabCard,
          drag.isDragging && "opacity-35",
        )}
      >
        <NoteBody note={note} />
      </button>
      {board.canEdit && (
        <DropdownMenu>
          <MenuButton label="Actions: note" />
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onSelect={() => board.onEditNote(note, place)}>
              <PencilIcon />
              Edit…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => board.onMoveNote(note)}>
              <MoveIcon />
              Move to…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-muted-foreground text-xs">Colour</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={note.colour}
              onValueChange={(v) => board.onColourNote(note, v as DeliveryNoteColour)}
            >
              {NOTE_COLOURS.map((c) => (
                <DropdownMenuRadioItem key={c} value={c}>
                  <span
                    aria-hidden
                    className={cn("size-3 rounded-sm border", NOTE_CLASSES[c].body)}
                  />
                  {DELIVERY_NOTE_COLOURS[c]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => board.onDeleteNote(note)}>
              <Trash2Icon />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

function NoteBody({
  note,
  className,
}: {
  readonly note: DeliveryNote;
  readonly className?: string;
}) {
  const look = NOTE_CLASSES[note.colour];
  return (
    <span
      className={cn(
        "text-foreground block rounded-lg border px-2.5 py-2 text-[12.5px] leading-snug whitespace-pre-wrap",
        look.body,
        className,
      )}
    >
      <StickyNoteIcon className={cn("mr-1 inline size-3 align-[-1px]", look.icon)} aria-hidden />
      {note.body}
    </span>
  );
}

/** Add a note at `place`: a holding lane, a day, or a trip or courier trip of the day. */
export function AddNoteButton({ place }: { readonly place: Place }) {
  const board = useBoard();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="text-muted-foreground h-7 justify-start px-2 text-xs"
      onClick={() => board.onEditNote(null, place)}
    >
      <PlusIcon />
      Add a note
    </Button>
  );
}

const NEW_TRIP = "new";
const NO_TRIP = "none";

/**
 * Where a card or note goes: a holding lane or a day, and on a day which trip (a card only):
 * one of the day's planned trips, none yet, or a new one on a truck.
 */
function MoveDialog({
  request,
  days,
  trips,
  courierTrips,
  onCancel,
  onConfirm,
}: {
  readonly request: MoveRequest | null;
  readonly days: ReadonlyArray<string>;
  readonly trips: ReadonlyArray<DeliveryBoardTrip>;
  readonly courierTrips: ReadonlyArray<CourierTrip>;
  readonly onCancel: () => void;
  readonly onConfirm: (place: Place, newTruck?: string) => void;
}) {
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-md">
        {request && (
          <MoveForm
            key={`${request.card ? cardKey(request.card) : request.stop ? `stop-${request.stop.stopId}` : request.note?.noteId}|${request.askTrip}`}
            request={request}
            days={days}
            trips={trips}
            courierTrips={courierTrips}
            onCancel={onCancel}
            onConfirm={onConfirm}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function MoveForm({
  request,
  days,
  trips,
  courierTrips,
  onCancel,
  onConfirm,
}: {
  readonly request: MoveRequest;
  readonly days: ReadonlyArray<string>;
  readonly trips: ReadonlyArray<DeliveryBoardTrip>;
  readonly courierTrips: ReadonlyArray<CourierTrip>;
  readonly onCancel: () => void;
  readonly onConfirm: (place: Place, newTruck?: string) => void;
}) {
  const { card, stop, place } = request;
  /** A card, a stop or a note goes on a trip; a new trip only for a card or a stop. */
  const canNewTrip = card !== undefined || stop !== undefined;
  const [lane, setLane] = useState<DeliveryLane>(place.lane);
  const [date, setDate] = useState<string>(
    place.lane === "day" && days.includes(place.date) ? place.date : days[0]!,
  );
  const [trip, setTrip] = useState<string>(
    place.lane === "day" && place.tripNo !== null
      ? String(place.tripNo)
      : place.lane === "day" && place.courierTripId != null
        ? `c${place.courierTripId}`
        : NO_TRIP,
  );
  const [truck, setTruck] = useState<string>("");
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(false)), () => []);
  const dayTrips = trips.filter((t) => t.tripDate === date && t.status === "planned");
  // A stop goes on our trucks only, never a courier trip.
  const dayCouriers = stop ? [] : courierTrips.filter((t) => t.tripDate === date);
  const lanes: ReadonlyArray<DeliveryLane> = canNewTrip
    ? ["unscheduled", "hold", "pickup", "day"]
    : ["hold", "pickup", "day"];
  const title = request.askTrip
    ? `Which trip on ${dayText(date)}?`
    : card
      ? `Move order ${orderText(card)}`
      : stop
        ? "Move stop"
        : "Move note";
  const ready = lane !== "day" || trip !== NEW_TRIP || truck !== "";

  const confirm = () => {
    if (lane !== "day") return onConfirm({ lane });
    if (trip === NEW_TRIP) return onConfirm({ lane: "day", date, tripNo: null }, truck);
    if (trip.startsWith("c"))
      return onConfirm({ lane: "day", date, tripNo: null, courierTripId: Number(trip.slice(1)) });
    onConfirm({ lane: "day", date, tripNo: trip === NO_TRIP ? null : Number(trip) });
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) confirm();
      }}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {card
            ? `${card.customerName} · ${card.partNo} · due ${formatDate(card.dueOn)}. A trip takes the whole order line.`
            : stop
              ? `${stopTitle(stop)}. On a trip it goes after the trip's last stop; reorder it on the trip's page.`
              : "Put the note in another lane, on another day, or on one of the day's trips."}
        </DialogDescription>
      </DialogHeader>
      {!request.askTrip && (
        <div className="grid gap-1.5">
          <Label htmlFor="delivery-move-lane">Lane</Label>
          <Select value={lane} onValueChange={(v) => setLane(v as DeliveryLane)}>
            <SelectTrigger id="delivery-move-lane" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {lanes.map((l) => (
                <SelectItem key={l} value={l}>
                  {l === "day" ? "A day" : LANE_TITLES[l]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {lane === "day" && !request.askTrip && (
        <div className="grid gap-1.5">
          <Label htmlFor="delivery-move-day">Day</Label>
          <Select
            value={date}
            onValueChange={(v) => {
              setDate(v);
              setTrip(NO_TRIP);
            }}
          >
            <SelectTrigger id="delivery-move-day" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {days.map((d) => (
                <SelectItem key={d} value={d}>
                  {dayText(d)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {lane === "day" && (
        <fieldset className="grid gap-2">
          <legend className="mb-1.5 text-sm font-medium">Trip</legend>
          <RadioGroup value={trip} onValueChange={setTrip} aria-label="Trip">
            {dayTrips.map((t) => (
              <div key={t.tripNo} className="flex items-center gap-2 text-sm">
                <RadioGroupItem id={`delivery-trip-${t.tripNo}`} value={String(t.tripNo)} />
                <Label htmlFor={`delivery-trip-${t.tripNo}`} className="font-normal">
                  {ourTripName(t)} · {t.truckName} · {t.spotsUsed}/{t.spots} spaces
                </Label>
              </div>
            ))}
            {dayCouriers.map((t) => (
              <div key={`c${t.courierTripId}`} className="flex items-center gap-2 text-sm">
                <RadioGroupItem
                  id={`delivery-courier-${t.courierTripId}`}
                  value={`c${t.courierTripId}`}
                />
                <Label htmlFor={`delivery-courier-${t.courierTripId}`} className="font-normal">
                  {dayTripName(t)}
                  {t.carrier ? ` · ${t.carrier}` : ""}
                </Label>
              </div>
            ))}
            <div className="flex items-center gap-2 text-sm">
              <RadioGroupItem id="delivery-trip-none" value={NO_TRIP} />
              <Label htmlFor="delivery-trip-none" className="font-normal">
                No trip yet
              </Label>
            </div>
            {canNewTrip && (
              <div className="flex items-center gap-2 text-sm">
                <RadioGroupItem id="delivery-trip-new" value={NEW_TRIP} />
                <Label htmlFor="delivery-trip-new" className="font-normal">
                  A new trip
                </Label>
              </div>
            )}
          </RadioGroup>
          {trip === NEW_TRIP && (
            <Select value={truck} onValueChange={setTruck}>
              <SelectTrigger aria-label="Truck for the new trip" className="w-full">
                <SelectValue placeholder="Pick a truck" />
              </SelectTrigger>
              <SelectContent>
                {trucks.map((t) => (
                  <SelectItem key={t.code} value={t.code}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </fieldset>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!ready}>
          Move
        </Button>
      </DialogFooter>
    </form>
  );
}

function NoteDialog({
  request,
  where,
  onCancel,
  onSave,
}: {
  readonly request: NoteRequest | null;
  /** Where the note goes, as staff say it: "Mon 12/21/26, Trip 1 (RT-101)". */
  readonly where: string;
  readonly onCancel: () => void;
  readonly onSave: (body: string, colour: DeliveryNoteColour) => Promise<void>;
}) {
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-md">
        {request && (
          <NoteForm
            key={request.note?.noteId ?? where}
            request={request}
            where={where}
            onCancel={onCancel}
            onSave={onSave}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NoteForm({
  request,
  where,
  onCancel,
  onSave,
}: {
  readonly request: NoteRequest;
  readonly where: string;
  readonly onCancel: () => void;
  readonly onSave: (body: string, colour: DeliveryNoteColour) => Promise<void>;
}) {
  const [body, setBody] = useState(request.note?.body ?? "");
  const [colour, setColour] = useState<DeliveryNoteColour>(request.note?.colour ?? "yellow");
  const [saving, setSaving] = useState(false);
  const trimmed = body.trim();
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!trimmed) return;
        setSaving(true);
        await onSave(trimmed, colour);
        setSaving(false);
      }}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>{request.note ? "Edit note" : `Note on ${where}`}</DialogTitle>
        <DialogDescription>
          A short note on the board, such as who picks up and when.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor="delivery-note-body">Note</Label>
        <Textarea
          id="delivery-note-body"
          value={body}
          maxLength={DELIVERY_NOTE_MAX}
          rows={3}
          autoFocus
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 text-sm font-medium">Colour</legend>
        <RadioGroup
          value={colour}
          onValueChange={(v) => setColour(v as DeliveryNoteColour)}
          aria-label="Colour"
          className="flex flex-wrap gap-2"
        >
          {NOTE_COLOURS.map((c) => (
            <Label
              key={c}
              htmlFor={`delivery-note-colour-${c}`}
              className={cn(
                "flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-normal",
                NOTE_CLASSES[c].body,
              )}
            >
              <RadioGroupItem id={`delivery-note-colour-${c}`} value={c} />
              {DELIVERY_NOTE_COLOURS[c]}
            </Label>
          ))}
        </RadioGroup>
      </fieldset>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!trimmed || saving}>
          Save note
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Name a courier trip's carrier ("Purolator"); empty for none. */
function CourierDialog({
  trip,
  onCancel,
  onSave,
}: {
  readonly trip: CourierTrip | null;
  readonly onCancel: () => void;
  readonly onSave: (carrier: string) => Promise<void>;
}) {
  return (
    <Dialog open={trip !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-sm">
        {trip && (
          <CourierForm key={trip.courierTripId} trip={trip} onCancel={onCancel} onSave={onSave} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CourierForm({
  trip,
  onCancel,
  onSave,
}: {
  readonly trip: CourierTrip;
  readonly onCancel: () => void;
  readonly onSave: (carrier: string) => Promise<void>;
}) {
  const [carrier, setCarrier] = useState(trip.carrier);
  const [saving, setSaving] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        await onSave(carrier.trim());
        setSaving(false);
      }}
      className="flex flex-col gap-4"
    >
      <DialogHeader>
        <DialogTitle>
          {dayTripName(trip)} on {dayText(trip.tripDate)}
        </DialogTitle>
        <DialogDescription>
          Who carries it. Leave it empty if nobody is booked yet.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor="delivery-courier-carrier">Carrier</Label>
        <Input
          id="delivery-courier-carrier"
          value={carrier}
          maxLength={COURIER_CARRIER_MAX}
          autoFocus
          onChange={(e) => setCarrier(e.target.value)}
        />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
