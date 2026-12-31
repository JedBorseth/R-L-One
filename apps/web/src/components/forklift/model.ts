import {
  boardName,
  businessFormat,
  SHEET_REQUEST_KIND_LABELS,
  type SheetRequest,
  type SheetRequestStatus,
} from "@rl-one/domain";
import { useEffect, useState } from "react";
import type { Tone } from "@/components/app/page";
import { formatInteger } from "@/lib/format";
import { sizeInches } from "@/lib/units";

/**
 * What the operator's Request button and the Forklift screen say about a request, so both say
 * it the same way (docs/sheet-requests.md).
 */

export const STATUS_TONES: Record<SheetRequestStatus, Tone> = {
  requested: "warning",
  on_the_way: "info",
  delivered: "success",
  cancelled: "neutral",
};

const clock = businessFormat("en-CA", {
  hour: "numeric",
  minute: "2-digit",
});

/** "10:42 a.m." in the plant's time. */
export const timeText = (at: Date) => clock.format(at);

/** "12 min", "1 h 5 min": how long ago, or "just now". */
export const agoText = (at: Date, now: number) => {
  const minutes = Math.floor((now - at.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
};

/** "12 min ago", or "just now". */
export const sinceText = (at: Date, now: number) => {
  const ago = agoText(at, now);
  return ago === "just now" ? ago : `${ago} ago`;
};

/** "1 sheet", "1,250 sheets". */
export const sheetsText = (n: number) => `${formatInteger(n)} sheet${n === 1 ? "" : "s"}`;

/** The time now, moving on every `ms`, so waits count up on a screen left open. */
export function useNow(ms = 15_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/** "48″ × 80″" for a sheet, or empty when the size is unknown. */
export const sheetText = (width16ths: number | null, length16ths: number | null) =>
  width16ths && length16ths ? sizeInches([width16ths, length16ths]) : "";

/** What to bring, in a line: "1,250 sheets · 48″ × 80″ · ECT 32 C", "800 from GL1", "Empty pallets". */
export const whatText = (r: SheetRequest) => {
  switch (r.kind) {
    case "sheets":
      return [
        r.quantity !== null ? sheetsText(r.quantity) : "Sheets",
        sheetText(r.sheetWidth16ths, r.sheetLength16ths),
        boardName(r.grade ?? "", r.fluteCode),
      ]
        .filter(Boolean)
        .join(" · ");
    case "work":
      return `${r.quantity !== null ? `${formatInteger(r.quantity)} ` : "Work "}from ${
        r.fromMachineCode ?? "the machine before"
      }`;
    default:
      return SHEET_REQUEST_KIND_LABELS[r.kind];
  }
};

/** Open requests first, then the most urgent: the earliest needed, then the longest waiting. */
export const byUrgency = (a: SheetRequest, b: SheetRequest) => {
  const open = (r: SheetRequest) => (r.status === "requested" || r.status === "on_the_way" ? 0 : 1);
  return (
    open(a) - open(b) ||
    a.neededAt.getTime() - b.neededAt.getTime() ||
    a.requestedAt.getTime() - b.requestedAt.getTime() ||
    a.id - b.id
  );
};
