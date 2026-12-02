import type { ClassSpellFile, ClassToken, PetFile, WeaponsFile } from "@/data/types";
import { buffsFile } from "@/data";
import { DEFAULT_HEAL_SETTINGS } from "@/engine/abilities";
import { defaultPet } from "@/engine/pets";
import { runDpsSamples, runSim, DEFAULT_SIM_CONFIG, type SimConfig } from "@/engine/sim";
import { EMPTY_BONUS } from "@/engine/stats";
import type { ClassTree, Ranks } from "@/engine/talents";
import { DEFAULT_CUSTOM, NO_WEAPON_IDS, type WeaponIds } from "@/state/character";
import { derive, simInputFor, type CalcInput, type CharInput } from "@/state/derived";

/**
 * Phase 9 talent audit (`npm run audit:talents`): for every talent of a fully talented spec, what removing it costs.
 * Analytical numbers are differences of `derive` (like the talent tooltip); simulated DPS uses paired seeds (common
 * random numbers), so the 95% CI of the difference is narrow. A talent with no analytical DPS/HPS change whose
 * description mentions damage, crit, haste, attack speed or healing is flagged as suspicious.
 */

/** Race and weapons per class (and per spec where the spec wants other weapons). Not a recommendation: a fixed bench. */
export interface AuditGear {
  raceId: number;
  weapons: Partial<WeaponIds>;
  specWeapons?: Record<number, Partial<WeaponIds>>;
}
export const AUDIT_GEAR: Readonly<Record<ClassToken, AuditGear>> = {
  warrior: {
    raceId: 2,
    weapons: { mainHand: 12784 },
    specWeapons: { 1: { mainHand: 19352, offHand: 17075 } },
  },
  paladin: { raceId: 1, weapons: { mainHand: 12784 } },
  hunter: { raceId: 2, weapons: { mainHand: 12784, ranged: 18713, ammo: 18042 } },
  rogue: {
    raceId: 1,
    weapons: { mainHand: 18816, offHand: 18805 },
    specWeapons: { 1: { mainHand: 19352, offHand: 17075 } },
  },
  priest: { raceId: 1, weapons: { mainHand: 18842 } },
  shaman: { raceId: 2, weapons: { mainHand: 12784 } },
  mage: { raceId: 2, weapons: { mainHand: 18842 } },
  warlock: { raceId: 2, weapons: { mainHand: 18842 } },
  druid: { raceId: 6, weapons: { mainHand: 18842 } },
};
/** Words that make a zero-impact talent suspicious. */
export const AUDIT_KEYWORDS =
  /damage|critical|\bcrit\b|haste|attack speed|attack power|spell power|\bheal(?:s|ed|ing)?\b/gi;
/** "Not modeled" reasons that explain a zero (the UI says why): not suspicious. */
export const EXPLAINED: ReadonlySet<string> = new Set(["noEffect", "manaOnly", "simOnly", "inactive"]);
/** Below this (DPS or HPS) a delta counts as zero. */
export const ZERO_DELTA = 0.05;

export interface AuditData {
  tree: ClassTree;
  spells: ClassSpellFile;
  pets: PetFile | null;
  weapons: WeaponsFile;
}
export interface AuditOptions {
  specs?: readonly number[]; // spec indexes (default all three)
  sim?: Pick<SimConfig, "iterations" | "seed" | "fightSec"> | null; // null: analytical only
}
export interface AuditRow {
  nodeId: number;
  name: string;
  maxRank: number;
  description: string;
  dps: number; // DPS lost when the talent is removed (owner + pet, analytical)
  hps: number; // effective HPS lost (analytical)
  mana: number; // net mana per second saved by the talent (drain without it - drain with it; mana talents)
  simDps: number | null; // simulated DPS lost (paired seeds)
  simDpsCi: number | null; // half width of the 95% CI of simDps
  simHps: number | null; // simulated HPS lost (healing rotations only)
  notModeled: string | null; // the talent's "not modeled" reason in the full spec, if any
  keywords: string[];
  zero: boolean; // |dps| and |hps| below ZERO_DELTA
  suspicious: boolean; // zero, keywords, and no explaining note (EXPLAINED reasons)
}
export interface SpecAudit {
  token: ClassToken;
  specIndex: number;
  spec: string;
  rotation: string;
  dps: number;
  hps: number;
  simDps: number | null;
  simHps: number | null;
  rows: AuditRow[];
}

function charInput(token: ClassToken, specIndex: number, weapons: WeaponsFile): CharInput {
  const g = AUDIT_GEAR[token];
  const ids: WeaponIds = { ...NO_WEAPON_IDS, ...g.weapons, ...(g.specWeapons?.[specIndex] ?? {}) };
  return {
    raceId: g.raceId,
    weaponIds: ids,
    bonus: EMPTY_BONUS,
    buffIds: [...buffsFile.presets.raidBuffs, ...buffsFile.presets.raidDebuffs],
    target: "boss",
    custom: DEFAULT_CUSTOM,
    weapons,
    pet: defaultPet(token),
    heal: DEFAULT_HEAL_SETTINGS,
    selfHeal: false,
  };
}

const keywordsOf = (text: string) => [
  ...new Set((text.match(AUDIT_KEYWORDS) ?? []).map((k) => k.toLowerCase())),
];

/** Audits the specs of one class (pure: same data and options give the same rows). */
export function auditClass(data: AuditData, opts: AuditOptions = {}): SpecAudit[] {
  const { tree } = data;
  const specs = opts.specs ?? [0, 1, 2];
  const sim = opts.sim ? { ...DEFAULT_SIM_CONFIG, ...opts.sim, logLimit: 0 } : null;
  return specs.map((specIndex) => {
    const ids = tree.specNodeIds[specIndex] ?? [];
    const full: Record<number, number> = {};
    for (const id of ids) full[id] = tree.nodes.get(id)!.talent.maxRank;
    const ch = charInput(tree.token, specIndex, data.weapons);
    const calc = (ranks: Ranks): CalcInput => ({
      tree,
      ranks,
      level: 60,
      spells: data.spells,
      pets: data.pets,
    });
    const evalAt = (ranks: Ranks) => {
      const d = derive(calc(ranks), ch, null, { reference: false });
      if (!d.ok || !d.damage) throw new Error(`audit: no damage for ${tree.token} spec ${specIndex}`);
      return d;
    };
    const base = evalAt(full);
    const baseDamage = base.damage!;
    const baseHps = baseDamage.result.rotation.effectiveHps;
    const baseInput = sim ? simInputFor(calc(full), ch, null) : null;
    const baseSamples = sim && baseInput ? runDpsSamples(baseInput, sim) : null;
    const healing = baseHps > 0;
    const baseSimHps = sim && baseInput && healing ? runSim(baseInput, sim).hps.mean : null;
    const mean = (a: ArrayLike<number>) => Array.from(a).reduce((s, x) => s + x, 0) / Math.max(1, a.length);
    const rows = ids.map((nodeId): AuditRow => {
      const t = tree.nodes.get(nodeId)!.talent;
      const ranks: Record<number, number> = { ...full };
      delete ranks[nodeId];
      const d = evalAt(ranks);
      const dps = baseDamage.totalDps - d.damage!.totalDps;
      const hps = baseHps - d.damage!.result.rotation.effectiveHps;
      const drain = (x: typeof d) => {
        const m = x.damage!.result.rotation.mana;
        return m ? m.spent - m.returned - m.regenCasting : 0;
      };
      const mana = drain(d) - drain(base);
      let simDps: number | null = null;
      let simDpsCi: number | null = null;
      let simHps: number | null = null;
      if (sim && baseSamples) {
        const input = simInputFor(calc(ranks), ch, null)!;
        const s = runDpsSamples(input, sim);
        const diff = Array.from(baseSamples, (x, i) => x - s[i]!);
        simDps = mean(diff);
        const m = simDps;
        const sd = Math.sqrt(diff.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, diff.length - 1));
        simDpsCi = (1.96 * sd) / Math.sqrt(diff.length);
        if (healing && baseSimHps !== null) simHps = baseSimHps - runSim(input, sim).hps.mean;
      }
      const description = t.ranks[t.maxRank - 1]?.description ?? "";
      const keywords = keywordsOf(description);
      const zero = Math.abs(dps) < ZERO_DELTA && Math.abs(hps) < ZERO_DELTA && Math.abs(mana) < 0.005;
      const nm = base.notModeled.find((n) => n.nodeId === nodeId);
      return {
        nodeId,
        name: t.name,
        maxRank: t.maxRank,
        description,
        dps,
        hps,
        mana,
        simDps,
        simDpsCi,
        simHps,
        notModeled: nm ? `${nm.reason}: ${nm.detail}` : null,
        keywords,
        zero,
        suspicious: zero && keywords.length > 0 && !(nm && EXPLAINED.has(nm.reason)),
      };
    });
    return {
      token: tree.token,
      specIndex,
      spec: tree.info.specs[specIndex]?.name ?? String(specIndex),
      rotation: baseDamage.rotation.label,
      dps: baseDamage.totalDps,
      hps: baseHps,
      simDps: baseSamples ? mean(baseSamples) : null,
      simHps: baseSimHps,
      rows,
    };
  });
}

const f1 = (n: number | null) => (n === null ? "" : (Math.abs(n) < 0.05 ? 0 : n).toFixed(1));
const f2 = (n: number) => (Math.abs(n) < 0.005 ? 0 : n).toFixed(2);

/** Markdown report: one table per spec, then the suspicious talents. */
export function auditMarkdown(specs: readonly SpecAudit[]): string {
  const out: string[] = [];
  for (const s of specs) {
    out.push(`### ${s.token} ${s.spec}`, "");
    out.push(
      `Rotation: ${s.rotation}. Full spec: ${f1(s.dps)} DPS, ${f1(s.hps)} HPS` +
        (s.simDps !== null
          ? `; simulated ${f1(s.simDps)} DPS${s.simHps !== null ? `, ${f1(s.simHps)} HPS` : ""}`
          : "") +
        ".",
      "",
    );
    out.push(
      "| Talent | ΔDPS | ΔHPS | Δ mana/s | Sim ΔDPS | Sim ΔHPS | Note | Flag |",
      "|---|---|---|---|---|---|---|---|",
    );
    for (const r of s.rows)
      out.push(
        `| ${r.name} ${r.maxRank}/${r.maxRank} | ${f1(r.dps)} | ${f1(r.hps)} | ${f2(r.mana)} | ${
          r.simDps === null ? "" : `${f1(r.simDps)} ± ${f1(r.simDpsCi)}`
        } | ${f1(r.simHps)} | ${r.notModeled ?? ""} | ${r.suspicious ? `zero: ${r.keywords.join(", ")}` : ""} |`,
      );
    out.push("");
  }
  const sus = specs.flatMap((s) =>
    s.rows.filter((r) => r.suspicious).map((r) => `${s.token} ${s.spec}: ${r.name}`),
  );
  out.push(`Suspicious zero-impact talents: ${sus.length}`, "", ...sus.map((x) => `- ${x}`), "");
  return out.join("\n");
}
