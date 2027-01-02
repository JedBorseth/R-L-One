import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  DELIVERY_KIND_LABELS,
  type ExpectedDelivery,
  type IsoDate,
  poLineItemCode,
  supplierPoRef,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, TriangleAlertIcon } from "lucide-react";
import { useMemo } from "react";
import { StatusBadge } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { addDays, date, formatNumber } from "@/lib/format";
import { useToday } from "@/lib/today";
import { useTouchScreen } from "@/lib/touch-screen";
import { deliveryUnit } from "@/lib/units";
import { expectedDeliveriesAtom } from "@/rpc/expected-deliveries";
import {
  arrange,
  groupTitle,
  PART_LABELS,
  STATUS_TONES,
  statusLabel,
  totalsText,
  unloadText,
  whatText,
} from "./model";
import { ReceiveButton } from "./receive-button";

/**
 * Expected deliveries on a tablet for the forklift drivers: today (with anything late) and
 * tomorrow, in large text, with no prices. Whoever may book goods in gets a Receive button on
 * each line; nobody changes an ETA here.
 */
export function ForkliftScreen() {
  useTouchScreen();
  const access = useAccess();
  const canReceive = access.can("goods.receive") && access.canCall("getPurchaseOrder");
  const today = useToday();
  const tomorrow = addDays(today, 1);
  const atom = expectedDeliveriesAtom({ to: tomorrow as IsoDate });
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  // After a failed refresh the last list that loaded stays up, with a note above it.
  const rows = Option.getOrNull(AsyncResult.value(result));
  const failed = AsyncResult.isFailure(result);
  const { todays, tomorrows } = useMemo(() => {
    const list = rows ? arrange(rows, today, "eta") : [];
    return {
      todays: list.filter((d) => d.etaOn !== null && d.etaOn <= today),
      tomorrows: list.filter((d) => d.etaOn === tomorrow),
    };
  }, [rows, today, tomorrow]);

  return (
    <main className="bg-background min-h-dvh p-4 text-lg sm:p-6">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <Button variant="outline" size="lg" asChild>
          {/* The arrow alone, which a message beside it does not cover. */}
          <Link to="/expected-deliveries" aria-label="Back">
            <ArrowLeftIcon />
          </Link>
        </Button>
        <h1 className="text-2xl font-semibold sm:text-3xl">Deliveries coming in</h1>
        <span className="text-muted-foreground ml-auto">{date(today)}</span>
      </header>
      {failed && (
        <div
          role="alert"
          className="bg-warning-soft text-warning-ink mb-4 flex flex-wrap items-center gap-3 rounded-xl px-4 py-3"
        >
          <span>
            {rows === null
              ? `Couldn't load the deliveries. ${AsyncResult.isFailure(result) ? describeCause(result.cause) : ""}`
              : "Couldn't refresh the deliveries: this is the last list that loaded."}
          </span>
          <Button variant="outline" size="lg" onClick={refresh}>
            Try again
          </Button>
        </div>
      )}
      {rows === null ? (
        failed ? null : (
          <Skeleton className="h-[60dvh] rounded-xl" />
        )
      ) : (
        <div className="space-y-8">
          <DaySection
            title={`Today · ${date(today)}`}
            rows={todays}
            today={today}
            canReceive={canReceive}
          />
          <DaySection
            title={groupTitle(tomorrow, today, tomorrow)}
            rows={tomorrows}
            today={today}
            canReceive={canReceive}
          />
        </div>
      )}
    </main>
  );
}

function DaySection({
  title,
  rows,
  today,
  canReceive,
}: {
  readonly title: string;
  readonly rows: ReadonlyArray<ExpectedDelivery>;
  readonly today: string;
  readonly canReceive: boolean;
}) {
  return (
    <section aria-label={title}>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-4">
        <h2 className="text-xl font-semibold sm:text-2xl">{title}</h2>
        <span className="text-muted-foreground text-base">
          {rows.length === 0 ? "Nothing expected" : totalsText(rows)}
        </span>
      </div>
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-left">
            <thead className="bg-muted/50 text-muted-foreground text-sm">
              <tr>
                <th className="px-3 py-2 font-medium">When</th>
                <th className="px-3 py-2 font-medium">From</th>
                <th className="px-3 py-2 font-medium">What</th>
                <th className="px-3 py-2 text-right font-medium">How many</th>
                <th className="px-3 py-2 text-right font-medium">Pallets</th>
                <th className="hidden px-3 py-2 font-medium xl:table-cell">Unload to</th>
                <th className="hidden px-3 py-2 font-medium 2xl:table-cell">For job</th>
                {canReceive && <th className="hidden px-3 py-2 md:table-cell" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.poLineId} className="border-t align-middle">
                  <td className="px-3 py-3 font-semibold whitespace-nowrap">
                    {d.etaOn !== null && d.etaOn < today ? (
                      <span className="text-critical-ink">Late · {date(d.etaOn)}</span>
                    ) : d.etaPart ? (
                      PART_LABELS[d.etaPart]
                    ) : (
                      "Any time"
                    )}
                    <div className="mt-1">
                      <StatusBadge tone={STATUS_TONES[d.status]}>
                        {statusLabel(d.status)}
                      </StatusBadge>
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-semibold">{d.supplierName}</div>
                    <div className="text-muted-foreground text-base">
                      PO {d.poNo}/{d.lineNo}
                      {d.ourPickup ? " · our pickup" : ""}
                      {poLineItemCode(d) !== null && (
                        <div>Tag {supplierPoRef(d.poNo, poLineItemCode(d))}</div>
                      )}
                    </div>
                    {/* On a phone the button goes under the supplier, so it is always on screen. */}
                    {canReceive && (
                      <div className="mt-2 md:hidden">
                        <ReceiveButton poNo={d.poNo} size="lg" />
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <div className="font-semibold">{whatText(d)}</div>
                    {d.kind !== "sheets" && (
                      <div className="text-muted-foreground text-base">
                        {DELIVERY_KIND_LABELS[d.kind]}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right font-semibold tabular whitespace-nowrap">
                    {formatNumber(d.outstandingQty)}{" "}
                    <span className="text-muted-foreground text-base font-normal">
                      {deliveryUnit(d, d.outstandingQty)}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right font-semibold tabular">
                    {d.pallets === null ? "—" : d.palletsSet ? d.pallets : `~${d.pallets}`}
                  </td>
                  <td className="hidden px-3 py-3 xl:table-cell">
                    {unloadText(d) || (
                      <span className="text-muted-foreground">
                        {d.jobMachineCode ? `${d.jobMachineCode}?` : "—"}
                      </span>
                    )}
                  </td>
                  <td className="hidden px-3 py-3 2xl:table-cell">
                    {d.worksOrderNo === null ? (
                      "—"
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        {d.worksOrderNo}
                        {d.jobRunOn && (
                          <span className="text-muted-foreground text-base">
                            runs {date(d.jobRunOn)}
                          </span>
                        )}
                        {d.afterJobRun && (
                          <TriangleAlertIcon
                            className="text-warning-ink size-5"
                            aria-label="After the job's run date"
                          />
                        )}
                      </span>
                    )}
                  </td>
                  {canReceive && (
                    <td className="hidden px-3 py-3 text-right md:table-cell">
                      <ReceiveButton poNo={d.poNo} size="lg" />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
