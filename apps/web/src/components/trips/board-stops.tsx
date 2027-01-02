import { type BoardStop, TRIP_PICKUP_KIND_LABELS, tripLabel } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import {
  ArrowDownToLineIcon,
  ArrowUpFromLineIcon,
  CheckCircle2Icon,
  CircleIcon,
  ExternalLinkIcon,
  LockIcon,
  MapPinIcon,
  MoveIcon,
  PackageOpenIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";
import { poTypeLabels } from "@/components/purchasing/po-meta";
import { pickupItemText } from "@/components/trips/trip-rows";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAccess } from "@/lib/access";
import { useToldSave } from "@/lib/toast-refusal";
import { cn } from "@/lib/utils";
import { purchasingKey } from "@/rpc/purchasing";
import { deleteBoardStopMutation, setBoardStopDoneMutation, tripsKey } from "@/rpc/trips";
import { LaneAction, MenuButton } from "./board-parts";
import type { Place } from "./delivery-board-order";

/**
 * Stops on the delivery board that are not deliveries (docs/transport.md, "Board stops"): quick
 * stops added by hand, and PO pickups made from purchase order lines.
 */

/** On a trip that has left: it stays put. */
export const stopLocked = (s: BoardStop) => s.tripNo !== null && s.tripStatus !== "planned";

/** A quick stop ticked done, or a PO pickup whose lines are all collected. */
const stopDone = (s: BoardStop) =>
  s.kind === "collect"
    ? s.lines.length > 0 && s.lines.every((l) => l.collected)
    : s.doneAt !== null;

const poNosOf = (s: BoardStop) => [...new Set(s.lines.map((l) => l.poNo))];

/** What the stop is, in a few words: its description, or its supplier and PO numbers. */
export const stopTitle = (s: BoardStop) =>
  s.kind === "collect"
    ? `${s.supplierName ?? s.supplierCode ?? "Supplier"}: PO ${poNosOf(s).join(", ")}`
    : s.description;

function KindIcon({ stop, className }: { readonly stop: BoardStop; readonly className?: string }) {
  const Icon =
    stop.kind === "collect"
      ? PackageOpenIcon
      : stop.kind === "pickup"
        ? ArrowUpFromLineIcon
        : ArrowDownToLineIcon;
  return <Icon className={className} aria-hidden />;
}

/**
 * What a stop card shows: what it is (a chip in its own colour), where, who to ask for, and
 * for a PO pickup its lines. Done stops are struck through.
 */
export function StopBody({
  stop,
  className,
}: {
  readonly stop: BoardStop;
  readonly className?: string;
}) {
  const done = stopDone(stop);
  return (
    <span
      className={cn(
        "border-info/50 bg-info-soft/50 relative block overflow-hidden rounded-lg border border-dashed px-2.5 py-2 text-left",
        done && "opacity-70",
        className,
      )}
    >
      <span className="mb-1 flex flex-wrap items-center gap-1">
        <span className="bg-info text-white inline-flex items-center gap-1 rounded px-1.5 text-[10px] font-semibold tracking-wide uppercase">
          <KindIcon stop={stop} className="size-3" />
          {TRIP_PICKUP_KIND_LABELS[stop.kind]}
        </span>
        {done && (
          <span className="bg-success-soft text-success-ink rounded px-1.5 text-[10px] font-semibold uppercase">
            Done
          </span>
        )}
        {stop.pallets !== null && (
          <span className="text-muted-foreground text-[11px] tabular">{stop.pallets} plt</span>
        )}
        {stopLocked(stop) && (
          <LockIcon
            className="text-muted-foreground ml-auto size-3"
            aria-label="On a trip that has left"
          />
        )}
      </span>
      <span
        className={cn(
          "line-clamp-2 text-[13px] leading-snug font-semibold",
          done && "line-through",
        )}
      >
        {stop.kind === "collect" ? (stop.supplierName ?? stop.supplierCode) : stop.description}
      </span>
      {stop.kind === "collect" &&
        stop.lines.map((l) => (
          <span key={l.poLineId} className="block truncate text-[11.5px]">
            <span className="font-mono font-semibold">
              PO {l.poNo}/{l.lineNo}
            </span>
            <span className="text-muted-foreground">
              {" "}
              · {poTypeLabels[l.poType]} · {l.partNo ? `${pickupItemText(l)} ` : ""}
              {l.description}
            </span>
            {l.collected && <span className="text-success-ink"> · collected</span>}
          </span>
        ))}
      {stop.address && (
        <span className="text-muted-foreground mt-0.5 flex items-start gap-1 text-[11px]">
          <MapPinIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
          <span className="line-clamp-2">{stop.address.replace(/\s*\n\s*/g, ", ")}</span>
        </span>
      )}
      {(stop.contact || stop.phone) && (
        <span className="text-muted-foreground block truncate text-[11px]">
          {[stop.contact, stop.phone].filter(Boolean).join(" · ")}
        </span>
      )}
      {stop.notes && (
        <span className="text-muted-foreground block truncate text-[11px] italic">
          {stop.notes}
        </span>
      )}
    </span>
  );
}

/** A stop's ⋯ menu. */
export function StopMenu({
  stop,
  canEdit,
  onEdit,
  onMove,
}: {
  readonly stop: BoardStop;
  readonly canEdit: boolean;
  readonly onEdit: (stop: BoardStop) => void;
  readonly onMove: (stop: BoardStop) => void;
}) {
  const remove = useToldSave(deleteBoardStopMutation, [tripsKey, purchasingKey]);
  const setDone = useToldSave(setBoardStopDoneMutation, [tripsKey]);
  const { stopId } = stop;
  const quick = stop.kind !== "collect";
  return (
    <DropdownMenu>
      <MenuButton
        label={`Actions: ${TRIP_PICKUP_KIND_LABELS[stop.kind].toLowerCase()} ${stopTitle(stop)}`}
      />
      <DropdownMenuContent align="end" className="w-48">
        {!quick &&
          poNosOf(stop).map((poNo) => (
            <DropdownMenuItem key={poNo} asChild>
              <Link to="/purchasing/$poNo" params={{ poNo: String(poNo) }}>
                <ExternalLinkIcon />
                Open PO {poNo}
              </Link>
            </DropdownMenuItem>
          ))}
        {stop.tripNo !== null && stop.plannedOn && (
          <DropdownMenuItem asChild>
            <Link to="/trips" search={{ date: stop.plannedOn, trip: stop.tripNo }}>
              <ExternalLinkIcon />
              Open {tripLabel(stop.tripNo)}
            </Link>
          </DropdownMenuItem>
        )}
        {canEdit && (
          <>
            {quick && (
              <DropdownMenuItem onSelect={() => onEdit(stop)}>
                <PencilIcon />
                Edit…
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={stopLocked(stop)} onSelect={() => onMove(stop)}>
              <MoveIcon />
              Move to…
            </DropdownMenuItem>
            {quick && (
              <DropdownMenuItem
                onSelect={() => void setDone({ stopId, done: stop.doneAt === null })}
              >
                {stop.doneAt === null ? <CheckCircle2Icon /> : <CircleIcon />}
                {stop.doneAt === null ? "Mark done" : "Not done"}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={stopLocked(stop)}
              onSelect={async () => {
                if (await remove({ stopId })) toast.success("Stop deleted");
              }}
            >
              <Trash2Icon />
              Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * "Add stop" beside "Add a note": a quick pick-up or drop-off, or PO lines to pick up (for
 * staff who can see purchase orders).
 */
export function AddStopButton({
  where,
  onQuick,
  onPo,
}: {
  /** For the accessible name: "Hold", "Mon 12/21/26", "RT-104". */
  readonly where: string;
  readonly onQuick: () => void;
  readonly onPo: () => void;
}) {
  const seesPos = useAccess().canCall("listPurchaseOrderLines");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <LaneAction aria-label={`Add stop: ${where}`}>
          <PlusIcon />
          Add stop
        </LaneAction>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuItem onSelect={onQuick}>
          <ArrowUpFromLineIcon />
          Pick up or drop off…
        </DropdownMenuItem>
        {seesPos && (
          <DropdownMenuItem onSelect={onPo}>
            <PackageOpenIcon />
            Pick up a PO…
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The quick stop dialog asks about: one to change, or a new one at `place`. */
export interface QuickStopRequest {
  readonly stop: BoardStop | null;
  readonly place: Place;
  /** Where it goes, in words: "Hold", "Mon 12/21/26, RT-104". */
  readonly where: string;
}

/** The PO pickup dialog asks which PO lines to put at `place`. */
export interface PoPickupRequest {
  readonly place: Place;
  readonly where: string;
}
