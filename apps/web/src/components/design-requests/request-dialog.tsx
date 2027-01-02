import { DESIGN_REQUEST_DETAILS_MAX, type DesignRequest, type IsoDate } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { ChosenFiles, useChosenFiles } from "@/components/design-requests/request-files";
import { FieldBox, InputField } from "@/components/field-box";
import { AreaField, RequestFrame } from "@/components/quote-requests/request-parts";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { todayIso, weekAhead } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import {
  createDesignRequestAtom,
  designRequestChanged,
  updateDesignRequestAtom,
} from "@/rpc/design-requests";

const draftOf = (r: DesignRequest | undefined) => ({
  title: r?.title ?? "",
  customerCode: r?.customerCode ?? null,
  company: r !== undefined && r.customerCode === null ? r.company : "",
  itemNo: r?.itemNo ?? "",
  style: r?.style ?? "",
  insideSize: r?.insideSize ?? "",
  board: r?.board ?? "",
  closure: r?.closure ?? "",
  sheetSize: r?.sheetSize ?? "",
  print: r?.print ?? "",
  cadNo: r?.cadNo ?? "",
  details: r?.details ?? "",
  sampleNeeded: r?.sampleNeeded ?? false,
  rush: r?.rush ?? false,
  // A week, as the Trello board gave every card.
  dueOn: r === undefined ? weekAhead(todayIso()) : (r.dueOn ?? ""),
});
type Draft = ReturnType<typeof draftOf>;

/** The box in words, two to a row. */
const BOX_FIELDS = [
  ["style", "Style", "e.g. Die cut tray", 120],
  ["insideSize", "Inside size (L × W × D)", "e.g. 12 × 9 × 4", 120],
  ["board", "Board", "e.g. 32 ECT B kraft", 120],
  ["closure", "Closure", "e.g. Glue tab inside", 120],
  ["sheetSize", "Finished sheet size", "If you know it", 120],
  ["print", "Print", "e.g. 2 colours, flexo", 200],
] as const satisfies ReadonlyArray<readonly [keyof Draft, string, string, number]>;

/** Send the designer a request, or change one. A new one takes its pictures along. */
export function DesignRequestDialog({
  request,
  open,
  onOpenChange,
}: {
  readonly request?: DesignRequest;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const create = useSave(createDesignRequestAtom, designRequestChanged);
  const update = useSave(updateDesignRequestAtom, designRequestChanged);
  const save = request ? update : create;
  // What the form opened with: an edit sends only what was retyped since.
  const [opened, setOpened] = useState(() => draftOf(request));
  const [draft, setDraft] = useState(opened);
  const files = useChosenFiles();
  const [sending, setSending] = useState<number | null>(null);
  const busy = save.busy || sending !== null;
  const set = (patch: Partial<Draft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const changed = (Object.keys(opened) as Array<keyof Draft>).filter((k) => draft[k] !== opened[k]);

  useEffect(() => {
    if (!open) return;
    const fresh = draftOf(request);
    setOpened(fresh);
    setDraft(fresh);
    files.clear();
  }, [open]);

  const run = async () => {
    if (draft.title.trim() === "") return save.refuse("Say what to draw, in a line.");
    const all = {
      ...draft,
      itemNo: draft.itemNo.trim() === "" ? null : draft.itemNo.trim(),
      dueOn: draft.dueOn === "" ? null : (draft.dueOn as IsoDate),
    };
    if (request) {
      const saved = await update.run({
        requestNo: request.requestNo,
        ...(Object.fromEntries(changed.map((k) => [k, all[k]])) as Partial<typeof all>),
      });
      if (!saved) return;
      onOpenChange(false);
      toast.success(`Design request ${request.requestNo} saved`);
      return;
    }
    const sent = await create.run(all);
    if (!sent) return;
    const { requestNo } = sent.value;
    // The request is sent by now, so a picture that fails is said on its page, not here: pressing
    // Send again would make a second request.
    const failed = await files.upload(requestNo, setSending);
    setSending(null);
    onOpenChange(false);
    toast.success(`Design request ${requestNo} sent to the designer`);
    if (failed.length > 0) {
      toast.error("Not everything was added. Try again on the Documents tab.", {
        description: failed.join(" "),
        duration: 30_000,
      });
    }
    void navigate({
      to: "/design-requests/$requestNo",
      params: { requestNo: String(requestNo) },
    });
  };

  return (
    <RequestFrame
      open={open}
      onOpenChange={onOpenChange}
      dirty={changed.length > 0 || files.chosen.length > 0}
      {...(request ? {} : files.formProps)}
      title={request ? `Edit design request ${request.requestNo}` : "New design request"}
      about={
        <>
          The designer is outside the company and reads all of this: leave out prices and costs.
          {request && " Its pictures and files are on the Documents tab."}
        </>
      }
      busy={busy}
      save={save}
      label={
        request
          ? "Save"
          : sending === null
            ? "Send request"
            : `Adding ${sending + 1} of ${files.chosen.length}`
      }
      onSave={run}
    >
      <InputField
        id={`${id}-title`}
        label="What to draw"
        value={draft.title}
        maxLength={200}
        placeholder="e.g. Tray for 12 jars"
        onValue={(title) => set({ title })}
      />
      {!request && <ChosenFiles files={files} disabled={busy} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <FieldBox id={`${id}-customer`} label="Customer or prospect">
          <CustomerPicker
            id={`${id}-customer`}
            value={draft.customerCode}
            fallbackName={request?.customerCode ? request.company : undefined}
            onChange={(customerCode) => set({ customerCode })}
            placeholder="Not on file"
            noneLabel="Not on file"
          />
        </FieldBox>
        {draft.customerCode === null && (
          <InputField
            id={`${id}-company`}
            label="Company"
            value={draft.company}
            maxLength={120}
            placeholder="As it goes on the drawing"
            onValue={(company) => set({ company })}
          />
        )}
        <InputField
          id={`${id}-item`}
          label="Item number"
          value={draft.itemNo}
          maxLength={40}
          placeholder="If it is on file"
          onValue={(itemNo) => set({ itemNo })}
        />
        {BOX_FIELDS.map(([key, label, placeholder, maxLength]) => (
          <InputField
            key={key}
            id={`${id}-${key}`}
            label={label}
            value={draft[key]}
            maxLength={maxLength}
            placeholder={placeholder}
            onValue={(value) => set({ [key]: value })}
          />
        ))}
      </div>
      <AreaField
        id={`${id}-details`}
        label="Details"
        rows={5}
        value={draft.details}
        maxLength={DESIGN_REQUEST_DETAILS_MAX}
        placeholder="What goes in it, what it has to fit, which machine it runs on, which drawing to start from"
        onValue={(details) => set({ details })}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <InputField
          id={`${id}-due`}
          label="Drawing due by"
          type="date"
          value={draft.dueOn}
          onValue={(dueOn) => set({ dueOn })}
        />
        <InputField
          id={`${id}-cad`}
          label="CAD number"
          value={draft.cadNo}
          maxLength={120}
          placeholder="Blank for a new one"
          onValue={(cadNo) => set({ cadNo })}
        />
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {(
          [
            ["rush", "Rush"],
            ["sampleNeeded", "We will cut a sample from it"],
          ] as const
        ).map(([key, label]) => (
          <Label key={key} className="font-normal">
            <Checkbox
              checked={draft[key]}
              onCheckedChange={(checked) => set({ [key]: checked === true })}
            />
            {label}
          </Label>
        ))}
      </div>
    </RequestFrame>
  );
}
