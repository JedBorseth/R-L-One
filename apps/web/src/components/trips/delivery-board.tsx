import {
  type Announcements,
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDndContext,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type BoardStop,
  DELIVERY_LABEL_LABELS,
  DELIVERY_NOTE_MAX,
  type DeliveryBoard,
  type DeliveryBoardTrip,
  type DeliveryCard,
  type DeliveryLabel,
  type DeliveryLane,
  type DeliveryNote,
  type DeliveryNoteLane,
  type IsoDate,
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
  PencilIcon,
  PlusIcon,
  StickyNoteIcon,
  Trash2Icon,
  TruckIcon,
} from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import { toast } from "sonner";
import { planningKeyboardCoordinates, shownRects } from "@/components/planning/dnd";
import {
  AddStopButton,
  PoPickupDialog,
  type PoPickupRequest,
  QuickStopDialog,
  type QuickStopRequest,
  StopBody,
  StopCard,
  type StopDrag,
  stopTitle,
} from "@/components/trips/board-stops";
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
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import { cn } from "@/lib/utils";
import { trucksAtom } from "@/rpc/transport";
import {
  createTripMutation,
  deleteDeliveryNoteMutation,
  moveBoardStopMutation,
  moveDeliveryCardMutation,
  saveDeliveryNoteMutation,
  setDeliveryCardLabelsMutation,
  tripsKey,
} from "@/rpc/trips";

/**
 * The delivery board (Trello card 62; docs/transport.md, "Delivery board"): the delivery
 * schedule as lanes, as the shop planned deliveries on its Trello board. Unscheduled, Hold and
 * Customer pick-up / courier on the left, then a lane per weekday of this week and next, each
 * with its trips. Cards drag between lanes; a drop on a day with trips asks which one.
 */

/** Where a card or note goes. `tripNo` null on a day: on the day, no trip yet. */
export type Place =
  | { readonly lane: "unscheduled" | "hold" | "pickup" }
  | { readonly lane: "day"; readonly date: string; readonly tripNo: number | null };

type DragData =
  | { readonly kind: "card"; readonly card: DeliveryCard }
  | { readonly kind: "note"; readonly note: DeliveryNote }
  | StopDrag;

type DropData =
  /** A holding lane. */
  | { readonly kind: "lane"; readonly lane: "unscheduled" | "hold" | "pickup" }
  /** A day lane: on a day with trips, which one is asked. */
  | { readonly kind: "day"; readonly date: string }
  /** A day's "no trip yet" part. */
  | { readonly kind: "day-free"; readonly date: string }
  /** One of a day's trips. */
  | { readonly kind: "trip"; readonly date: string; readonly tripNo: number };

const HOLDING: ReadonlyArray<{ lane: "unscheduled" | "hold" | "pickup"; title: string }> = [
  { lane: "unscheduled", title: "Unscheduled" },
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

export const orderText = (c: DeliveryCard) =>
  `${c.orderNo}/${c.lineNo}${c.callOffSeq === null ? "" : ` #${c.callOffSeq}`}`;

/** A trip that has left can't take or give up lines. */
const locked = (c: DeliveryCard) => c.tripNo !== null && c.tripStatus !== "planned";

/** The place a card shows in on this board. */
const placeOf = (c: DeliveryCard, days: ReadonlySet<string>): Place => {
  if (c.lane === "day" && c.plannedOn !== null && days.has(c.plannedOn))
    return { lane: "day", date: c.plannedOn, tripNo: c.tripNo };
  if (c.lane === "hold" || c.lane === "pickup") return { lane: c.lane };
  return { lane: "unscheduled" };
};

const samePlace = (a: Place, b: Place) =>
  a.lane === b.lane &&
  (a.lane !== "day" || (b.lane === "day" && a.date === b.date && a.tripNo === b.tripNo));

const describePlace = (place: Place, trips: ReadonlyArray<DeliveryBoardTrip>) => {
  if (place.lane !== "day") return LANE_TITLES[place.lane];
  const trip = trips.find((t) => t.tripNo === place.tripNo);
  return `${dayText(place.date)}${trip ? `, ${tripLabel(trip.tripNo)}` : ""}`;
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
      return `${dayText(data.date)}, ${tripLabel(data.tripNo)}`;
    default:
      return "nothing";
  }
};

const accepts = (drag: DragData | undefined, drop: DropData | undefined) =>
  drag?.kind === "card" ||
  drag?.kind === "stop" ||
  (drag?.kind === "note" &&
    drop !== undefined &&
    !(drop.kind === "lane" && drop.lane === "unscheduled"));

const rank = (drop: DropData | undefined) => (drop?.kind === "day" ? 1 : 0);

/**
 * What is under the pointer (the dragged card's box for the keyboard), among targets that show
 * on screen; a day's trip before the day itself.
 */
const boardCollisions: CollisionDetection = (args) => {
  const drag = args.active.data.current as DragData | undefined;
  const accepted = args.droppableContainers.filter((c) =>
    accepts(drag, c.data.current as DropData | undefined),
  );
  const droppableRects = shownRects(args.droppableRects, accepted);
  const droppableContainers = accepted.filter((c) => droppableRects.has(c.id));
  const scoped = { ...args, droppableContainers, droppableRects };
  const hits = args.pointerCoordinates ? pointerWithin(scoped) : [];
  const found = hits.length > 0 ? hits : rectIntersection(scoped);
  const dataOf = (id: string | number) =>
    droppableContainers.find((c) => c.id === id)?.data.current as DropData | undefined;
  return [...found].sort((a, b) => rank(dataOf(a.id)) - rank(dataOf(b.id)));
};

interface BoardContextValue {
  readonly today: string;
  readonly days: ReadonlyArray<string>;
  readonly trips: ReadonlyArray<DeliveryBoardTrip>;
  readonly canEdit: boolean;
  readonly onMoveCard: (card: DeliveryCard) => void;
  readonly onLabels: (card: DeliveryCard, labels: ReadonlyArray<DeliveryLabel>) => void;
  readonly onEditNote: (
    note: DeliveryNote | null,
    lane: DeliveryNoteLane,
    date: string | null,
  ) => void;
  readonly onMoveNote: (note: DeliveryNote) => void;
  readonly onDeleteNote: (note: DeliveryNote) => void;
  /** Stops that are not deliveries, by where they show (`laneKey`). */
  readonly stopsAt: (key: string) => ReadonlyArray<BoardStop>;
  readonly onAddStop: (place: Place, po: boolean) => void;
  readonly onEditStop: (stop: BoardStop) => void;
  readonly onMoveStop: (stop: BoardStop) => void;
}

const BoardContext = createContext<BoardContextValue | null>(null);
const useBoard = () => {
  const value = useContext(BoardContext);
  if (!value) throw new Error("useBoard outside the delivery board");
  return value;
};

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
  readonly lane: DeliveryNoteLane;
  readonly date: string | null;
}

export function DeliveryBoardView({
  board,
  today,
}: {
  readonly board: DeliveryBoard;
  readonly today: string;
}) {
  const canEdit = useAccess().canCall("moveDeliveryCard");
  const move = useAtomSet(moveDeliveryCardMutation, { mode: "promiseExit" });
  const setLabels = useAtomSet(setDeliveryCardLabelsMutation, { mode: "promiseExit" });
  const saveNote = useAtomSet(saveDeliveryNoteMutation, { mode: "promiseExit" });
  const deleteNote = useAtomSet(deleteDeliveryNoteMutation, { mode: "promiseExit" });
  const createTrip = useAtomSet(createTripMutation, { mode: "promiseExit" });
  const moveStopRpc = useAtomSet(moveBoardStopMutation, { mode: "promiseExit" });
  const [stopAsked, setStopAsked] = useState<QuickStopRequest | null>(null);
  const [poAsked, setPoAsked] = useState<PoPickupRequest | null>(null);
  const [dragged, setDragged] = useState<DragData | null>(null);
  const [asked, setAsked] = useState<MoveRequest | null>(null);
  const [noteAsked, setNoteAsked] = useState<NoteRequest | null>(null);
  /** Where cards were just put, shown until the board catches up. */
  const [pending, setPending] = useState<{
    readonly board: DeliveryBoard;
    readonly places: ReadonlyMap<string, Place>;
  }>({ board, places: new Map() });
  const pendingPlaces = pending.board === board ? pending.places : new Map<string, Place>();

  const days = board.days;
  const daySet = useMemo(() => new Set<string>(days), [days]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: planningKeyboardCoordinates }),
  );

  const shownPlace = (c: DeliveryCard) => pendingPlaces.get(cardKey(c)) ?? placeOf(c, daySet);
  const plannedTrips = (date: string) =>
    board.trips.filter((t) => t.tripDate === date && t.status === "planned");

  const moveCard = async (card: DeliveryCard, place: Place, newTruck?: string) => {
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
    }
    if (samePlace(target, placeOf(card, daySet))) return;
    const key = cardKey(card);
    setPending((p) => ({
      board,
      places: new Map<string, Place>(p.board === board ? p.places : []).set(key, target),
    }));
    const exit = await move({
      payload: {
        salesOrderLineId: card.salesOrderLineId,
        callOffSeq: card.callOffSeq,
        lane: target.lane,
        ...(target.lane === "day" ? { date: target.date as IsoDate, tripNo: target.tripNo } : {}),
      },
      reactivityKeys: [tripsKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(`Order ${orderText(card)} to ${describePlace(target, board.trips)}`);
    } else {
      setPending((p) => {
        const places = new Map<string, Place>(p.places);
        places.delete(key);
        return { ...p, places };
      });
      toast.error(describeExit(exit) ?? "Could not move it");
    }
  };

  const moveNote = async (note: DeliveryNote, place: Place) => {
    if (place.lane === "unscheduled") return;
    const date = place.lane === "day" ? place.date : null;
    if (note.lane === place.lane && note.noteDate === date) return;
    const exit = await saveNote({
      payload: {
        noteId: note.noteId,
        lane: place.lane,
        ...(date ? { date: date as IsoDate } : {}),
        body: note.body,
      },
      reactivityKeys: [tripsKey],
    });
    if (!Exit.isSuccess(exit)) toast.error(describeExit(exit) ?? "Could not move the note");
  };

  /** Where a stop shows on this board. */
  const stopPlace = (s: BoardStop): Place =>
    s.lane === "day" && s.plannedOn !== null && daySet.has(s.plannedOn)
      ? { lane: "day", date: s.plannedOn, tripNo: s.tripNo }
      : s.lane === "hold" || s.lane === "pickup"
        ? { lane: s.lane }
        : { lane: "unscheduled" };

  const moveStop = async (stop: BoardStop, place: Place, newTruck?: string) => {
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
    }
    if (samePlace(target, stopPlace(stop))) return;
    const exit = await moveStopRpc({
      payload: {
        stopId: stop.stopId,
        lane: target.lane,
        ...(target.lane === "day" ? { date: target.date as IsoDate, tripNo: target.tripNo } : {}),
      },
      reactivityKeys: [tripsKey],
    });
    if (Exit.isSuccess(exit)) toast.success(`Stop to ${describePlace(target, board.trips)}`);
    else toast.error(describeExit(exit) ?? "Could not move the stop");
  };

  const onDragEnd = (event: DragEndEvent) => {
    setDragged(null);
    const drag = event.active.data.current as DragData | undefined;
    const drop = event.over?.data.current as DropData | undefined;
    if (!drag || !drop) return;
    const place: Place =
      drop.kind === "lane"
        ? { lane: drop.lane }
        : { lane: "day", date: drop.date, tripNo: drop.kind === "trip" ? drop.tripNo : null };
    if (drag.kind === "note") {
      void moveNote(drag.note, place);
      return;
    }
    if (drag.kind === "stop") {
      const stop = drag.stop;
      if (drop.kind === "trip") {
        const trip = board.trips.find((t) => t.tripNo === drop.tripNo);
        if (trip && trip.status !== "planned") {
          toast.error(`${tripLabel(trip.tripNo)} has left: put it back to planned to add to it`);
          return;
        }
      }
      if (drop.kind === "day") {
        const current = stopPlace(stop);
        if (current.lane === "day" && current.date === drop.date) return;
        if (plannedTrips(drop.date).length > 0) {
          setAsked({ stop, place, askTrip: true });
          return;
        }
      }
      void moveStop(stop, place);
      return;
    }
    const card = drag.card;
    if (drop.kind === "trip") {
      const trip = board.trips.find((t) => t.tripNo === drop.tripNo);
      if (trip && trip.status !== "planned") {
        toast.error(`${tripLabel(trip.tripNo)} has left: put it back to planned to add to it`);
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
    void moveCard(card, place);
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

  const context: BoardContextValue = {
    today,
    days,
    trips: board.trips,
    canEdit,
    onMoveCard: (card) => setAsked({ card, place: shownPlace(card), askTrip: false }),
    onLabels: (card, labels) =>
      void setLabels({
        payload: {
          salesOrderLineId: card.salesOrderLineId,
          callOffSeq: card.callOffSeq,
          labels,
        },
        reactivityKeys: [tripsKey],
      }).then((exit) => {
        if (!Exit.isSuccess(exit)) toast.error(describeExit(exit) ?? "Could not label it");
      }),
    onEditNote: (note, lane, date) => setNoteAsked({ note, lane, date }),
    onMoveNote: (note) =>
      setAsked({
        note,
        place:
          note.lane === "day"
            ? { lane: "day", date: note.noteDate ?? days[0]!, tripNo: null }
            : { lane: note.lane },
        askTrip: false,
      }),
    onDeleteNote: (note) =>
      void deleteNote({ payload: { noteId: note.noteId }, reactivityKeys: [tripsKey] }).then(
        (exit) => {
          if (Exit.isSuccess(exit)) toast.success("Note deleted");
          else toast.error(describeExit(exit) ?? "Could not delete the note");
        },
      ),
    stopsAt: (key) => stopsByLane.get(key) ?? [],
    onAddStop: (place, po) => {
      const where = describePlace(place, board.trips);
      if (po) setPoAsked({ place, where });
      else setStopAsked({ stop: null, place, where });
    },
    onEditStop: (stop) =>
      setStopAsked({
        stop,
        place: stopPlace(stop),
        where: describePlace(stopPlace(stop), board.trips),
      }),
    onMoveStop: (stop) => setAsked({ stop, place: stopPlace(stop), askTrip: false }),
  };

  // Each card in its lane; a day's cards by trip.
  const byLane = new Map<string, Array<DeliveryCard>>();
  for (const card of board.cards) {
    const place = shownPlace(card);
    const key =
      place.lane === "day"
        ? `day:${place.date}:${place.tripNo !== null && board.trips.some((t) => t.tripNo === place.tripNo) ? place.tripNo : "free"}`
        : place.lane;
    const list = byLane.get(key) ?? [];
    list.push(card);
    byLane.set(key, list);
  }
  const cardsIn = (key: string) => byLane.get(key) ?? [];
  // Stops the same way: a trip's in its order of stops.
  const stopsByLane = new Map<string, Array<BoardStop>>();
  for (const stop of board.stops) {
    const place = stopPlace(stop);
    const key =
      place.lane === "day"
        ? `day:${place.date}:${place.tripNo !== null && board.trips.some((t) => t.tripNo === place.tripNo) ? place.tripNo : "free"}`
        : place.lane;
    const list = stopsByLane.get(key) ?? [];
    list.push(stop);
    stopsByLane.set(key, list);
  }
  const notesIn = (lane: DeliveryNoteLane, date: string | null) =>
    board.notes.filter((n) => n.lane === lane && n.noteDate === date);

  return (
    <BoardContext.Provider value={context}>
      <DndContext
        sensors={sensors}
        collisionDetection={boardCollisions}
        onDragStart={({ active }) => setDragged(active.data.current as DragData)}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragged(null)}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        autoScroll={{ threshold: { x: 0.04, y: 0.1 } }}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              "To pick up a card, press space or enter. Use the arrow keys to move it between lanes, then press space or enter to drop it, or escape to cancel.",
          },
        }}
      >
        <section aria-label="Delivery board">
          {/* The lanes run on past the screen, like the planning board's. */}
          <div data-scroll-x="delivery-board" className="-mx-5 overflow-x-auto px-5 pb-2">
            <div className="flex min-w-max items-start gap-3">
              {HOLDING.map((h) => (
                <HoldingLane
                  key={h.lane}
                  lane={h.lane}
                  title={h.title}
                  cards={cardsIn(h.lane)}
                  notes={h.lane === "unscheduled" ? [] : notesIn(h.lane, null)}
                />
              ))}
              {days.map((date) => (
                <DayLane
                  key={date}
                  date={date}
                  trips={board.trips.filter((t) => t.tripDate === date)}
                  free={cardsIn(`day:${date}:free`)}
                  cardsOn={(tripNo) => cardsIn(`day:${date}:${tripNo}`)}
                  notes={notesIn("day", date)}
                />
              ))}
            </div>
          </div>
        </section>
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
        onCancel={() => setNoteAsked(null)}
        onSave={async (body) => {
          const request = noteAsked;
          if (!request) return;
          const exit = await saveNote({
            payload: {
              ...(request.note ? { noteId: request.note.noteId } : {}),
              lane: request.lane,
              ...(request.date ? { date: request.date as IsoDate } : {}),
              body,
            },
            reactivityKeys: [tripsKey],
          });
          if (Exit.isSuccess(exit)) setNoteAsked(null);
          else toast.error(describeExit(exit) ?? "Could not save the note");
        }}
      />
    </BoardContext.Provider>
  );
}

/** Highlights a drop target while something it takes is held over it. */
function useTarget(id: string, data: DropData) {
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
      <div className="flex min-h-16 flex-1 flex-col gap-2 px-2 pb-2">{children}</div>
    </section>
  );
}

const palletsOf = (cards: ReadonlyArray<DeliveryCard>) => cards.reduce((n, c) => n + c.pallets, 0);

function LaneCount({ cards }: { readonly cards: ReadonlyArray<DeliveryCard> }) {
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
  notes,
}: {
  readonly lane: "unscheduled" | "hold" | "pickup";
  readonly title: string;
  readonly cards: ReadonlyArray<DeliveryCard>;
  readonly notes: ReadonlyArray<DeliveryNote>;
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
      {notes.map((n) => (
        <NoteCard key={n.noteId} note={n} />
      ))}
      {cards.length === 0 && notes.length === 0 && board.stopsAt(lane).length === 0 && (
        <span className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-center text-xs">
          {lane === "unscheduled" ? "Nothing waiting." : "Nothing here. Drop a delivery here."}
        </span>
      )}
      {cards.map((c) => (
        <DeliveryCardView key={cardKey(c)} card={c} />
      ))}
      <StopsAt laneKey={lane} />
      {board.canEdit && (
        <span className="flex flex-wrap">
          {lane !== "unscheduled" && <AddNoteButton lane={lane} date={null} />}
          <AddStopAt place={{ lane }} />
        </span>
      )}
    </LaneShell>
  );
}

function DayLane({
  date,
  trips,
  free,
  cardsOn,
  notes,
}: {
  readonly date: string;
  readonly trips: ReadonlyArray<DeliveryBoardTrip>;
  readonly free: ReadonlyArray<DeliveryCard>;
  readonly cardsOn: (tripNo: number) => ReadonlyArray<DeliveryCard>;
  readonly notes: ReadonlyArray<DeliveryNote>;
}) {
  const board = useBoard();
  const { drop, highlight } = useTarget(`day:${date}`, { kind: "day", date });
  const all = [...free, ...trips.flatMap((t) => cardsOn(t.tripNo))];
  const isToday = date === board.today;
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
      header={<LaneCount cards={all} />}
    >
      {notes.map((n) => (
        <NoteCard key={n.noteId} note={n} />
      ))}
      {trips.length > 0 ? (
        <>
          {trips.map((t) => (
            <TripSection key={t.tripNo} trip={t} cards={cardsOn(t.tripNo)} />
          ))}
          <FreeSection date={date} cards={free} />
        </>
      ) : (
        <>
          {free.length === 0 &&
            notes.length === 0 &&
            board.stopsAt(`day:${date}:free`).length === 0 && (
              <span className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-center text-xs">
                Nothing planned. Drop a delivery here.
              </span>
            )}
          {free.map((c) => (
            <DeliveryCardView key={cardKey(c)} card={c} />
          ))}
          <StopsAt laneKey={`day:${date}:free`} />
        </>
      )}
      {board.canEdit && (
        <span className="flex flex-wrap">
          <AddNoteButton lane="day" date={date} />
          <AddStopAt place={{ lane: "day", date, tripNo: null }} />
        </span>
      )}
    </LaneShell>
  );
}

function TripSection({
  trip,
  cards,
}: {
  readonly trip: DeliveryBoardTrip;
  readonly cards: ReadonlyArray<DeliveryCard>;
}) {
  const board = useBoard();
  const { drop, highlight } = useTarget(`trip:${trip.tripNo}`, {
    kind: "trip",
    date: trip.tripDate,
    tripNo: trip.tripNo,
  });
  const over = trip.spotsUsed > trip.spots;
  return (
    <fieldset
      ref={drop.setNodeRef}
      aria-label={`Trip ${tripLabel(trip.tripNo)}`}
      data-trip={trip.tripNo}
      className={cn(
        "bg-background/60 flex min-w-0 flex-col gap-1.5 rounded-lg border p-1.5 transition-colors",
        highlight && "ring-brand/50 bg-brand-soft/50 ring-2",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-1.5 px-1 text-[11px]">
        <TruckIcon className="text-muted-foreground size-3.5" aria-hidden />
        <Link
          to="/trips"
          search={{ date: trip.tripDate, trip: trip.tripNo }}
          className="font-mono font-semibold hover:underline"
        >
          {tripLabel(trip.tripNo)}
        </Link>
        <span className="truncate">{trip.truckName}</span>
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
      </div>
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
      {cards.length === 0 && board.stopsAt(`day:${trip.tripDate}:${trip.tripNo}`).length === 0 && (
        <span className="text-muted-foreground px-1 py-1 text-[11px]">No order lines on it.</span>
      )}
      {cards.map((c) => (
        <DeliveryCardView key={cardKey(c)} card={c} />
      ))}
      <StopsAt laneKey={`day:${trip.tripDate}:${trip.tripNo}`} />
      {board.canEdit && trip.status === "planned" && (
        <AddStopAt place={{ lane: "day", date: trip.tripDate, tripNo: trip.tripNo }} />
      )}
    </fieldset>
  );
}

/** The stops that are not deliveries shown at `laneKey`, as the board placed them. */
function StopsAt({ laneKey }: { readonly laneKey: string }) {
  const board = useBoard();
  return (
    <>
      {board.stopsAt(laneKey).map((s) => (
        <StopCard
          key={s.stopId}
          stop={s}
          canEdit={board.canEdit}
          onEdit={board.onEditStop}
          onMove={board.onMoveStop}
        />
      ))}
    </>
  );
}

function AddStopAt({ place }: { readonly place: Place }) {
  const board = useBoard();
  return (
    <AddStopButton
      where={describePlace(place, board.trips)}
      onQuick={() => board.onAddStop(place, false)}
      onPo={() => board.onAddStop(place, true)}
    />
  );
}

/** A day's deliveries on no trip yet, under its trips. */
function FreeSection({
  date,
  cards,
}: {
  readonly date: string;
  readonly cards: ReadonlyArray<DeliveryCard>;
}) {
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
      {cards.map((c) => (
        <DeliveryCardView key={cardKey(c)} card={c} />
      ))}
      <StopsAt laneKey={`day:${date}:free`} />
    </fieldset>
  );
}

function DeliveryCardView({ card }: { readonly card: DeliveryCard }) {
  const board = useBoard();
  const fixed = locked(card);
  const drag = useDraggable({
    id: `card:${cardKey(card)}`,
    data: { kind: "card", card } satisfies DragData,
    disabled: !board.canEdit || fixed,
  });
  return (
    <div className="group/card relative" data-delivery-card={cardKey(card)}>
      <button
        type="button"
        ref={drag.setNodeRef}
        {...drag.listeners}
        {...drag.attributes}
        aria-label={`Order ${orderText(card)} for ${card.customerName}, due ${formatDate(card.dueOn)}`}
        className={cn(
          "focus-visible:ring-ring/50 block w-full rounded-lg text-left outline-none focus-visible:ring-[3px]",
          board.canEdit && !fixed && "cursor-grab touch-none active:cursor-grabbing",
          drag.isDragging && "opacity-35",
        )}
      >
        <CardBody card={card} className="hover:border-foreground/25 transition-[border-color]" />
      </button>
      <CardMenu card={card} />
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
  const { today, days } = useBoard();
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
      {(card.labels.length > 0 || method) && (
        <span className="mb-1 flex flex-wrap gap-1">
          {card.labels.map((l) => (
            <span
              key={l}
              className={cn(
                "rounded px-1.5 text-[10px] font-semibold tracking-wide uppercase",
                l === "rush" ? "bg-critical text-white" : "bg-info-soft text-info-ink",
              )}
            >
              {DELIVERY_LABEL_LABELS[l]}
            </span>
          ))}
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

function MenuButton({ label }: { readonly label: string }) {
  return (
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        aria-label={label}
        className="bg-card text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 data-[state=open]:opacity-100 absolute top-0.5 right-0.5 inline-flex size-5 items-center justify-center rounded opacity-0 shadow-sm outline-none group-hover/card:opacity-100 focus-visible:opacity-100 focus-visible:ring-[3px]"
      >
        <MoreHorizontalIcon className="size-3.5" />
      </button>
    </DropdownMenuTrigger>
  );
}

function CardMenu({ card }: { readonly card: DeliveryCard }) {
  const board = useBoard();
  const toggle = (label: DeliveryLabel, on: boolean) =>
    board.onLabels(card, on ? [...card.labels, label] : card.labels.filter((l) => l !== label));
  return (
    <DropdownMenu>
      <MenuButton label={`Actions: order ${orderText(card)}`} />
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem asChild>
          <Link to="/orders/$orderNo" params={{ orderNo: String(card.orderNo) }}>
            <ExternalLinkIcon />
            Open order {card.orderNo}
          </Link>
        </DropdownMenuItem>
        {board.canEdit && (
          <>
            <DropdownMenuItem disabled={locked(card)} onSelect={() => board.onMoveCard(card)}>
              <MoveIcon />
              Move to…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-muted-foreground text-xs">Labels</DropdownMenuLabel>
            {(Object.keys(DELIVERY_LABEL_LABELS) as Array<DeliveryLabel>).map((l) => (
              <DropdownMenuCheckboxItem
                key={l}
                checked={card.labels.includes(l)}
                onCheckedChange={(on) => toggle(l, on === true)}
              >
                {DELIVERY_LABEL_LABELS[l]}
              </DropdownMenuCheckboxItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NoteCard({ note }: { readonly note: DeliveryNote }) {
  const board = useBoard();
  const drag = useDraggable({
    id: `note:${note.noteId}`,
    data: { kind: "note", note } satisfies DragData,
    disabled: !board.canEdit,
  });
  return (
    <div className="group/card relative" data-delivery-note={note.noteId}>
      <button
        type="button"
        ref={drag.setNodeRef}
        {...drag.listeners}
        {...drag.attributes}
        aria-label={`Note: ${note.body}`}
        className={cn(
          "focus-visible:ring-ring/50 block w-full rounded-lg text-left outline-none focus-visible:ring-[3px]",
          board.canEdit && "cursor-grab touch-none active:cursor-grabbing",
          drag.isDragging && "opacity-35",
        )}
      >
        <NoteBody note={note} />
      </button>
      {board.canEdit && (
        <DropdownMenu>
          <MenuButton label="Actions: note" />
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuItem onSelect={() => board.onEditNote(note, note.lane, note.noteDate)}>
              <PencilIcon />
              Edit…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => board.onMoveNote(note)}>
              <MoveIcon />
              Move to…
            </DropdownMenuItem>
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
  return (
    <span
      className={cn(
        "border-warning/40 bg-warning-soft text-foreground block rounded-lg border px-2.5 py-2 text-[12.5px] leading-snug whitespace-pre-wrap",
        className,
      )}
    >
      <StickyNoteIcon className="text-warning-ink mr-1 inline size-3 align-[-1px]" aria-hidden />
      {note.body}
    </span>
  );
}

function AddNoteButton({
  lane,
  date,
}: {
  readonly lane: DeliveryNoteLane;
  readonly date: string | null;
}) {
  const board = useBoard();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="text-muted-foreground h-7 justify-start px-2 text-xs"
      onClick={() => board.onEditNote(null, lane, date)}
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
  onCancel,
  onConfirm,
}: {
  readonly request: MoveRequest | null;
  readonly days: ReadonlyArray<string>;
  readonly trips: ReadonlyArray<DeliveryBoardTrip>;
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
  onCancel,
  onConfirm,
}: {
  readonly request: MoveRequest;
  readonly days: ReadonlyArray<string>;
  readonly trips: ReadonlyArray<DeliveryBoardTrip>;
  readonly onCancel: () => void;
  readonly onConfirm: (place: Place, newTruck?: string) => void;
}) {
  const { card, stop, place } = request;
  /** A card or a stop goes on a trip; a note on the day. */
  const onTrips = card !== undefined || stop !== undefined;
  const [lane, setLane] = useState<DeliveryLane>(place.lane);
  const [date, setDate] = useState<string>(
    place.lane === "day" && days.includes(place.date) ? place.date : days[0]!,
  );
  const [trip, setTrip] = useState<string>(
    place.lane === "day" && place.tripNo !== null ? String(place.tripNo) : NO_TRIP,
  );
  const [truck, setTruck] = useState<string>("");
  const trucks = AsyncResult.getOrElse(useAtomValue(trucksAtom(false)), () => []);
  const dayTrips = trips.filter((t) => t.tripDate === date && t.status === "planned");
  const lanes: ReadonlyArray<DeliveryLane> = onTrips
    ? ["unscheduled", "hold", "pickup", "day"]
    : ["hold", "pickup", "day"];
  const title = request.askTrip
    ? `Which trip on ${dayText(date)}?`
    : card
      ? `Move order ${orderText(card)}`
      : stop
        ? "Move stop"
        : "Move note";
  const ready = lane !== "day" || !onTrips || trip !== NEW_TRIP || truck !== "";

  const confirm = () => {
    if (lane !== "day") return onConfirm({ lane });
    if (!onTrips) return onConfirm({ lane: "day", date, tripNo: null });
    if (trip === NEW_TRIP) return onConfirm({ lane: "day", date, tripNo: null }, truck);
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
              : "Put the note in another lane or on another day."}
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
      {lane === "day" && onTrips && (
        <fieldset className="grid gap-2">
          <legend className="mb-1.5 text-sm font-medium">Trip</legend>
          <RadioGroup value={trip} onValueChange={setTrip} aria-label="Trip">
            {dayTrips.map((t) => (
              <div key={t.tripNo} className="flex items-center gap-2 text-sm">
                <RadioGroupItem id={`delivery-trip-${t.tripNo}`} value={String(t.tripNo)} />
                <Label htmlFor={`delivery-trip-${t.tripNo}`} className="font-normal">
                  {tripLabel(t.tripNo)} · {t.truckName} · {t.spotsUsed}/{t.spots} spaces
                </Label>
              </div>
            ))}
            <div className="flex items-center gap-2 text-sm">
              <RadioGroupItem id="delivery-trip-none" value={NO_TRIP} />
              <Label htmlFor="delivery-trip-none" className="font-normal">
                No trip yet
              </Label>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <RadioGroupItem id="delivery-trip-new" value={NEW_TRIP} />
              <Label htmlFor="delivery-trip-new" className="font-normal">
                A new trip
              </Label>
            </div>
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
  onCancel,
  onSave,
}: {
  readonly request: NoteRequest | null;
  readonly onCancel: () => void;
  readonly onSave: (body: string) => Promise<void>;
}) {
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-md">
        {request && (
          <NoteForm
            key={request.note?.noteId ?? `${request.lane}|${request.date}`}
            request={request}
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
  onCancel,
  onSave,
}: {
  readonly request: NoteRequest;
  readonly onCancel: () => void;
  readonly onSave: (body: string) => Promise<void>;
}) {
  const [body, setBody] = useState(request.note?.body ?? "");
  const [saving, setSaving] = useState(false);
  const trimmed = body.trim();
  const where =
    request.lane === "day" && request.date ? dayText(request.date) : LANE_TITLES[request.lane];
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!trimmed) return;
        setSaving(true);
        await onSave(trimmed);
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
