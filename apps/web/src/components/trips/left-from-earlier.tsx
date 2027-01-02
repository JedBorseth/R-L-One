import type { LeftFromDay } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { formatDate } from "@/lib/format";
import { counted } from "./trip-rows";

const leftText = ({ loads, tripsOut, tripsNotStarted }: LeftFromDay) =>
  [
    loads !== 0 && `${counted(loads, "load")} not on a trip`,
    tripsOut !== 0 && `${counted(tripsOut, "trip")} still out`,
    tripsNotStarted !== 0 && `${counted(tripsNotStarted, "trip")} not started`,
  ]
    .filter(Boolean)
    .join(", ");

/** What the days before today left behind: a new day starts an empty board, and it must not go out of sight. */
export function LeftFromEarlier({ left }: { readonly left: ReadonlyArray<LeftFromDay> }) {
  if (left.length === 0) return null;
  return (
    <section
      aria-label="Left from earlier days"
      className="bg-warning-soft rounded-lg px-3.5 py-3 text-sm"
    >
      <h2 className="font-medium">Left from earlier days</h2>
      <ul className="mt-1 flex flex-wrap gap-x-6 gap-y-0.5">
        {left.map((day) => (
          <li key={day.date}>
            <Link to="/trips" search={{ date: day.date }} className="underline">
              From {formatDate(day.date)}
            </Link>
            : {leftText(day)}
          </li>
        ))}
      </ul>
    </section>
  );
}
