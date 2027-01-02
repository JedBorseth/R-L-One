import {
  type CalcResult,
  inchesText,
  intText,
  layerPattern,
  type PalletFacts,
} from "@rl-one/domain/quoting";
import { type ReactNode, useMemo } from "react";
import { Shape } from "../parts.tsx";

/**
 * The pallet card under "Qty per pallet" (docs/quoting.md, "Pallets and trucks"): a top view
 * of one layer on the pallet, the quantity per pallet, the load, the truck, and the pallets
 * and truck loads each quantity column takes. None of it is a price, so it shows with no
 * truck rate typed. Partition quotes use its parts.
 */

export const plural = (n: number, one: string) => (n === 1 ? one : `${one}s`);

/** "0.05 truck", "1.74 trucks"; under 0.01 says so. */
const truckLoadsText = (n: number) => {
  if (n > 0 && n < 0.005) return "under 0.01 truck";
  const shown = n.toLocaleString("en-CA", { maximumFractionDigits: 2, minimumFractionDigits: 0 });
  return `${shown} ${n > 0 && n <= 1 ? "truck" : "trucks"}`;
};

/** Top view of one layer: the pallet's outline and the pieces on it, overhang and all. */
function PalletLayerView({
  pallet,
  unit,
}: {
  readonly pallet: PalletFacts;
  readonly unit: string;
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
      className="h-36 w-auto max-w-full shrink-0 self-center"
    >
      <g className="text-muted-foreground">
        <Shape opacity={0.12} width={P.w} height={P.l} />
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
          <Shape
            key={`${r.x}:${r.y}`}
            opacity={r.turned ? 0.2 : 0.1}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.l}
            strokeWidth={1.25}
          />
        ))}
      </g>
      {/* The pallet's edge on top of the pieces, so overhang shows. */}
      <rect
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
  ].filter((x) => x !== null);
  return parts.length ? parts.join(", ") : "no overhang";
};

/** "24 bundles of 25", or null when not bundled or not whole bundles. */
const bundlesText = (bundles: number | null, bundleQty: number) =>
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
 * The answer, "450 per pallet (30 bundles of 15)", with the working (`children`) behind a closed
 * "How" beside it (Trello card 59).
 */
export function PalletAnswer({
  pallet,
  children,
}: {
  readonly pallet: PalletFacts;
  readonly children: ReactNode;
}) {
  const notes = [
    pallet.typed ? "typed" : null,
    bundlesText(pallet.bundles, pallet.bundleQty),
  ].filter((x) => x !== null);
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <p>
        <b>{intText(pallet.perPallet)} per pallet</b>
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

/** A pallet seen from above with what is said of it, and the pallets each quantity takes. */
export function PalletPanel({
  label,
  pallet,
  drawn,
  columns,
  unit,
  children,
}: {
  readonly label: string;
  readonly pallet: PalletFacts;
  readonly drawn: boolean;
  readonly columns: CalcResult["columns"];
  /** "boxes". */
  readonly unit: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="bg-muted/60 flex flex-col gap-3 rounded-md p-3 text-xs leading-relaxed tabular-nums sm:flex-row sm:items-start"
    >
      {drawn && <PalletLayerView pallet={pallet} unit={unit} />}
      <div className="min-w-0 space-y-1.5">
        {children}
        {pallet.perPallet > 0 && columns.length > 0 && (
          <ul aria-label="Pallets per quantity" className="space-y-0.5">
            {columns.map(({ key, qty, values: { pallets, truckLoads } }) => (
              <li key={key}>
                {intText(qty)} {unit}:{" "}
                {typeof pallets === "number"
                  ? `${intText(pallets)} ${plural(pallets, "pallet")}`
                  : "—"}
                {typeof truckLoads === "number" ? `, ${truckLoadsText(truckLoads)}` : ""}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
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
  return (
    <PalletPanel
      label="Pallet and truck"
      pallet={pallet}
      drawn={L.perLayer > 0}
      columns={columns}
      unit={unit}
    >
      <PalletAnswer pallet={pallet}>
        <p className="text-muted-foreground">
          Worked out: {intText(L.perLayer)} per layer ({L.text}) × {intText(L.layers)}{" "}
          {plural(L.layers, "layer")} = {workedText(pallet)}
        </p>
      </PalletAnswer>
      {L.oversize && (
        <p className="text-warning-ink">
          The {one} is bigger than the pallet with {inchesText(L.allowed)} in overhang: one a layer.
        </p>
      )}
      <p className="text-muted-foreground">
        Ships {pallet.folded ? "knocked down" : "flat"} {inchesText(pallet.piece.w)} ×{" "}
        {inchesText(pallet.piece.l)} in · load {inchesText(L.load.w)} × {inchesText(L.load.l)} ×{" "}
        {inchesText(L.loadHeight)} in high on a {inchesText(L.pallet.w)} × {inchesText(L.pallet.l)}{" "}
        pallet, {overhangText(pallet)}
      </p>
      {pallet.perPallet > 0 && (
        <p>
          Truck: <b>{intText(t.pallets)} pallets</b> ({t.across} across × {t.along}
          {t.high > 1 ? `, ${t.high} high` : ""}) · <b>{intText(pallet.perTruck)}</b> {unit}
        </p>
      )}
    </PalletPanel>
  );
}
