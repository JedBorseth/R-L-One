import { useAtomValue } from "@effect/atom-react";
import { type IsoDate, tripLabel } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { TruckIcon } from "lucide-react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { TripItem } from "@/components/trips/free-spaces";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { addDays, formatDate, todayIso } from "@/lib/format";
import { useSaveInTurn } from "@/lib/save-in-turn";
import { deliveryRecordKeys, moveTripStopMutation, tripListAtom } from "@/rpc/trips";

/** How far ahead a shipped BOL can go on a trip from this menu. */
const DAYS_AHEAD = 21;

/** Puts a BOL that has shipped on another planned trip, or takes it off; the BOL itself stays as it is. */
export function MoveStopMenu({
  despatchNo,
  tripNo,
  label = tripNo === null ? "Add to trip" : "Move",
  from,
  children,
}: {
  readonly despatchNo: number;
  /** The planned trip it is on now; null for none. */
  readonly tripNo: number | null;
  readonly label?: string;
  /** The day on screen: its trips are offered too, past or further ahead. */
  readonly from?: string;
  /** More choices, such as a new trip. */
  readonly children?: ReactNode;
}) {
  const access = useAccess();
  if (!access.canCall("moveTripStop") || !access.canCall("pageTrips")) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={tripNo === null ? "outline" : "ghost"}
          size="sm"
          aria-label={
            tripNo === null
              ? `Add BOL ${despatchNo} to a trip`
              : `Move BOL ${despatchNo} to another trip`
          }
        >
          <TruckIcon />
          {label}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-64">
        <Trips despatchNo={despatchNo} tripNo={tripNo} from={from} />
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The planned trips from today on, by day; loaded when the menu opens. */
function Trips({
  despatchNo,
  tripNo,
  from,
}: {
  readonly despatchNo: number;
  readonly tripNo: number | null;
  readonly from: string | undefined;
}) {
  const move = useSaveInTurn(moveTripStopMutation);
  const today = todayIso();
  const last = addDays(today, DAYS_AHEAD);
  const result = useAtomValue(
    tripListAtom({
      from: (from !== undefined && from < today ? from : today) as IsoDate,
      to: (from !== undefined && from > last ? from : last) as IsoDate,
      status: "planned",
    }),
  );
  const trips = AsyncResult.getOrElse(result, () => [])
    .filter((t) => t.tripNo !== tripNo)
    .sort((a, b) => a.tripDate.localeCompare(b.tripDate) || a.tripNo - b.tripNo);
  const days = [...new Set(trips.map((t) => t.tripDate))];

  const put = async (to: number | null) => {
    const exit = await move({
      payload: { despatchNo, tripNo: to },
      reactivityKeys: deliveryRecordKeys,
    });
    const bol = `BOL ${despatchNo}`;
    if (Exit.isSuccess(exit))
      toast.success(to === null ? `${bol} is on no trip` : `${bol} on ${tripLabel(to)}`);
    else
      toast.error(
        to === null ? `${bol} not taken off its trip` : `${bol} not put on ${tripLabel(to)}`,
        { description: describeExit(exit) },
      );
  };

  return (
    <>
      {!AsyncResult.isSuccess(result) ? (
        <DropdownMenuItem disabled>
          {AsyncResult.isFailure(result) ? "Couldn't load the trips" : "Loading trips…"}
        </DropdownMenuItem>
      ) : (
        trips.length === 0 && (
          <DropdownMenuItem disabled>
            No {tripNo === null ? "" : "other "}planned trips to put it on
          </DropdownMenuItem>
        )
      )}
      {days.map((day) => (
        <div key={day}>
          <DropdownMenuLabel className="text-muted-foreground text-xs">
            {formatDate(day)}
            {day === today ? " · Today" : ""}
          </DropdownMenuLabel>
          {trips
            .filter((t) => t.tripDate === day)
            .map((t) => (
              <TripItem key={t.tripNo} trip={t} onSelect={() => void put(t.tripNo)} />
            ))}
        </div>
      ))}
      {tripNo !== null && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void put(null)}>Take it off the trip</DropdownMenuItem>
        </>
      )}
    </>
  );
}
