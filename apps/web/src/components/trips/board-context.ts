import type {
  BoardStop,
  CourierTrip,
  DeliveryBoard,
  DeliveryBoardTrip,
  DeliveryCard,
  DeliveryNote,
  DeliveryNoteColour,
} from "@rl-one/domain";
import { createContext, useContext } from "react";
import type { Entry, Place } from "./delivery-board-order";

/** One of a day's trips: on our truck, or a courier's. */
export type DayTrip = DeliveryBoardTrip | CourierTrip;

export interface BoardContextValue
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

export const BoardContext = createContext<BoardContextValue | null>(null);
export const useBoard = () => {
  const value = useContext(BoardContext);
  if (!value) throw new Error("useBoard outside the delivery board");
  return value;
};
