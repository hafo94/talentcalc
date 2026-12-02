import type { Spell, SpellEffect } from "@/data/types";
import { ATTR2_CANT_CRIT, schoolsOf, type RollChances } from "@/engine/combat";
import { OP, type ModTotals } from "./mods";
import type { DamageContext, DamagePart, SourceLine } from "./types";

/** Phase 8 healing constants. Classic 1.12 values unless stated; none is confirmed in Forever ([VERIFY], Q84-Q90). */

/** SpellEffect.Effect 10 HEAL, 35 APPLY_AREA_AURA_PARTY (Tranquility, Healing Stream). EffectAura 8 PERIODIC_HEAL, 69 SCHOOL_ABSORB. */
export const HEAL_EFFECT = 10;
/** Phase 9: SpellEffect.Effect 67 HEAL_MAX_HEALTH (Lay on Hands: "an amount equal to the Paladin's maximum health"). */
export const HEAL_MAX_HEALTH_EFFECT = 67;
const DUMMY = 3;
export const AREA_AURA_PARTY = 35;
export const AURA_PERIODIC_HEAL = 8;
export const AURA_SCHOOL_ABSORB = 69;
const APPLY_AURA = 6;
/**
 * ImplicitTarget values of group heals in the class data: 20 caster's party in an area (Holy Nova), 132 target ally's
 * party (Prayer of Healing, Wild Growth: [132, 31]). Effect 35 (party aura) is a group heal as well.
 */
const GROUP_TARGETS = new Set([20, 132]);
/** A party: the most targets a group heal reaches. */
export const PARTY_SIZE = 5;
/** src: Classic 1.12: heals crit for 150% (bonus 0.5), like damage spells; periodic heal ticks crit like DoT ticks. [VERIFY Q84] */
export const HEAL_CRIT_BONUS = 0.5;
/** src: Chain Heal tooltip (Forever): "Each jump is 50% as effective as the previous target." */
export const CHAIN_HEAL_JUMP_FACTOR = 0.5;
/**
 * Phase 9: no server-scripted heal is left unmodeled. Holy Shock, Penance and Light's Vigil heal through Spell.links
 * (scripted.ts), Prayer of Mending and Lay on Hands below. Earth Shield and Lifebloom (SoD rune spells with a level-scaled
 * "$healpower" formula) are not learnable in Forever: no ability chain and no talent in the class data. Kept for names.
 */
export const SCRIPTED_HEALS: ReadonlySet<string> = new Set(["Earth Shield", "Lifebloom"]);
/**
 * src: Prayer of Mending tooltip (Forever, 401859): "heals them for ${($m1+($bh*$bc))*$<mult>} ... Jumps up to $s2 times":
 * effect 0 (DUMMY) holds the heal and its coefficient, effect 1 the charges (5). Each charge heals once (the aura 401877
 * stacks to 5) [VERIFY Q91]. All heals are counted at the cast (the bounces follow damage taken).
 */
export const MENDING_CHARGES_EFFECT = 1;

/** Heal parts of a spell's effects: does the spell heal or absorb? */
export function healsOf(spell: Spell): boolean {
  return spell.effects.some(
    (e) =>
      e.effect === HEAL_EFFECT ||
      e.effect === HEAL_MAX_HEALTH_EFFECT ||
      (spell.name === "Prayer of Mending" && e.effect === DUMMY && e.index === 0 && (e.spCoef ?? 0) > 0) ||
      ((e.effect === APPLY_AURA || e.effect === AREA_AURA_PARTY) && e.aura === AURA_PERIODIC_HEAL) ||
      (e.effect === APPLY_AURA && e.aura === AURA_SCHOOL_ABSORB && allyTarget(e)),
  );
}
/** Self, ally or party targets (not an enemy: Holy Nova's damage effect, mage wards are self). */
function allyTarget(e: SpellEffect): boolean {
  const t = e.targets?.[0] ?? 1;
  return t !== 6 && t !== 25 && t !== 22 && t !== 87;
}
function isGroup(e: SpellEffect): boolean {
  return e.effect === AREA_AURA_PARTY || GROUP_TARGETS.has(e.targets?.[0] ?? 0);
}

/** Heals never miss; crit = character-sheet spell crit + spell mods (no target suppression). */
export function healChances(ctx: DamageContext, spell: Spell, mods: ModTotals): RollChances {
  const cantCrit = ((spell.attributes[2] ?? 0) & ATTR2_CANT_CRIT) !== 0;
  return {
    land: 100,
    crit: cantCrit ? 0 : Math.max(0, ctx.stats.crit.spell.value + mods.flat(OP.CRIT_CHANCE)),
    critBonus: HEAL_CRIT_BONUS,
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Healing done % (aura 136, Power Infusion) and the crit healing bonus of the spell's schools (aura 50, Holy Power). */
function healModifiers(
  ctx: DamageContext,
  spell: Spell,
  mods: ModTotals,
  lines: SourceLine[],
): { mult: number; critMult: number } {
  const schools = schoolsOf(spell.school);
  let mult = 1;
  let critPct = 0;
  for (const e of ctx.stats.healingDone) {
    if (e.schools && !e.schools.some((s) => schools.includes(s))) continue;
    if (e.key === "healingDonePct") {
      mult *= 1 + e.value / 100;
      lines.push({ label: e.label, kind: e.kind, text: `+${e.value}% healing` });
    } else if (e.key === "healCritPct") {
      critPct += e.value;
      lines.push({ label: e.label, kind: e.kind, text: `+${e.value}% critical healing bonus` });
    }
  }
  return { mult, critMult: 1 + HEAL_CRIT_BONUS * (1 + critPct / 100) * mods.mult(OP.CRIT_DAMAGE) };
}

export interface HealArgs {
  ctx: DamageContext;
  spell: Spell;
  key: string;
  mods: ModTotals;
  durationMs: number;
  lines: SourceLine[];
  effectValue(spell: Spell, e: SpellEffect, level: number, mods: ModTotals | null): number;
  /** Swiftmend: the periodic heal of one Rejuvenation on one target (non-crit), or null. */
  swiftmendBase?(): number | null;
}

/**
 * Heal parts of one spell (section 4.1): effect 10 direct heals (chain heals: one part per jump, each jump x0.5), aura 8
 * periodic heals (ticks x targets), aura 69 absorbs on an ally. Group heals reach min(targets, 5) targets. Bonus
 * healing x EffectBonusCoefficient is added per heal or tick; spell mods 0 (direct) and 22 (periodic) and aura 136 multiply.
 */
export function healParts(a: HealArgs): DamagePart[] {
  const { ctx, spell, mods, lines } = a;
  const hp = ctx.stats.healingPower.value;
  const chances = healChances(ctx, spell, mods);
  const { mult, critMult } = healModifiers(ctx, spell, mods, lines);
  const group = Math.max(1, Math.min(PARTY_SIZE, Math.round(ctx.heal.targets)));
  const parts: DamagePart[] = [];
  let spLine = false;
  const sp = (e: SpellEffect, perTick: boolean) => {
    const v = e.spCoef ? e.spCoef * hp : 0;
    if (v && !spLine) {
      lines.push({
        label: "Bonus healing",
        kind: "gear",
        text: `${r1(hp)} x ${e.spCoef}${perTick ? " per tick" : ""}`,
      });
      spLine = true;
    }
    return v;
  };
  const effects = [...spell.effects].sort((x, y) => x.index - y.index);
  for (const e of effects) {
    if (e.effect === HEAL_MAX_HEALTH_EFFECT) {
      // Phase 9: Lay on Hands heals the caster's maximum health; no bonus healing, no crit, no healing mods [VERIFY Q92]
      const value = ctx.stats.health.value;
      lines.push({
        label: spell.name,
        kind: "rule",
        text: "heals your maximum health (no crit) [VERIFY Q92]",
      });
      parts.push({
        label: spell.name,
        kind: "direct",
        perHit: value,
        count: 1,
        chances: { land: 100, crit: 0, critBonus: HEAL_CRIT_BONUS },
        critMultiplier: 1,
        range: [value, value],
        heal: true,
      });
      continue;
    }
    if (a.key === "Prayer of Mending" && e.effect === DUMMY && e.index === 0) {
      const charges = effects.find((x) => x.index === MENDING_CHARGES_EFFECT)?.base ?? 1;
      const n = Math.max(1, Math.min(charges, Math.round(ctx.heal.mendingHeals ?? charges)));
      const k = mult * mods.mult(OP.DAMAGE);
      const base = a.effectValue(spell, e, ctx.level, mods);
      const spPart = sp(e, false);
      lines.push({ label: spell.name, kind: "rule", text: `${n} of ${charges} charges heal [VERIFY Q91]` });
      parts.push({
        label: spell.name,
        kind: "direct",
        perHit: (base + spPart) * k,
        count: n,
        chances,
        critMultiplier: critMult,
        range: [(base + spPart) * k, (base + spPart) * k],
        heal: true,
      });
      continue;
    }
    if (e.effect === HEAL_EFFECT) {
      let base = a.effectValue(spell, e, ctx.level, mods);
      let spPart = sp(e, false);
      let variance = e.variance ?? 0;
      if (a.key === "Swiftmend") {
        const rej = a.swiftmendBase?.() ?? null;
        if (rej === null) continue;
        base = rej;
        spPart = 0; // the Rejuvenation total already includes its bonus healing
        variance = 0;
        lines.push({
          label: "Swiftmend",
          kind: "rule",
          text: "heals the full Rejuvenation (12 s) [VERIFY Q86]",
        });
      }
      const k = mult * mods.mult(OP.DAMAGE);
      const avg = (base + spPart) * k;
      const range: [number, number] = [
        (base * (1 - variance / 2) + spPart) * k,
        (base * (1 + variance / 2) + spPart) * k,
      ];
      const chain = e.chainTargets ?? 0;
      if (chain > 1) {
        const n = Math.min(chain, group);
        for (let j = 0; j < n; j++) {
          const f = CHAIN_HEAL_JUMP_FACTOR ** j;
          parts.push({
            label: j === 0 ? spell.name : `${spell.name} (jump ${j})`,
            kind: "direct",
            perHit: avg * f,
            count: 1,
            chances,
            critMultiplier: critMult,
            range: [range[0] * f, range[1] * f],
            heal: true,
          });
        }
        if (n > 1)
          lines.push({
            label: spell.name,
            kind: "rule",
            text: `${n} targets, each jump x${CHAIN_HEAL_JUMP_FACTOR}`,
          });
      } else {
        const n = isGroup(e) ? group : 1;
        if (n > 1) lines.push({ label: spell.name, kind: "rule", text: `${n} injured targets` });
        parts.push({
          label: spell.name,
          kind: "direct",
          perHit: avg,
          count: n,
          chances,
          critMultiplier: critMult,
          range,
          heal: true,
        });
      }
    } else if ((e.effect === APPLY_AURA || e.effect === AREA_AURA_PARTY) && e.aura === AURA_PERIODIC_HEAL) {
      const period = e.periodMs ?? 0;
      if (period <= 0 || a.durationMs <= 0) continue;
      const ticks = Math.floor(a.durationMs / period + 1e-9);
      const n = isGroup(e) ? group : 1;
      const tick = (a.effectValue(spell, e, ctx.level, mods) + sp(e, true)) * mult * mods.mult(OP.PERIODIC);
      if (n > 1) lines.push({ label: spell.name, kind: "rule", text: `${n} injured targets` });
      parts.push({
        label: `${spell.name} (periodic)`,
        kind: "periodic",
        perHit: tick,
        count: ticks * n,
        chances,
        critMultiplier: critMult,
        heal: true,
      });
    } else if (e.effect === APPLY_AURA && e.aura === AURA_SCHOOL_ABSORB && allyTarget(e)) {
      const value = a.effectValue(spell, e, ctx.level, mods) + sp(e, false);
      parts.push({
        label: `${spell.name} (absorb)`,
        kind: "direct",
        perHit: value,
        count: 1,
        chances: { land: 100, crit: 0, critBonus: HEAL_CRIT_BONUS },
        critMultiplier: 1,
        absorb: true,
      });
    }
  }
  return parts;
}
