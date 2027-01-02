import type { RollGrade, RollSupplierRule } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import type { Column } from "@/components/data-table";
import { SupplierLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import {
  AddButton,
  column,
  figures,
  ListOf,
  mono,
  oneLine,
  statusColumn,
  supplierColumn,
  useRowDialog,
} from "@/components/setup/setup-parts";
import { formatRollWidth } from "@/components/stock/roll-figures";
import { useAccess } from "@/lib/access";
import { formatInteger, formatNumber, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { rollGradesAtom, rollSupplierRulesAtom } from "@/rpc/roll-stock";

const RollSupplierRuleDialog = openedLater(() =>
  import("@/components/stock/roll-grade-dialog").then((m) => m.RollSupplierRuleDialog),
);
const RollGradeDialog = openedLater(() =>
  import("@/components/stock/roll-grade-dialog").then((m) => m.RollGradeDialog),
);

/**
 * The grades of roll RL buys (Trello card 72): basis weight and caliper turn a roll's weight into
 * square and linear feet.
 */
export const Route = createFileRoute("/_staff/setup/roll-grades")({ component: RollGradesPage });

const gradeColumns: ReadonlyArray<Column<RollGrade>> = [
  column("Code", (g) => g.code, mono),
  column("Description", (g) => g.description, oneLine, { priority: 2 }),
  figures("Basis weight (lb / 1,000 sq ft)", (g) => g.lbPerMsf, formatNumber),
  figures("Caliper (pt)", (g) => g.caliperPt, formatNumber, { priority: 3 }),
  column("Grain", (g) => (g.directional ? "Directional" : "Either way"), text, { priority: 2 }),
  {
    header: "Supplier",
    cell: (g) =>
      g.supplierCode === null ? (
        "—"
      ) : (
        <OneLine text={g.supplierName ?? g.supplierCode}>
          <SupplierLink code={g.supplierCode}>{g.supplierName ?? g.supplierCode}</SupplierLink>
        </OneLine>
      ),
    sort: (g) => g.supplierName ?? g.supplierCode,
  },
  {
    header: "Widths stocked",
    className: fillColumn,
    cell: (g) => (
      <OneLine fill>
        {g.widths
          .map(
            (w) =>
              `${formatRollWidth(w.widthIn)} (min ${w.minRolls}, ${formatInteger(w.rollLbs)} lb a roll)`,
          )
          .join(", ")}
      </OneLine>
    ),
  },
  figures("Roll parts", (g) => g.rollParts, formatInteger, { priority: 3 }),
  statusColumn,
];

const ruleColumns: ReadonlyArray<Column<RollSupplierRule>> = [
  supplierColumn,
  {
    header: "Full truck (rolls)",
    cell: (r) => (
      <span>
        {formatInteger(r.minRolls)}
        {!r.saved && <span className="text-muted-foreground"> (default)</span>}
      </span>
    ),
    sort: (r) => r.minRolls,
    numeric: true,
  },
  column(
    "Most rolls",
    (r) => r.maxRolls,
    (rolls) => (rolls === null ? "No limit" : formatInteger(rolls)),
    { numeric: true },
  ),
  column(
    "Weight limit",
    (r) => r.maxLbs,
    (lbs) => (lbs === null ? "No limit" : `${formatInteger(lbs)} lb`),
    { numeric: true },
  ),
  {
    header: "Widths stocked",
    cell: (r) => <OneLine fill>{r.widths.join(", ")}</OneLine>,
    className: fillColumn,
  },
];

function RollGradesPage() {
  const canEdit = useAccess().canCall("upsertRollGrade");
  const grade = useRowDialog<RollGrade>();
  const rule = useRowDialog<RollSupplierRule>();

  return (
    <Page
      title="Roll grades"
      history="rollGrades"
      description="Masonite and chipboard rolls: each grade's basis weight and caliper, the widths stocked with their minimums, and how each supplier's truck is ordered."
      actions={canEdit && <AddButton onClick={grade.add}>New roll grade</AddButton>}
    >
      <RollGradeDialog open={grade.open} grade={grade.row} onOpenChange={grade.onOpenChange} />
      <RollSupplierRuleDialog open={rule.open} rule={rule.row} onOpenChange={rule.onOpenChange} />
      <Section
        title="Roll grades"
        description="The basis weight (pounds per 1,000 sq ft) turns each roll's weight into square feet and linear feet. Tons are short tons of 2,000 lb."
      >
        <ListOf
          atom={rollGradesAtom}
          columns={gradeColumns}
          rowKey={(g) => g.id}
          onEdit={canEdit && grade.edit}
          empty={
            <span>
              No roll grades yet. Add each grade you buy on the roll: its code as items name it, the
              basis weight in pounds per 1,000 sq ft and the caliper from the mill's spec sheet, the
              supplier, and the widths you stock with the least to keep on hand and what a full roll
              weighs.
            </span>
          }
        />
      </Section>
      <Section
        title="Truck rules per supplier"
        description="A full truck is the minimum order in rolls (22 until you change it); a truck limited by count or weight gets a maximum."
        actions={
          canEdit && (
            <AddButton variant="outline" onClick={rule.add}>
              Supplier rules
            </AddButton>
          )
        }
      >
        <ListOf
          atom={rollSupplierRulesAtom}
          columns={ruleColumns}
          rowKey={(r) => r.supplierCode}
          onEdit={canEdit && rule.edit}
          empty="No roll suppliers yet: name a supplier on a roll grade, or add its rules."
        />
      </Section>
    </Page>
  );
}
