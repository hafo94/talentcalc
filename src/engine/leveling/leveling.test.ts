import { describe, expect, it } from "vitest";
import { targets } from "@/testkit/stats";
import { PULL_SEC, REST_TIERS, levelingEstimate, restTier, type LevelingInput } from ".";

// Phase 8 leveling goldens (section 8.3): independent Python (plan section 8), same explicit inputs.
const near = (a: number | null | undefined, b: number) => expect(a).toBeCloseTo(b, 6);
const mob = (level: number) => {
  const r = targets.levels.find((l) => l.level === level)!;
  return { level: r.level, health: r.health, autoAttackDps: r.autoAttackDps };
};
const input = (
  level: number,
  dps: number,
  mana: LevelingInput["mana"],
  armor: number,
  maxHealth: number,
): LevelingInput => ({
  level,
  mob: mob(level),
  armorFormula: targets.armorFormula,
  dps,
  power: mana ? "mana" : "rage",
  mana,
  armor,
  maxHealth,
  selfHeal: null,
});

describe("leveling model", () => {
  it("rest tiers follow the required levels of food and drink", () => {
    expect(REST_TIERS.map((t) => t.level)).toEqual([1, 5, 15, 25, 35, 45, 55]);
    expect(restTier(4).drink).toBe(42);
    expect(restTier(20).drinkSpell).toBe(432);
    expect(restTier(60).drink).toBe(700);
    expect(PULL_SEC).toBe(10);
  });
  it("L20 / L40 / L60 with explicit inputs", () => {
    const l20 = levelingEstimate(
      input(20, 40, { max: 800, spent: 30, regenCasting: 2, regenIdle: 8 }, 100, 600),
    )!;
    near(l20.ttk, 15.725);
    near(l20.manaPerKill, 440.3);
    near(l20.killsPerBar, 1.8169429934135817);
    near(l20.damageTakenPerKill, 256.71786064431814);
    near(l20.eatSec, 11.161646114970354);
    near(l20.drinkSec, 10.287383177570094);
    near(l20.killsPerHour, 97.59629511393688);
    const l40 = levelingEstimate(
      input(40, 90, { max: 1800, spent: 60, regenCasting: 4, regenIdle: 14 }, 300, 1500),
    )!;
    near(l40.ttk, 22.011111111111113);
    near(l40.downtimeSec, 15.331122166943063);
    near(l40.killsPerHour, 76.04204007141348);
    const l60 = levelingEstimate(
      input(60, 200, { max: 4000, spent: 100, regenCasting: 6, regenIdle: 22 }, 600, 3500),
    )!;
    near(l60.armorReduction, 9.836065573770492);
    near(l60.killsPerHour, 74.31927392303277);
  });
  it("a self-heal replaces eating; rage classes only eat", () => {
    const x = input(60, 200, { max: 4000, spent: 100, regenCasting: 6, regenIdle: 22 }, 600, 3500);
    const h = levelingEstimate({ ...x, selfHeal: { name: "Heal", perCast: 1000, cost: 300, castSec: 2.5 } })!;
    near(h.eatSec, 0);
    near(h.drinkSec, 14.866869090562384);
    near(h.downtimeSec, 17.840892362821606);
    near(h.killsPerHour, 72.4843515082969);
    const rage = levelingEstimate(input(60, 200, null, 600, 3500))!;
    expect([rage.manaPerKill, rage.killsPerBar, rage.drinkSec]).toEqual([null, null, 0]);
    near(rage.downtimeSec, 16.61465515228615);
    expect(levelingEstimate({ ...x, dps: 0 })).toBeNull();
  });
});
