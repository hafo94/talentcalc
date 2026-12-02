import type { Spell, Talent } from "@/data/types";
import { OP_LABEL, familyMatches, type Spellbook } from "@/engine/abilities";

/**
 * Phase 9: why a talent has no DPS/HPS effect in the evaluated rotation (shown in the "not modeled / no DPS effect"
 * note instead of a silent 0). Data-driven: aura and SpellModOp of each effect; a spell modifier that matches no spell
 * the rotation casts names the spells it does affect.
 */
const APPLY_AURA = new Set([6, 35, 65, 119, 128, 129, 143]);
const ADD_FLAT = 107;
const ADD_PCT = 108;
const OP_COST = 14;
const MANA_AURAS = new Set([85, 134]);
/** Auras that never change damage or healing done. */
export const NO_EFFECT_AURAS: Readonly<Record<number, string>> = {
  10: "threat",
  22: "resistance",
  31: "movement speed",
  33: "movement speed",
  47: "parry",
  49: "dodge",
  51: "block",
  69: "damage absorb",
  87: "damage taken",
  133: "maximum health",
  142: "armor",
  149: "spell pushback",
  172: "movement speed",
  232: "effect duration",
  268: "armor",
};
/** SpellModOps that never change damage or healing. */
export const NO_EFFECT_OPS: Readonly<Record<number, string>> = {
  2: "threat",
  4: "charges",
  5: "range",
  6: "radius",
  9: "spell pushback",
  18: "proc chance",
  21: "global cooldown",
};

/**
 * Server-scripted (DUMMY) talents without a damage or healing effect, by talent spell id, with the tooltip evidence
 * (Phase 9 Shaman audit, docs/audits/shaman-talents.md). Other classes: audit backlog (KNOWN_LIMITS L43).
 */
export const SCRIPTED_NO_EFFECT: Readonly<Record<number, { kind: "noEffect" | "manaOnly"; detail: string }>> =
  {
    1222988: { kind: "noEffect", detail: "Earthbind Totem roots (crowd control)" }, // Earthbound
    28999: { kind: "noEffect", detail: "range of Lightning Bolt, Chain Lightning and Fire Nova" }, // Elemental Reach
    16268: { kind: "noEffect", detail: "parry chance and threat" }, // Spirit Weapons
    16262: { kind: "noEffect", detail: "Ghost Wolf cast time (travel)" }, // Improved Ghost Wolf
    1223031: {
      kind: "manaOnly",
      detail: "mana regeneration after Stormstrike; Stormstrike resets on dodge or parry (tanking)",
    }, // Improved Stormstrike
    16176: { kind: "noEffect", detail: "armor on the healed target after a heal crit (defensive)" }, // Ancestral Healing
    16164: {
      kind: "manaOnly",
      detail: "Clearcasting: the next damage spell costs no mana (sampled by the simulator)",
    }, // Elemental Focus
  };

export type Relevance = { kind: "noEffect"; detail: string } | { kind: "manaOnly"; detail: string } | null; // the talent can change DPS or HPS (or is handled elsewhere)

/** `cast`: the spells the rotation casts (abilities, procs, self-buffs). */
export function talentRelevance(t: Talent, book: Spellbook, cast: readonly Spell[]): Relevance {
  const scripted = SCRIPTED_NO_EFFECT[t.spellId];
  if (scripted) return { kind: scripted.kind, detail: scripted.detail };
  if (t.kind === "ability" || t.effects.length === 0) return null;
  const none = new Set<string>();
  const other = new Set<string>();
  let mana = false;
  let unmatched = false; // a spell modifier that matches no spell the rotation casts nor a class ability
  for (const e of t.effects) {
    if (!APPLY_AURA.has(e.effect)) return null;
    if (e.aura === ADD_FLAT || e.aura === ADD_PCT) {
      const op = e.misc[0];
      if (NO_EFFECT_OPS[op]) {
        none.add(NO_EFFECT_OPS[op]!);
        continue;
      }
      if (!(op in OP_LABEL)) return null;
      if (cast.some((s) => familyMatches(e.mask, s, book.classSet))) {
        if (op === OP_COST) {
          mana = true;
          continue;
        }
        return null;
      }
      const before = other.size;
      for (const c of book.chains.values()) {
        const top = book.spells.get(c.ranks[c.ranks.length - 1] ?? 0);
        if (top && !top.passive && familyMatches(e.mask, top, book.classSet)) other.add(c.name);
      }
      if (other.size === before) unmatched = true;
      if (op === OP_COST) mana = true;
      continue;
    }
    if (MANA_AURAS.has(e.aura)) {
      mana = true;
      continue;
    }
    const label = NO_EFFECT_AURAS[e.aura];
    if (!label) return null;
    none.add(label);
  }
  const list = (s: Set<string>) => {
    const all = [...s].sort();
    return all.length > 4 ? `${all.slice(0, 4).join(", ")} and ${all.length - 4} more` : all.join(", ");
  };
  if (other.size)
    return {
      kind: "noEffect",
      detail: `affects ${list(other)}, not in the rotation${none.size ? `; ${list(none)}` : ""}`,
    };
  if (unmatched)
    return {
      kind: "noEffect",
      detail: "affects spells that are not in the rotation (totem or proc effects)",
    };
  if (mana)
    return {
      kind: "manaOnly",
      detail: "mana cost or regeneration: changes sustainable DPS/HPS and time to OOM",
    };
  if (none.size) return { kind: "noEffect", detail: `${list(none)}: no damage or healing` };
  return null;
}
