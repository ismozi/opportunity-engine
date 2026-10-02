import { familyLabel } from "@oe/core";

/** "Cost of a capability collapsed (speech, vision…)" → "Cost of a capability collapsed". Server components only. */
export const shortFamily = (family: string) => familyLabel(family).replace(/\s*\([^)]*\)\s*$/, "");
