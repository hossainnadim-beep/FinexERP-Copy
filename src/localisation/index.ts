import { bangladeshPack } from "./bd";
import { genericPack } from "./generic";
import type { LocalisationPack } from "./types";

export type { FeatureDefinition, LocalisationPack, TemplateAccount } from "./types";

const PACKS: Record<string, LocalisationPack> = {
  [bangladeshPack.code]: bangladeshPack,
  [genericPack.code]: genericPack,
};

export const DEFAULT_PACK_CODE = bangladeshPack.code;

export function listPacks(): LocalisationPack[] {
  return Object.values(PACKS);
}

export function getPack(code: string): LocalisationPack {
  const pack = PACKS[code];
  if (!pack) throw new Error(`Unknown localisation pack: ${code}`);
  return pack;
}
