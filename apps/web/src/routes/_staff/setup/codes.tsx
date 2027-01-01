import { useAtomSet } from "@effect/atom-react";
import {
  invoicingCodeKinds,
  type ReferenceCode,
  ReferenceCodeKind,
  type ReferenceCodeUse,
} from "@rl-one/domain";
import { referenceCodeKinds } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { type FormEvent, useState } from "react";
import { ConfirmDialog } from "@/components/confirm";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar } from "@/components/filters";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { ErrorMessage, QueryView } from "@/components/query-view";
import {
  type AttributeDraft,
  AttributeFields,
  attributeDraftOf,
  buildAttributes,
  describeAttributes,
  emptyAttributes,
} from "@/components/setup/code-attributes";
import { IncomeAccountRules } from "@/components/setup/income-account-rules";
import { OperatorAccounts } from "@/components/setup/operator-accounts";
import { OutsideProcessContracts } from "@/components/setup/outside-process-contracts";
import { StaffInput } from "@/components/staff-input";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { changedFields } from "@/lib/changed-fields";
import { describeExit } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import { boolean, literal, searchParams } from "@/lib/search-params";
import { keys, RlOneClient } from "@/rpc-client";

// From the plain list, not the schema: a type naming the schema keeps it in the entry chunk.
type Kind = (typeof referenceCodeKinds)[number];

const kindLabels: Record<Kind, string> = {
  rep: "Reps",
  area: "Areas",
  classification: "Classifications",
  market: "Markets",
  sector: "Sectors",
  enquiry_source: "Enquiry sources",
  lapsed_reason: "Lapsed reasons",
  lost_reason: "Lost reasons",
  outcome: "Outcomes",
  delivery_code: "Delivery codes",
  zone: "Zones",
  crm_task_type: "CRM task types",
  unit: "Units",
  pallet_type: "Pallet types",
  currency: "Currencies",
  tax_code: "Tax codes",
  operation_code: "Operation codes",
  cost_centre: "Cost centres",
  outside_process: "Outside processes",
  reason: "Reasons",
  operator: "Operators",
  warehouse: "Warehouses",
  location: "Stock locations",
  standard_po_note: "Standard PO notes",
  charge_type: "Charge items",
  downtime_reason: "Downtime reasons",
  waste_reason: "Waste reasons",
  buyer: "Buyers",
  ink: "Stock inks",
  income_account: "Income accounts",
  complaint_reason: "Complaint reasons",
  supplier_charge: "Supplier charges",
};

const kindOptions = ReferenceCodeKind.literals
  .map((k) => [k, kindLabels[k]] as const)
  .sort((a, b) => a[1].localeCompare(b[1]));

const codesSearch = searchParams({
  kind: literal(referenceCodeKinds),
  retired: boolean,
});

export const Route = createFileRoute("/_staff/setup/codes")({
  validateSearch: codesSearch,
  component: CodesPage,
});

/** Code tables whose codes stand for one of our own people, named in the description. */
const PERSON_KINDS: ReadonlySet<Kind> = new Set(["rep", "operator", "buyer"]);

/** The code table whose description is a block of text: the note put on a purchase order. */
const NOTE_KIND: Kind = "standard_po_note";

const CODE_PATTERN = /^[A-Za-z0-9 _./-]{1,20}$/;

const upsertAtom = RlOneClient.mutation("upsertReferenceCode");
const setActiveAtom = RlOneClient.mutation("setReferenceCodeActive");
const usesAtom = RlOneClient.mutation("referenceCodeUses");

interface Draft {
  code: string;
  description: string;
  sortOrder: string;
  attributes: AttributeDraft;
  /** The code Edit opened: only what differs from it is saved. */
  opened?: ReferenceCode;
}

const FORM_ID = "code-form";

const emptyDraft: Draft = { code: "", description: "", sortOrder: "", attributes: emptyAttributes };

function CodesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const kind: Kind = search.kind ?? "rep";

  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const access = useAccess();
  // Accounting (`invoicing.edit`) keeps the income accounts and charge items; setup the rest.
  const mayEditKind = access.can("setup.edit") || invoicingCodeKinds.includes(kind);
  const canEdit = access.canCall("upsertReferenceCode") && mayEditKind;
  const canRetire = access.canCall("setReferenceCodeActive") && mayEditKind;
  // The form sits above the list: bring it into view when a row far down is picked.
  const edit = (c: ReferenceCode) => {
    setDraft({
      code: c.code,
      description: c.description,
      sortOrder: String(c.sortOrder),
      attributes: attributeDraftOf(c.attributes),
      opened: c,
    });
    document.getElementById(FORM_ID)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const atom = RlOneClient.query(
    "listReferenceCodes",
    { kind, ...(search.retired ? { includeInactive: true } : {}) },
    { reactivityKeys: [keys.referenceCodes] },
  );

  const columns: ReadonlyArray<Column<ReferenceCode>> = [
    {
      header: "Code",
      cell: (c) => <span className="font-mono">{c.code}</span>,
      sort: (c) => c.code,
    },
    kind === NOTE_KIND
      ? {
          header: "Note text",
          cell: (c) => <span className="whitespace-pre-line">{c.description || "—"}</span>,
          sort: (c) => c.description,
          wrap: true,
        }
      : {
          header: "Description",
          cell: (c) => <OneLine className="max-w-80">{c.description}</OneLine>,
          sort: (c) => c.description,
        },
    {
      header: "Details",
      cell: (c) => (
        <OneLine className="text-muted-foreground max-w-md text-xs">
          {describeAttributes(c.kind, c.attributes)}
        </OneLine>
      ),
      sort: (c) => describeAttributes(c.kind, c.attributes),
    },
    { header: "Sort", cell: (c) => c.sortOrder, numeric: true, sort: (c) => c.sortOrder },
    {
      header: "Status",
      cell: (c) => <StatusBadge status={c.active ? "live" : "inactive"} />,
      sort: (c) => (c.active ? 0 : 1),
    },
    ...(canEdit || canRetire
      ? [
          {
            header: "",
            cell: (c: ReferenceCode) => (
              <div className="flex justify-end gap-2">
                {canEdit && (
                  <Button variant="outline" size="sm" onClick={() => edit(c)}>
                    Edit
                  </Button>
                )}
                {canRetire && <ActiveButton code={c} />}
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <Page
      title="Code tables"
      history="codes"
      description="The small code lists other records refer to. Codes are never deleted: retire them instead."
    >
      <FilterBar>
        <div className="grid gap-1.5">
          <Label htmlFor="code-kind">Code table</Label>
          <Select
            value={kind}
            onValueChange={(next) => {
              setDraft(emptyDraft);
              setSearch({ kind: next as Kind });
            }}
          >
            <SelectTrigger id="code-kind" className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {kindOptions.map(([value, text]) => (
                <SelectItem key={value} value={value}>
                  {text}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <CheckboxFilter
          label="Include retired"
          checked={search.retired ?? false}
          onChange={(retired) => setSearch({ retired: retired || undefined })}
        />
      </FilterBar>
      {canEdit && (
        <div id={FORM_ID} className="scroll-mt-4">
          <CodeForm kind={kind} draft={draft} setDraft={setDraft} />
        </div>
      )}
      <Section title={kindLabels[kind]}>
        <QueryView atom={atom}>
          {(codes) => (
            <DataTable
              rows={codes}
              columns={columns}
              rowKey={(c) => c.code}
              onRowClick={canEdit ? edit : undefined}
              empty="No codes in this table yet."
            />
          )}
        </QueryView>
      </Section>
      {kind === "operator" && <OperatorAccounts />}
      {kind === "income_account" && <IncomeAccountRules />}
      {kind === "outside_process" && <OutsideProcessContracts />}
    </Page>
  );
}

/** "214 customers, 3 delivery addresses and 1 province": what still takes a code. */
const usesText = (uses: ReadonlyArray<ReferenceCodeUse>) =>
  new Intl.ListFormat("en-CA").format(
    uses.map((u) => `${formatInteger(u.count)} ${u.count === 1 ? u.one : u.many}`),
  );

/** Retires or restores a code. One that is in use says what uses it and asks first. */
function ActiveButton({
  code,
  onDone,
}: {
  code: ReferenceCode;
  onDone?: (() => void) | undefined;
}) {
  const setActive = useAtomSet(setActiveAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const findUses = useAtomSet(usesAtom, { mode: "promiseExit" });
  // What uses it, while the dialog asks.
  const [uses, setUses] = useState<ReadonlyArray<ReferenceCodeUse>>([]);
  const [asking, setAsking] = useState(false);
  const save = async () => {
    const exit = await setActive({
      payload: { kind: code.kind, code: code.code, active: !code.active },
      reactivityKeys: [keys.referenceCodes],
    });
    if (Exit.isSuccess(exit)) onDone?.();
    return exit;
  };
  const toggle = async () => {
    setPending(true);
    setError(null);
    if (code.active) {
      const found = await findUses({ payload: { kind: code.kind, code: code.code } });
      if (Exit.isFailure(found) || found.value.length > 0) {
        setPending(false);
        // Not knowing is no reason to retire it unasked.
        if (Exit.isFailure(found)) return setError(describeExit(found));
        setUses(found.value);
        return setAsking(true);
      }
    }
    const exit = await save();
    setPending(false);
    setError(describeExit(exit));
  };
  return (
    <span className="flex items-center gap-2">
      {error && <span className="text-destructive text-xs">{error}</span>}
      <Button variant="ghost" size="sm" onClick={toggle} disabled={pending}>
        {code.active ? "Retire" : "Restore"}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Retire ${code.code}? It is in use.`}
        description={`${usesText(uses)} ${uses.length === 1 && uses[0]!.count === 1 ? "uses" : "use"} it. They keep it${
          code.kind === "tax_code" ? " and are still taxed at it" : ""
        } until you change them; no list offers it for anything new.`}
        confirmLabel="Retire it"
        cancelLabel="Keep it"
        onConfirm={save}
      />
    </span>
  );
}

function CodeForm({
  kind,
  draft,
  setDraft,
}: {
  kind: Kind;
  draft: Draft;
  setDraft: (draft: Draft) => void;
}) {
  const upsert = useAtomSet(upsertAtom, { mode: "promiseExit" });
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [retired, setRetired] = useState<ReferenceCode | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaved(null);
    const code = draft.code.trim();
    if (!CODE_PATTERN.test(code)) {
      setError("Codes are 1–20 characters: letters, digits, spaces and _ . / -");
      return;
    }
    const sortText = draft.sortOrder.trim();
    const sortOrder = sortText === "" ? undefined : Number(sortText);
    if (sortOrder !== undefined && !Number.isInteger(sortOrder)) {
      setError("Sort order is a whole number.");
      return;
    }
    const built = buildAttributes(kind, draft.attributes);
    if ("error" in built) {
      setError(built.error);
      return;
    }
    const { opened } = draft;
    const seen = opened && buildAttributes(kind, attributeDraftOf(opened.attributes));
    setError(null);
    setRetired(null);
    setPending(true);
    const fields = {
      description: draft.description.trim(),
      ...(sortOrder !== undefined ? { sortOrder } : {}),
    };
    const exit = await upsert({
      payload: {
        kind,
        code,
        ...(opened ? changedFields(fields, opened) : { create: true, ...fields }),
        ...(built.attributes ? { attributes: built.attributes } : {}),
        ...(built.attributes && seen && "attributes" in seen && seen.attributes
          ? { seenAttributes: seen.attributes }
          : {}),
      },
      reactivityKeys: [keys.referenceCodes],
    });
    setPending(false);
    const message = describeExit(exit);
    if (message) {
      setError(message);
      return;
    }
    if (Exit.isSuccess(exit) && !exit.value.active) setRetired(exit.value);
    else setSaved(`Saved ${code}.`);
    setDraft(emptyDraft);
  };

  const editing = draft.opened !== undefined;
  return (
    <Section
      title={editing ? `Change ${draft.code}` : "Add a code"}
      description={
        editing
          ? kind === "tax_code"
            ? "A new rate applies to invoices raised from now on. Pending and issued ones keep the tax they have."
            : "Records that have the code show the change."
          : "A code already in the table is refused. To change one, use Edit on its row."
      }
    >
      <form onSubmit={submit} className="grid gap-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
          <div className="grid gap-2 sm:w-40">
            <Label htmlFor="code-code">Code</Label>
            <Input
              id="code-code"
              value={draft.code}
              disabled={editing}
              onChange={(e) => setDraft({ ...draft, code: e.target.value })}
            />
          </div>
          <div className="grid flex-1 gap-2">
            <Label htmlFor="code-description">
              {kind === NOTE_KIND ? "Note text" : "Description"}
            </Label>
            {kind === NOTE_KIND ? (
              <Textarea
                id="code-description"
                rows={4}
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />
            ) : PERSON_KINDS.has(kind) ? (
              <StaffInput
                id="code-description"
                fill="name"
                value={draft.description}
                onChange={(description) => setDraft({ ...draft, description })}
              />
            ) : (
              <Input
                id="code-description"
                value={draft.description}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />
            )}
          </div>
          <div className="grid gap-2 sm:w-28">
            <Label htmlFor="code-sort">Sort order</Label>
            <Input
              id="code-sort"
              inputMode="numeric"
              value={draft.sortOrder}
              onChange={(e) => setDraft({ ...draft, sortOrder: e.target.value })}
            />
          </div>
          <Button type="submit" disabled={pending}>
            Save
          </Button>
          {(draft.code || draft.description || draft.sortOrder) && (
            <Button type="button" variant="ghost" onClick={() => setDraft(emptyDraft)}>
              Clear
            </Button>
          )}
        </div>
        <AttributeFields
          kind={kind}
          value={draft.attributes}
          onChange={(attributes) => setDraft({ ...draft, attributes })}
        />
      </form>
      {error && (
        <div className="mt-3">
          <ErrorMessage message={error} />
        </div>
      )}
      {retired && (
        <div role="status" className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span>
            Saved {retired.code}, but it is retired, so no list offers it. Restore it to use it
            again.
          </span>
          <ActiveButton
            code={retired}
            onDone={() => {
              setRetired(null);
              setSaved(`Restored ${retired.code}.`);
            }}
          />
        </div>
      )}
      {saved && <p className="text-muted-foreground mt-3 text-sm">{saved}</p>}
    </Section>
  );
}
