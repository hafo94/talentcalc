import type { Spell } from "@/data/types";
import type { SourcedEffect } from "@/engine/stats";
import { collectMods, type ModTotals } from "./mods";
import type { ModSource } from "./types";

/**
 * Phase 9: shaman weapon imbues from the data (pipeline v5: `Spell.enchant` = the SpellItemEnchantment of effect 360,
 * `Spell.links` = the spells the tooltip names). Shamans cannot dual wield in Forever (classes.json), so an imbue is on
 * the main hand. The first imbue of the rotation counts (see selfBuffSpells).
 *   Windfury Weapon: equip spell 439431 procs at `proc.chance` (20%) with a `categoryRecoveryMs` (1.5 s) internal
 *     cooldown on melee auto attacks and melee specials (ProcTypeMask 0x14); linked 16361: aura 99 extra AP (333,
 *     Elemental Weapons +40% via op 3) and effect 19 extra attacks (2).
 *   Rockbiter Weapon: equip spell 16313 aura 99 attack power (554, Elemental Weapons +20% via op 3), a stat effect.
 *   Flametongue Weapon: equip spell 436519 procs at 100% on the same hits; damage = linked "Flametongue Weapon Proc"
 *     (16344) points / 100 x weapon speed (tooltip "$16344m1/77 .. $16344m1/25 based on the speed of the weapon") plus the
 *     linked "Flametongue Attack" (10444: 0 + 0.1 x fire spell power), Elemental Weapons +15% (op 0) [VERIFY Q93].
 *   Frostbrand Weapon: combat spell 16353 (158 Frost + 0.1 x spell power) at FROSTBRAND_PPM (the enchantment has no
 *     chance: EffectPointsMin 0) [VERIFY Q93].
 */
export const EFFECT_WEAPON_IMBUE = 360;
const ENCHANT_COMBAT_SPELL = 1;
const ENCHANT_EQUIP_SPELL = 3;
const APPLY_AURA = 6;
const AURA_MOD_ATTACK_POWER = 99;
const EXTRA_ATTACKS = 19;
const SCHOOL_DAMAGE = 2;
const DUMMY = 3;
/** ProcTypeMask bit 0x10 DONE_SPELL_MELEE_DMG_CLASS: melee specials (Stormstrike) proc it too. */
const PROC_MELEE_SPECIAL = 0x10;
/** src: Classic 1.12 Frostbrand Weapon 9 procs per minute (no chance in Forever's enchantment). [VERIFY Q93] */
export const FROSTBRAND_PPM = 9;

export const isImbue = (s: Spell | undefined): boolean =>
  !!s && s.effects.some((e) => e.effect === EFFECT_WEAPON_IMBUE);

export interface WindfuryImbue {
  chance: number; // % per eligible hit
  icdSec: number; // internal cooldown between procs
  attacks: number; // extra attacks per proc
  attackPower: number; // extra AP of the extra attacks (after talent mods)
  specials: boolean; // melee specials can proc it
}
export interface ProcImbue {
  name: string; // "Flametongue Weapon (proc)"
  spell: Spell; // the damage spell evaluated as a proc (Flametongue Attack, Frostbrand Attack)
  chance: number | null; // % per landed hit; null: use ppm
  ppm: number | null;
  bonus: number; // Flametongue: extra direct damage before multipliers (proc points / 100 x weapon speed)
  specials: boolean;
}
export interface Imbue {
  spell: Spell;
  windfury: WindfuryImbue | null;
  proc: ProcImbue | null;
  attackPower: number; // Rockbiter (applied as a stat effect by prepareDamage)
}

function linkedSpells(spell: Spell, spells: ReadonlyMap<number, Spell>): Spell[] {
  return (spell.links ?? []).map((id) => spells.get(id)).filter((s): s is Spell => s !== undefined);
}
function enchantSpells(spell: Spell, spells: ReadonlyMap<number, Spell>, type: number) {
  return (spell.enchant?.spells ?? [])
    .filter((x) => x.type === type)
    .map((x) => ({ spell: spells.get(x.spell), points: x.points }))
    .filter((x): x is { spell: Spell; points: number } => x.spell !== undefined);
}
const value = (
  spell: Spell,
  index: number,
  mods: ModTotals | null,
  effectValue: EffectValue,
  level: number,
) => {
  const e = spell.effects.find((x) => x.index === index);
  return e ? effectValue(spell, e, level, mods) : 0;
};
type EffectValue = (
  spell: Spell,
  e: Spell["effects"][number],
  level: number,
  mods: ModTotals | null,
) => number;

/** The imbue of a rotation (first self-buff with effect 360) with talent modifiers applied. */
const dummyIndex = (s: Spell) => s.effects.find((e) => e.effect === DUMMY)?.index ?? -1;

export function imbueOf(
  selfBuffs: readonly Spell[],
  spells: ReadonlyMap<number, Spell>,
  mods: readonly ModSource[],
  classSet: number,
  mainHandSpeed: number,
  effectValue: EffectValue,
  level: number,
): Imbue | null {
  const spell = selfBuffs.find(isImbue);
  if (!spell) return null;
  const links = linkedSpells(spell, spells);
  const equip = enchantSpells(spell, spells, ENCHANT_EQUIP_SPELL);
  const combat = enchantSpells(spell, spells, ENCHANT_COMBAT_SPELL);
  const procAura = equip.find((x) => x.spell.proc && x.spell.proc.chance > 0)?.spell ?? null;
  const specials = procAura ? ((procAura.proc!.typeMask[0] ?? 0) & PROC_MELEE_SPECIAL) !== 0 : true;
  const apIndex = (s: Spell) =>
    s.effects.find((e) => e.effect === APPLY_AURA && e.aura === AURA_MOD_ATTACK_POWER)?.index ?? -1;
  const out: Imbue = { spell, windfury: null, proc: null, attackPower: 0 };
  const wf = links.find((s) => s.effects.some((e) => e.effect === EXTRA_ATTACKS) && apIndex(s) >= 0);
  if (wf && procAura) {
    const m = collectMods(wf, mods, classSet);
    out.windfury = {
      chance: procAura.proc!.chance,
      icdSec: procAura.proc!.categoryRecoveryMs / 1000,
      attacks: wf.effects.find((e) => e.effect === EXTRA_ATTACKS)!.base,
      attackPower: value(wf, apIndex(wf), m, effectValue, level),
      specials,
    };
    return out;
  }
  const passive = equip.find((x) => apIndex(x.spell) >= 0)?.spell; // Rockbiter: an aura 99 while enchanted
  if (passive) {
    out.attackPower = value(
      passive,
      apIndex(passive),
      collectMods(passive, mods, classSet),
      effectValue,
      level,
    );
    return out;
  }
  const attack = [...links, ...combat.map((x) => x.spell)].find((s) =>
    s.effects.some((e) => e.effect === SCHOOL_DAMAGE),
  );
  if (!attack) return out;
  const dummy = links.find((s) => s.effects.some((e) => e.effect === DUMMY));
  const fromCombat = combat.find((x) => x.spell.id === attack.id);
  out.proc = {
    name: `${spell.name} (proc)`,
    spell: attack,
    chance:
      fromCombat && fromCombat.points <= 0 ? null : (procAura?.proc?.chance ?? fromCombat?.points ?? null),
    ppm: fromCombat && fromCombat.points <= 0 ? FROSTBRAND_PPM : null,
    bonus: dummy ? (value(dummy, dummyIndex(dummy), null, effectValue, level) / 100) * mainHandSpeed : 0,
    specials,
  };
  return out;
}

/** Rockbiter-style imbues: the attack power as a stat effect (prepareDamage). */
export function imbueStatEffects(imbue: Imbue | null): SourcedEffect[] {
  return imbue && imbue.attackPower > 0
    ? [{ key: "meleeAttackPower", value: imbue.attackPower, label: imbue.spell.name, kind: "buff" }]
    : [];
}

/** Proc chance per landed hit of a proc imbue (% ; PPM imbues use the unhasted weapon speed). */
export function procChance(p: ProcImbue, speed: number): number {
  return p.chance ?? (((p.ppm ?? 0) * speed) / 60) * 100;
}
