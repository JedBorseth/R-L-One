import { useAtomSet } from "@effect/atom-react";
import { IsoDate, LB_PER_TON, type RollOrderLine, type RollOrderProposal } from "@rl-one/domain";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { AlertCircleIcon, AlertTriangleIcon, PackageIcon, SettingsIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { Page, Section } from "@/components/page";
import { ToOrderTabs } from "@/components/purchasing/to-order-tabs";
import { QueryView } from "@/components/query-view";
import { formatRollWidth, formatTons } from "@/components/stock/roll-figures";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { useReportEditing } from "@/lib/editing";
import { describeExit } from "@/lib/errors";
import { formatInteger, formatMoneyIn, moneyUnit } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { cn } from "@/lib/utils";
import { raiseRollStockOrderAtom, rollStockKeys, rollStockToOrderAtom } from "@/rpc/roll-stock";

/**
 * Roll stock to order (Trello card 72): for each roll supplier, what each stocked width is short
 * (open job demand plus its minimum, less on hand and on order) and a full truck proposed:
 * shortages first, then the most-used widths up to the truck's minimum, within its maximum.
 * The buyer edits the rolls and raises one roll PO per supplier; goods in books each roll in at
 * its actual weight.
 */
export const Route = createFileRoute("/_staff/stock/rolls-to-order")({
  component: RollsToOrderPage,
});

const toIsoDate = Schema.decodeUnknownSync(IsoDate);
const lineKey = (l: RollOrderLine) => `${l.grade}|${l.widthIn}`;
const tonsOfLbs = (lbs: number) => formatTons(lbs / LB_PER_TON);

function RollsToOrderPage() {
  return (
    <Page
      tabs={<ToOrderTabs current="rolls" />}
      title="Roll stock to order"
      description="A full truck for each roll supplier: what each width is short first, then the most-used widths. Edit the rolls, then raise one roll PO."
      actions={
        <Button asChild size="sm" variant="outline" className="h-8">
          <Link to="/stock/rolls">
            <PackageIcon />
            Roll stock
          </Link>
        </Button>
      }
    >
      <QueryView atom={rollStockToOrderAtom}>
        {(proposals) =>
          proposals.length === 0 ? (
            <Section title="No roll suppliers">
              <p className="text-muted-foreground text-sm">
                Name the supplier on each roll grade in Setup, Roll grades, with the widths you
                stock, their minimums and what a full roll weighs.{" "}
                <Link to="/setup/roll-grades" className="underline">
                  <SettingsIcon className="inline size-3.5" /> Roll grades
                </Link>
              </p>
            </Section>
          ) : (
            proposals.map((p) => <SupplierTruck key={p.supplierCode} proposal={p} />)
          )
        }
      </QueryView>
    </Page>
  );
}

function SupplierTruck({ proposal }: { readonly proposal: RollOrderProposal }) {
  const id = useId();
  const canRaise = useAccess().canCall("raiseRollStockOrder");
  const raise = useAtomSet(raiseRollStockOrderAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [price, setPrice] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = Object.keys(edits).length > 0 || price !== "" || dueOn !== "";
  useHoldLiveUpdates(dirty);
  useReportEditing(dirty);

  const rollsOf = (l: RollOrderLine) => {
    const typed = edits[lineKey(l)];
    if (typed === undefined) return l.rolls;
    const n = Number(typed);
    return Number.isInteger(n) && n >= 0 ? n : Number.NaN;
  };
  const rolls = proposal.lines.map(rollsOf);
  const valid = rolls.every((n) => Number.isFinite(n));
  const totalRolls = valid ? rolls.reduce((s, n) => s + n, 0) : 0;
  const totalLbs = valid ? proposal.lines.reduce((s, l, i) => s + rolls[i]! * l.rollLbs, 0) : 0;
  const overRolls = proposal.maxRolls !== null && totalRolls > proposal.maxRolls;
  const overLbs = proposal.maxLbs !== null && totalLbs > proposal.maxLbs;
  const underTruck = totalRolls > 0 && totalRolls < proposal.minRolls;

  const submit = async () => {
    setError(null);
    if (!valid) return setError("Rolls are whole numbers");
    const lines = proposal.lines
      .map((l, i) => ({ grade: l.grade, widthIn: l.widthIn, rolls: rolls[i]! }))
      .filter((l) => l.rolls > 0);
    if (lines.length === 0) return setError("Order at least one roll");
    const perTon = price.trim() === "" ? undefined : Number(price.replace(/[$,]/g, ""));
    if (perTon !== undefined && !(Number.isFinite(perTon) && perTon >= 0)) {
      return setError("Enter the price per ton, or leave it blank for the last price paid");
    }
    setBusy(true);
    const exit = await raise({
      payload: {
        supplierCode: proposal.supplierCode,
        lines,
        ...(perTon === undefined ? {} : { pricePerTon: perTon }),
        ...(dueOn ? { dueOn: toIsoDate(dueOn) } : {}),
      },
      reactivityKeys: rollStockKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Roll PO ${exit.value.poNo} raised for ${proposal.supplierName}`);
      setEdits({});
      setPrice("");
      setDueOn("");
      void navigate({ to: "/purchasing/$poNo", params: { poNo: String(exit.value.poNo) } });
    } else {
      setError(describeExit(exit));
    }
  };

  const warnings = [
    ...(underTruck ? ["Short of a full truck."] : []),
    ...(overRolls ? ["More rolls than the truck takes."] : []),
    ...(overLbs ? ["Heavier than the truck's weight limit."] : []),
  ];

  return (
    <Section
      title={proposal.supplierName}
      description={`A full truck is ${formatInteger(proposal.minRolls)} rolls${
        proposal.maxRolls === null ? "" : `, at most ${formatInteger(proposal.maxRolls)}`
      }${proposal.maxLbs === null ? "" : `, up to ${formatInteger(proposal.maxLbs)} lb`}.`}
      actions={
        proposal.shortWidths > 0 ? (
          <StatusBadge tone="warning">
            {proposal.shortWidths} {proposal.shortWidths === 1 ? "width" : "widths"} short
          </StatusBadge>
        ) : (
          <StatusBadge tone="success">Nothing short</StatusBadge>
        )
      }
    >
      {proposal.lines.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          No widths stocked from this supplier: add them to its grades in Setup, Roll grades.
        </p>
      ) : (
        <div className="grid gap-4">
          <div className="overflow-x-auto">
            <table
              className={cn("w-full text-sm", condensedTable)}
              aria-label={`Rolls to order from ${proposal.supplierName}`}
            >
              <thead className="text-muted-foreground border-b text-xs">
                <tr>
                  <th className="py-2 pr-3 text-left font-medium">Grade</th>
                  <th className="py-2 pr-3 text-right font-medium">Width</th>
                  <th className="py-2 pr-3 text-right font-medium">On hand</th>
                  <th className="py-2 pr-3 text-right font-medium">On order</th>
                  <th className="py-2 pr-3 text-right font-medium">Job demand</th>
                  <th className="py-2 pr-3 text-right font-medium">Min (rolls)</th>
                  <th className="py-2 pr-3 text-right font-medium">Short (rolls)</th>
                  <th className="py-2 pr-3 text-right font-medium">To fill the truck</th>
                  <th className="py-2 pr-3 text-right font-medium">Rolls to order</th>
                  <th className="py-2 text-right font-medium">Weight</th>
                </tr>
              </thead>
              <tbody className="tabular">
                {proposal.lines.map((l, i) => (
                  <tr key={lineKey(l)} className="border-b last:border-0">
                    <td className="py-1.5 pr-3 font-mono">{l.grade}</td>
                    <td className="py-1.5 pr-3 text-right">{formatRollWidth(l.widthIn)}</td>
                    <td className="py-1.5 pr-3 text-right">{tonsOfLbs(l.onHandLbs)}</td>
                    <td className="py-1.5 pr-3 text-right">
                      {l.onOrderLbs > 0 ? tonsOfLbs(l.onOrderLbs) : "—"}
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      {l.demandLbs > 0 ? tonsOfLbs(l.demandLbs) : "—"}
                    </td>
                    <td className="py-1.5 pr-3 text-right">{formatInteger(l.minRolls)}</td>
                    <td className="py-1.5 pr-3 text-right">
                      {l.shortRolls > 0 ? (
                        <span className="text-warning-ink font-medium">{l.shortRolls}</span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="text-muted-foreground py-1.5 pr-3 text-right">
                      {l.topUpRolls > 0 && edits[lineKey(l)] === undefined ? l.topUpRolls : "—"}
                    </td>
                    <td className="py-1.5 pr-3 text-right">
                      <Input
                        aria-label={`Rolls of ${l.grade} ${formatRollWidth(l.widthIn)}`}
                        className="ml-auto h-8 w-20 text-right"
                        inputMode="numeric"
                        disabled={!canRaise}
                        value={edits[lineKey(l)] ?? String(l.rolls)}
                        onChange={(e) =>
                          setEdits((prev) => ({ ...prev, [lineKey(l)]: e.target.value }))
                        }
                      />
                    </td>
                    <td className="py-1.5 text-right">
                      {Number.isFinite(rolls[i]) ? tonsOfLbs(rolls[i]! * l.rollLbs) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-medium">
                  <td className="pt-2" colSpan={8}>
                    Truck
                  </td>
                  <td
                    className="pt-2 pr-3 text-right"
                    data-testid={`truck-rolls-${proposal.supplierCode}`}
                  >
                    {valid ? `${formatInteger(totalRolls)} rolls` : "—"}
                  </td>
                  <td className="pt-2 text-right">
                    {valid ? `${tonsOfLbs(totalLbs)} (${formatInteger(totalLbs)} lb)` : "—"}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          {warnings.length > 0 && (
            <ul className="text-warning-ink grid gap-1 text-sm">
              {warnings.map((w) => (
                <li key={w} className="flex items-start gap-2">
                  <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
                  {w}
                </li>
              ))}
            </ul>
          )}
          {canRaise && (
            <div className="flex flex-wrap items-end gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor={`${id}-price`}>
                  Price per ton ({moneyUnit(proposal.currencyCode)})
                </Label>
                <Input
                  id={`${id}-price`}
                  className="h-8 w-36"
                  inputMode="decimal"
                  placeholder={lastPriceHint(proposal)}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor={`${id}-due`}>Due</Label>
                <Input
                  id={`${id}-due`}
                  type="date"
                  className="h-8 w-40"
                  value={dueOn}
                  onChange={(e) => setDueOn(e.target.value)}
                />
              </div>
              {dirty && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEdits({});
                    setPrice("");
                    setDueOn("");
                  }}
                >
                  Back to the proposal
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                className="ml-auto"
                disabled={busy || !valid || totalRolls === 0}
                onClick={() => void submit()}
              >
                Raise roll PO
              </Button>
            </div>
          )}
          {error && (
            <div
              role="alert"
              className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
            >
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
              {error}
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

/** "Last $1,234.00" when every width's last price is the same, else a general hint. */
const lastPriceHint = (p: RollOrderProposal) => {
  const prices = [
    ...new Set(p.lines.map((l) => l.lastPricePerTon).filter((v): v is number => v !== null)),
  ];
  return prices.length === 1
    ? `Last ${formatMoneyIn(prices[0]!, p.currencyCode)}`
    : "Last price paid";
};
