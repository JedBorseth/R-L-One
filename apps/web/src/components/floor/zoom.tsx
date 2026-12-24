import { Maximize2Icon, MinusIcon, PlusIcon, ScanIcon } from "lucide-react";
import { type PointerEvent, type ReactNode, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const MIN = 1;
const MAX = 6;
const STEP = 1.5;

const clamp = (zoom: number) => Math.min(MAX, Math.max(MIN, zoom));

/**
 * A drawing that zooms (Trello card 102): the + and − buttons, or two fingers apart and
 * together; one finger moves it about once it is bigger than its box. The browser's own pinch
 * would zoom the whole tablet screen, so touches are handled here instead: at the normal size
 * the page scrolls under a finger as usual.
 */
export function ZoomPane({
  label,
  onFullScreen,
  className,
  children,
}: {
  /** What is drawn, for the buttons' names. */
  readonly label: string;
  /** Shows a button that opens it over the whole screen. */
  readonly onFullScreen?: () => void;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const [zoom, setZoom] = useState(MIN);
  const scroller = useRef<HTMLDivElement>(null);
  // The fingers on the drawing, and the spread and zoom when the second went down.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ spread: number; zoom: number } | null>(null);
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType !== "touch") return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) pinch.current = { spread: spread(), zoom };
  };
  const onPointerMove = (event: PointerEvent) => {
    const last = pointers.current.get(event.pointerId);
    if (!last) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const start = pinch.current;
    if (start && start.spread > 0) {
      setZoom(clamp((start.zoom * spread()) / start.spread));
    } else if (pointers.current.size === 1 && scroller.current) {
      // One finger on a zoomed drawing moves it.
      scroller.current.scrollBy(last.x - event.clientX, last.y - event.clientY);
    }
  };
  const onPointerUp = (event: PointerEvent) => {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };
  const zoomBy = (factor: number) => setZoom((z) => clamp(Math.round(z * factor * 4) / 4));
  return (
    <div className={cn("relative flex flex-col", className)}>
      <div
        ref={scroller}
        data-testid="zoom-pane"
        data-zoom={zoom}
        className={cn(
          "min-h-0 flex-1 overflow-auto overscroll-contain rounded-xl bg-white",
          // Zoomed, every touch is the drawing's; at the normal size one finger scrolls the
          // page and two pinch the drawing.
          zoom > MIN ? "touch-none" : "touch-pan-y",
        )}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div style={{ zoom }} className="min-h-full">
          {children}
        </div>
      </div>
      <div className="absolute top-2 right-2 flex flex-col gap-2">
        <ZoomButton
          label={`Zoom in on the ${label}`}
          disabled={zoom >= MAX}
          onPress={() => zoomBy(STEP)}
        >
          <PlusIcon className="size-6" />
        </ZoomButton>
        <ZoomButton
          label={`Zoom out of the ${label}`}
          disabled={zoom <= MIN}
          onPress={() => zoomBy(1 / STEP)}
        >
          <MinusIcon className="size-6" />
        </ZoomButton>
        {zoom > MIN && (
          <ZoomButton label={`Fit the ${label}`} onPress={() => setZoom(MIN)}>
            <ScanIcon className="size-6" />
          </ZoomButton>
        )}
        {onFullScreen && (
          <ZoomButton label="Enlarge the drawing" onPress={onFullScreen}>
            <Maximize2Icon className="size-6" />
          </ZoomButton>
        )}
      </div>
      {zoom > MIN && (
        <span className="pointer-events-none absolute bottom-2 left-2 rounded-lg bg-black/70 px-2 py-1 text-base font-semibold text-white tabular">
          {Math.round(zoom * 100)}%
        </span>
      )}
    </div>
  );
}

function ZoomButton({
  label,
  disabled = false,
  onPress,
  children,
}: {
  readonly label: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onPress}
      className="flex size-12 items-center justify-center rounded-xl bg-black/70 text-white transition-[scale,opacity] active:scale-95 disabled:opacity-40"
    >
      {children}
    </button>
  );
}
