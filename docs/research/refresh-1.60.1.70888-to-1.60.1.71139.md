# Data refresh 1.60.1.70888 -> 1.60.1.71139 (2026-12-02)
## Counts (manifest)
- abilityChains: 547 -> 547
- ammo: 27 -> 27
- classes: 9 -> 9
- hiddenTalents: 0 -> 0
- petFamilies: 27 -> 27
- petSpells: 229 -> 229
- pets: 24 -> 24
- specs: 27 -> 27
- spells: 2340 -> 2342  **changed**
- talents: 447 -> 447
- targetLevels: 63 -> 63
- weapons: 2721 -> 2721
- weaponsEraFallback: 1612 -> 1612
## Files (build string and date ignored): 8 identical, 20 changed, 0 new, 0 removed
- changed: coverage.json
- changed: manifest.json
- changed: pets/warlock.json
- changed: report.json
- changed: spells.json
- changed: spells/druid.json
- changed: spells/hunter.json
- changed: spells/mage.json
- changed: spells/paladin.json
- changed: spells/priest.json
- changed: spells/rogue.json
- changed: spells/shaman.json
- changed: spells/warlock.json
- changed: spells/warrior.json
- changed: talents/druid.json
- changed: talents/priest.json
- changed: talents/rogue.json
- changed: talents/shaman.json
- changed: talents/warlock.json
- changed: weapons.json
## Talents: 0 added, 0 removed, 5 changed
- changed priest 105820 Vampiric Embrace: (1, 4, 1, [[20]]) -> (1, 4, 1, [[10, 100]])
- changed shaman 104741 Maelstrom Weapon: (5, 6, 2, [[-4, 50, 5], [-8, 50, 5], [-12, 50, 5], [-16, 50, 5], [-20, 50, 5]]) -> (5, 6, 2, [[-20, 6, 5], [-20, 7, 5], [-20, 8, 5], [-20, 9, 5], [-20, 10, 5]])
- changed shaman 104743 Stormstrike: (1, 4, 2, [[0, 20, 150]]) -> (1, 4, 2, [[0, 20, 100]])
- changed shaman 104755 Mental Dexterity: (3, 2, 1, [[50, 20], [100, 20], [150, 20]]) -> (3, 2, 1, [[33, 20], [66, 20], [100, 20]])
- changed warlock 105909 Wrack: (1, 7, 1, [[36, 10]]) -> (1, 7, 1, [[25.200001, 100]])
## Spells (class and pet files): 2 added, 0 removed, 17 changed
- changed 3110 Firebolt (rank 1)
- changed 7799 Firebolt (rank 2)
- changed 7800 Firebolt (rank 3)
- changed 7801 Firebolt (rank 4)
- changed 15286 Vampiric Embrace (rank None)
- changed 17364 Stormstrike (rank None)
- changed 18499 Berserker Rage (rank None)
- changed 408120 Wild Growth (rank 1)
- changed 408498 Maelstrom Weapon (rank None)
- changed 1238214 Wild Growth (rank 2)
- changed 1238215 Wild Growth (rank 3)
- changed 1316697 Wrack (rank 1)
- changed 1328825 Poised (rank None)
- changed 1328829 Poised (rank None)
- changed 1329283 Shank (rank 1)
- changed 1329286 Boot Knife (rank None)
- changed 1329549 Shank (rank 2)
## Weapons: 0 added, 0 removed, 5 changed
## Targets: unchanged
## Manual data checks (data/manual vs the new SpellEffect / SpellLevels / ItemSparse): 0 problem(s)
## Pipeline warnings: 0
## Pipeline tests against 1.60.1.71139: OK
## Next steps
- Review the changes above; update data/manual for every manual-data problem (values are [VERIFY] copies).
- python3 tools/refresh_build.py --build 1.60.1.71139 --skip-fetch --switch, then npm test and npm run e2e;
  goldens that move are re-derived with the plan's independent Python scripts, never copied from the app.
- Commit data/generated/1.60.1.71139 (never hand-edit it) and remove the old build directory in the same commit.

## Review notes (added by hand after the run)
- Builds in between (70938 ... 71091) were not built separately; this is the diff 70888 -> 71139 only.
- Talent trees are structurally unchanged (447 talents, 0 added/removed, same node ids), so v1/v2 share links keep decoding exactly as before; only per-rank values moved (Vampiric Embrace, Maelstrom Weapon, Stormstrike, Mental Dexterity, Wrack).
- Mechanic changes read from the generated spell descriptions: Stormstrike 150% -> 100% weapon damage and a 6 s -> 8 s cooldown; Vampiric Embrace heals 20% -> 10% of Shadow damage plus 100% increased self-healing; Wrack 36 -> 25.2 damage per second and, instead of +10% damage to other Shadow DoTs, it speeds Siphon Life, Corruption and Bane of Agony ticks by 100% while channeling; Maelstrom Weapon's proc chance is now weapon-speed based; imp Firebolt, Wild Growth, Berserker Rage and some rogue spells (Shank, Boot Knife, 2 new "Poised" spells) changed.
- Manual-data problem fixed: `data/manual/buffs.json` fengus_ferocity spell power 230 -> 115 (SpellEffect of spell 22817, effect index 2, halved in 71139). After the fix: 0 problems and the pipeline tests pass.
- Test constants updated for data reasons: `test_phase4` spell count 2340 -> 2342 (the 2 new Poised spells); `test_refresh` current build string.
- No TypeScript golden moved: none of the changed spells/talents is part of a golden build (Wrack, Maelstrom Weapon, Stormstrike and Vampiric Embrace are not modeled in a golden rotation; rotation notes already say so).
