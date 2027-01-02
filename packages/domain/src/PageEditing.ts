import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";

/**
 * docs/live-updates.md, "Who else is editing". It only tells people about each other: nobody is
 * locked out.
 */

const text = (max: number) =>
  Schema.String.check(Schema.isMinLength(1)).check(Schema.isMaxLength(max));

/** Without what follows the record: "/orders/1234". */
export const EditedPage = text(300);

/** How often a tab that is still editing says so. */
export const EDITING_BEAT_MS = 45_000;
/**
 * How long after it was last heard from a tab still counts: the browser may have closed without a
 * word. A hidden tab's timers may run only once a minute.
 */
export const EDITING_LAPSES_MS = 150_000;

export class PageEditor extends Schema.Class<PageEditor>("PageEditor")({
  userId: Schema.String,
  name: Schema.String,
}) {}

export class PageEditingRpcs extends RpcGroup.make(
  /** But the signed-in user, the first to start first. */
  Rpc.make("listPageEditors", {
    payload: { page: EditedPage },
    success: Schema.Array(PageEditor),
  }),
  /** A browser tab has unsaved changes on a page, still has, or no longer has. */
  Rpc.make("setPageEditing", {
    payload: { page: EditedPage, tab: text(60), editing: Schema.Boolean },
  }),
).middleware(Authentication) {}
