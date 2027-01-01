import { ADDER_ON_OPTIONS } from "@rl-one/domain/quoting";
import { PlusIcon } from "lucide-react";
import { condensedTable } from "@/components/data-table/condensed";
import { Button } from "@/components/ui/button";
import type { PriceTwin } from "@/lib/price-twin";
import { cn } from "@/lib/utils";
import { BlurCell, NumCell, SelectCell, TextCell } from "./cells";
import { applyRule, type DraftBody, newId, parseList, ruleText } from "./draft";
import { RemoveButton } from "./price-grid";

const PER = [
  { value: "msf", label: "per MSF" },
  { value: "medium", label: "per medium" },
  { value: "liner", label: "per liner" },
] as const;
const WALLS = [
  { value: "", label: "Any" },
  { value: "SW", label: "SW" },
  { value: "DW", label: "DW" },
] as const;

/** Liners, upgrades and extras priced on top of the base grid. */
export function AddersTable({
  body,
  currency,
  twin,
  edit,
}: {
  readonly body: DraftBody;
  readonly currency: string;
  /** The Canadian box beside each US$ price; null in a Canadian book. */
  readonly twin: PriceTwin | null;
  readonly edit: (fn: (body: DraftBody) => void) => void;
}) {
  const linerInGrades = body.linerInGrades ?? body.grades.some((g) => g.liner === "white");
  const onOptions = ADDER_ON_OPTIONS;
  return (
    <div className="space-y-3">
      {body.adders.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {linerInGrades
            ? "This supplier lists white-top grades in the base grid and publishes no adders."
            : "No adders."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table
            data-many-lines=""
            className={cn("min-w-full border-separate border-spacing-0 text-sm", condensedTable)}
          >
            <caption className="sr-only">Adders and upgrades, {currency}</caption>
            <thead>
              <tr className="text-muted-foreground text-xs [&>th]:border-b [&>th]:py-2 [&>th]:text-left [&>th]:font-medium">
                <th className="bg-card sticky left-0 z-10">Label</th>
                <th className="text-right">{currency}</th>
                <th>Applies when</th>
                <th>Charged</th>
                <th>Wall</th>
                <th title="Flutes it applies to (blank = every flute). A flute upcharge goes on every board in these flutes.">
                  Flutes
                </th>
                <th title="Outside liner the adder applies to: 26K (liner code), 36-42 (weight range), <=35, 43+">
                  Top liner rule
                </th>
                <th className="text-right">Set-up</th>
                <th>Note</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {body.adders.map((a, i) => {
                const set = (fn: (x: DraftBody["adders"][number]) => void) =>
                  edit((b) => fn(b.adders[i]!));
                return (
                  <tr key={a.id} className="[&>td]:border-b [&>td]:border-border/50 [&>td]:py-1">
                    <td className="bg-card sticky left-0 z-10">
                      <TextCell
                        label="Adder label"
                        value={a.label}
                        className="w-40 sm:w-56"
                        onChange={(v) =>
                          set((x) => {
                            x.label = v;
                          })
                        }
                      />
                    </td>
                    <td className="text-right">
                      {a.unit === "1000lf" ? (
                        <div className="flex items-center justify-end gap-1.5">
                          <span className="text-muted-foreground text-[11px] whitespace-nowrap">
                            per 1000 ft
                          </span>
                          <NumCell
                            label={`${a.label} per 1000 lineal ft`}
                            value={a.per1000lf}
                            twin={twin}
                            blank="0"
                            onChange={(v) =>
                              set((x) => {
                                if (v == null) delete x.per1000lf;
                                else x.per1000lf = v;
                              })
                            }
                          />
                        </div>
                      ) : (
                        <NumCell
                          label={`${a.label} per MSF`}
                          value={a.perMSF}
                          twin={twin}
                          blank="0"
                          allowBlank={false}
                          onChange={(v) =>
                            set((x) => {
                              x.perMSF = v ?? 0;
                            })
                          }
                        />
                      )}
                    </td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <SelectCell
                          label="Applies when"
                          value={a.on}
                          options={
                            onOptions.some((o) => o.value === a.on)
                              ? onOptions
                              : [...onOptions, { value: a.on, label: a.on }]
                          }
                          onChange={(v) =>
                            set((x) => {
                              x.on = v;
                            })
                          }
                        />
                        {a.variant && (
                          <span className="text-muted-foreground text-[11px]">{a.variant}</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <SelectCell
                        label="Charged"
                        value={a.per ?? "msf"}
                        options={PER}
                        onChange={(v) =>
                          set((x) => {
                            x.per = v;
                          })
                        }
                      />
                    </td>
                    <td>
                      <SelectCell
                        label="Wall"
                        value={a.wall ?? ""}
                        options={WALLS}
                        onChange={(v) =>
                          set((x) => {
                            if (v === "") delete x.wall;
                            else x.wall = v;
                          })
                        }
                      />
                    </td>
                    <td>
                      <BlurCell
                        label="Flutes"
                        placeholder="any"
                        className="w-20"
                        value={(a.flutes ?? []).join(",")}
                        onCommit={(v) =>
                          set((x) => {
                            const list = parseList(v, true);
                            if (list) x.flutes = list;
                            else delete x.flutes;
                          })
                        }
                      />
                    </td>
                    <td>
                      <BlurCell
                        label="Top liner rule"
                        placeholder="any grade"
                        value={ruleText(a)}
                        onCommit={(v) => set((x) => applyRule(x, v))}
                      />
                    </td>
                    <td className="text-right">
                      <NumCell
                        label="Set-up charge"
                        value={a.setup}
                        twin={twin}
                        blank="0"
                        className="w-20"
                        onChange={(v) =>
                          set((x) => {
                            if (v == null) delete x.setup;
                            else x.setup = v;
                          })
                        }
                      />
                    </td>
                    <td>
                      <TextCell
                        label="Note"
                        value={a.note ?? ""}
                        className="w-48"
                        onChange={(v) =>
                          set((x) => {
                            if (v === "") delete x.note;
                            else x.note = v;
                          })
                        }
                      />
                    </td>
                    <td>
                      <RemoveButton
                        label={`Remove ${a.label}`}
                        onClick={() =>
                          edit((b) => {
                            b.adders.splice(i, 1);
                          })
                        }
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            edit((b) => {
              b.adders.push({
                id: newId(
                  "a",
                  b.adders.map((x) => x.id),
                ),
                label: "New adder",
                on: "extra",
                perMSF: 0,
                per: "msf",
              });
            })
          }
        >
          <PlusIcon />
          Add adder
        </Button>
        <span className="text-muted-foreground text-xs">
          Top liner rule: <b>26K</b> = outside liner is 26K · <b>36-42</b> = 36–42# top liner ·{" "}
          <b>&lt;=35</b> · <b>43+</b> · blank = every grade. Flutes: <b>E</b> or <b>E,F</b> limits
          an adder to those flutes; a <b>Flute upcharge</b> is added to every board in its flutes.
        </span>
      </div>
    </div>
  );
}
