// Phase 9 talent audit runner: `npm run audit:talents -- --class shaman` (tools/audit/talents.mjs sets the env).
// Not part of `npm test` (vite.config.ts includes *.audit.ts only when TALENT_AUDIT is set).
import { writeFileSync } from "node:fs";
import weaponsJson from "@data/weapons.json";
import type { ClassSpellFile, ClassToken, PetFile, WeaponsFile } from "@/data/types";
import { CLASS_TOKENS } from "@/data";
import { spellFile } from "@/testkit/damage";
import { petFile } from "@/testkit/pets";
import { treeFor } from "@/testkit/talents";
import { expect, test } from "vitest";
import { auditClass, auditMarkdown, type SpecAudit } from "./talentAudit";

const env = process.env;
const classes = (env.AUDIT_CLASS ? env.AUDIT_CLASS.split(",") : CLASS_TOKENS) as ClassToken[];
const specs = env.AUDIT_SPEC ? env.AUDIT_SPEC.split(",").map(Number) : undefined;
const iterations = Number(env.AUDIT_SIM ?? 100);
const seed = Number(env.AUDIT_SEED ?? 1);

test(`talent audit: ${classes.join(", ")}`, () => {
  const all: SpecAudit[] = [];
  for (const token of classes) {
    const data = {
      tree: treeFor(token),
      spells: spellFile(token) as ClassSpellFile,
      pets: petFile(token) as PetFile | null,
      weapons: weaponsJson as unknown as WeaponsFile,
    };
    all.push(
      ...auditClass(data, { specs, sim: iterations > 0 ? { iterations, seed, fightSec: 180 } : null }),
    );
  }
  const md = auditMarkdown(all);
  if (env.AUDIT_OUT) writeFileSync(env.AUDIT_OUT, md);
  if (env.AUDIT_JSON) writeFileSync(env.AUDIT_JSON, JSON.stringify(all, null, 1));
  expect(all.length).toBeGreaterThan(0);
}, 3_600_000);
