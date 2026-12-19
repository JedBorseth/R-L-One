import {
  type CalcResult,
  inchesText,
  intText,
  layerPattern,
  type PalletFacts,
} from "@rl-one/domain/quoting";
import { type ReactNode, useMemo } from "react";
import { cn } from "@/lib/utils";

/**
 * The pallet card under "Qty per pallet" (docs/quoting.md, "Pallets and trucks"): a top view
 * of one layer on the pallet, the quantity per pallet, the load, the truck, and the pallets
 * and truck loads each quantity column takes. None of it is a price, so it shows with no
 * truck rate typed. The quantity per pallet is the conclusion only ("450 per pallet (30 bundles
 * of 15)"); the layer sums that reach it wait behind "How" (Trello card 59).
 */

const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

/** "0.05 truck", "1.74 trucks"; under 0.01 says so. */
export const truckLoadsText = (n: number) => {
  if (n > 0 && n < 0.005) return "under 0.01 truck";
  const shown = n.toLocaleString("en-CA", { maximumFractionDigits: 2, minimumFractionDigits: 0 });
  return `${shown} ${n > 0 && n <= 1 ? "truck" : "trucks"}`;
};

/** Top view of one layer: the pallet's outline and the pieces on it, overhang and all. */
export function PalletLayerView({
  pallet,
  unit,
  className,
}: {
  readonly pallet: PalletFacts;
  readonly unit: string;
  readonly className?: string | undefined;
}) {
  const L = pallet.load;
  const P = L.pallet;
  // The result carries the pattern's count and text; the pieces' positions are worked out here.
  const { w: pieceW, l: pieceL } = pallet.piece;
  const rects = useMemo(
    () =>
      layerPattern({ w: pieceW, l: pieceL }, { pallet: { w: P.w, l: P.l }, overhang: L.allowed })
        .rects,
    [pieceW, pieceL, P.w, P.l, L.allowed],
  );
  const xs = [0, P.w, ...rects.flatMap((r) => [r.x, r.x + r.w])];
  const ys = [0, P.l, ...rects.flatMap((r) => [r.y, r.y + r.l])];
  const pad = 1.5;
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  const w = Math.max(...xs) - Math.min(...xs) + 2 * pad;
  const h = Math.max(...ys) - Math.min(...ys) + 2 * pad;
  // Deck boards across the pallet, for a recognisable top view.
  const boards = [0.08, 0.3, 0.5, 0.7, 0.92].map((f) => f * P.l);
  return (
    <svg
      role="img"
      aria-label={`Top view of one layer: ${L.perLayer} ${unit} (${L.text}) on a ${inchesText(P.w)} × ${inchesText(P.l)} pallet`}
      viewBox={`${minX} ${minY} ${w} ${h}`}
      className={cn("h-36 w-auto max-w-full shrink-0", className)}
    >
      <g className="text-muted-foreground">
        <rect
          x={0}
          y={0}
          width={P.w}
          height={P.l}
          fill="currentColor"
          fillOpacity={0.12}
          stroke="currentColor"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />
        {boards.map((y) => (
          <line
            key={y}
            x1={0}
            x2={P.w}
            y1={y}
            y2={y}
            stroke="currentColor"
            strokeOpacity={0.35}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>
      <g className="text-foreground">
        {rects.map((r) => (
          <rect
            key={`${r.x}:${r.y}`}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.l}
            fill="currentColor"
            fillOpacity={r.turned ? 0.2 : 0.1}
            stroke="currentColor"
            strokeWidth={1.25}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>
      {/* The pallet's edge on top of the pieces, so overhang shows. */}
      <rect
        x={0}
        y={0}
        width={P.w}
        height={P.l}
        fill="none"
        className="text-muted-foreground"
        stroke="currentColor"
        strokeWidth={1}
        strokeDasharray="4 3"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** "1 in over each side, 0.5 in over each end", or nothing. */
const overhangText = (p: PalletFacts) => {
  const o = p.load.overhang;
  const parts = [
    o.w > 0.001 ? `${inchesText(o.w)} in over each side` : null,
    o.l > 0.001 ? `${inchesText(o.l)} in over each end` : null,
  ].filter((x): x is string => x !== null);
  return parts.length ? parts.join(", ") : "no overhang";
};

/** "24 bundles of 25", or null when not bundled or not whole bundles. */
export const bundlesText = (bundles: number | null, bundleQty: number) =>
  bundles !== null && bundleQty > 0
    ? `${intText(bundles)} ${plural(bundles, "bundle")} of ${intText(bundleQty)}`
    : null;

/**
 * The end of the worked-out line: "612 per pallet", "612, rounded down to 600 per pallet (24
 * bundles of 25)", or "10 per pallet (under one bundle of 25)".
 */
const workedText = (p: PalletFacts) => {
  const full = p.load.perPallet;
  if (!(p.bundleQty > 0) || full <= 0) return `${intText(full)} per pallet`;
  const bundles = bundlesText(Math.round(p.worked / p.bundleQty), p.bundleQty);
  if (p.worked < p.bundleQty) {
    return `${intText(full)} per pallet (under one bundle of ${intText(p.bundleQty)})`;
  }
  return p.worked === full
    ? `${intText(full)} per pallet (${bundles})`
    : `${intText(full)}, rounded down to ${intText(p.worked)} per pallet (${bundles})`;
};

/**
 * A pallet card's answer, "450 per pallet (30 bundles of 15)", with the working behind a "How"
 * toggle beside it, closed (Trello card 59). Box and partition quotes both use it.
 */
export function PalletAnswer({
  perPallet,
  notes,
  children,
}: {
  readonly perPallet: number;
  /** "typed", "30 bundles of 15": in brackets after the answer. */
  readonly notes: ReadonlyArray<string>;
  /** The working, shown when "How" is open. */
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <p>
        <b>{intText(perPallet)} per pallet</b>
        {notes.length > 0 ? ` (${notes.join(", ")})` : ""}
      </p>
      <details className="open:basis-full">
        <summary className="text-muted-foreground hover:text-foreground cursor-pointer">
          How
        </summary>
        {children}
      </details>
    </div>
  );
}

export function PalletCard({
  pallet,
  columns,
  unit,
  one,
}: {
  readonly pallet: PalletFacts;
  readonly columns: CalcResult["columns"];
  /** "boxes", and "box". */
  readonly unit: string;
  readonly one: string;
}) {
  const L = pallet.load;
  const t = pallet.truck;
  const worked = `${intText(L.perLayer)} per layer (${L.text}) × ${intText(L.layers)} ${plural(L.layers, "layer")} = ${workedText(pallet)}`;
  const bundles = bundlesText(pallet.bundles, pallet.bundleQty);
  const notes = [pallet.typed ? "typed" : null, bundles].filter((x): x is string => x !== null);
  return (
    <section
      aria-label="Pallet and truck"
      className="bg-muted/60 flex flex-col gap-3 rounded-md p-3 text-xs leading-relaxed tabular-nums sm:flex-row sm:items-start"
    >
      {L.perLayer > 0 && <PalletLayerView pallet={pallet} unit={unit} className="self-center" />}
      <div className="min-w-0 space-y-1.5">
        <PalletAnswer perPallet={pallet.perPallet} notes={notes}>
          <p className="text-muted-foreground">Worked out: {worked}</p>
        </PalletAnswer>
        {L.oversize && (
          <p className="text-warning-ink">
            The {one} is bigger than the pallet with {inchesText(L.allowed)} in overhang: one a
            layer.
          </p>
        )}
        <p className="text-muted-foreground">
          Ships {pallet.folded ? "knocked down" : "flat"} {inchesText(pallet.piece.w)} ×{" "}
          {inchesText(pallet.piece.l)} in · load {inchesText(L.load.w)} × {inchesText(L.load.l)} ×{" "}
          {inchesText(L.loadHeight)} in high on a {inchesText(L.pallet.w)} ×{" "}
          {inchesText(L.pallet.l)} pallet, {overhangText(pallet)}
        </p>
        {pallet.perPallet > 0 && (
          <p>
            Truck: <b>{intText(t.pallets)} pallets</b> ({t.across} across × {t.along}
            {t.high > 1 ? `, ${t.high} high` : ""}) · <b>{intText(pallet.perTruck)}</b> {unit}
          </p>
        )}
        {pallet.perPallet > 0 && columns.length > 0 && (
          <ul aria-label="Pallets per quantity" className="space-y-0.5">
            {columns.map((c) => {
              const pallets = c.values.pallets;
              const loads = c.values.truckLoads;
              return (
                <li key={c.key}>
                  {intText(c.qty)} {unit}:{" "}
                  {typeof pallets === "number"
                    ? `${intText(pallets)} ${plural(pallets, "pallet")}`
                    : "—"}
                  {typeof loads === "number" ? `, ${truckLoadsText(loads)}` : ""}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
