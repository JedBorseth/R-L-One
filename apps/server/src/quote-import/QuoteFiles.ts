import { ATTACHMENT_MAX_BYTES, attachmentFileType } from "@rl-one/domain";

/**
 * Which of the old quote files go on which imported quote (Trello card 115,
 * docs/quote-import.md, "Attaching the original files"). Pure: `pnpm import:quote-files`
 * reads the snapshot and the database, asks this what to attach, then attaches it.
 *
 * "Item" here is what one old quote was read into: a quote, or the item it has become. It names
 * the file it was read from (`aiConversion.sourceFile`,
 * `04 Quotes/<letter>/<customer folder>/Actualized/<item folder>/<file>`). That file goes on the item, and so does the rest of its folder (the letter, a CAD,
 * a PDF), subfolders included. When a folder holds more than one imported item (a top and a
 * tray), a file whose name gives item numbers goes on those items, and one that names none
 * (the letter quoting them all) goes on every item of the folder. A file loose in a customer's
 * `Actualized` folder is the item's only when its name says so; the rest are left for a person.
 */

/** Where the import's source paths start: the shared drive's quotes folder. */
export const QUOTES_ROOT = "04 Quotes/";

/** What the quote import made, as the database has it: a quote, or the item it became. */
export interface ImportedItem {
  readonly itemNo: string;
  /** The quote's key; null for an item. */
  readonly quoteNo: number | null;
  readonly customerCode: string | null;
  /** `aiConversion.sourceFile`. */
  readonly sourceFile: string;
}

/** A file in the snapshot: its path under `04 Quotes/`, and its size in bytes. */
export interface SnapshotFile {
  readonly path: string;
  readonly size: number;
}

/** A file to attach to an item. */
export interface PlannedFile {
  /** Under the snapshot, as `SnapshotFile.path`. */
  readonly path: string;
  /** As the attachment keeps it: `04 Quotes/` and `path`. */
  readonly sourcePath: string;
  readonly fileName: string;
  readonly size: number;
  /** The file the item was read from. */
  readonly isSource: boolean;
}

/**
 * - `attached`: the source file and every other file of its folder are on the item (now or by
 *   an earlier run).
 * - `partly attached`: the source file is, but it sits loose in the customer's `Actualized`
 *   folder, and files there that name no item were left for a person.
 * - `no source file`: the source file can't be attached (not in the snapshot, or not a kind
 *   of file RL One keeps); a person attaches the quote by hand.
 */
export type QuoteFilesOutcome = "attached" | "partly attached" | "no source file";

export interface ItemPlan {
  readonly item: ImportedItem;
  readonly outcome: QuoteFilesOutcome;
  /** Files to attach now. */
  readonly attach: ReadonlyArray<PlannedFile>;
  /** Files an earlier run attached. */
  readonly alreadyAttached: number;
  /** What a person needs to know, in a few words; empty when nothing. */
  readonly detail: string;
}

/** True when the outcome leaves work for a person: the no-match list. */
export const needsAPerson = (plan: ItemPlan): boolean => plan.outcome !== "attached";

/** The key of an attachment the run already made: item number and source path. */
export const attachedKey = (itemNo: string, sourcePath: string) => `${itemNo}\n${sourcePath}`;

const dirname = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** A name RL One keeps (at most 200 letters), keeping its extension. */
export const storedName = (fileName: string): string => {
  const name = fileName.trim();
  if (name.length <= 200) return name;
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0] ?? "";
  return `${name.slice(0, 200 - ext.length).trimEnd()}${ext}`;
};

/** True when `fileName` names item `itemNo` as a whole word: ZZW138A, not ZZW138 or ZZW1380. */
export const namesItem = (fileName: string, itemNo: string): boolean => {
  const escaped = itemNo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}($|[^A-Za-z0-9])`, "i").test(fileName);
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What to attach to each of `items`, from the snapshot's `files`, leaving out what `attached`
 * (`attachedKey`s) says an earlier run attached. Every item gets a plan, in the order given.
 */
export const planQuoteFiles = (
  items: ReadonlyArray<ImportedItem>,
  files: ReadonlyArray<SnapshotFile>,
  attached: ReadonlySet<string>,
): ReadonlyArray<ItemPlan> => {
  const folderOf = (item: ImportedItem) =>
    item.sourceFile.startsWith(QUOTES_ROOT)
      ? dirname(item.sourceFile.slice(QUOTES_ROOT.length))
      : null;
  const byFolder = new Map<string, Array<ImportedItem>>();
  for (const item of items) {
    const folder = folderOf(item);
    if (folder === null) continue;
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), item]);
  }
  const folders = [...byFolder.keys()];

  /** The files under `folder`, leaving out those under another item's folder inside it. */
  const filesUnder = (folder: string) => {
    const nested = folders.filter((f) => f.startsWith(`${folder}/`));
    return files.filter(
      (f) => f.path.startsWith(`${folder}/`) && !nested.some((n) => f.path.startsWith(`${n}/`)),
    );
  };
  const listed = new Map<string, ReadonlyArray<SnapshotFile>>();

  return items.map((item): ItemPlan => {
    const folder = folderOf(item);
    if (folder === null) {
      return {
        item,
        outcome: "no source file",
        attach: [],
        alreadyAttached: 0,
        detail: `not read from the ${QUOTES_ROOT.slice(0, -1)} folders`,
      };
    }
    const sourceRel = item.sourceFile.slice(QUOTES_ROOT.length);
    const inFolder = listed.get(folder) ?? filesUnder(folder);
    listed.set(folder, inFolder);

    // Who else has files here: items read from the same folder or one inside it, or, when the
    // file sits loose in a customer's Actualized folder, every item of that customer.
    const others = [
      ...(byFolder.get(folder) ?? []).filter((o) => o.itemNo !== item.itemNo),
      ...folders.filter((f) => f.startsWith(`${folder}/`)).flatMap((f) => byFolder.get(f) ?? []),
    ];
    const loose = /^actualized/i.test(basename(folder));
    const namesOther = (name: string) => others.some((o) => namesItem(name, o.itemNo));
    const mine = (f: SnapshotFile) => {
      const name = basename(f.path);
      if (f.path === sourceRel || namesItem(name, item.itemNo)) return true;
      return loose ? false : !namesOther(name);
    };

    const notes: Array<string> = [];
    const attach: Array<PlannedFile> = [];
    let already = 0;
    let unkept = 0;
    let sourceOk = false;
    let sourceWhy = "the file it was read from is not in the snapshot";
    for (const f of inFolder.filter(mine)) {
      const isSource = f.path === sourceRel;
      const fileName = storedName(basename(f.path));
      const why = !attachmentFileType(fileName)
        ? "not a kind of file RL One keeps"
        : f.size === 0
          ? "empty"
          : f.size > ATTACHMENT_MAX_BYTES
            ? "bigger than RL One keeps"
            : null;
      if (why !== null) {
        if (isSource) sourceWhy = `the file it was read from is ${why}`;
        else unkept += 1;
        continue;
      }
      if (isSource) sourceOk = true;
      const sourcePath = `${QUOTES_ROOT}${f.path}`;
      if (attached.has(attachedKey(item.itemNo, sourcePath))) {
        already += 1;
        continue;
      }
      attach.push({ path: f.path, sourcePath, fileName, size: f.size, isSource });
    }
    // In a folder shared with other items, a file naming only them is theirs: nothing is left.
    const left = loose ? inFolder.filter((f) => !mine(f)).length : 0;
    if (!sourceOk) notes.push(sourceWhy);
    if (left > 0)
      notes.push(
        `loose in the customer's Actualized folder: ${plural(left, "other file")} there left for a person`,
      );
    else if (others.length > 0) {
      const names = others.map((o) => o.itemNo);
      notes.push(
        `folder shared with ${names.slice(0, 5).join(", ")}${names.length > 5 ? "…" : ""}`,
      );
    }
    if (unkept > 0) notes.push(`${plural(unkept, "file")} of a kind RL One doesn't keep`);
    if (already > 0) notes.push(`${already} attached before`);
    return {
      item,
      outcome: !sourceOk ? "no source file" : left > 0 ? "partly attached" : "attached",
      attach,
      alreadyAttached: already,
      detail: notes.join("; "),
    };
  });
};
