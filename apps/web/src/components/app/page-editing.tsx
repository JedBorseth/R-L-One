import { useAtomSet } from "@effect/atom-react";
import { EDITING_BEAT_MS } from "@rl-one/domain";
import { useParams, useRouterState } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { useEffect } from "react";
import { editedPage, onEditingChange, showOtherEditors, useEditingHere } from "@/lib/editing";
import { RlOneClient } from "@/rpc-client";

// Lookups, not mutations: neither makes anything on screen out of date.
const listPageEditorsLookup = RlOneClient.lookup("listPageEditors");
const setPageEditingLookup = RlOneClient.lookup("setPageEditing");

let tab: string | undefined;
/** This tab, until it is reloaded. Made when first asked for: a worker can't while it loads. */
const thisTab = () => {
  tab ??= crypto.randomUUID();
  return tab;
};
/** With nothing pressed for this long the tab goes quiet, so the database may sleep. */
const IDLE_MS = 15 * 60_000;
/** While somebody else is editing, how often to check that they haven't gone without a word. */
const RECHECK_MS = 60_000;

/** One after another, so a "stopped" never overtakes its "started". */
let lastSaid: Promise<unknown> = Promise.resolve();

/** The page is closing: a call the browser finishes by itself, as nothing here runs after it. */
const sayGone = (page: string) =>
  void fetch("/rpc", {
    method: "POST",
    keepalive: true,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      _tag: "Request",
      id: "1",
      tag: "setPageEditing",
      payload: { page, tab: thisTab(), editing: false },
      headers: [],
    }),
  }).catch(() => {});

/**
 * Tells the server while this tab holds unsaved changes on the page, and finds out who else
 * does (docs/live-updates.md, "Who else is editing"). Draws nothing: `EditingLabel` does.
 */
export function PageEditing() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const page = editedPage(pathname, useParams({ strict: false }));
  const editing = useEditingHere();
  const list = useAtomSet(listPageEditorsLookup, { mode: "promiseExit" });
  const set = useAtomSet(setPageEditingLookup, { mode: "promiseExit" });

  useEffect(() => {
    if (page === undefined || !editing) return;
    const say = (stillEditing: boolean) => {
      lastSaid = lastSaid.then(() =>
        set({ payload: { page, tab: thisTab(), editing: stillEditing } }),
      );
    };
    let touchedAt = Date.now();
    const idle = () => Date.now() - touchedAt >= IDLE_MS;
    const onTouch = () => {
      const back = idle();
      touchedAt = Date.now();
      if (back) say(true);
    };
    const onHide = () => sayGone(page);
    say(true);
    const beat = setInterval(() => {
      if (!idle()) say(true);
    }, EDITING_BEAT_MS);
    document.addEventListener("keydown", onTouch);
    document.addEventListener("pointerdown", onTouch);
    window.addEventListener("pagehide", onHide);
    return () => {
      clearInterval(beat);
      document.removeEventListener("keydown", onTouch);
      document.removeEventListener("pointerdown", onTouch);
      window.removeEventListener("pagehide", onHide);
      say(false);
    };
  }, [page, editing, set]);

  useEffect(() => {
    if (page === undefined) return;
    let current = true;
    let someone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      clearTimeout(timer);
      const exit = await list({ payload: { page } });
      if (!current) return;
      if (Exit.isSuccess(exit)) {
        someone = exit.value.length > 0;
        showOtherEditors(exit.value.map((editor) => editor.name));
      }
      clearTimeout(timer);
      // A hidden tab asks nothing; showing it looks again.
      if (someone) timer = setTimeout(() => !document.hidden && void look(), RECHECK_MS);
    };
    const onVisible = () => {
      if (someone && !document.hidden) void look();
    };
    void look();
    const stopHearing = onEditingChange(() => void look());
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      current = false;
      clearTimeout(timer);
      stopHearing();
      document.removeEventListener("visibilitychange", onVisible);
      showOtherEditors([]);
    };
  }, [page, list]);

  return null;
}
