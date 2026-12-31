import { printedDescription } from "@rl-one/domain";
import { timesSigns } from "./text";

/** An item's description on paper a customer or a carrier gets (`printedDescription`). */
export const itemText = (description: string) => timesSigns(printedDescription(description));
