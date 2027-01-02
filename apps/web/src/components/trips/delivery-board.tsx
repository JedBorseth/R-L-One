import {
  type Active,
  type Announcements,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  MeasuringStrategy,
  type Over,
  pointerWithin,
  rectIntersection,
  useDndContext,
  useDraggable,
  useDroppable,
} from "@dnd-kit/core";
import { useAtomValue } from "@effect/atom-react";
import {
  type BoardStop,
  COURIER_CARRIER_MAX,
  type CourierTrip,
  DELIVERY_NOTE_COLOURS,
  DELIVERY_NOTE_MAX,
  type DeliveryBoard,
  type DeliveryBoardTrip,
  type DeliveryCard,
  type DeliveryLane,
  type DeliveryNote,
  type DeliveryNoteColour,
  dayTripName,
  type IsoDate,
  type ScheduleStock,
  TRIP_PICKUP_KIND_LABELS,
  TRIP_STATUS_LABELS,
  tripLabel,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ExternalLinkIcon,
  LockIcon,
  MoveIcon,
  PackageIcon,
  PencilIcon,
  PlusIcon,
  StickyNoteIcon,
  Trash2Icon,
  TriangleAlertIcon,
  TruckIcon,
} from "lucide-react";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from "react";
import { toast } from "sonner";
import { Choice } from "@/components/choice";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { DespatchLink } from "@/components/links";
import { shownRects } from "@/components/planning/dnd";
import { grabCard, useCardSensors } from "@/components/planning/sensors";
import { RushTag } from "@/components/rush";
import {
  AddStopButton,
  type PoPickupRequest,
  type QuickStopRequest,
  StopBody,
  StopMenu,
  stopLocked,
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
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger } from "@/lib/format";
import { useOpenOnToday } from "@/lib/planning-back";
import { openedLater } from "@/lib/preloadable";
import { toastRefusal, useToldSave } from "@/lib/toast-refusal";
import { useSave } from "@/lib/use-save";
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
import { CardAction, LaneAction, MenuButton, RadioRow } from "./board-parts";
import {
  byPosition,
  type Entry,
  entryItems,
  entryKey,
  isNote,
  isStop,
  type NotePlace,
  orderText,
  type Place,
  placed,
  putBefore,
  sameKeys,
  stopPlaced,
} from "./delivery-board-order";
import { PinnedScrollStrip } from "./pinned-scroll-strip";
import { RouteMapsMenu } from "./route-maps";

const QuickStopDialog = openedLater(() =>
  import("@/components/trips/board-stop-dialogs").then((m) => m.QuickStopDialog),
);
const PoPickupDialog = openedLater(() =>
  import("@/components/trips/board-stop-dialogs").then((m) => m.PoPickupDialog),
);

/** The delivery board (docs/transport.md, "Delivery board"): the delivery schedule as lanes. */

const KEYS = [tripsKey];

interface DragData {
  readonly entry: Entry;
}

export interface DropData {
  /** Null is off its trip, staying on its day. */
  readonly place: Place | null;
  /** As it is said to a screen reader. */
  readonly name: string;
  /** A whole day: on one with trips, which of them is asked. */
  readonly wholeDay?: boolean;
  /** In front of this one, where it sits. */
  readonly before?: Entry;
}

/** The holding lanes that lead the days; Unscheduled stays beside them all. */
const HOLDING = ["hold", "pickup"] as const;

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

/** One of a day's trips: on our truck, or a courier's. */
export type DayTrip = DeliveryBoardTrip | CourierTrip;
export const isOurs = (t: DayTrip): t is DeliveryBoardTrip => "tripNo" in t;

/** "Trip 1 (RT-101)", or "Courier 1": how staff say it, then its number. */
const tripName = (t: DayTrip) =>
  isOurs(t) ? `${dayTripName(t)} (${tripLabel(t.tripNo)})` : dayTripName(t);

/** Our truck, or the carrier (empty until one is booked). */
const carriedBy = (t: DayTrip) => (isOurs(t) ? t.truckName : t.carrier);
const tripText = (t: DayTrip) => [tripName(t), carriedBy(t)].filter(Boolean).join(" · ");
/** What `spotsUsed`/`spots` is, on hover. */
export const SPACES = "Pallet spaces used of the truck's";

const hasLeft = (t: DayTrip | undefined) => t !== undefined && isOurs(t) && t.status !== "planned";

export const tripPlace = (t: DayTrip): NotePlace =>
  isOurs(t)
    ? { lane: "day", date: t.tripDate, tripNo: t.tripNo }
    : { lane: "day", date: t.tripDate, tripNo: null, courierTripId: t.courierTripId };

export const tripDrop = (t: DayTrip) => ({
  id: isOurs(t) ? `trip:${t.tripNo}` : `courier:${t.courierTripId}`,
  data: { place: tripPlace(t), name: `${dayText(t.tripDate)}, ${tripName(t)}` },
});

const laneOn = (date: string, trip?: DayTrip) =>
  `day:${date}:${trip === undefined ? "free" : isOurs(trip) ? trip.tripNo : `c${trip.courierTripId}`}`;
/** The key of a trip's lane, and of a day's part on no trip. */
export const tripLane = (trip: DayTrip) => laneOn(trip.tripDate, trip);
export const freeLane = (date: string) => laneOn(date);
const isOurLane = (key: string) => /^day:.*:\d+$/.test(key);

type Trips = Pick<DeliveryBoard, "trips" | "courierTrips">;

const tripAt = (board: Trips, place: Place): DayTrip | undefined =>
  place.lane === "day"
    ? (board.trips.find((t) => t.tripNo === place.tripNo) ??
      board.courierTrips.find((t) => t.courierTripId === place.courierTripId))
    : undefined;

/** A day's trips, ours first. */
export const tripsOn = (board: Trips, date: string): ReadonlyArray<DayTrip> =>
  [...board.trips, ...board.courierTrips].filter((t) => t.tripDate === date);

/** A day's trips that can still take a delivery. */
const openTrips = (board: Trips, date: string) => tripsOn(board, date).filter((t) => !hasLeft(t));

/** A trip that has left can't take or give up lines. */
const locked = (c: DeliveryCard) => c.tripNo !== null && c.tripStatus !== "planned";

/** Where an entry sits; null on a day the board doesn't show. */
const homeOf = (e: Entry, days: ReadonlySet<string>): Place | null => {
  if (e.lane !== "day") return { lane: e.lane };
  const date = isNote(e) ? e.noteDate : e.plannedOn;
  if (date === null || !days.has(date)) return null;
  return {
    lane: "day",
    date,
    tripNo: e.tripNo,
    courierTripId: isStop(e) ? null : e.courierTripId,
  };
};

const samePlace = (a: Place, b: Place) =>
  a.lane === b.lane &&
  (a.lane !== "day" ||
    (b.lane === "day" &&
      a.date === b.date &&
      a.tripNo === b.tripNo &&
      (a.courierTripId ?? null) === (b.courierTripId ?? null)));

const describePlace = (place: Place, board: Trips) => {
  if (place.lane !== "day") return LANE_TITLES[place.lane];
  const trip = tripAt(board, place);
  return `${dayText(place.date)}${trip ? `, ${tripName(trip)}` : ""}`;
};

const entryName = (e: Entry) =>
  isStop(e) ? `Stop ${stopTitle(e)}` : isNote(e) ? "Note" : `Order ${orderText(e)}`;

/** A note goes anywhere but Unscheduled; a stop on our trucks only, never a courier's. */
const accepts = (entry: Entry | undefined, drop: DropData | undefined) =>
  entry !== undefined &&
  drop !== undefined &&
  !(isStop(entry) && drop.place?.lane === "day" && drop.place.courierTripId != null) &&
  !(isNote(entry) && drop.place?.lane === "unscheduled");

/** A card before its trip or lane, a trip before its day. */
const rank = (drop: DropData | undefined) => (drop?.before ? 0 : drop?.wholeDay ? 2 : 1);

const dragged = (active: Active | null | undefined) =>
  (active?.data.current as DragData | undefined)?.entry;
const dropOf = (over: Pick<Over, "data"> | null | undefined) =>
  over?.data.current as DropData | undefined;

/**
 * What is under the pointer (the dragged card's box for the keyboard), among targets that show
 * on screen; a day's trip before the day itself. Below a short lane, that lane.
 */
const boardCollisions: CollisionDetection = (args) => {
  const accepted = args.droppableContainers.filter((c) => accepts(dragged(args.active), dropOf(c)));
  const droppableRects = shownRects(args.droppableRects, accepted);
  const droppableContainers = accepted.filter((c) => droppableRects.has(c.id));
  const scoped = { ...args, droppableContainers, droppableRects };
  const pointer = args.pointerCoordinates;
  const hits = pointer ? pointerWithin(scoped) : [];
  if (pointer && hits.length === 0) {
    const under = columnUnder(
      pointer,
      droppableContainers.flatMap((c) => {
        const box = droppableRects.get(c.id);
        return box && !dropOf(c)?.before ? [{ id: c.id, box }] : [];
      }),
    );
    if (under) return [{ id: under.id }];
  }
  const rankOf = (id: string | number) =>
    rank(dropOf(droppableContainers.find((c) => c.id === id)));
  const found = hits.length > 0 ? hits : rectIntersection(scoped);
  return [...found].sort((a, b) => rankOf(a.id) - rankOf(b.id));
};

const announcements: Announcements = {
  onDragStart: ({ active }) => `Picked up ${entryName(dragged(active)!)}.`,
  onDragOver: ({ active, over }) =>
    `${entryName(dragged(active)!)} is ${over ? `over ${dropOf(over)?.name}` : "not over a drop target"}.`,
  onDragEnd: ({ active, over }) =>
    `${entryName(dragged(active)!)} ${over ? `dropped on ${dropOf(over)?.name}` : "put back"}.`,
  onDragCancel: ({ active }) => `Cancelled moving ${entryName(dragged(active)!)}.`,
};

interface BoardContextValue
  extends Pick<
    DeliveryBoard,
    "days" | "trips" | "courierTrips" | "courierRoutes" | "cards" | "tags" | "shipped"
  > {
  readonly today: string;
  readonly canEdit: boolean;
  /** Where an entry shows, counting moves the board has not caught up with. */
  readonly placeOf: (entry: Entry) => Place;
  /** Whether a card passes the Stock filter. */
  readonly shows: (card: DeliveryCard) => boolean;
  /**
   * A lane's cards, stops and notes, in its order; the Stock filter hides only cards. On a trip
   * its stops come last, in the trip's order of stops.
   */
  readonly entriesAt: (lane: string) => ReadonlyArray<Entry>;
  readonly cardsAt: (lane: string) => ReadonlyArray<DeliveryCard>;
  /** A note nobody has put in order: at the top where it sits. */
  readonly unplaced: (entry: Entry) => boolean;
  /** Asks where an entry goes. */
  readonly onMove: (entry: Entry) => void;
  /** Straight onto a place, without asking. */
  readonly onPlaceCard: (card: DeliveryCard, place: Place) => void;
  readonly onManageTags: () => void;
  /** On one of our trucks, or a courier trip (null). */
  readonly onAddTrip: (date: string, truckCode: string | null) => void;
  readonly onSetDriver: (trip: DeliveryBoardTrip, driverCode: string | null) => void;
  readonly onDeleteTrip: (trip: DayTrip) => void;
  readonly onNameCourier: (trip: CourierTrip) => void;
  /** Add a note at `place` (null `note`), or change one's words and colour. */
  readonly onEditNote: (note: DeliveryNote | null, place: Place) => void;
  readonly onColourNote: (note: DeliveryNote, colour: DeliveryNoteColour) => void;
  readonly onDeleteNote: (note: DeliveryNote) => void;
  readonly onAddStop: (place: Place, po: boolean) => void;
  readonly onEditStop: (stop: BoardStop) => void;
}

const BoardContext = createContext<BoardContextValue | null>(null);
export const useBoard = () => {
  const value = useContext(BoardContext);
  if (!value) throw new Error("useBoard outside the delivery board");
  return value;
};

/** What was just moved and the lanes just put in order, by key, until the board catches up. */
interface Pending {
  readonly board: DeliveryBoard;
  readonly places: ReadonlyMap<string, Place>;
  readonly orders: ReadonlyMap<string, ReadonlyArray<string>>;
}

const withKey = <V,>(map: ReadonlyMap<string, V>, key: string, value: V | undefined) => {
  const next = new Map(map);
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return next;
};

/** What the move dialog asks about, and where it starts. */
interface MoveRequest {
  readonly entry: Entry;
  readonly place: Place;
  /** Dropped on a day with trips: which trip is the question. */
  readonly askTrip: boolean;
}

interface NoteRequest {
  readonly note: DeliveryNote | null;
  readonly place: Place;
}

const notePayload = ({ note, place }: NoteRequest, body: string, colour: DeliveryNoteColour) => ({
  ...(note ? { noteId: note.noteId } : {}),
  ...placed(place as NotePlace),
  colour,
  body,
});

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
  /** Only the deliveries its stock covers (ready to go), or only those short. */
  readonly stock?: ScheduleStock | undefined;
}) {
  const canEdit = useAccess().canCall("moveDeliveryCard");
  const moveCard = useToldSave(moveDeliveryCardMutation, KEYS);
  const moveNote = useToldSave(moveDeliveryNoteMutation, KEYS);
  const moveStop = useToldSave(moveBoardStopMutation, KEYS);
  const orderLane = useToldSave(orderDeliveryLaneMutation, KEYS);
  const saveNote = useToldSave(saveDeliveryNoteMutation, KEYS);
  const deleteNote = useToldSave(deleteDeliveryNoteMutation, KEYS);
  const createTrip = useToldSave(createTripMutation, KEYS);
  const updateTrip = useToldSave(updateTripMutation, KEYS);
  const deleteTrip = useToldSave(deleteTripMutation, KEYS);
  const saveCourier = useToldSave(saveCourierTripMutation, KEYS);
  const deleteCourier = useToldSave(deleteCourierTripMutation, KEYS);
  const [stopAsked, setStopAsked] = useState<QuickStopRequest | null>(null);
  const [poAsked, setPoAsked] = useState<PoPickupRequest | null>(null);
  const [courierAsked, setCourierAsked] = useState<CourierTrip | null>(null);
  const [asked, setAsked] = useState<MoveRequest | null>(null);
  const [noteAsked, setNoteAsked] = useState<NoteRequest | null>(null);
  const [tagsOpen, setTagsOpen] = useState(false);
  const [held, setHeld] = useState<Entry | null>(null);
  useVerticalSlide(held !== null);
  useOpenOnToday(board.days, today);
  useRestoreBoardScroll();
  const sensors = useCardSensors();
  const nothing: Pending = { board, places: new Map(), orders: new Map() };
  const [waiting, setPending] = useState(nothing);
  const pending = waiting.board === board ? waiting : nothing;
  const daySet = useMemo(() => new Set<string>(board.days), [board.days]);

  const placeOf = (e: Entry): Place =>
    pending.places.get(entryKey(e)) ??
    homeOf(e, daySet) ?? { lane: isNote(e) ? "hold" : "unscheduled" };

  const laneKey = (place: Place) =>
    place.lane === "day" ? laneOn(place.date, tripAt(board, place)) : place.lane;

  // Each entry in its lane, in the lane's order. On a trip, stops follow its cards in the trip's
  // order of stops. A note nobody has put in order sits at the top.
  const byLane = new Map<string, Array<Entry>>();
  for (const entry of [...board.cards, ...board.stops, ...board.notes]) {
    if (isNote(entry) && !pending.places.has(entryKey(entry)) && !homeOf(entry, daySet)) continue;
    const key = laneKey(placeOf(entry));
    const list = byLane.get(key);
    if (list) list.push(entry);
    else byLane.set(key, [entry]);
  }
  const unplaced = new Set<Entry>();
  for (const [key, list] of byLane) {
    // A lane just put in order shows that order; a card just moved in, last; a note, first.
    const at = new Map(pending.orders.get(key)?.map((k, i) => [k, i]));
    const own = (e: Entry) => (pending.places.has(entryKey(e)) ? null : e.position);
    const position = (e: Entry) =>
      pending.orders.has(key) ? (at.get(entryKey(e)) ?? null) : own(e);
    const ends = (e: Entry) => isOurLane(key) && isStop(e);
    for (const e of list) if (isNote(e) && position(e) === null) unplaced.add(e);
    const rest = list.filter((e) => !unplaced.has(e));
    byLane.set(key, [
      ...list.filter((e) => unplaced.has(e)),
      ...byPosition(
        rest.filter((e) => !ends(e)),
        position,
      ),
      ...byPosition(rest.filter(ends), own),
    ]);
  }
  // Ready to go: its stock covers it. Short: it doesn't.
  const shows = (c: DeliveryCard) =>
    stock === undefined || (stock === "sufficient" ? c.covered : !c.covered);
  const entriesAt = (lane: string) =>
    (byLane.get(lane) ?? []).filter((e) => isStop(e) || isNote(e) || shows(e));

  /** Shows a move or a new order at once; gives what takes it back when it is refused. */
  const showNow = (
    lane: string,
    order: ReadonlyArray<Entry> | undefined,
    moved?: { readonly key: string; readonly place: Place },
  ) => {
    const put = (undo: boolean) =>
      setPending((p) => {
        const { places, orders } = p.board === board ? p : nothing;
        return {
          board,
          places: moved ? withKey(places, moved.key, undo ? undefined : moved.place) : places,
          orders: order ? withKey(orders, lane, undo ? undefined : order.map(entryKey)) : orders,
        };
      });
    put(false);
    return () => put(true);
  };

  const moveEntry = async (
    entry: Entry,
    place: Place,
    newTruck?: string,
    order?: ReadonlyArray<Entry>,
  ) => {
    let target = place;
    if (place.lane === "day" && newTruck !== undefined) {
      const made = await createTrip({ tripDate: place.date as IsoDate, truckCode: newTruck });
      if (!made) return;
      target = { ...place, tripNo: made.value.tripNo };
      warnOfTrip(made.value);
    }
    if (
      isNote(entry)
        ? target.lane === "unscheduled" || (!order && samePlace(target, placeOf(entry)))
        : samePlace(target, homeOf(entry, daySet) ?? { lane: "unscheduled" })
    )
      return;
    // A stop on a trip follows its cards, in the trip's order of stops.
    const last = isStop(entry) && target.lane === "day" && target.tripNo !== null;
    const wanted = last ? undefined : order;
    const undo = showNow(laneKey(target), wanted, { key: entryKey(entry), place: target });
    const items = wanted ? { order: entryItems(wanted) } : {};
    const moved = isStop(entry)
      ? await moveStop({ stopId: entry.stopId, ...stopPlaced(target), ...items })
      : isNote(entry)
        ? await moveNote({ noteId: entry.noteId, ...placed(target as NotePlace), ...items })
        : await moveCard({
            salesOrderLineId: entry.salesOrderLineId,
            callOffSeq: entry.callOffSeq,
            ...placed(target),
            ...items,
          });
    if (!moved) undo();
    else if (!isNote(entry))
      toast.success(
        `${isStop(entry) ? "Stop" : entryName(entry)} to ${describePlace(target, board)}`,
      );
  };

  const reorder = async (place: Place, order: ReadonlyArray<Entry>) => {
    const undo = showNow(laneKey(place), order);
    const items = entryItems(order);
    if (!(await orderLane({ ...placed(place), items }))) undo();
  };

  /** Let go in a lane, in front of `before` or last: there already, that is a new order. */
  const placeEntry = (entry: Entry, place: Place, before: Entry | undefined) => {
    // The Stock filter's hidden cards too: an order lists them all. A trip's is its deliveries'.
    const key = laneKey(place);
    const lane = (byLane.get(key) ?? []).filter((e) => !(isOurLane(key) && isStop(e)));
    const order = putBefore(lane, entry, before ? entryKey(before) : null, entryKey);
    if (samePlace(place, placeOf(entry))) {
      if (!sameKeys(order, lane, entryKey)) void reorder(place, order);
      return;
    }
    // A note is always put in order, or it would go to the top, as it does on a trip that has left.
    const ordered = isNote(entry) ? !hasLeft(tripAt(board, place)) : before !== undefined;
    void moveEntry(entry, place, undefined, ordered ? order : undefined);
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setHeld(null);
    const entry = dragged(active);
    const drop = dropOf(over);
    if (!entry || !drop) return;
    const current = placeOf(entry);
    if (drop.place === null) {
      if (current.lane === "day")
        void moveEntry(entry, { lane: "day", date: current.date, tripNo: null });
      return;
    }
    const { place, before } = drop;
    if (place.lane === "day" && place.tripNo !== null && !isNote(entry)) {
      const trip = tripAt(board, place);
      if (trip && hasLeft(trip)) {
        toast.error(`${tripName(trip)} has left: put it back to planned to add to it`);
        return;
      }
      if (isStop(entry)) return void moveEntry(entry, place);
    }
    if (drop.wholeDay && place.lane === "day") {
      if (current.lane === "day" && current.date === place.date) return;
      const trips = openTrips(board, place.date);
      if (isStop(entry) ? trips.some(isOurs) : !isNote(entry) && trips.length > 0) {
        setAsked({ entry, place, askTrip: true });
        return;
      }
    }
    if (before && entryKey(before) === entryKey(entry)) return;
    placeEntry(entry, place, before);
  };

  const context: BoardContextValue = {
    ...board,
    today,
    canEdit,
    placeOf,
    shows,
    entriesAt,
    cardsAt: (lane) => entriesAt(lane).filter((e): e is DeliveryCard => !isStop(e) && !isNote(e)),
    unplaced: (entry) => unplaced.has(entry),
    onMove: (entry) => setAsked({ entry, place: placeOf(entry), askTrip: false }),
    onPlaceCard: moveEntry,
    onManageTags: () => setTagsOpen(true),
    onAddTrip: async (date, truckCode) => {
      if (truckCode === null) {
        const added = await saveCourier({ date: date as IsoDate });
        if (added) toast.success(`${dayTripName(added.value)} added on ${dayText(date)}`);
        return;
      }
      const added = await createTrip({ tripDate: date as IsoDate, truckCode });
      if (!added) return;
      const { tripNo, truckName } = added.value;
      toast.success(`${tripLabel(tripNo)} added on ${dayText(date)}: ${truckName}`);
      warnOfTrip(added.value);
    },
    onSetDriver: async ({ tripNo }, driverCode) => {
      const saved = await updateTrip({ tripNo, driverCode });
      if (saved) warnOfTrip(saved.value);
    },
    onDeleteTrip: async (trip) => {
      const deleted = isOurs(trip)
        ? await deleteTrip({ tripNo: trip.tripNo })
        : await deleteCourier({ courierTripId: trip.courierTripId });
      if (deleted) toast.success(`${tripName(trip)} deleted`);
    },
    onNameCourier: setCourierAsked,
    onEditNote: (note, place) => setNoteAsked({ note, place }),
    onColourNote: (note, colour) =>
      void saveNote(notePayload({ note, place: placeOf(note) }, note.body, colour)),
    onDeleteNote: async ({ noteId }) => {
      if (await deleteNote({ noteId })) toast.success("Note deleted");
    },
    onAddStop: (place, po) => {
      const where = describePlace(place, board);
      if (po) setPoAsked({ place, where });
      else setStopAsked({ stop: null, place, where });
    },
    onEditStop: (stop) => {
      const place = placeOf(stop);
      setStopAsked({ stop, place, where: describePlace(place, board) });
    },
  };

  return (
    <BoardContext.Provider value={context}>
      <DndContext
        sensors={sensors}
        collisionDetection={boardCollisions}
        onDragStart={({ active }) => setHeld(dragged(active) ?? null)}
        onDragEnd={onDragEnd}
        onDragCancel={() => setHeld(null)}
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
        <BolNotice
          label="Came back undelivered"
          needs="another trip"
          bols={board.cameBack}
          listClass="space-y-0.5"
          action={
            canEdit && (
              <Button variant="outline" size="sm" asChild>
                <Link to="/trips">Put on a trip</Link>
              </Button>
            )
          }
        >
          {(b) => (
            <li key={b.despatchNo}>
              <DespatchLink despatchNo={b.despatchNo}>BOL {b.despatchNo}</DespatchLink> ·{" "}
              {b.customerName} · {b.reason}
              <span className="text-muted-foreground">
                {" "}
                · {b.tripNo !== null && `${tripLabel(b.tripNo)}, `}
                {formatDate(b.at)}
              </span>
            </li>
          )}
        </BolNotice>
        <BolNotice
          label="Shipped, not on a trip"
          needs="a trip"
          bols={board.offTrip}
          listClass="space-y-1"
        >
          {(b) => (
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
          )}
        </BolNotice>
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
                goes on are on screen together however far the day is. */}
            <BesideStrip fixed={<HoldingLane lane="unscheduled" />} name="delivery-board">
              <div className="flex min-w-max items-start gap-3">
                {HOLDING.map((lane) => (
                  <HoldingLane key={lane} lane={lane} />
                ))}
                {board.days.map((date) => (
                  <DayLane key={date} date={date} />
                ))}
              </div>
            </BesideStrip>
          </section>
        )}
        <DragOverlay dropAnimation={null}>
          {held === null ? null : isStop(held) ? (
            <StopBody stop={held} className="bg-card w-64 rotate-1 shadow-lg" />
          ) : isNote(held) ? (
            <NoteBody note={held} className="w-64 rotate-1 shadow-lg" />
          ) : (
            <CardBody card={held} className="w-64 rotate-1 shadow-lg" />
          )}
        </DragOverlay>
      </DndContext>
      <DialogFor on={asked} onClose={() => setAsked(null)} className="sm:max-w-md">
        {(request) => (
          <MoveForm
            key={`${entryKey(request.entry)}|${request.askTrip}`}
            request={request}
            onCancel={() => setAsked(null)}
            onConfirm={(place, newTruck) => {
              setAsked(null);
              void moveEntry(request.entry, place, newTruck);
            }}
          />
        )}
      </DialogFor>
      <QuickStopDialog request={stopAsked} onClose={() => setStopAsked(null)} />
      <PoPickupDialog request={poAsked} onClose={() => setPoAsked(null)} />
      <DialogFor on={noteAsked} onClose={() => setNoteAsked(null)} className="sm:max-w-md">
        {(request) => (
          <NoteForm
            request={request}
            where={describePlace(request.place, board)}
            onDone={() => setNoteAsked(null)}
          />
        )}
      </DialogFor>
      <DeliveryTagsDialog open={tagsOpen} onOpenChange={setTagsOpen} />
      <DialogFor on={courierAsked} onClose={() => setCourierAsked(null)} className="sm:max-w-sm">
        {(trip) => <CourierForm trip={trip} onDone={() => setCourierAsked(null)} />}
      </DialogFor>
    </BoardContext.Provider>
  );
}

/** BOLs that have shipped, so are no card, and are on no trip: they stay in sight till they are. */
function BolNotice<B>({
  label,
  needs,
  bols,
  action,
  listClass,
  children,
}: {
  readonly label: string;
  readonly needs: string;
  readonly bols: ReadonlyArray<B>;
  readonly action?: ReactNode;
  readonly listClass: string;
  readonly children: (bol: B) => ReactNode;
}) {
  if (bols.length === 0) return null;
  const heading = (
    <h2 className="font-medium">
      {label}: {bols.length === 1 ? "1 BOL needs" : `${bols.length} BOLs need`} {needs}
    </h2>
  );
  return (
    <section aria-label={label} className="bg-warning-soft mb-3 rounded-lg px-3.5 py-3 text-sm">
      {action === undefined ? (
        heading
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {heading}
          {action}
        </div>
      )}
      <ul className={cn("mt-1", listClass)}>{bols.map(children)}</ul>
    </section>
  );
}

/** The BOLs on a trip that have shipped: no longer cards, but still what the truck carries. */
export function ShippedOnTrip({ trip }: { readonly trip: DeliveryBoardTrip }) {
  const bols = useBoard().shipped.filter((b) => b.tripNo === trip.tripNo);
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
 * A strip of lanes with one fixed at its left, so a card dragged out of it always has the trips
 * beside it. On a phone the fixed lane is above the strip, and shorter.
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

interface Drop {
  readonly id: string;
  readonly data: DropData;
}

/** A drop target, lit while something it takes is held over it. */
function useTarget({ id, data }: Drop) {
  const { setNodeRef, isOver } = useDroppable({ id, data, disabled: !useBoard().canEdit });
  const { active } = useDndContext();
  return { ref: setNodeRef, lit: isOver && accepts(dragged(active), data) };
}

/**
 * A lane of the board, or with `onTrips` a column of the Trips tab. Its list scrolls once it is
 * about as tall as the screen, so a long one never carries the days' trips off it.
 */
export function Lane({
  label,
  laneKey,
  onTrips = false,
  drop,
  faded,
  title,
  facts,
  menu,
  children,
}: {
  readonly label: string;
  readonly laneKey: string;
  readonly onTrips?: boolean;
  readonly drop: Drop;
  readonly faded?: string | false;
  readonly title: ReactNode;
  readonly facts: ReactNode;
  readonly menu?: ReactNode;
  readonly children: ReactNode;
}) {
  const { ref, lit } = useTarget(drop);
  return (
    <section
      ref={ref}
      aria-label={label}
      {...{ [onTrips ? "data-trip-column" : "data-delivery-lane"]: laneKey }}
      className={cn(
        onTrips && "group/trip",
        "bg-muted/60",
        onTrips && "relative",
        "flex w-64 shrink-0 flex-col rounded-xl border transition-colors",
        lit && "bg-brand-soft/60 ring-brand/50 ring-2",
        faded,
      )}
    >
      <header className={cn("flex flex-col gap-0.5 px-3 pt-3 pb-2", onTrips && "pr-7")}>
        <h3
          className={cn(
            onTrips && "flex items-center gap-1.5",
            "text-[13px] leading-snug font-semibold",
          )}
        >
          {title}
        </h3>
        {facts}
      </header>
      {menu}
      <div
        data-scroll-y={laneKey}
        className="flex min-h-16 flex-1 flex-col gap-2 px-2 pb-2 [&>*]:shrink-0 max-h-[calc(100dvh-var(--app-header-h)-8.5rem)] overflow-x-hidden overflow-y-auto overscroll-y-auto pt-1"
      >
        {children}
      </div>
    </section>
  );
}

export function Empty({ children }: { readonly children: ReactNode }) {
  return (
    <span className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-center text-xs">
      {children}
    </span>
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

/** What is in a lane, in its order, as cards. */
export const entryCards = (entries: ReadonlyArray<Entry>, orderable = true) =>
  entries.map((e) => <EntryCard key={entryKey(e)} entry={e} orderable={orderable} />);

function HoldingLane({ lane }: { readonly lane: "unscheduled" | "hold" | "pickup" }) {
  const board = useBoard();
  const entries = board.entriesAt(lane);
  const title = LANE_TITLES[lane];
  return (
    <Lane
      label={`${title} lane`}
      laneKey={lane}
      drop={{ id: `lane:${lane}`, data: { place: { lane }, name: title } }}
      title={title}
      facts={<LaneCount cards={board.cardsAt(lane)} />}
    >
      {entries.length === 0 && (
        <Empty>
          {lane === "unscheduled" ? "Nothing waiting." : "Nothing here. Drop a delivery here."}
        </Empty>
      )}
      {entryCards(entries)}
      {board.canEdit && (
        <span className="flex flex-wrap">
          {lane !== "unscheduled" && <AddNoteButton place={{ lane }} />}
          <AddStopAt place={{ lane }} />
        </span>
      )}
    </Lane>
  );
}

function DayLane({ date }: { readonly date: string }) {
  const board = useBoard();
  const trips = tripsOn(board, date);
  const free = board.entriesAt(freeLane(date));
  const place: Place = { lane: "day", date, tripNo: null };
  const isToday = date === board.today;
  return (
    <Lane
      label={`${dayText(date)} lane`}
      laneKey={date}
      drop={{ id: `day:${date}`, data: { place, name: dayText(date), wholeDay: true } }}
      faded={date < board.today && "opacity-75"}
      title={
        <span className={cn(isToday && "text-brand-ink")}>
          {dayText(date)}
          {isToday ? " · Today" : ""}
        </span>
      }
      facts={
        <span className="flex items-center gap-2">
          <LaneCount
            cards={[freeLane(date), ...trips.map(tripLane)].flatMap((l) => board.cardsAt(l))}
          />
          {board.canEdit && <AddTripButton date={date} className="ml-auto" />}
        </span>
      }
    >
      {trips.length > 0 ? (
        <>
          {/* The notes nobody has put in order head the day, above its trips. */}
          {entryCards(free.filter(board.unplaced))}
          {trips.map((t) => (
            <TripSection key={tripLane(t)} trip={t} />
          ))}
          <DaySection
            drop={{ id: `day-free:${date}`, data: { place, name: `${dayText(date)}, no trip` } }}
            label={`${dayText(date)}, no trip yet`}
            className="border-dashed"
          >
            <span className="text-muted-foreground px-1 text-[11px] font-medium">No trip yet</span>
            {entryCards(free.filter((e) => !board.unplaced(e)))}
          </DaySection>
        </>
      ) : (
        <>
          {free.length === 0 && <Empty>Nothing planned. Drop a delivery here.</Empty>}
          {entryCards(free)}
        </>
      )}
      {board.canEdit && (
        <span className="flex flex-wrap">
          <AddNoteButton place={place} />
          <AddStopAt place={place} />
        </span>
      )}
    </Lane>
  );
}

/** A part of a day: one of its trips, or what is on none. */
function DaySection({
  drop,
  label,
  trip,
  className,
  children,
}: {
  readonly drop: Drop;
  readonly label: string;
  readonly trip?: DayTrip;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const { ref, lit } = useTarget(drop);
  return (
    <fieldset
      ref={ref}
      aria-label={label}
      data-trip={trip && isOurs(trip) ? trip.tripNo : undefined}
      data-courier-trip={trip && !isOurs(trip) ? trip.courierTripId : undefined}
      className={cn(
        trip && "group/trip bg-background/60 relative",
        "flex min-w-0 flex-col gap-1.5 rounded-lg border",
        className,
        "p-1.5 transition-colors",
        lit && "ring-brand/50 bg-brand-soft/50 ring-2",
      )}
    >
      {children}
    </fieldset>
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

/** A trip's stops in Google Maps; a courier's ends at its last drop. */
export function TripMaps({ trip }: { readonly trip: DayTrip }) {
  const { courierRoutes } = useBoard();
  const stops = isOurs(trip)
    ? trip.route
    : (courierRoutes.find((r) => r.courierTripId === trip.courierTripId)?.stops ?? []);
  return <RouteMapsMenu stops={stops} name={dayTripName(trip)} back={isOurs(trip)} />;
}

/** The link on a trip's number to it on the trips board. */
export function TripNoLink({
  trip,
  className,
}: {
  readonly trip: DeliveryBoardTrip;
  readonly className: string;
}) {
  return (
    <Link
      to="/trips"
      search={{ date: trip.tripDate, trip: trip.tripNo }}
      className={cn("text-muted-foreground font-mono", className, "hover:underline")}
    >
      {tripLabel(trip.tripNo)}
    </Link>
  );
}

export const bolCount = ({ stops }: DeliveryBoardTrip) =>
  stops > 0 && `${stops} BOL${stops === 1 ? "" : "s"}`;

/** A trip in its day: ours, or a courier's, which has no truck or driver of ours. */
function TripSection({ trip }: { readonly trip: DayTrip }) {
  const board = useBoard();
  const ours = isOurs(trip) ? trip : undefined;
  const lane = tripLane(trip);
  const entries = board.entriesAt(lane);
  const Icon = ours ? TruckIcon : PackageIcon;
  const facts = ours && [
    ours.driverName,
    ours.departAt && `leaves ${ours.departAt}`,
    bolCount(ours),
  ];
  return (
    <DaySection
      drop={tripDrop(trip)}
      label={`${dayTripName(trip)}${ours ? `, ${tripLabel(ours.tripNo)}` : ""}`}
      trip={trip}
    >
      <div className="flex flex-wrap items-center gap-x-1.5 pr-5 pl-1 text-[11px]">
        <Icon className="text-muted-foreground size-3.5" aria-hidden />
        <span className="font-semibold">{dayTripName(trip)}</span>
        {(ours || carriedBy(trip)) && <span className="truncate">{carriedBy(trip)}</span>}
        {ours ? (
          <>
            <TripNoLink trip={ours} className="text-[10px]" />
            {ours.status !== "planned" && (
              <span className="bg-muted rounded px-1 font-medium">
                {TRIP_STATUS_LABELS[ours.status]}
              </span>
            )}
            <span
              className={cn(
                "ml-auto tabular",
                ours.spotsUsed > ours.spots
                  ? "text-critical-ink font-semibold"
                  : "text-muted-foreground",
              )}
              title={SPACES}
            >
              {ours.spotsUsed}/{ours.spots}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground ml-auto tabular">
            {palletsOf(board.cardsAt(lane))} plt
          </span>
        )}
        <TripMaps trip={trip} />
      </div>
      <TripMenu trip={trip} />
      {ours && (ours.driverName || ours.stops > 0) && (
        <span className="text-muted-foreground px-1 text-[10.5px]">
          {facts?.filter(Boolean).join(" · ")}
        </span>
      )}
      {ours && <TripWarnings trip={ours} />}
      {entries.length === 0 && (
        <span className="text-muted-foreground px-1 py-1 text-[11px]">
          {ours ? "No order lines on it." : "Nothing on it yet."}
        </span>
      )}
      {entryCards(entries)}
      {ours && <ShippedOnTrip trip={ours} />}
      {board.canEdit && ours?.status === "planned" && <AddStopAt place={tripPlace(ours)} />}
    </DaySection>
  );
}

/** Add a trip on a day: on one of our trucks, the ones not out that day first, or a courier's. */
export function AddTripButton({
  date,
  className,
}: {
  readonly date: string;
  readonly className?: string;
}) {
  const board = useBoard();
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(false)), () => []);
  const busy = new Set(board.trips.filter((t) => t.tripDate === date).map((t) => t.truckCode));
  const sorted = [...trucks].sort((a, b) => Number(busy.has(a.code)) - Number(busy.has(b.code)));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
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
        <MenuHeading>A trip on our truck</MenuHeading>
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

function MenuHeading({ children }: { readonly children: ReactNode }) {
  return (
    <DropdownMenuLabel className="text-muted-foreground text-xs">{children}</DropdownMenuLabel>
  );
}

/** A trip's ⋯ menu. A courier's deliveries stay on the day when it is deleted. */
export function TripMenu({ trip }: { readonly trip: DayTrip }) {
  const { canEdit } = useBoard();
  return isOurs(trip) ? <OurTripMenu trip={trip} /> : canEdit && <CourierMenu trip={trip} />;
}

function OurTripMenu({ trip }: { readonly trip: DeliveryBoardTrip }) {
  const board = useBoard();
  const drivers = AsyncResult.getOrElse(useAtomValue(driversAtom(false)), () => []);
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
        {board.canEdit && <AddNoteItem trip={trip} />}
        {board.canEdit && trip.status === "planned" && (
          <>
            <DropdownMenuSeparator />
            <MenuHeading>Driver</MenuHeading>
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
            <DeleteItem disabled={trip.stops > 0} onSelect={() => board.onDeleteTrip(trip)}>
              Delete trip
            </DeleteItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CourierMenu({ trip }: { readonly trip: CourierTrip }) {
  const board = useBoard();
  return (
    <DropdownMenu>
      <MenuButton label={`Actions: ${dayTripName(trip)}`} trip />
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onSelect={() => board.onNameCourier(trip)}>
          <PencilIcon />
          Carrier…
        </DropdownMenuItem>
        <AddNoteItem trip={trip} />
        <DropdownMenuSeparator />
        <DeleteItem onSelect={() => board.onDeleteTrip(trip)}>Delete courier trip</DeleteItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AddNoteItem({ trip }: { readonly trip: DayTrip }) {
  const { onEditNote } = useBoard();
  return (
    <DropdownMenuItem onSelect={() => onEditNote(null, tripPlace(trip))}>
      <StickyNoteIcon />
      Add a note…
    </DropdownMenuItem>
  );
}

function DeleteItem({ children, ...item }: ComponentProps<typeof DropdownMenuItem>) {
  return (
    <DropdownMenuItem variant="destructive" {...item}>
      <Trash2Icon />
      {children}
    </DropdownMenuItem>
  );
}

/** A trip as a choice: our trip's number, `c` and a courier trip's, none, or one to make. */
const NO_TRIP = "none";
const NEW_TRIP = "new";
const tripValue = (place: Place) =>
  place.lane !== "day"
    ? ""
    : place.tripNo !== null
      ? String(place.tripNo)
      : place.courierTripId != null
        ? `c${place.courierTripId}`
        : NO_TRIP;
const placeOn = (date: string, trip: string): Place => ({
  lane: "day",
  date,
  tripNo: /^\d/.test(trip) ? Number(trip) : null,
  courierTripId: trip.startsWith("c") ? Number(trip.slice(1)) : null,
});

/** The card's Trip picker: its day is the one it is planned for, else its due day if shown. */
function TripPicker({ card }: { readonly card: DeliveryCard }) {
  const board = useBoard();
  const place = board.placeOf(card);
  const date =
    place.lane === "day" ? place.date : board.days.includes(card.dueOn) ? card.dueOn : null;
  if (date === null) return null;
  const value = tripValue(place);
  return (
    <>
      <MenuHeading>Trip on {dayText(date)}</MenuHeading>
      <DropdownMenuRadioGroup
        value={value}
        onValueChange={(v) => v !== value && board.onPlaceCard(card, placeOn(date, v))}
      >
        {openTrips(board, date).map((t) => (
          <DropdownMenuRadioItem
            key={tripLane(t)}
            value={tripValue(tripPlace(t))}
            disabled={locked(card)}
          >
            {dayTripName(t)}
            {carriedBy(t) && (
              <span className="text-muted-foreground truncate text-xs">{carriedBy(t)}</span>
            )}
          </DropdownMenuRadioItem>
        ))}
        <DropdownMenuRadioItem value={NO_TRIP} disabled={locked(card)}>
          No trip yet
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
    </>
  );
}

/**
 * Every trip still to go out on the days shown, so a delivery goes on one without dragging it
 * there. Another day, or a trip not made yet, is the move dialog.
 */
function AddToTripButton({ card }: { readonly card: DeliveryCard }) {
  const board = useBoard();
  const at = tripValue(board.placeOf(card));
  const on = at !== "" && at !== NO_TRIP;
  const days = board.days
    .filter((date) => date >= board.today)
    .map((date) => ({ date, trips: openTrips(board, date) }))
    .filter((d) => d.trips.length > 0);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <CardAction aria-label={`${on ? "Change trip" : "Add to trip"}: order ${orderText(card)}`}>
          <TruckIcon className="size-3" />
          {on ? "Change trip…" : "Add to trip…"}
        </CardAction>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {days.length === 0 && (
          <DropdownMenuItem disabled>No trips made yet on the days shown</DropdownMenuItem>
        )}
        {days.map(({ date, trips }) => (
          <DropdownMenuGroup key={date} aria-label={dayText(date)}>
            <MenuHeading>
              {dayText(date)}
              {date === board.today ? " · Today" : ""}
            </MenuHeading>
            {trips.map((t) => (
              <DropdownMenuItem
                key={tripLane(t)}
                disabled={at === tripValue(tripPlace(t))}
                onSelect={() => board.onPlaceCard(card, tripPlace(t))}
              >
                {isOurs(t) ? <TruckIcon /> : <PackageIcon />}
                <span className="min-w-0 flex-1 truncate">{tripText(t)}</span>
                {isOurs(t) && (
                  <span
                    className={cn(
                      "text-xs tabular",
                      t.spotsUsed > t.spots ? "text-critical-ink" : "text-muted-foreground",
                    )}
                    title={SPACES}
                  >
                    {t.spotsUsed}/{t.spots}
                  </span>
                )}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => board.onMove(card)}>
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

export function AddNoteButton({ place }: { readonly place: Place }) {
  const { onEditNote } = useBoard();
  return (
    <LaneAction onClick={() => onEditNote(null, place)}>
      <PlusIcon />
      Add a note
    </LaneAction>
  );
}

/**
 * A delivery, a stop or a note on the board. One let go on it goes in front of it, unless it is
 * not `orderable`: where cards of many lanes mix.
 */
export function EntryCard({
  entry,
  orderable = true,
}: {
  readonly entry: Entry;
  readonly orderable?: boolean;
}) {
  const board = useBoard();
  const place = board.placeOf(entry);
  if (isStop(entry))
    return (
      <DragCard
        entry={entry}
        data={{ "data-board-stop": entry.stopId }}
        label={`${TRIP_PICKUP_KIND_LABELS[entry.kind]}: ${stopTitle(entry)}`}
        fixed={stopLocked(entry)}
        // On a trip stops keep the trip's order of stops, changed on the trips board.
        orderable={orderable && !(place.lane === "day" && place.tripNo !== null)}
        body={<StopBody stop={entry} className="hover:border-info transition-[border-color]" />}
      >
        <StopMenu
          stop={entry}
          canEdit={board.canEdit}
          onEdit={board.onEditStop}
          onMove={board.onMove}
        />
      </DragCard>
    );
  if (isNote(entry))
    return (
      <DragCard
        entry={entry}
        data={{ "data-delivery-note": entry.noteId, "data-note-colour": entry.colour }}
        label={`Note: ${entry.body}`}
        orderable={orderable}
        body={<NoteBody note={entry} />}
      >
        {board.canEdit && <NoteMenu note={entry} place={place} />}
      </DragCard>
    );
  return (
    <DragCard
      entry={entry}
      data={{ "data-delivery-card": entryKey(entry) }}
      label={`${entry.rush ? "Rush: " : ""}Order ${orderText(entry)} for ${entry.customerName}, due ${formatDate(entry.dueOn)}`}
      fixed={locked(entry)}
      orderable={orderable && !locked(entry)}
      body={
        <CardBody
          card={entry}
          className="hover:border-foreground/25 rounded-b-none transition-[border-color]"
        />
      }
    >
      <CardFooter card={entry} />
      <CardMenu card={entry} />
    </DragCard>
  );
}

function DragCard({
  entry,
  data,
  label,
  fixed = false,
  orderable,
  body,
  children,
}: {
  readonly entry: Entry;
  readonly data: Readonly<Record<`data-${string}`, string | number>>;
  readonly label: string;
  readonly fixed?: boolean;
  readonly orderable: boolean;
  readonly body: ReactNode;
  readonly children: ReactNode;
}) {
  const { canEdit, placeOf } = useBoard();
  const key = entryKey(entry);
  const drag = useDraggable({
    id: `drag:${key}`,
    data: { entry } satisfies DragData,
    disabled: !canEdit || fixed,
  });
  const before = useDroppable({
    id: `before:${key}`,
    data: {
      place: placeOf(entry),
      name: `the place of ${isNote(entry) ? "a note" : entryName(entry)}`,
      before: entry,
    } satisfies DropData,
    disabled: !canEdit || !orderable,
  });
  return (
    <div className="group/card relative" {...data}>
      {/* The target reaches up over the gap above, so a card let go between two goes there. */}
      <span
        ref={before.setNodeRef}
        aria-hidden
        className="pointer-events-none absolute inset-x-0 -top-2 bottom-0"
      />
      {before.isOver && !drag.isDragging && (
        <span aria-hidden className="bg-brand absolute inset-x-1 -top-[5px] h-[3px] rounded-full" />
      )}
      <button
        type="button"
        ref={drag.setNodeRef}
        {...drag.listeners}
        {...drag.attributes}
        aria-label={label}
        className={cn(
          "focus-visible:ring-ring/50 block w-full rounded-lg text-left outline-none focus-visible:ring-[3px]",
          canEdit && !fixed && grabCard,
          drag.isDragging && "opacity-35",
        )}
      >
        {body}
      </button>
      {children}
    </div>
  );
}

/**
 * Under a card, in two rows so they fit a lane's width; one with nothing in it (staff who may
 * only look) takes no room.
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
const BOARD_FLAGS: Partial<Record<DeliveryCard["board"] & string, string>> = {
  to_order: "Board to order",
  ordered: "Board on order",
  late: "Board late",
};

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
    card.late && !overdue && "Late",
    !card.covered && "Stock short",
    card.board && BOARD_FLAGS[card.board],
  ].filter(Boolean);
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
        {board.canEdit && <MoveItem entry={card} disabled={locked(card)} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MoveItem({
  entry,
  disabled = false,
}: {
  readonly entry: Entry;
  readonly disabled?: boolean;
}) {
  const { onMove } = useBoard();
  return (
    <DropdownMenuItem disabled={disabled} onSelect={() => onMove(entry)}>
      <MoveIcon />
      Move to…
    </DropdownMenuItem>
  );
}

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

function NoteMenu({ note, place }: { readonly note: DeliveryNote; readonly place: Place }) {
  const board = useBoard();
  return (
    <DropdownMenu>
      <MenuButton label="Actions: note" />
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onSelect={() => board.onEditNote(note, place)}>
          <PencilIcon />
          Edit…
        </DropdownMenuItem>
        <MoveItem entry={note} />
        <DropdownMenuSeparator />
        <MenuHeading>Colour</MenuHeading>
        <DropdownMenuRadioGroup
          value={note.colour}
          onValueChange={(v) => board.onColourNote(note, v as DeliveryNoteColour)}
        >
          {NOTE_COLOURS.map((c) => (
            <DropdownMenuRadioItem key={c} value={c}>
              <span aria-hidden className={cn("size-3 rounded-sm border", NOTE_CLASSES[c].body)} />
              {DELIVERY_NOTE_COLOURS[c]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DeleteItem onSelect={() => board.onDeleteNote(note)}>Delete</DeleteItem>
      </DropdownMenuContent>
    </DropdownMenu>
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

/** Where something goes: a holding lane or a day, and on a day which trip, if any. */
function MoveForm({
  request: { entry, place, askTrip },
  onCancel,
  onConfirm,
}: {
  readonly request: MoveRequest;
  readonly onCancel: () => void;
  readonly onConfirm: (place: Place, newTruck?: string) => void;
}) {
  const board = useBoard();
  const [lane, setLane] = useState<DeliveryLane>(place.lane);
  const [date, setDate] = useState<string>(
    place.lane === "day" && board.days.includes(place.date) ? place.date : board.days[0]!,
  );
  const [trip, setTrip] = useState(tripValue(place) || NO_TRIP);
  const [truck, setTruck] = useState("");
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(false)), () => []);
  const note = isNote(entry);
  const lanes = (["unscheduled", "hold", "pickup", "day"] as const).slice(note ? 1 : 0);
  const ready = lane !== "day" || trip !== NEW_TRIP || truck !== "";
  const choices = openTrips(board, date).flatMap(
    (t): ReadonlyArray<readonly [id: string, place: Place, label: string]> =>
      isOurs(t)
        ? [[`trip-${t.tripNo}`, tripPlace(t), `${tripText(t)} · ${t.spotsUsed}/${t.spots} spaces`]]
        : // A stop goes on our trucks only.
          isStop(entry)
          ? []
          : [[`courier-${t.courierTripId}`, tripPlace(t), tripText(t)]],
  );
  return (
    <form
      onSubmit={submits(() => {
        if (!ready) return;
        if (lane !== "day") onConfirm({ lane });
        else onConfirm(placeOn(date, trip), trip === NEW_TRIP ? truck : undefined);
      })}
      className="flex flex-col gap-4"
    >
      <DialogHead
        title={
          askTrip
            ? `Which trip on ${dayText(date)}?`
            : `Move ${isStop(entry) ? "stop" : note ? "note" : `order ${orderText(entry)}`}`
        }
      >
        {isStop(entry)
          ? `${stopTitle(entry)}. On a trip it goes after the trip's last stop; reorder it on the trip's page.`
          : note
            ? "Put the note in another lane, on another day, or on one of the day's trips."
            : `${entry.customerName} · ${entry.partNo} · due ${formatDate(entry.dueOn)}. A trip takes the whole order line.`}
      </DialogHead>
      {!askTrip && (
        <Labelled tight id="delivery-move-lane" label="Lane">
          <Choice
            value={lane}
            onChange={setLane}
            options={lanes.map((l) => [l, l === "day" ? "A day" : LANE_TITLES[l]])}
            id="delivery-move-lane"
            className="w-full"
          />
        </Labelled>
      )}
      {lane === "day" && !askTrip && (
        <Labelled tight id="delivery-move-day" label="Day">
          <Choice
            value={date}
            onChange={(v) => {
              setDate(v);
              setTrip(NO_TRIP);
            }}
            options={board.days.map((d) => [d, dayText(d)])}
            id="delivery-move-day"
            className="w-full"
          />
        </Labelled>
      )}
      {lane === "day" && (
        <fieldset className="grid gap-2">
          <legend className="mb-1.5 text-sm font-medium">Trip</legend>
          <RadioGroup value={trip} onValueChange={setTrip} aria-label="Trip">
            {choices.map(([id, at, label]) => (
              <RadioRow key={id} id={`delivery-${id}`} value={tripValue(at)} label={label} />
            ))}
            <RadioRow id="delivery-trip-none" value={NO_TRIP} label="No trip yet" />
            {!note && <RadioRow id="delivery-trip-new" value={NEW_TRIP} label="A new trip" />}
          </RadioGroup>
          {trip === NEW_TRIP && (
            <Choice
              value={truck}
              onChange={setTruck}
              options={trucks.map((t) => [t.code, t.name])}
              placeholder="Pick a truck"
              aria-label="Truck for the new trip"
              className="w-full"
            />
          )}
        </fieldset>
      )}
      <DialogButtons onCancel={onCancel} save="Move" disabled={!ready} />
    </form>
  );
}

function NoteForm({
  request,
  where,
  onDone,
}: {
  readonly request: NoteRequest;
  readonly where: string;
  readonly onDone: () => void;
}) {
  const { note } = request;
  const save = useSave(saveDeliveryNoteMutation, KEYS, toastRefusal);
  const [body, setBody] = useState(note?.body ?? "");
  const [colour, setColour] = useState<DeliveryNoteColour>(note?.colour ?? "yellow");
  const trimmed = body.trim();
  return (
    <form
      onSubmit={submits(async () => {
        if (trimmed && (await save.run(notePayload(request, trimmed, colour)))) onDone();
      })}
      className="flex flex-col gap-4"
    >
      <DialogHead title={note ? "Edit note" : `Note on ${where}`}>
        A short note on the board, such as who picks up and when.
      </DialogHead>
      <Labelled tight id="delivery-note-body" label="Note">
        <Textarea
          id="delivery-note-body"
          value={body}
          maxLength={DELIVERY_NOTE_MAX}
          rows={3}
          autoFocus
          onChange={(e) => setBody(e.target.value)}
        />
      </Labelled>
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
      <DialogButtons onCancel={onDone} save="Save note" disabled={!trimmed || save.busy} />
    </form>
  );
}

/** Names a courier trip's carrier; empty for none. */
function CourierForm({
  trip,
  onDone,
}: {
  readonly trip: CourierTrip;
  readonly onDone: () => void;
}) {
  const save = useSave(saveCourierTripMutation, KEYS, toastRefusal);
  const [carrier, setCarrier] = useState(trip.carrier);
  return (
    <form
      onSubmit={submits(async () => {
        const { courierTripId } = trip;
        if (await save.run({ courierTripId, carrier: carrier.trim() })) onDone();
      })}
      className="flex flex-col gap-4"
    >
      <DialogHead title={`${dayTripName(trip)} on ${dayText(trip.tripDate)}`}>
        Who carries it. Leave it empty if nobody is booked yet.
      </DialogHead>
      <Labelled tight id="delivery-courier-carrier" label="Carrier">
        <Input
          id="delivery-courier-carrier"
          value={carrier}
          maxLength={COURIER_CARRIER_MAX}
          autoFocus
          onChange={(e) => setCarrier(e.target.value)}
        />
      </Labelled>
      <DialogButtons onCancel={onDone} save="Save" disabled={save.busy} />
    </form>
  );
}
