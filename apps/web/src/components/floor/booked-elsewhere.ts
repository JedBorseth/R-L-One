import {
  businessDate,
  businessFormat,
  type ProductionBooking,
  type ProductionTimer,
} from "@rl-one/domain";
import { formatDate, formatInteger } from "@/lib/format";

const clockTime = businessFormat("en-CA", { hour: "numeric", minute: "2-digit" });

const whenText = (at: Date, today: string) => {
  const day = businessDate(at);
  return `at ${clockTime.format(at)}${day === today ? "" : ` on ${formatDate(day)}`}`;
};

/**
 * What to tell an operator whose run another screen ended while the count was being typed: who
 * booked what, and that this count is not booked as well. Never to start the run again, which
 * would book it twice. `bookings` are the job's; null while they are read.
 */
export const bookedElsewhere = (
  timer: Pick<ProductionTimer, "id" | "kind" | "operationId" | "startedAt">,
  bookings: ReadonlyArray<ProductionBooking> | null,
  operatorName: (code: string) => string = (code) => code,
  today = businessDate(),
): string => {
  if (timer.kind !== "run") {
    return "This clock was stopped from another screen, and its time is booked. Close this to see what is running now.";
  }
  if (bookings === null) {
    return "This run was ended from another screen. What is typed here is not booked.";
  }
  const since = bookings.filter(
    (b) =>
      b.operationId === timer.operationId &&
      (b.idempotencyKey === `timer:${timer.id}` || b.bookedAt >= timer.startedAt),
  );
  const good = since.reduce((sum, b) => sum + b.goodQty, 0);
  const scrap = since.reduce((sum, b) => sum + b.scrapQty, 0);
  const last = since
    .filter((b) => b.goodQty + b.scrapQty > 0)
    .reduce<ProductionBooking | null>(
      (latest, b) => (latest === null || b.bookedAt > latest.bookedAt ? b : latest),
      null,
    );
  if (last === null || good + scrap <= 0) {
    return "This run was ended from another screen and no count was booked. What is typed here is not booked either: note it and tell the office.";
  }
  const by = last.operatorCode === null ? "" : ` by ${operatorName(last.operatorCode)}`;
  return `${formatInteger(good)} good${
    scrap > 0 ? ` and ${formatInteger(scrap)} scrap` : ""
  } already booked${by} ${whenText(last.bookedAt, today)}, from another screen. What is typed here is not booked as well: close this. If the count is wrong, tell the office.`;
};
