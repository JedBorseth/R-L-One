import { useAtomValue } from "@effect/atom-react";
import type { PriceIncrease, PriceIncreaseImpact } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CircleAlertIcon, FactoryIcon, ScaleIcon, TrendingUpIcon } from "lucide-react";
import { EmptyMessage, Panel, StatCard } from "@/components/app/page";
import { CustomerLink } from "@/components/links";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatInteger, formatMoneyWhole } from "@/lib/format";
import { cn } from "@/lib/utils";
import { priceIncreaseImpactAtom } from "@/rpc/price-increases";
import { limitsText, pctText } from "./increase-meta";

/**
 * The impact check (docs/quoting.md, "Price increases"): what a customer increase brings in
 * a year on last year's sales, against the board cost increase it has to answer. For a
 * supplier increase, the yearly board cost it adds. The board cost is null for users without
 * `costs.view`: its card and the net are left out.
 */
export function ImpactPanel({
  increase,
  stale,
}: {
  readonly increase: PriceIncrease;
  /** The editor has unsaved changes: the impact is of the saved draft. */
  readonly stale?: boolean | undefined;
}) {
  const result = useAtomValue(priceIncreaseImpactAtom(increase.id));
  return AsyncResult.builder(result)
    .onInitial(() => <Skeleton className="h-[220px] rounded-xl" />)
    .onFailure(() => (
      <Panel>
        <EmptyMessage icon={CircleAlertIcon} title="Couldn't check the impact" />
      </Panel>
    ))
    .onSuccess((impact) =>
      increase.kind === "supplier" ? (
        <SupplierImpact impact={impact} increase={increase} />
      ) : (
        <CustomerImpact
          impact={impact}
          limited={limitsText(increase) !== ""}
          stale={stale ?? false}
        />
      ),
    )
    .render();
}

function SupplierImpact({
  impact,
  increase,
}: {
  readonly impact: PriceIncreaseImpact;
  readonly increase: PriceIncrease;
}) {
  if (impact.boardCostIncrease === null) return null;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard
          label="Board cost increase"
          icon={FactoryIcon}
          value={formatMoneyWhole(impact.boardCostIncrease)}
          footer={<span>a year, on what this supplier's board cost us in the last 12 months</span>}
        />
      </div>
      {!increase.recordOnly && (
        <Panel
          title="Grade prices"
          description={
            increase.status === "applied"
              ? "Each grade's prices before and after the increase, per MSF."
              : "What applying it now sets each grade's prices to, per MSF."
          }
        >
          {impact.grades.length === 0 ? (
            <EmptyMessage title="No grade prices change" />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Grade</TableHead>
                    {impact.tierLabels.map((t) => (
                      <TableHead key={t} className="text-right">
                        {t}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {impact.grades.map((g) => (
                    <TableRow key={g.gradeId}>
                      <TableCell className="font-medium">{g.label}</TableCell>
                      {impact.tierLabels.map((t, i) => {
                        const before = g.oldPrices[i] ?? null;
                        const after = g.newPrices[i] ?? null;
                        return (
                          <TableCell key={t} className="text-right whitespace-nowrap tabular-nums">
                            {before === null ? (
                              "—"
                            ) : (
                              <>
                                <span className="text-muted-foreground">{priceText(before)}</span>
                                {" → "}
                                {after === null ? "—" : priceText(after)}
                              </>
                            )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Panel>
      )}
    </>
  );
}

/** A book price: up to 4 decimals, as the book keeps it. */
const priceText = (v: number) =>
  v.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

function CustomerImpact({
  impact,
  limited,
  stale,
}: {
  readonly impact: PriceIncreaseImpact;
  /** It raises only some items, and the sales are those items' alone. */
  readonly limited: boolean;
  readonly stale: boolean;
}) {
  const sales = impact.rows.reduce((t, r) => t + r.annualSales, 0);
  const specs = impact.rows.reduce((t, r) => t + r.specCount, 0);
  const boardCost = impact.boardCostIncrease;
  const net = boardCost === null ? null : impact.totalRevenueIncrease - boardCost;
  const blended = sales > 0 ? (impact.totalRevenueIncrease / sales) * 100 : 0;
  return (
    <>
      <div className={cn("grid gap-4", net === null ? "sm:grid-cols-2" : "sm:grid-cols-3")}>
        <StatCard
          label="Revenue increase"
          icon={TrendingUpIcon}
          value={formatMoneyWhole(impact.totalRevenueIncrease)}
          footer={
            <span>
              a year on {formatMoneyWhole(sales)} of sales{limited ? " of these items" : ""} (last
              12 months)
              {sales > 0 ? `, ${pctText(blended)} blended` : ""}
            </span>
          }
        />
        {boardCost !== null && net !== null && (
          <>
            <StatCard
              label="Board cost increase"
              icon={FactoryIcon}
              value={formatMoneyWhole(boardCost)}
              footer={<span>a year, from supplier increases since the last customer increase</span>}
            />
            <StatCard
              label="Net"
              icon={ScaleIcon}
              value={
                <span className={cn(net >= 0 ? "text-success-ink" : "text-critical-ink")}>
                  {net >= 0 ? "+" : "−"}
                  {formatMoneyWhole(Math.abs(net))}
                </span>
              }
              footer={
                <span>
                  {net >= 0 ? "more than covers the board increase" : "short of the board increase"}
                </span>
              }
            />
          </>
        )}
      </div>
      <Panel
        title="Impact by customer"
        description={
          stale
            ? "Of the saved draft: save your changes to update it."
            : `Based on last year's invoiced sales${limited ? " of the items it raises" : ""}. If customers buy less after the increase, these shrink.`
        }
      >
        {impact.rows.length === 0 ? (
          <EmptyMessage title="No customers yet" description="Add the customers it covers." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead className="w-full">Name</TableHead>
                <TableHead className="text-right">Increase</TableHead>
                <TableHead className="text-right">Sales, 12 months</TableHead>
                <TableHead className="text-right">Revenue increase</TableHead>
                <TableHead className="text-right">Items raised</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {impact.rows.map((r) => (
                <TableRow key={r.customerCode}>
                  <TableCell>
                    <CustomerLink code={r.customerCode} />
                  </TableCell>
                  <TableCell className="font-medium">{r.customerName}</TableCell>
                  <TableCell className="text-right tabular-nums">{pctText(r.pct)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMoneyWhole(r.annualSales)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatMoneyWhole(r.revenueIncrease)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatInteger(r.specCount)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className="font-medium" colSpan={2}>
                  Total
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {/* A blended % needs sales to weigh by; with none it would read 0%. */}
                  {sales > 0 ? pctText(blended) : "—"}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatMoneyWhole(sales)}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">
                  {formatMoneyWhole(impact.totalRevenueIncrease)}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatInteger(specs)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        )}
      </Panel>
    </>
  );
}
