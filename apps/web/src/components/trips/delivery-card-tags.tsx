import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  DELIVERY_TAG_COLOURS,
  DELIVERY_TAG_NAME_MAX,
  type DeliveryCard,
  type DeliveryTag,
  type DeliveryTagColour,
  type TagWindow,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { SettingsIcon, TagIcon, TagsIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { useSaveInTurn } from "@/lib/save-in-turn";
import { cn } from "@/lib/utils";
import {
  deleteDeliveryTagMutation,
  deliveryTagsAtom,
  saveDeliveryTagMutation,
  setDeliveryCardTagsMutation,
  tripsKey,
} from "@/rpc/trips";

/**
 * Tags on the delivery board (Trello card 78): the list staff keep (Rush, Morning, Blind ship to
 * start), each card's tags, and the dialog that adds, renames, recolours and removes them.
 */

const TAG_CLASSES: Record<DeliveryTagColour, string> = {
  red: "bg-critical text-white",
  orange: "bg-serious-soft text-serious-ink",
  yellow: "bg-warning-soft text-warning-ink",
  green: "bg-success-soft text-success-ink",
  blue: "bg-info-soft text-info-ink",
  purple: "bg-purple-100 text-purple-900 dark:bg-purple-950 dark:text-purple-200",
  grey: "bg-muted text-foreground/80",
};

const COLOURS = Object.keys(DELIVERY_TAG_COLOURS) as ReadonlyArray<DeliveryTagColour>;

export function TagChip({ tag }: { readonly tag: Pick<DeliveryTag, "name" | "colour"> }) {
  return (
    <span
      className={cn(
        "rounded px-1.5 text-[10px] font-semibold tracking-wide uppercase",
        TAG_CLASSES[tag.colour],
      )}
    >
      {tag.name}
    </span>
  );
}

/** A card's tags, in the list's order. */
export const tagsOf = (card: DeliveryCard, tags: ReadonlyArray<DeliveryTag>) =>
  tags.filter((t) => card.tagIds.includes(t.tagId));

const orderText = (c: DeliveryCard) =>
  `${c.orderNo}/${c.lineNo}${c.callOffSeq === null ? "" : ` #${c.callOffSeq}`}`;

/** The card's tag button: tick or untick tags, or open the list to change it. */
export function CardTagsMenu({
  card,
  tags,
  onManage,
}: {
  readonly card: DeliveryCard;
  readonly tags: ReadonlyArray<DeliveryTag>;
  readonly onManage: () => void;
}) {
  // Ticked one right after another, on this card or the next: each is saved, in turn.
  const setTags = useSaveInTurn(setDeliveryCardTagsMutation);
  const canManage = useAccess().canCall("saveDeliveryTag");
  /** Ticks just made, shown until the board has them. */
  const [ticked, setTicked] = useState<ReadonlyMap<number, boolean>>(new Map());
  const saving = useRef(0);
  const isOn = (tagId: number) => ticked.get(tagId) ?? card.tagIds.includes(tagId);
  // The board read again: what it agrees with is no longer waited for.
  useEffect(() => {
    if (saving.current > 0) return;
    setTicked((was) => {
      const left = [...was].filter(([tagId, on]) => card.tagIds.includes(tagId) !== on);
      return left.length === was.size ? was : new Map(left);
    });
  }, [card.tagIds]);
  const toggle = async (tag: DeliveryTag, on: boolean) => {
    setTicked((was) => new Map(was).set(tag.tagId, on));
    saving.current += 1;
    const exit = await setTags({
      payload: {
        salesOrderLineId: card.salesOrderLineId,
        callOffSeq: card.callOffSeq,
        add: on ? [tag.tagId] : [],
        remove: on ? [] : [tag.tagId],
      },
      reactivityKeys: [tripsKey],
    });
    saving.current -= 1;
    if (Exit.isSuccess(exit)) return;
    setTicked((was) => new Map([...was].filter(([tagId]) => tagId !== tag.tagId)));
    toast.error(
      `${on ? `${tag.name} is not on` : `${tag.name} is still on`} order ${orderText(card)}: ${describeExit(exit) ?? "it could not be saved"}`,
    );
  };
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        // Opened again with nothing on its way: what the board says, whoever changed it.
        if (open && saving.current === 0) setTicked(new Map());
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Tags: order ${orderText(card)}`}
          title="Tags"
          className="text-muted-foreground h-6 gap-1 px-1.5 text-[11px] has-[>svg]:px-1.5"
        >
          <TagIcon className="size-3" />
          Tag
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuLabel className="text-muted-foreground text-xs">Tags</DropdownMenuLabel>
        {tags.length === 0 && (
          <span className="text-muted-foreground block px-2 py-1 text-xs">No tags yet.</span>
        )}
        {tags.map((t) => (
          <DropdownMenuCheckboxItem
            key={t.tagId}
            checked={isOn(t.tagId)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={(on) => void toggle(t, on === true)}
          >
            <TagChip tag={t} />
          </DropdownMenuCheckboxItem>
        ))}
        {canManage && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onManage}>
              <SettingsIcon />
              Add or remove tags…
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** "Tags" above the board: opens the list of tags. */
export function DeliveryTagsButton() {
  const [open, setOpen] = useState(false);
  if (!useAccess().canCall("saveDeliveryTag")) return null;
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <TagsIcon />
        Tags
      </Button>
      <DeliveryTagsDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

/** The board's tags: add one, rename or recolour one, or remove one from every card. */
export function DeliveryTagsDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Delivery board tags</DialogTitle>
          <DialogDescription>
            Tags go on delivery cards, such as Rush or Morning. Removing a tag takes it off every
            card. A <strong>blind ship</strong> tag makes the delivery's BOL start blind (no RL
            Packaging name, logo or address), wherever it is made. A <strong>morning</strong> or{" "}
            <strong>afternoon</strong> tag is its delivery window on the BOL and for the driver.
          </DialogDescription>
        </DialogHeader>
        {open && <TagList />}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TagList() {
  const result = useAtomValue(deliveryTagsAtom);
  const tags = AsyncResult.getOrElse(result, () => []);
  return (
    <div className="flex flex-col gap-2">
      {!AsyncResult.isSuccess(result) && (
        <span className="text-muted-foreground text-sm">Loading tags…</span>
      )}
      {tags.map((t) => (
        <TagRow key={`${t.tagId}|${t.name}|${t.colour}|${t.blind}|${t.deliveryWindow}`} tag={t} />
      ))}
      <TagRow tag={null} />
    </div>
  );
}

/** One tag of the list, or the row that adds one (`tag` null). */
function TagRow({ tag }: { readonly tag: DeliveryTag | null }) {
  const save = useAtomSet(saveDeliveryTagMutation, { mode: "promiseExit" });
  const remove = useAtomSet(deleteDeliveryTagMutation, { mode: "promiseExit" });
  const [name, setName] = useState(tag?.name ?? "");
  const [colour, setColour] = useState<DeliveryTagColour>(tag?.colour ?? "blue");
  const [blind, setBlind] = useState(tag?.blind ?? false);
  const [window, setWindow] = useState<TagWindow | null>(tag?.deliveryWindow ?? null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const trimmed = name.trim();
  const changed =
    tag === null ||
    trimmed !== tag.name ||
    colour !== tag.colour ||
    blind !== tag.blind ||
    window !== tag.deliveryWindow;
  const who = tag ? tag.name : "new tag";

  const onSave = async () => {
    if (!trimmed) return;
    setBusy(true);
    const exit = await save({
      payload: {
        ...(tag ? { tagId: tag.tagId } : {}),
        name: trimmed,
        colour,
        blind,
        deliveryWindow: window,
      },
      reactivityKeys: [tripsKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(tag ? `Tag ${exit.value.name} saved` : `Tag ${exit.value.name} added`);
      if (!tag) {
        setName("");
        setBlind(false);
        setWindow(null);
      }
    } else toast.error(describeExit(exit) ?? "Could not save the tag");
  };

  const onDelete = async () => {
    if (!tag) return;
    setBusy(true);
    const exit = await remove({ payload: { tagId: tag.tagId }, reactivityKeys: [tripsKey] });
    setBusy(false);
    if (Exit.isSuccess(exit)) toast.success(`Tag ${tag.name} removed`);
    else toast.error(describeExit(exit) ?? "Could not remove the tag");
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void onSave();
      }}
      className={cn(
        "flex flex-wrap items-center gap-2",
        tag === null && "border-t pt-3 [&_label]:sr-only",
      )}
    >
      <span className="w-24 shrink-0">
        <TagChip tag={{ name: trimmed || "New tag", colour }} />
      </span>
      <Label htmlFor={`tag-name-${tag?.tagId ?? "new"}`} className="sr-only">
        {tag ? `Tag name: ${tag.name}` : "New tag name"}
      </Label>
      <Input
        id={`tag-name-${tag?.tagId ?? "new"}`}
        value={name}
        maxLength={DELIVERY_TAG_NAME_MAX}
        placeholder={tag ? undefined : "New tag"}
        onChange={(e) => setName(e.target.value)}
        className="h-8 w-40"
      />
      <Select value={colour} onValueChange={(v) => setColour(v as DeliveryTagColour)}>
        <SelectTrigger
          size="sm"
          aria-label={tag ? `Colour: ${tag.name}` : "New tag colour"}
          className="w-28"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {COLOURS.map((c) => (
            <SelectItem key={c} value={c}>
              {DELIVERY_TAG_COLOURS[c]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={window ?? "none"}
        onValueChange={(v) => setWindow(v === "none" ? null : (v as TagWindow))}
      >
        <SelectTrigger
          size="sm"
          aria-label={tag ? `Delivery window: ${tag.name}` : "New tag delivery window"}
          className="w-28"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">Any time</SelectItem>
          <SelectItem value="am">Morning</SelectItem>
          <SelectItem value="pm">Afternoon</SelectItem>
        </SelectContent>
      </Select>
      <span className="flex items-center gap-1.5 text-xs">
        <Checkbox
          id={`tag-blind-${tag?.tagId ?? "new"}`}
          checked={blind}
          aria-label={`Blind ship: ${who}`}
          onCheckedChange={(v) => setBlind(v === true)}
        />
        <span aria-hidden>Blind ship</span>
      </span>
      <span className="ml-auto flex gap-1">
        {(tag === null || changed) && (
          <Button
            type="submit"
            size="sm"
            variant={tag ? "default" : "outline"}
            disabled={!trimmed || busy}
          >
            {tag ? "Save" : "Add tag"}
          </Button>
        )}
        {tag &&
          (confirming ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => void onDelete()}
              >
                Remove from every card
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                Keep
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`Remove tag ${tag.name}`}
              onClick={() => setConfirming(true)}
            >
              Remove
            </Button>
          ))}
      </span>
    </form>
  );
}
