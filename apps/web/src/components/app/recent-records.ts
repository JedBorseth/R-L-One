import { type Permission, SEARCH_KIND_PERMISSIONS, SearchKind } from "@rl-one/domain";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * The records someone last opened from the ⌘K menu, kept in their browser and offered when
 * the menu opens empty. Only what it takes to list and open them: no status or date, which go
 * stale, and no money. Pages visited another way aren't added, because a URL holds a number
 * but not the name to show beside it.
 */

const RecentRecord = Schema.Struct({
  kind: SearchKind,
  key: Schema.String,
  number: Schema.String,
  title: Schema.String,
  subtitle: Schema.String,
  /** The account a contact opens. */
  accountCode: Schema.NullOr(Schema.String),
});
export type RecentRecord = typeof RecentRecord.Type;

const Stored = Schema.fromJsonString(
  Schema.Struct({ user: Schema.String, records: Schema.Array(RecentRecord) }),
);
const decode = Schema.decodeUnknownOption(Stored);

const STORAGE_KEY = "rl-one:recent-records";
/**
 * Quotes opened any way, for the quote page's Recent quotes. Kept apart from the ⌘K menu's, so
 * a morning of quoting doesn't push the orders and customers out of that.
 */
export const RECENT_QUOTES = "rl-one:recent-quotes";
const MAX_RECENTS = 6;

/** The stored recents; undefined when there are none, they are junk or they are another user's. */
export const decodeRecents = (
  stored: string | null,
  userId: string,
): ReadonlyArray<RecentRecord> | undefined =>
  Option.getOrUndefined(
    Option.filter(decode(stored), (value) => value.user === userId),
  )?.records.slice(0, MAX_RECENTS);

/** `records` with `record` first, once. */
export const withRecent = (
  records: ReadonlyArray<RecentRecord>,
  { kind, key, number, title, subtitle, accountCode }: RecentRecord,
): ReadonlyArray<RecentRecord> =>
  [
    { kind, key, number, title, subtitle, accountCode },
    ...records.filter((r) => r.kind !== kind || r.key !== key),
  ].slice(0, MAX_RECENTS);

/** The recents whose screens `permissions` still open (a role may have been taken away). */
export const openableRecents = (
  records: ReadonlyArray<RecentRecord>,
  permissions: ReadonlyArray<Permission>,
) => records.filter((r) => permissions.includes(SEARCH_KIND_PERMISSIONS[r.kind]));

/** This user's recents. Another user's, on a shared computer, are cleared on sight. */
export const readRecents = (
  userId: string,
  storageKey: string = STORAGE_KEY,
): ReadonlyArray<RecentRecord> => {
  // Storage can be blocked or full, so every access may throw.
  try {
    const stored = localStorage.getItem(storageKey);
    const records = decodeRecents(stored, userId);
    if (stored !== null && records === undefined) localStorage.removeItem(storageKey);
    return records ?? [];
  } catch {
    return [];
  }
};

const write = (userId: string, storageKey: string, records: ReadonlyArray<RecentRecord>) => {
  try {
    localStorage.setItem(storageKey, JSON.stringify({ user: userId, records }));
  } catch {
    // The menus work without recents.
  }
};

/** Puts `record` at the top of this user's recents. */
export const rememberRecord = (
  userId: string,
  record: RecentRecord,
  storageKey: string = STORAGE_KEY,
): void => write(userId, storageKey, withRecent(readRecents(userId, storageKey), record));

/** Gives a renamed customer's recents its new code: the account itself and its contacts. */
export const recodeCustomerRecents = (
  userId: string,
  from: string,
  to: string,
  storageKey: string = STORAGE_KEY,
): void =>
  write(
    userId,
    storageKey,
    readRecents(userId, storageKey).map((r) =>
      r.kind === "customer" && r.key === from
        ? { ...r, key: to, number: to }
        : r.kind === "contact" && r.accountCode === from
          ? { ...r, accountCode: to }
          : r,
    ),
  );

/** Takes a deleted record out of this user's recents. */
export const forgetRecord = (
  userId: string,
  { kind, key }: Pick<RecentRecord, "kind" | "key">,
  storageKey: string = STORAGE_KEY,
): void =>
  write(
    userId,
    storageKey,
    readRecents(userId, storageKey).filter((r) => r.kind !== kind || r.key !== key),
  );
