import type { LeftFromDay } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import { formatDate } from "@/lib/format";

const leftText = ({ loads, tripsOut, tripsNotStarted }: LeftFromDay) =>
  [
    ...(loads === 0 ? [] : [`${loads} load${loads === 1 ? "" : "s"} not on a trip`]),
    ...(tripsOut === 0 ? [] : [`${tripsOut} trip${tripsOut === 1 ? "" : "s"} still out`]),
    ...(tripsNotStarted === 0
      ? []
      : [`${tripsNotStarted} trip${tripsNotStarted === 1 ? "" : "s"} not started`]),
  ].join(", ");

/**
 * What the days before today left behind (docs/transport.md, "Left from earlier days"): a new day
 * starts an empty board, and a load or a truck from the day before must not go out of sight.
 */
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
