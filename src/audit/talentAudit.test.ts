import { describe, expect, it } from "vitest";
import weaponsJson from "@data/weapons.json";
import type { WeaponsFile } from "@/data/types";
import { spellFile } from "@/testkit/damage";
import { petFile } from "@/testkit/pets";
import { treeFor } from "@/testkit/talents";
import { auditClass, auditMarkdown } from "./talentAudit";

// Phase 9: smoke test of the talent audit (`npm run audit:talents`), Enhancement only, 20 paired simulated fights.
describe("talent audit", () => {
  const [enh] = auditClass(
    {
      tree: treeFor("shaman"),
      spells: spellFile("shaman"),
      pets: petFile("shaman"),
      weapons: weaponsJson as unknown as WeaponsFile,
    },
    { specs: [1], sim: { iterations: 20, seed: 1, fightSec: 180 } },
  );
  const row = (name: string) => enh!.rows.find((r) => r.name === name)!;
  it("removing each Enhancement talent: the fixed talents add DPS in both engines", () => {
    expect(enh!.rows).toHaveLength(18);
    for (const name of [
      "Elemental Weapons",
      "Maelstrom Weapon",
      "Stormstrike",
      "Flurry",
      "Thundering Strikes",
    ]) {
      expect(row(name).dps, name).toBeGreaterThan(1);
      expect(row(name).simDps!, name).toBeGreaterThan(0);
    }
    expect(row("Shamanistic Focus").mana).toBeGreaterThan(0); // mana only
    expect(row("Rage of the Farseer").notModeled).toMatch(/^simOnly/);
    expect(row("Anticipation").notModeled).toMatch(/^noEffect: dodge/);
  });
  it("flags nothing in Enhancement after the audit fixes; the report lists every talent", () => {
    expect(enh!.rows.filter((r) => r.suspicious).map((r) => r.name)).toEqual([]);
    const md = auditMarkdown([enh!]);
    expect(md).toContain("### shaman Enhancement");
    expect(md).toContain("| Elemental Weapons 3/3 |");
    expect(md).toContain("Suspicious zero-impact talents: 0");
  });
});
