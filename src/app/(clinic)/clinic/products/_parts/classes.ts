import { DRUG_CLASSES } from "@/lib/catalogue/enums";
import { MODULE_DRUG_CLASSES, type ModuleFlags } from "@/lib/catalogue/modules";

/** The classes a form offers: a switched-off module's are left out, except the one this product already has. */
export function offeredClasses(flags: ModuleFlags, kept?: string) {
  const hidden = new Set<string>(Object.entries(MODULE_DRUG_CLASSES).filter(([module]) => !flags[module as keyof ModuleFlags]).flatMap(([, classes]) => classes ?? []));
  return DRUG_CLASSES.filter((c) => c === kept || !hidden.has(c));
}
