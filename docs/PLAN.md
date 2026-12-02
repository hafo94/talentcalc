# WoW Forever Talent & DPS Calculator — Project Plan

**Goal:** A talent calculator identical in look and feel to the Classic WoW calculator. It also
computes, for the chosen build, hit, crit and damage per ability, weapon-based damage, pet damage,
and rotation DPS. Every talent point shows the DPS, hit and crit it adds.

**Data:** WoW Forever client build data (DB2 via wago.tools). See DATA_SOURCES.md.
**Math:** CALC_MODEL.md. **Structure:** ARCHITECTURE.md. **Unknowns:** OPEN_QUESTIONS.md.

Status legend: ⬜ not started · 🟨 in progress · ✅ done · ⛔ blocked

## Phase tracker

| Phase | Name | Status | Exit criteria |
|---|---|---|---|
| 0 | Research & planning | ✅ | Data source found, talent system decoded, docs written |
| 1 | Data pipeline | ✅ | `data/generated/<build>/` JSON for all 9 classes, with tests and a coverage report |
| 2 | Talent calculator (UI parity) | ✅ | All 27 specs render; point rules exactly like Classic; URL sharing |
| 3 | Character & gear model | ✅ | Class/race/level, weapon picker, gear stats, buffs, target → derived stats panel |
| 4 | Damage engine (analytical) | ✅ | Per-ability hit/crit/avg damage; talent effects applied; live DPS for default rotations |
| 5 | Rotations & simulation | ✅ | Rotation editor, Web Worker sim, DPS ± stdev, damage breakdown |
| 6 | Pets | ✅ | Hunter + Warlock pet damage included in total DPS |
| 7 | Insight, levels & polish | ✅ | Talent-impact tooltips, stat weights, level selector with level-based targets, compare builds, mobile, deploy |
| 8 | Healing, mana efficiency & leveling | ✅ | HPS for 5 healer specs and hybrids, DPM/HPM, mana model with sustainable DPS/HPS, healing in the simulator, leveling panel, compare |
| 9 | Scripted heals + Shaman talent audit | ✅ | Holy Shock, Penance, Prayer of Mending, Light's Vigil, Lay on Hands modeled; every Shaman talent audited with a verdict; talent audit tool for all classes |

---

## Phase 0 — Research & planning ✅
- [x] Find a machine-readable data source for Forever (wago.tools, product `wowf`)
- [x] Discover that Forever uses `Trait*` tables (the legacy `Talent` table is stale Classic data)
- [x] Decode tree layout: spec columns, tiers, gates, prereqs, the 51-point currency
- [x] Dump all 27 spec trees → `docs/research/talents/`
- [x] Dump class spells and rank chains → `docs/research/class-spells.md`
- [x] Confirm spell base points and coefficients exist in client data
- [x] Confirm weapon damage reconstruction (ItemDamage tables)
- [x] Write PLAN, ARCHITECTURE, CALC_MODEL, DATA_SOURCES, OPEN_QUESTIONS, CLAUDE.md
- [x] Owner decisions: website; default boss target + level-based reference mobs; level 60 first

## Phase 1 — Data pipeline ✅
- [x] `tools/pipeline/build_data.py`: raw CSV → `data/generated/<build>/`
- [x] Talent trees: specs, tiers, cols, gates, prereqs, choice nodes; exclude flag-8 nodes (configurable)
- [x] Per-rank talent values from `TraitDefinitionEffectPoints` curves (one spell for all ranks; base points = max rank) — Q7 resolved
- [x] Spells: every class ability rank + talent-granted spells + triggered/proc spells (follow `EffectTriggerSpell`)
- [x] Spell descriptions with `$s1`/`$d`/`$o1` tokens resolved per rank (tooltips)
- [x] Spell family masks for talent → spell matching
- [x] Weapons: min/max/speed/type/stats from ItemSparse + ItemDamage tables, Classic Era fallback for missing items — Q8 resolved
- [x] Icons: `ManifestInterfaceData` + Blizzard render CDN — Q9 resolved
- [x] Target presets from `ExpectedStat` (armor/HP per level) → `targets.json`
- [x] Manual data scaffolding: `data/manual/` (base stats, pet families, named targets, raid buffs)
- [x] Pipeline tests (node counts per spec, known talents present, Fireball r1 = 14–22, Sulfuras = 223–372)
- [x] `coverage.json`: each talent marked generic / special / unsupported

Output: `data/generated/<build>/` (first built on 1.60.1.70888) (447 talents, 2,300 spells, 2,721 weapons). Remaining work is data verification in game (OPEN_QUESTIONS Q16–Q27), not pipeline code.

## Phase 2 — Talent calculator (Classic UI parity) ✅
- [x] Vite + React + TS scaffold, lint, Vitest, Playwright, GitHub Pages deploy workflow
- [x] Class picker (9 class icons) → three trees side by side with Classic backgrounds
- [x] Talent node: icon, rank badge `x/y`, grey/green/yellow states, prerequisite arrows
- [x] Rules: 51 points (level-based: points = level − 9), 5 points per tier per spec, prereqs maxed,
      can't remove a point that would invalidate a dependent talent or a higher tier
- [x] Left-click add / right-click remove; per-tree reset; reset all; points spent per tree, e.g. "31/20/0"
- [x] Tooltips identical in style to Classic: name, rank, next rank, requirements, description
- [x] URL hash encoding of build and level; copy-link button
- [x] Engine unit tests for every point rule
- [x] Talented Legacy perk toggle (sources from TraitCurrencySource; affects required level at 60)
- [x] Pipeline: perk metadata on talent currency sources

Output: static web app (`npm run build` → `dist/`), 94 unit tests + 13 Playwright tests, deployable to GitHub Pages (workflow added; Pages must be enabled by the owner, see README). In-game checks of Q21, Q28–Q31 are still pending.

## Phase 3 — Character & gear model ✅
- [x] Class, race (Forever combos from CharBaseInfo), level 60 (engine takes level) → base stats (manual table)
- [x] Weapon picker: searchable MH / OH / ranged-wand + ammo, proficiency and dual wield from SkillLineAbility
- [x] Gear v1: manual bonus stats panel (v2 full item slots → Phase 7 backlog)
- [x] Buffs and consumables from Forever SpellEffect values, validated by the pipeline; Raid buffed / Raid debuffs presets (off by default)
- [x] Target picker + debuffs, effective armor and DR (Boss L+3 default, Elite, Same-level, Low-armor boss, Custom)
- [x] Per-target table (armor, DR, miss, dodge, glancing, crit, spell miss) vs every reference mob; DPS column is the Phase 4 hook
- [x] Talent stat modifiers (generic mapper over aura effects; equip and form requirements from SpellEquippedItems/SpellShapeshift); spell modifiers and aura 79 recorded for Phase 4
- [x] Derived stats panel with breakdown tooltips; stat strip under the talent bar
- [x] URL format v2 (character state); v1 links keep working

Output: pipeline v2 (`classes[].raceIds/weaponSubclasses/dualWield`, `Talent.effects/equipped/shapeshiftMask`), manual `buffs.json`, `racials.json`, `base-stats.json`;
`src/engine/stats`, `src/state/{charCode,character,derived}.ts`, `src/ui/{character,stats}`. 48 pipeline tests, 147 Vitest tests, 21 Playwright tests. Open items: Q33–Q46.

## Phase 4 — Damage engine (analytical) ✅
- [x] Apply spell mods (107/108 by family mask), aura 79 by school and weapon slot; glancing damage
- [x] Outcome tables: melee white, melee/ranged special, spell (reuse TargetView)
- [x] Armor, partial resists (average), glancing
- [x] Spell damage: direct, DoT (per-tick coefficients, ticks crit), channeled, hybrid, missiles; level scaling; rank = highest learnable
- [x] Weapon specials (effects 17/58/121/31 in index order, normalized speeds), scripted specials (Bloodthirst, finishers, Judgement, Mutilate, Shank)
- [x] 22 special talent handlers (Ignite, Fire Power, Flurry, Deep Wounds, Unbridled Wrath, Improved Shadow Bolt, Shadow Weaving, Nightfall, Seal Fate, ...)
- [x] Damage panel: per-ability cards (hit, crit, expected, DPCT, chances, timing, cost, sources), DPS breakdown
- [x] Default rotations for 27 specs (tier 1/2/3) in data/manual/rotations.json; analytical DPS, live (~1-2 ms per click)
- [x] Golden tests per class (13 cases, independent Python check)

Output: pipeline v3 (`spells/<class>.json`, seal judgement closure), `src/engine/{combat,abilities,rotation,talents/special}`, `src/ui/{results,abilities}`,
manual `rotations.json`. 50 pipeline tests, 220 Vitest tests, 24 Playwright tests. Open items: Q47-Q58 (plus Q2 answered with the data).

## Phase 5 — Rotations & simulation ✅
- [x] Rotation editor: priority list per spec with drag-and-drop and keyboard reorder, add/remove, on/off, type, conditions (resource, combo points, target health, time left, own DoT/buff left, aura, cooldown), Based on / Reset; URL tags 6/7 in the v2 payload
- [x] Event-driven simulator in a Web Worker (plain postMessage): GCD, casts, channels (clipping), swing timers (MH/OH, Auto Shot reset), cooldown buffs, rage/energy/mana (five-second rule, Evocation), procs as RNG events (15 talents + Seal of Command + Windfury), DoT ticks, execute phase
- [x] Seeded RNG (sfc32), N iterations, fight length, execute phase (linear health)
- [x] Results: DPS mean ± stdev, 95% CI, min/max, breakdown table with share bars, casts per fight, resource graph, combat log
- [x] Cross-check analytical vs sim within 3% on 8 builds (C1-C8); divergences documented (CALC_MODEL section 6)

Output: `src/engine/sim`, `src/engine/rotation/{conditions,catalog}`, `src/state/{rotation,sim}`, `src/ui/{rotation,sim}`, migrated `rotations.json`. 50 pipeline tests, 261 Vitest tests, 28 Playwright tests. Open items: Q59-Q68.

## Phase 6 — Pets ✅
- [x] Quick fixes L8–L10 (energy finishers, Hammer of Wrath, Power Infusion)
- [x] Hunter pets: 19 families from the data (family passives, BM talents through pet passives: Unleashed Fury, Ferocity, Frenzy, Bestial Discipline, Focused Fire, Bestial Wrath), focus model
- [x] Warlock demons: Imp, Voidwalker, Succubus, Incubus, Felhunter; Master Demonologist, Soul Link, Demonic Knowledge, Demonic Sacrifice + Demonic Pact; Felguard/Doomguard not summonable
- [x] Other summons listed as not modeled (KNOWN_LIMITS L22)
- [x] Pet damage in the total DPS, breakdown, reference table and simulator (pet as its own actor); owner scaling toggle (Q5); URL tag 8

Output: pipeline v4 (`pets/<owner>.json`), `src/engine/pets`, `src/engine/sim/petModel.ts`, Pet panel, URL tag 8. 53 pipeline tests, 287 Vitest tests, 31 Playwright tests. Open items: Q69–Q75.

## Phase 7 — Insight, levels & polish ✅
- [x] Default pet for new builds (Cat / Imp); links keep what they encode; "Choose a pet" note only without a pet
- [x] Talent impact: tooltip ΔDPS and key stat changes for the next and last point; per-tree DPS; heat map (idle batches)
- [x] Stat weights (EP): analytical with hit measured to and above the cap; simulated on demand with paired iterations and 95% CI
- [x] Compare two builds: pin A, edit B, `#B~A` links
- [x] Level selector 1–60: talent points, spell ranks, base stats by level (approximation, Q76), weapons and buffs by level, reference mobs, pet level
- [x] Mobile reference cards (L20); axe-core accessibility checks (no serious/critical issues); keyboard access
- [x] Data refresh script `tools/refresh_build.py`, footer build + outdated notice
- [x] Stretch: companion addon — design sketch in `docs/phase7-implementation-plan.md` (section 12), not built

Output: manual `level1`/`minLevel` data, `src/state/{insight,weights,compare}.ts`, `src/engine/sim/weights.ts`, `src/engine/stats/levels.ts`, Stat weights and Compare panels, `tools/refresh_build.py`. 59 pipeline tests, 315 Vitest tests, 39 Playwright tests. Open items: Q76–Q82.

## Phase 8 — Healing, mana efficiency & leveling ✅
- [x] Heal evaluator: direct heals, HoTs (also party auras), absorbs, chain heals (x0.5 per jump), group heals (injured targets 1-5), heal crit 150% + Holy Power, overheal % (default 20)
- [x] Bonus healing (item stats 45 + 41, aura 135/175; not 42, not school spell power), MP5 (stat 43, aura 85, buffs), regen while casting (aura 134), armor
- [x] Healing talents: generic (SpellModOp 0/22/7/10/14, auras 50/134/135/136/175) + 5 handlers (Illumination, Divine Aegis, Holy Binding, Bloom, Water Shield); Swiftmend scripted
- [x] Healing rotations for Discipline/Holy priest, Holy paladin, Restoration shaman and druid (tier 2; old damage entries kept as `solo`); heals in the rotation editor
- [x] Mana model: spent/returned/regen, time to OOM with regen, sustainable DPS/HPS, DPM/HPM per card and rotation (L7, L31)
- [x] Simulator: heal events, HoT instances, MP5, HPS ± stdev, heal breakdown; within 3% of analytical for the 5 healers
- [x] Leveling panel: same-level mob, time to kill, mana per kill, kills per bar, damage taken, self-heal or eating, drinking, kills per hour; in Compare
- [x] Buffs: Blessing of Wisdom, Mana Spring Totem, Nightfin Soup, Brilliant Mana Oil; Brilliant Wizard Oil healing
- [x] URL tag 9 (overheal, targets, self-heal) and bonus keys 20-22; talent tooltips show HPS
- [x] Decision: "Unlimited mana" stays on by default (naked characters are at 6-9% sustainable; revisit with L1)

Output: `src/engine/abilities/heal.ts`, `src/engine/leveling`, Healing and Leveling panels, 27 talent handlers. 59 pipeline tests, 347 Vitest tests, 49 Playwright tests. Open items: Q84-Q90.

## Phase 9 — Scripted heals + Shaman talent audit ✅
- [x] Pipeline v5: `Spell.links` (tooltip references of scripted abilities and imbues) and `Spell.enchant` (weapon imbue enchantment); +165 spells
- [x] Holy Shock (heal in healing rotations, damage otherwise), Penance (3 ticks), Light's Vigil, Prayer of Mending (heals per cast setting, URL tag 10), Lay on Hands (burst, simulation only); Blizzard, Rain of Fire, Hurricane, Volley, Consecration, Fire Nova through their links
- [x] Healer defaults: Holy paladin + Light's Vigil, Holy Shock; Discipline + Penance; Holy priest + Prayer of Mending; Retribution + Holy Shock
- [x] Shaman audit (docs/audits/shaman-talents.md): imbues from the data (Windfury, Rockbiter, Flametongue, Frostbrand), Maelstrom Weapon, Stormstrike debuff, Elemental Devastation handlers, Earth Shock in Elemental/Enhancement, Lightning Mastery / Rage of the Farseer bursts, `learn` prefers active spells
- [x] "No DPS effect" / "Mana only" / "Simulation only" notes for talents (UI note and talent tooltip)
- [x] Talent audit tool `npm run audit:talents` (all classes; backlog L43)

Output: `src/engine/abilities/{scripted,imbues}.ts`, `src/engine/rotation/relevance.ts`, `src/audit`, `tools/audit/talents.mjs`, 30 talent handlers. 62 pipeline tests, 371 Vitest tests, 51 Playwright tests. Open items: Q91-Q95.

## Planned phases complete
Phases 0–9 are done. Further work is driven by [KNOWN_LIMITS](KNOWN_LIMITS.md).

## Launch polish (2026-12-02)
- [x] L33: data refreshed to build 1.60.1.71139 (report in `docs/research/`; no golden moved; Fengus' Ferocity manual value fixed)
- [x] L36: beta notice + feedback links (`src/ui/feedback`, issue template)
- [x] L35: error boundaries (app + one per panel; e2e `?__crash=<scope>` hook)
- [x] L34: favicon + Open Graph preview (`public/`, generated by `tools/assets/make_icons.mjs` and `make_og.mjs`)

## Next ideas
2. L1: full item slots (armor export).
3. L1 item slots, then unlimited mana off by default (L40).
4. L11/L12: promote tier-2 specs and add the next talent handlers.
5. L15: more procs as simulator events.
6. L22: totems, Shadowfiend, Infernal as timed pets.
7. The companion addon (section 12 of the Phase 7 plan) to verify Q4/Q25/Q33/Q69/Q76 with character-sheet exports.
8. L43: audit the next class with `npm run audit:talents` (Phase 9 backlog).

---

## Working agreements
- One phase at a time; update this tracker (status emoji + checkboxes) in the same commit as the work.
- New unknowns go in OPEN_QUESTIONS.md. Resolved answers are recorded there with their source.
- Every `[VERIFY]` constant stays tagged until it is confirmed in game.
