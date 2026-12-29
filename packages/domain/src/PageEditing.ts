import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";

/**
 * Who else is editing the page someone is on (docs/live-updates.md, "Who else is editing"). It
 * only tells people about each other: nobody is locked out, and nothing is saved with a record.
 */

const text = (max: number) =>
  Schema.String.pipe(Schema.check(Schema.isMinLength(1)), Schema.check(Schema.isMaxLength(max)));

/** A page by its address, without what follows the record: "/orders/1234". */
export const EditedPage = text(300);

/** How often a tab that is still editing says so. */
export const EDITING_BEAT_MS = 45_000;
/**
 * How long after it was last heard from a tab still counts: a browser closed without a word, or
 * a computer put to sleep. A hidden tab's timers may run only once a minute.
 */
export const EDITING_LAPSES_MS = 150_000;

export class PageEditor extends Schema.Class<PageEditor>("PageEditor")({
  userId: Schema.String,
  name: Schema.String,
}) {}

export class PageEditingRpcs extends RpcGroup.make(
  /** Everyone but the signed-in user with unsaved changes on a page, the first to start first. */
  Rpc.make("listPageEditors", {
    payload: { page: EditedPage },
    success: Schema.Array(PageEditor),
  }),
  /** A browser tab has unsaved changes on a page, still has, or no longer has. */
  Rpc.make("setPageEditing", {
    payload: { page: EditedPage, tab: text(60), editing: Schema.Boolean },
  }),
).middleware(Authentication) {}
