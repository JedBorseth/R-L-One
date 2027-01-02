import { describe, expect, it } from "@effect/vitest";
import { type IsoDate, ROLE_DEFINITIONS, ROLES } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { addDays } from "../src/production/Calendar.ts";
import { boardDays, lanePositions, mondayOf } from "../src/transport/DeliveryBoardService.ts";
import { newItem, salesOrder } from "./records.ts";
import { asRoles, type Columns, refusedAs, rpc, suite, update } from "./support.ts";
import { newTrip, newTruck, testWeekday } from "./transport-records.ts";

const board = (weekOf: IsoDate) => rpc.deliveryBoard({ weekOf });
type Board = Effect.Success<ReturnType<typeof board>>;
type Card = Pick<Parameters<typeof rpc.moveDeliveryCard>[0], "salesOrderLineId" | "callOffSeq">;
type Move = Omit<Parameters<typeof rpc.moveDeliveryCard>[0], keyof Card>;

/** An order line for 100 due on a day: how the board names its card, where it is, and a way to move it. */
const delivery = (dueOn: string, customer: Columns = {}) =>
  Effect.gen(function* () {
    const { customerCode, partId } = yield* newItem({ customer });
    const { orderNo, lineId } = yield* salesOrder(customerCode, [{ partId, dueOn }]);
    const key = { salesOrderLineId: lineId, callOffSeq: null };
    const cardOn = ({ cards }: Board) => cards.find((c) => c.salesOrderLineId === lineId);
    return {
      customerCode,
      partId,
      orderNo,
      lineId,
      key,
      item: { kind: "delivery" as const, ...key },
      cardOn,
      card: (weekOf: IsoDate) => Effect.map(board(weekOf), cardOn),
      move: (to: Move) => rpc.moveDeliveryCard({ ...key, ...to }),
    };
  });

type Delivery = Effect.Success<ReturnType<typeof delivery>>;

/** The order lines planned onto a trip, in its order. */
const linesOn = (tripNo: number) =>
  Effect.map(rpc.getTrip({ tripNo }), (trip) => trip.lines.map((l) => l.salesOrderLineId));

describe("delivery board days", () => {
  it("shows this week's and next week's weekdays", () => {
    expect(boardDays("2026-12-23")).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
    ]);
    expect(mondayOf("2026-12-27")).toBe("2026-12-21");
  });

  it("reorders a lane in the places its listed cards hold", () => {
    // Cards with no place yet go past the lane's last.
    expect(lanePositions([null, 1, null], 4)).toEqual([1, 5, 6]);
    // Two sharing a place are pulled apart.
    expect(lanePositions([2, 2, 2], 2)).toEqual([2, 3, 4]);
  });
});
suite("delivery board RPCs", (it) => {
  it.rolledBack("moves a delivery between lanes, days and trips", function* () {
    const monday = testWeekday(1);
    const tuesday = addDays(monday, 1);
    const thursday = addDays(monday, 3);
    const { lineId, key, cardOn, card, move } = yield* delivery(addDays(monday, 2));

    // Due on the Wednesday and planned nowhere: Unscheduled.
    const first = yield* board(monday);
    expect(first.days[0]).toBe(monday);
    expect(first.days).toHaveLength(10);
    expect(cardOn(first)).toMatchObject({
      lane: "unscheduled",
      plannedOn: null,
      tagIds: [],
      appointment: null,
      deliveryWindow: "any",
      bolDraftNo: null,
    });

    // Put on Hold, then on Tuesday with no trip.
    yield* move({ lane: "hold" });
    expect(yield* card(monday)).toMatchObject({ lane: "hold", plannedOn: null });
    yield* move({ lane: "day", date: tuesday });
    expect(yield* card(monday)).toMatchObject({ lane: "day", plannedOn: tuesday, tripNo: null });

    // A trip must be that day's.
    const { tripNo } = yield* newTrip(thursday, yield* newTruck());
    yield* move({ lane: "day", date: tuesday, tripNo }).pipe(refusedAs("ValidationFailed"));

    // Onto Thursday's trip: the line is planned onto it.
    yield* move({ lane: "day", date: thursday, tripNo });
    const onTrip = yield* board(monday);
    expect(cardOn(onTrip)).toMatchObject({ lane: "day", plannedOn: thursday, tripNo });
    expect(onTrip.trips.find((t) => t.tripNo === tripNo)).toMatchObject({
      tripDate: thursday,
      status: "planned",
      truckName: "ZZ Truck",
      spots: 10,
    });
    expect(yield* linesOn(tripNo)).toEqual([lineId]);

    // Out on the road, it stays put. (Set straight in the table: a trip with order lines
    // and no BOLs can't be sent out.)
    yield* update("trips", { tripNo }, { status: "dispatched" });
    yield* move({ lane: "pickup" }).pipe(refusedAs("InvalidState"));
    yield* update("trips", { tripNo }, { status: "planned" });

    // To the pick-up lane: off the trip.
    yield* move({ lane: "pickup" });
    expect(yield* card(monday)).toMatchObject({ lane: "pickup", tripNo: null });
    expect(yield* linesOn(tripNo)).toEqual([]);

    // Tags stay with the card; back in Unscheduled it keeps them.
    const rush = first.tags.find((t) => t.name === "Rush")!;
    yield* rpc.setDeliveryCardTags({ ...key, add: [rush.tagId, rush.tagId], remove: [] });
    yield* move({ lane: "unscheduled" });
    expect(yield* card(monday)).toMatchObject({ lane: "unscheduled", tagIds: [rush.tagId] });

    // Ten weeks earlier the board doesn't list it: it isn't due by then...
    const early = addDays(monday, -70);
    expect(yield* card(early)).toBeUndefined();
    // ...but put on hold it shows whatever the week.
    yield* move({ lane: "hold" });
    expect(yield* card(early)).toMatchObject({ lane: "hold" });

    yield* move({ lane: "unscheduled" }).pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
    yield* rpc
      .moveDeliveryCard({ salesOrderLineId: 2_000_000_000, callOffSeq: null, lane: "hold" })
      .pipe(refusedAs("NotFound"));
  });

  it.rolledBack("adds trips and courier trips to a day and names them as staff do", function* () {
    const monday = testWeekday(1);
    const tuesday = addDays(monday, 1);
    const wednesday = addDays(monday, 2);
    const { cardOn, move } = yield* delivery(tuesday);

    // Two of our trips on Tuesday: Trip 1 leaves first, whatever order they were made in.
    const lorry = yield* newTruck();
    const later = yield* newTrip(tuesday, lorry, [], { departAt: "11:00" });
    const early = yield* newTrip(tuesday, lorry, [], { departAt: "07:00" });
    const onWednesday = yield* newTrip(wednesday, lorry);
    const { trips } = yield* board(monday);
    const dayNos = [early, later, onWednesday].map(
      ({ tripNo }) => trips.find((t) => t.tripNo === tripNo)?.dayNo,
    );
    expect(dayNos).toEqual([1, 2, 1]);

    // Two courier trips on Tuesday: Courier 1 and Courier 2, no truck of ours.
    const first = yield* rpc.saveCourierTrip({ date: tuesday });
    const second = yield* rpc.saveCourierTrip({ date: tuesday, carrier: "ZZ Couriers" });
    expect(first).toMatchObject({ tripDate: tuesday, dayNo: 1, carrier: "" });
    expect(second).toMatchObject({ tripDate: tuesday, dayNo: 2, carrier: "ZZ Couriers" });
    const { courierTripId } = second;
    const renamed = { courierTripId: first.courierTripId, carrier: "ZZ Fast" };
    expect(yield* rpc.saveCourierTrip(renamed)).toMatchObject({ dayNo: 1, carrier: "ZZ Fast" });
    yield* rpc.saveCourierTrip({ carrier: "ZZ" }).pipe(refusedAs("ValidationFailed"));

    // Onto our Trip 1, then onto Courier 2: it comes off our trip.
    const onTuesday = { lane: "day", date: tuesday } as const;
    yield* move({ ...onTuesday, tripNo: early.tripNo });
    expect(yield* linesOn(early.tripNo)).toHaveLength(1);
    yield* move({ ...onTuesday, courierTripId });
    const onCourier = yield* board(monday);
    expect(cardOn(onCourier)).toMatchObject({
      lane: "day",
      plannedOn: tuesday,
      tripNo: null,
      courierTripId,
    });
    expect(onCourier.courierTrips.map((c) => c.courierTripId)).toEqual([
      first.courierTripId,
      courierTripId,
    ]);
    expect(yield* linesOn(early.tripNo)).toEqual([]);

    // A courier trip is its day's; not both kinds of trip at once; only a day has trips.
    yield* move({ lane: "day", date: wednesday, courierTripId }).pipe(
      refusedAs("ValidationFailed"),
    );
    yield* move({ ...onTuesday, tripNo: early.tripNo, courierTripId }).pipe(
      refusedAs("ValidationFailed"),
    );
    yield* move({ lane: "hold", courierTripId }).pipe(refusedAs("ValidationFailed"));
    yield* move({ ...onTuesday, courierTripId: 2_000_000_000 }).pipe(refusedAs("NotFound"));

    // Deleted, its delivery stays on the day with no trip; Courier 1 stays Courier 1.
    yield* rpc.deleteCourierTrip({ courierTripId });
    const after = yield* board(monday);
    expect(cardOn(after)).toMatchObject({ lane: "day", plannedOn: tuesday, courierTripId: null });
    expect(after.courierTrips.map((c) => c.dayNo)).toEqual([1]);
    yield* rpc.deleteCourierTrip({ courierTripId }).pipe(refusedAs("NotFound"));

    yield* rpc
      .saveCourierTrip({ date: tuesday })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
  });

  it.rolledBack("keeps notes on a day and in the holding lanes", function* () {
    const monday = testWeekday(1);
    const friday = addDays(monday, 4);
    const body = "ZZ pickup 10am ish";
    const note = yield* rpc.saveDeliveryNote({ lane: "day", date: friday, body });
    expect(note).toMatchObject({ lane: "day", noteDate: friday, body });
    const { noteId } = note;
    const notesOn = (weekOf: IsoDate) =>
      Effect.map(board(weekOf), ({ notes }) => notes.filter((n) => n.noteId === noteId));
    expect(yield* notesOn(monday)).toHaveLength(1);

    // Edited and moved to Hold: it shows on any week.
    const moved = { noteId, lane: "hold", body: "ZZ waiting on the dock" } as const;
    expect(yield* rpc.saveDeliveryNote(moved)).toMatchObject({ lane: "hold", noteDate: null });
    expect(yield* notesOn(addDays(monday, 70))).toHaveLength(1);

    // A day note needs its day; an empty note is refused by the contract.
    yield* rpc.saveDeliveryNote({ lane: "day", body: "ZZ" }).pipe(refusedAs("ValidationFailed"));

    yield* rpc.deleteDeliveryNote({ noteId });
    yield* rpc.deleteDeliveryNote({ noteId }).pipe(refusedAs("NotFound"));
  });

  it.rolledBack(
    "puts notes among the cards, on trips and in colours (Trello card 81)",
    function* () {
      const monday = testWeekday(1);
      const wednesday = addDays(monday, 2);
      const a = yield* delivery(wednesday);
      const b = yield* delivery(wednesday);

      // In Hold between two cards: the note takes a place in the lane's order.
      for (const card of [a, b]) yield* card.move({ lane: "hold" });
      const note = yield* rpc.saveDeliveryNote({ lane: "hold", body: "ZZ call first" });
      expect(note).toMatchObject({
        colour: "yellow",
        position: null,
        tripNo: null,
        courierTripId: null,
      });
      const { noteId } = note;
      const noteOn = ({ notes }: Board) => notes.find((n) => n.noteId === noteId)!;
      const noteNow = Effect.map(board(monday), noteOn);
      const between = [a.item, { kind: "note" as const, noteId }, b.item];
      yield* rpc.orderDeliveryLane({ lane: "hold", items: between });
      const hold = yield* board(monday);
      expect([a.cardOn(hold), b.cardOn(hold)]).toMatchObject([{ lane: "hold" }, { lane: "hold" }]);
      const placed = noteOn(hold).position!;
      expect(a.cardOn(hold)!.position).toBeLessThan(placed);
      expect(placed).toBeLessThan(b.cardOn(hold)!.position!);

      // Recoloured and reworded where it is: it keeps its place.
      const green = { noteId, lane: "hold", body: "ZZ call first!", colour: "green" } as const;
      expect(yield* rpc.saveDeliveryNote(green)).toMatchObject({
        colour: "green",
        position: placed,
      });

      // Onto a trip between its lines: the lines keep the trip's order.
      const { tripNo } = yield* newTrip(wednesday, yield* newTruck());
      const onTrip = { lane: "day", date: wednesday, tripNo } as const;
      for (const card of [a, b]) yield* card.move(onTrip);
      yield* rpc.moveDeliveryNote({ noteId, ...onTrip, order: between });
      const after = yield* board(monday);
      const moved = noteOn(after);
      expect(moved).toMatchObject({
        lane: "day",
        noteDate: wednesday,
        tripNo,
        courierTripId: null,
        colour: "green",
      });
      expect(a.cardOn(after)!.position!).toBeLessThan(moved.position!);
      expect(moved.position!).toBeLessThan(b.cardOn(after)!.position!);
      expect(yield* linesOn(tripNo)).toEqual([a.lineId, b.lineId]);

      // The trip's Google Maps route calls at its planned lines (Trello card 82).
      expect(after.trips.find((t) => t.tripNo === tripNo)!.route).toHaveLength(2);

      // Moved without an order (the Move dialog): at the top of a courier trip.
      const { courierTripId } = yield* rpc.saveCourierTrip({ date: wednesday });
      yield* rpc.moveDeliveryNote({ noteId, lane: "day", date: wednesday, courierTripId });
      expect(yield* noteNow).toMatchObject({ tripNo: null, courierTripId, position: null });

      // Never in Unscheduled, nor on a trip of another day.
      yield* rpc
        .moveDeliveryNote({ noteId, lane: "unscheduled" })
        .pipe(refusedAs("ValidationFailed"));
      yield* rpc
        .moveDeliveryNote({ noteId, lane: "day", date: monday, tripNo })
        .pipe(refusedAs("ValidationFailed"));

      // A courier trip deleted leaves its notes on the day.
      yield* rpc.deleteCourierTrip({ courierTripId });
      expect(yield* noteNow).toMatchObject({
        lane: "day",
        noteDate: wednesday,
        courierTripId: null,
      });
    },
  );

  it.rolledBack("shows each delivery's town and route to staff who see contacts", function* () {
    const monday = testWeekday(1);
    const location = { lat: 49.2, lng: -122.3 };
    const inTown = {
      addressLines: ["5 ZZ Street"],
      city: "ZZ Town",
      postcode: "ZZ1 1ZZ",
      latitude: location.lat,
      longitude: location.lng,
    };
    const ours = yield* delivery(monday, inTown);
    const sent = yield* delivery(monday, inTown);
    const { tripNo } = yield* newTrip(monday, yield* newTruck());
    const { courierTripId } = yield* rpc.saveCourierTrip({ date: monday });
    yield* ours.move({ lane: "day", date: monday, tripNo });
    yield* sent.move({ lane: "day", date: monday, courierTripId });
    yield* rpc.setDeliveryCardAppointment({
      ...ours.key,
      appointment: { from: "08:00", to: null, note: "ZZ dock 4, 604-555-0103" },
    });
    const note = yield* rpc.saveDeliveryNote({ lane: "hold", body: "ZZ ring 604-555-0104" });

    for (const role of ROLES.filter((r) =>
      ROLE_DEFINITIONS[r].permissions.includes("despatch.view"),
    )) {
      const seen = yield* board(monday).pipe(asRoles([role]));
      const card = ours.cardOn(seen)!;
      const { route } = seen.trips.find((t) => t.tripNo === tripNo)!;
      const { stops } = seen.courierRoutes.find((r) => r.courierTripId === courierTripId)!;
      const { body } = seen.notes.find((n) => n.noteId === note.noteId)!;
      const line = (yield* rpc.getTrip({ tripNo }).pipe(asRoles([role]))).lines[0]!;
      // Who it is for and when is everyone's.
      expect(card, role).toMatchObject({
        customerCode: ours.customerCode,
        plannedOn: monday,
        appointment: { from: "08:00" },
      });
      if (role === "shopfloor") {
        expect(card).toMatchObject({
          city: "",
          postcode: "",
          appointment: { note: "ZZ dock 4, [contact hidden]" },
        });
        expect({ route, stops, body }).toEqual({
          route: [],
          stops: [],
          body: "ZZ ring [contact hidden]",
        });
        expect(line).toMatchObject({ location: null, deliverTo: { lines: [], city: "" } });
      } else {
        expect(card, role).toMatchObject({
          city: "ZZ Town",
          postcode: "ZZ1 1ZZ",
          appointment: { note: "ZZ dock 4, 604-555-0103" },
        });
        const stop = { location, address: expect.stringContaining("5 ZZ Street") };
        expect({ route, stops, body }, role).toMatchObject({
          route: [stop],
          stops: [stop],
          body: "ZZ ring 604-555-0104",
        });
        expect(line.location, role).toEqual(location);
      }
    }
  });

  it.rolledBack("keeps the order staff drag cards into, in a lane and on a trip", function* () {
    const monday = testWeekday(1);
    const wednesday = addDays(monday, 2);
    const cards = yield* Effect.replicateEffect(delivery(wednesday), 5);
    const [a, b, c, d, e] = cards as [Delivery, Delivery, Delivery, Delivery, Delivery];
    const ids = (...of: ReadonlyArray<Delivery>) => of.map((x) => x.lineId);
    const items = (...of: ReadonlyArray<Delivery>) => of.map((x) => x.item);
    /** The lines in a lane, top first, as the board puts them. */
    const lane = (name: string, of: { tripNo?: number; courierTripId?: number } = {}) =>
      Effect.map(board(monday), (on) =>
        on.cards
          .filter((x) => x.lane === name && x.tripNo === (of.tripNo ?? null))
          .filter((x) => x.courierTripId === (of.courierTripId ?? null))
          .filter((x) => ids(...cards).includes(x.salesOrderLineId))
          .sort((x, y) => (x.position ?? Infinity) - (y.position ?? Infinity))
          .map((x) => x.salesOrderLineId),
      );

    // Put on Hold one by one: each goes last.
    for (const card of [a, b, c]) yield* card.move({ lane: "hold" });
    expect(yield* lane("hold")).toEqual(ids(a, b, c));

    // Dragged into the order wanted.
    yield* rpc.orderDeliveryLane({ lane: "hold", items: items(c, a, b) });
    expect(yield* lane("hold")).toEqual(ids(c, a, b));

    // A card the list leaves out (hidden by a filter) keeps its place among the others.
    yield* rpc.orderDeliveryLane({ lane: "hold", items: items(b, c) });
    expect(yield* lane("hold")).toEqual(ids(b, a, c));

    // Dragged in from Unscheduled: where it was let go.
    yield* d.move({ lane: "hold", order: items(b, d, a, c) });
    expect(yield* lane("hold")).toEqual(ids(b, d, a, c));
    // Moved without an order (the Move dialog): last.
    yield* e.move({ lane: "hold" });
    expect(yield* lane("hold")).toEqual(ids(b, d, a, c, e));

    // Unscheduled cards can be put in order too, and keep it when moved within the lane.
    yield* a.move({ lane: "unscheduled" });
    yield* b.move({ lane: "unscheduled" });
    yield* rpc.orderDeliveryLane({ lane: "unscheduled", items: items(b, a) });
    expect(yield* lane("unscheduled")).toEqual(ids(b, a));

    // On a trip the order is the trip's own: its lines follow it.
    const { tripNo } = yield* newTrip(wednesday, yield* newTruck());
    const onTrip = { lane: "day", date: wednesday, tripNo } as const;
    for (const card of [c, d, e]) yield* card.move(onTrip);
    expect(yield* lane("day", { tripNo })).toEqual(ids(c, d, e));
    yield* rpc.orderDeliveryLane({ ...onTrip, items: items(e, c, d) });
    expect(yield* lane("day", { tripNo })).toEqual(ids(e, c, d));
    expect(yield* linesOn(tripNo)).toEqual(ids(e, c, d));
    // Dropped onto the trip between two of its lines.
    yield* a.move({ ...onTrip, order: items(e, a, c, d) });
    expect(yield* linesOn(tripNo)).toEqual(ids(e, a, c, d));

    // A courier trip is a lane of its own: dropped in where let go, then reordered.
    const { courierTripId } = yield* rpc.saveCourierTrip({ date: wednesday });
    const onCourier = { lane: "day", date: wednesday, courierTripId } as const;
    yield* b.move(onCourier);
    yield* a.move({ ...onCourier, order: items(a, b) });
    expect(yield* lane("day", { courierTripId })).toEqual(ids(a, b));
    yield* rpc.orderDeliveryLane({ ...onCourier, items: items(b, a) });
    expect(yield* lane("day", { courierTripId })).toEqual(ids(b, a));
    // The day's own no-trip cards are another lane: listing these there changes nothing.
    yield* rpc.orderDeliveryLane({ lane: "day", date: wednesday, items: items(a, b) });
    expect(yield* lane("day", { courierTripId })).toEqual(ids(b, a));

    // A trip that has left keeps its order.
    yield* update("trips", { tripNo }, { status: "dispatched" });
    yield* rpc.orderDeliveryLane({ ...onTrip, items: items(d, c) }).pipe(refusedAs("InvalidState"));

    yield* rpc
      .orderDeliveryLane({ lane: "hold", items: [] })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
    yield* rpc.orderDeliveryLane({ lane: "day", items: [] }).pipe(refusedAs("ValidationFailed"));
  });

  it.rolledBack("keeps the list of tags, and tags cards from it", function* () {
    const monday = testWeekday(1);
    const { key, cardOn, card } = yield* delivery(addDays(monday, 1));

    // Rush, Morning and Blind ship to start; Blind ship makes BOLs blind.
    const start = yield* rpc.listDeliveryTags();
    expect(start.find((t) => t.name === "Blind ship")).toMatchObject({
      colour: "purple",
      blind: true,
    });
    const morning = start.find((t) => t.name === "Morning")!;

    // Staff add one; a name already used (any case) is refused.
    const dock = yield* rpc.saveDeliveryTag({ name: "ZZ Dock 4", colour: "green" });
    expect(dock).toMatchObject({ name: "ZZ Dock 4", colour: "green", blind: false });
    const { tagId } = dock;
    yield* rpc
      .saveDeliveryTag({ name: "rush", colour: "blue" })
      .pipe(refusedAs("ValidationFailed"));

    // On the card, in the list's order; the board lists every tag.
    // Ticked by two people at once, each from a look at the card before the other's: both stay,
    // and one ticked again is no second.
    yield* Effect.all(
      [dock, morning, dock].map((tag) =>
        rpc.setDeliveryCardTags({ ...key, add: [tag.tagId], remove: [] }),
      ),
      { concurrency: "unbounded" },
    );
    const tagged = yield* board(monday);
    expect(cardOn(tagged)?.tagIds).toEqual([morning.tagId, tagId]);
    expect(tagged.tags.map((t) => t.tagId)).toContain(tagId);

    // Renamed and recoloured, it keeps its cards.
    const renamed = { tagId, name: "ZZ Dock 5" };
    expect(yield* rpc.saveDeliveryTag({ ...renamed, colour: "orange" })).toMatchObject({
      ...renamed,
      blind: false,
    });
    expect(yield* rpc.listDeliveryTags()).toContainEqual(expect.objectContaining(renamed));

    // Removed, it comes off every card.
    yield* rpc.deleteDeliveryTag({ tagId });
    expect((yield* card(monday))?.tagIds).toEqual([morning.tagId]);
    yield* rpc.deleteDeliveryTag({ tagId }).pipe(refusedAs("NotFound"));
    yield* rpc
      .setDeliveryCardTags({ ...key, add: [tagId], remove: [] })
      .pipe(refusedAs("NotFound"));
    yield* rpc
      .saveDeliveryTag({ tagId, name: "ZZ Gone", colour: "grey" })
      .pipe(refusedAs("NotFound"));

    // Untagged: none left.
    yield* rpc.setDeliveryCardTags({ ...key, add: [], remove: [morning.tagId] });
    expect((yield* card(monday))?.tagIds).toEqual([]);

    yield* rpc
      .saveDeliveryTag({ name: "ZZ Nope", colour: "red" })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
  });

  it.rolledBack("sets an appointment time or delivery window on a card", function* () {
    const monday = testWeekday(1);
    const { key, card } = yield* delivery(addDays(monday, 2));
    const set = (
      appointment: Parameters<typeof rpc.setDeliveryCardAppointment>[0]["appointment"],
    ) => rpc.setDeliveryCardAppointment({ ...key, appointment });

    const kept = (appointment: Parameters<typeof set>[0]) =>
      Effect.gen(function* () {
        yield* set(appointment);
        expect((yield* card(monday))?.appointment).toEqual(appointment);
      });

    // A window, with a note; a time; and wanted, time not set yet (as the old Appointment label became).
    yield* kept({ from: "08:00", to: "12:00", note: "ZZ dock 4" });
    yield* kept({ from: "10:30", to: null, note: "" });
    yield* kept({ from: null, to: null, note: "" });

    // A window needs its start, and must end after it.
    yield* set({ from: null, to: "12:00", note: "" }).pipe(refusedAs("ValidationFailed"));
    yield* set({ from: "12:00", to: "08:00", note: "" }).pipe(refusedAs("ValidationFailed"));

    yield* set(null);
    expect((yield* card(monday))?.appointment).toBeNull();

    yield* rpc
      .setDeliveryCardAppointment({
        salesOrderLineId: 2_000_000_000,
        callOffSeq: null,
        appointment: null,
      })
      .pipe(refusedAs("NotFound"));
  });

  it.rolledBack(
    "says which of its order's lines a card is, and the order's instructions",
    function* () {
      const monday = testWeekday(1);
      const { customerCode, partId } = yield* newItem();
      const line = { partId, dueOn: monday };
      const { lines } = yield* salesOrder(
        customerCode,
        [line, { ...line, status: "cancelled" }, line],
        { specialInstructions: "ZZ tail lift" },
      );
      const { cards } = yield* board(monday);
      const placed = [lines[0]!, lines[2]!].map(({ lineId }) => {
        const card = cards.find((c) => c.salesOrderLineId === lineId);
        return [card?.orderLineIndex, card?.orderLineCount, card?.specialInstructions];
      });
      // The cancelled line is not one of them.
      expect(placed).toEqual([
        [1, 2, "ZZ tail lift"],
        [2, 2, "ZZ tail lift"],
      ]);
    },
  );

  it.rolledBack("shows the card's BOL (draft note) and when it was printed", function* () {
    const monday = testWeekday(1);
    const tuesday = addDays(monday, 1);
    const { customerCode, lineId, card } = yield* delivery(tuesday);
    expect(yield* card(monday)).toMatchObject({
      bolDraftNo: null,
      bolPrintedAt: null,
      callOffId: null,
      unscheduled: false,
      deliveryAddressId: null,
    });

    // Print BOL makes the draft note the Shipping screen would.
    const { draftNo, printedAt } = yield* rpc.createDraftDespatch({
      customerCode,
      despatchDate: tuesday,
      lines: [{ salesOrderLineId: lineId, quantity: 100, palletCount: 1 }],
    });
    expect(printedAt).toBeNull();
    expect(yield* card(monday)).toMatchObject({
      bolDraftNo: draftNo,
      bolPrintedAt: null,
      bolBlind: false,
    });

    // Printing it is recorded: the card says Reprint.
    const printed = yield* rpc.markDraftDespatchPrinted({ draftNo });
    expect(printed.printedAt).toBeInstanceOf(Date);
    expect(yield* card(monday)).toMatchObject({
      bolPrintedAt: expect.any(Date),
      bolPrintedBy: printed.printedBy,
    });
    expect((yield* rpc.getDraftDespatch({ draftNo })).printedAt).toBeInstanceOf(Date);

    // Read-only staff can print it, but change nothing: their print isn't recorded.
    yield* rpc
      .markDraftDespatchPrinted({ draftNo })
      .pipe(asRoles(["readonly"]), refusedAs("Forbidden"));

    // Cancelled, the card is on no BOL again, and the draft can't be printed.
    yield* rpc.cancelDraftDespatch({ draftNo, reason: "ZZ test" });
    expect((yield* card(monday))!.bolDraftNo).toBeNull();
    yield* rpc.markDraftDespatchPrinted({ draftNo }).pipe(refusedAs("InvalidState"));
    yield* rpc.markDraftDespatchPrinted({ draftNo: 2_000_000_000 }).pipe(refusedAs("NotFound"));
  });
});
