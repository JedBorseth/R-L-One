import { fluteMismatch, type SpecDetail } from "@rl-one/domain";
import { BOUGHT_TO_SIZE } from "@rl-one/domain/quoting";
import { CheckCircle2Icon, CircleAlertIcon, TriangleAlertIcon } from "lucide-react";
import { Panel } from "@/components/app/page";
import { formatInteger, priceEach } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * What a spec still lacks before it is approved. OrderlineBOX approves a spec as a price
 * decision only (docs/functional/01-sales-estimating.md 2.9), and the server refuses
 * approval only without a price at every break, or while an item AI read from a file is not
 * checked yet. Description, size, board, route and pallet quantity are
 * warnings: a spec without them approves, but its jobs cannot be bought for, planned or
 * palletised. A bought-in spec has no board or route of ours.
 */
export interface Readiness {
  readonly key:
    | "ai"
    | "description"
    | "price"
    | "cost"
    | "flute"
    | "size"
    | "board"
    | "route"
    | "pallet";
  readonly label: string;
  readonly ok: boolean;
  /** True when the server refuses approval without it. */
  readonly blocks: boolean;
  readonly why: string;
}

/**
 * The breaks that sell for less than they cost, of those with both on file (`costs.view` and
 * `prices.view`). Compared per 1,000, to the cent.
 */
export const breaksBelowCost = <
  B extends { readonly priceEach?: number | null; readonly totalCostPer1000?: number | null },
>(
  breaks: ReadonlyArray<B>,
): ReadonlyArray<B> =>
  breaks.filter(
    ({ priceEach: price, totalCostPer1000: cost }) =>
      price != null && cost != null && Math.round(price * 100_000) < Math.round(cost * 100),
  );

/** "500 sells at $2.250 and costs $3.100", for each break below its cost. */
export const belowCostText = (
  breaks: ReadonlyArray<{
    readonly quantity: number;
    readonly priceEach?: number | null;
    readonly totalCostPer1000?: number | null;
  }>,
) =>
  `${breaks
    .map(
      (b) =>
        `${formatInteger(b.quantity)} sells at $${priceEach(b.priceEach, 1)} each and costs $${priceEach((b.totalCostPer1000 ?? 0) / 1000, 1)}`,
    )
    .join("; ")}.`;

export const specReadiness = (
  spec: SpecDetail,
  { seesPrices }: { readonly seesPrices: boolean },
): ReadonlyArray<Readiness> => {
  // Without `prices.view` the server blanks the prices: only the breaks themselves show.
  const priced =
    spec.qtyBreaks.length > 0 && (!seesPrices || spec.qtyBreaks.every((b) => b.priceEach !== null));
  const checks: Array<Readiness> = [];
  // An item AI read from a file is approved once someone has checked it against the file.
  if (spec.aiConversion !== null) {
    checks.push({
      key: "ai",
      label: "Checked after AI conversion",
      ok: spec.aiConversion.reviewedAt !== null,
      blocks: true,
      why: "AI read this item from a file. Check it against the file and mark it checked.",
    });
  }
  checks.push({
    key: "description",
    label: "Description",
    ok: spec.description.trim() !== "",
    blocks: false,
    why: "No description: orders, the job sheet and the invoice name the item without one.",
  });
  checks.push({
    key: "price",
    label: "A price at every quantity break",
    ok: priced,
    blocks: true,
    why:
      spec.qtyBreaks.length === 0
        ? "No price breaks yet. An item is approved at its prices."
        : "A break has no price. An item is approved at its prices.",
  });
  const belowCost = breaksBelowCost(spec.qtyBreaks);
  if (belowCost.length > 0) {
    checks.push({
      key: "cost",
      label: "A price below its cost",
      ok: false,
      blocks: false,
      why: belowCostText(belowCost),
    });
  }
  const flutes = spec.boughtIn ? null : fluteMismatch(spec.flutes);
  if (flutes !== null) {
    checks.push({
      key: "flute",
      label: "Style and board of one flute",
      ok: false,
      blocks: false,
      why: `${flutes} The blank and its scores are worked out for the style's: change the style or the board.`,
    });
  }
  if (!spec.boughtIn) {
    checks.push(
      {
        key: "size",
        label: "Size",
        // A flat piece has no depth.
        ok: spec.length16ths > 0 && spec.width16ths > 0,
        blocks: false,
        why: "No length or width: the job sheet has no box size to make it to.",
      },
      {
        key: "board",
        label: "Board",
        ok: spec.supplierMaterialId !== null || spec.stockBoardPartId !== null,
        blocks: false,
        why: "No board: its jobs never show on Board to order.",
      },
      {
        key: "route",
        label: "Route",
        // A piece bought cut to size has none on purpose.
        ok: spec.route.length > 0 || spec.jobNotes.includes(BOUGHT_TO_SIZE),
        blocks: false,
        why: "No route: its jobs have no steps, so Planning never sees them.",
      },
    );
  }
  checks.push({
    key: "pallet",
    label: "Pallet quantity",
    ok: spec.palletQty > 0,
    blocks: false,
    why: "No pallet quantity: stock and labels cannot be split into pallets.",
  });
  return checks;
};

/** The latest version of a current spec, pending or unapproved: its design can change. */
export const isSpecEditable = (spec: SpecDetail) =>
  !spec.archived &&
  spec.versionNo === spec.latestVersion &&
  (spec.status === "pending" || spec.status === "unapproved");

/** The checklist on the spec page while the spec waits for approval. */
export function SpecReadinessPanel({ checks }: { readonly checks: ReadonlyArray<Readiness> }) {
  const missing = checks.filter((c) => !c.ok);
  return (
    <Panel
      title="Before approval"
      description={
        missing.length === 0
          ? "Everything a job needs is on the item."
          : `${missing.length} thing${missing.length === 1 ? "" : "s"} still missing`
      }
    >
      <ul className="space-y-2.5" aria-label="Before approval">
        {checks.map((c) => {
          const Icon = c.ok ? CheckCircle2Icon : c.blocks ? CircleAlertIcon : TriangleAlertIcon;
          return (
            <li key={c.key} className="flex items-start gap-2.5 text-sm">
              <Icon
                className={cn(
                  "mt-0.5 size-4 shrink-0",
                  c.ok ? "text-success-ink" : c.blocks ? "text-critical-ink" : "text-warning-ink",
                )}
                aria-hidden
              />
              <div className="min-w-0">
                <div className={cn("font-medium", c.ok && "text-muted-foreground font-normal")}>
                  {c.label}
                  <span className="sr-only">{c.ok ? ": done" : ": missing"}</span>
                </div>
                {!c.ok && <p className="text-muted-foreground text-xs">{c.why}</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
