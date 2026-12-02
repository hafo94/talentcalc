#!/usr/bin/env node
// Talent audit (Phase 9): prints, per talent of a fully talented spec, the analytical DPS/HPS lost without it and the
// simulated DPS lost (paired seeds). Usage:
//   npm run audit:talents -- [--class shaman[,mage]] [--spec 0,1] [--sim 100] [--seed 1] [--out report.md] [--json rows.json]
// --sim 0 skips the simulator. The report is printed and, with --out, also written to a file.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const dir = mkdtempSync(join(tmpdir(), "talent-audit-"));
const report = opt("out") ?? join(dir, "audit.md");
const env = { ...process.env, TALENT_AUDIT: "1", AUDIT_OUT: report };
if (opt("class")) env.AUDIT_CLASS = opt("class");
if (opt("spec")) env.AUDIT_SPEC = opt("spec");
if (opt("sim")) env.AUDIT_SIM = opt("sim");
if (opt("seed")) env.AUDIT_SEED = opt("seed");
if (opt("json")) env.AUDIT_JSON = opt("json");
const root = fileURLToPath(new URL("../..", import.meta.url));
const vitest = join(root, "node_modules", "vitest", "vitest.mjs");
const r = spawnSync(process.execPath, [vitest, "run", "--reporter=dot"], { cwd: root, env, stdio: ["ignore", "ignore", "inherit"] });
if (r.status !== 0) {
  console.error("talent audit failed (run with TALENT_AUDIT=1 npx vitest run to see the test output)");
  process.exit(r.status ?? 1);
}
process.stdout.write(readFileSync(report, "utf8"));
if (!opt("out")) rmSync(dir, { recursive: true, force: true });
