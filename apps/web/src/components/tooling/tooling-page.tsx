import { useAtomValue } from "@effect/atom-react";
import type { Tooling, ToolingCondition, ToolingKind, ToolingSpecUse } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Code, Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { PurchaseOrderLink, SpecLink } from "@/components/links";
import { Difference } from "@/components/purchasing/tooling-po";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { date, formatMoney, label, text } from "@/lib/format";
import { sizeInches } from "@/lib/units";
import { toolingListAtom } from "@/rpc/tooling";
import { PlateInksDialog } from "./plate-inks-dialog";
import { kindName, RetireToolingDialog, ToolingDialog } from "./tooling-dialogs";
import { ToolingFilesButton, ToolingFilesDialog } from "./tooling-files";
import { FlagRepairDialog, RepairedDialog, RepairFlag } from "./tooling-repair";

export interface ToolingSearch {
  readonly q?: string | undefined;
  readonly condition?: ToolingCondition | undefined;
  readonly retired?: boolean | undefined;
  /** Only tools flagged as needing repair. */
  readonly repair?: boolean | undefined;
}

const conditionFilter: ReadonlyArray<readonly [ToolingCondition, string]> = [
  ["good", "Good"],
  ["worn", "Worn"],
  ["damaged", "Damaged"],
  ["retired", "Retired"],
];

/**
 * The specs that name a tool, as links with each one's customer, style and board grade (what
 * OrderlineBOX's Forme and Stereo lists show); the first few, then a count.
 */
function SpecList({ specs }: { readonly specs: ReadonlyArray<ToolingSpecUse> }) {
  if (specs.length === 0) return <span className="text-muted-foreground">—</span>;
  const shown = specs.slice(0, 3);
  return (
    <div className="space-y-1">
      {shown.map((spec) => (
        <div key={spec.specNo} className="leading-tight">
          <SpecLink specNo={spec.specNo} />
          <div className="text-muted-foreground max-w-64 truncate text-xs">
            {[spec.customerName || spec.customerCode, spec.styleNo, spec.grade]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
      ))}
      {specs.length > shown.length && (
        <div className="text-muted-foreground text-xs">+{specs.length - shown.length} more</div>
      )}
    </div>
  );
}

/**
 * The tooling POs a tool was bought on, latest first, and what it cost against what customers
 * were charged for it (cost and charge only for staff who see costs).
 */
function Bought({ tool }: { readonly tool: Tooling }) {
  const seesPos = useAccess().canCall("getPurchaseOrder");
  const live = tool.purchases.filter((p) => p.status !== "cancelled");
  if (live.length === 0) return <span className="text-muted-foreground">—</span>;
  const latest = live[0]!;
  return (
    <div className="space-y-0.5 leading-tight">
      <div>
        {seesPos ? (
          <PurchaseOrderLink poNo={latest.poNo}>PO {latest.poNo}</PurchaseOrderLink>
        ) : (
          `PO ${latest.poNo}`
        )}
        {latest.status !== "complete" && (
          <span className="text-muted-foreground text-xs"> on order</span>
        )}
        {live.length > 1 && (
          <span className="text-muted-foreground text-xs"> +{live.length - 1} more</span>
        )}
      </div>
      {tool.cost !== null && (
        <div className="text-muted-foreground text-xs">
          {formatMoney(tool.cost)} vs {formatMoney(tool.charge ?? 0)} charged ·{" "}
          <Difference cost={tool.cost} charge={tool.charge} />
        </div>
      )}
    </div>
  );
}

/**
 * The Files dialog with the list's latest copy of its tool. It stands outside the list, so a
 * search landing or the list reloading never closes it over what is being typed.
 */
function LatestToolingFiles({
  listAtom,
  tool,
  onClose,
}: {
  readonly listAtom: ReturnType<typeof toolingListAtom>;
  readonly tool: Tooling;
  readonly onClose: () => void;
}) {
  const rows = AsyncResult.getOrElse(useAtomValue(listAtom), () => []);
  const latest = rows.find((t) => t.id === tool.id);
  const [seen, setSeen] = useState(tool);
  if (latest !== undefined && latest !== seen) setSeen(latest);
  return <ToolingFilesDialog tool={latest ?? seen} onOpenChange={(open) => !open && onClose()} />;
}

/**
 * The register of one kind of tool (OrderlineBOX Forme List / Stereo List): every die or plate
 * with where it is and its condition, searchable and filtered by condition, with add, edit and
 * retire.
 */
export function ToolingPage({
  kind,
  search,
  setSearch,
}: {
  readonly kind: ToolingKind;
  readonly search: ToolingSearch;
  readonly setSearch: (patch: Partial<ToolingSearch>) => void;
}) {
  const isDie = kind === "die";
  const name = kindName(kind);
  const [editing, setEditing] = useState<{ readonly tool: Tooling | null } | null>(null);
  const [retiring, setRetiring] = useState<Tooling | null>(null);
  const [inking, setInking] = useState<Tooling | null>(null);
  const [flagging, setFlagging] = useState<Tooling | null>(null);
  const [repairing, setRepairing] = useState<Tooling | null>(null);
  /** The tool whose Files dialog is open. */
  const [filesOf, setFilesOf] = useState<Tooling | null>(null);
  const { canCall } = useAccess();
  const canEdit = canCall("updateTooling");
  const canFlag = canCall("flagToolingRepair");

  const listAtom = toolingListAtom({
    kind,
    ...(search.q ? { search: search.q } : {}),
    ...(search.condition ? { condition: search.condition } : {}),
    ...(search.retired ? { includeRetired: true } : {}),
    ...(search.repair ? { needsRepair: true } : {}),
  });

  const columns: ReadonlyArray<Column<Tooling>> = [
    { header: "Number", cell: (t) => <Code>{t.number}</Code> },
    { header: "Description", cell: (t) => text(t.description), wrap: true },
    isDie
      ? { header: "Type", cell: (t) => t.dieTypeName ?? label(t.dieType) }
      : {
          header: "Colours",
          cell: (t) => (t.colours.length > 0 ? t.colours.join(", ") : "—"),
        },
    isDie
      ? {
          // The die's overall cut size (Trello card 101), width × length as on the item.
          header: "Die size (W × L)",
          cell: (t) => sizeInches([t.width16ths, t.length16ths]) || "—",
          className: "whitespace-nowrap",
        }
      : {
          header: "Size",
          cell: (t) => sizeInches([t.length16ths, t.width16ths]) || "—",
          className: "whitespace-nowrap",
        },
    ...(isDie
      ? [
          {
            header: "Up",
            cell: (t: Tooling) => (t.numberUp > 0 ? t.numberUp : "—"),
            numeric: true,
          },
        ]
      : []),
    { header: "Location", cell: (t) => text(t.location) },
    {
      header: "Condition",
      cell: (t) => (
        <div className="space-y-0.5">
          <StatusBadge status={t.condition} />
          <RepairFlag tool={t} onRepaired={canFlag ? () => setRepairing(t) : undefined} />
          {t.retiredOn && (
            <div className="text-muted-foreground text-xs">on {date(t.retiredOn)}</div>
          )}
          {t.conditionNote && (
            <div className="text-muted-foreground max-w-56 text-xs whitespace-normal">
              {t.conditionNote}
            </div>
          )}
        </div>
      ),
    },
    {
      header: "Last used",
      cell: (t) => (t.lastUsedOn ? date(t.lastUsedOn) : "—"),
      className: "whitespace-nowrap",
    },
    { header: "Items", cell: (t) => <SpecList specs={t.specs} /> },
    {
      header: "Files",
      cell: (t) => <ToolingFilesButton tool={t} onOpen={() => setFilesOf(t)} />,
      keep: true,
    },
    {
      header: "Bought",
      cell: (t) => <Bought tool={t} />,
      className: "whitespace-nowrap",
    },
  ];
  const actionColumn: Column<Tooling> = {
    header: "",
    cell: (t) => (
      <div className="flex justify-end gap-1">
        <Button variant="ghost" size="sm" onClick={() => setEditing({ tool: t })}>
          Edit
        </Button>
        {!isDie && t.condition !== "retired" && (
          <Button variant="ghost" size="sm" onClick={() => setInking(t)}>
            Inks
          </Button>
        )}
        {t.condition !== "retired" && (
          <Button variant="ghost" size="sm" onClick={() => setRetiring(t)}>
            Retire
          </Button>
        )}
      </div>
    ),
    className: "text-right",
  };
  const shownColumns = canEdit ? [...columns, actionColumn] : columns;

  return (
    <Page>
      <PageHeader
        eyebrow="Tooling"
        title={isDie ? "Dies" : "Printing plates"}
        description={
          isDie
            ? "Every cutting die: where it is kept, its condition, when a job last used it and the items that use it."
            : "Every printing plate set: where it is kept, its condition, when a job last used it and the items that use it."
        }
        actions={
          canEdit && (
            <Button onClick={() => setEditing({ tool: null })}>
              <PlusIcon />
              New {name}
            </Button>
          )
        }
      />
      <Panel contentClassName="space-y-4">
        <FilterBar>
          <SearchFilter
            label="Search"
            placeholder="Number, description, location"
            value={search.q ?? ""}
            onChange={(q) => setSearch({ q: q || undefined })}
          />
          <SelectFilter
            label="Condition"
            value={search.condition}
            options={conditionFilter}
            onChange={(condition) => setSearch({ condition })}
          />
          <CheckboxFilter
            label="Needs repair"
            checked={search.repair ?? false}
            onChange={(repair) => setSearch({ repair: repair || undefined })}
          />
          <CheckboxFilter
            label="Include retired"
            checked={search.retired ?? false}
            onChange={(retired) => setSearch({ retired: retired || undefined })}
          />
        </FilterBar>
        <QueryView atom={listAtom}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={shownColumns}
              rowKey={(t) => t.id}
              onRowClick={canEdit ? (t) => setEditing({ tool: t }) : undefined}
              empty={
                search.repair && !search.q && !search.condition
                  ? `No ${name}s need repair.`
                  : search.q || search.condition || search.repair
                    ? `No ${name}s match.`
                    : `No ${name}s yet. Add the first with “New ${name}”.`
              }
            />
          )}
        </QueryView>
      </Panel>
      {filesOf !== null && (
        <LatestToolingFiles listAtom={listAtom} tool={filesOf} onClose={() => setFilesOf(null)} />
      )}
      <ToolingDialog
        open={editing !== null}
        kind={kind}
        tool={editing?.tool ?? null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        onFlagRepair={canFlag ? setFlagging : undefined}
      />
      <PlateInksDialog
        plate={inking}
        onOpenChange={(open) => {
          if (!open) setInking(null);
        }}
      />
      <FlagRepairDialog
        tool={flagging}
        onOpenChange={(open) => {
          if (!open) setFlagging(null);
        }}
      />
      <RepairedDialog
        tool={repairing}
        onOpenChange={(open) => {
          if (!open) setRepairing(null);
        }}
      />
      <RetireToolingDialog
        tool={retiring}
        onOpenChange={(open) => {
          if (!open) setRetiring(null);
        }}
      />
    </Page>
  );
}
