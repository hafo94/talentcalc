import { describe, expect, it } from "vitest";
import type { ClassToken, RotationEntry } from "@/data/types";
import { runDamage } from "@/testkit/damage";
import { treeFor } from "@/testkit/talents";
import { HEAL_CRIT_BONUS } from "./heal";

// Phase 8 goldens (section 8.1): re-derived by the independent Python script in the plan from talents/spells JSON.
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);
const E = (ability: string): RotationEntry => ({ ability, kind: "filler" });
const maxSpec = (t: ClassToken, spec: number) => {
  const o: Record<string, number> = {};
  for (const n of treeFor(t).nodes.values()) if (n.specIndex === spec) o[n.talent.name] = n.talent.maxRank;
  return o;
};
const heals = (classToken: ClassToken, race: string, rotation: string, names: string[]) =>
  runDamage({ classToken, race, rotation, entries: names.map(E), bonus: { healing: 300 } });

describe("heal goldens: no talents, 300 bonus healing, level 60 (hit = base + coefficient x 300)", () => {
  it("H1-H5 priest: Greater Heal, Flash Heal, Prayer of Healing (3 targets), Renew, Power Word: Shield", () => {
    const d = heals("priest", "HUMAN", "priest-holy", [
      "Greater Heal",
      "Flash Heal",
      "Prayer of Healing",
      "Renew",
      "Power Word: Shield",
    ]);
    expect(d.stats.healingPower.value).toBe(300);
    const crit = d.stats.crit.spell.value / 100;
    const gh = d.ability("Greater Heal");
    near(gh.healHit, 2217.1);
    near(gh.healCrit, 2217.1 * (1 + HEAL_CRIT_BONUS));
    near(gh.expectedHeal, 2217.1 * (1 + crit * 0.5));
    expect(gh.hitChance).toBe(100);
    near(d.ability("Flash Heal").healHit, 970.5);
    const poh = d.ability("Prayer of Healing");
    near(poh.healHit, 734.8);
    expect(poh.healTargets).toBe(3);
    near(poh.expectedHeal, 3 * 734.8 * (1 + crit * 0.5));
    const renew = d.ability("Renew");
    near(renew.healTick, 226);
    expect(renew.healTicks).toBe(5);
    near(renew.expectedHeal, 5 * 226 * (1 + crit * 0.5)); // HoT ticks crit like DoT ticks [VERIFY Q84]
    const pws = d.ability("Power Word: Shield");
    near(pws.absorb, 958);
    near(pws.expectedHeal, 958); // absorbs never crit
    near(pws.hpm!, (958 * 0.8) / 500); // 20% overheal (default)
  });
  it("H6-H7 paladin: Holy Light, Flash of Light", () => {
    const d = heals("paladin", "HUMAN", "paladin-holy", ["Holy Light", "Flash of Light"]);
    near(d.ability("Holy Light").healHit, 1794.2);
    near(d.ability("Flash of Light").healHit, 436.9);
  });
  it("H8-H10 shaman: Healing Wave, Lesser Healing Wave, Chain Heal (3 targets, each jump x0.5)", () => {
    const d = heals("shaman", "ORC", "shaman-restoration", [
      "Healing Wave",
      "Lesser Healing Wave",
      "Chain Heal",
    ]);
    near(d.ability("Healing Wave").healHit, 1872.1);
    near(d.ability("Lesser Healing Wave").healHit, 948.7);
    const ch = d.ability("Chain Heal");
    near(ch.healHit, 720.7);
    expect(ch.healTargets).toBe(3);
    near(ch.expectedHeal, 1261.225 * (1 + (d.stats.crit.spell.value / 100) * 0.5));
  });
  it("H11-H14 druid: Healing Touch, Rejuvenation, Regrowth (direct + HoT), Tranquility (party channel)", () => {
    const d = heals("druid", "TAUREN", "druid-restoration", [
      "Healing Touch",
      "Rejuvenation",
      "Regrowth",
      "Tranquility",
    ]);
    near(d.ability("Healing Touch").healHit, 2632);
    const rej = d.ability("Rejuvenation");
    near(rej.healTick, 254);
    expect(rej.healTicks).toBe(4);
    const rg = d.ability("Regrowth");
    near(rg.healHit, 1106.8);
    near(rg.healTick, 163.3);
    expect(rg.healTicks).toBe(7);
    const tq = d.ability("Tranquility");
    near(tq.healTick, 305.1);
    expect([tq.healTicks, tq.healTargets, tq.channelTime]).toEqual([5, 3, 10]);
  });
  it("the injured-target setting changes group heals only; scripted heals are unavailable", () => {
    const d = runDamage({
      classToken: "priest",
      race: "HUMAN",
      rotation: "priest-holy",
      entries: [E("Prayer of Healing"), E("Greater Heal")],
      bonus: { healing: 300 },
      heal: { overhealPct: 0, targets: 5 },
    });
    expect(d.ability("Prayer of Healing").healTargets).toBe(5);
    expect(d.ability("Greater Heal").healTargets).toBe(1);
    expect(d.ability("Greater Heal").effectiveHeal).toBe(d.ability("Greater Heal").expectedHeal);
    // Phase 9: Holy Shock heals through Spell.links; Lifebloom is not learnable in Forever (no ability chain, no talent)
    const p = runDamage({
      classToken: "druid",
      race: "TAUREN",
      talents: maxSpec("druid", 2),
      rotation: "druid-restoration",
      entries: [E("Lifebloom")],
    });
    const lb = p.result.abilities[0]!;
    expect(lb.available ? "" : lb.reason).toBe("unknown ability Lifebloom");
  });
});

describe("talented heal goldens (every talent of the spec at max rank, 300 bonus healing)", () => {
  const run = (t: ClassToken, spec: number, race: string, id: string) =>
    runDamage({ classToken: t, race, talents: maxSpec(t, spec), rotation: id, bonus: { healing: 300 } });
  it("T1-T2 Holy priest: Spiritual Guidance (aura 175), Spiritual Healing, Holy Specialization, Improved Renew", () => {
    const d = run("priest", 1, "HUMAN", "priest-holy");
    near(d.stats.healingPower.value, 334.375); // 300 + 25% of 137.5 Spirit
    const gh = d.ability("Greater Heal");
    near(gh.healHit, 2471.2153125);
    near(gh.critChance, d.stats.crit.spell.value + 5);
    near(gh.cost, 603.5);
    near(gh.castTime, 2.5);
    near(d.ability("Renew").healTick, 294.586875);
  });
  it("T3-T4 Holy paladin: Healing Light, Holy Power (aura 50 crit bonus), Illumination mana", () => {
    const d = run("paladin", 0, "HUMAN", "paladin-holy");
    const hl = d.ability("Holy Light");
    near(hl.healHit, 2009.504);
    near(hl.healCrit, 3516.632);
    near(hl.manaReturn, (hl.critChance / 100) * 1 * 0.5 * 660);
  });
  it("T5 Restoration shaman: Healing Way, Purification, Water Shield mana", () => {
    const d = run("shaman", 2, "ORC", "shaman-restoration");
    const hw = d.ability("Healing Wave");
    near(hw.healHit, 2574.1375);
    near(hw.manaReturn, (hw.critChance / 100) * 0.02 * d.stats.mana!.value);
  });
  it("T6 Restoration druid: Gift of Nature, Improved Rejuvenation, Swiftmend, Bloom", () => {
    const d = run("druid", 2, "TAUREN", "druid-restoration");
    const rej = d.ability("Rejuvenation");
    near(rej.healTick, 321.31);
    expect(rej.healExtras).toEqual([{ label: "Bloom 1/1", value: d.stats.primary.spi.value }]);
    near(d.ability("Swiftmend").healHit, 1413.764);
  });
});

describe("rotation editor catalog offers heals", () => {
  it("Flash of Light, Prayer of Healing, Chain Heal, Regrowth with a suggested kind", async () => {
    const { abilityCatalog } = await import("@/engine/rotation");
    const { rotations, spellFile } = await import("@/testkit/damage");
    const kind = (t: ClassToken, name: string) => {
      const tree = treeFor(t);
      const talents = [...tree.nodes.values()].map((n) => n.talent);
      return abilityCatalog(spellFile(t), talents, rotations, t).find((a) => a.name === name)?.entry.kind;
    };
    expect(kind("paladin", "Flash of Light")).toBe("filler");
    expect(kind("priest", "Prayer of Healing")).toBe("filler");
    expect(kind("shaman", "Chain Heal")).toBe("filler");
    expect(kind("druid", "Regrowth")).toBe("filler");
    expect(kind("mage", "Ice Barrier")).toBe("cooldown"); // an absorb on yourself
  });
});
