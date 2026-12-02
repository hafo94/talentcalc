import { describe, expect, it } from "vitest";
import type { RotationEntry } from "@/data/types";
import { runDamage } from "@/testkit/damage";
import { weapon } from "@/testkit/stats";
import { procRateWithCooldown } from "@/engine/rotation";
import { FROSTBRAND_PPM } from "./imbues";

// Phase 9 goldens (plan section 8.1): re-derived by the independent Python script of the plan from spells.json.
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);
const E = (ability: string, kind: RotationEntry["kind"] = "cooldown"): RotationEntry => ({ ability, kind });

describe("scripted heals and damage through Spell.links (L37)", () => {
  it("G1 Holy Shock r4 heals in a healing rotation (25903: 320 + 0.429 x 300) and damages in Retribution (25902: 348 + 0.429 x 300)", () => {
    const heal = runDamage({
      classToken: "paladin",
      race: "HUMAN",
      rotation: "paladin-holy",
      talents: { "Holy Shock": 1 },
      entries: [E("Holy Shock")],
      bonus: { healing: 300 },
    });
    const h = heal.ability("Holy Shock");
    expect(h.rank).toBe(4);
    near(h.healHit, 448.7);
    expect(h.expected).toBe(0);
    near(h.expectedHeal, 448.7 * (1 + (h.critChance / 100) * 0.5));
    expect(h.cooldown).toBe(10);
    const dmg = runDamage({
      classToken: "paladin",
      race: "HUMAN",
      rotation: "paladin-retribution",
      talents: { "Holy Shock": 1 },
      entries: [E("Holy Shock")],
      bonus: { spellPower: 300 },
    });
    const d = dmg.ability("Holy Shock");
    near(d.hit, 476.7); // Holy: no resist, no armor
    expect(d.heals).toBe(false);
  });
  it("G2 Penance r4: 3 ticks over a 2 s channel (402261: 2000 ms / 1000 ms + 1 at apply); heal 425 + 0.19 x 300, damage 92 + 0.19 x 300", () => {
    const heal = runDamage({
      classToken: "priest",
      race: "HUMAN",
      rotation: "priest-discipline",
      talents: { Penance: 1 },
      entries: [E("Penance")],
      bonus: { healing: 300 },
    });
    const h = heal.ability("Penance");
    near(h.healHit, 482);
    expect(h.parts[0]!.count).toBe(3);
    near(h.channelTime, 2);
    near(h.expectedHeal, 3 * 482 * (1 + (h.critChance / 100) * 0.5));
    const dmg = runDamage({
      classToken: "priest",
      race: "HUMAN",
      rotation: "priest-shadow",
      talents: { Penance: 1 },
      entries: [E("Penance")],
      bonus: { spellPower: 300 },
    });
    const d = dmg.ability("Penance");
    near(d.parts[0]!.perHit, 149);
    expect(d.ticks).toBe(3);
  });
  it("G3 Light's Vigil r3 heals the party (1311596: 704 + 0.143 x 300, 3 injured targets); Prayer of Mending r3 (413 + 0.429 x 300) x 5 charges or the setting", () => {
    const lv = runDamage({
      classToken: "paladin",
      race: "HUMAN",
      rotation: "paladin-holy",
      talents: { "Light's Vigil": 1 },
      entries: [E("Light's Vigil")],
      bonus: { healing: 300 },
    }).ability("Light's Vigil");
    near(lv.healHit, 746.9);
    expect(lv.healTargets).toBe(3);
    const pom = (mendingHeals?: number) =>
      runDamage({
        classToken: "priest",
        race: "HUMAN",
        rotation: "priest-holy",
        talents: { "Prayer of Mending": 1 },
        entries: [E("Prayer of Mending")],
        bonus: { healing: 300 },
        heal: { overhealPct: 20, targets: 3, ...(mendingHeals ? { mendingHeals } : {}) },
      }).ability("Prayer of Mending");
    const all = pom();
    near(all.healHit, 541.7);
    expect(all.healTargets).toBe(5);
    expect(pom(2).healTargets).toBe(2);
    near(pom(2).expectedHeal, (all.expectedHeal * 2) / 5);
  });
  it("G4 Lay on Hands heals the caster's maximum health, never crits; a burst entry (simulation only)", () => {
    const d = runDamage({
      classToken: "paladin",
      race: "HUMAN",
      rotation: "paladin-holy",
      entries: [E("Lay on Hands", "burst"), E("Holy Light", "filler")],
    });
    const loh = d.result.abilities[0]!;
    if (!loh.available) throw new Error(loh.reason);
    expect(loh.healHit).toBe(d.stats.health.value);
    expect(loh.critChance).toBe(0);
    expect(d.result.rotation.skipped.find((s) => s.ability === "Lay on Hands")?.reason).toMatch(
      /simulation only/,
    );
  });
  it("G5 Blizzard r6: 8 ticks of 1279949 (158.6 with 300 spell power, x 0.94 average Frost resist vs a boss)", () => {
    const b = runDamage({
      classToken: "mage",
      race: "HUMAN",
      rotation: "mage-frost",
      entries: [E("Blizzard", "filler")],
      bonus: { spellPower: 300 },
    }).ability("Blizzard");
    expect(b.ticks).toBe(8);
    near(b.parts[0]!.perHit, 158.6 * 0.94);
  });
});

describe("shaman weapon imbues from the data (imbues.ts)", () => {
  const enh = (entries?: RotationEntry[], talents: Record<string, number> = {}) =>
    runDamage({
      classToken: "shaman",
      race: "ORC",
      rotation: "shaman-enhancement",
      weapons: { mainHand: weapon(12784) },
      talents,
      ...(entries ? { entries } : {}),
    });
  it("G6 Windfury Weapon: 20% with a 1.5 s internal cooldown on auto attacks and specials, 2 attacks with 333 AP (466.2 with Elemental Weapons 3/3)", () => {
    near(procRateWithCooldown(20 / 60, 0.2, 1.5) * 60, 3.6363636363636362);
    const a = enh([E("Stormstrike")], { Stormstrike: 1 });
    const b = enh([E("Stormstrike")], { Stormstrike: 1, "Elemental Weapons": 3 });
    const wf = (x: ReturnType<typeof enh>) =>
      x.result.rotation.extras.find((e) => e.label === "Windfury Weapon")!.dps;
    const mh = a.result.rotation.white.mainHand!;
    const ss = a.result.rotation.casts.find((c) => c.key === "Stormstrike")!;
    const attempts =
      (mh.swingsPerMinute * mh.white.hitChance) / 100 + ss.perMinute * (ss.ability.hitChance / 100);
    const procs = procRateWithCooldown(attempts / 60, 0.2, 1.5) * 60;
    expect(wf(a)).toBeGreaterThan(0);
    expect(wf(b)).toBeGreaterThan(wf(a)); // the extra attacks hit harder with 466.2 AP
    expect(procs).toBeGreaterThan(0);
  });
  it("G7 Rockbiter Weapon (an imbue entry replaces Windfury): 554 + 16.5 x 6 = 653 attack power at 60, 783.6 with Elemental Weapons 3/3; never cast", () => {
    const base = enh([E("Stormstrike")], { Stormstrike: 1 });
    const rb = enh([{ ability: "Rockbiter Weapon", kind: "maintain", buff: true }, E("Stormstrike")], {
      Stormstrike: 1,
    });
    const rbEw = enh([{ ability: "Rockbiter Weapon", kind: "maintain", buff: true }, E("Stormstrike")], {
      Stormstrike: 1,
      "Elemental Weapons": 3,
    });
    near(rb.stats.attackPower.value - base.stats.attackPower.value, 653);
    near(rbEw.stats.attackPower.value - base.stats.attackPower.value, 783.6);
    expect(rb.result.rotation.extras.find((e) => e.label === "Windfury Weapon")).toBeUndefined();
    expect(rb.result.rotation.skipped[0]).toEqual({
      ability: "Rockbiter Weapon",
      reason: "weapon imbue: applied before the fight",
    });
  });
  it("G8 Flametongue Weapon: (2498 + 78 x 4) / 100 x 3.8 s = 106.78 fire damage per hit; Frostbrand 158 + 11.2 = 169.2 at 9 PPM", () => {
    const ft = enh([{ ability: "Flametongue Weapon", kind: "maintain", buff: true }, E("Stormstrike")], {
      Stormstrike: 1,
    });
    const proc = ft.result.rotation.casts.find((c) => c.key === "Flametongue Weapon (proc)")!;
    expect(proc.limit).toBe("procs");
    // Flametongue Attack has 0 base points; spell power 0 here: only the speed-scaled part (x fire resist 0.94)
    near(proc.ability.hit, 106.78 * 0.94);
    const fb = enh([{ ability: "Frostbrand Weapon", kind: "maintain", buff: true }, E("Stormstrike")], {
      Stormstrike: 1,
    });
    const fbp = fb.result.rotation.casts.find((c) => c.key === "Frostbrand Weapon (proc)")!;
    near(fbp.ability.hit, 169.2 * 0.94);
    expect(FROSTBRAND_PPM).toBe(9);
  });
});
