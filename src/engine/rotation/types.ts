import type { AttackSlot, RotationEntry, SpecRotation } from "@/data/types";
import type { AbilityResult, PowerKind, WhiteResult } from "@/engine/abilities";

export type CastLimit = "cooldown" | "duration" | "time" | "resource" | "swings" | "procs" | "builder";

/** Casts per minute of one ability and its damage. */
export interface CastLine {
  key: string;
  entry: RotationEntry | null; // null for procs
  ability: AbilityResult;
  perMinute: number;
  damagePerMinute: number;
  dps: number;
  limit: CastLimit;
  healingPerMinute: number; // Phase 8: raw healing and absorbs (before overheal)
  hps: number; // Phase 8: effective healing per second (after overheal)
}
export interface WhiteLine {
  white: WhiteResult;
  swingsPerMinute: number; // white swings that happen (main hand: minus Heroic Strike swings)
  dps: number;
}
/** Phase 8: the analytical mana model of a mana rotation (section 4.3). Per second values. */
export interface ManaModel {
  max: number;
  spent: number; // gross mana cost per second of the rotation
  returned: number; // mana gained per second from the casts (Illumination, Water Shield ...)
  regenCasting: number; // MP5 + Spirit regeneration x "while casting" % (inside the five-second rule)
  regenIdle: number; // MP5 + full Spirit regeneration (outside the five-second rule)
  net: number; // spent - returned - regenCasting (> 0: the mana pool drains)
  oomSeconds: number | null; // from full mana with regeneration; null when the rotation never runs dry
  sustainable: number; // share of the time the rotation can be cast forever (1 = mana never limits)
  sustainableDps: number; // dps x sustainable
  sustainableHps: number; // effective hps x sustainable
  dpm: number; // damage per net mana (0 without damage)
  hpm: number; // effective healing per net mana (0 without healing)
}
export interface RotationResult {
  rotation: SpecRotation;
  power: PowerKind | null;
  casts: CastLine[];
  white: Partial<Record<AttackSlot, WhiteLine>>;
  extras: { label: string; dps: number }[];
  dps: number;
  timeUsedPct: number; // share of the minute spent on GCDs, casts and channels
  resource: { power: PowerKind; incomePerMinute: number; spentPerMinute: number } | null;
  manaPerSecond: number; // mana spent per second (0 for rage/energy rotations)
  oomSeconds: number | null; // seconds until out of mana from full, ignoring regeneration; null if no mana is spent
  skipped: { ability: string; reason: string }[];
  hps: number; // Phase 8: raw healing and absorbs per second (before overheal)
  effectiveHps: number; // Phase 8: after overheal
  mana: ManaModel | null; // Phase 8: null when the rotation spends no mana
}
