import { describe, expect, it } from "vitest";
import type { RotationEntry } from "@/data/types";
import { learn } from "@/engine/abilities";
import { talentRelevance } from "@/engine/rotation";
import { runDamage } from "@/testkit/damage";
import { ranked, weapon } from "@/testkit/stats";
import { treeFor } from "@/testkit/talents";

// Phase 9 Shaman audit (docs/audits/shaman-talents.md): handler formulas recomputed from the evaluated rotation.
const E = (ability: string, kind: RotationEntry["kind"] = "cooldown"): RotationEntry => ({ ability, kind });
const enh = (talents: Record<string, number>, entries: RotationEntry[]) =>
  runDamage({
    classToken: "shaman",
    race: "ORC",
    rotation: "shaman-enhancement",
    weapons: { mainHand: weapon(12784) },
    talents,
    entries,
  });
const MINUTE = 60;

describe("Phase 9 shaman handlers", () => {
  it("Maelstrom Weapon 5/5: 10 PPM x 3.8 s per main-hand hit, a free Lightning Bolt per 5 stacks", () => {
    const d = enh({ "Maelstrom Weapon": 5 }, [E("Flame Shock", "dot")]);
    const r = d.result.rotation;
    const mh = r.white.mainHand!;
    const hits = (mh.swingsPerMinute * mh.white.hitChance) / 100;
    const lbs = (hits * ((3.8 * 10) / MINUTE)) / 5;
    const bolt = runDamage({
      classToken: "shaman",
      race: "ORC",
      rotation: "shaman-enhancement",
      weapons: { mainHand: weapon(12784) },
      talents: { "Maelstrom Weapon": 5 },
      entries: [E("Lightning Bolt", "filler")],
    }).ability("Lightning Bolt");
    const fx = d.result.effects.find((e) => e.label === "Maelstrom Weapon 5/5")!;
    expect(fx.extraDps).toBeCloseTo((lbs * bolt.expected) / MINUTE, 6);
    expect(r.extras.find((x) => x.label === "Maelstrom Weapon 5/5")!.dps).toBeCloseTo(fx.extraDps!, 9);
  });
  it("Stormstrike debuff: +20% x min(1, Stormstrikes x (1 - e^(-eligible x 12/60)) / eligible) on Earth Shock", () => {
    const d = enh({ Stormstrike: 1 }, [E("Stormstrike"), E("Earth Shock")]);
    const ss = d.result.rotation.casts.find((c) => c.key === "Stormstrike")!;
    const es = d.result.rotation.casts.find((c) => c.key === "Earth Shock")!;
    const share = Math.min(
      1,
      (ss.perMinute * (ss.ability.hitChance / 100) * (1 - Math.exp((-es.perMinute * 12) / MINUTE))) /
        es.perMinute,
    );
    const fx = d.result.effects.find((e) => e.label === "Stormstrike (debuff)")!;
    expect(fx.damagePct!.pct).toBeCloseTo(20 * share, 9);
    expect(fx.damagePct!.abilities).toEqual(["Lightning Bolt", "Chain Lightning", "Earth Shock"]);
  });
  it("Elemental Devastation 3/3: +9% melee crit x the 10 s uptime of direct spell crits (hybrid builds)", () => {
    const without = enh({ Stormstrike: 1 }, [E("Stormstrike"), E("Earth Shock")]);
    const d = enh({ Stormstrike: 1, "Elemental Devastation": 3 }, [E("Stormstrike"), E("Earth Shock")]);
    const es = d.result.rotation.casts.find((c) => c.key === "Earth Shock")!;
    const crits = es.perMinute * (es.ability.hitChance / 100) * (es.ability.critChance / 100);
    const pct = 9 * (1 - Math.exp((-crits * 10) / MINUTE));
    expect(d.result.effects.find((e) => e.meleeCritPct)!.meleeCritPct).toBeCloseTo(pct, 9);
    const wc = (x: typeof d) => x.result.rotation.white.mainHand!.white.critChance;
    expect(wc(d) - wc(without)).toBeCloseTo(pct, 6);
    const ele = runDamage({
      classToken: "shaman",
      race: "ORC",
      rotation: "shaman-elemental",
      talents: { "Elemental Devastation": 3 },
    });
    expect(ele.result.effects.some((e) => e.meleeCritPct)).toBe(false); // no melee in the Elemental rotation
  });
  it("learn: the talent's active Lightning Mastery (16166), not the legacy passive rank 16582", () => {
    const d = enh({ "Lightning Mastery": 1 }, [E("Stormstrike")]);
    const tree = treeFor("shaman");
    const talents = ranked("shaman", { "Lightning Mastery": 1 });
    const l = learn(
      d.book,
      "Lightning Mastery",
      60,
      talents,
      [...tree.nodes.values()].map((n) => n.talent),
    );
    expect("spell" in l && l.spell.id).toBe(16166);
  });
  it("talentRelevance: no DPS effect, mana only, or spells outside the rotation", () => {
    const d = runDamage({ classToken: "shaman", race: "ORC", rotation: "shaman-elemental" });
    const t = (name: string) =>
      [...treeFor("shaman").nodes.values()].find((n) => n.talent.name === name)!.talent;
    const cast = d.result.abilities.flatMap((a) => (a.available ? [a.spell] : []));
    expect(talentRelevance(t("Elemental Warding"), d.book, cast)).toEqual({
      kind: "noEffect",
      detail: "damage taken: no damage or healing",
    });
    expect(talentRelevance(t("Convection"), d.book, cast)?.kind).toBe("manaOnly");
    expect(talentRelevance(t("Trial by Fire"), d.book, cast)).toEqual({
      kind: "noEffect",
      detail: "affects Fire Nova, Magma Totem, not in the rotation",
    });
    expect(talentRelevance(t("Concussion"), d.book, cast)).toBeNull();
    expect(talentRelevance(t("Spirit Weapons"), d.book, cast)?.kind).toBe("noEffect");
  });
});
