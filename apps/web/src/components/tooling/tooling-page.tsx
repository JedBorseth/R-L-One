import { useAtomValue } from "@effect/atom-react";
import {
  MAX_TOOLING_MONTHS,
  type Tooling,
  type ToolingCondition,
  type ToolingKind,
  type ToolingSpecUse,
} from "@rl-one/domain";
import { SPEC_SIZE_TOLERANCE_16THS } from "@rl-one/domain/literals";
import { parseInches } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArchiveIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { Code, Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { PurchaseOrderLink, SpecLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Difference } from "@/components/purchasing/tooling-po";
import { QueryView } from "@/components/query-view";
import { StatusBadge, statusText } from "@/components/status-badge";
import { ToolingGaps } from "@/components/tooling/tooling-gaps";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { cents } from "@/lib/csv";
import { date, formatDate, formatMoney, label, qty, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { sizeInches } from "@/lib/units";
import { toolingListAtom, toolingSettingsAtom } from "@/rpc/tooling";
import { kindName } from "./kind-name";
import { PlateInksDialog } from "./plate-inks-dialog";
import { ToolingFilesButton } from "./tooling-files";
import { ToolingFilesDialog } from "./tooling-files-dialog";
import { RepairFlag } from "./tooling-repair";
import { FlagRepairDialog, RepairedDialog } from "./tooling-repair-dialogs";

const ToolingDialog = openedLater(() => import("./tooling-dialogs").then((m) => m.ToolingDialog));
const RetireToolingDialog = openedLater(() =>
  import("./tooling-dialogs").then((m) => m.RetireToolingDialog),
);

export interface ToolingSearch {
  readonly q?: string | undefined;
  readonly condition?: ToolingCondition | undefined;
  readonly retired?: boolean | undefined;
  /** Only tools flagged as needing repair. */
  readonly repair?: boolean | undefined;
  /** A size to find, as typed: "12 x 8" or "12 x 8 x 4". */
  readonly size?: string | undefined;
  /** Only tools not used in this many months and not needed now. */
  readonly unused?: number | undefined;
}

/** The "Not used in" choices, in months, besides how long we keep them (Setup > Die types). */
const unusedChoices = [6, 12, 24, 36, 60];

/** "18 months", "2 years". */
const monthsText = (months: number) =>
  months > 12 && months % 12 === 0 ? `${months / 12} years` : `${months} months`;

/** The two or three sizes typed ("12 x 8 1/2 x 4"), in sixteenths; null when it doesn't read. */
const typedSizes = (typed: string): ReadonlyArray<number> | null => {
  const sizes = typed.split(/[x×*,]/i).map((part) => Math.round(parseInches(part) * 16));
  return (sizes.length === 2 || sizes.length === 3) && sizes.every(Number.isFinite) ? sizes : null;
};

const conditionFilter: ReadonlyArray<readonly [ToolingCondition, string]> = [
  ["good", "Good"],
  ["worn", "Worn"],
  ["damaged", "Damaged"],
  ["retired", "Retired"],
];

/**
 * The first item that names a tool as a link, and how many more there are: the count opens the
 * Files dialog, which lists them all.
 */
function Items({ tool, onAll }: { readonly tool: Tooling; readonly onAll: () => void }) {
  const [first] = tool.specs;
  if (first === undefined) return <span className="text-muted-foreground">—</span>;
  const more = tool.specs.length - 1;
  return (
    <span data-whole="" className="inline-flex items-center gap-1.5">
      <SpecLink specNo={first.specNo} />
      {more > 0 && (
        <Button
          variant="link"
          size="sm"
          className="text-muted-foreground h-auto p-0 text-xs"
          title={tool.specs.map((s) => s.specNo).join(", ")}
          aria-label={`+${more} more items that use ${tool.number}`}
          onClick={(e) => {
            e.stopPropagation();
            onAll();
          }}
        >
          +{more} more
        </Button>
      )}
    </span>
  );
}

/** What a tool's items say of one thing (their customer, style, board): each different answer once. */
const ofItems = (tool: Tooling, what: (spec: ToolingSpecUse) => string | null) => [
  ...new Set(tool.specs.map(what).filter((v): v is string => Boolean(v))),
];

/** One of them, and how many others, all in the title. */
function OfItems({ values }: { readonly values: ReadonlyArray<string> }) {
  const [first] = values;
  if (first === undefined) return <span className="text-muted-foreground">—</span>;
  return (
    <span data-whole="" className="flex items-baseline gap-1.5" title={values.join(", ")}>
      <span className="max-w-44 truncate">{first}</span>
      {values.length > 1 && (
        <span className="text-muted-foreground text-xs">+{values.length - 1}</span>
      )}
    </span>
  );
}

/** The tooling PO lines a tool was bought on, latest first, without those cancelled. */
const boughtOn = (tool: Tooling) => tool.purchases.filter((p) => p.status !== "cancelled");

/** The tooling PO a tool was last bought on, whether it is still to come, and how many more. */
function BoughtOn({ tool }: { readonly tool: Tooling }) {
  const seesPos = useAccess().canCall("getPurchaseOrder");
  const live = boughtOn(tool);
  const [latest] = live;
  if (latest === undefined) return <span className="text-muted-foreground">—</span>;
  return (
    <span data-whole="" title={live.map((p) => `PO ${p.poNo}`).join(", ")}>
      {seesPos ? <PurchaseOrderLink poNo={latest.poNo} /> : latest.poNo}
      {latest.status !== "complete" && (
        <span className="text-muted-foreground text-xs"> on order</span>
      )}
      {live.length > 1 && (
        <span className="text-muted-foreground text-xs"> +{live.length - 1} more</span>
      )}
    </span>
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
  const { can, canCall } = useAccess();
  const canEdit = canCall("updateTooling");
  const canFlag = canCall("flagToolingRepair");

  const sizes = search.size ? typedSizes(search.size) : null;
  const settings = useAtomValue(toolingSettingsAtom);
  const keepMonths = AsyncResult.isSuccess(settings) ? settings.value.keepMonths : null;
  const { unused: asked } = search;
  const unused =
    asked !== undefined && Number.isInteger(asked) && asked >= 1 && asked <= MAX_TOOLING_MONTHS
      ? asked
      : null;
  const unusedOptions = [...new Set([...unusedChoices, keepMonths, unused])]
    .filter((months) => months !== null)
    .sort((a, b) => a - b)
    .map(
      (months) =>
        [
          String(months),
          months === keepMonths
            ? `${monthsText(months)} (how long we keep them)`
            : monthsText(months),
        ] as const,
    );

  const listAtom = toolingListAtom({
    kind,
    ...(sizes ? { size16ths: sizes } : {}),
    ...(unused === null ? {} : { unusedMonths: unused }),
    ...(search.q ? { search: search.q } : {}),
    ...(search.condition ? { condition: search.condition } : {}),
    ...(search.retired ? { includeRetired: true } : {}),
    ...(search.repair ? { needsRepair: true } : {}),
  });

  const seesCosts = can("costs.view");
  const actionColumn: Column<Tooling> = {
    header: "",
    cell: (t) => (
      <div className="flex justify-end gap-1">
        {canFlag && t.repair !== null && (
          <Button
            variant="outline"
            size="sm"
            aria-label={`${t.number} repaired`}
            onClick={() => setRepairing(t)}
          >
            Repaired
          </Button>
        )}
        {canEdit && (
          <Button variant="ghost" size="sm" onClick={() => setEditing({ tool: t })}>
            Edit
          </Button>
        )}
        {canEdit && !isDie && t.condition !== "retired" && (
          <Button variant="ghost" size="sm" onClick={() => setInking(t)}>
            Inks
          </Button>
        )}
        {canEdit && t.condition !== "retired" && (
          <Button variant="ghost" size="sm" onClick={() => setRetiring(t)}>
            Retire
          </Button>
        )}
      </div>
    ),
    className: "text-right",
  };

  /** The repair and retired columns are there only when a tool listed has something in them. */
  const columnsFor = (flagged: boolean, withRetired: boolean): ReadonlyArray<Column<Tooling>> => [
    { header: "Number", cell: (t) => <Code>{t.number}</Code>, sort: (t) => t.number },
    {
      header: "Description",
      cell: (t) => <OneLine>{t.description}</OneLine>,
      sort: (t) => t.description,
    },
    isDie
      ? {
          header: "Type",
          cell: (t) => t.dieTypeName ?? label(t.dieType),
          sort: (t) => t.dieTypeName ?? t.dieType,
          csv: (t) => t.dieTypeName ?? label(t.dieType),
          priority: 2,
        }
      : {
          header: "Colours",
          cell: (t) => <OneLine>{t.colours.join(", ")}</OneLine>,
          sort: (t) => t.colours.join(", "),
        },
    isDie
      ? {
          // The die's overall cut size (Trello card 101), width × length as on the item.
          header: "Finished size (W × L)",
          cell: (t) => sizeInches([t.width16ths, t.length16ths]) || "—",
          sort: (t) => t.width16ths * 100_000 + t.length16ths || null,
          csv: (t) => sizeInches([t.width16ths, t.length16ths]),
          priority: 1,
        }
      : {
          header: "Size",
          cell: (t) => sizeInches([t.length16ths, t.width16ths]) || "—",
          sort: (t) => t.length16ths * 100_000 + t.width16ths || null,
          csv: (t) => sizeInches([t.length16ths, t.width16ths]),
          priority: 1,
        },
    ...(isDie
      ? [
          {
            header: "Up",
            cell: (t) => (t.numberUp > 0 ? t.numberUp : "—"),
            sort: (t) => t.numberUp || null,
            numeric: true,
            priority: 2,
          } satisfies Column<Tooling>,
        ]
      : []),
    { header: "Location", cell: (t) => text(t.location), sort: (t) => t.location },
    {
      header: "Condition",
      cell: (t) => <StatusBadge status={t.condition} />,
      sort: (t) => conditionFilter.findIndex(([condition]) => condition === t.condition),
      csv: (t) => statusText(t.condition),
    },
    ...(withRetired
      ? [
          {
            header: "Retired",
            cell: (t) => date(t.retiredOn),
            sort: (t) => t.retiredOn,
            priority: 2,
          } satisfies Column<Tooling>,
        ]
      : []),
    {
      header: "Condition note",
      cell: (t) => <OneLine className="max-w-56">{t.conditionNote}</OneLine>,
      sort: (t) => t.conditionNote,
      priority: 2,
    },
    ...(flagged
      ? [
          {
            header: "Repair",
            cell: (t) => <RepairFlag tool={t} />,
            sort: (t) => t.repair && (t.repair.note || "Needs repair"),
          } satisfies Column<Tooling>,
          {
            header: "Flagged",
            cell: (t) => (t.repair ? formatDate(t.repair.flaggedAt) : "—"),
            sort: (t) => t.repair?.flaggedAt.toISOString(),
            priority: 3,
          } satisfies Column<Tooling>,
          {
            header: "Flagged by",
            cell: (t) => t.repair?.flaggedBy ?? "—",
            sort: (t) => t.repair?.flaggedBy,
            priority: 3,
          } satisfies Column<Tooling>,
        ]
      : []),
    {
      header: "Last used",
      cell: (t) => (t.lastUsedOn ? date(t.lastUsedOn) : "—"),
      sort: (t) => t.lastUsedOn,
      priority: 1,
    },
    {
      header: "Jobs run",
      cell: (t) => qty(t.jobsRun),
      sort: (t) => t.jobsRun,
      numeric: true,
      priority: 1,
    },
    {
      header: "Items",
      cell: (t) => <Items tool={t} onAll={() => setFilesOf(t)} />,
      sort: (t) => t.specs[0]?.specNo,
      csv: (t) => t.specs.map((s) => s.specNo).join(", "),
    },
    {
      header: "Customer",
      cell: (t) => <OfItems values={ofItems(t, (s) => s.customerName || s.customerCode)} />,
      sort: (t) => ofItems(t, (s) => s.customerName || s.customerCode)[0],
      csv: (t) => ofItems(t, (s) => s.customerName || s.customerCode).join(", "),
      priority: 2,
    },
    {
      header: "Style",
      cell: (t) => <OfItems values={ofItems(t, (s) => s.styleNo)} />,
      sort: (t) => ofItems(t, (s) => s.styleNo)[0],
      csv: (t) => ofItems(t, (s) => s.styleNo).join(", "),
      priority: 3,
    },
    {
      header: "Board",
      cell: (t) => <OfItems values={ofItems(t, (s) => s.grade)} />,
      sort: (t) => ofItems(t, (s) => s.grade)[0],
      csv: (t) => ofItems(t, (s) => s.grade).join(", "),
      priority: 3,
    },
    {
      header: "Files",
      cell: (t) => <ToolingFilesButton tool={t} onOpen={() => setFilesOf(t)} />,
      sort: (t) => t.fileCount,
      keep: true,
    },
    {
      header: "PO",
      cell: (t) => <BoughtOn tool={t} />,
      sort: (t) => boughtOn(t)[0]?.poNo,
      csv: (t) =>
        boughtOn(t)
          .map((p) => p.poNo)
          .join(", "),
      priority: 2,
    },
    ...(seesCosts
      ? [
          {
            header: "Cost",
            cell: (t) => (t.cost === null ? "—" : formatMoney(t.cost)),
            sort: (t) => t.cost,
            csv: (t) => cents(t.cost),
            numeric: true,
            priority: 3,
          } satisfies Column<Tooling>,
          {
            header: "Charged",
            cell: (t) => (t.cost === null ? "—" : formatMoney(t.charge ?? 0)),
            sort: (t) => (t.cost === null ? null : (t.charge ?? 0)),
            csv: (t) => (t.cost === null ? null : cents(t.charge ?? 0)),
            numeric: true,
            priority: 3,
          } satisfies Column<Tooling>,
          {
            header: "Difference",
            cell: (t) => <Difference cost={t.cost} charge={t.charge} />,
            sort: (t) => (t.cost === null ? null : (t.charge ?? 0) - t.cost),
            csv: (t) => (t.cost === null ? null : cents((t.charge ?? 0) - t.cost)),
            numeric: true,
            priority: 3,
          } satisfies Column<Tooling>,
        ]
      : []),
    ...(canEdit || canFlag ? [actionColumn] : []),
  ];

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
          <>
            {keepMonths !== null && unused !== keepMonths && (
              <Button
                variant="outline"
                title={`${isDie ? "Dies" : "Plates"} no job has used in ${monthsText(keepMonths)} and nothing open needs`}
                onClick={() => setSearch({ unused: keepMonths })}
              >
                <ArchiveIcon />
                Disposal list
              </Button>
            )}
            {canEdit && (
              <Button onClick={() => setEditing({ tool: null })}>
                <PlusIcon />
                New {name}
              </Button>
            )}
          </>
        }
      />
      <Panel contentClassName="space-y-4">
        <FilterBar>
          <SearchFilter
            label="Search"
            placeholder="Number, item, customer, location"
            value={search.q ?? ""}
            onChange={(q) => setSearch({ q: q || undefined })}
          />
          <SearchFilter
            label="Size (in)"
            placeholder="12 x 8 or 12 x 8 x 4"
            className="grid w-full gap-1.5 sm:w-48"
            value={search.size ?? ""}
            onChange={(size) => setSearch({ size: size || undefined })}
          />
          <SelectFilter
            label="Not used in"
            allLabel="Any time"
            value={unused === null ? undefined : String(unused)}
            options={unusedOptions}
            onChange={(months) => setSearch({ unused: months ? Number(months) : undefined })}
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
        {search.size && sizes === null ? (
          <p role="alert" className="text-destructive text-sm">
            Type the size as 12 x 8 (the {name}, or the inside length and width of an item), or 12 x
            8 x 4 with the item’s depth.
          </p>
        ) : (
          sizes && (
            <p className="text-muted-foreground text-sm">
              {name === "die" ? "Dies" : "Plates"}{" "}
              {sizes.length === 2 ? "of this size, or used by" : "used by"} items of this inside
              size, each side within {SPEC_SIZE_TOLERANCE_16THS / 16} inch.
            </p>
          )
        )}
        {unused !== null && (
          <p className="text-muted-foreground text-sm">
            No job has run with these in {monthsText(unused)}, and no open order or job needs them.
            One never used counts from the day it was added. Check with the customer before
            scrapping one, then press Retire.
          </p>
        )}
        <QueryView atom={listAtom}>
          {(rows) => {
            const flagged = rows.some((t) => t.repair !== null);
            const withRetired = rows.some((t) => t.retiredOn !== null);
            const narrowed =
              search.q || search.condition || search.repair || search.retired || sizes || unused;
            return (
              <>
                <ToolingGaps kind={kind} rows={narrowed ? null : rows} />
                <DataTable
                  // The table knows its columns by their place: other columns, another table.
                  key={`${flagged}-${withRetired}`}
                  rows={rows}
                  exportAs={isDie ? "dies" : "print-plates"}
                  columns={columnsFor(flagged, withRetired)}
                  rowKey={(t) => t.id}
                  onRowClick={canEdit ? (t) => setEditing({ tool: t }) : undefined}
                  empty={
                    search.repair && !search.q && !search.condition && !sizes && unused === null
                      ? `No ${name}s need repair.`
                      : search.q || search.condition || search.repair || sizes || unused !== null
                        ? `No ${name}s match.`
                        : `No ${name}s yet. Add the first with “New ${name}”.`
                  }
                />
              </>
            );
          }}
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
