import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { ExpectedDelivery } from "@rl-one/domain";
import { ChevronLeftIcon, ChevronRightIcon, TriangleAlertIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { addDays, date, formatLongDate, formatNumber } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { useToday } from "@/lib/today";
import { deliveryUnit } from "@/lib/units";
import { cn } from "@/lib/utils";
import { mondayOf, PART_LABELS, totals, weekdayOf, whatText } from "./model";

const EtaDialog = openedLater(() => import("./dialogs").then((m) => m.EtaDialog));

export type CalendarView = "week" | "month";

/** One supplier's lines expected on one day: a delivery, moved as one. */
type Delivery = {
  readonly key: string;
  readonly day: string;
  readonly supplierCode: string;
  readonly supplierName: string;
  readonly lines: ReadonlyArray<ExpectedDelivery>;
};

const deliveriesOf = (
  rows: ReadonlyArray<ExpectedDelivery>,
  dayOf: (d: ExpectedDelivery) => string,
) => {
  const map = new Map<string, Array<ExpectedDelivery>>();
  for (const r of rows) {
    const key = `${dayOf(r)}|${r.supplierCode}`;
    const list = map.get(key);
    if (list) list.push(r);
    else map.set(key, [r]);
  }
  return [...map.entries()].map(
    ([key, lines]): Delivery => ({
      key,
      day: key.split("|")[0] ?? "",
      supplierCode: lines[0]?.supplierCode ?? "",
      supplierName: lines[0]?.supplierName ?? "",
      lines,
    }),
  );
};

/**
 * Expected deliveries on a week or month calendar: per day, each supplier's delivery with its
 * sheets and pallets. The office drags a delivery to another day to change its ETA (the ETA
 * dialog opens on that day for a note); late deliveries and those with no date wait above the
 * calendar to be dragged onto a day.
 */
export function DeliveriesCalendar({
  rows,
  view,
  onViewChange,
  canEdit,
}: {
  readonly rows: ReadonlyArray<ExpectedDelivery>;
  readonly view: CalendarView;
  readonly onViewChange: (view: CalendarView) => void;
  readonly canEdit: boolean;
}) {
  const today = useToday();
  const [anchor, setAnchor] = useState(() => (view === "week" ? mondayOf(today) : today));
  const [moving, setMoving] = useState<{ lines: ReadonlyArray<ExpectedDelivery>; day?: string }>({
    lines: [],
  });
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor),
  );

  const days = useMemo(() => {
    if (view === "week") return Array.from({ length: 7 }, (_, i) => addDays(anchor, i));
    const first = `${anchor.slice(0, 7)}-01`;
    const start = mondayOf(first);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [anchor, view]);
  const month = view === "month" ? anchor.slice(0, 7) : null;

  const late = rows.filter((r) => r.etaOn !== null && r.etaOn < today);
  const undated = rows.filter((r) => r.etaOn === null);
  const dated = rows.filter((r) => r.etaOn !== null && r.etaOn >= today);
  const byDay = useMemo(() => {
    const map = new Map<string, Array<Delivery>>();
    for (const d of deliveriesOf(dated, (r) => r.etaOn ?? "")) {
      const list = map.get(d.day);
      if (list) list.push(d);
      else map.set(d.day, [d]);
    }
    return map;
  }, [dated]);
  const waiting = [...deliveriesOf(late, () => "late"), ...deliveriesOf(undated, () => "none")];

  const step = (dir: 1 | -1) =>
    setAnchor((a) => {
      if (view === "week") return addDays(a, 7 * dir);
      const [y, m] = a.split("-").map(Number);
      const next = new Date(Date.UTC(y ?? 2000, (m ?? 1) - 1 + dir, 1));
      return next.toISOString().slice(0, 10);
    });

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const delivery = active.data.current as Delivery | undefined;
    const day = over?.data.current as { day: string } | undefined;
    if (!delivery || !day || day.day === delivery.day) return;
    setMoving({ lines: delivery.lines, day: day.day });
  };

  const title =
    view === "week"
      ? `Week of ${formatLongDate(anchor)}`
      : new Intl.DateTimeFormat("en-CA", {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(new Date(`${anchor.slice(0, 7)}-01T00:00:00Z`));

  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label="Calendar"
            value={view}
            onValueChange={(next) => {
              if (!next) return;
              setAnchor(next === "week" ? mondayOf(today) : today);
              onViewChange(next as CalendarView);
            }}
          >
            <ToggleGroupItem value="week">Week</ToggleGroupItem>
            <ToggleGroupItem value="month">Month</ToggleGroupItem>
          </ToggleGroup>
          <Button variant="outline" size="icon-sm" aria-label="Previous" onClick={() => step(-1)}>
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAnchor(view === "week" ? mondayOf(today) : today)}
          >
            Today
          </Button>
          <Button variant="outline" size="icon-sm" aria-label="Next" onClick={() => step(1)}>
            <ChevronRightIcon />
          </Button>
          <h3 className="ml-1 font-semibold">{title}</h3>
          {canEdit && (
            <p className="text-muted-foreground ml-auto text-xs">
              Drag a delivery to another day to change its ETA.
            </p>
          )}
        </div>

        {waiting.length > 0 && (
          <div className="rounded-lg border border-dashed p-2">
            <p className="text-muted-foreground mb-1.5 text-xs">
              Late or with no date{canEdit ? ": drag onto a day" : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              {waiting.map((d) => (
                <DeliveryChip
                  key={d.key}
                  delivery={d}
                  canEdit={canEdit}
                  tone={d.day === "late" ? "late" : "none"}
                  onOpen={() => setMoving({ lines: d.lines })}
                />
              ))}
            </div>
          </div>
        )}

        <section className="grid grid-cols-7 gap-1" aria-label={title}>
          {days.slice(0, 7).map((d) => (
            <div key={d} aria-hidden className="text-muted-foreground px-1 text-xs font-medium">
              {weekdayOf(d)}
            </div>
          ))}
          {days.map((day) => (
            <DayCell
              key={day}
              day={day}
              today={today}
              outside={month !== null && !day.startsWith(month)}
              tall={view === "week"}
              deliveries={byDay.get(day) ?? []}
              canEdit={canEdit}
              onOpen={(d) => setMoving({ lines: d.lines })}
            />
          ))}
        </section>
      </div>
      {canEdit && (
        <EtaDialog lines={moving.lines} day={moving.day} onClose={() => setMoving({ lines: [] })} />
      )}
    </DndContext>
  );
}

function DayCell({
  day,
  today,
  outside,
  tall,
  deliveries,
  canEdit,
  onOpen,
}: {
  readonly day: string;
  readonly today: string;
  readonly outside: boolean;
  readonly tall: boolean;
  readonly deliveries: ReadonlyArray<Delivery>;
  readonly canEdit: boolean;
  readonly onOpen: (d: Delivery) => void;
}) {
  const drop = useDroppable({ id: `day:${day}`, data: { day }, disabled: !canEdit });
  const all = deliveries.flatMap((d) => d.lines);
  const t = totals(all);
  return (
    <section
      ref={drop.setNodeRef}
      aria-label={`${weekdayOf(day)} ${date(day)}`}
      data-day={day}
      className={cn(
        "bg-card flex flex-col gap-1 rounded-md border p-1.5",
        tall ? "min-h-64" : "min-h-28",
        outside && "opacity-50",
        day === today && "border-brand",
        drop.isOver && "ring-brand bg-brand-soft ring-2",
      )}
    >
      <div className="flex items-baseline justify-between gap-1 text-xs">
        <span className={cn("font-medium", day === today && "text-brand-ink")}>
          {date(day).slice(0, 5)}
        </span>
        {all.length > 0 && (
          <span className="text-muted-foreground tabular">
            {t.sheets > 0 ? `${formatNumber(t.sheets)} sh · ` : ""}
            {formatNumber(t.pallets)} plt
          </span>
        )}
      </div>
      {deliveries.map((d) => (
        <DeliveryChip key={d.key} delivery={d} canEdit={canEdit} onOpen={() => onOpen(d)} />
      ))}
    </section>
  );
}

function DeliveryChip({
  delivery,
  canEdit,
  tone,
  onOpen,
}: {
  readonly delivery: Delivery;
  readonly canEdit: boolean;
  readonly tone?: "late" | "none";
  readonly onOpen: () => void;
}) {
  const drag = useDraggable({ id: `delivery:${delivery.key}`, data: delivery, disabled: !canEdit });
  const t = totals(delivery.lines);
  const parts = [...new Set(delivery.lines.map((l) => l.etaPart))];
  const part = parts.length === 1 && parts[0] ? PART_LABELS[parts[0]] : null;
  const afterRun = delivery.lines.some((l) => l.afterJobRun);
  const pickup = delivery.lines.every((l) => l.ourPickup);
  const confirmed = delivery.lines.every((l) => l.confirmed);
  const summary = delivery.lines
    .map(
      (l) =>
        `PO ${l.poNo}/${l.lineNo}: ${whatText(l)}, ${formatNumber(l.outstandingQty)} ${deliveryUnit(l)}`,
    )
    .join("\n");
  return (
    <button
      type="button"
      ref={drag.setNodeRef}
      {...drag.listeners}
      {...drag.attributes}
      title={summary}
      aria-label={`${delivery.supplierName}: ${t.lines} lines${canEdit ? ", drag to move or click to change the ETA" : ""}`}
      onClick={canEdit ? onOpen : undefined}
      className={cn(
        "w-full rounded border px-1.5 py-1 text-left text-xs leading-tight outline-none focus-visible:ring-2",
        tone === "late"
          ? "border-critical-ink/40 bg-critical-soft"
          : pickup
            ? "border-brand/40 bg-brand-soft"
            : confirmed
              ? "bg-success-soft border-transparent"
              : "bg-muted border-transparent",
        canEdit ? "cursor-grab" : "cursor-default",
        drag.isDragging && "opacity-40",
        tone !== undefined && "w-auto min-w-40",
      )}
      style={
        drag.transform
          ? { transform: `translate(${drag.transform.x}px, ${drag.transform.y}px)`, zIndex: 20 }
          : undefined
      }
    >
      <span className="flex items-center gap-1 font-medium">
        {delivery.supplierCode}
        {part && <span className="text-muted-foreground font-normal">{part}</span>}
        {pickup && <span className="text-brand-ink font-normal">pickup</span>}
        {afterRun && (
          <TriangleAlertIcon
            className="text-warning-ink size-3"
            aria-label="After the job's run date"
          />
        )}
      </span>
      <span className="text-muted-foreground block">
        {tone === "late" && delivery.lines[0]?.etaOn
          ? `was ${date(delivery.lines[0].etaOn)} · `
          : ""}
        {t.sheets > 0
          ? `${formatNumber(t.sheets)} sheets · `
          : `${t.lines} line${t.lines === 1 ? "" : "s"} · `}
        {formatNumber(t.pallets)} plt
      </span>
    </button>
  );
}
