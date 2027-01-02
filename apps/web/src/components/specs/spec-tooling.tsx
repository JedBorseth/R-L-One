import type { SpecDetail, ToolKind } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { MapPinIcon, PencilIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { FormDialog } from "@/components/customers/record-dialogs";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { useAppForm } from "@/components/form";
import { ToolingLink } from "@/components/links";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { useSave } from "@/lib/use-save";
import { productionKey } from "@/rpc/production";
import { setToolLocationMutation, specsKey } from "@/rpc/specs";

interface Tool {
  readonly kind: ToolKind;
  readonly label: string;
  readonly ref: string;
  readonly location: string | null;
}

/**
 * The spec's cutting die and print plate, with where each is kept. The job sheet prints the
 * place beside the die or plate, so the floor can find it. A location belongs to the die or
 * plate, not the spec: every spec sharing it shows the same place, and it can be changed on
 * any version, approved or not.
 */
export function SpecTooling({ spec }: { readonly spec: SpecDetail }) {
  const tools: ReadonlyArray<Tool | false> = [
    spec.dieCut && {
      kind: "die",
      label: "Cutting die",
      ref: spec.dieRef,
      location: spec.dieLocation,
    },
    spec.printed && {
      kind: "plate",
      label: "Print plate",
      ref: spec.printRef,
      location: spec.plateLocation,
    },
  ];
  if (!tools.some(Boolean)) return null;
  return (
    <Panel title="Tooling" description="Where the die and plates are kept">
      <ul className="divide-y">
        {tools.map((tool) => tool && <ToolRow key={tool.kind} tool={tool} />)}
      </ul>
    </Panel>
  );
}

function ToolRow({ tool }: { readonly tool: Tool }) {
  const { kind, label, ref, location } = tool;
  const [open, setOpen] = useState(false);
  return (
    <li className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
      <div className="min-w-0 space-y-0.5 text-sm">
        <div className="text-muted-foreground text-xs font-medium">{label}</div>
        <div>
          {ref ? (
            <ToolingLink kind={kind} toolRef={ref} />
          ) : (
            <span className="text-muted-foreground">No ref</span>
          )}
        </div>
        {ref && (
          <div className="flex items-center gap-1.5">
            <MapPinIcon className="text-muted-foreground size-3.5" />
            {location ?? <span className="text-muted-foreground">Location not recorded</span>}
          </div>
        )}
      </div>
      {ref && (
        <>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setOpen(true)}
            aria-label={`Set where ${kind === "die" ? "die" : "plate"} ${ref} is kept`}
          >
            <PencilIcon />
            {location ? "Move" : "Set location"}
          </Button>
          <FormDialog open={open} onOpenChange={setOpen} className="sm:max-w-md">
            {(close) => <LocationForm {...tool} onDone={close} />}
          </FormDialog>
        </>
      )}
    </li>
  );
}

const LocationValues = Schema.Struct({
  location: Schema.String.check(Schema.isMaxLength(30, { message: "30 characters at most" })),
});

function LocationForm({
  kind,
  label,
  ref,
  location,
  onDone,
}: Tool & { readonly onDone: () => void }) {
  const { run, error } = useSave(setToolLocationMutation, [specsKey, productionKey]);
  const form = useAppForm({
    defaultValues: { location: location ?? "" },
    validators: { onChange: Schema.toStandardSchemaV1(LocationValues) },
    onSubmit: async ({ value }) => {
      const saved = await run({ kind, ref, location: value.location.trim() });
      if (!saved) return;
      const at = saved.value.location;
      toast.success(at ? `${ref} is kept at ${at}` : `Location of ${ref} cleared`);
      onDone();
    },
  });
  return (
    <form noValidate onSubmit={submits(() => form.handleSubmit())} className="grid gap-5">
      <DialogHead title={<>Where is {ref} kept?</>}>
        {label} {ref}. Every item using it shows this place, and its job sheets print it. Leave it
        empty to clear it.
      </DialogHead>
      <form.AppField name="location">
        {(f) => (
          <f.TextField
            label="Location"
            placeholder={kind === "die" ? "e.g. Die rack B-12" : "e.g. Plate cabinet 3, drawer 4"}
            autoComplete="off"
            autoFocus
          />
        )}
      </form.AppField>
      <Refusal message={error} plain />
      <DialogButtons quiet onCancel={onDone}>
        <form.AppForm>
          <form.SubmitButton>Save location</form.SubmitButton>
        </form.AppForm>
      </DialogButtons>
    </form>
  );
}
