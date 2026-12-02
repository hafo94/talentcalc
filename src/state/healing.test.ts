// Phase 8: URL tag 9 and the new bonus stats, heal settings through derive, the leveling view and compare.
import { describe, expect, it } from "vitest";
import { isClassToken } from "@/data";
import { EMPTY_BONUS } from "@/engine/stats";
import { treeFor } from "@/testkit/talents";
import { weaponsFile } from "@/testkit/stats";
import { spellFile } from "@/testkit/damage";
import { decodeBuild, encodeBuild } from "./buildCode";
import { DEFAULT_CHARACTER, DEFAULT_HEAL_CODE, decodeCharacterBytes, encodeCharacterBytes } from "./charCode";
import { DEFAULT_CUSTOM, NO_WEAPON_IDS, characterFromCode, useCharacter } from "./character";
import { loadBuild } from "./compare";
import { derive } from "./derived";

// Goldens from the independent Python encoder (plan section 8.6)
const HEAL = "#v2.priest.60.0..CQMoBQE"; // 40% overheal, 5 targets, self-heal
const BONUS = "#v2.priest.60.0..AwgU2AQVKBboBw"; // bonus healing 300, MP5 20, armor 500
const BOTH = "#v2.priest.60.0..AwgU2AQVKBboBwkDKAUB";
const build = (character: typeof DEFAULT_CHARACTER) => ({
  classToken: "priest" as const,
  level: 60,
  talentedRank: 0,
  ranks: {},
  character,
});

describe("URL tag 9 (healing and leveling settings) and bonus stats 20-22", () => {
  it("golden vectors; the defaults write nothing (v1 links unchanged)", () => {
    const heal = { overhealPct: 40, targets: 5, selfHeal: true };
    const bonus = { healing: 300, mp5: 20, armor: 500 };
    expect(encodeBuild(build({ ...DEFAULT_CHARACTER, heal }))).toBe(HEAL);
    expect(encodeBuild(build({ ...DEFAULT_CHARACTER, bonus }))).toBe(BONUS);
    expect(encodeBuild(build({ ...DEFAULT_CHARACTER, bonus, heal }))).toBe(BOTH);
    const r = decodeBuild(BOTH, isClassToken);
    if (!r.ok) throw new Error("decode");
    expect(r.build.character.heal).toEqual(heal);
    expect(r.build.character.bonus).toEqual(bonus);
    expect(encodeCharacterBytes({ ...DEFAULT_CHARACTER, heal: DEFAULT_HEAL_CODE })).toEqual([]);
    expect(encodeBuild(build({ ...DEFAULT_CHARACTER, heal: DEFAULT_HEAL_CODE }))).toBe("#v1.priest.60.0");
    expect(decodeCharacterBytes(Uint8Array.from([9, 3, 40, 5, 2]))).toBeNull(); // flag > 1
    expect(decodeCharacterBytes(Uint8Array.from([9, 2, 40, 5]))).toBeNull(); // 3 varints
  });
  it("link values are clamped (overheal 0-90, targets 1-5) and reported", () => {
    const { value, ok } = characterFromCode(
      { ...DEFAULT_CHARACTER, heal: { overhealPct: 95, targets: 9, selfHeal: true } },
      "priest",
      60,
      null,
    );
    expect(ok).toBe(false);
    expect([value.heal, value.selfHeal]).toEqual([{ overhealPct: 90, targets: 5 }, true]);
    useCharacter.getState().setHeal({ overhealPct: -5, targets: 0 });
    expect(useCharacter.getState().heal).toEqual({ overhealPct: 0, targets: 1 });
    useCharacter.getState().setHeal({ ...DEFAULT_HEAL_CODE });
    expect(useCharacter.getState().toCode("priest").heal).toBeUndefined();
  });
  it("loadBuild carries the heal settings of a pinned link", async () => {
    const a = (await loadBuild(HEAL))!;
    expect([a.inputs.ch.heal, a.inputs.ch.selfHeal]).toEqual([{ overhealPct: 40, targets: 5 }, true]);
  });
});

const ch = {
  raceId: 1,
  weaponIds: NO_WEAPON_IDS,
  bonus: { ...EMPTY_BONUS, healing: 300, spellPower: 100 },
  buffIds: [],
  target: "boss" as const,
  custom: DEFAULT_CUSTOM,
  weapons: weaponsFile,
};
const holy = (level: number) => {
  const tree = treeFor("priest");
  const ranks: Record<number, number> = {};
  for (const n of tree.nodes.values())
    if (n.specIndex === 1 && n.talent.tier <= 1) ranks[n.talent.nodeId] = 1;
  return { tree, ranks, level, spells: spellFile("priest") };
};

describe("derive: healing and leveling", () => {
  it("heal settings reach the evaluator; a healing rotation levels with its spec's solo entries", () => {
    const d = derive(holy(60), ch);
    const e = derive(holy(60), { ...ch, heal: { overhealPct: 0, targets: 3 } });
    if (!d.ok || !e.ok) throw new Error("derive");
    expect(d.damage!.rotation.id).toBe("priest-holy");
    expect(d.stats.healingPower.value).toBe(400); // healing 300 + spell power 100
    const r = d.damage!.result.rotation;
    expect(r.effectiveHps).toBeCloseTo(e.damage!.result.rotation.effectiveHps * 0.8, 8);
    const lv = d.leveling!;
    expect([lv.solo, lv.mob.level, lv.selfHealName]).toEqual([true, 60, "Greater Heal"]);
    expect(lv.result!.ttk).toBeCloseTo(lv.mob.health / lv.dps, 10);
    expect(lv.dps).toBeGreaterThan(0);
  });
  it("L20 / L40 / L60: the mob of the level, its health / DPS, self-heal on and off", () => {
    for (const level of [20, 40, 60]) {
      const off = derive(holy(level), ch);
      const on = derive(holy(level), { ...ch, selfHeal: true });
      if (!off.ok || !on.ok) throw new Error(String(level));
      const a = off.leveling!;
      const b = on.leveling!;
      expect(a.mob.level).toBe(level);
      expect(a.result!.ttk).toBeCloseTo(a.mob.health / a.dps, 10);
      expect(a.result!.eatSec).toBeGreaterThan(0);
      expect(b.useSelfHeal).toBe(true);
      expect(b.result!.eatSec).toBe(0);
      expect(b.result!.selfHeal!.mana).toBeGreaterThan(0);
    }
    const lite = derive(holy(60), ch, null, { reference: false }); // insight and weights skip the leveling view
    expect(lite.ok && lite.leveling).toBeNull();
  });
});

describe("talent impact on a healing rotation", () => {
  it("Improved Renew's last point: HPS changes (removing it loses HPS), DPS does not", async () => {
    const { InsightCache } = await import("./insight");
    const calc = holy(60);
    const node = [...calc.tree.nodes.values()].find((n) => n.talent.name === "Improved Renew")!;
    const x = new InsightCache().impact({ calc, ch, rotation: null }, node.talent.nodeId)!;
    expect(x.prev!.dps).toBe(0);
    expect(x.prev!.hps).toBeLessThan(0);
    expect(x.prev!.hpsPct).toBeLessThan(0);
    expect(x.next!.hps).toBeGreaterThan(0);
  });
});
