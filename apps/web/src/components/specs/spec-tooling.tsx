import { useAtomSet } from "@effect/atom-react";
import type { SpecDetail, ToolKind } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { MapPinIcon, PencilIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { useAppForm } from "@/components/form";
import { ToolingLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { describeExit } from "@/lib/errors";
import { productionKey } from "@/rpc/production";
import { setToolLocationMutation, specsKey } from "@/rpc/specs";

/**
 * The spec's cutting die and print plate, with where each is kept. The job sheet prints the
 * place beside the die or plate, so the floor can find it. A location belongs to the die or
 * plate, not the spec: every spec sharing it shows the same place, and it can be changed on
 * any version, approved or not.
 */
export function SpecTooling({ spec }: { readonly spec: SpecDetail }) {
  const tools: Array<{ kind: ToolKind; label: string; ref: string; location: string | null }> = [];
  if (spec.dieCut) {
    tools.push({ kind: "die", label: "Cutting die", ref: spec.dieRef, location: spec.dieLocation });
  }
  if (spec.printed) {
    tools.push({
      kind: "plate",
      label: "Print plate",
      ref: spec.printRef,
      location: spec.plateLocation,
    });
  }
  if (tools.length === 0) return null;
  return (
    <Panel title="Tooling" description="Where the die and plates are kept">
      <ul className="divide-y">
        {tools.map((tool) => (
          <ToolRow key={tool.kind} {...tool} />
        ))}
      </ul>
    </Panel>
  );
}

function ToolRow({
  kind,
  label,
  ref,
  location,
}: {
  readonly kind: ToolKind;
  readonly label: string;
  readonly ref: string;
  readonly location: string | null;
}) {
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
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="sm:max-w-md">
              {open && (
                <LocationForm
                  kind={kind}
                  label={label}
                  toolRef={ref}
                  location={location}
                  onDone={() => setOpen(false)}
                />
              )}
            </DialogContent>
          </Dialog>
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
  toolRef,
  location,
  onDone,
}: {
  readonly kind: ToolKind;
  readonly label: string;
  readonly toolRef: string;
  readonly location: string | null;
  readonly onDone: () => void;
}) {
  const save = useAtomSet(setToolLocationMutation, { mode: "promiseExit" });
  const [serverError, setServerError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: { location: location ?? "" },
    validators: { onChange: Schema.toStandardSchemaV1(LocationValues) },
    onSubmit: async ({ value }) => {
      setServerError(null);
      const exit = await save({
        payload: { kind, ref: toolRef, location: value.location.trim() },
        reactivityKeys: [specsKey, productionKey],
      });
      if (Exit.isSuccess(exit)) {
        toast.success(
          exit.value.location
            ? `${toolRef} is kept at ${exit.value.location}`
            : `Location of ${toolRef} cleared`,
        );
        onDone();
        return;
      }
      setServerError(describeExit(exit));
    },
  });
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
      className="grid gap-5"
    >
      <DialogHeader>
        <DialogTitle>Where is {toolRef} kept?</DialogTitle>
        <DialogDescription>
          {label} {toolRef}. Every item using it shows this place, and its job sheets print it.
          Leave it empty to clear it.
        </DialogDescription>
      </DialogHeader>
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
      {serverError && (
        <p role="alert" className="text-critical-ink text-sm">
          {serverError}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <form.AppForm>
          <form.SubmitButton>Save location</form.SubmitButton>
        </form.AppForm>
      </DialogFooter>
    </form>
  );
}
