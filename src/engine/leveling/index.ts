// Phase 8 leveling model (section 4.4). Pure arithmetic on numbers the damage engine already computed.
import type { PowerKind } from "@/engine/abilities";

/**
 * Food and drink by required level: the best vendor/conjured item a player can use, and the SpellEffect value of its
 * "Food" (aura 84 MOD_REGEN, health) or "Drink" (aura 85 MOD_POWER_REGEN, mana) spell, per 5 seconds while sitting.
 * src: SpellEffect (Forever 1.60.1.71139) of the spells named; items' RequiredLevel from ItemSparse; the item -> spell
 * link (ItemEffect) is not exported, so it is the Classic one (Refreshing Spring Water 159 -> 430 ...). [VERIFY Q88]
 */
export const REST_TIERS: readonly {
  level: number;
  food: number;
  foodSpell: number;
  drink: number;
  drinkSpell: number;
  items: string;
}[] = [
  {
    level: 1,
    food: 17,
    foodSpell: 433,
    drink: 42,
    drinkSpell: 430,
    items: "Tough Jerky, Refreshing Spring Water",
  },
  { level: 5, food: 58, foodSpell: 434, drink: 104, drinkSpell: 431, items: "Haunch of Meat, Ice Cold Milk" },
  { level: 15, food: 115, foodSpell: 435, drink: 174, drinkSpell: 432, items: "Mutton Chop, Melon Juice" },
  {
    level: 25,
    food: 162,
    foodSpell: 1127,
    drink: 249,
    drinkSpell: 1133,
    items: "Wild Hog Shank, Sweet Nectar",
  },
  {
    level: 35,
    food: 232,
    foodSpell: 1129,
    drink: 332,
    drinkSpell: 1135,
    items: "Cured Ham Steak, Moonberry Juice",
  },
  {
    level: 45,
    food: 358,
    foodSpell: 1131,
    drink: 489,
    drinkSpell: 1137,
    items: "Roasted Quail, Morning Glory Dew",
  },
  {
    level: 55,
    food: 358,
    foodSpell: 1131,
    drink: 700,
    drinkSpell: 22734,
    items: "Conjured Cinnamon Roll, Conjured Crystal Water",
  },
];
/** Seconds between two kills spent finding and pulling the next mob. [assumption, Q89] */
export const PULL_SEC = 10;

export function restTier(level: number) {
  let t = REST_TIERS[0]!;
  for (const x of REST_TIERS) if (x.level <= level) t = x;
  return t;
}

/** A heal spell used between pulls (raw numbers: no overheal, the player heals exactly the damage taken). */
export interface SelfHeal {
  name: string;
  perCast: number; // expected healing per cast (one target)
  cost: number; // mana
  castSec: number; // time per cast (cast time or GCD)
}
export interface LevelingInput {
  level: number;
  mob: { level: number; health: number; autoAttackDps: number };
  armorFormula: { base: number; perLevel: number; cap: number };
  dps: number; // owner + pet vs the same-level mob
  power: PowerKind | null; // resource of the leveling rotation
  mana: {
    max: number;
    spent: number; // mana per second while fighting, net of mana returned by casts
    regenCasting: number; // per second while fighting
    regenIdle: number; // per second out of combat (Spirit + MP5)
  } | null;
  armor: number; // player armor
  maxHealth: number;
  selfHeal: SelfHeal | null; // null: eat to recover health
}
export interface LevelingResult {
  ttk: number; // seconds to kill one mob
  manaPerKill: number | null; // mana spent per kill net of regeneration (null: no mana)
  killsPerBar: number | null; // kills on a full mana bar (null: no mana or mana never runs out)
  damageTakenPerKill: number;
  armorReduction: number; // % of the mob's melee damage removed by armor
  killsPerLife: number | null; // kills before health runs out without resting (null: no damage taken)
  selfHeal: { name: string; casts: number; mana: number; seconds: number } | null;
  eatSec: number; // seconds eating per kill (0 with a self-heal)
  drinkSec: number; // seconds drinking per kill
  downtimeSec: number; // healing casts + max(eating, drinking)
  cycleSec: number; // ttk + downtime + PULL_SEC
  killsPerHour: number;
  rest: (typeof REST_TIERS)[number];
}

/**
 * One pull of a same-level mob (section 4.4): fight for ttk = health / dps, take its auto-attack damage reduced by your
 * armor, spend mana net of in-combat regeneration, then recover: heal yourself (if a self-heal is chosen) and eat/drink
 * at the same time (downtime = the longer of the two, drinking also gets out-of-combat regeneration). Kills per hour =
 * 3600 / (ttk + downtime + PULL_SEC). The mob always hits (no avoidance) and attacks you, not your pet. [VERIFY Q89]
 */
export function levelingEstimate(x: LevelingInput): LevelingResult | null {
  if (x.dps <= 0) return null;
  const rest = restTier(x.level);
  const ttk = x.mob.health / x.dps;
  const k = x.armor / (x.armor + x.armorFormula.base + x.armorFormula.perLevel * x.mob.level);
  const dr = Math.min(x.armorFormula.cap, Math.max(0, k));
  const damageTakenPerKill = x.mob.autoAttackDps * (1 - dr) * ttk;
  const m = x.mana;
  const manaPerKill = m ? Math.max(0, (m.spent - m.regenCasting) * ttk) : null;
  let healMana = 0;
  let healSec = 0;
  let selfHeal: LevelingResult["selfHeal"] = null;
  if (x.selfHeal && m && x.selfHeal.perCast > 0) {
    const casts = damageTakenPerKill / x.selfHeal.perCast;
    healMana = casts * x.selfHeal.cost;
    healSec = casts * x.selfHeal.castSec;
    selfHeal = { name: x.selfHeal.name, casts, mana: healMana, seconds: healSec };
  }
  const eatSec = selfHeal ? 0 : damageTakenPerKill / (rest.food / 5);
  const drinkSec = m ? ((manaPerKill ?? 0) + healMana) / (rest.drink / 5 + m.regenIdle) : 0;
  const downtimeSec = healSec + Math.max(eatSec, drinkSec);
  const cycleSec = ttk + downtimeSec + PULL_SEC;
  return {
    ttk,
    manaPerKill,
    killsPerBar: m && manaPerKill && manaPerKill > 0 ? m.max / manaPerKill : null,
    damageTakenPerKill,
    armorReduction: dr * 100,
    killsPerLife: damageTakenPerKill > 0 ? x.maxHealth / damageTakenPerKill : null,
    selfHeal,
    eatSec,
    drinkSec,
    downtimeSec,
    cycleSec,
    killsPerHour: 3600 / cycleSec,
    rest,
  };
}
