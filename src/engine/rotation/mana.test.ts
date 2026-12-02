import { describe, expect, it } from "vitest";
import type { ClassToken } from "@/data/types";
import { runDamage } from "@/testkit/damage";
import { treeFor } from "@/testkit/talents";
import { manaModel } from "./analytical";

const maxSpec = (t: ClassToken, spec: number) => {
  const o: Record<string, number> = {};
  for (const n of treeFor(t).nodes.values()) if (n.specIndex === spec) o[n.talent.name] = n.talent.maxRank;
  return o;
};

describe("Phase 8 mana model (section 4.3)", () => {
  it("M1 Holy priest, 300 bonus healing: no regeneration while casting, Spirit regeneration when idle", () => {
    const d = runDamage({
      classToken: "priest",
      race: "HUMAN",
      talents: maxSpec("priest", 1),
      rotation: "priest-holy",
      // Phase 9: the Phase 8 Holy rotation (the default now starts with Prayer of Mending)
      entries: [
        { ability: "Inner Focus", kind: "burst" },
        { ability: "Renew", kind: "maintain", everySec: 5 },
        { ability: "Greater Heal", kind: "filler" },
      ],
      bonus: { healing: 300 },
    });
    const m = d.result.rotation.mana!;
    expect(m.regenCasting).toBe(0);
    expect(m.regenIdle).toBeCloseTo((12.5 + 137.5 / 4) / 2, 10); // Human priest Spirit 137.5
    expect(m.spent).toBeCloseTo(250.98, 10); // Greater Heal 16.8/min x 603.5 + Renew 12/min x 410
    expect(m.oomSeconds).toBeCloseTo(11.538768029325047, 8);
    expect(m.sustainable).toBeCloseTo(0.08540818278717646, 10);
    expect(m.sustainableHps).toBeCloseTo(d.result.rotation.effectiveHps * m.sustainable, 8);
    expect(d.result.rotation.effectiveHps).toBeCloseTo(d.result.rotation.hps * 0.8, 8);
  });
  it("M2 synthetic: spent 100, returned 10, regen 20 casting / 40 idle, 3000 mana", () => {
    const ctx = {
      stats: { manaRegen: { mp5: { value: 0 }, spirit: { value: 40 }, whileCasting: { value: 50 } } },
    } as never;
    const m = manaModel(ctx, 3000, 100, 10, 50, 0);
    expect(m.regenCasting).toBe(20);
    expect(m.oomSeconds).toBeCloseTo(42.857142857142854, 10);
    expect(m.sustainable).toBeCloseTo(0.36363636363636365, 12);
    expect(m.dpm).toBeCloseTo(50 / 90, 12);
  });
  it("MP5 and mana buffs: Blessing of Wisdom 40, Mana Spring Totem 25 per 5 s; regeneration keeps a rotation going", () => {
    const base = {
      classToken: "priest" as const,
      race: "HUMAN",
      rotation: "priest-holy",
      bonus: { healing: 300 },
    };
    const d = runDamage({
      ...base,
      buffIds: ["blessing_of_wisdom", "mana_spring_totem"],
      bonus: { healing: 300, mp5: 35 },
    });
    expect(d.stats.manaRegen!.mp5.value).toBe(100);
    expect(d.result.rotation.mana!.regenCasting).toBeCloseTo(20, 10);
    const rich = runDamage({ ...base, bonus: { healing: 300, mp5: 5000 } });
    expect(rich.result.rotation.mana!.oomSeconds).toBeNull();
    expect(rich.result.rotation.mana!.sustainable).toBe(1);
  });
  it("damage rotations get DPM; rage and energy rotations have no mana model", () => {
    const mage = runDamage({
      classToken: "mage",
      race: "HUMAN",
      rotation: "mage-frost",
      bonus: { spellPower: 300 },
    });
    const fb = mage.ability("Frostbolt");
    expect(fb.dpm).toBeCloseTo(fb.expected / fb.cost, 10);
    expect(fb.hpm).toBeNull();
    expect(mage.result.rotation.mana!.dpm).toBeCloseTo(
      mage.result.rotation.dps / mage.result.rotation.mana!.spent,
      10,
    );
    const rogue = runDamage({ classToken: "rogue", race: "HUMAN", rotation: "rogue-combat" });
    expect(rogue.result.rotation.mana).toBeNull();
  });
});
