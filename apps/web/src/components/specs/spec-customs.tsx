import { useAtomSet } from "@effect/atom-react";
import { originOf, type SpecDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { PencilIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { countryName } from "@/lib/customs";
import { describeExit } from "@/lib/errors";
import { despatchKey } from "@/rpc/despatch";
import { setSpecCustomsMutation, specsKey } from "@/rpc/specs";

/**
 * What customs asks of the item when it ships outside Canada: its tariff (HS) code and where it
 * is made. They belong to the item, so every version has them, ordered or not.
 */
export function SpecCustoms({
  spec,
  canEdit,
}: {
  readonly spec: SpecDetail;
  readonly canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const origin = originOf(spec);
  return (
    <Panel
      title="Customs"
      description="For the commercial invoice when it ships outside Canada"
      action={
        canEdit &&
        !editing && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setEditing(true)}
            aria-label="Edit customs details"
          >
            <PencilIcon />
            Edit
          </Button>
        )
      }
    >
      {editing ? (
        <CustomsForm spec={spec} onDone={() => setEditing(false)} />
      ) : (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">HS code</dt>
          <dd className="tabular text-right" data-testid="spec-hs-code">
            {spec.hsCode || <span className="text-muted-foreground">Not set</span>}
          </dd>
          <dt className="text-muted-foreground">Country of origin</dt>
          <dd className="text-right" data-testid="spec-origin">
            {origin === null ? (
              <span className="text-muted-foreground">Not set</span>
            ) : (
              countryName(origin)
            )}
          </dd>
        </dl>
      )}
    </Panel>
  );
}

function CustomsForm({ spec, onDone }: { readonly spec: SpecDetail; readonly onDone: () => void }) {
  const id = useId();
  const save = useAtomSet(setSpecCustomsMutation, { mode: "promiseExit" });
  const [hsCode, setHsCode] = useState(spec.hsCode);
  const [origin, setOrigin] = useState(spec.originCountry ?? "");
  const [pending, setPending] = useState(false);

  const submit = async () => {
    const code = hsCode.trim();
    const country = origin.trim().toUpperCase();
    if (!/^[0-9.]{0,14}$/.test(code)) {
      toast.error("An HS code is digits and dots, such as 4819.10");
      return;
    }
    if (!/^([A-Z]{2})?$/.test(country)) {
      toast.error("Enter the country's two-letter code, such as CA or US");
      return;
    }
    setPending(true);
    const exit = await save({
      payload: { specNo: spec.specNo, hsCode: code, originCountry: country || null },
      reactivityKeys: [specsKey, despatchKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Customs details saved for item ${spec.specNo}`);
      onDone();
      return;
    }
    toast.error("Couldn't save the customs details", { description: describeExit(exit) });
  };

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-hs`}>HS code</Label>
        <Input
          id={`${id}-hs`}
          autoFocus
          autoComplete="off"
          maxLength={14}
          value={hsCode}
          onChange={(e) => setHsCode(e.target.value)}
          placeholder="Leave empty if unknown"
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-origin`}>Country of origin (two-letter code)</Label>
        <Input
          id={`${id}-origin`}
          autoComplete="off"
          maxLength={2}
          className="w-24 uppercase"
          value={origin}
          onChange={(e) => setOrigin(e.target.value)}
          placeholder={spec.boughtIn ? "" : "CA"}
        />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="outline" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}
