import { useEffect, useState } from "react";
import { useOpenRecordTab } from "@/components/app/record-tabs";
import { sayStopped } from "@/lib/unread-number";

/** The tabs whose boxes are the quote's own, by the name `?tab=` gives them. */
const TABS = ["quote", "costing"] as const;
type OwnTab = (typeof TABS)[number];

const BOX = "input[data-unread]";
const panelOf = (tab: OwnTab) => `[data-tab-panel="${tab}"]`;
const OWN_BOXES = TABS.map((tab) => `${panelOf(tab)} ${BOX}`).join(", ");

/**
 * The quote's number boxes holding something typed that can't be read or used (`Input` marks
 * them). Such text is never in the draft, so the draft alone says nothing changed: these count as
 * unsaved too, and stop whatever would save. `ref` goes on what holds the tabs.
 */
export function useUnreadBoxes() {
  const openTab = useOpenRecordTab();
  const [root, setRoot] = useState<HTMLElement | null>(null);
  /** The tabs with such a box, as text so an unchanged answer draws nothing again. */
  const [found, setFound] = useState("");
  useEffect(() => {
    if (!root) return;
    const look = () =>
      setFound(TABS.filter((tab) => root.querySelector(`${panelOf(tab)} ${BOX}`)).join(" "));
    look();
    const changes = new MutationObserver(look);
    changes.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-unread"],
    });
    return () => changes.disconnect();
  }, [root]);

  return {
    ref: setRoot,
    any: found !== "",
    /** Whether `tab` has one: it is kept as it is while another tab is open. */
    inTab: (tab: OwnTab) => found.split(" ").includes(tab),
    /** Whether there is one this moment, for a callback that outlives a render. */
    now: () => root?.querySelector(OWN_BOXES) != null,
    /**
     * Goes to the first one (inside `within`, when given) and says what is wrong with it, opening
     * its tab when another is open. False when there is none.
     */
    stop: (within: Element | null = root): boolean => {
      const box = within?.querySelector<HTMLInputElement>(within === root ? OWN_BOXES : BOX);
      if (!box) return false;
      const say = () => sayStopped(box, box.dataset.unread ?? "");
      const panel = box.closest<HTMLElement>("[data-tab-panel]");
      if (!panel?.hidden) {
        say();
        return true;
      }
      const shown = new MutationObserver(() => {
        if (panel.hidden) return;
        shown.disconnect();
        say();
      });
      shown.observe(panel, { attributeFilter: ["hidden"] });
      openTab(panel.dataset.tabPanel === "quote" ? undefined : panel.dataset.tabPanel);
      return true;
    },
  };
}
