import type { Spell } from "@/data/types";
import type { Spellbook } from "./spellbook";

/**
 * Phase 9: server-scripted abilities whose real spells are named only in their tooltip (pipeline v5 `Spell.links`).
 * Holy Shock (DUMMY) casts 25902 on an enemy or 25903 on an ally; Penance channels 1316993/1316991 at the timing of
 * 402261; Light's Vigil heals the party with 1311596; Blizzard/Rain of Fire/Hurricane/Volley/Consecration tick their
 * linked damage spell from a periodic dummy aura (226). The evaluator replaces the ability's effects with the linked
 * spell's effects and keeps the ability's own cost, cast time, cooldown and rank.
 */
const SCHOOL_DAMAGE = 2;
const DUMMY = 3;
const APPLY_AURA = 6;
const HEAL = 10;
const AURA_DUMMY = 4;
const AURA_PERIODIC_TRIGGER = 23;
const AURA_PERIODIC_DUMMY = 226;
const OWN_EFFECTS = new Set([2, 10, 17, 31, 58, 67, 121]);
const OWN_AURAS = new Set([3, 8, 23, 53, 69]);
/** SpellMisc.Attributes_5 SPELL_ATTR5_START_PERIODIC_AT_APPLY: Penance "instantly and every 1 sec". */
export const ATTR5_START_PERIODIC_AT_APPLY = 0x200;

export interface ScriptedCast {
  spell: Spell; // the ability with the linked spell's effects, school, family and crit attributes
  mode: "damage" | "heal";
  ticks: number; // hits per cast (1, or channel ticks)
  note: string;
}

const scripted = (s: Spell) =>
  s.effects.some(
    (e) =>
      e.effect === DUMMY ||
      (e.effect === APPLY_AURA && (e.aura === AURA_DUMMY || e.aura === AURA_PERIODIC_DUMMY)),
  );
const ownValue = (s: Spell) =>
  s.effects.some((e) => OWN_EFFECTS.has(e.effect) || (e.effect === APPLY_AURA && OWN_AURAS.has(e.aura)));

/** The linked cast of a scripted ability (null when the ability deals or heals by itself, or has no links). */
export function scriptedCast(book: Spellbook, spell: Spell, healer: boolean): ScriptedCast | null {
  if (!spell.links?.length || !scripted(spell) || ownValue(spell)) return null;
  const linked = spell.links.map((id) => book.spells.get(id)).filter((s): s is Spell => s !== undefined);
  const damage = linked.find((s) => s.effects.some((e) => e.effect === SCHOOL_DAMAGE));
  const heal = linked.find((s) => s.effects.some((e) => e.effect === HEAL));
  const mode = healer ? (heal ? "heal" : damage ? "damage" : null) : damage ? "damage" : heal ? "heal" : null;
  if (!mode) return null;
  const src = (mode === "heal" ? heal : damage)!;
  // timing: the ability's own periodic dummy (Blizzard), else a linked periodic aura spell (Penance's 402261)
  const own = spell.effects.find((e) => e.aura === AURA_PERIODIC_DUMMY && (e.periodMs ?? 0) > 0);
  const timer = own
    ? { spell, period: own.periodMs! }
    : linked
        .map((s) => ({
          spell: s,
          e: s.effects.find((e) => e.aura === AURA_PERIODIC_TRIGGER && (e.periodMs ?? 0) > 0),
        }))
        .filter((x) => x.e && (x.spell.duration?.ms ?? 0) > 0)
        .map((x) => ({ spell: x.spell, period: x.e!.periodMs! }))[0];
  const durationMs = timer ? (timer.spell.duration?.ms ?? 0) : 0;
  const atApply = timer && ((timer.spell.attributes[5] ?? 0) & ATTR5_START_PERIODIC_AT_APPLY) !== 0 ? 1 : 0;
  const ticks = timer && durationMs > 0 ? Math.floor(durationMs / timer.period + 1e-9) + atApply : 1;
  return {
    spell: {
      ...spell,
      school: src.school,
      family: src.family ?? spell.family,
      attributes: src.attributes,
      effects: src.effects.filter((e) => e.effect === SCHOOL_DAMAGE || e.effect === HEAL),
      duration: timer && durationMs > 0 ? timer.spell.duration : spell.duration,
      channeled: spell.channeled,
    },
    mode,
    ticks,
    note: `scripted: ${mode === "heal" ? "heals" : "damages"} with ${src.name} (${src.id})${ticks > 1 ? ` x ${ticks} ticks` : ""}`,
  };
}
