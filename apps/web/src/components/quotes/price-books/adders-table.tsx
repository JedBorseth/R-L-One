import { ADDER_ON_OPTIONS } from "@rl-one/domain/quoting";
import {
  AddRow,
  BlurCell,
  FlutesCell,
  NumCell,
  RemoveButton,
  SelectCell,
  TextCell,
  WallCell,
  WideTable,
} from "./cells";
import { applyRule, newId, rowsIn, ruleText, type TableProps } from "./draft";

const WHEN = ADDER_ON_OPTIONS.map((o) => [o.value, o.label] as const);

const PER = [
  ["msf", "per MSF"],
  ["medium", "per medium"],
  ["liner", "per liner"],
] as const;

export function AddersTable({ body, currency, twin, edit }: TableProps) {
  const linerInGrades = body.linerInGrades ?? body.grades.some((g) => g.liner === "white");
  const adders = rowsIn(edit, "adders");
  return (
    <div className="space-y-3">
      {body.adders.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {linerInGrades
            ? "This supplier lists white-top grades in the base grid and publishes no adders."
            : "No adders."}
        </p>
      ) : (
        <WideTable caption={<>Adders and upgrades, {currency}</>}>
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
            {body.adders.map((a, i) => (
              <tr key={a.id} className="[&>td]:border-b [&>td]:border-border/50 [&>td]:py-1">
                <td className="bg-card sticky left-0 z-10">
                  <TextCell
                    label="Adder label"
                    value={a.label}
                    className="w-40 sm:w-56"
                    onChange={(label) => adders.set(i, { label })}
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
                        onChange={(v) => adders.set(i, { per1000lf: v ?? undefined })}
                      />
                    </div>
                  ) : (
                    <NumCell
                      label={`${a.label} per MSF`}
                      value={a.perMSF}
                      twin={twin}
                      blank="0"
                      allowBlank={false}
                      onChange={(v) => adders.set(i, { perMSF: v ?? 0 })}
                    />
                  )}
                </td>
                <td>
                  <div className="flex items-center gap-1.5">
                    <SelectCell
                      label="Applies when"
                      value={a.on}
                      options={WHEN.some(([on]) => on === a.on) ? WHEN : [...WHEN, [a.on, a.on]]}
                      onChange={(on) => adders.set(i, { on })}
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
                    onChange={(per) => adders.set(i, { per })}
                  />
                </td>
                <td>
                  <WallCell wall={a.wall} onChange={(wall) => adders.set(i, { wall })} />
                </td>
                <td>
                  <FlutesCell
                    flutes={a.flutes}
                    onCommit={(list) => adders.set(i, { flutes: list ?? undefined })}
                  />
                </td>
                <td>
                  <BlurCell
                    label="Top liner rule"
                    placeholder="any grade"
                    value={ruleText(a)}
                    onCommit={(v) => edit((b) => applyRule(b.adders[i]!, v))}
                  />
                </td>
                <td className="text-right">
                  <NumCell
                    label="Set-up charge"
                    value={a.setup}
                    twin={twin}
                    blank="0"
                    className="w-20"
                    onChange={(v) => adders.set(i, { setup: v ?? undefined })}
                  />
                </td>
                <td>
                  <TextCell
                    label="Note"
                    value={a.note ?? ""}
                    className="w-48"
                    onChange={(v) => adders.set(i, { note: v || undefined })}
                  />
                </td>
                <td>
                  <RemoveButton label={`Remove ${a.label}`} onClick={() => adders.drop(i)} />
                </td>
              </tr>
            ))}
          </tbody>
        </WideTable>
      )}
      <AddRow
        label="Add adder"
        hint={
          <>
            Top liner rule: <b>26K</b> = outside liner is 26K · <b>36-42</b> = 36–42# top liner ·{" "}
            <b>&lt;=35</b> · <b>43+</b> · blank = every grade. Flutes: <b>E</b> or <b>E,F</b> limits
            an adder to those flutes; a <b>Flute upcharge</b> is added to every board in its flutes.
          </>
        }
        onAdd={() =>
          adders.add({
            id: newId("a", body.adders),
            label: "New adder",
            on: "extra",
            perMSF: 0,
            per: "msf",
          })
        }
      />
    </div>
  );
}
