# Phase 8 implementation plan: Healing, mana efficiency and leveling

Audience: the agent that implements this phase. Follow this document literally. When it says "exactly", copy the value
or the code. When something here contradicts an older doc, this document wins, and task T9 updates the older doc.

Everything below was checked against `data/generated/1.60.1.71139/` and `data/raw/1.60.1.71139/` and implemented as a
prototype in a scratch copy of the repo at commit **`2416e61`** (branch `claude/stoic-allen-90bng2`, after the launch-polish
batch: build 71139, beta notice, error boundaries, favicon/OG, best-of-3 perf test). Prototype results on a fresh clone of
`2416e61` with all seven diffs applied:

| Check | Before (2416e61) | After |
|---|---|---|
| `python3 -m unittest discover -s tools/pipeline/tests -t tools` (raw 71139 present) | 59 OK | 59 OK, `manualValidation 0` |
| `tsc -b`, `eslint .`, `prettier --check .` (full) | clean | clean |
| `vitest run` | 318 tests | **347** (+29) |
| `vite build` main chunk | 125.6 KB gzip | 133.3 KB gzip (+7.7 KB) |
| `playwright test --trace off` (pre-installed Chromium) | 44 tests | **49** (+5) |
| `data/generated/**` | — | byte-identical (rebuilt with `--build 1.60.1.71139 --date 2026-12-02`) |

**The code is in this document as unified diffs; copy them.** Section 7 holds seven diffs, A–G. They touch **disjoint
file sets**, each was produced against `2416e61`, and every one was verified with `git apply --check` on a fresh clone of
`2416e61` (in the order A..G, which is also the recommended order). After applying all seven, the tree is byte-identical to
the prototype. Save a block to a file and run `git apply <file>`. If a hunk does not apply because the branch moved, make
the same change by hand. There is **no pipeline change and no data regeneration** in this phase (the manual-data
additions are validated by the existing `src` checks: 0 problems).

---

## 0. Key decisions (summary)

| Topic | Decision | Evidence |
|---|---|---|
| **One evaluator for damage and healing** | Heals are rotation entries like any spell. `evaluateAbility` adds **heal parts** to `AbilityResult.parts` (`DamagePart.heal` / `.absorb`), so the analytical model, the simulator, talent mods and handlers all see them. Damage fields (`expected`, `dpct`) stay damage only; new heal fields (`expectedHeal`, `effectiveHeal`, `healHit`, `healTick`, `absorb`, `healTargets`, `hpm`, `manaReturn` ...). | `src/engine/abilities/heal.ts` (diff B). |
| **What heals** (data-driven) | `SpellEffect.Effect 10` HEAL (direct), `EffectAura 8` PERIODIC_HEAL on effect 6 or **35** (APPLY_AREA_AURA_PARTY: Tranquility, Healing Stream), `EffectAura 69` SCHOOL_ABSORB on self/ally (Power Word: Shield). Bonus healing × `EffectBonusCoefficient` per heal/tick (same rule as damage, Q2 not re-asked). | Section 1.1 table. |
| **Group and chain heals** | New setting **"Injured targets in range"** 1–5, default **3**. Implicit target 20 (caster's party, Holy Nova) or 132 (target's party: Prayer of Healing, Wild Growth) or effect 35 → `min(targets, 5)` targets; `chainTargets > 1` → one part per jump, **each jump × 0.5** ("Each jump is 50% as effective as the previous target", Chain Heal tooltip), `min(chainTargets, targets)` targets. | Tooltips in `spells/shaman.json`, `priest.json`. |
| **Heal crit** | Heals never miss; crit = character-sheet spell crit + SpellModOp 7 (no target suppression); crit = **150%** (`HEAL_CRIT_BONUS` 0.5 `[VERIFY Q84]`); aura **50** MOD_CRITICAL_HEALING_AMOUNT by school (Holy Power +50% → 175%). **HoT ticks crit** like DoT ticks (Q47 rule, `[VERIFY Q84]`). Absorbs never crit. | Holy Power: aura 50 misc 2 (holy). |
| **Healing talents: generic mapper** | SpellModOp **0** and **22** already scale heals (Spiritual Healing, Healing Light, Healing Way, Purification, Gift of Nature, Improved Renew, Improved Rejuvenation, Twin Disciplines all use 108 op 0/22 with masks that match the heal spells); op 7/10/14 (Holy Specialization, Divine Fury, Improved Healing, Tranquil Spirit) work unchanged. New aura mappings: **135** healing (+flat), **136** healing done % (Power Infusion), **175** healing from a stat % (Spiritual Guidance 25% Spirit, Natural Instinct 25% Int), **50** crit healing bonus, **134** mana regeneration while casting (Meditation, Reverence, Mindfulness, Reflection, Arcane Meditation, Bestial Discipline), **85** MOD_POWER_REGEN mana → MP5. `OP_LABEL` 0/22 now read "damage and healing". | `talents/<class>.json` (section 1.2). Mapper test updated (+9 names). |
| **Healing talents: handlers** (5 new, 22 → 27) | Illumination 20210 (heal crits return 50% of base cost), Divine Aegis 431622 (non-periodic heal crits shield 15%), Holy Binding 1328569 (Flash Heal heals you 50% as much), Bloom 1328621 (Rejuvenation/Regrowth expiry heals 100% of Spirit), Water Shield 408510 (spell crits restore 2% of max mana; globe spell 408511 effect 137 base 2). All expected values per cast (`healExtras`, `manaReturn`). Not modeled: Litany of Light, Inspiration, Ancestral Healing, Renewed Hope, Infusion of Light, Oath of Light (listed as before). | `handlers.ts` (diff B). |
| **Scripted heals (not modeled, L37)** | Holy Shock, Penance, Prayer of Mending, Lay on Hands, Light's Vigil, Earth Shield, Lifebloom are DUMMY effects whose heal spells (Holy Shock 25903/25913/25914/1311605, Penance 402289/1240723/1240724/1316991 ...) are **not in the generated class files** (the pipeline only follows `EffectTriggerSpell`). They evaluate as unavailable ("server-scripted heal ... (L37)"). Adding them needs a pipeline closure → future work, not this phase (no regeneration while goldens just moved to 71139). **Swiftmend** is scripted in the engine without data: it heals the full Rejuvenation on the target (4 ticks, incl. Rejuvenation's bonus healing and mods) × Swiftmend's own op-0 mods `[VERIFY Q86]`. Riptide's direct part (DUMMY base 0) is not modeled; its HoT is. | Raw `SpellEffect` (section 1.1). |
| **Bonus healing ("healing power")** | `CharacterStats.healingPower` = bonus "Spell power (all schools)" + new bonus **"Bonus healing"** + item stat **45** (spell power) + item stat **41** (healing) + aura **135** + aura **175** shares. **Not** item stat 42 (spell damage), **not** school spell power, **not** aura 13. Forever (modern client) is TBC-style: Captain Rackmore's Tiller has 41 = 6 and 42 = 2; Brilliant Wizard Oil's spell 25113 has aura 13 = 36 *and* aura 135 = 36; Flask of Supreme Power has only aura 13 → damage only. `[VERIFY Q85]` | `weapons.json`, raw `SpellEffect` (section 1.3). |
| **Overheal** | Setting **"Overheal %"** 0–90, default **20** (owner suggestion); effective healing = raw × (1 − overheal) for heals, HoTs and absorbs. Raw and effective are both shown. | — |
| **Healer default rotations** | The 5 healer specs' rotations in `rotations.json` become **healing rotations** (tier 2; old damage entries move to the new optional `solo` list used by the Leveling panel): Discipline = Inner Focus (burst), Power Word: Shield (maintain, every 5 s = 3 targets × Weakened Soul 15 s), Flash Heal; Holy priest = Inner Focus, Renew (maintain every 5 s), Greater Heal; Holy paladin = Divine Favor, Holy Light; Restoration shaman = Nature's Swiftness, Riptide (dot), Healing Wave; Restoration druid = Nature's Swiftness, Wild Growth (cooldown), Swiftmend (requires Rejuvenation), Rejuvenation (maintain every 4 s), Healing Touch. A HoT on a `dot` entry is clipped like a DoT (one target); on any other entry each cast lands on another injured target (no clipping). | Analytical vs sim within 1.6% (section 8.4). |
| **Hybrids** | Any heal can be added to any rotation in the editor (the catalog already lists every class ability); the Healing panel appears as soon as the evaluated rotation has an available heal. New optional `selfHeal` list per rotation (first learnable): paladin Holy Light; priest Greater Heal → Heal → Lesser Heal; shaman Healing Wave; druid Healing Touch. Warriors, rogues, hunters, mages and warlocks eat. | — |
| **Mana model (analytical, L7/L31)** | `RotationResult.mana` (`ManaModel`): spent/s, returned/s (talents), regen while casting = MP5/5 + Spirit regen × "while casting" %, idle regen = MP5/5 + Spirit regen, time to OOM **with** regeneration, **sustainable share** `f = idle / (net + idle)` with `net = spent − returned − casting` (the player casts a share f and regenerates at the idle rate otherwise; the 5 s delay is ignored `[VERIFY Q90]`), sustainable DPS/HPS, DPM and HPM. Per ability: `dpm`/`hpm` = per-cast damage / effective healing ÷ (cost − mana returned). The analytical DPS/HPS stay unlimited-mana numbers; the sustainable ones are shown next to them. | M1/M2 goldens. |
| **Regen stats** | `SPIRIT_REGEN` moves from `engine/sim/constants` to `engine/stats/constants` (re-exported, same values `[VERIFY Q59]`); `CharacterStats.manaRegen = { spirit (mana/s), mp5, whileCasting % }`; MP5 regenerates **inside** the five-second rule too (sim and analytical). New bonus inputs **Bonus healing**, **Mana per 5 s**, **Armor**; new buffs **Blessing of Wisdom** (25290, 40/5 s, raid preset), **Mana Spring Totem** (10494, 10 per 2 s = 25/5 s, raid preset), **Nightfin Soup** (18194, 8/5 s, food), **Brilliant Mana Oil** (spell 25116: aura 85 15 MP5 + aura 135 30 healing; Classic was 12/25); Brilliant Wizard Oil gains its aura-135 healing 36. All `src`-validated. | Pipeline `manualValidation 0`. |
| **"Unlimited mana" default: stays ON** | Owner leaned "off if the numbers are sensible". They are not yet: the default character is **naked** (gear is typed by hand, L1). Holy priest, all Holy talents, +300 healing: out of mana after **11.5 s**, sustainable **8.5%** (70 of 824 HPS); the 180 s sim with real mana gives **97 HPS vs 814**; every healer is at 6–9% sustainable. A default that shows −88% would read as a bug. So the default stays ON, the **wire default is unchanged** (tag 7 meaning of old links unchanged), and the analytical panels now always show the mana-limited numbers next to the burst ones. Revisit with L1 (item slots) — new KNOWN_LIMITS row L40. | Section 8.3/8.4. |
| **Simulator healing (C)** | The sim never computes heals: direct heal parts are sampled (crit roll, uniform range), absorbs are fixed, HoTs tick per target with a crit roll per tick (`dot` entries keep one target slot; other entries create independent HoT instances, event `HOT_TICK`), Tranquility's channel heals per tick, `healExtras` and `manaReturn` are applied per cast (averages). Overheal is a factor. Results: `hps: Summary`, per-source `healing`/`hps`, log outcomes `heal`/`healCrit`, the existing mana timeline. | S-H1..S-H5 within 3%. |
| **Leveling (D)** | New pure `src/engine/leveling`: same-level mob from `targets.json levels[L]` (health, `autoAttackDps`), ttk = health / (owner + pet DPS vs the "same" preset), damage taken = mob DPS × (1 − armor DR) × ttk with player armor = 2 × Agi + bonus armor `[VERIFY Q90]`, mana per kill net of in-combat regen, kills per mana bar, self-heal casts (raw heal, no overheal) or eating, drinking with out-of-combat regen, downtime = heal time + max(eat, drink), cycle = ttk + downtime + **10 s** pull, kills per hour. Food/drink per 5 s by required level from the Forever "Food"/"Drink" spells (aura 84/85) `[VERIFY Q88]`. A healing rotation levels with its spec's `solo` entries. Compare shows HPS and 4 leveling rows. | L20/L40/L60 goldens. |
| **URL** | Still v2, append-only: bonus keys **20 healing, 21 mp5, 22 armor**; new record **tag 9** `[overhealPct, targets, selfHeal]`, omitted when `[20, 3, 0]`. Old links decode unchanged (tag 9 was "unknown"; two tests that used tag 9 as the unknown example now use tag 10). Goldens (independent Python encoder): `#v2.priest.60.0..CQMoBQE`, `#v2.priest.60.0..AwgU2AQVKBboBw`, `#v2.priest.60.0..AwgU2AQVKBboBwkDKAUB`. | Section 8.6. |
| **Insight** | Talent tooltips add "· +x HPS (+y%)" when the HPS changes (`Snapshot.hps`, `Impact.hps/hpsPct`). Stat weights, tree totals and the heat map stay DPS (L38). | — |
| **UI** | New **Healing panel** (HPS headline, raw HPS, overheal input, targets select, mana line, breakdown with HPM, heal cards) under the Damage panel; new collapsible **Leveling panel**; Damage panel resource line shows the mana model and DPM; ability cards show heal/heal crit/heal tick/absorb/targets/healing per cast/HPS-per-cast-time/DPM/HPM/mana returned; Stats panel: armor, bonus healing, Spirit regen, MP5, regen while casting; Bonus stats: Armor, Bonus healing, Mana per 5 s; Simulation: HPS ± stdev, HPS column; Compare: HPS and leveling rows. Mobile: Healing and Leveling are in the Damage tab (no new tab). axe: no serious/critical issues (desktop + mobile tests). | e2e (section 8.7). |

---

## 1. Verified data facts (build 1.60.1.71139)

### 1.1 Heal spells (top ranks, `spells/<class>.json`)

| Spell (id) | Effect | Base at 60 | Coefficient | Notes |
|---|---|---|---|---|
| Greater Heal r5 (25314) | 10 | 1960 (perLevel 8.1, levels 60–65) | 0.857 | 3.0 s, 710 mana |
| Flash Heal r7 (10917) | 10 | 825 + 4.2 × 4 = 841.8 | 0.429 | 1.5 s, 380 |
| Heal r4 (6064) / Lesser Heal r3 (2053) | 10 | 651 / 163 | 0.857 / 0.714 | |
| Prayer of Healing r5 (25316) | 10, targets [132, 31] | 649 | 0.286 | party of the target |
| Holy Nova r6 (27805) | 10, target 20 | 311 | 0.107 | talent; caster's party |
| Renew r10 (25315) | 6/aura 8, 3 s × 15 s | 166 | 0.2 per tick | |
| Power Word: Shield r10 (10901) | 6/aura 69 | 928 | 0.1 | category cooldown 4 s, Weakened Soul not modeled |
| Desperate Prayer r7 (19243) / Divine Grace r7 | 10 (self / ally) | 1383 | 0.429 | |
| Holy Light r9 (25292) | 10 | 1580 | 0.714 | 2.5 s, 660 |
| Flash of Light r6 (19943) | 10 | 303 + 2.6 × 2 | 0.429 | 1.5 s, 140 |
| Healing Wave r10 (25357) | 10 | 1615 | 0.857 | 3.0 s, 620 |
| Lesser Healing Wave r6 (10468) | 10 | 820 | 0.429 | |
| Chain Heal r3 (10623) | 10, chainTargets 3 | 490 + 3.3 × 5 = 506.5 (max level 59) | 0.714 | jumps × 0.5 |
| Riptide r3 (1239243) | 3 (DUMMY, base 0) + aura 8 161 | — | 0.214 / 0.1 | talent; DUMMY direct part not modeled |
| Healing Touch r11 (25297) | 10 | 2332 | 1.0 | 3.5 s, 840 |
| Regrowth r9 (9858) | 10 + aura 8 (3 s × 21 s) | 1021 / 142 | 0.286 / 0.071 | |
| Rejuvenation r11 (25299) | aura 8 (3 s × 12 s) | 194 | 0.2 | |
| Tranquility r4 (9863) | **35**/aura 8 (2 s × 10 s channel) | 285 | 0.067 | party |
| Wild Growth r3 (1238215) | aura 8 (1 s × 7 s), [132, 31] | 97 | **0.066** (71139; was 0.033) | talent; category cooldown 6 s |
| Swiftmend (18562) | 10 base 1 | — | — | talent; scripted (Rejuvenation) |
| Holy Shock, Penance, Prayer of Mending, Lay on Hands, Light's Vigil, Earth Shield, Lifebloom | 3 DUMMY | — | — | heal spells not exported (L37) |

### 1.2 Healing talents (aura → meaning)

| Talent | Effects | Handled by |
|---|---|---|
| Spiritual Healing (priest), Healing Light (paladin), Healing Way, Purification (shaman), Gift of Nature (druid), Improved Renew, Improved Rejuvenation, Twin Disciplines | 108 op 0 / 22 | generic (mask) |
| Holy Specialization, Tidal Mastery, Improved Regrowth, Divine Favor (burst) / Divine Fury, Improved Healing Wave, Naturalist / Improved Healing, Tidal Focus, Tranquil Spirit, Inner Focus (burst) | 107/108 op 7 / 10 / 14 | generic |
| Spiritual Guidance (priest) / Natural Instinct (druid) | 174 (damage) + **175** (healing, Spirit/Int %) | generic (new 175) |
| Holy Power (paladin) | **50** misc 2 (+50% crit healing, holy) | generic (new 50) |
| Power Infusion | **136** + 79 (target 21, self-cast) | generic (new 136) |
| Meditation, Reverence, Mindfulness, Reflection, Arcane Meditation, Bestial Discipline | **134** | generic (new 134) |
| Illumination, Divine Aegis, Holy Binding, Bloom, Water Shield | 4 / 42 DUMMY | new handlers |
| Nature's Swiftness, Inner Focus, Divine Favor | 108/107 charges | simulator bursts (unchanged machinery) |
| Litany of Light, Inspiration, Ancestral Healing, Renewed Hope, Blessed Recovery, Infusion of Light, Oath of Light, Spirit of Redemption | DUMMY / proc | not modeled (listed) |

`tools/pipeline/constants.py IGNORED_AURAS` still lists 134/136/175: `coverage.json` therefore under-reports these talents as "generic"/"ignored". It is informational only; fix it with the next data refresh (KNOWN_LIMITS L37 note), not here (no regeneration in this phase).

### 1.3 Healing and mana stats in items and buffs

| Source | Values | Used as |
|---|---|---|
| ItemSparse stat 41 "spell_healing" | 395 items, always with a smaller 42 (Rackmore's Tiller: 41 = 6, 42 = 2) | healing only |
| stat 42 "spell_damage" | 325 items | damage only (unchanged) |
| stat 45 "spell_power" | 1027 items | damage **and** healing |
| stat 43 "mana_regen" | 230 items (Advisor's Gnarled Staff 4–8) | MP5 |
| Brilliant Wizard Oil 25113 | aura 13 = 36 (126), aura **135** = 36, aura 57 = 1 | +36 healing added |
| Brilliant Mana Oil enchant 2629 → spell 25116 | aura **85** = 15, aura **135** = 30 | new buff code 53 |
| Blessing of Wisdom r6 25290 | aura 24, 40 per 5000 ms | new buff code 13 (raid preset) |
| Mana Spring (totem aura) r4 10494 | effect 35 aura 24, 10 per 2000 ms → `mult 2.5` | new buff code 14 (raid preset) |
| Nightfin Soup 18194 ("Mana Regeneration") | aura 24, 8 per 5000 ms; item 13931 req 35 | new buff code 43 (food group) |
| Mageblood Potion | not in ItemSparse | not added |

### 1.4 Food and drink (leveling downtime)

Forever's "Food" (aura 84 MOD_REGEN) and "Drink" (aura 85 MOD_POWER_REGEN) spells, value per 5 s while sitting (Refreshing
Spring Water 430: 42 per 5 s = Classic's 151 mana over 18 s). The item → spell link (ItemEffect) is not exported; the
Classic link is used with ItemSparse required levels `[VERIFY Q88]`:

| Required level | Food (spell, per 5 s) | Drink (spell, per 5 s) | Items |
|---|---|---|---|
| 1 | 433: 17 | 430: 42 | Tough Jerky, Refreshing Spring Water |
| 5 | 434: 58 | 431: 104 | Haunch of Meat, Ice Cold Milk |
| 15 | 435: 115 | 432: 174 | Mutton Chop, Melon Juice |
| 25 | 1127: 162 | 1133: 249 | Wild Hog Shank, Sweet Nectar |
| 35 | 1129: 232 | 1135: 332 | Cured Ham Steak, Moonberry Juice |
| 45 | 1131: 358 | 1137: 489 | Roasted Quail, Morning Glory Dew |
| 55 | 1131: 358 | 22734: 700 | Conjured Cinnamon Roll, Conjured Crystal Water |

Mobs: `targets.json levels[L]` (`ExpectedStat`): level 20 = 629 health / 17.10 DPS / 861 armor, 40 = 1981 / 32.59, 60 = 4365 / 60.45.

---

## 2. Module structure and import direction

```
src/engine/stats/{types,constants,character,talentEffects,assemble}.ts  healingPower, manaRegen, armor; auras 50/85/134/135/136/175; SPIRIT_REGEN moved here
src/engine/abilities/heal.ts        NEW: healParts, healChances, HEAL_CRIT_BONUS, CHAIN_HEAL_JUMP_FACTOR, PARTY_SIZE, SCRIPTED_HEALS
src/engine/abilities/{types,evaluate,mods}.ts   HealSettings, DEFAULT_HEAL_SETTINGS, heal fields on AbilityResult, partExpected export
src/engine/talents/special/handlers.ts           5 healing handlers (27 total)
src/engine/rotation/{types,analytical,evaluate}.ts   CastLine.healingPerMinute/hps, RotationResult.hps/effectiveHps/mana, manaModel, DamageInput.heal
src/engine/sim/{types,model,engine,run,petModel,constants}.ts   heal events, HoT instances, MP5, hps Summary
src/engine/leveling/index.ts        NEW: REST_TIERS, PULL_SEC, restTier, levelingEstimate (pure; imports only abilities types)
src/state/{charCode,character,derived,insight}.ts   tag 9, bonus keys 20-22, heal settings + selfHeal, LevelingView, Snapshot.hps
src/ui/results/{HealingPanel,LevelingPanel}.tsx, healText.ts (NEW), DamagePanel, ComparePanel; ui/abilities/AbilityCard;
src/ui/character/{BonusStats,effectText}; ui/stats/{StatsPanel,useDerived}; ui/sim/SimPanel; ui/talents/TalentTooltip; App.tsx
data/manual/{rotations,buffs}.json
```

Import direction is unchanged: `stats` <- `combat` <- `abilities` (incl. `heal`) <- `talents/special` <- `rotation` <- `pets` <- `sim`;
`leveling` imports only `abilities` types; `state/derived` calls `levelingEstimate`. The simulator still never computes a
heal: it samples `AbilityResult.parts` with `heal`/`absorb` flags.

## 3. Data contracts (new or changed)

```ts
// src/data/types.ts
EffectKey += "healingPower" | "healingPowerFromStat" | "healingDonePct" | "healCritPct" | "mp5" | "manaRegenWhileCasting";
SpecRotation.solo?: RotationEntry[];     // healer specs: damage entries for the leveling panel
SpecRotation.selfHeal?: string[];        // first learnable is the "self-heal between pulls"
// src/engine/stats/types.ts
BonusStats += { healing; mp5; armor };   // URL bonus indices 20, 21, 22 (append-only)
CharacterStats += { healingPower: Stat; healingDone: SourcedEffect[]; manaRegen: { spirit; mp5; whileCasting } | null; armor: Stat };
// src/engine/abilities/types.ts
interface HealSettings { overhealPct: number; targets: number }   DEFAULT_HEAL_SETTINGS = { overhealPct: 20, targets: 3 }
DamageContext.heal: HealSettings;  DamagePart.heal?: true; DamagePart.absorb?: true
AbilityDraft += { healExtras; manaReturn }
AbilityResult += { heals, healHit, healCrit, healRange, healTick, healTicks, healTargets, absorb, healExtras,
                   expectedHeal, expectedHealPeriodic, effectiveHeal, hpct, manaReturn, dpm, hpm }
// src/engine/rotation/types.ts
CastLine += { healingPerMinute; hps };  RotationResult += { hps; effectiveHps; mana: ManaModel | null }
// src/engine/sim/types.ts
SimInput.heal?: HealSettings;  SimSource += { healing; hps };  SimResult.hps: Summary;  SimLogLine.outcome += "heal" | "healCrit"
// src/state/charCode.ts
TAG.heal = 9;  HealCode { overhealPct; targets; selfHeal };  DEFAULT_HEAL_CODE = { 20, 3, false }
// src/state/character.ts
useCharacter += { heal: {overhealPct, targets}; selfHeal: boolean; setHeal(patch) };  HEAL_LIMITS, clampHeal
// src/state/derived.ts
CharInput += heal?, selfHeal?;  Derived(ok).leveling: LevelingView | null (null with `reference: false`)
```

## 4. Algorithms

### 4.1 Heal parts (`healParts`, per effect in index order)
```
hp = stats.healingPower;  group = clamp(round(targets), 1, 5)
mult = Π (1 + healingDonePct/100) (aura 136; school filter);  critMult = 1 + 0.5 × (1 + Σ healCritPct(school)/100) × mods.mult(15)
chances = { land 100, crit: cantCrit ? 0 : sheetSpellCrit + mods.flat(7), critBonus 0.5 }
effect 10:   avg = (effectValue + spCoef × hp) × mult × mods.mult(0); range from variance (bonus part fixed)
             chainTargets > 1: parts j = 0..min(chain, group)-1 with avg × 0.5^j, count 1
             target 20 / 132: count = group, else 1
             Swiftmend: base = Rejuvenation's periodic heal per tick × its ticks (evaluateAbility("Rejuvenation")), spPart 0, variance 0
aura 8 (effect 6 or 35): ticks = floor(duration / period); tick = (effectValue + spCoef × hp) × mult × mods.mult(22); count = ticks × (group ? group : 1)
aura 69 (ally/self): value = effectValue + spCoef × hp; no crit, no multipliers (op 3 "effect 1" mods via effectValue)
expectedHeal = Σ heal parts count × perHit × (1 + crit × (critMult − 1)) + absorbs + healExtras;  effectiveHeal = expectedHeal × (1 − overheal)
hpm = effectiveHeal / (cost − manaReturn);  dpm = expected / (cost − manaReturn)   (mana costs only; net cost ≥ 1)
```

### 4.2 Handlers (expected values per cast)
Illumination: `crit × v0% × v1% × base cost` (base cost = SpellPower amount + % of base mana) for Holy Light and Flash of Light.
Divine Aegis: `v0% × Σ direct heal parts count × perHit × crit × critMult`. Holy Binding: `v0% × expected direct Flash Heal`.
Bloom: `v0% × Spirit` per Rejuvenation/Regrowth cast. Water Shield: `crit × land × 2% × max mana` per mana-costing spell cast.

### 4.3 Analytical rotation and mana
Unchanged priority model; per cast line `healing/min = n × (expectedHeal − expectedHealPeriodic) + h × expectedHealPeriodic`
with `h = min(n, 60/duration)` on a `dot` entry, else `n`; `hps = healing/min × (1 − overheal) / 60`.
Mana (`manaModel`, only when the rotation spends mana): `spent` = gross mana/s (as before), `returned` = Σ casts × manaReturn / 60,
`casting = MP5/5 + spirit × min(100, whileCasting)/100`, `idle = MP5/5 + spirit`, `net = max(0, spent − returned) − casting`,
`oom = max/net` (null if net ≤ 0), `sustainable = net ≤ 0 ? 1 : idle/(net + idle)`, `dpm = dps/drain`, `hpm = hps/drain`.

### 4.4 Leveling (`levelingEstimate`)
```
ttk = mob.health / dps(owner + pet vs "same");  dr = min(cap, armor / (armor + 400 + 85 × mobLevel));  taken = mobDps × (1 − dr) × ttk
manaPerKill = max(0, (spent − returned − casting) × ttk)  (null without mana);  killsPerBar = max / manaPerKill
self-heal: casts = taken / heal(raw, 1 target); mana = casts × cost; seconds = casts × max(cast, GCD); eat = 0
else eat = taken / (food/5)
drink = (manaPerKill + heal mana) / (drink/5 + idle regen);  downtime = heal seconds + max(eat, drink)
killsPerHour = 3600 / (ttk + downtime + 10)
```
The leveling rotation = the evaluated rotation, or for `role: "healer"` the spec default's `solo` entries (same self-buffs and form).
The leveling evaluation runs with overheal 0 / 1 target. `derive(..., { reference: false })` skips it (insight, weights).

### 4.5 Simulator
`resolve`: damage parts as before (heal/absorb parts skipped in the damage loop and for `landed`); then every direct heal/absorb
part `count` times (`direct()` routes heal parts to `heal()`: crit roll, uniform range; absorbs fixed), the periodic heal part:
`dot` entry → the entry's dot slot (flag `heal`), else `applyHot` = one independent instance per target (`count / healTicks`)
with `HOT_TICK` events; then `healExtras` (as heals) and `manaReturn` (`gain`). Channels: a heal part heals per channel tick.
`requires` is satisfied by an active HoT instance of the required entry (Swiftmend). Mana rate += `mp5PerSec` always.
`heal(raw)`: amount = raw × (1 − overheal), counted per source (`healing`, hits/ticks/crits) and in `FightTotals.healing`.

### 4.6 URL tag 9
`[overhealPct, targets, selfHeal ? 1 : 0]` varints, omitted when `[20, 3, 0]`; decoder: exactly 3 varints, flag ≤ 1, else the payload is invalid.
`characterFromCode` clamps (0–90, 1–5) and reports `ok = false` when it had to clamp.

## 5. UI summary
- **Healing panel** (`data-testid="healing-panel"`, only when an available rotation ability heals): `hps-total` (effective),
  "X before N% overheal", `heal-overheal` number input (0–90, step 5), `heal-targets` select (1–5), `heal-mana` line
  (spent, returned, regen while casting / outside the five-second rule, OOM time, sustainable share and HPS, healing per mana),
  `hps-breakdown` (`hps-row-<slug>`: per minute, HPS, share, HPM) and heal cards.
- **Damage panel**: resource line uses the mana model + DPM for damaging mana rotations; heal-only cards move to the Healing panel;
  healer rotations add "A healing rotation: see the Healing panel."
- **Ability card** new rows (test ids): `-heal`, `-healcrit`, `-healtick`, `-absorb`, `-healing`, `-hpct`, `-dpm`, `-hpm`; hit chance hidden for heals.
- **Leveling panel** (`leveling-panel`, `<details>` `leveling-toggle`): explanation line, `leveling-selfheal` checkbox (only with a learned self-heal), `leveling-table` rows `leveling-{ttk,mana,bar,taken,healing,eat,drink,downtime,kph}`.
- **Stats panel**: `stat-armor`, `stat-healing`, `stat-regen-spirit`, `stat-mp5`, `stat-regen-casting`. **Bonus stats**: `bonus-armor`, `bonus-healing`, `bonus-mp5`.
- **Simulation**: `sim-hps`, `sim-hps-ci` (with "analytical"), HPS column; **Compare**: `compare-hps`, `compare-leveling-{ttk,mana,downtime,kph}`.
- **Talent tooltip**: `impact-next-hps` / `impact-prev-hps`.

---

## 6. Notes for the implementer
- Keep the diffs' order A..G (they are independent file sets, but tests in E/D import code from A–C).
- `data/manual/*.json` are not formatted by Prettier (`.prettierignore` has `data/`); keep their one-line-per-entry style.
- Do **not** regenerate data. Confirm with `python3 tools/pipeline/build_data.py --build 1.60.1.71139 --date 2026-12-02 --out /tmp/x` and `diff -r /tmp/x data/generated/1.60.1.71139` (empty).
- Run e2e only when nothing else serves port 4173 (`reuseExistingServer` would test another build).

## 7. The diffs

Each block is a complete `git apply` patch against `2416e61` (disjoint file sets; apply in the order A..G). Verified with `git apply --check` on a fresh clone of `2416e61`.

### 7.1 Diff A: Data types, stats, regen constants, aura mapper

Files: `src/data/types.ts`, `src/data/manual.test.ts`, `src/engine/stats/*` (incl. `stats.test.ts`), `src/engine/sim/constants.ts`.

````diff
diff --git a/src/data/manual.test.ts b/src/data/manual.test.ts
index 3aa55f4..417c5f5 100644
--- a/src/data/manual.test.ts
+++ b/src/data/manual.test.ts
@@ -7,7 +7,8 @@ const KEYS: EffectKey[] = [
   "attackPowerPct", "rangedAttackPowerPct", "spellPower", "spellPowerFromStat", "crit", "weaponCrit", "spellCrit", "hit",
   "weaponHit", "spellHit", "attackPowerFromStat", "rangedAttackPowerFromStat", "haste", "meleeHaste", "rangedHaste", "spellHaste", "weaponSkill", "weaponDamage",
   "offhandDamagePct", "expertise", "armorPenPct", "spellPen", "damageDonePct", "targetArmor", "targetResist",
-  "targetDamageTakenPct",
+  "targetDamageTakenPct", "healingPower", "healingPowerFromStat", "healingDonePct", "healCritPct", "mp5",
+  "manaRegenWhileCasting",
 ];
 
 describe("manual data", () => {
diff --git a/src/data/types.ts b/src/data/types.ts
index d17f3b7..e2401e5 100644
--- a/src/data/types.ts
+++ b/src/data/types.ts
@@ -232,12 +232,14 @@ export type EffectKey =
   | "haste" | "meleeHaste" | "rangedHaste" | "spellHaste"
   | "weaponSkill" | "weaponDamage" | "offhandDamagePct" | "expertise"
   | "armorPenPct" | "spellPen" | "damageDonePct"
-  | "targetArmor" | "targetResist" | "targetDamageTakenPct";
+  | "targetArmor" | "targetResist" | "targetDamageTakenPct"
+  // Phase 8: healing and mana
+  | "healingPower" | "healingPowerFromStat" | "healingDonePct" | "healCritPct" | "mp5" | "manaRegenWhileCasting";
 export interface StatEffect {
   key: EffectKey;
   value: number;
-  stat?: PrimaryStat | "all"; // stat, statPct, spellPowerFromStat, attackPowerFromStat, rangedAttackPowerFromStat
-  schools?: School[]; // spellPower, spellPen, damageDonePct, target*: absent = all magic schools (all schools for damageDonePct)
+  stat?: PrimaryStat | "all"; // stat, statPct, spellPowerFromStat, attackPowerFromStat, rangedAttackPowerFromStat, healingPowerFromStat
+  schools?: School[]; // spellPower, spellPen, damageDonePct, healCritPct, target*: absent = all magic schools (all schools for damageDonePct)
   slots?: AttackSlot[]; // weaponCrit, weaponHit, weaponSkill, weaponDamage, damageDonePct: absent = every weapon slot
   // (damageDonePct with slots: only weapon attacks from those slots, e.g. Wand Specialization)
 }
@@ -464,6 +466,10 @@ export interface SpecRotation {
   entries: RotationEntry[];
   notes: string[];
   noPetNotes?: string[]; // Phase 7: shown only while no pet (and no Demonic Sacrifice) is chosen
+  /** Phase 8: healer specs (role "healer"): the damage entries used by the leveling panel (the old tier-3 damage rotation). */
+  solo?: RotationEntry[];
+  /** Phase 8: heal spells for "self-heal between pulls" in the leveling panel, first learnable wins. */
+  selfHeal?: string[];
 }
 export interface RotationsFile {
   _source: string;
diff --git a/src/engine/sim/constants.ts b/src/engine/sim/constants.ts
index 2c6579c..794b3c6 100644
--- a/src/engine/sim/constants.ts
+++ b/src/engine/sim/constants.ts
@@ -1,24 +1,7 @@
 // Phase 5 simulator constants. Classic 1.12 values unless stated; none is confirmed in Forever ([VERIFY], Q59-Q66).
-import type { ClassToken } from "@/data/types";
 
-/**
- * src: vmangos Player::OCTRegenMPPerSpirit (Classic 1.12): mana per 2 s regeneration tick = Spirit x perSpirit + flat.
- * Warriors and rogues have no mana. [VERIFY Q59]
- */
-export const SPIRIT_REGEN: Readonly<Record<ClassToken, { perSpirit: number; flat: number }>> = {
-  druid: { perSpirit: 1 / 5, flat: 15 },
-  hunter: { perSpirit: 1 / 5, flat: 15 },
-  mage: { perSpirit: 1 / 4, flat: 12.5 },
-  paladin: { perSpirit: 1 / 5, flat: 15 },
-  priest: { perSpirit: 1 / 4, flat: 12.5 },
-  shaman: { perSpirit: 1 / 5, flat: 17 },
-  warlock: { perSpirit: 1 / 5, flat: 15 },
-  warrior: { perSpirit: 0, flat: 0 },
-  rogue: { perSpirit: 0, flat: 0 },
-};
-export const REGEN_TICK_SEC = 2;
-/** src: Classic "five-second rule": no Spirit regeneration for 5 s after spending mana (aura 134 talents allow a %). [VERIFY Q59] */
-export const FIVE_SECOND_RULE_SEC = 5;
+/** Phase 8: the mana regeneration constants moved to the stat engine (the analytical mana model uses them too). */
+export { FIVE_SECOND_RULE_SEC, REGEN_TICK_SEC, SPIRIT_REGEN } from "@/engine/stats/constants";
 
 export const MAX_RAGE = 100;
 export const MAX_ENERGY = 100;
diff --git a/src/engine/stats/assemble.ts b/src/engine/stats/assemble.ts
index 1e4745d..9751221 100644
--- a/src/engine/stats/assemble.ts
+++ b/src/engine/stats/assemble.ts
@@ -89,4 +89,7 @@ export const EMPTY_BONUS: BonusStats = {
   spellCrit: 0,
   haste: 0,
   weaponSkill: 0,
+  healing: 0,
+  mp5: 0,
+  armor: 0,
 };
diff --git a/src/engine/stats/character.ts b/src/engine/stats/character.ts
index 60ae9f7..cbc096c 100644
--- a/src/engine/stats/character.ts
+++ b/src/engine/stats/character.ts
@@ -1,12 +1,14 @@
 import type { AttackSlot, MagicSchool, PrimaryStat, School, Weapon } from "@/data/types";
 import {
   AP_PER_DPS,
+  ARMOR_PER_AGI,
   CRIT_RATING_PER_PCT,
   HASTE_RATING_PER_PCT,
   HIT_RATING_PER_PCT,
   ITEM_STAT,
   OFFHAND_DAMAGE_MULT,
   SKILL_PER_LEVEL,
+  SPIRIT_REGEN,
 } from "./constants";
 import { UnsupportedLevelError } from "./errors";
 import { baseStatsAt } from "./levels";
@@ -322,6 +324,53 @@ export function computeCharacter(input: CharacterInput): CharacterStats {
     };
   };
 
+  // 8. Phase 8: healing power and mana regeneration
+  const statPctParts = (key: "healingPowerFromStat") =>
+    effects
+      .filter((e) => e.key === key && e.stat !== undefined && e.stat !== "all")
+      .map((e) =>
+        part(
+          `${e.label} (${e.value}% of ${STAT_LABEL[e.stat as PrimaryStat]})`,
+          e.kind,
+          (P(e.stat as PrimaryStat) * e.value) / 100,
+        ),
+      );
+  // Forever items: stat 45 is spell power (damage and healing), 41 healing only, 42 damage only (Captain Rackmore's
+  // Tiller: 6 healing + 2 damage, TBC style); auras: 13 is damage only, 135 healing (Brilliant Wizard Oil has both).
+  const healingPower = makeStat([
+    part("Bonus stats (spell power)", "gear", bonus.spellPower),
+    part("Bonus stats (healing)", "gear", bonus.healing),
+    ...itemStat(input, ITEM_STAT.spellPower),
+    ...itemStat(input, ITEM_STAT.spellHealing),
+    ...effectParts(effects, (e) => e.key === "healingPower"),
+    ...statPctParts("healingPowerFromStat"),
+  ]);
+  const regen = SPIRIT_REGEN[input.classToken];
+  const manaRegen = mana
+    ? {
+        spirit: makeStat([
+          part(
+            `Spirit ${r2(P("spi"))} x ${r2(regen.perSpirit)} + ${regen.flat} per 2 s`,
+            "conversion",
+            (regen.flat + regen.perSpirit * P("spi")) / 2,
+          ),
+        ]),
+        mp5: makeStat([
+          part("Bonus stats", "gear", bonus.mp5),
+          ...itemStat(input, ITEM_STAT.manaRegen),
+          ...effectParts(effects, (e) => e.key === "mp5"),
+        ]),
+        whileCasting: makeStat([
+          part("Base", "base", 0),
+          ...effectParts(effects, (e) => e.key === "manaRegenWhileCasting"),
+        ]),
+      }
+    : null;
+  const armor = makeStat([
+    part(`Agility ${r2(P("agi"))} x ${ARMOR_PER_AGI}`, "conversion", P("agi") * ARMOR_PER_AGI),
+    part("Bonus stats", "gear", bonus.armor),
+  ]);
+
   const spellPen = {} as Record<MagicSchool, Stat>;
   for (const sc of MAGIC_SCHOOLS)
     spellPen[sc] = makeStat([
@@ -366,5 +415,9 @@ export function computeCharacter(input: CharacterInput): CharacterStats {
     },
     damageDone: effects.filter((e) => e.key === "damageDonePct"),
     hasSpellCrit: intPer !== undefined,
+    healingPower,
+    healingDone: effects.filter((e) => e.key === "healingDonePct" || e.key === "healCritPct"),
+    manaRegen,
+    armor,
   };
 }
diff --git a/src/engine/stats/constants.ts b/src/engine/stats/constants.ts
index 8a94773..41cceae 100644
--- a/src/engine/stats/constants.ts
+++ b/src/engine/stats/constants.ts
@@ -1,3 +1,5 @@
+import type { ClassToken } from "@/data/types";
+
 // Phase 3 stat-engine constants. Every value is a Classic 1.12 assumption until confirmed in Forever ([VERIFY], Q3/Q4/Q34).
 
 /** src: Classic 1.12, max weapon skill and defense = 5 x level (CALC_MODEL section 2). [VERIFY] */
@@ -59,8 +61,10 @@ export const ITEM_STAT = {
   hasteRating: 36,
   attackPower: 38,
   rangedAttackPower: 39,
+  spellHealing: 41, // Phase 8: "+X healing" (Forever pairs it with a smaller spell damage 42, TBC style)
   spellDamage: 42,
-  spellPower: 45,
+  manaRegen: 43, // Phase 8: mana per 5 seconds
+  spellPower: 45, // damage and healing
 } as const;
 
 /** Weapon proficiency skill lines -> Item.SubclassID (same table as the pipeline). */
@@ -81,6 +85,27 @@ export const WEAPON_SKILL_LINE_SUBCLASSES: Readonly<Record<number, readonly numb
   226: [18],
   228: [19],
 };
+/**
+ * src: vmangos Player::OCTRegenMPPerSpirit (Classic 1.12): mana per 2 s regeneration tick = Spirit x perSpirit + flat,
+ * outside the five-second rule. Warriors and rogues have no mana. Phase 8 moved it here from the simulator. [VERIFY Q59]
+ */
+export const SPIRIT_REGEN: Readonly<Record<ClassToken, { perSpirit: number; flat: number }>> = {
+  druid: { perSpirit: 1 / 5, flat: 15 },
+  hunter: { perSpirit: 1 / 5, flat: 15 },
+  mage: { perSpirit: 1 / 4, flat: 12.5 },
+  paladin: { perSpirit: 1 / 5, flat: 15 },
+  priest: { perSpirit: 1 / 4, flat: 12.5 },
+  shaman: { perSpirit: 1 / 5, flat: 17 },
+  warlock: { perSpirit: 1 / 5, flat: 15 },
+  warrior: { perSpirit: 0, flat: 0 },
+  rogue: { perSpirit: 0, flat: 0 },
+};
+export const REGEN_TICK_SEC = 2;
+/** src: Classic "five-second rule": no Spirit regeneration for 5 s after spending mana (aura 134 talents allow a %). [VERIFY Q59] */
+export const FIVE_SECOND_RULE_SEC = 5;
+/** src: Classic 1.12: armor from Agility = 2 per point (character sheet). [VERIFY] Phase 8 leveling (damage taken). */
+export const ARMOR_PER_AGI = 2;
+
 /** InventoryType 22 = INVTYPE_WEAPONOFFHAND; a requirement with this bit only matches the off-hand slot. */
 export const INVTYPE_OFFHAND_BIT = 1 << 22;
 export const ITEM_CLASS_WEAPON = 2;
diff --git a/src/engine/stats/stats.test.ts b/src/engine/stats/stats.test.ts
index 525bc30..64256bb 100644
--- a/src/engine/stats/stats.test.ts
+++ b/src/engine/stats/stats.test.ts
@@ -227,12 +227,20 @@ describe("talent conditions", () => {
 });
 
 describe("generic mapper over every talent (max rank, Arcanite Reaper + Rhok'delar)", () => {
+  // Phase 8: aura 134 (Meditation ...), 175 (Natural Instinct, Spiritual Guidance) and 50 (Holy Power) are mapped
   const APPLIED: Record<string, string[]> = {
     warrior: ["Cruelty"],
-    paladin: ["Divine Intellect", "Precision", "Conviction", "Champion of the Light"],
-    hunter: ["Lethal Attacks", "Careful Aim", "Surefooted", "Lightning Reflexes"],
+    paladin: [
+      "Reverence",
+      "Holy Power",
+      "Divine Intellect",
+      "Precision",
+      "Conviction",
+      "Champion of the Light",
+    ],
+    hunter: ["Bestial Discipline", "Lethal Attacks", "Careful Aim", "Surefooted", "Lightning Reflexes"],
     rogue: ["Malice", "Precision", "Weapon Expertise", "Serrated Blades"],
-    priest: ["Mental Strength", "Spiritual Guidance"],
+    priest: ["Mental Strength", "Meditation", "Spiritual Guidance"],
     shaman: [
       "Thundering Strikes",
       "Ancestral Knowledge",
@@ -240,10 +248,18 @@ describe("generic mapper over every talent (max rank, Arcanite Reaper + Rhok'del
       "Toughness",
       "Mental Quickness",
       "Tidal Focus",
+      "Mindfulness",
     ],
-    mage: ["Arcane Subtlety", "Arcane Mind", "Arcane Instability", "Precision"],
+    mage: ["Arcane Subtlety", "Arcane Meditation", "Arcane Mind", "Arcane Instability", "Precision"],
     warlock: ["Suppression", "Demonic Embrace"],
-    druid: ["Nature's Majesty", "Nature's Reach", "Heart of the Wild", "Living Spirit"],
+    druid: [
+      "Nature's Majesty",
+      "Nature's Reach",
+      "Natural Instinct",
+      "Heart of the Wild",
+      "Reflection",
+      "Living Spirit",
+    ],
   };
   for (const [token, names] of Object.entries(APPLIED)) {
     it(token, () => {
diff --git a/src/engine/stats/talentEffects.ts b/src/engine/stats/talentEffects.ts
index c2aa197..1afd535 100644
--- a/src/engine/stats/talentEffects.ts
+++ b/src/engine/stats/talentEffects.ts
@@ -12,23 +12,29 @@ export const AURA = {
   MOD_DAMAGE_DONE: 13,
   MOD_STAT: 29,
   MOD_SKILL: 30,
+  MOD_CRITICAL_HEALING_AMOUNT: 50, // Phase 8: Holy Power "+50% critical strike healing bonus", misc[0] school mask [VERIFY]
   MOD_WEAPON_CRIT_PERCENT: 52,
   MOD_HIT_CHANCE: 54,
   MOD_SPELL_HIT_CHANCE: 55,
   MOD_SPELL_CRIT_CHANCE: 57,
   MOD_CASTING_SPEED_NOT_STACK: 65,
   MOD_DAMAGE_PERCENT_DONE: 79,
+  MOD_POWER_REGEN: 85, // Phase 8: misc[0] power type (0 mana): mana per 5 s (Drink, Mageblood "Mana Regeneration")
   MOD_ATTACK_POWER: 99,
   ADD_FLAT_MODIFIER: 107,
   ADD_PCT_MODIFIER: 108,
   MOD_OFFHAND_DAMAGE_PCT: 122,
   MOD_TARGET_RESISTANCE: 123,
   MOD_RANGED_ATTACK_POWER: 124,
+  MOD_MANA_REGEN_INTERRUPT: 134, // Phase 8: Meditation/Reverence/Mindfulness/Reflection "% of mana regeneration while casting"
+  MOD_HEALING_DONE: 135, // Phase 8: bonus healing (Brilliant Wizard Oil effect 1)
+  MOD_HEALING_DONE_PERCENT: 136, // Phase 8: Power Infusion "+20% healing done" [VERIFY]
   MOD_TOTAL_STAT_PERCENTAGE: 137,
   MOD_RANGED_HASTE: 140, // Phase 5: Rapid Fire "+40% ranged attack speed" [VERIFY]
   MOD_ATTACK_POWER_PCT: 166,
   MOD_RANGED_ATTACK_POWER_PCT: 167,
   MOD_SPELL_DAMAGE_OF_STAT_PERCENT: 174,
+  MOD_SPELL_HEALING_OF_STAT_PERCENT: 175, // Phase 8: Spiritual Guidance "healing by up to 25% of your total Spirit"
   MOD_EXPERTISE: 240,
   MOD_ARMOR_PENETRATION_PCT: 280, // Serrated Blades "ignore X% armor" [VERIFY]
   MOD_CRIT_PCT: 290,
@@ -42,8 +48,8 @@ export const AURA = {
 const SPECIAL_AURAS = new Set([4, 42, 231, 226, 332, 109, 36]);
 /** Auras that are not DPS stats (defense, health, armor, regen, threat, immunities, ...). */
 const IGNORED_AURAS = new Set([
-  5, 8, 10, 12, 17, 22, 26, 27, 31, 33, 34, 39, 43, 47, 49, 51, 61, 69, 77, 85, 87, 110, 118, 133, 134, 136,
-  142, 154, 172, 175, 178, 185, 186, 232, 268, 271, 466,
+  5, 8, 10, 12, 17, 22, 26, 27, 31, 33, 34, 39, 43, 47, 49, 51, 61, 69, 77, 87, 110, 118, 133, 142, 154, 172,
+  178, 185, 186, 232, 268, 271, 466,
 ]);
 const WEAPON_SKILL_LINES = new Set(Object.keys(WEAPON_SKILL_LINE_SUBCLASSES).map(Number));
 /** Phase 6: talents active only without a pet. Lone Wolf (415370): "while you do not have an active pet". */
@@ -188,6 +194,29 @@ export function mapAura(e: TalentEffect, v: number): Mapped {
     case AURA.ADD_FLAT_MODIFIER:
     case AURA.ADD_PCT_MODIFIER:
       return { kind: "spellMod" };
+    // Phase 8: healing and mana
+    case AURA.MOD_HEALING_DONE:
+      return { kind: "stat", perSlot: false, effects: [{ key: "healingPower", value: v }] };
+    case AURA.MOD_SPELL_HEALING_OF_STAT_PERCENT:
+      return {
+        kind: "stat",
+        perSlot: false,
+        effects: [{ key: "healingPowerFromStat", stat: statOfIndex(m0), value: v }],
+      };
+    case AURA.MOD_HEALING_DONE_PERCENT:
+      return { kind: "stat", perSlot: false, effects: [{ key: "healingDonePct", value: v }] };
+    case AURA.MOD_CRITICAL_HEALING_AMOUNT:
+      return {
+        kind: "stat",
+        perSlot: false,
+        effects: [{ key: "healCritPct", schools: m0 > 0 ? schoolsOfMask(m0) : undefined, value: v }],
+      };
+    case AURA.MOD_MANA_REGEN_INTERRUPT:
+      return { kind: "stat", perSlot: false, effects: [{ key: "manaRegenWhileCasting", value: v }] };
+    case AURA.MOD_POWER_REGEN:
+      return m0 === 0
+        ? { kind: "stat", perSlot: false, effects: [{ key: "mp5", value: v }] }
+        : { kind: "ignored" };
     default:
       if (SPECIAL_AURAS.has(e.aura)) return { kind: "special" };
       if (IGNORED_AURAS.has(e.aura)) return { kind: "ignored" };
diff --git a/src/engine/stats/types.ts b/src/engine/stats/types.ts
index 789c080..4457398 100644
--- a/src/engine/stats/types.ts
+++ b/src/engine/stats/types.ts
@@ -47,6 +47,9 @@ export interface BonusStats {
   spellCrit: number;
   haste: number; // melee, ranged and spell
   weaponSkill: number; // every weapon slot
+  healing: number; // Phase 8: bonus healing ("+X healing" gear, item stat 41)
+  mp5: number; // Phase 8: mana per 5 seconds (item stat 43)
+  armor: number; // Phase 8: armor from gear (leveling damage taken)
 }
 
 export interface SourcedEffect extends StatEffect {
@@ -96,6 +99,16 @@ export interface CharacterStats {
   weapons: Record<AttackSlot, WeaponDamage | null>;
   damageDone: SourcedEffect[]; // recorded aura-79 modifiers, applied in Phase 4
   hasSpellCrit: boolean; // class has an Int -> spell crit ratio
+  /** Phase 8: bonus healing = spell power (gear, all schools) + healing gear + aura 135/175 effects. */
+  healingPower: Stat;
+  healingDone: SourcedEffect[]; // aura 136 (healingDonePct) and aura 50 (healCritPct) modifiers
+  /** Phase 8: mana regeneration (null for rage/energy classes). */
+  manaRegen: {
+    spirit: Stat; // mana per second from Spirit outside the five-second rule
+    mp5: Stat; // mana per 5 seconds, always (gear, buffs)
+    whileCasting: Stat; // % of the Spirit regeneration that continues inside the five-second rule (aura 134)
+  } | null;
+  armor: Stat; // Phase 8: 2 x Agility + gear armor [VERIFY]
 }
 
 export interface TargetInput {
````

### 7.2 Diff B: Heal evaluator and healing handlers

Files: `src/engine/abilities/*` (new `heal.ts`, `heal.test.ts`), `src/engine/pets/evaluate.ts`, `src/engine/talents/special/*`.

````diff
diff --git a/src/engine/abilities/evaluate.ts b/src/engine/abilities/evaluate.ts
index ddc0b99..474894b 100644
--- a/src/engine/abilities/evaluate.ts
+++ b/src/engine/abilities/evaluate.ts
@@ -20,6 +20,7 @@ import {
   type AttackKind,
   type RollChances,
 } from "@/engine/combat";
+import { SCRIPTED_HEALS, healParts } from "./heal";
 import { OP, collectMods, type ModTotals } from "./mods";
 import { learn } from "./spellbook";
 import type {
@@ -468,7 +469,7 @@ function partsOf(
   return parts;
 }
 
-const partExpected = (p: DamagePart) =>
+export const partExpected = (p: DamagePart) =>
   p.count * p.perHit * expectedFactor(p.chances, (p.critMultiplier - 1) / p.chances.critBonus);
 
 /** Evaluates a rotation entry's ability (or a proc spell when `procSpell` is given) against the context's target. */
@@ -485,6 +486,12 @@ export function evaluateAbility(
     if ("reason" in l) return { key, available: false, reason: l.reason };
     spell = l.spell;
   }
+  if (SCRIPTED_HEALS.has(key))
+    return {
+      key,
+      available: false,
+      reason: "server-scripted heal: its amount is not in the client data (L37)",
+    };
   const kind = kindOf(spell);
   const script = SCRIPTS[key];
   const slot: AttackSlot | null =
@@ -555,6 +562,23 @@ export function evaluateAbility(
     if (typeof p === "string") return { key, available: false, reason: p };
     parts.push(...p);
   }
+  // Phase 8: heal, periodic heal and absorb parts (section 4.1)
+  parts.push(
+    ...healParts({
+      ctx,
+      spell,
+      key,
+      mods,
+      durationMs,
+      lines,
+      effectValue,
+      swiftmendBase: () => {
+        const rej = evaluateAbility({ ability: "Rejuvenation", kind: "dot" }, ctx);
+        const p = rej.available ? rej.parts.find((x) => x.heal && x.kind === "periodic") : undefined;
+        return p ? p.perHit * (rej.available ? rej.healTicks : 0) : null;
+      },
+    }),
+  );
   // combo points are awarded on a landed hit; an ability without damage (Slice and Dice) always "lands"
   const land = parts[0]?.chances.land ?? 100;
   comboPoints *= land / 100;
@@ -568,6 +592,8 @@ export function evaluateAbility(
     finisher: entry.kind === "finisher",
     parts,
     extras: [],
+    healExtras: [],
+    manaReturn: [],
     comboPoints,
     cpRefund: 0,
     sources: lines,
@@ -575,8 +601,28 @@ export function evaluateAbility(
   };
   for (const hook of ctx.abilityHooks) hook(draft, ctx);
 
-  const direct = draft.parts.filter((p) => p.kind === "direct");
-  const periodic = draft.parts.filter((p) => p.kind === "periodic");
+  const damage = draft.parts.filter((p) => !p.heal && !p.absorb);
+  const direct = damage.filter((p) => p.kind === "direct");
+  const periodic = damage.filter((p) => p.kind === "periodic");
+  const heal = draft.parts.filter((p) => p.heal);
+  const healDirect = heal.filter((p) => p.kind === "direct");
+  const healPeriodic = heal.find((p) => p.kind === "periodic");
+  const absorb = draft.parts.filter((p) => p.absorb).reduce((s, p) => s + p.perHit * p.count, 0);
+  const healExtra = draft.healExtras.reduce((s, x) => s + x.value, 0);
+  const expectedHealPeriodic = heal
+    .filter((p) => p.kind === "periodic")
+    .reduce((s, p) => s + partExpected(p), 0);
+  const expectedHeal = heal.reduce((s, p) => s + partExpected(p), 0) + absorb + healExtra;
+  const effectiveHeal = expectedHeal * (1 - Math.min(100, Math.max(0, ctx.heal.overhealPct)) / 100);
+  const manaReturn = draft.manaReturn.reduce((s, x) => s + x.value, 0);
+  const netMana = power === "mana" && cost > 0 ? Math.max(1, cost - manaReturn) : 0;
+  const healTargets = Math.max(
+    healDirect.reduce((s, p) => s + p.count, 0),
+    healPeriodic && periodicTicks(spell, durationMs) > 0
+      ? healPeriodic.count / periodicTicks(spell, durationMs)
+      : 0,
+    draft.parts.some((p) => p.absorb) ? 1 : 0,
+  );
   const expectedDirect = direct.reduce((a, p) => a + partExpected(p), 0);
   const expectedPeriodic = periodic.reduce((a, p) => a + partExpected(p), 0);
   const extra = draft.extras.reduce((a, x) => a + x.value, 0);
@@ -625,12 +671,34 @@ export function evaluateAbility(
     parts: draft.parts,
     expected,
     dpct: expected / execute,
+    heals: heal.length > 0 || absorb > 0,
+    healHit: healDirect[0]?.perHit ?? 0,
+    healCrit: (healDirect[0]?.perHit ?? 0) * (healDirect[0]?.critMultiplier ?? 1),
+    healRange: healDirect[0]?.range ?? null,
+    healTick: healPeriodic?.perHit ?? 0,
+    healTicks: healPeriodic ? periodicTicks(spell, durationMs) : 0,
+    healTargets,
+    absorb,
+    healExtras: draft.healExtras,
+    expectedHeal,
+    expectedHealPeriodic,
+    effectiveHeal,
+    hpct: effectiveHeal / execute,
+    manaReturn,
+    dpm: netMana > 0 ? expected / netMana : null,
+    hpm: netMana > 0 && expectedHeal > 0 ? effectiveHeal / netMana : null,
     sources: uniq,
     notes: draft.notes,
   };
   return result;
 }
 
+/** Ticks of the spell's periodic heal over `durationMs` (0 without one). */
+function periodicTicks(spell: Spell, durationMs: number): number {
+  const e = spell.effects.find((x) => x.aura === 8 && (x.periodMs ?? 0) > 0);
+  return e ? Math.floor(durationMs / e.periodMs! + 1e-9) : 0;
+}
+
 function dedupe(lines: SourceLine[]): SourceLine[] {
   const seen = new Set<string>();
   return lines.filter((l) => {
diff --git a/src/engine/abilities/heal.test.ts b/src/engine/abilities/heal.test.ts
new file mode 100644
index 0000000..eac8d52
--- /dev/null
+++ b/src/engine/abilities/heal.test.ts
@@ -0,0 +1,158 @@
+import { describe, expect, it } from "vitest";
+import type { ClassToken, RotationEntry } from "@/data/types";
+import { runDamage } from "@/testkit/damage";
+import { treeFor } from "@/testkit/talents";
+import { HEAL_CRIT_BONUS } from "./heal";
+
+// Phase 8 goldens (section 8.1): re-derived by the independent Python script in the plan from talents/spells JSON.
+const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);
+const E = (ability: string): RotationEntry => ({ ability, kind: "filler" });
+const maxSpec = (t: ClassToken, spec: number) => {
+  const o: Record<string, number> = {};
+  for (const n of treeFor(t).nodes.values()) if (n.specIndex === spec) o[n.talent.name] = n.talent.maxRank;
+  return o;
+};
+const heals = (classToken: ClassToken, race: string, rotation: string, names: string[]) =>
+  runDamage({ classToken, race, rotation, entries: names.map(E), bonus: { healing: 300 } });
+
+describe("heal goldens: no talents, 300 bonus healing, level 60 (hit = base + coefficient x 300)", () => {
+  it("H1-H5 priest: Greater Heal, Flash Heal, Prayer of Healing (3 targets), Renew, Power Word: Shield", () => {
+    const d = heals("priest", "HUMAN", "priest-holy", [
+      "Greater Heal",
+      "Flash Heal",
+      "Prayer of Healing",
+      "Renew",
+      "Power Word: Shield",
+    ]);
+    expect(d.stats.healingPower.value).toBe(300);
+    const crit = d.stats.crit.spell.value / 100;
+    const gh = d.ability("Greater Heal");
+    near(gh.healHit, 2217.1);
+    near(gh.healCrit, 2217.1 * (1 + HEAL_CRIT_BONUS));
+    near(gh.expectedHeal, 2217.1 * (1 + crit * 0.5));
+    expect(gh.hitChance).toBe(100);
+    near(d.ability("Flash Heal").healHit, 970.5);
+    const poh = d.ability("Prayer of Healing");
+    near(poh.healHit, 734.8);
+    expect(poh.healTargets).toBe(3);
+    near(poh.expectedHeal, 3 * 734.8 * (1 + crit * 0.5));
+    const renew = d.ability("Renew");
+    near(renew.healTick, 226);
+    expect(renew.healTicks).toBe(5);
+    near(renew.expectedHeal, 5 * 226 * (1 + crit * 0.5)); // HoT ticks crit like DoT ticks [VERIFY Q84]
+    const pws = d.ability("Power Word: Shield");
+    near(pws.absorb, 958);
+    near(pws.expectedHeal, 958); // absorbs never crit
+    near(pws.hpm!, (958 * 0.8) / 500); // 20% overheal (default)
+  });
+  it("H6-H7 paladin: Holy Light, Flash of Light", () => {
+    const d = heals("paladin", "HUMAN", "paladin-holy", ["Holy Light", "Flash of Light"]);
+    near(d.ability("Holy Light").healHit, 1794.2);
+    near(d.ability("Flash of Light").healHit, 436.9);
+  });
+  it("H8-H10 shaman: Healing Wave, Lesser Healing Wave, Chain Heal (3 targets, each jump x0.5)", () => {
+    const d = heals("shaman", "ORC", "shaman-restoration", [
+      "Healing Wave",
+      "Lesser Healing Wave",
+      "Chain Heal",
+    ]);
+    near(d.ability("Healing Wave").healHit, 1872.1);
+    near(d.ability("Lesser Healing Wave").healHit, 948.7);
+    const ch = d.ability("Chain Heal");
+    near(ch.healHit, 720.7);
+    expect(ch.healTargets).toBe(3);
+    near(ch.expectedHeal, 1261.225 * (1 + (d.stats.crit.spell.value / 100) * 0.5));
+  });
+  it("H11-H14 druid: Healing Touch, Rejuvenation, Regrowth (direct + HoT), Tranquility (party channel)", () => {
+    const d = heals("druid", "TAUREN", "druid-restoration", [
+      "Healing Touch",
+      "Rejuvenation",
+      "Regrowth",
+      "Tranquility",
+    ]);
+    near(d.ability("Healing Touch").healHit, 2632);
+    const rej = d.ability("Rejuvenation");
+    near(rej.healTick, 254);
+    expect(rej.healTicks).toBe(4);
+    const rg = d.ability("Regrowth");
+    near(rg.healHit, 1106.8);
+    near(rg.healTick, 163.3);
+    expect(rg.healTicks).toBe(7);
+    const tq = d.ability("Tranquility");
+    near(tq.healTick, 305.1);
+    expect([tq.healTicks, tq.healTargets, tq.channelTime]).toEqual([5, 3, 10]);
+  });
+  it("the injured-target setting changes group heals only; scripted heals are unavailable", () => {
+    const d = runDamage({
+      classToken: "priest",
+      race: "HUMAN",
+      rotation: "priest-holy",
+      entries: [E("Prayer of Healing"), E("Greater Heal")],
+      bonus: { healing: 300 },
+      heal: { overhealPct: 0, targets: 5 },
+    });
+    expect(d.ability("Prayer of Healing").healTargets).toBe(5);
+    expect(d.ability("Greater Heal").healTargets).toBe(1);
+    expect(d.ability("Greater Heal").effectiveHeal).toBe(d.ability("Greater Heal").expectedHeal);
+    const p = runDamage({
+      classToken: "paladin",
+      race: "HUMAN",
+      talents: maxSpec("paladin", 0),
+      entries: [E("Holy Shock")],
+    });
+    const hs = p.result.abilities[0]!;
+    expect(hs.available ? "" : hs.reason).toMatch(/server-scripted heal/);
+  });
+});
+
+describe("talented heal goldens (every talent of the spec at max rank, 300 bonus healing)", () => {
+  const run = (t: ClassToken, spec: number, race: string, id: string) =>
+    runDamage({ classToken: t, race, talents: maxSpec(t, spec), rotation: id, bonus: { healing: 300 } });
+  it("T1-T2 Holy priest: Spiritual Guidance (aura 175), Spiritual Healing, Holy Specialization, Improved Renew", () => {
+    const d = run("priest", 1, "HUMAN", "priest-holy");
+    near(d.stats.healingPower.value, 334.375); // 300 + 25% of 137.5 Spirit
+    const gh = d.ability("Greater Heal");
+    near(gh.healHit, 2471.2153125);
+    near(gh.critChance, d.stats.crit.spell.value + 5);
+    near(gh.cost, 603.5);
+    near(gh.castTime, 2.5);
+    near(d.ability("Renew").healTick, 294.586875);
+  });
+  it("T3-T4 Holy paladin: Healing Light, Holy Power (aura 50 crit bonus), Illumination mana", () => {
+    const d = run("paladin", 0, "HUMAN", "paladin-holy");
+    const hl = d.ability("Holy Light");
+    near(hl.healHit, 2009.504);
+    near(hl.healCrit, 3516.632);
+    near(hl.manaReturn, (hl.critChance / 100) * 1 * 0.5 * 660);
+  });
+  it("T5 Restoration shaman: Healing Way, Purification, Water Shield mana", () => {
+    const d = run("shaman", 2, "ORC", "shaman-restoration");
+    const hw = d.ability("Healing Wave");
+    near(hw.healHit, 2574.1375);
+    near(hw.manaReturn, (hw.critChance / 100) * 0.02 * d.stats.mana!.value);
+  });
+  it("T6 Restoration druid: Gift of Nature, Improved Rejuvenation, Swiftmend, Bloom", () => {
+    const d = run("druid", 2, "TAUREN", "druid-restoration");
+    const rej = d.ability("Rejuvenation");
+    near(rej.healTick, 321.31);
+    expect(rej.healExtras).toEqual([{ label: "Bloom 1/1", value: d.stats.primary.spi.value }]);
+    near(d.ability("Swiftmend").healHit, 1413.764);
+  });
+});
+
+describe("rotation editor catalog offers heals", () => {
+  it("Flash of Light, Prayer of Healing, Chain Heal, Regrowth with a suggested kind", async () => {
+    const { abilityCatalog } = await import("@/engine/rotation");
+    const { rotations, spellFile } = await import("@/testkit/damage");
+    const kind = (t: ClassToken, name: string) => {
+      const tree = treeFor(t);
+      const talents = [...tree.nodes.values()].map((n) => n.talent);
+      return abilityCatalog(spellFile(t), talents, rotations, t).find((a) => a.name === name)?.entry.kind;
+    };
+    expect(kind("paladin", "Flash of Light")).toBe("filler");
+    expect(kind("priest", "Prayer of Healing")).toBe("filler");
+    expect(kind("shaman", "Chain Heal")).toBe("filler");
+    expect(kind("druid", "Regrowth")).toBe("filler");
+    expect(kind("mage", "Ice Barrier")).toBe("cooldown"); // an absorb on yourself
+  });
+});
diff --git a/src/engine/abilities/heal.ts b/src/engine/abilities/heal.ts
new file mode 100644
index 0000000..71ad926
--- /dev/null
+++ b/src/engine/abilities/heal.ts
@@ -0,0 +1,216 @@
+import type { Spell, SpellEffect } from "@/data/types";
+import { ATTR2_CANT_CRIT, schoolsOf, type RollChances } from "@/engine/combat";
+import { OP, type ModTotals } from "./mods";
+import type { DamageContext, DamagePart, SourceLine } from "./types";
+
+/** Phase 8 healing constants. Classic 1.12 values unless stated; none is confirmed in Forever ([VERIFY], Q84-Q90). */
+
+/** SpellEffect.Effect 10 HEAL, 35 APPLY_AREA_AURA_PARTY (Tranquility, Healing Stream). EffectAura 8 PERIODIC_HEAL, 69 SCHOOL_ABSORB. */
+export const HEAL_EFFECT = 10;
+export const AREA_AURA_PARTY = 35;
+export const AURA_PERIODIC_HEAL = 8;
+export const AURA_SCHOOL_ABSORB = 69;
+const APPLY_AURA = 6;
+/**
+ * ImplicitTarget values of group heals in the class data: 20 caster's party in an area (Holy Nova), 132 target ally's
+ * party (Prayer of Healing, Wild Growth: [132, 31]). Effect 35 (party aura) is a group heal as well.
+ */
+const GROUP_TARGETS = new Set([20, 132]);
+/** A party: the most targets a group heal reaches. */
+export const PARTY_SIZE = 5;
+/** src: Classic 1.12: heals crit for 150% (bonus 0.5), like damage spells; periodic heal ticks crit like DoT ticks. [VERIFY Q84] */
+export const HEAL_CRIT_BONUS = 0.5;
+/** src: Chain Heal tooltip (Forever): "Each jump is 50% as effective as the previous target." */
+export const CHAIN_HEAL_JUMP_FACTOR = 0.5;
+/** Server-scripted heals whose amount is not in the class data (DUMMY effects; the heal spells are not exported, L37). */
+export const SCRIPTED_HEALS: ReadonlySet<string> = new Set([
+  "Holy Shock",
+  "Penance",
+  "Prayer of Mending",
+  "Lay on Hands",
+  "Light's Vigil",
+  "Earth Shield",
+  "Lifebloom",
+]);
+
+/** Heal parts of a spell's effects: does the spell heal or absorb? */
+export function healsOf(spell: Spell): boolean {
+  return spell.effects.some(
+    (e) =>
+      e.effect === HEAL_EFFECT ||
+      ((e.effect === APPLY_AURA || e.effect === AREA_AURA_PARTY) && e.aura === AURA_PERIODIC_HEAL) ||
+      (e.effect === APPLY_AURA && e.aura === AURA_SCHOOL_ABSORB && allyTarget(e)),
+  );
+}
+/** Self, ally or party targets (not an enemy: Holy Nova's damage effect, mage wards are self). */
+function allyTarget(e: SpellEffect): boolean {
+  const t = e.targets?.[0] ?? 1;
+  return t !== 6 && t !== 25 && t !== 22 && t !== 87;
+}
+function isGroup(e: SpellEffect): boolean {
+  return e.effect === AREA_AURA_PARTY || GROUP_TARGETS.has(e.targets?.[0] ?? 0);
+}
+
+/** Heals never miss; crit = character-sheet spell crit + spell mods (no target suppression). */
+export function healChances(ctx: DamageContext, spell: Spell, mods: ModTotals): RollChances {
+  const cantCrit = ((spell.attributes[2] ?? 0) & ATTR2_CANT_CRIT) !== 0;
+  return {
+    land: 100,
+    crit: cantCrit ? 0 : Math.max(0, ctx.stats.crit.spell.value + mods.flat(OP.CRIT_CHANCE)),
+    critBonus: HEAL_CRIT_BONUS,
+  };
+}
+
+const r1 = (n: number) => Math.round(n * 10) / 10;
+
+/** Healing done % (aura 136, Power Infusion) and the crit healing bonus of the spell's schools (aura 50, Holy Power). */
+function healModifiers(
+  ctx: DamageContext,
+  spell: Spell,
+  mods: ModTotals,
+  lines: SourceLine[],
+): { mult: number; critMult: number } {
+  const schools = schoolsOf(spell.school);
+  let mult = 1;
+  let critPct = 0;
+  for (const e of ctx.stats.healingDone) {
+    if (e.schools && !e.schools.some((s) => schools.includes(s))) continue;
+    if (e.key === "healingDonePct") {
+      mult *= 1 + e.value / 100;
+      lines.push({ label: e.label, kind: e.kind, text: `+${e.value}% healing` });
+    } else if (e.key === "healCritPct") {
+      critPct += e.value;
+      lines.push({ label: e.label, kind: e.kind, text: `+${e.value}% critical healing bonus` });
+    }
+  }
+  return { mult, critMult: 1 + HEAL_CRIT_BONUS * (1 + critPct / 100) * mods.mult(OP.CRIT_DAMAGE) };
+}
+
+export interface HealArgs {
+  ctx: DamageContext;
+  spell: Spell;
+  key: string;
+  mods: ModTotals;
+  durationMs: number;
+  lines: SourceLine[];
+  effectValue(spell: Spell, e: SpellEffect, level: number, mods: ModTotals | null): number;
+  /** Swiftmend: the periodic heal of one Rejuvenation on one target (non-crit), or null. */
+  swiftmendBase?(): number | null;
+}
+
+/**
+ * Heal parts of one spell (section 4.1): effect 10 direct heals (chain heals: one part per jump, each jump x0.5), aura 8
+ * periodic heals (ticks x targets), aura 69 absorbs on an ally. Group heals reach min(targets, 5) targets. Bonus
+ * healing x EffectBonusCoefficient is added per heal or tick; spell mods 0 (direct) and 22 (periodic) and aura 136 multiply.
+ */
+export function healParts(a: HealArgs): DamagePart[] {
+  const { ctx, spell, mods, lines } = a;
+  const hp = ctx.stats.healingPower.value;
+  const chances = healChances(ctx, spell, mods);
+  const { mult, critMult } = healModifiers(ctx, spell, mods, lines);
+  const group = Math.max(1, Math.min(PARTY_SIZE, Math.round(ctx.heal.targets)));
+  const parts: DamagePart[] = [];
+  let spLine = false;
+  const sp = (e: SpellEffect, perTick: boolean) => {
+    const v = e.spCoef ? e.spCoef * hp : 0;
+    if (v && !spLine) {
+      lines.push({
+        label: "Bonus healing",
+        kind: "gear",
+        text: `${r1(hp)} x ${e.spCoef}${perTick ? " per tick" : ""}`,
+      });
+      spLine = true;
+    }
+    return v;
+  };
+  const effects = [...spell.effects].sort((x, y) => x.index - y.index);
+  for (const e of effects) {
+    if (e.effect === HEAL_EFFECT) {
+      let base = a.effectValue(spell, e, ctx.level, mods);
+      let spPart = sp(e, false);
+      let variance = e.variance ?? 0;
+      if (a.key === "Swiftmend") {
+        const rej = a.swiftmendBase?.() ?? null;
+        if (rej === null) continue;
+        base = rej;
+        spPart = 0; // the Rejuvenation total already includes its bonus healing
+        variance = 0;
+        lines.push({
+          label: "Swiftmend",
+          kind: "rule",
+          text: "heals the full Rejuvenation (12 s) [VERIFY Q86]",
+        });
+      }
+      const k = mult * mods.mult(OP.DAMAGE);
+      const avg = (base + spPart) * k;
+      const range: [number, number] = [
+        (base * (1 - variance / 2) + spPart) * k,
+        (base * (1 + variance / 2) + spPart) * k,
+      ];
+      const chain = e.chainTargets ?? 0;
+      if (chain > 1) {
+        const n = Math.min(chain, group);
+        for (let j = 0; j < n; j++) {
+          const f = CHAIN_HEAL_JUMP_FACTOR ** j;
+          parts.push({
+            label: j === 0 ? spell.name : `${spell.name} (jump ${j})`,
+            kind: "direct",
+            perHit: avg * f,
+            count: 1,
+            chances,
+            critMultiplier: critMult,
+            range: [range[0] * f, range[1] * f],
+            heal: true,
+          });
+        }
+        if (n > 1)
+          lines.push({
+            label: spell.name,
+            kind: "rule",
+            text: `${n} targets, each jump x${CHAIN_HEAL_JUMP_FACTOR}`,
+          });
+      } else {
+        const n = isGroup(e) ? group : 1;
+        if (n > 1) lines.push({ label: spell.name, kind: "rule", text: `${n} injured targets` });
+        parts.push({
+          label: spell.name,
+          kind: "direct",
+          perHit: avg,
+          count: n,
+          chances,
+          critMultiplier: critMult,
+          range,
+          heal: true,
+        });
+      }
+    } else if ((e.effect === APPLY_AURA || e.effect === AREA_AURA_PARTY) && e.aura === AURA_PERIODIC_HEAL) {
+      const period = e.periodMs ?? 0;
+      if (period <= 0 || a.durationMs <= 0) continue;
+      const ticks = Math.floor(a.durationMs / period + 1e-9);
+      const n = isGroup(e) ? group : 1;
+      const tick = (a.effectValue(spell, e, ctx.level, mods) + sp(e, true)) * mult * mods.mult(OP.PERIODIC);
+      if (n > 1) lines.push({ label: spell.name, kind: "rule", text: `${n} injured targets` });
+      parts.push({
+        label: `${spell.name} (periodic)`,
+        kind: "periodic",
+        perHit: tick,
+        count: ticks * n,
+        chances,
+        critMultiplier: critMult,
+        heal: true,
+      });
+    } else if (e.effect === APPLY_AURA && e.aura === AURA_SCHOOL_ABSORB && allyTarget(e)) {
+      const value = a.effectValue(spell, e, ctx.level, mods) + sp(e, false);
+      parts.push({
+        label: `${spell.name} (absorb)`,
+        kind: "direct",
+        perHit: value,
+        count: 1,
+        chances: { land: 100, crit: 0, critBonus: HEAL_CRIT_BONUS },
+        critMultiplier: 1,
+        absorb: true,
+      });
+    }
+  }
+  return parts;
+}
diff --git a/src/engine/abilities/index.ts b/src/engine/abilities/index.ts
index 82150ae..c12f169 100644
--- a/src/engine/abilities/index.ts
+++ b/src/engine/abilities/index.ts
@@ -2,3 +2,4 @@ export * from "./types";
 export * from "./spellbook";
 export * from "./mods";
 export * from "./evaluate";
+export * from "./heal";
diff --git a/src/engine/abilities/mods.ts b/src/engine/abilities/mods.ts
index 79a2797..586d8e2 100644
--- a/src/engine/abilities/mods.ts
+++ b/src/engine/abilities/mods.ts
@@ -23,7 +23,7 @@ export const OP = {
 } as const;
 
 export const OP_LABEL: Readonly<Record<number, string>> = {
-  0: "damage",
+  0: "damage and healing", // Phase 8: the same op scales heals (Spiritual Healing, Healing Light)
   1: "duration",
   3: "effect 1",
   7: "crit chance",
@@ -34,7 +34,7 @@ export const OP_LABEL: Readonly<Record<number, string>> = {
   14: "cost",
   15: "crit damage bonus",
   16: "hit chance",
-  22: "periodic damage",
+  22: "periodic damage and healing",
   23: "effect 3",
 };
 
diff --git a/src/engine/abilities/types.ts b/src/engine/abilities/types.ts
index 71145eb..4e2280e 100644
--- a/src/engine/abilities/types.ts
+++ b/src/engine/abilities/types.ts
@@ -32,6 +32,14 @@ export interface RotationEffect {
   extraDps?: number; // damage not tied to a rotation entry (Deep Wounds, extra attacks, Nightfall)
 }
 
+/** Phase 8: healing assumptions (Healing panel, URL tag 9). */
+export interface HealSettings {
+  overhealPct: number; // % of raw healing and absorbs assumed wasted (0..90)
+  targets: number; // injured targets reached by group and chain heals (1..5)
+}
+/** Owner decision (Phase 8 plan): 20% overheal, 3 injured targets in a party. [assumption, not a game fact] */
+export const DEFAULT_HEAL_SETTINGS: HealSettings = { overhealPct: 20, targets: 3 };
+
 /** Everything an ability evaluation needs. Built once per target. */
 export interface DamageContext {
   level: number;
@@ -47,6 +55,7 @@ export interface DamageContext {
   effects: readonly RotationEffect[]; // empty in pass 1
   rotationAbilities: ReadonlySet<string>; // learned abilities of the rotation (Incinerate checks Immolate)
   abilityHooks: readonly AbilityHook[]; // talent handlers (section 7)
+  heal: HealSettings; // Phase 8
 }
 
 /** One damage component of a cast: `count` hits (or ticks) of `perHit` (after multipliers and mitigation, no crit). */
@@ -58,6 +67,8 @@ export interface DamagePart {
   chances: RollChances;
   critMultiplier: number;
   range?: [number, number]; // min/max of one normal hit (direct parts)
+  heal?: true; // Phase 8: heals a friendly target (no target mitigation); `count` includes every target healed
+  absorb?: true; // Phase 8: a damage absorb (Power Word: Shield); never crits
 }
 /** Mutable evaluation state passed to talent handlers before the expected damage is summed. */
 export interface AbilityDraft {
@@ -70,6 +81,8 @@ export interface AbilityDraft {
   finisher: boolean;
   parts: DamagePart[];
   extras: { label: string; value: number }[];
+  healExtras: { label: string; value: number }[]; // Phase 8: expected healing/absorbs per cast (Divine Aegis, Bloom)
+  manaReturn: { label: string; value: number }[]; // Phase 8: expected mana gained per cast (Illumination)
   comboPoints: number;
   cpRefund: number;
   sources: SourceLine[];
@@ -117,6 +130,23 @@ export interface AbilityResult {
   parts: DamagePart[]; // Phase 5: the damage parts the expected values are summed from (the simulator samples them)
   expected: number; // expectedDirect + expectedPeriodic + extras
   dpct: number; // expected / execute time (max(timeCost, gcd), or 1.5 s for off-GCD abilities)
+  // Phase 8: healing (all zero for a spell that does not heal)
+  heals: boolean; // has heal or absorb parts
+  healHit: number; // average non-crit heal of one direct heal on the first target
+  healCrit: number;
+  healRange: [number, number] | null;
+  healTick: number; // average non-crit periodic heal tick on one target
+  healTicks: number; // ticks per target
+  healTargets: number; // targets healed per cast (group and chain heals)
+  absorb: number; // absorbed damage per cast, all targets
+  healExtras: { label: string; value: number }[];
+  expectedHeal: number; // raw healing per cast incl. crits, absorbs and extras, all targets (before overheal)
+  expectedHealPeriodic: number; // the periodic part of expectedHeal (a "dot" entry clips it like a DoT)
+  effectiveHeal: number; // expectedHeal x (1 - overheal %)
+  hpct: number; // effectiveHeal / execute time
+  manaReturn: number; // expected mana gained per cast (talents)
+  dpm: number | null; // damage per net mana (expected / (cost - manaReturn)); null without a mana cost
+  hpm: number | null; // effective healing per net mana; null without a mana cost or healing
   sources: SourceLine[];
   notes: string[];
 }
diff --git a/src/engine/pets/evaluate.ts b/src/engine/pets/evaluate.ts
index 3d0ba6a..a7105e8 100644
--- a/src/engine/pets/evaluate.ts
+++ b/src/engine/pets/evaluate.ts
@@ -1,5 +1,6 @@
 import type { SpecRotation, Spell, Talent, TargetsFile } from "@/data/types";
 import {
+  DEFAULT_HEAL_SETTINGS,
   evaluateAbility,
   evaluateWhite,
   talentModSources,
@@ -73,6 +74,7 @@ export function petState(
     effects,
     rotationAbilities: new Set(rotation.entries.map((e) => e.ability)),
     abilityHooks: [],
+    heal: DEFAULT_HEAL_SETTINGS,
   };
   // Owner abilities in the pet's list (Bestial Wrath) cost the owner's mana, not the pet's resource.
   const abilities = rotation.entries.map((entry) => {
diff --git a/src/engine/talents/special/handlers.ts b/src/engine/talents/special/handlers.ts
index fcb788d..28487a4 100644
--- a/src/engine/talents/special/handlers.ts
+++ b/src/engine/talents/special/handlers.ts
@@ -322,8 +322,110 @@ const HANDLERS: SpecialHandler[] = [
     name: "Lone Wolf",
     modeled: "+20% damage (aura 79) while no pet is active; choosing a pet in the Pet panel turns it off.",
   },
+  // ---- Phase 8: healing talents (section 4.2) ----
+  {
+    spellId: 20210,
+    name: "Illumination",
+    modeled:
+      "Heal crits of Flash of Light and Holy Light return x% of the base mana cost (expected value per cast).",
+    ability: (h) => (d, ctx) => {
+      if (!ILLUMINATION_SPELLS.has(d.spell.name)) return;
+      const first = d.parts.find((p) => p.heal && p.kind === "direct");
+      if (!first) return;
+      const value =
+        (Math.min(100, first.chances.crit) / 100) * (v(h, 0) / 100) * (v(h, 1) / 100) * baseManaCost(d, ctx);
+      if (value <= 0) return;
+      d.manaReturn.push({ label: h.label, value });
+      d.sources.push({
+        label: h.label,
+        kind: "talent",
+        text: `crits return ${v(h, 1)}% of the base mana cost`,
+      });
+    },
+  },
+  {
+    spellId: 431622,
+    name: "Divine Aegis",
+    modeled:
+      "Non-periodic heal crits shield the target for x% of the amount healed (expected value per cast).",
+    ability: (h) => (d) => {
+      const value = d.parts
+        .filter((p) => p.heal && p.kind === "direct")
+        .reduce(
+          (s, p) => s + p.count * p.perHit * (Math.min(100, p.chances.crit) / 100) * p.critMultiplier,
+          0,
+        );
+      if (value <= 0) return;
+      d.healExtras.push({ label: h.label, value: (value * v(h, 0)) / 100 });
+      d.sources.push({ label: h.label, kind: "talent", text: `crits shield for ${v(h, 0)}% of the heal` });
+    },
+  },
+  {
+    spellId: 1328569,
+    name: "Holy Binding",
+    modeled: "Flash Heal on another target also heals you for x% of the amount (assumed cast on others).",
+    ability: (h) => (d) => {
+      if (d.spell.name !== "Flash Heal") return;
+      const value = d.parts
+        .filter((p) => p.heal && p.kind === "direct")
+        .reduce(
+          (s, p) =>
+            s + p.count * p.perHit * expectedFactor(p.chances, (p.critMultiplier - 1) / p.chances.critBonus),
+          0,
+        );
+      if (value <= 0) return;
+      d.healExtras.push({ label: h.label, value: (value * v(h, 0)) / 100 });
+      d.sources.push({ label: h.label, kind: "talent", text: `heals you for ${v(h, 0)}% as much` });
+    },
+  },
+  {
+    spellId: 1328621,
+    name: "Bloom",
+    modeled:
+      "Rejuvenation and Regrowth heal x% of your Spirit when they expire (assumed to run their full duration).",
+    ability: (h) => (d, ctx) => {
+      if (d.spell.name !== "Rejuvenation" && d.spell.name !== "Regrowth") return;
+      const value = (v(h, 0) / 100) * ctx.stats.primary.spi.value;
+      if (value <= 0) return;
+      d.healExtras.push({ label: h.label, value });
+      d.sources.push({ label: h.label, kind: "talent", text: `+${v(h, 0)}% of Spirit when it expires` });
+    },
+  },
+  {
+    spellId: 408510,
+    name: "Water Shield",
+    modeled:
+      "A crit of your spells restores 2% of maximum mana (expected value per cast; the 3 globes are not counted).",
+    ability: (h) => (d, ctx) => {
+      if (d.kind !== "spell" || d.spell.costs.every((c) => c.powerType !== 0)) return;
+      const first = d.parts.find((p) => p.kind === "direct" && !p.absorb);
+      if (!first) return;
+      const value =
+        (Math.min(100, first.chances.crit) / 100) *
+        (first.chances.land / 100) *
+        (WATER_SHIELD_MANA_PCT / 100) *
+        (ctx.stats.mana?.value ?? 0);
+      if (value <= 0) return;
+      d.manaReturn.push({ label: h.label, value });
+      d.sources.push({
+        label: h.label,
+        kind: "talent",
+        text: `crits restore ${WATER_SHIELD_MANA_PCT}% of maximum mana`,
+      });
+    },
+  },
 ];
 
+/** src: Illumination tooltip (Forever): "your Flash of Light, Holy Light, Light's Vigil, or Holy Shock heal spell". */
+const ILLUMINATION_SPELLS = new Set(["Flash of Light", "Holy Light"]);
+/** src: Water Shield's globe spell 408511 (SpellEffect 137 ENERGIZE_PCT, base 2): 2% of maximum mana. */
+const WATER_SHIELD_MANA_PCT = 2;
+/** Mana cost before talents: SpellPower amount + % of base mana. */
+function baseManaCost(d: AbilityDraft, ctx: DamageContext): number {
+  const c = d.spell.costs.find((x) => x.powerType === 0);
+  return c ? c.amount + (c.pct / 100) * ctx.book.baseMana : 0;
+}
+
 function flurry(spellId: number): SpecialHandler {
   return {
     spellId,
diff --git a/src/engine/talents/special/special.test.ts b/src/engine/talents/special/special.test.ts
index 7fff637..c4b1d69 100644
--- a/src/engine/talents/special/special.test.ts
+++ b/src/engine/talents/special/special.test.ts
@@ -24,7 +24,7 @@ describe("special handler registry", () => {
       const t = talents.find((x) => x.spellId === h.spellId);
       expect(t?.name, String(h.spellId)).toBe(h.name);
     }
-    expect(SPECIAL_HANDLERS.size).toBe(22);
+    expect(SPECIAL_HANDLERS.size).toBe(27); // Phase 8: + 5 healing handlers
   });
 });
 
````

### 7.3 Diff C: Analytical healing, mana model, catalog, manual data

Files: `src/engine/rotation/*` (new `mana.test.ts`), `data/manual/rotations.json`, `data/manual/buffs.json`.

````diff
diff --git a/data/manual/buffs.json b/data/manual/buffs.json
index 5b2ad2d..2729926 100644
--- a/data/manual/buffs.json
+++ b/data/manual/buffs.json
@@ -15,6 +15,8 @@
   {"id": "trueshot_aura", "code": 10, "name": "Trueshot Aura", "category": "raid", "minLevel": 60, "spellId": 20906, "effects": [{"key": "rangedAttackPower", "value": 100, "src": {"effectIndex": 0}}], "notes": "Rank 5 (talent 1299346 grants rank 1).", "_status": "[VERIFY]"},
   {"id": "grace_of_air_totem", "code": 11, "name": "Grace of Air Totem", "category": "raid", "minLevel": 60, "spellId": 25360, "spellName": "Grace of Air", "effects": [{"key": "stat", "stat": "agi", "value": 89, "src": {"effectIndex": 0}}], "notes": "Rank 3 aura spell (totem 25359).", "classic": "77 Agi", "_status": "[VERIFY]"},
   {"id": "strength_of_earth_totem", "code": 12, "name": "Strength of Earth Totem", "category": "raid", "minLevel": 60, "spellId": 25362, "spellName": "Strength of Earth", "effects": [{"key": "stat", "stat": "str", "value": 53, "src": {"effectIndex": 0}}], "notes": "Rank 5 aura spell (totem 25361).", "classic": "77 Str", "_status": "[VERIFY]"},
+  {"id": "blessing_of_wisdom", "code": 13, "name": "Blessing of Wisdom", "category": "raid", "minLevel": 60, "spellId": 25290, "effects": [{"key": "mp5", "value": 40, "src": {"effectIndex": 0}}], "notes": "Phase 8. Rank 6: aura 24 (periodic energize) 40 mana every 5 s; Greater Blessing of Wisdom (25918) has the same value.", "_status": "[VERIFY]"},
+  {"id": "mana_spring_totem", "code": 14, "name": "Mana Spring Totem", "category": "raid", "minLevel": 56, "spellId": 10494, "spellName": "Mana Spring", "effects": [{"key": "mp5", "value": 25, "src": {"effectIndex": 0, "mult": 2.5}}], "notes": "Phase 8. Rank 4 aura spell (totem 10497): 10 mana every 2 s = 25 per 5 s.", "_status": "[VERIFY]"},
   {"id": "rallying_cry", "code": 20, "name": "Rallying Cry of the Dragonslayer", "category": "world", "spellId": 22888, "effects": [{"key": "crit", "value": 10, "src": {"effectIndex": 0}}, {"key": "meleeAttackPower", "value": 140, "src": {"effectIndex": 1}}, {"key": "rangedAttackPower", "value": 140, "src": {"effectIndex": 2}}, {"key": "spellPower", "value": 80, "src": {"effectIndex": 3}}], "notes": "Dummy auras (server-scripted); meaning from the tooltip: $s1% crit of spells and attacks, $s2 Attack Power, $s4 spell damage. Forever: 'No effect while in a raid instance' (aura description).", "classic": "5% melee/ranged crit, 10% spell crit, 140 AP", "_status": "[VERIFY]"},
   {"id": "songflower", "code": 21, "name": "Songflower Serenade", "category": "world", "spellId": 15366, "effects": [{"key": "crit", "value": 5, "src": {"effectIndex": 0}}, {"key": "stat", "stat": "all", "value": 15, "src": {"effectIndex": 1}}], "notes": "Dummy auras; tooltip: $s1% melee/ranged/spell crit, $s2 all attributes. Forever: 'No effect while in a raid instance' (aura description).", "_status": "[VERIFY]"},
   {"id": "spirit_of_zandalar", "code": 22, "name": "Spirit of Zandalar", "category": "world", "spellId": 24425, "effects": [{"key": "statPct", "stat": "all", "value": 15, "src": {"effectIndex": 2}}], "notes": "Forever: 'No effect while in a raid instance' (aura description).", "_status": "[VERIFY]"},
@@ -35,9 +37,11 @@
   {"id": "elixir_of_greater_firepower", "code": 40, "name": "Elixir of Greater Firepower", "category": "consumable", "minLevel": 40, "spellId": 26276, "spellName": "Greater Firepower", "effects": [{"key": "spellPower", "schools": ["fire"], "value": 40, "src": {"effectIndex": 0}}], "_status": "[VERIFY]"},
   {"id": "grilled_squid", "code": 41, "name": "Grilled Squid", "category": "consumable", "minLevel": 35, "itemId": 13928, "spellId": 18192, "spellName": "Increased Agility", "group": "food", "effects": [{"key": "stat", "stat": "agi", "value": 10, "src": {"effectIndex": 0}}], "_status": "[VERIFY]"},
   {"id": "smoked_desert_dumplings", "code": 42, "name": "Smoked Desert Dumplings", "category": "consumable", "minLevel": 45, "itemId": 20452, "spellId": 24799, "spellName": "Well Fed", "group": "food", "effects": [{"key": "stat", "stat": "str", "value": 20, "src": {"effectIndex": 0}}], "_status": "[VERIFY]"},
-  {"id": "brilliant_wizard_oil", "code": 50, "name": "Brilliant Wizard Oil", "category": "weapon", "minLevel": 45, "itemId": 20749, "spellId": 25113, "spellName": "Increase Spell Dam 36 and 1% Crit", "group": "mainHandEnchant", "effects": [{"key": "spellPower", "value": 36, "src": {"effectIndex": 0}}, {"key": "spellCrit", "value": 1, "src": {"effectIndex": 2}}], "notes": "Enchant 2628 -> spell 25113.", "_status": "[VERIFY]"},
+  {"id": "nightfin_soup", "code": 43, "name": "Nightfin Soup", "category": "consumable", "minLevel": 35, "itemId": 13931, "spellId": 18194, "spellName": "Mana Regeneration", "group": "food", "effects": [{"key": "mp5", "value": 8, "src": {"effectIndex": 0}}], "notes": "Phase 8. Aura 24: 8 mana every 5 s.", "_status": "[VERIFY]"},
+  {"id": "brilliant_wizard_oil", "code": 50, "name": "Brilliant Wizard Oil", "category": "weapon", "minLevel": 45, "itemId": 20749, "spellId": 25113, "spellName": "Increase Spell Dam 36 and 1% Crit", "group": "mainHandEnchant", "effects": [{"key": "spellPower", "value": 36, "src": {"effectIndex": 0}}, {"key": "healingPower", "value": 36, "src": {"effectIndex": 1}}, {"key": "spellCrit", "value": 1, "src": {"effectIndex": 2}}], "notes": "Enchant 2628 -> spell 25113 (aura 13 damage, aura 135 healing).", "_status": "[VERIFY]"},
   {"id": "elemental_sharpening_stone", "code": 51, "name": "Elemental Sharpening Stone", "category": "weapon", "minLevel": 50, "itemId": 18262, "spellId": 22755, "spellName": "Critical Weapon +2", "group": "mainHandEnchant", "effects": [{"key": "weaponCrit", "slots": ["mainHand"], "value": 2, "src": {"effectIndex": 0}}], "notes": "Enchant 2506 -> spell 22755 (aura 52, melee weapons). Applied to the main hand.", "_status": "[VERIFY]"},
   {"id": "dense_sharpening_stone", "code": 52, "name": "Dense Sharpening Stone", "category": "weapon", "minLevel": 35, "itemId": 12404, "spellId": null, "group": "mainHandEnchant", "effects": [{"key": "weaponDamage", "slots": ["mainHand"], "value": 8}], "notes": "Enchant 1643 'Sharpened +8' (SpellItemEnchantment EffectPointsMin 8; no aura spell). Applied to the main hand.", "_status": "[VERIFY]"},
+  {"id": "brilliant_mana_oil", "code": 53, "name": "Brilliant Mana Oil", "category": "weapon", "minLevel": 45, "itemId": 20748, "spellId": 25116, "spellName": "Increased Mana Regen", "group": "mainHandEnchant", "effects": [{"key": "mp5", "value": 15, "src": {"effectIndex": 0}}, {"key": "healingPower", "value": 30, "src": {"effectIndex": 1}}], "notes": "Phase 8. Enchant 2629 -> spell 25116 (aura 85: 15 mana per 5 s, aura 135: 30 healing).", "classic": "12 MP5, 25 healing", "_status": "[VERIFY]"},
   {"id": "sunder_armor", "code": 60, "name": "Sunder Armor (5)", "category": "debuff", "minLevel": 58, "spellId": 11597, "spellName": "Sunder Armor", "group": "armor_major", "effects": [{"key": "targetArmor", "value": -2250, "src": {"effectIndex": 0, "mult": 5}}], "notes": "Rank 5, 450 per stack x 5 stacks. Sunder and Expose Armor do not stack.", "_status": "[VERIFY]"},
   {"id": "expose_armor", "code": 61, "name": "Expose Armor (5 cp)", "category": "debuff", "minLevel": 56, "spellId": 11198, "spellName": "Expose Armor", "group": "armor_major", "effects": [{"key": "targetArmor", "value": -2250, "src": {"effectIndex": 0, "field": "perResource", "mult": 5}}], "notes": "Rank 5: EffectPointsPerResource -450 per combo point x 5. Improved Expose Armor not modeled.", "classic": "1700 armor", "_status": "[VERIFY]"},
   {"id": "faerie_fire", "code": 62, "name": "Faerie Fire", "category": "debuff", "minLevel": 54, "spellId": 9907, "effects": [{"key": "targetArmor", "value": -505, "src": {"effectIndex": 0}}], "notes": "Rank 4; Faerie Fire (Feral) not checked.", "_status": "[VERIFY]"},
@@ -45,7 +49,7 @@
   {"id": "curse_of_the_elements", "code": 64, "name": "Curse of the Elements", "category": "debuff", "minLevel": 50, "spellId": 1311680, "effects": [{"key": "targetResist", "schools": ["holy", "fire", "nature", "frost", "shadow", "arcane"], "value": -75, "src": {"effectIndex": 0}}, {"key": "targetDamageTakenPct", "schools": ["holy", "fire", "nature", "frost", "shadow", "arcane"], "value": 10, "src": {"effectIndex": 1}}], "notes": "Rank 4 (Forever spell). All magic schools (misc 126).", "classic": "fire and frost only", "_status": "[VERIFY]"}
  ],
  "presets": {
-  "raidBuffs": ["battle_shout", "blessing_of_might", "blessing_of_kings", "mark_of_the_wild", "arcane_intellect", "power_word_fortitude", "divine_spirit", "leader_of_the_pack", "moonkin_aura", "trueshot_aura", "grace_of_air_totem", "strength_of_earth_totem"],
+  "raidBuffs": ["battle_shout", "blessing_of_might", "blessing_of_kings", "mark_of_the_wild", "arcane_intellect", "power_word_fortitude", "divine_spirit", "leader_of_the_pack", "moonkin_aura", "trueshot_aura", "grace_of_air_totem", "strength_of_earth_totem", "blessing_of_wisdom", "mana_spring_totem"],
   "raidDebuffs": ["sunder_armor", "faerie_fire", "curse_of_recklessness", "curse_of_the_elements"]
  }
 }
diff --git a/data/manual/rotations.json b/data/manual/rotations.json
index 435bfcf..6d375db 100644
--- a/data/manual/rotations.json
+++ b/data/manual/rotations.json
@@ -30,16 +30,20 @@
       "entries": [{ "ability": "Heroic Strike", "kind": "nextSwing" }],
       "notes": ["Tank spec: basic damage only. Shield Slam and Revenge need a shield and block/dodge procs (Q46)."] },
 
-    { "id": "paladin-holy", "class": "paladin", "spec": 0, "label": "Basic: Holy Strike", "role": "healer", "tier": 3,
-      "selfBuffs": [], "melee": true, "autoShot": false,
-      "entries": [{ "ability": "Holy Strike", "kind": "cooldown" }],
-      "notes": ["Healer spec: basic damage only."] },
+    { "id": "paladin-holy", "class": "paladin", "spec": 0, "label": "Holy healing: Holy Light", "role": "healer", "tier": 2,
+      "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Holy Light"],
+      "entries": [
+        { "ability": "Divine Favor", "kind": "burst" },
+        { "ability": "Holy Light", "kind": "filler" }
+      ],
+      "solo": [{ "ability": "Holy Strike", "kind": "cooldown" }],
+      "notes": ["Healing rotation: Holy Light as the filler (Flash of Light heals more per mana: try it in the rotation editor). Holy Shock and Light's Vigil are server-scripted heals: not modeled (L37)."] },
     { "id": "paladin-protection", "class": "paladin", "spec": 1, "label": "Basic: Holy Strike", "role": "tank", "tier": 3,
-      "selfBuffs": [], "melee": true, "autoShot": false,
+      "selfBuffs": [], "melee": true, "autoShot": false, "selfHeal": ["Holy Light"],
       "entries": [{ "ability": "Holy Strike", "kind": "cooldown" }],
       "notes": ["Tank spec: basic damage only."] },
     { "id": "paladin-retribution", "class": "paladin", "spec": 2, "label": "Retribution: Seal of Command, Holy Strike, Judgement", "role": "dps", "tier": 1,
-      "selfBuffs": ["Seal of Command"], "melee": true, "autoShot": false,
+      "selfBuffs": ["Seal of Command"], "melee": true, "autoShot": false, "selfHeal": ["Holy Light"],
       "entries": [
         { "ability": "Hammer of Wrath", "kind": "cooldown" },
         { "ability": "Holy Strike", "kind": "cooldown" },
@@ -111,26 +115,35 @@
       ],
       "notes": ["Opener (Ambush, Premeditation) and Death Mark are not modeled."] },
 
-    { "id": "priest-discipline", "class": "priest", "spec": 0, "label": "Basic: Shadow Word: Pain, Mind Blast, Smite", "role": "healer", "tier": 3,
-      "selfBuffs": [], "melee": false, "autoShot": false,
+    { "id": "priest-discipline", "class": "priest", "spec": 0, "label": "Discipline healing: Power Word: Shield, Flash Heal", "role": "healer", "tier": 2,
+      "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Greater Heal", "Heal", "Lesser Heal"],
       "entries": [
         { "ability": "Inner Focus", "kind": "burst" },
+        { "ability": "Power Word: Shield", "kind": "maintain", "everySec": 5 },
+        { "ability": "Flash Heal", "kind": "filler" }
+      ],
+      "solo": [
         { "ability": "Shadow Word: Pain", "kind": "dot" },
         { "ability": "Mind Blast", "kind": "cooldown" },
         { "ability": "Smite", "kind": "filler" }
       ],
-      "notes": ["Healer spec: basic damage only."] },
-    { "id": "priest-holy", "class": "priest", "spec": 1, "label": "Basic: Holy Fire, Shadow Word: Pain, Smite", "role": "healer", "tier": 3,
-      "selfBuffs": [], "melee": false, "autoShot": false,
+      "notes": ["Healing rotation: Power Word: Shield on a new target every 5 s (Weakened Soul allows one per target every 15 s, three injured targets), Flash Heal as the filler. Penance and Prayer of Mending are server-scripted heals: not modeled (L37)."] },
+    { "id": "priest-holy", "class": "priest", "spec": 1, "label": "Holy healing: Renew, Greater Heal", "role": "healer", "tier": 2,
+      "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Greater Heal", "Heal", "Lesser Heal"],
       "entries": [
+        { "ability": "Inner Focus", "kind": "burst" },
+        { "ability": "Renew", "kind": "maintain", "everySec": 5 },
+        { "ability": "Greater Heal", "kind": "filler" }
+      ],
+      "solo": [
         { "ability": "Shadow Word: Pain", "kind": "dot" },
         { "ability": "Holy Fire", "kind": "dot" },
         { "ability": "Mind Blast", "kind": "cooldown" },
         { "ability": "Smite", "kind": "filler" }
       ],
-      "notes": ["Healer spec: basic damage only."] },
+      "notes": ["Healing rotation: Renew on a new target every 5 s (three injured targets), Greater Heal as the filler. Prayer of Healing and Flash Heal can be added in the rotation editor."] },
     { "id": "priest-shadow", "class": "priest", "spec": 2, "label": "Shadow: SW:P, Devouring Plague, Mind Blast, Mind Flay", "role": "dps", "tier": 1,
-      "selfBuffs": ["Shadowform"], "melee": false, "autoShot": false,
+      "selfBuffs": ["Shadowform"], "melee": false, "autoShot": false, "selfHeal": ["Greater Heal", "Heal", "Lesser Heal"],
       "entries": [
         { "ability": "Power Infusion", "kind": "burst" },
         { "ability": "Shadow Word: Pain", "kind": "dot" },
@@ -141,7 +154,7 @@
       "notes": ["Power Infusion (Discipline talent) is a simulation-only cooldown, cast on yourself (Q67). Shadow Word: Death and Vampiric Embrace are not in the rotation."] },
 
     { "id": "shaman-elemental", "class": "shaman", "spec": 0, "label": "Elemental: Flame Shock, Chain Lightning, Lightning Bolt", "role": "dps", "tier": 1,
-      "selfBuffs": [], "melee": false, "autoShot": false,
+      "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Healing Wave"],
       "entries": [
         { "ability": "Flame Shock", "kind": "dot" },
         { "ability": "Chain Lightning", "kind": "cooldown" },
@@ -149,19 +162,24 @@
       ],
       "notes": ["Single target. Clearcasting (Elemental Focus) only affects mana."] },
     { "id": "shaman-enhancement", "class": "shaman", "spec": 1, "label": "Enhancement: Windfury Weapon, Stormstrike, Flame Shock", "role": "dps", "tier": 2,
-      "selfBuffs": ["Windfury Weapon"], "melee": true, "autoShot": false,
+      "selfBuffs": ["Windfury Weapon"], "melee": true, "autoShot": false, "selfHeal": ["Healing Wave"],
       "entries": [
         { "ability": "Stormstrike", "kind": "cooldown" },
         { "ability": "Flame Shock", "kind": "dot" }
       ],
       "notes": ["Maelstrom Weapon and the Stormstrike debuff are not modeled."] },
-    { "id": "shaman-restoration", "class": "shaman", "spec": 2, "label": "Basic: Flame Shock, Lightning Bolt", "role": "healer", "tier": 3,
-      "selfBuffs": [], "melee": false, "autoShot": false,
+    { "id": "shaman-restoration", "class": "shaman", "spec": 2, "label": "Restoration healing: Riptide, Healing Wave", "role": "healer", "tier": 2,
+      "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Healing Wave"],
       "entries": [
+        { "ability": "Nature's Swiftness", "kind": "burst" },
+        { "ability": "Riptide", "kind": "dot" },
+        { "ability": "Healing Wave", "kind": "filler" }
+      ],
+      "solo": [
         { "ability": "Flame Shock", "kind": "dot" },
         { "ability": "Lightning Bolt", "kind": "filler" }
       ],
-      "notes": ["Healer spec: basic damage only."] },
+      "notes": ["Healing rotation: Riptide kept on one target, Healing Wave as the filler; Chain Heal reaches the injured targets set in the Healing panel. Riptide's direct heal and Earth Shield are server-scripted: not modeled (L37)."] },
 
     { "id": "mage-arcane", "class": "mage", "spec": 0, "label": "Arcane: Arcane Wrath, Arcane Missiles", "role": "dps", "tier": 2,
       "selfBuffs": [], "melee": false, "autoShot": false,
@@ -220,7 +238,7 @@
       "notes": ["Conflagrate is assumed not to consume Immolate (Shadow and Flame 5/5); Soul Fire is not modeled."] },
 
     { "id": "druid-balance", "class": "druid", "spec": 0, "label": "Balance: Moonfire, Insect Swarm, Starfire", "role": "dps", "tier": 1,
-      "form": "moonkin", "selfBuffs": [], "melee": false, "autoShot": false,
+      "form": "moonkin", "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Healing Touch"],
       "entries": [
         { "ability": "Moonfire", "kind": "dot" },
         { "ability": "Insect Swarm", "kind": "dot" },
@@ -228,7 +246,7 @@
       ],
       "notes": ["Moonkin Aura crit is the 'Moonkin Aura' buff in the Character panel. Eclipse and Nature's Grace are not modeled."] },
     { "id": "druid-feral", "class": "druid", "spec": 1, "label": "Cat: Rip, Shred, Ferocious Bite", "role": "dps", "tier": 2,
-      "form": "cat", "selfBuffs": [], "melee": true, "autoShot": false,
+      "form": "cat", "selfBuffs": [], "melee": true, "autoShot": false, "selfHeal": ["Healing Touch"],
       "entries": [
         { "ability": "Rip", "kind": "finisher", "cp": 5 },
         { "ability": "Shred", "kind": "builder" },
@@ -236,12 +254,19 @@
         { "ability": "Ferocious Bite", "kind": "finisher", "cp": 5 }
       ],
       "notes": ["Cat Form weapon damage uses the Classic formula (level x 0.85 to 1.25 per 1.0 sec swing) [VERIFY]. Bear Form is not modeled."] },
-    { "id": "druid-restoration", "class": "druid", "spec": 2, "label": "Basic: Moonfire, Wrath", "role": "healer", "tier": 3,
-      "selfBuffs": [], "melee": false, "autoShot": false,
+    { "id": "druid-restoration", "class": "druid", "spec": 2, "label": "Restoration healing: Wild Growth, Rejuvenation, Healing Touch", "role": "healer", "tier": 2,
+      "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Healing Touch"],
       "entries": [
+        { "ability": "Nature's Swiftness", "kind": "burst" },
+        { "ability": "Wild Growth", "kind": "cooldown" },
+        { "ability": "Swiftmend", "kind": "cooldown", "requires": "Rejuvenation" },
+        { "ability": "Rejuvenation", "kind": "maintain", "everySec": 4 },
+        { "ability": "Healing Touch", "kind": "filler" }
+      ],
+      "solo": [
         { "ability": "Moonfire", "kind": "dot" },
         { "ability": "Wrath", "kind": "filler" }
       ],
-      "notes": ["Healer spec: basic damage only."] }
+      "notes": ["Healing rotation: Wild Growth on cooldown, Swiftmend on a Rejuvenation target, Rejuvenation on a new target every 4 s (three injured targets), Healing Touch as the filler. Lifebloom is server-scripted: not modeled (L37)."] }
   ]
 }
diff --git a/src/engine/rotation/analytical.ts b/src/engine/rotation/analytical.ts
index 74dda30..a619d03 100644
--- a/src/engine/rotation/analytical.ts
+++ b/src/engine/rotation/analytical.ts
@@ -16,7 +16,7 @@ import {
   rageConversion,
 } from "@/engine/combat";
 import { simOnlyReason } from "./conditions";
-import type { CastLimit, CastLine, RotationResult, WhiteLine } from "./types";
+import type { CastLimit, CastLine, ManaModel, RotationResult, WhiteLine } from "./types";
 
 const MINUTE = 60;
 
@@ -72,11 +72,16 @@ export function runRotation(input: RotationInput): RotationResult {
   const builder = builders[0]?.ability as AbilityResult | undefined;
   let builderCasts = 0;
 
+  const overheal = 1 - Math.min(100, Math.max(0, ctx.heal.overhealPct)) / 100;
   const push = (entry: RotationEntry | null, a: AbilityResult, n: number, limit: CastLimit) => {
     const dotCap = a.durationSec > 0 ? MINUTE / a.durationSec : Infinity;
     const dmg =
       n * (a.expectedDirect + a.extras.reduce((s, x) => s + x.value, 0)) +
       Math.min(n, dotCap) * a.expectedPeriodic;
+    // Phase 8: a periodic heal is clipped like a DoT only on a "dot" entry (one target); other entries spread their
+    // HoTs over the injured targets
+    const hotCasts = entry?.kind === "dot" ? Math.min(n, dotCap) : n;
+    const heal = n * (a.expectedHeal - a.expectedHealPeriodic) + hotCasts * a.expectedHealPeriodic;
     casts.push({
       key: a.key,
       entry,
@@ -85,6 +90,8 @@ export function runRotation(input: RotationInput): RotationResult {
       damagePerMinute: dmg,
       dps: dmg / MINUTE,
       limit,
+      healingPerMinute: heal,
+      hps: (heal * overheal) / MINUTE,
     });
   };
 
@@ -251,6 +258,13 @@ export function runRotation(input: RotationInput): RotationResult {
   const dps = casts.reduce((s, c) => s + c.dps, 0) + whiteDps + extras.reduce((s, x) => s + x.dps, 0);
   const manaPerSecond = power === "mana" || !limited ? spent / MINUTE : 0;
   const mana = ctx.stats.mana?.value ?? 0;
+  const healing = casts.reduce((s, c) => s + c.healingPerMinute, 0) / MINUTE;
+  const effectiveHps = casts.reduce((s, c) => s + c.hps, 0);
+  const returned =
+    manaPerSecond > 0
+      ? casts.reduce((s, c) => s + (c.ability.power === "mana" ? c.perMinute * c.ability.manaReturn : 0), 0) /
+        MINUTE
+      : 0;
   return {
     rotation,
     power,
@@ -263,6 +277,48 @@ export function runRotation(input: RotationInput): RotationResult {
     manaPerSecond,
     oomSeconds: manaPerSecond > 0 && mana > 0 ? mana / manaPerSecond : null,
     skipped,
+    hps: healing,
+    effectiveHps,
+    mana: manaPerSecond > 0 ? manaModel(ctx, mana, manaPerSecond, returned, dps, effectiveHps) : null,
+  };
+}
+
+/**
+ * Phase 8 mana model (section 4.3): the rotation spends `spent` per second and gets `returned` back from its casts;
+ * while it casts, regeneration is MP5 plus the "while casting" share of Spirit regeneration (five-second rule). Out of
+ * mana, the player stops casting until the pool refills at the full rate (MP5 + Spirit; the 5 s delay is ignored), so
+ * the sustainable share of casting time f solves f (spent - returned) = f regenCasting + (1 - f) regenIdle.
+ */
+export function manaModel(
+  ctx: DamageContext,
+  max: number,
+  spent: number,
+  returned: number,
+  dps: number,
+  hps: number,
+): ManaModel {
+  const r = ctx.stats.manaRegen;
+  const mp5 = (r?.mp5.value ?? 0) / 5;
+  const spirit = r?.spirit.value ?? 0;
+  const whileCasting = Math.min(100, Math.max(0, r?.whileCasting.value ?? 0)) / 100;
+  const regenCasting = mp5 + spirit * whileCasting;
+  const regenIdle = mp5 + spirit;
+  const drain = Math.max(0, spent - returned);
+  const net = drain - regenCasting;
+  const sustainable = net <= 0 ? 1 : Math.min(1, regenIdle / (net + regenIdle));
+  return {
+    max,
+    spent,
+    returned,
+    regenCasting,
+    regenIdle,
+    net,
+    oomSeconds: net > 0 && max > 0 ? max / net : null,
+    sustainable,
+    sustainableDps: dps * sustainable,
+    sustainableHps: hps * sustainable,
+    dpm: drain > 0 ? dps / drain : 0,
+    hpm: drain > 0 ? hps / drain : 0,
   };
 }
 
@@ -289,6 +345,8 @@ function procLine(seal: Spell, mh: WhiteLine, casts: CastLine[], ctx: DamageCont
     damagePerMinute: dmg,
     dps: dmg / MINUTE,
     limit: "procs",
+    healingPerMinute: 0,
+    hps: 0,
   });
 }
 
diff --git a/src/engine/rotation/catalog.ts b/src/engine/rotation/catalog.ts
index 7d4146c..9c24e20 100644
--- a/src/engine/rotation/catalog.ts
+++ b/src/engine/rotation/catalog.ts
@@ -7,6 +7,7 @@ import type {
   Spell,
   Talent,
 } from "@/data/types";
+import { healsOf } from "@/engine/abilities";
 import { selfApplied } from "./selfBuffs";
 
 /** One ability the rotation editor offers. `id` is its stable URL key (section 5.2). */
@@ -55,6 +56,11 @@ export function suggestKind(s: Spell): RotationEntryKind {
   );
   if (s.effects.some((e) => (e.pointsPerCombo ?? 0) !== 0)) return "finisher";
   if (s.effects.some((e) => e.effect === 30 && e.misc[0] === COMBO_POINTS)) return "builder";
+  // Phase 8: a heal-only HoT keeps one target like a DoT; other heals are fillers or cooldowns
+  if (!direct && !periodic && healsOf(s)) {
+    if (!s.effects.some((e) => e.effect === 10 || e.aura === 69)) return "dot";
+    return s.cooldownMs > 0 || s.categoryCooldownMs > 0 ? "cooldown" : "filler";
+  }
   if (!direct && !periodic) return "burst";
   if (periodic && !direct && !s.channeled) return "dot";
   if (s.gcdMs === 0 && s.effects.some((e) => e.effect === 17) && s.cooldownMs === 0) return "nextSwing";
@@ -63,8 +69,8 @@ export function suggestKind(s: Spell): RotationEntryKind {
 }
 
 /**
- * Abilities of a class for the rotation editor: rank chains and talent abilities that deal damage, are buff cooldowns,
- * or appear in a default rotation. Sorted by name. Pure.
+ * Abilities of a class for the rotation editor: rank chains and talent abilities that deal damage, heal (Phase 8), are
+ * buff cooldowns, or appear in a default rotation. Sorted by name. Pure.
  */
 export function abilityCatalog(
   file: ClassSpellFile,
@@ -79,7 +85,9 @@ export function abilityCatalog(
   const out = new Map<string, CatalogAbility>();
   const add = (name: string, id: number, top: Spell | undefined, talent: string | null) => {
     if (!top || out.has(name)) return;
-    if (!defaults.has(name) && (top.passive || (!damaging(top, spells) && !burst(top)))) return;
+    // Phase 8: heals and absorbs are offered too (hybrids, Prayer of Healing, Chain Heal ...)
+    if (!defaults.has(name) && (top.passive || (!damaging(top, spells) && !burst(top) && !healsOf(top))))
+      return;
     const entry = defaults.get(name) ?? { ability: name, kind: suggestKind(top) };
     out.set(name, { name, id, icon: top.icon, talent, entry: structuredClone(entry) });
   };
diff --git a/src/engine/rotation/evaluate.ts b/src/engine/rotation/evaluate.ts
index 83daa84..c91087b 100644
--- a/src/engine/rotation/evaluate.ts
+++ b/src/engine/rotation/evaluate.ts
@@ -1,10 +1,12 @@
 import type { SpecRotation, Spell, Talent } from "@/data/types";
 import {
+  DEFAULT_HEAL_SETTINGS,
   buffModSources,
   evaluateWhite,
   talentModSources,
   type AbilityEval,
   type DamageContext,
+  type HealSettings,
   type RotationEffect,
   type Spellbook,
 } from "@/engine/abilities";
@@ -25,6 +27,7 @@ export interface DamageInput {
   spellMods: readonly SpellMod[];
   selfBuffs: readonly Spell[];
   handlers: readonly ActiveHandler[];
+  heal?: HealSettings; // Phase 8: overheal and injured targets (default DEFAULT_HEAL_SETTINGS)
 }
 export interface DamageResult {
   rotation: RotationResult;
@@ -53,6 +56,7 @@ export function evaluateDamage(input: DamageInput): DamageResult {
     effects: [],
     rotationAbilities: new Set(),
     abilityHooks: input.handlers.flatMap((h) => (h.handler.ability ? [h.handler.ability(h.args)] : [])),
+    heal: input.heal ?? DEFAULT_HEAL_SETTINGS,
   };
   const pass = (ctx: DamageContext) => {
     const evals = evaluateEntries(input.rotation, ctx);
diff --git a/src/engine/rotation/golden.test.ts b/src/engine/rotation/golden.test.ts
index e5e9b30..3cd0a99 100644
--- a/src/engine/rotation/golden.test.ts
+++ b/src/engine/rotation/golden.test.ts
@@ -162,7 +162,7 @@ describe("golden: weapon attacks (special table: 8% miss, 6.5% dodge, crit -2.4%
       race: "HUMAN",
       weapons: REAPER,
       bonus: { holySpellPower: 200 },
-      rotation: "paladin-holy",
+      rotation: "paladin-protection", // Phase 8: Holy is a healing rotation; Protection keeps the Holy Strike entry
     });
     near(r.ability("Holy Strike").hit, 242.56428571428572);
     near(r.ability("Holy Strike").expected, 212.680972125);
diff --git a/src/engine/rotation/mana.test.ts b/src/engine/rotation/mana.test.ts
new file mode 100644
index 0000000..2db17e3
--- /dev/null
+++ b/src/engine/rotation/mana.test.ts
@@ -0,0 +1,76 @@
+import { describe, expect, it } from "vitest";
+import type { ClassToken } from "@/data/types";
+import { runDamage } from "@/testkit/damage";
+import { treeFor } from "@/testkit/talents";
+import { manaModel } from "./analytical";
+
+const maxSpec = (t: ClassToken, spec: number) => {
+  const o: Record<string, number> = {};
+  for (const n of treeFor(t).nodes.values()) if (n.specIndex === spec) o[n.talent.name] = n.talent.maxRank;
+  return o;
+};
+
+describe("Phase 8 mana model (section 4.3)", () => {
+  it("M1 Holy priest, 300 bonus healing: no regeneration while casting, Spirit regeneration when idle", () => {
+    const d = runDamage({
+      classToken: "priest",
+      race: "HUMAN",
+      talents: maxSpec("priest", 1),
+      rotation: "priest-holy",
+      bonus: { healing: 300 },
+    });
+    const m = d.result.rotation.mana!;
+    expect(m.regenCasting).toBe(0);
+    expect(m.regenIdle).toBeCloseTo((12.5 + 137.5 / 4) / 2, 10); // Human priest Spirit 137.5
+    expect(m.spent).toBeCloseTo(250.98, 10); // Greater Heal 16.8/min x 603.5 + Renew 12/min x 410
+    expect(m.oomSeconds).toBeCloseTo(11.538768029325047, 8);
+    expect(m.sustainable).toBeCloseTo(0.08540818278717646, 10);
+    expect(m.sustainableHps).toBeCloseTo(d.result.rotation.effectiveHps * m.sustainable, 8);
+    expect(d.result.rotation.effectiveHps).toBeCloseTo(d.result.rotation.hps * 0.8, 8);
+  });
+  it("M2 synthetic: spent 100, returned 10, regen 20 casting / 40 idle, 3000 mana", () => {
+    const ctx = {
+      stats: { manaRegen: { mp5: { value: 0 }, spirit: { value: 40 }, whileCasting: { value: 50 } } },
+    } as never;
+    const m = manaModel(ctx, 3000, 100, 10, 50, 0);
+    expect(m.regenCasting).toBe(20);
+    expect(m.oomSeconds).toBeCloseTo(42.857142857142854, 10);
+    expect(m.sustainable).toBeCloseTo(0.36363636363636365, 12);
+    expect(m.dpm).toBeCloseTo(50 / 90, 12);
+  });
+  it("MP5 and mana buffs: Blessing of Wisdom 40, Mana Spring Totem 25 per 5 s; regeneration keeps a rotation going", () => {
+    const base = {
+      classToken: "priest" as const,
+      race: "HUMAN",
+      rotation: "priest-holy",
+      bonus: { healing: 300 },
+    };
+    const d = runDamage({
+      ...base,
+      buffIds: ["blessing_of_wisdom", "mana_spring_totem"],
+      bonus: { healing: 300, mp5: 35 },
+    });
+    expect(d.stats.manaRegen!.mp5.value).toBe(100);
+    expect(d.result.rotation.mana!.regenCasting).toBeCloseTo(20, 10);
+    const rich = runDamage({ ...base, bonus: { healing: 300, mp5: 5000 } });
+    expect(rich.result.rotation.mana!.oomSeconds).toBeNull();
+    expect(rich.result.rotation.mana!.sustainable).toBe(1);
+  });
+  it("damage rotations get DPM; rage and energy rotations have no mana model", () => {
+    const mage = runDamage({
+      classToken: "mage",
+      race: "HUMAN",
+      rotation: "mage-frost",
+      bonus: { spellPower: 300 },
+    });
+    const fb = mage.ability("Frostbolt");
+    expect(fb.dpm).toBeCloseTo(fb.expected / fb.cost, 10);
+    expect(fb.hpm).toBeNull();
+    expect(mage.result.rotation.mana!.dpm).toBeCloseTo(
+      mage.result.rotation.dps / mage.result.rotation.mana!.spent,
+      10,
+    );
+    const rogue = runDamage({ classToken: "rogue", race: "HUMAN", rotation: "rogue-combat" });
+    expect(rogue.result.rotation.mana).toBeNull();
+  });
+});
diff --git a/src/engine/rotation/rotation.test.ts b/src/engine/rotation/rotation.test.ts
index edc2527..d7a1086 100644
--- a/src/engine/rotation/rotation.test.ts
+++ b/src/engine/rotation/rotation.test.ts
@@ -71,7 +71,9 @@ describe("every rotation with its spec at max rank", () => {
         rotation: r.id,
       });
       const rot = d.result.rotation;
-      expect(Number.isFinite(rot.dps) && rot.dps > 0).toBe(true);
+      // Phase 8: healer rotations heal (no damage)
+      const out = r.role === "healer" ? rot.effectiveHps : rot.dps;
+      expect(Number.isFinite(out) && out > 0).toBe(true);
       for (const c of rot.casts) expect(Number.isFinite(c.dps) && c.perMinute >= 0).toBe(true);
       const expected = (reason: string) =>
         reason.endsWith("is the builder") || reason.endsWith("simulation only");
diff --git a/src/engine/rotation/types.ts b/src/engine/rotation/types.ts
index 64cf5c4..52674a3 100644
--- a/src/engine/rotation/types.ts
+++ b/src/engine/rotation/types.ts
@@ -12,12 +12,29 @@ export interface CastLine {
   damagePerMinute: number;
   dps: number;
   limit: CastLimit;
+  healingPerMinute: number; // Phase 8: raw healing and absorbs (before overheal)
+  hps: number; // Phase 8: effective healing per second (after overheal)
 }
 export interface WhiteLine {
   white: WhiteResult;
   swingsPerMinute: number; // white swings that happen (main hand: minus Heroic Strike swings)
   dps: number;
 }
+/** Phase 8: the analytical mana model of a mana rotation (section 4.3). Per second values. */
+export interface ManaModel {
+  max: number;
+  spent: number; // gross mana cost per second of the rotation
+  returned: number; // mana gained per second from the casts (Illumination, Water Shield ...)
+  regenCasting: number; // MP5 + Spirit regeneration x "while casting" % (inside the five-second rule)
+  regenIdle: number; // MP5 + full Spirit regeneration (outside the five-second rule)
+  net: number; // spent - returned - regenCasting (> 0: the mana pool drains)
+  oomSeconds: number | null; // from full mana with regeneration; null when the rotation never runs dry
+  sustainable: number; // share of the time the rotation can be cast forever (1 = mana never limits)
+  sustainableDps: number; // dps x sustainable
+  sustainableHps: number; // effective hps x sustainable
+  dpm: number; // damage per net mana (0 without damage)
+  hpm: number; // effective healing per net mana (0 without healing)
+}
 export interface RotationResult {
   rotation: SpecRotation;
   power: PowerKind | null;
@@ -30,4 +47,7 @@ export interface RotationResult {
   manaPerSecond: number; // mana spent per second (0 for rage/energy rotations)
   oomSeconds: number | null; // seconds until out of mana from full, ignoring regeneration; null if no mana is spent
   skipped: { ability: string; reason: string }[];
+  hps: number; // Phase 8: raw healing and absorbs per second (before overheal)
+  effectiveHps: number; // Phase 8: after overheal
+  mana: ManaModel | null; // Phase 8: null when the rotation spends no mana
 }
````

### 7.4 Diff D: Simulator healing

Files: `src/engine/sim/{engine,model,petModel,run,types}.ts`, `sim.test.ts`.

````diff
diff --git a/src/engine/sim/engine.ts b/src/engine/sim/engine.ts
index eefebfc..d34bcef 100644
--- a/src/engine/sim/engine.ts
+++ b/src/engine/sim/engine.ts
@@ -48,6 +48,7 @@ export const EV = {
   WAKE: 6,
   RAGE_TICK: 7,
   ENERGIZE_TICK: 8,
+  HOT_TICK: 9, // Phase 8: a: HoT id
 } as const;
 const SLOTS: readonly AttackSlot[] = ["mainHand", "offHand", "ranged"];
 const EPS = 1e-9;
@@ -62,6 +63,7 @@ export interface SourceAcc {
   misses: number;
   ticks: number;
   averaged: boolean;
+  healing: number; // Phase 8: effective healing and absorbs (after overheal)
 }
 export type Accumulator = Map<string, SourceAcc>;
 
@@ -72,6 +74,7 @@ export interface FightTrace {
 }
 export interface FightTotals {
   damage: number;
+  healing: number; // Phase 8
   idleSec: number;
   oomSec: number;
 }
@@ -89,6 +92,18 @@ interface Dot {
   critMult: number;
   schoolMask: number;
   pool: number; // Ignite: unticked damage
+  heal: boolean; // Phase 8: a periodic heal kept on one target ("dot" entry)
+}
+/** Phase 8: a periodic heal of a non-"dot" entry: every cast lands on another injured target and ticks on its own. */
+interface Hot {
+  entry: number;
+  source: string;
+  ticksLeft: number;
+  periodSec: number;
+  perTick: number;
+  crit: number;
+  critMult: number;
+  schoolMask: number;
 }
 interface BuffInstance {
   def: BuffDef;
@@ -156,6 +171,9 @@ export class Fight implements ConditionState {
   private isbUntil = -1;
   // stats
   private total = 0;
+  private totalHeal = 0;
+  private readonly hots = new Map<number, Hot>();
+  private hotId = 0;
   private idleSince = -1;
   private oomSince = -1;
   private idleSec = 0;
@@ -189,6 +207,7 @@ export class Fight implements ConditionState {
       critMult: 1,
       schoolMask: 1,
       pool: 0,
+      heal: false,
     });
     this.dots = model.entries.map((e) => dot(e.entry.ability));
     this.igniteSlot = this.dots.length;
@@ -291,6 +310,9 @@ export class Fight implements ConditionState {
           this.q.push(e.t + am.periodSec, EV.RAGE_TICK);
           break;
         }
+        case EV.HOT_TICK:
+          this.hotTick(e.a);
+          break;
         case EV.ENERGIZE_TICK: {
           const def = m.buffs[e.a]!;
           const pe = def.periodicEnergize!;
@@ -307,7 +329,7 @@ export class Fight implements ConditionState {
     if (this.idleSince >= 0) this.idleSec += this.T - this.idleSince;
     if (this.oomSince >= 0) this.oomSec += this.T - this.oomSince;
     for (const x of this.current.extraDps) this.deal(x.label, 1, x.dps * this.T, "hit", true);
-    return { damage: this.total, idleSec: this.idleSec, oomSec: this.oomSec };
+    return { damage: this.total, healing: this.totalHeal, idleSec: this.idleSec, oomSec: this.oomSec };
   }
 
   // ---- resources ----
@@ -323,7 +345,7 @@ export class Fight implements ConditionState {
   }
   private manaRate(atFsr: boolean): number {
     const base = this.model.spiritRegenPerSec * (1 + this.regenPct("mana") / 100);
-    return atFsr ? (base * this.castRegenPct()) / 100 : base;
+    return (atFsr ? (base * this.castRegenPct()) / 100 : base) + this.model.mp5PerSec; // Phase 8: MP5 always
   }
   private energyRate(): number {
     return ENERGY_PER_SECOND * (1 + this.regenPct("energy") / 100);
@@ -425,7 +447,7 @@ export class Fight implements ConditionState {
     if (!a.available) return null;
     if (this.cdReady[i]! > this.t + EPS) return null;
     if (a.category && (this.categoryReady.get(a.category) ?? 0) > this.t + EPS) return null;
-    if (se.requires >= 0 && !this.dots[se.requires]!.active) return null;
+    if (se.requires >= 0 && !this.dots[se.requires]!.active && !this.hotActive(se.requires)) return null;
     switch (e.kind) {
       case "nextSwing":
         if (this.queuedSwing >= 0 || !this.current.white.mainHand) return null;
@@ -621,7 +643,10 @@ export class Fight implements ConditionState {
     if (c.ticksLeft <= 0) this.endChannel();
     const p = c.part;
     if (!p) return;
-    if (p.kind === "periodic") {
+    if (p.heal) {
+      const crit = this.rng() * 100 < p.chances.crit; // Phase 8: Tranquility
+      this.heal(c.source, c.a.schoolMask, p.perHit * (crit ? p.critMultiplier : 1), crit);
+    } else if (p.kind === "periodic") {
       if (c.landed) {
         const crit = this.rng() * 100 < p.chances.crit;
         const dmg = p.perHit * (crit ? p.critMultiplier : 1);
@@ -655,6 +680,13 @@ export class Fight implements ConditionState {
     source: string,
     extraFactor = 1,
   ): { landed: boolean; crit: boolean } {
+    if (p.heal || p.absorb) {
+      // Phase 8: heals never miss; absorbs never crit and have no range
+      const crit = p.heal === true && this.rng() * 100 < p.chances.crit;
+      const base = p.range ? p.range[0] + this.rng() * (p.range[1] - p.range[0]) : p.perHit;
+      this.heal(source, a.schoolMask, base * (crit ? p.critMultiplier : 1), crit);
+      return { landed: true, crit };
+    }
     if (this.rng() * 100 >= p.chances.land) {
       this.miss(source, a.schoolMask);
       return { landed: false, crit: false };
@@ -689,7 +721,7 @@ export class Fight implements ConditionState {
     let firstCrit = false;
     let sawDirect = false;
     for (const p of parts) {
-      if (p.kind !== "direct") continue;
+      if (p.kind !== "direct" || p.heal || p.absorb) continue;
       for (let k = 0; k < p.count; k++) {
         const r = this.direct(a, p, src, execFactor);
         if (!sawDirect) {
@@ -699,7 +731,18 @@ export class Fight implements ConditionState {
         }
       }
     }
-    const periodic = parts.find((p) => p.kind === "periodic");
+    // Phase 8: heals (direct heals and absorbs, then a periodic heal), extras and mana returned by talents
+    for (const p of parts)
+      if (p.kind === "direct" && (p.heal || p.absorb))
+        for (let k = 0; k < p.count; k++) this.direct(a, p, src);
+    const hot = parts.find((p) => p.kind === "periodic" && p.heal);
+    if (hot) {
+      if (e.kind === "dot") this.applyDot(i, a, hot);
+      else this.applyHot(i, a, hot);
+    }
+    for (const x of a.healExtras) this.heal(x.label, a.schoolMask, x.value, false);
+    if (a.manaReturn > 0 && this.model.power === "mana") this.gain(a.manaReturn, a.key);
+    const periodic = parts.find((p) => p.kind === "periodic" && !p.heal);
     if (periodic) {
       if (!sawDirect) {
         landed = this.rng() * 100 < periodic.chances.land;
@@ -741,6 +784,7 @@ export class Fight implements ConditionState {
     d.critMult = p.critMultiplier;
     d.schoolMask = a.schoolMask;
     d.source = a.key;
+    d.heal = p.heal === true;
     d.expires = this.t + period * p.count;
     this.q.push(this.t + period, EV.TICK, i, d.gen);
   }
@@ -754,6 +798,9 @@ export class Fight implements ConditionState {
       this.deal("Ignite", 4, dmg, "tick");
     } else if (slot === this.deepWoundsSlot) {
       this.deal("Deep Wounds", 1, d.perTick, "tick");
+    } else if (d.heal) {
+      const crit = this.rng() * 100 < d.crit;
+      this.heal(d.source, d.schoolMask, d.perTick * (crit ? d.critMult : 1), crit, true);
     } else {
       const crit = this.rng() * 100 < d.crit;
       this.deal(d.source, d.schoolMask, d.perTick * (crit ? d.critMult : 1), crit ? "tickCrit" : "tick");
@@ -762,6 +809,39 @@ export class Fight implements ConditionState {
     if (d.ticksLeft > 0) this.q.push(this.t + d.periodSec, EV.TICK, slot, gen);
     else d.active = false;
   }
+  /** Phase 8: a HoT on a new target (count = ticks x targets: the targets' ticks are spread over the period). */
+  private applyHot(i: number, a: AbilityResult, p: DamagePart): void {
+    const ticks = Math.max(1, a.healTicks);
+    const targets = Math.max(1, Math.round(p.count / ticks));
+    const period = a.periodSec > 0 ? a.periodSec : a.durationSec / ticks;
+    for (let k = 0; k < targets; k++) {
+      const id = ++this.hotId;
+      this.hots.set(id, {
+        entry: i,
+        source: a.key,
+        ticksLeft: ticks,
+        periodSec: period,
+        perTick: p.perHit,
+        crit: p.chances.crit,
+        critMult: p.critMultiplier,
+        schoolMask: a.schoolMask,
+      });
+      this.q.push(this.t + period, EV.HOT_TICK, id);
+    }
+  }
+  private hotTick(id: number): void {
+    const h = this.hots.get(id);
+    if (!h) return;
+    h.ticksLeft--;
+    const crit = this.rng() * 100 < h.crit;
+    this.heal(h.source, h.schoolMask, h.perTick * (crit ? h.critMult : 1), crit, true);
+    if (h.ticksLeft > 0) this.q.push(this.t + h.periodSec, EV.HOT_TICK, id);
+    else this.hots.delete(id);
+  }
+  private hotActive(entry: number): boolean {
+    for (const h of this.hots.values()) if (h.entry === entry) return true;
+    return false;
+  }
   private afterPeriodic(source: string): void {
     const pr = this.model.procs;
     if (pr.nightfallPct > 0 && pr.nightfallSpells.has(source) && this.rng() * 100 < pr.nightfallPct) {
@@ -926,6 +1006,7 @@ export class Fight implements ConditionState {
         misses: 0,
         ticks: 0,
         averaged: false,
+        healing: 0,
       };
       this.acc.set(source, a);
     }
@@ -949,6 +1030,17 @@ export class Fight implements ConditionState {
     this.log(source, outcome, dmg);
     return dmg;
   }
+  /** Phase 8: effective healing (raw x (1 - overheal)); counted like hits/ticks of the source. */
+  private heal(source: string, mask: number, raw: number, crit: boolean, tick = false): void {
+    const amount = raw * (1 - this.model.overheal);
+    const a = this.count(source, mask);
+    a.healing += amount;
+    if (tick) a.ticks++;
+    else a.hits++;
+    if (crit) a.crits++;
+    this.totalHeal += amount;
+    this.log(source, crit ? "healCrit" : "heal", amount);
+  }
   private miss(source: string, mask: number): void {
     this.count(source, mask).misses++;
     this.log(source, "miss", 0);
diff --git a/src/engine/sim/model.ts b/src/engine/sim/model.ts
index 2f0e4c2..96df0e1 100644
--- a/src/engine/sim/model.ts
+++ b/src/engine/sim/model.ts
@@ -1,5 +1,6 @@
 import type { AttackSlot, ClassToken, RotationEntry, SpecRotation, Spell } from "@/data/types";
 import {
+  DEFAULT_HEAL_SETTINGS,
   evaluateAbility,
   evaluateWhite,
   learn,
@@ -13,7 +14,6 @@ import {
 import { WINDFURY } from "@/engine/combat";
 import { evaluateDamage, prepareDamage, selfApplied, type Prepared } from "@/engine/rotation";
 import { evaluateTarget, mapAura, type RankedTalent } from "@/engine/stats";
-import { SPIRIT_REGEN, REGEN_TICK_SEC } from "./constants";
 import { activeProcs, SIM_PROC_TALENTS, type ActiveProcs } from "./procs";
 import type { SimInput } from "./types";
 
@@ -82,6 +82,8 @@ export interface FightModel {
   maxMana: number;
   spiritRegenPerSec: number; // outside the five-second rule
   castRegenPct: number; // talents (aura 134): % of Spirit regeneration while casting
+  mp5PerSec: number; // Phase 8: MP5 / 5, also inside the five-second rule
+  overheal: number; // Phase 8: share of healing wasted (0..0.9)
   classSet: number; // spell family set (charge buffs match casts by family mask)
   focus: { max: number; perSecond: number } | null; // Phase 6: pet focus (null for the player)
   sourcePrefix: string; // Phase 6: "" for the player, "<pet name>: " for a pet's damage sources and log lines
@@ -235,6 +237,7 @@ export function buildModel(input: SimInput): SimModel {
       spellMods: p.assembled.mapping.spellMods,
       selfBuffs: p.selfBuffs,
       handlers: p.handlers.filter((h) => !simHandled(h.handler.spellId)),
+      heal: input.heal,
     });
     const ctx = r.ctx;
     const melee = rotation.melee;
@@ -282,18 +285,8 @@ export function buildModel(input: SimInput): SimModel {
   const first = base.abilities.find((a): a is AbilityResult => a.available && a.power !== null);
   const power: PowerKind | null =
     first?.power ?? (prepared.stats.mana && prepared.stats.mana.value > 0 ? "mana" : null);
-  const spirit = SPIRIT_REGEN[prepare.classToken];
-  const castRegenPct = prepare.talents.reduce((sum, t) => {
-    const vals = t.talent.ranks[t.rank - 1]?.values ?? [];
-    return (
-      sum +
-      t.talent.effects.reduce(
-        (s, e, pos) =>
-          s + (e.effect === APPLY_AURA && e.aura === AURA_REGEN_WHILE_CASTING ? (vals[pos] ?? 0) : 0),
-        0,
-      )
-    );
-  }, 0);
+  // Phase 8: Spirit, MP5 and "while casting" come from the stat engine (talents with aura 134 included)
+  const regen = prepared.stats.manaRegen;
   const averaged = prepared.handlers
     .filter((h) => !simHandled(h.handler.spellId) && (h.handler.rotation || h.handler.ability))
     .map((h) => `${h.args.label}: ${h.handler.modeled}`);
@@ -308,8 +301,10 @@ export function buildModel(input: SimInput): SimModel {
     procs,
     prepared,
     maxMana: prepared.stats.mana?.value ?? 0,
-    spiritRegenPerSec: (spirit.flat + spirit.perSpirit * prepared.stats.primary.spi.value) / REGEN_TICK_SEC,
-    castRegenPct,
+    spiritRegenPerSec: regen?.spirit.value ?? 0,
+    castRegenPct: regen?.whileCasting.value ?? 0,
+    mp5PerSec: (regen?.mp5.value ?? 0) / 5,
+    overheal: Math.min(90, Math.max(0, (input.heal ?? DEFAULT_HEAL_SETTINGS).overhealPct)) / 100,
     classSet: book.classSet,
     focus: null,
     sourcePrefix: "",
diff --git a/src/engine/sim/petModel.ts b/src/engine/sim/petModel.ts
index 53b9df3..0a35604 100644
--- a/src/engine/sim/petModel.ts
+++ b/src/engine/sim/petModel.ts
@@ -91,6 +91,8 @@ export function buildPetModel(input: SimInput, owner: SimModel): FightModel | nu
     maxMana: 0,
     spiritRegenPerSec: 0,
     castRegenPct: 0,
+    mp5PerSec: 0,
+    overheal: 0,
     classSet: owner.classSet,
     focus: pet.config.focus ? { max: pet.config.focus.max, perSecond: base.focusPerSecond ?? 0 } : null,
     sourcePrefix: `${pet.info.name}: `,
diff --git a/src/engine/sim/run.ts b/src/engine/sim/run.ts
index 44fc064..2214bd3 100644
--- a/src/engine/sim/run.ts
+++ b/src/engine/sim/run.ts
@@ -71,6 +71,7 @@ export function runSim(input: SimInput, config: SimConfig, opts: RunOptions = {}
   const petAcc: Accumulator = new Map();
   const dps = new Float64Array(n);
   const petDps = new Float64Array(n);
+  const hps = new Float64Array(n);
   const trace: FightTrace = { log: [], logLimit: config.logLimit, timeline: [] };
   const petTrace: FightTrace = { log: [], logLimit: config.logLimit, timeline: [] };
   let idle = 0;
@@ -96,6 +97,7 @@ export function runSim(input: SimInput, config: SimConfig, opts: RunOptions = {}
       : 0;
     dps[i] = (r.damage + pet) / config.fightSec;
     petDps[i] = pet / config.fightSec;
+    hps[i] = r.healing / config.fightSec;
     idle += r.idleSec;
     oom += r.oomSec;
     if (opts.onProgress && ((i + 1) % every === 0 || i + 1 === n)) opts.onProgress(i + 1, n);
@@ -118,8 +120,10 @@ export function runSim(input: SimInput, config: SimConfig, opts: RunOptions = {}
       ticks: s.ticks / n,
       averaged: s.averaged,
       pet,
+      healing: s.healing / n,
+      hps: s.healing / n / config.fightSec,
     }))
-    .filter((s) => s.damage > 0 || s.casts > 0)
+    .filter((s) => s.damage > 0 || s.casts > 0 || s.healing > 0)
     .sort((a, b) => b.damage - a.damage || a.key.localeCompare(b.key));
   const power = model.power;
   return {
@@ -127,6 +131,7 @@ export function runSim(input: SimInput, config: SimConfig, opts: RunOptions = {}
     rotationLabel: input.rotation.label,
     power,
     dps: summarize(dps),
+    hps: summarize(hps),
     pet: petModel && input.pet ? { name: input.pet.info.name, dps: summarize(petDps) } : null,
     sources,
     idleSec: idle / n,
diff --git a/src/engine/sim/sim.test.ts b/src/engine/sim/sim.test.ts
index 4d3bf8f..e84436b 100644
--- a/src/engine/sim/sim.test.ts
+++ b/src/engine/sim/sim.test.ts
@@ -312,3 +312,45 @@ describe("mechanics (section 4.4)", () => {
     expect(shots).toBeLessThan(180 / 2.9 - aimed * 0.5);
   });
 });
+
+describe("Phase 8: healing in the simulator (section 8.4)", () => {
+  // Heal casts sample the evaluator's heal parts (crit roll, uniform range); HoTs tick per target; overheal is a factor.
+  const HEALERS: [ClassToken, number, string, string][] = [
+    ["priest", 1, "priest-holy", "HUMAN"],
+    ["priest", 0, "priest-discipline", "HUMAN"],
+    ["paladin", 0, "paladin-holy", "HUMAN"],
+    ["shaman", 2, "shaman-restoration", "ORC"],
+    ["druid", 2, "druid-restoration", "TAUREN"],
+  ];
+  for (const [token, spec, id, race] of HEALERS)
+    it(`S-H ${id}: simulated HPS within 3% of the analytical HPS (unlimited mana, 200 x 180 s)`, () => {
+      const s: SimScenario = {
+        classToken: token,
+        race,
+        talents: maxed(token, spec),
+        rotation: id,
+        bonus: { healing: 300 },
+      };
+      const analytical = runDamage(s).result.rotation.effectiveHps;
+      const r = sim(s, { iterations: 200 });
+      expect(r.dps.mean).toBe(0);
+      expect(Math.abs(r.hps.mean / analytical - 1)).toBeLessThan(0.03);
+    });
+  it("overheal scales the simulated healing; real mana cuts HPS; MP5 regenerates inside the five-second rule", () => {
+    const s: SimScenario = {
+      classToken: "priest",
+      race: "HUMAN",
+      rotation: "priest-holy",
+      bonus: { healing: 300 },
+    };
+    const a = sim(s, { iterations: 50 });
+    const b = sim({ ...s, heal: { overhealPct: 0, targets: 3 } }, { iterations: 50 });
+    expect(a.hps.mean / b.hps.mean).toBeCloseTo(0.8, 10); // same seed, same casts
+    expect(source(a, "Greater Heal").healing).toBeGreaterThan(0);
+    const oom = sim(s, { iterations: 50, unlimitedMana: false });
+    expect(oom.hps.mean).toBeLessThan(a.hps.mean * 0.3);
+    expect(oom.oomSec).toBeGreaterThan(100);
+    const m = buildModel(simInput({ ...s, bonus: { healing: 300, mp5: 50 } }));
+    expect(m.mp5PerSec).toBe(10);
+  });
+});
diff --git a/src/engine/sim/types.ts b/src/engine/sim/types.ts
index 411a8bb..fa81988 100644
--- a/src/engine/sim/types.ts
+++ b/src/engine/sim/types.ts
@@ -1,5 +1,5 @@
 import type { School, SpecRotation, TargetsFile } from "@/data/types";
-import type { PowerKind } from "@/engine/abilities";
+import type { HealSettings, PowerKind } from "@/engine/abilities";
 import type { PetSetup } from "@/engine/pets";
 import type { PrepareArgs } from "@/engine/rotation";
 import type { TargetInput } from "@/engine/stats";
@@ -12,6 +12,7 @@ export interface SimInput {
   target: TargetInput; // presetTarget(...) incl. debuffs
   armorFormula: TargetsFile["armorFormula"];
   pet?: PetSetup | null; // Phase 6: the active pet (resolvePet), simulated as its own actor
+  heal?: HealSettings; // Phase 8: overheal and injured targets (default DEFAULT_HEAL_SETTINGS)
 }
 
 export interface SimConfig {
@@ -52,12 +53,26 @@ export interface SimSource {
   ticks: number; // periodic ticks per fight
   averaged: boolean; // expected-value damage from the analytical model (not sampled)
   pet: boolean; // Phase 6: a damage source of the pet (key "<pet name>: <source>")
+  healing: number; // Phase 8: mean effective healing and absorbs per fight (after overheal)
+  hps: number; // Phase 8
 }
 
 export interface SimLogLine {
   t: number;
   source: string;
-  outcome: "hit" | "crit" | "glance" | "miss" | "tick" | "tickCrit" | "cast" | "buff" | "fade" | "gain";
+  outcome:
+    | "hit"
+    | "crit"
+    | "glance"
+    | "miss"
+    | "tick"
+    | "tickCrit"
+    | "cast"
+    | "buff"
+    | "fade"
+    | "gain"
+    | "heal"
+    | "healCrit";
   damage: number;
   resource: number | null;
 }
@@ -67,6 +82,7 @@ export interface SimResult {
   rotationLabel: string;
   power: PowerKind | null;
   dps: Summary; // player + pet
+  hps: Summary; // Phase 8: effective healing per second of the player (after overheal)
   pet: { name: string; dps: Summary } | null; // Phase 6: the pet's share
   sources: SimSource[]; // sorted by damage
   idleSec: number; // mean seconds per fight with nothing to do (out of resource, waiting for cooldowns)
````

### 7.5 Diff E: Leveling engine and state (URL tag 9, derive, insight, testkit)

Files: new `src/engine/leveling/*`, `src/state/*` (new `healing.test.ts`), `src/testkit/{damage,sim}.ts`.

````diff
diff --git a/src/engine/leveling/index.ts b/src/engine/leveling/index.ts
new file mode 100644
index 0000000..b8614e4
--- /dev/null
+++ b/src/engine/leveling/index.ts
@@ -0,0 +1,152 @@
+// Phase 8 leveling model (section 4.4). Pure arithmetic on numbers the damage engine already computed.
+import type { PowerKind } from "@/engine/abilities";
+
+/**
+ * Food and drink by required level: the best vendor/conjured item a player can use, and the SpellEffect value of its
+ * "Food" (aura 84 MOD_REGEN, health) or "Drink" (aura 85 MOD_POWER_REGEN, mana) spell, per 5 seconds while sitting.
+ * src: SpellEffect (Forever 1.60.1.71139) of the spells named; items' RequiredLevel from ItemSparse; the item -> spell
+ * link (ItemEffect) is not exported, so it is the Classic one (Refreshing Spring Water 159 -> 430 ...). [VERIFY Q88]
+ */
+export const REST_TIERS: readonly {
+  level: number;
+  food: number;
+  foodSpell: number;
+  drink: number;
+  drinkSpell: number;
+  items: string;
+}[] = [
+  {
+    level: 1,
+    food: 17,
+    foodSpell: 433,
+    drink: 42,
+    drinkSpell: 430,
+    items: "Tough Jerky, Refreshing Spring Water",
+  },
+  { level: 5, food: 58, foodSpell: 434, drink: 104, drinkSpell: 431, items: "Haunch of Meat, Ice Cold Milk" },
+  { level: 15, food: 115, foodSpell: 435, drink: 174, drinkSpell: 432, items: "Mutton Chop, Melon Juice" },
+  {
+    level: 25,
+    food: 162,
+    foodSpell: 1127,
+    drink: 249,
+    drinkSpell: 1133,
+    items: "Wild Hog Shank, Sweet Nectar",
+  },
+  {
+    level: 35,
+    food: 232,
+    foodSpell: 1129,
+    drink: 332,
+    drinkSpell: 1135,
+    items: "Cured Ham Steak, Moonberry Juice",
+  },
+  {
+    level: 45,
+    food: 358,
+    foodSpell: 1131,
+    drink: 489,
+    drinkSpell: 1137,
+    items: "Roasted Quail, Morning Glory Dew",
+  },
+  {
+    level: 55,
+    food: 358,
+    foodSpell: 1131,
+    drink: 700,
+    drinkSpell: 22734,
+    items: "Conjured Cinnamon Roll, Conjured Crystal Water",
+  },
+];
+/** Seconds between two kills spent finding and pulling the next mob. [assumption, Q89] */
+export const PULL_SEC = 10;
+
+export function restTier(level: number) {
+  let t = REST_TIERS[0]!;
+  for (const x of REST_TIERS) if (x.level <= level) t = x;
+  return t;
+}
+
+/** A heal spell used between pulls (raw numbers: no overheal, the player heals exactly the damage taken). */
+export interface SelfHeal {
+  name: string;
+  perCast: number; // expected healing per cast (one target)
+  cost: number; // mana
+  castSec: number; // time per cast (cast time or GCD)
+}
+export interface LevelingInput {
+  level: number;
+  mob: { level: number; health: number; autoAttackDps: number };
+  armorFormula: { base: number; perLevel: number; cap: number };
+  dps: number; // owner + pet vs the same-level mob
+  power: PowerKind | null; // resource of the leveling rotation
+  mana: {
+    max: number;
+    spent: number; // mana per second while fighting, net of mana returned by casts
+    regenCasting: number; // per second while fighting
+    regenIdle: number; // per second out of combat (Spirit + MP5)
+  } | null;
+  armor: number; // player armor
+  maxHealth: number;
+  selfHeal: SelfHeal | null; // null: eat to recover health
+}
+export interface LevelingResult {
+  ttk: number; // seconds to kill one mob
+  manaPerKill: number | null; // mana spent per kill net of regeneration (null: no mana)
+  killsPerBar: number | null; // kills on a full mana bar (null: no mana or mana never runs out)
+  damageTakenPerKill: number;
+  armorReduction: number; // % of the mob's melee damage removed by armor
+  killsPerLife: number | null; // kills before health runs out without resting (null: no damage taken)
+  selfHeal: { name: string; casts: number; mana: number; seconds: number } | null;
+  eatSec: number; // seconds eating per kill (0 with a self-heal)
+  drinkSec: number; // seconds drinking per kill
+  downtimeSec: number; // healing casts + max(eating, drinking)
+  cycleSec: number; // ttk + downtime + PULL_SEC
+  killsPerHour: number;
+  rest: (typeof REST_TIERS)[number];
+}
+
+/**
+ * One pull of a same-level mob (section 4.4): fight for ttk = health / dps, take its auto-attack damage reduced by your
+ * armor, spend mana net of in-combat regeneration, then recover: heal yourself (if a self-heal is chosen) and eat/drink
+ * at the same time (downtime = the longer of the two, drinking also gets out-of-combat regeneration). Kills per hour =
+ * 3600 / (ttk + downtime + PULL_SEC). The mob always hits (no avoidance) and attacks you, not your pet. [VERIFY Q89]
+ */
+export function levelingEstimate(x: LevelingInput): LevelingResult | null {
+  if (x.dps <= 0) return null;
+  const rest = restTier(x.level);
+  const ttk = x.mob.health / x.dps;
+  const k = x.armor / (x.armor + x.armorFormula.base + x.armorFormula.perLevel * x.mob.level);
+  const dr = Math.min(x.armorFormula.cap, Math.max(0, k));
+  const damageTakenPerKill = x.mob.autoAttackDps * (1 - dr) * ttk;
+  const m = x.mana;
+  const manaPerKill = m ? Math.max(0, (m.spent - m.regenCasting) * ttk) : null;
+  let healMana = 0;
+  let healSec = 0;
+  let selfHeal: LevelingResult["selfHeal"] = null;
+  if (x.selfHeal && m && x.selfHeal.perCast > 0) {
+    const casts = damageTakenPerKill / x.selfHeal.perCast;
+    healMana = casts * x.selfHeal.cost;
+    healSec = casts * x.selfHeal.castSec;
+    selfHeal = { name: x.selfHeal.name, casts, mana: healMana, seconds: healSec };
+  }
+  const eatSec = selfHeal ? 0 : damageTakenPerKill / (rest.food / 5);
+  const drinkSec = m ? ((manaPerKill ?? 0) + healMana) / (rest.drink / 5 + m.regenIdle) : 0;
+  const downtimeSec = healSec + Math.max(eatSec, drinkSec);
+  const cycleSec = ttk + downtimeSec + PULL_SEC;
+  return {
+    ttk,
+    manaPerKill,
+    killsPerBar: m && manaPerKill && manaPerKill > 0 ? m.max / manaPerKill : null,
+    damageTakenPerKill,
+    armorReduction: dr * 100,
+    killsPerLife: damageTakenPerKill > 0 ? x.maxHealth / damageTakenPerKill : null,
+    selfHeal,
+    eatSec,
+    drinkSec,
+    downtimeSec,
+    cycleSec,
+    killsPerHour: 3600 / cycleSec,
+    rest,
+  };
+}
diff --git a/src/engine/leveling/leveling.test.ts b/src/engine/leveling/leveling.test.ts
new file mode 100644
index 0000000..a410214
--- /dev/null
+++ b/src/engine/leveling/leveling.test.ts
@@ -0,0 +1,72 @@
+import { describe, expect, it } from "vitest";
+import { targets } from "@/testkit/stats";
+import { PULL_SEC, REST_TIERS, levelingEstimate, restTier, type LevelingInput } from ".";
+
+// Phase 8 leveling goldens (section 8.3): independent Python (plan section 8), same explicit inputs.
+const near = (a: number | null | undefined, b: number) => expect(a).toBeCloseTo(b, 6);
+const mob = (level: number) => {
+  const r = targets.levels.find((l) => l.level === level)!;
+  return { level: r.level, health: r.health, autoAttackDps: r.autoAttackDps };
+};
+const input = (
+  level: number,
+  dps: number,
+  mana: LevelingInput["mana"],
+  armor: number,
+  maxHealth: number,
+): LevelingInput => ({
+  level,
+  mob: mob(level),
+  armorFormula: targets.armorFormula,
+  dps,
+  power: mana ? "mana" : "rage",
+  mana,
+  armor,
+  maxHealth,
+  selfHeal: null,
+});
+
+describe("leveling model", () => {
+  it("rest tiers follow the required levels of food and drink", () => {
+    expect(REST_TIERS.map((t) => t.level)).toEqual([1, 5, 15, 25, 35, 45, 55]);
+    expect(restTier(4).drink).toBe(42);
+    expect(restTier(20).drinkSpell).toBe(432);
+    expect(restTier(60).drink).toBe(700);
+    expect(PULL_SEC).toBe(10);
+  });
+  it("L20 / L40 / L60 with explicit inputs", () => {
+    const l20 = levelingEstimate(
+      input(20, 40, { max: 800, spent: 30, regenCasting: 2, regenIdle: 8 }, 100, 600),
+    )!;
+    near(l20.ttk, 15.725);
+    near(l20.manaPerKill, 440.3);
+    near(l20.killsPerBar, 1.8169429934135817);
+    near(l20.damageTakenPerKill, 256.71786064431814);
+    near(l20.eatSec, 11.161646114970354);
+    near(l20.drinkSec, 10.287383177570094);
+    near(l20.killsPerHour, 97.59629511393688);
+    const l40 = levelingEstimate(
+      input(40, 90, { max: 1800, spent: 60, regenCasting: 4, regenIdle: 14 }, 300, 1500),
+    )!;
+    near(l40.ttk, 22.011111111111113);
+    near(l40.downtimeSec, 15.331122166943063);
+    near(l40.killsPerHour, 76.04204007141348);
+    const l60 = levelingEstimate(
+      input(60, 200, { max: 4000, spent: 100, regenCasting: 6, regenIdle: 22 }, 600, 3500),
+    )!;
+    near(l60.armorReduction, 9.836065573770492);
+    near(l60.killsPerHour, 74.31927392303277);
+  });
+  it("a self-heal replaces eating; rage classes only eat", () => {
+    const x = input(60, 200, { max: 4000, spent: 100, regenCasting: 6, regenIdle: 22 }, 600, 3500);
+    const h = levelingEstimate({ ...x, selfHeal: { name: "Heal", perCast: 1000, cost: 300, castSec: 2.5 } })!;
+    near(h.eatSec, 0);
+    near(h.drinkSec, 14.866869090562384);
+    near(h.downtimeSec, 17.840892362821606);
+    near(h.killsPerHour, 72.4843515082969);
+    const rage = levelingEstimate(input(60, 200, null, 600, 3500))!;
+    expect([rage.manaPerKill, rage.killsPerBar, rage.drinkSec]).toEqual([null, null, 0]);
+    near(rage.downtimeSec, 16.61465515228615);
+    expect(levelingEstimate({ ...x, dps: 0 })).toBeNull();
+  });
+});
diff --git a/src/state/charCode.test.ts b/src/state/charCode.test.ts
index 0cb6639..36b3d0b 100644
--- a/src/state/charCode.test.ts
+++ b/src/state/charCode.test.ts
@@ -71,7 +71,7 @@ describe("character payload", () => {
   });
   it("skips unknown tags, rejects bad ones", () => {
     const known = encodeCharacterBytes(WARRIOR_B);
-    const withUnknown = Uint8Array.from([...known, 9, 2, 1, 2]);
+    const withUnknown = Uint8Array.from([...known, 10, 2, 1, 2]); // Phase 8: tag 9 is the heal record
     expect(decodeCharacterBytes(withUnknown)).toEqual(WARRIOR_B);
     expect(decodeCharacterBytes(Uint8Array.from([2, 1, 5]))).toBeNull(); // weapons need 4 varints
     expect(decodeCharacterBytes(Uint8Array.from([4, 1, 1, 1, 1, 2]))).toBeNull(); // tag order
diff --git a/src/state/charCode.ts b/src/state/charCode.ts
index 0ebb1d3..008126a 100644
--- a/src/state/charCode.ts
+++ b/src/state/charCode.ts
@@ -1,4 +1,5 @@
 import type { TargetPresetId } from "@/data/types";
+import { DEFAULT_HEAL_SETTINGS } from "@/engine/abilities/types";
 import { NO_PET, type PetChoice } from "@/engine/pets/types";
 import { CONDITION_TYPES } from "@/engine/rotation/conditions";
 
@@ -29,6 +30,9 @@ export const BONUS_KEYS = [
   "spellCrit",
   "haste",
   "weaponSkill",
+  "healing", // Phase 8
+  "mp5", // Phase 8
+  "armor", // Phase 8
 ] as const;
 export type BonusKey = (typeof BONUS_KEYS)[number];
 /** Percent fields keep two decimals in the URL (value x 100). */
@@ -73,6 +77,13 @@ export interface SimCode {
   seed: number;
   unlimitedMana: boolean;
 }
+/** Phase 8: healing and leveling settings (tag 9), omitted when they are the defaults. */
+export interface HealCode {
+  overhealPct: number; // 0..90
+  targets: number; // 1..5
+  selfHeal: boolean; // leveling: self-heal between pulls
+}
+export const DEFAULT_HEAL_CODE: HealCode = { ...DEFAULT_HEAL_SETTINGS, selfHeal: false };
 export interface CharacterCode {
   raceId: number | null; // null = the class's default race
   weapons: { mainHand: number; offHand: number; ranged: number; ammo: number }; // item ids, 0 = empty
@@ -82,6 +93,7 @@ export interface CharacterCode {
   rotation?: RotationCode; // Phase 5; absent = default rotation (spec with the most points)
   sim?: SimCode; // Phase 5; absent = DEFAULT_SIM_CODE
   pet?: PetChoice; // Phase 6; absent = NO_PET (no pet, scaling on)
+  heal?: HealCode; // Phase 8; absent = DEFAULT_HEAL_CODE
 }
 
 export const TAG = {
@@ -93,6 +105,7 @@ export const TAG = {
   rotation: 6,
   sim: 7,
   pet: 8,
+  heal: 9, // Phase 8
 } as const;
 export const DEFAULT_SIM_CODE: SimCode = { fightSec: 180, iterations: 1000, seed: 1, unlimitedMana: true };
 /** Entry head bits above the kind (kind < 16). */
@@ -189,6 +202,9 @@ export function encodeCharacterBytes(c: CharacterCode): number[] {
   const p = c.pet;
   if (p && (p.family !== NO_PET.family || p.sacrifice !== NO_PET.sacrifice || p.scaling !== NO_PET.scaling))
     record(TAG.pet, [p.family, p.sacrifice, p.scaling ? 0 : 1].flatMap(varint));
+  const h = c.heal;
+  if (h && JSON.stringify(h) !== JSON.stringify(DEFAULT_HEAL_CODE))
+    record(TAG.heal, [h.overhealPct, h.targets, h.selfHeal ? 1 : 0].flatMap(varint));
   return out;
 }
 
@@ -331,6 +347,10 @@ export function decodeCharacterBytes(bytes: Uint8Array): CharacterCode | null {
         if (v.length !== 3 || v[2]! > 1) return null;
         c.pet = { family: v[0]!, sacrifice: v[1]!, scaling: v[2] === 0 };
         break;
+      case TAG.heal:
+        if (v.length !== 3 || v[2]! > 1) return null;
+        c.heal = { overhealPct: v[0]!, targets: v[1]!, selfHeal: v[2] === 1 };
+        break;
       default:
         break; // unknown tag from a newer version: ignore
     }
diff --git a/src/state/character.ts b/src/state/character.ts
index 4fd8de1..4ebbffd 100644
--- a/src/state/character.ts
+++ b/src/state/character.ts
@@ -3,7 +3,13 @@ import { buffsFile, getClassInfo, loadWeapons, petsManual } from "@/data";
 import type { ClassToken, MagicSchool, PetFile, TargetPresetId, WeaponsFile } from "@/data/types";
 import { NO_PET, defaultPet, type PetChoice } from "@/engine/pets";
 import { EMPTY_BONUS, ammoFor, weaponsForSlot, type BonusStats } from "@/engine/stats";
-import { BONUS_SCALE, type CharacterCode, type CustomTarget } from "./charCode";
+import {
+  BONUS_SCALE,
+  DEFAULT_HEAL_CODE,
+  type CharacterCode,
+  type CustomTarget,
+  type HealCode,
+} from "./charCode";
 
 export type WeaponSlotKey = "mainHand" | "offHand" | "ranged" | "ammo";
 export interface WeaponIds {
@@ -38,8 +44,22 @@ export const BONUS_LIMITS: Record<keyof BonusStats, [number, number]> = {
   spellCrit: [0, 100],
   haste: [0, 100],
   weaponSkill: [0, 100],
+  healing: [0, 3000],
+  mp5: [0, 500],
+  armor: [0, 20000],
 };
 export const CUSTOM_LIMITS = { level: [1, 63], armor: [0, 20000], resist: [0, 1000] } as const;
+/** Phase 8: Healing panel limits (also applied to URL values). */
+export const HEAL_LIMITS = { overhealPct: [0, 90], targets: [1, 5] } as const;
+export function clampHeal(h: HealCode): HealCode {
+  const c = (v: number, [lo, hi]: readonly [number, number]) =>
+    Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : lo;
+  return {
+    overhealPct: c(h.overhealPct, HEAL_LIMITS.overhealPct),
+    targets: c(h.targets, HEAL_LIMITS.targets),
+    selfHeal: h.selfHeal,
+  };
+}
 
 export function clampBonus(key: keyof BonusStats, v: number): number {
   if (!Number.isFinite(v)) return 0;
@@ -57,7 +77,10 @@ export interface CharacterState {
   custom: CustomTarget;
   weapons: WeaponsFile | null; // lazy weapons.json
   pet: PetChoice; // Phase 6: active pet, sacrificed demon, owner scaling (URL tag 8)
+  heal: { overhealPct: number; targets: number }; // Phase 8: Healing panel (URL tag 9)
+  selfHeal: boolean; // Phase 8: leveling panel "self-heal between pulls" (URL tag 9)
   setRace(id: number): void;
+  setHeal(patch: Partial<HealCode>): void; // Phase 8
   setPet(patch: Partial<PetChoice>): void;
   /** Phase 6: the pet of a link, checked against pets/<class>.json (false if something was dropped). */
   applyPet(code: PetChoice | undefined, file: PetFile | null): boolean;
@@ -152,7 +175,7 @@ export function petFromCode(
 
 export type CharacterValues = Pick<
   CharacterState,
-  "raceId" | "bonus" | "buffIds" | "weaponIds" | "target" | "custom"
+  "raceId" | "bonus" | "buffIds" | "weaponIds" | "target" | "custom" | "heal" | "selfHeal"
 >;
 /**
  * Phase 7: the character of a link (pure; applyCode and the compare view use it). Weapons are checked only when
@@ -184,7 +207,22 @@ export function characterFromCode(
         resist: c.resist.map((r) => Math.min(1000, r)) as CustomTarget["resist"],
       }
     : DEFAULT_CUSTOM;
-  return { value: { raceId, bonus, buffIds, weaponIds, target: code.target.preset, custom }, ok };
+  const h = clampHeal(code.heal ?? DEFAULT_HEAL_CODE);
+  if (code.heal && JSON.stringify(h) !== JSON.stringify(code.heal)) ok = false;
+  const heal = { overhealPct: h.overhealPct, targets: h.targets };
+  return {
+    value: {
+      raceId,
+      bonus,
+      buffIds,
+      weaponIds,
+      target: code.target.preset,
+      custom,
+      heal,
+      selfHeal: h.selfHeal,
+    },
+    ok,
+  };
 }
 
 export const useCharacter = create<CharacterState>()((set, get) => ({
@@ -196,9 +234,15 @@ export const useCharacter = create<CharacterState>()((set, get) => ({
   custom: DEFAULT_CUSTOM,
   weapons: null,
   pet: NO_PET,
+  heal: { overhealPct: DEFAULT_HEAL_CODE.overhealPct, targets: DEFAULT_HEAL_CODE.targets },
+  selfHeal: false,
   setRace(id) {
     set({ raceId: id });
   },
+  setHeal(patch) {
+    const h = clampHeal({ ...get().heal, selfHeal: get().selfHeal, ...patch });
+    set({ heal: { overhealPct: h.overhealPct, targets: h.targets }, selfHeal: h.selfHeal });
+  },
   setPet(patch) {
     set({ pet: { ...get().pet, ...patch } });
   },
@@ -273,6 +317,11 @@ export const useCharacter = create<CharacterState>()((set, get) => ({
       s.pet.scaling !== NO_PET.scaling
         ? { pet: s.pet }
         : {}),
+      ...(s.heal.overhealPct !== DEFAULT_HEAL_CODE.overhealPct ||
+      s.heal.targets !== DEFAULT_HEAL_CODE.targets ||
+      s.selfHeal !== DEFAULT_HEAL_CODE.selfHeal
+        ? { heal: { ...s.heal, selfHeal: s.selfHeal } }
+        : {}),
     };
   },
 }));
diff --git a/src/state/derived.ts b/src/state/derived.ts
index 95b7b6e..c4d6b62 100644
--- a/src/state/derived.ts
+++ b/src/state/derived.ts
@@ -8,6 +8,8 @@ import {
   targetsFile,
 } from "@/data";
 import type { ClassSpellFile, MagicSchool, PetFile, SpecRotation, TargetPresetId } from "@/data/types";
+import { DEFAULT_HEAL_SETTINGS, evaluateAbility, type AbilityResult } from "@/engine/abilities";
+import { levelingEstimate, type LevelingResult } from "@/engine/leveling";
 import { PET_TALENT_IDS, evaluatePet, resolvePet, type PetDamage, type ResolvedPet } from "@/engine/pets";
 import { pointsBySpec, type ClassTree, type Ranks } from "@/engine/talents";
 import { SPECIAL_HANDLERS, type ActiveHandler } from "@/engine/talents/special";
@@ -48,6 +50,16 @@ export interface DamageView {
   petNotes: string[]; // parts of the pet choice that do nothing (resolvePet)
   notes: string[]; // Phase 7: rotation notes, plus noPetNotes while no pet or sacrifice is chosen
 }
+/** Phase 8: the leveling panel (same-level mob, the leveling rotation, optional self-heal). */
+export interface LevelingView {
+  rotationLabel: string;
+  solo: boolean; // a healing rotation: the spec's solo (damage) entries are used
+  mob: { level: number; health: number; autoAttackDps: number };
+  dps: number; // owner + pet vs the same-level mob
+  selfHealName: string | null; // the class's self-heal, when learned
+  useSelfHeal: boolean;
+  result: LevelingResult | null; // null without damage
+}
 export type Derived =
   | {
       ok: true;
@@ -58,6 +70,7 @@ export type Derived =
       notModeled: NotModeled[]; // mapping.notModeled minus what the damage engine models (section 8.4)
       damage: DamageView | null;
       weaponsLoading: boolean;
+      leveling: LevelingView | null; // Phase 8 (null with `reference: false` or while spells load)
     }
   | { ok: false; reason: "noClass" | "level" };
 
@@ -72,7 +85,7 @@ export type CharInput = Pick<
   CharacterState,
   "raceId" | "weaponIds" | "bonus" | "buffIds" | "target" | "custom" | "weapons"
 > &
-  Partial<Pick<CharacterState, "pet">>;
+  Partial<Pick<CharacterState, "pet" | "heal" | "selfHeal">>;
 
 /** Phase 5: the inputs derive and simInputFor share (weapons, talents, assemble arguments, rotation, custom target). */
 function inputsOf(calc: CalcInput & { tree: ClassTree }, ch: CharInput, custom: SpecRotation | null) {
@@ -202,8 +215,10 @@ export function derive(
           spellMods: a.mapping.spellMods,
           selfBuffs: prepared.selfBuffs,
           handlers: prepared.handlers,
+          heal,
         })
       : null;
+  const heal = ch.heal ?? DEFAULT_HEAL_SETTINGS;
   const view = at(ch.target);
   const result = damageAt(view);
   const petResult = result ? petAt(targetOf(ch.target)) : null;
@@ -232,6 +247,76 @@ export function derive(
           ],
         }
       : null;
+  // Phase 8: leveling vs a same-level mob with the damage rotation (a healing rotation uses its spec's solo entries)
+  let leveling: LevelingView | null = null;
+  if (prepared && opts.reference !== false) {
+    const solo = rotation.role === "healer";
+    const base = rotationsFile.rotations.find((r) => r.class === tree.token && r.spec === rotation.spec);
+    const levelRot = solo ? { ...rotation, entries: base?.solo ?? [] } : rotation;
+    const sameView = at("same");
+    const lr = evaluateDamage({
+      level: calc.level,
+      stats,
+      view: sameView,
+      book: prepared.book,
+      weapons: a.input.weapons,
+      rotation: levelRot,
+      talents,
+      classTalents,
+      spellMods: a.mapping.spellMods,
+      selfBuffs: prepared.selfBuffs,
+      handlers: prepared.handlers,
+      heal: { ...heal, overhealPct: 0, targets: 1 },
+    });
+    const lpet = petAt(targetOf("same"));
+    const dps = lr.rotation.dps + (lpet?.rotation.dps ?? 0);
+    const heals = (base?.selfHeal ?? [])
+      .map((name) => evaluateAbility({ ability: name, kind: "filler" }, lr.ctx))
+      .filter((x): x is AbilityResult => x.available && x.expectedHeal > 0);
+    const sh = heals[0] ?? null;
+    const row = targetsFile.levels.find((l) => l.level === calc.level);
+    const r = stats.manaRegen;
+    const m = lr.rotation.mana;
+    const mob = row ? { level: row.level, health: row.health, autoAttackDps: row.autoAttackDps } : null;
+    leveling = mob
+      ? {
+          rotationLabel: solo ? levelRot.entries.map((e) => e.ability).join(", ") : levelRot.label,
+          solo,
+          mob,
+          dps,
+          selfHealName: sh?.key ?? null,
+          useSelfHeal: ch.selfHeal === true && sh !== null,
+          result: levelingEstimate({
+            level: calc.level,
+            mob,
+            armorFormula: targetsFile.armorFormula,
+            dps,
+            power: lr.rotation.power,
+            mana:
+              stats.mana && r
+                ? {
+                    max: stats.mana.value,
+                    spent: m ? m.spent - m.returned : 0,
+                    regenCasting:
+                      r.mp5.value / 5 + (r.spirit.value * Math.min(100, r.whileCasting.value)) / 100,
+                    regenIdle: r.mp5.value / 5 + r.spirit.value,
+                  }
+                : null,
+            armor: stats.armor.value,
+            maxHealth: stats.health.value,
+            selfHeal:
+              ch.selfHeal === true && sh
+                ? {
+                    name: sh.key,
+                    perCast: sh.expectedHeal,
+                    cost: sh.cost,
+                    castSec: Math.max(sh.castTime, sh.gcd),
+                  }
+                : null,
+          }),
+        }
+      : null;
+  }
   return {
     ok: true,
     stats,
@@ -241,6 +326,7 @@ export function derive(
     notModeled: notModeled(a.mapping, tree, damage),
     damage,
     weaponsLoading: ch.weapons === null,
+    leveling,
   };
 }
 
@@ -262,6 +348,7 @@ export function simInputFor(calc: CalcInput, ch: CharInput, custom: SpecRotation
       target: presetTarget(targetsFile, ch.target, calc.level, debuffs, x.customTarget),
       armorFormula: targetsFile.armorFormula,
       pet: x.pet?.pet ?? null,
+      heal: ch.heal ?? DEFAULT_HEAL_SETTINGS,
     };
   } catch (e) {
     if (e instanceof UnsupportedLevelError) return null;
diff --git a/src/state/healing.test.ts b/src/state/healing.test.ts
new file mode 100644
index 0000000..3436619
--- /dev/null
+++ b/src/state/healing.test.ts
@@ -0,0 +1,123 @@
+// Phase 8: URL tag 9 and the new bonus stats, heal settings through derive, the leveling view and compare.
+import { describe, expect, it } from "vitest";
+import { isClassToken } from "@/data";
+import { EMPTY_BONUS } from "@/engine/stats";
+import { treeFor } from "@/testkit/talents";
+import { weaponsFile } from "@/testkit/stats";
+import { spellFile } from "@/testkit/damage";
+import { decodeBuild, encodeBuild } from "./buildCode";
+import { DEFAULT_CHARACTER, DEFAULT_HEAL_CODE, decodeCharacterBytes, encodeCharacterBytes } from "./charCode";
+import { DEFAULT_CUSTOM, NO_WEAPON_IDS, characterFromCode, useCharacter } from "./character";
+import { loadBuild } from "./compare";
+import { derive } from "./derived";
+
+// Goldens from the independent Python encoder (plan section 8.6)
+const HEAL = "#v2.priest.60.0..CQMoBQE"; // 40% overheal, 5 targets, self-heal
+const BONUS = "#v2.priest.60.0..AwgU2AQVKBboBw"; // bonus healing 300, MP5 20, armor 500
+const BOTH = "#v2.priest.60.0..AwgU2AQVKBboBwkDKAUB";
+const build = (character: typeof DEFAULT_CHARACTER) => ({
+  classToken: "priest" as const,
+  level: 60,
+  talentedRank: 0,
+  ranks: {},
+  character,
+});
+
+describe("URL tag 9 (healing and leveling settings) and bonus stats 20-22", () => {
+  it("golden vectors; the defaults write nothing (v1 links unchanged)", () => {
+    const heal = { overhealPct: 40, targets: 5, selfHeal: true };
+    const bonus = { healing: 300, mp5: 20, armor: 500 };
+    expect(encodeBuild(build({ ...DEFAULT_CHARACTER, heal }))).toBe(HEAL);
+    expect(encodeBuild(build({ ...DEFAULT_CHARACTER, bonus }))).toBe(BONUS);
+    expect(encodeBuild(build({ ...DEFAULT_CHARACTER, bonus, heal }))).toBe(BOTH);
+    const r = decodeBuild(BOTH, isClassToken);
+    if (!r.ok) throw new Error("decode");
+    expect(r.build.character.heal).toEqual(heal);
+    expect(r.build.character.bonus).toEqual(bonus);
+    expect(encodeCharacterBytes({ ...DEFAULT_CHARACTER, heal: DEFAULT_HEAL_CODE })).toEqual([]);
+    expect(encodeBuild(build({ ...DEFAULT_CHARACTER, heal: DEFAULT_HEAL_CODE }))).toBe("#v1.priest.60.0");
+    expect(decodeCharacterBytes(Uint8Array.from([9, 3, 40, 5, 2]))).toBeNull(); // flag > 1
+    expect(decodeCharacterBytes(Uint8Array.from([9, 2, 40, 5]))).toBeNull(); // 3 varints
+  });
+  it("link values are clamped (overheal 0-90, targets 1-5) and reported", () => {
+    const { value, ok } = characterFromCode(
+      { ...DEFAULT_CHARACTER, heal: { overhealPct: 95, targets: 9, selfHeal: true } },
+      "priest",
+      60,
+      null,
+    );
+    expect(ok).toBe(false);
+    expect([value.heal, value.selfHeal]).toEqual([{ overhealPct: 90, targets: 5 }, true]);
+    useCharacter.getState().setHeal({ overhealPct: -5, targets: 0 });
+    expect(useCharacter.getState().heal).toEqual({ overhealPct: 0, targets: 1 });
+    useCharacter.getState().setHeal({ ...DEFAULT_HEAL_CODE });
+    expect(useCharacter.getState().toCode("priest").heal).toBeUndefined();
+  });
+  it("loadBuild carries the heal settings of a pinned link", async () => {
+    const a = (await loadBuild(HEAL))!;
+    expect([a.inputs.ch.heal, a.inputs.ch.selfHeal]).toEqual([{ overhealPct: 40, targets: 5 }, true]);
+  });
+});
+
+const ch = {
+  raceId: 1,
+  weaponIds: NO_WEAPON_IDS,
+  bonus: { ...EMPTY_BONUS, healing: 300, spellPower: 100 },
+  buffIds: [],
+  target: "boss" as const,
+  custom: DEFAULT_CUSTOM,
+  weapons: weaponsFile,
+};
+const holy = (level: number) => {
+  const tree = treeFor("priest");
+  const ranks: Record<number, number> = {};
+  for (const n of tree.nodes.values())
+    if (n.specIndex === 1 && n.talent.tier <= 1) ranks[n.talent.nodeId] = 1;
+  return { tree, ranks, level, spells: spellFile("priest") };
+};
+
+describe("derive: healing and leveling", () => {
+  it("heal settings reach the evaluator; a healing rotation levels with its spec's solo entries", () => {
+    const d = derive(holy(60), ch);
+    const e = derive(holy(60), { ...ch, heal: { overhealPct: 0, targets: 3 } });
+    if (!d.ok || !e.ok) throw new Error("derive");
+    expect(d.damage!.rotation.id).toBe("priest-holy");
+    expect(d.stats.healingPower.value).toBe(400); // healing 300 + spell power 100
+    const r = d.damage!.result.rotation;
+    expect(r.effectiveHps).toBeCloseTo(e.damage!.result.rotation.effectiveHps * 0.8, 8);
+    const lv = d.leveling!;
+    expect([lv.solo, lv.mob.level, lv.selfHealName]).toEqual([true, 60, "Greater Heal"]);
+    expect(lv.result!.ttk).toBeCloseTo(lv.mob.health / lv.dps, 10);
+    expect(lv.dps).toBeGreaterThan(0);
+  });
+  it("L20 / L40 / L60: the mob of the level, its health / DPS, self-heal on and off", () => {
+    for (const level of [20, 40, 60]) {
+      const off = derive(holy(level), ch);
+      const on = derive(holy(level), { ...ch, selfHeal: true });
+      if (!off.ok || !on.ok) throw new Error(String(level));
+      const a = off.leveling!;
+      const b = on.leveling!;
+      expect(a.mob.level).toBe(level);
+      expect(a.result!.ttk).toBeCloseTo(a.mob.health / a.dps, 10);
+      expect(a.result!.eatSec).toBeGreaterThan(0);
+      expect(b.useSelfHeal).toBe(true);
+      expect(b.result!.eatSec).toBe(0);
+      expect(b.result!.selfHeal!.mana).toBeGreaterThan(0);
+    }
+    const lite = derive(holy(60), ch, null, { reference: false }); // insight and weights skip the leveling view
+    expect(lite.ok && lite.leveling).toBeNull();
+  });
+});
+
+describe("talent impact on a healing rotation", () => {
+  it("Improved Renew's last point: HPS changes (removing it loses HPS), DPS does not", async () => {
+    const { InsightCache } = await import("./insight");
+    const calc = holy(60);
+    const node = [...calc.tree.nodes.values()].find((n) => n.talent.name === "Improved Renew")!;
+    const x = new InsightCache().impact({ calc, ch, rotation: null }, node.talent.nodeId)!;
+    expect(x.prev!.dps).toBe(0);
+    expect(x.prev!.hps).toBeLessThan(0);
+    expect(x.prev!.hpsPct).toBeLessThan(0);
+    expect(x.next!.hps).toBeGreaterThan(0);
+  });
+});
diff --git a/src/state/insight.ts b/src/state/insight.ts
index addf924..1ee964f 100644
--- a/src/state/insight.ts
+++ b/src/state/insight.ts
@@ -53,6 +53,7 @@ const SHOW_MIN: Record<ImpactFormat, number> = { int: 0.5, pct: 0.005 };
 
 export interface Snapshot {
   dps: number; // owner + pet vs the selected target
+  hps: number; // Phase 8: effective healing per second of the rotation
   stats: Record<string, number>; // IMPACT_STATS values by id
   rotation: { id: string; label: string }; // the rotation evaluated
 }
@@ -65,6 +66,8 @@ export interface StatDelta {
 export interface Impact {
   dps: number; // variant - current
   pct: number; // dps / current DPS x 100 (0 when the current DPS is 0)
+  hps: number; // Phase 8: variant - current effective HPS
+  hpsPct: number; // hps / current HPS x 100 (0 when the current HPS is 0)
   stats: StatDelta[]; // only visible changes, IMPACT_STATS order
   rotation: string | null; // label of the other rotation when the change switches it (leading spec changed)
 }
@@ -84,7 +87,12 @@ export function snapshot(
   const stats: Record<string, number> = {};
   for (const s of IMPACT_STATS) stats[s.id] = s.get(d.stats, d.view);
   const r = d.damage.rotation;
-  return { dps: d.damage.totalDps, stats, rotation: { id: r.id, label: r.label } };
+  return {
+    dps: d.damage.totalDps,
+    hps: d.damage.result.rotation.effectiveHps,
+    stats,
+    rotation: { id: r.id, label: r.label },
+  };
 }
 
 export function compare(base: Snapshot, other: Snapshot): Impact {
@@ -92,6 +100,8 @@ export function compare(base: Snapshot, other: Snapshot): Impact {
   return {
     dps,
     pct: base.dps > 0 ? (dps / base.dps) * 100 : 0,
+    hps: other.hps - base.hps,
+    hpsPct: base.hps > 0 ? ((other.hps - base.hps) / base.hps) * 100 : 0,
     stats: IMPACT_STATS.flatMap((s) => {
       const delta = (other.stats[s.id] ?? 0) - (base.stats[s.id] ?? 0);
       return Math.abs(delta) >= SHOW_MIN[s.format]
diff --git a/src/state/perf.test.ts b/src/state/perf.test.ts
index 466e130..48ec293 100644
--- a/src/state/perf.test.ts
+++ b/src/state/perf.test.ts
@@ -36,6 +36,8 @@ describe("performance budget (section 10.4)", () => {
       ["hunter", 1, 3, { ranged: 18713, ammo: 18042 }, 0],
       ["hunter", 0, 3, { ranged: 18713, ammo: 18042 }, 2], // Phase 6: BM with a Cat
       ["warlock", 1, 1, {}, 17], // Phase 6: Demonology with a Succubus
+      ["priest", 1, 1, {}, 0], // Phase 8: Holy healing rotation + leveling view (solo rotation, self-heal)
+      ["druid", 2, 6, {}, 0], // Phase 8: Restoration (Swiftmend evaluates Rejuvenation)
     ];
     for (const [token, spec, raceId, weapons, family] of cases) {
       const calc = {
diff --git a/src/state/pets.test.ts b/src/state/pets.test.ts
index 0beb5ae..35d9733 100644
--- a/src/state/pets.test.ts
+++ b/src/state/pets.test.ts
@@ -43,7 +43,7 @@ describe("URL tag 8 (pet)", () => {
     expect(encodeBuild(build("hunter", { ...DEFAULT_CHARACTER, pet: NO_PET }))).toBe("#v1.hunter.60.0");
     expect(decodeCharacterBytes(Uint8Array.from([8, 3, 2, 0, 2]))).toBeNull(); // flag > 1
     expect(decodeCharacterBytes(Uint8Array.from([8, 2, 2, 0]))).toBeNull(); // 3 varints
-    expect(decodeCharacterBytes(Uint8Array.from([8, 3, 2, 0, 0, 9, 1, 0]))?.pet).toEqual({
+    expect(decodeCharacterBytes(Uint8Array.from([8, 3, 2, 0, 0, 10, 1, 0]))?.pet).toEqual({
       family: 2,
       sacrifice: 0,
       scaling: true,
diff --git a/src/testkit/damage.ts b/src/testkit/damage.ts
index 03b7c46..b619c90 100644
--- a/src/testkit/damage.ts
+++ b/src/testkit/damage.ts
@@ -2,6 +2,7 @@
 import rotationsJson from "@manual/rotations.json";
 import type { ClassSpellFile, ClassToken, RotationEntry, RotationsFile, TargetPresetId } from "@/data/types";
 import { classesFile } from "@/data";
+import type { HealSettings } from "@/engine/abilities";
 import { evaluatePet } from "@/engine/pets";
 import { evaluateDamage, pickRotation, prepareDamage } from "@/engine/rotation";
 import { EMPTY_BONUS, evaluateTarget, presetTarget } from "@/engine/stats";
@@ -23,6 +24,7 @@ export interface DamageScenario extends Scenario {
   rotation?: string; // rotation id; default: pickRotation by spent points
   entries?: RotationEntry[]; // Phase 5: replaces the rotation's entries
   pet?: PetScenario; // Phase 6
+  heal?: HealSettings; // Phase 8: default DEFAULT_HEAL_SETTINGS
 }
 
 /** Full damage evaluation of a scenario against one target preset (default boss). */
@@ -76,6 +78,7 @@ export function runDamage(s: DamageScenario, preset: TargetPresetId = s.target ?
     spellMods: p.assembled.mapping.spellMods,
     selfBuffs: p.selfBuffs,
     handlers: p.handlers,
+    heal: s.heal,
   });
   const ability = (key: string) => {
     const a =
diff --git a/src/testkit/sim.ts b/src/testkit/sim.ts
index 780bd70..ec9f169 100644
--- a/src/testkit/sim.ts
+++ b/src/testkit/sim.ts
@@ -54,5 +54,6 @@ export function simInput(s: SimScenario, preset: TargetPresetId = s.target ?? "b
     target: presetTarget(targets, preset, 60, debuffs),
     armorFormula: targets.armorFormula,
     pet: resolved.pet,
+    ...(s.heal ? { heal: s.heal } : {}),
   };
 }
````

### 7.6 Diff F: UI

Files: new `src/ui/results/{HealingPanel,LevelingPanel}.tsx`, `healText.ts`; `src/ui/*`, `src/App.tsx`.

````diff
diff --git a/src/App.tsx b/src/App.tsx
index fd44ca7..6a6454e 100644
--- a/src/App.tsx
+++ b/src/App.tsx
@@ -3,6 +3,8 @@ import { DATA_BUILD, manifest } from "@/data";
 import { useCalc } from "@/state/store";
 import { CharacterPanel } from "@/ui/character/CharacterPanel";
 import { DamagePanel } from "@/ui/results/DamagePanel";
+import { HealingPanel } from "@/ui/results/HealingPanel";
+import { LevelingPanel } from "@/ui/results/LevelingPanel";
 import { ComparePanel } from "@/ui/results/ComparePanel";
 import { WeightsPanel } from "@/ui/results/WeightsPanel";
 import { OUTDATED_AFTER_DAYS, dataAgeDays } from "@/ui/common/dataAge";
@@ -85,6 +87,12 @@ export function App() {
           <Panel scope="damage" name="the Damage panel">
             <DamagePanel />
           </Panel>
+          <Panel scope="healing" name="the Healing panel">
+            <HealingPanel />
+          </Panel>
+          <Panel scope="leveling" name="the Leveling panel">
+            <LevelingPanel />
+          </Panel>
           <Panel scope="weights" name="the Stat weights panel">
             <WeightsPanel />
           </Panel>
@@ -116,6 +124,12 @@ export function App() {
           <Panel scope="damage" name="the Damage panel">
             <DamagePanel />
           </Panel>
+          <Panel scope="healing" name="the Healing panel">
+            <HealingPanel />
+          </Panel>
+          <Panel scope="leveling" name="the Leveling panel">
+            <LevelingPanel />
+          </Panel>
           <Panel scope="weights" name="the Stat weights panel">
             <WeightsPanel />
           </Panel>
diff --git a/src/ui/abilities/AbilityCard.tsx b/src/ui/abilities/AbilityCard.tsx
index 04ef0f2..1b99f02 100644
--- a/src/ui/abilities/AbilityCard.tsx
+++ b/src/ui/abilities/AbilityCard.tsx
@@ -55,9 +55,62 @@ export function AbilityCard({ a, perMinute }: { a: AbilityResult; perMinute: num
           {a.extras.map((x) => (
             <Row key={x.label} label={x.label} value={`+${fmtDec1(x.value)} per cast`} />
           ))}
-          <Row label="Per cast (expected)" value={fmtDec1(a.expected)} testId={`ability-${id}-expected`} />
-          <Row label="Per second of cast time" value={fmtDec1(a.dpct)} testId={`ability-${id}-dpct`} />
-          <Row label="Hit chance" value={fmtPct(a.hitChance)} testId={`ability-${id}-hitchance`} />
+          {a.healHit > 0 && (
+            <Row
+              label="Heal"
+              value={`${fmtInt(a.healHit)}${a.healRange ? ` (${fmtInt(a.healRange[0])}–${fmtInt(a.healRange[1])})` : ""}`}
+              testId={`ability-${id}-heal`}
+            />
+          )}
+          {a.healHit > 0 && (
+            <Row label="Heal crit" value={fmtInt(a.healCrit)} testId={`ability-${id}-healcrit`} />
+          )}
+          {a.healTick > 0 && (
+            <Row
+              label="Heal tick"
+              value={`${fmtInt(a.healTick)} x ${a.healTicks}`}
+              testId={`ability-${id}-healtick`}
+            />
+          )}
+          {a.absorb > 0 && <Row label="Absorb" value={fmtInt(a.absorb)} testId={`ability-${id}-absorb`} />}
+          {a.healTargets > 1 && <Row label="Targets healed" value={fmtDec1(a.healTargets)} />}
+          {a.healExtras.map((x) => (
+            <Row key={x.label} label={x.label} value={`+${fmtDec1(x.value)} healing per cast`} />
+          ))}
+          {(a.expected > 0 || !a.heals) && (
+            <>
+              <Row
+                label="Per cast (expected)"
+                value={fmtDec1(a.expected)}
+                testId={`ability-${id}-expected`}
+              />
+              <Row label="Per second of cast time" value={fmtDec1(a.dpct)} testId={`ability-${id}-dpct`} />
+            </>
+          )}
+          {a.heals && (
+            <>
+              <Row
+                label="Healing per cast"
+                value={`${fmtDec1(a.effectiveHeal)} (${fmtDec1(a.expectedHeal)} before overheal)`}
+                testId={`ability-${id}-healing`}
+              />
+              <Row
+                label="Healing per second of cast time"
+                value={fmtDec1(a.hpct)}
+                testId={`ability-${id}-hpct`}
+              />
+            </>
+          )}
+          {a.dpm !== null && a.expected > 0 && (
+            <Row label="Damage per mana" value={fmtDec2(a.dpm)} testId={`ability-${id}-dpm`} />
+          )}
+          {a.hpm !== null && (
+            <Row label="Healing per mana" value={fmtDec2(a.hpm)} testId={`ability-${id}-hpm`} />
+          )}
+          {a.manaReturn > 0 && <Row label="Mana returned" value={`${fmtDec1(a.manaReturn)} per cast`} />}
+          {!a.heals && (
+            <Row label="Hit chance" value={fmtPct(a.hitChance)} testId={`ability-${id}-hitchance`} />
+          )}
           <Row label="Crit chance" value={fmtPct(a.critChance)} testId={`ability-${id}-critchance`} />
           <Row label="Time" value={timing} />
           {a.cooldown > 0 && <Row label="Cooldown" value={`${fmtDec1(a.cooldown)} s`} />}
diff --git a/src/ui/character/BonusStats.tsx b/src/ui/character/BonusStats.tsx
index 532ca3f..9ef643d 100644
--- a/src/ui/character/BonusStats.tsx
+++ b/src/ui/character/BonusStats.tsx
@@ -13,6 +13,7 @@ const GROUPS: { title: string; fields: [Key, string][]; spell?: boolean }[] = [
       ["sta", "Stamina"],
       ["int", "Intellect"],
       ["spi", "Spirit"],
+      ["armor", "Armor"],
     ],
   },
   {
@@ -39,6 +40,8 @@ const GROUPS: { title: string; fields: [Key, string][]; spell?: boolean }[] = [
       ["arcaneSpellPower", "Arcane spell power"],
       ["spellHit", "Spell hit %"],
       ["spellCrit", "Spell crit %"],
+      ["healing", "Bonus healing"],
+      ["mp5", "Mana per 5 s"],
     ],
   },
 ];
diff --git a/src/ui/character/effectText.ts b/src/ui/character/effectText.ts
index 079c79d..681e131 100644
--- a/src/ui/character/effectText.ts
+++ b/src/ui/character/effectText.ts
@@ -45,6 +45,10 @@ export function effectSummary(e: ManualEffect): string {
       return `${sign(v)}% haste`;
     case "health":
       return `${sign(v)} health`;
+    case "healingPower":
+      return `${sign(v)} healing`;
+    case "mp5":
+      return `${sign(v)} mana per 5 s`;
     case "weaponDamage":
       return `${sign(v)} weapon damage`;
     case "targetArmor":
diff --git a/src/ui/results/ComparePanel.tsx b/src/ui/results/ComparePanel.tsx
index 7424d1e..559b53b 100644
--- a/src/ui/results/ComparePanel.tsx
+++ b/src/ui/results/ComparePanel.tsx
@@ -7,6 +7,7 @@ import { IMPACT_STATS } from "@/state/insight";
 import { useCalc } from "@/state/store";
 import { fmtDec1, fmtDec2, fmtInt, fmtSigned } from "@/ui/stats/format";
 import { useDerived } from "@/ui/stats/useDerived";
+import { levelingRows } from "./healText";
 import styles from "./DamagePanel.module.css";
 
 type Ok = Extract<Derived, { ok: true }>;
@@ -73,6 +74,12 @@ function Table({ a, b, build }: { a: Ok; b: Ok; build: LoadedBuild }) {
     vb: s.get(b.stats, b.view),
   })).filter((x) => Math.abs(x.va) > 1e-9 || Math.abs(x.vb) > 1e-9);
   const changes = talentDiff(build.tree, build.inputs.calc.ranks, calcTree, ranks);
+  // Phase 8: healing and leveling rows (shown when either build heals / has a leveling estimate)
+  const hpsA = a.damage?.result.rotation.effectiveHps ?? 0;
+  const hpsB = b.damage?.result.rotation.effectiveHps ?? 0;
+  const lvA = a.leveling ? new Map(levelingRows(a.leveling).map((x) => [x.id, x])) : null;
+  const lvB = b.leveling ? new Map(levelingRows(b.leveling).map((x) => [x.id, x])) : null;
+  const LEVELING_COMPARE = ["ttk", "mana", "downtime", "kph"];
   return (
     <>
       <table className={styles.table} data-testid="compare-table">
@@ -110,6 +117,31 @@ function Table({ a, b, build }: { a: Ok; b: Ok; build: LoadedBuild }) {
               }}
             />
           )}
+          {(hpsA > 0 || hpsB > 0) && (
+            <Row
+              label="HPS (after overheal)"
+              a={fmtDec1(hpsA)}
+              b={fmtDec1(hpsB)}
+              delta={{ v: hpsB - hpsA, format: "dps" }}
+              testId="compare-hps"
+            />
+          )}
+          {(lvA || lvB) &&
+            LEVELING_COMPARE.map((id) => {
+              const xa = lvA?.get(id);
+              const xb = lvB?.get(id);
+              if (!xa && !xb) return null;
+              return (
+                <Row
+                  key={id}
+                  label={`Leveling: ${(xa ?? xb)!.label.toLowerCase()}`}
+                  a={xa?.value ?? "–"}
+                  b={xb?.value ?? "–"}
+                  delta={xa && xb ? { v: xb.num - xa.num, format: "dps" } : undefined}
+                  testId={`compare-leveling-${id}`}
+                />
+              );
+            })}
           {stats.map(({ s, va, vb }) => (
             <Row
               key={s.id}
diff --git a/src/ui/results/DamagePanel.tsx b/src/ui/results/DamagePanel.tsx
index adc2ddd..46d8ebf 100644
--- a/src/ui/results/DamagePanel.tsx
+++ b/src/ui/results/DamagePanel.tsx
@@ -5,6 +5,7 @@ import { AbilityCard } from "@/ui/abilities/AbilityCard";
 import abilityStyles from "@/ui/abilities/Abilities.module.css";
 import { fmtDec1, fmtDec2, fmtInt, fmtPct } from "@/ui/stats/format";
 import { useDerived } from "@/ui/stats/useDerived";
+import { manaText } from "./healText";
 import { slug } from "./slug";
 import styles from "./DamagePanel.module.css";
 
@@ -58,6 +59,8 @@ function Resource({ d }: { d: Ok }) {
   let text: string;
   if (r.resource)
     text = `${r.resource.power}: ${fmtInt(r.resource.incomePerMinute)} gained per minute, all spent`;
+  else if (r.mana && r.dps > 0)
+    text = `${manaText(r.mana, "DPS")} · ${fmtDec2(r.mana.dpm)} damage per mana`; // Phase 8 (L7, L31)
   else if (r.manaPerSecond > 0)
     text = `Mana: ${fmtDec1(r.manaPerSecond)} per second${r.oomSeconds ? `, out of mana after ${fmtInt(r.oomSeconds)} s without regeneration` : ""}`;
   else text = "No resource cost";
@@ -151,8 +154,9 @@ export function DamagePanel() {
   const { rotation, result, pet, totalDps, petNotes, notes } = d.damage;
   const r = result.rotation;
   const perMinute = new Map(r.casts.map((c) => [c.key, c.perMinute]));
+  // Phase 8: heal-only spells have their cards in the Healing panel
   const cards: AbilityResult[] = [
-    ...result.abilities.filter((a): a is AbilityResult => a.available),
+    ...result.abilities.filter((a): a is AbilityResult => a.available && (!a.heals || a.expected > 0)),
     ...r.casts.filter((c) => c.entry === null).map((c) => c.ability),
   ];
   return (
@@ -177,6 +181,7 @@ export function DamagePanel() {
       )}
       <p className={styles.line}>
         {TIER_TEXT[rotation.tier]}. Analytical average; procs and uptimes as expected values.
+        {rotation.role === "healer" ? " A healing rotation: see the Healing panel." : ""}
       </p>
       <Resource d={d} />
       <Breakdown d={d} />
diff --git a/src/ui/results/HealingPanel.tsx b/src/ui/results/HealingPanel.tsx
new file mode 100644
index 0000000..8749401
--- /dev/null
+++ b/src/ui/results/HealingPanel.tsx
@@ -0,0 +1,119 @@
+import type { AbilityResult } from "@/engine/abilities";
+import { HEAL_LIMITS, useCharacter } from "@/state/character";
+import type { Derived } from "@/state/derived";
+import { AbilityCard } from "@/ui/abilities/AbilityCard";
+import abilityStyles from "@/ui/abilities/Abilities.module.css";
+import { fmtDec1, fmtDec2, fmtPct } from "@/ui/stats/format";
+import { useDerived } from "@/ui/stats/useDerived";
+import { manaText } from "./healText";
+import { slug } from "./slug";
+import styles from "./DamagePanel.module.css";
+
+type Ok = Extract<Derived, { ok: true }>;
+
+function Settings() {
+  const heal = useCharacter((s) => s.heal);
+  const setHeal = useCharacter((s) => s.setHeal);
+  const [lo, hi] = HEAL_LIMITS.overhealPct;
+  return (
+    <div className={styles.actionsRow}>
+      <label htmlFor="heal-overheal" className={styles.line}>
+        Overheal %
+      </label>
+      <input
+        id="heal-overheal"
+        type="number"
+        data-testid="heal-overheal"
+        min={lo}
+        max={hi}
+        step={5}
+        value={heal.overhealPct}
+        onChange={(e) => setHeal({ overhealPct: Number(e.target.value) || 0 })}
+      />
+      <label htmlFor="heal-targets" className={styles.line}>
+        Injured targets in range
+      </label>
+      <select
+        id="heal-targets"
+        data-testid="heal-targets"
+        value={heal.targets}
+        onChange={(e) => setHeal({ targets: Number(e.target.value) })}
+      >
+        {[1, 2, 3, 4, 5].map((n) => (
+          <option key={n} value={n}>
+            {n}
+          </option>
+        ))}
+      </select>
+    </div>
+  );
+}
+
+function Breakdown({ d }: { d: Ok }) {
+  const r = d.damage!.result.rotation;
+  const rows = r.casts.filter((c) => c.healingPerMinute > 0).sort((a, b) => b.hps - a.hps);
+  return (
+    <table className={styles.table} data-testid="hps-breakdown">
+      <caption>Healing per second by spell (after overheal, per minute averages)</caption>
+      <thead>
+        <tr>
+          <th>Spell</th>
+          <th>Per minute</th>
+          <th>HPS</th>
+          <th>Share</th>
+          <th>Healing per mana</th>
+        </tr>
+      </thead>
+      <tbody>
+        {rows.map((c) => (
+          <tr key={c.key} data-testid={`hps-row-${slug(c.key)}`}>
+            <td>{c.key}</td>
+            <td>{fmtDec2(c.perMinute)}</td>
+            <td>{fmtDec1(c.hps)}</td>
+            <td>{fmtPct(r.effectiveHps > 0 ? (c.hps / r.effectiveHps) * 100 : 0)}</td>
+            <td>{c.ability.hpm === null ? "–" : fmtDec2(c.ability.hpm)}</td>
+          </tr>
+        ))}
+      </tbody>
+    </table>
+  );
+}
+
+/** Phase 8: healing of the rotation (shown when it has a heal): HPS, settings, mana, breakdown and heal cards. */
+export function HealingPanel() {
+  const d = useDerived();
+  if (!d.ok || !d.damage) return null;
+  const { result } = d.damage;
+  const heals = result.abilities.filter((a): a is AbilityResult => a.available && a.heals);
+  if (heals.length === 0) return null;
+  const r = result.rotation;
+  const perMinute = new Map(r.casts.map((c) => [c.key, c.perMinute]));
+  const overheal = d.damage ? result.ctx.heal.overhealPct : 0;
+  return (
+    <section className={styles.panel} data-testid="healing-panel" aria-labelledby="healing-title">
+      <h2 className={styles.title} id="healing-title">
+        Healing
+      </h2>
+      <div className={styles.summary}>
+        <span className={styles.dps} data-testid="hps-total">
+          {fmtDec1(r.effectiveHps)}
+        </span>
+        <span className={styles.unit}>HPS</span>
+        <span className={styles.rotation}>
+          {fmtDec1(r.hps)} before {overheal}% overheal · analytical average
+        </span>
+      </div>
+      <Settings />
+      <p className={styles.line} data-testid="heal-mana">
+        {r.mana ? manaText(r.mana, "HPS") : "No mana cost"}
+        {r.mana && r.mana.hpm > 0 ? ` · ${fmtDec2(r.mana.hpm)} healing per mana` : ""}
+      </p>
+      <Breakdown d={d} />
+      <div className={abilityStyles.grid}>
+        {heals.map((a) => (
+          <AbilityCard key={a.key} a={a} perMinute={perMinute.get(a.key) ?? null} />
+        ))}
+      </div>
+    </section>
+  );
+}
diff --git a/src/ui/results/LevelingPanel.tsx b/src/ui/results/LevelingPanel.tsx
new file mode 100644
index 0000000..7305604
--- /dev/null
+++ b/src/ui/results/LevelingPanel.tsx
@@ -0,0 +1,59 @@
+import { PULL_SEC } from "@/engine/leveling";
+import { useCharacter } from "@/state/character";
+import { fmtDec1, fmtInt } from "@/ui/stats/format";
+import { useDerived } from "@/ui/stats/useDerived";
+import { levelingRows } from "./healText";
+import styles from "./DamagePanel.module.css";
+
+/** Phase 8: time to kill and downtime against a same-level mob, collapsible like the stat weights. */
+export function LevelingPanel() {
+  const d = useDerived();
+  const setHeal = useCharacter((s) => s.setHeal);
+  if (!d.ok || !d.leveling) return null;
+  const v = d.leveling;
+  const r = v.result;
+  return (
+    <section className={styles.panel} data-testid="leveling-panel" aria-labelledby="leveling-title">
+      <details>
+        <summary className={styles.summaryToggle} data-testid="leveling-toggle">
+          <h2 id="leveling-title" className={styles.titleInline}>
+            Leveling
+          </h2>
+        </summary>
+        <p className={styles.line}>
+          One level-{v.mob.level} mob ({fmtInt(v.mob.health)} health, {fmtDec1(v.mob.autoAttackDps)} damage
+          per second before armor) with {v.solo ? "the spec's solo damage spells" : "the rotation"} (
+          {v.rotationLabel}
+          ): {fmtDec1(v.dps)} DPS. Food and drink of your level ({r?.rest.items ?? "–"}), {PULL_SEC} s to find
+          the next mob. All [VERIFY].
+        </p>
+        {v.selfHealName && (
+          <label className={styles.line}>
+            <input
+              type="checkbox"
+              data-testid="leveling-selfheal"
+              checked={v.useSelfHeal}
+              onChange={(e) => setHeal({ selfHeal: e.target.checked })}
+            />{" "}
+            Heal yourself with {v.selfHealName} instead of eating
+          </label>
+        )}
+        {r ? (
+          <table className={styles.table} data-testid="leveling-table">
+            <caption>Per kill of a same-level mob</caption>
+            <tbody>
+              {levelingRows(v).map((x) => (
+                <tr key={x.id} data-testid={`leveling-${x.id}`}>
+                  <th scope="row">{x.label}</th>
+                  <td>{x.value}</td>
+                </tr>
+              ))}
+            </tbody>
+          </table>
+        ) : (
+          <p className={styles.line}>The rotation deals no damage.</p>
+        )}
+      </details>
+    </section>
+  );
+}
diff --git a/src/ui/results/healText.ts b/src/ui/results/healText.ts
new file mode 100644
index 0000000..71e746d
--- /dev/null
+++ b/src/ui/results/healText.ts
@@ -0,0 +1,53 @@
+import type { ManaModel } from "@/engine/rotation";
+import type { LevelingView } from "@/state/derived";
+import { fmtDec1, fmtInt, fmtPct } from "@/ui/stats/format";
+
+/** Phase 8: one line on the mana model (shared with the Damage panel). */
+export function manaText(m: ManaModel, throughput: "DPS" | "HPS"): string {
+  const regen = `${fmtDec1(m.regenCasting)} regenerated while casting (${fmtDec1(m.regenIdle)} outside the five-second rule)`;
+  const spent = `Mana: ${fmtDec1(m.spent)} per second spent${m.returned > 0 ? `, ${fmtDec1(m.returned)} returned` : ""}, ${regen}`;
+  if (m.oomSeconds === null) return `${spent}; never runs out of mana`;
+  const sus = throughput === "DPS" ? m.sustainableDps : m.sustainableHps;
+  return `${spent}; out of mana after ${fmtInt(m.oomSeconds)} s, then ${fmtPct(m.sustainable * 100)} of the time: ${fmtDec1(sus)} sustainable ${throughput}`;
+}
+
+/** Phase 8: the rows of a leveling estimate (shared with the Compare panel). */
+export function levelingRows(v: LevelingView): { id: string; label: string; value: string; num: number }[] {
+  const r = v.result;
+  if (!r) return [];
+  return [
+    { id: "ttk", label: "Time to kill", value: `${fmtDec1(r.ttk)} s`, num: r.ttk },
+    {
+      id: "mana",
+      label: "Mana per kill",
+      value: r.manaPerKill === null ? "–" : fmtInt(r.manaPerKill),
+      num: r.manaPerKill ?? 0,
+    },
+    {
+      id: "bar",
+      label: "Kills per full mana bar",
+      value: r.killsPerBar === null ? "no limit" : fmtDec1(r.killsPerBar),
+      num: r.killsPerBar ?? 0,
+    },
+    {
+      id: "taken",
+      label: "Damage taken per kill",
+      value: `${fmtInt(r.damageTakenPerKill)} (armor ${fmtPct(r.armorReduction)})`,
+      num: r.damageTakenPerKill,
+    },
+    ...(r.selfHeal
+      ? [
+          {
+            id: "healing",
+            label: `${r.selfHeal.name} after each kill`,
+            value: `${fmtDec1(r.selfHeal.casts)} casts, ${fmtInt(r.selfHeal.mana)} mana, ${fmtDec1(r.selfHeal.seconds)} s`,
+            num: r.selfHeal.seconds,
+          },
+        ]
+      : []),
+    { id: "eat", label: "Eating per kill", value: `${fmtDec1(r.eatSec)} s`, num: r.eatSec },
+    { id: "drink", label: "Drinking per kill", value: `${fmtDec1(r.drinkSec)} s`, num: r.drinkSec },
+    { id: "downtime", label: "Downtime per kill", value: `${fmtDec1(r.downtimeSec)} s`, num: r.downtimeSec },
+    { id: "kph", label: "Kills per hour", value: fmtDec1(r.killsPerHour), num: r.killsPerHour },
+  ];
+}
diff --git a/src/ui/sim/SimPanel.tsx b/src/ui/sim/SimPanel.tsx
index 60567d0..f8d3065 100644
--- a/src/ui/sim/SimPanel.tsx
+++ b/src/ui/sim/SimPanel.tsx
@@ -22,12 +22,12 @@ function useSimInput() {
   const ch = useCharacter();
   const custom = useRotation((s) => s.custom);
   const sim = useRotation((s) => s.sim);
-  const { raceId, weaponIds, bonus, buffIds, target, weapons, pet } = ch;
+  const { raceId, weaponIds, bonus, buffIds, target, weapons, pet, heal } = ch;
   const customTarget = ch.custom;
   return useMemo(() => {
     const input = simInputFor(
       { tree, ranks, level, spells, pets },
-      { raceId, weaponIds, bonus, buffIds, target, custom: customTarget, weapons, pet },
+      { raceId, weaponIds, bonus, buffIds, target, custom: customTarget, weapons, pet, heal },
       custom,
     );
     const key = JSON.stringify([
@@ -43,6 +43,7 @@ function useSimInput() {
       custom,
       sim,
       pet,
+      heal,
     ]);
     return { input, key, sim };
   }, [
@@ -58,6 +59,7 @@ function useSimInput() {
     target,
     customTarget,
     weapons,
+    heal,
     pet,
     custom,
     sim,
@@ -103,7 +105,7 @@ function Sources({ r }: { r: SimResult }) {
   const max = Math.max(...r.sources.map((s) => s.share), 1);
   return (
     <table className={styles.table} data-testid="sim-breakdown">
-      <caption>Damage by source (mean per fight)</caption>
+      <caption>Damage and healing by source (mean per fight)</caption>
       <thead>
         <tr>
           <th>Source</th>
@@ -112,6 +114,7 @@ function Sources({ r }: { r: SimResult }) {
           <th>Casts</th>
           <th>Crit</th>
           <th>Avg hit</th>
+          {r.hps.mean > 0 && <th>HPS</th>}
         </tr>
       </thead>
       <tbody>
@@ -143,7 +146,8 @@ function Sources({ r }: { r: SimResult }) {
               </td>
               <td>{s.casts > 0 ? fmtDec1(s.casts) : "–"}</td>
               <td>{landed > 0 ? fmtPct((s.crits / landed) * 100) : "–"}</td>
-              <td>{landed > 0 ? fmtInt(s.damage / landed) : "–"}</td>
+              <td>{landed > 0 ? fmtInt((s.damage + s.healing) / landed) : "–"}</td>
+              {r.hps.mean > 0 && <td>{s.hps > 0 ? fmtDec1(s.hps) : "–"}</td>}
             </tr>
           );
         })}
@@ -255,6 +259,7 @@ export function SimPanel() {
   const running = s.status === "running";
   const r = s.result;
   const analytical = d.ok && d.damage ? d.damage.totalDps : null;
+  const analyticalHps = d.ok && d.damage ? d.damage.result.rotation.effectiveHps : null;
   return (
     <section className={styles.panel} data-testid="sim-panel" aria-labelledby="sim-title">
       <h2 id="sim-title" className={styles.title}>
@@ -306,6 +311,18 @@ export function SimPanel() {
               {fmtDec1(r.dps.max)}
             </span>
           </div>
+          {r.hps.mean > 0 && (
+            <div className={styles.summary}>
+              <span className={styles.dps} data-testid="sim-hps">
+                {fmtDec1(r.hps.mean)}
+              </span>
+              <span className={styles.unit}>HPS ± {fmtDec1(r.hps.stdev)}</span>
+              <span className={styles.meta} data-testid="sim-hps-ci">
+                after overheal · 95% CI {fmtDec1(r.hps.ci95[0])}–{fmtDec1(r.hps.ci95[1])}
+                {analyticalHps !== null && s.key === key ? ` · analytical ${fmtDec1(analyticalHps)}` : ""}
+              </span>
+            </div>
+          )}
           <p className={styles.meta}>
             {r.config.iterations} iterations of {r.config.fightSec} s, seed {r.config.seed} ·{" "}
             {fmtInt(r.elapsedMs)} ms
diff --git a/src/ui/stats/StatsPanel.tsx b/src/ui/stats/StatsPanel.tsx
index bc88f7f..63d2fbd 100644
--- a/src/ui/stats/StatsPanel.tsx
+++ b/src/ui/stats/StatsPanel.tsx
@@ -75,6 +75,7 @@ function Groups({ d }: { d: Ok }) {
         <Row label="Spirit" stat={s.primary.spi} testId="stat-spi" />
         <Row label="Health" stat={s.health} testId="stat-health" />
         <Row label="Mana" stat={s.mana} testId="stat-mana" />
+        <Row label="Armor" stat={s.armor} testId="stat-armor" />
       </Group>
       <Group title="Melee">
         <Row label="Attack power" stat={s.attackPower} testId="stat-ap" />
@@ -107,6 +108,24 @@ function Groups({ d }: { d: Ok }) {
           <Row label="Spell crit" stat={s.crit.spell} format={fmtPct} testId="stat-crit-spell" />
           <Row label="Spell hit" stat={s.hit.spell} format={fmtPct} testId="stat-hit-spell" />
           <Row label="Spell haste" stat={s.haste.spell} format={fmtPct} testId="stat-haste-spell" />
+          <Row label="Bonus healing" stat={s.healingPower} testId="stat-healing" />
+          {s.manaRegen && (
+            <>
+              <Row
+                label="Mana per second (Spirit)"
+                stat={s.manaRegen.spirit}
+                format={fmtDec1}
+                testId="stat-regen-spirit"
+              />
+              <Row label="Mana per 5 s" stat={s.manaRegen.mp5} format={fmtDec1} testId="stat-mp5" />
+              <Row
+                label="Regeneration while casting"
+                stat={s.manaRegen.whileCasting}
+                format={fmtPct}
+                testId="stat-regen-casting"
+              />
+            </>
+          )}
           {MAGIC_SCHOOLS.filter((sc) => s.spellPen[sc].value > 0).map((sc) => (
             <Row
               key={sc}
diff --git a/src/ui/stats/useDerived.ts b/src/ui/stats/useDerived.ts
index 2dd296c..6001c1d 100644
--- a/src/ui/stats/useDerived.ts
+++ b/src/ui/stats/useDerived.ts
@@ -29,11 +29,13 @@ export function useDeriveInputs(): { calc: CalcInput; ch: CharInput; custom: Spe
   const custom = useCharacter((s) => s.custom);
   const weapons = useCharacter((s) => s.weapons);
   const pet = useCharacter((s) => s.pet);
+  const heal = useCharacter((s) => s.heal);
+  const selfHeal = useCharacter((s) => s.selfHeal);
   const rotation = useRotation((s) => s.custom);
   return useMemo(
     () => ({
       calc: { tree, ranks, level, spells, pets },
-      ch: { raceId, weaponIds, bonus, buffIds, target, custom, weapons, pet },
+      ch: { raceId, weaponIds, bonus, buffIds, target, custom, weapons, pet, heal, selfHeal },
       custom: rotation,
       key: [
         tree,
@@ -49,6 +51,8 @@ export function useDeriveInputs(): { calc: CalcInput; ch: CharInput; custom: Spe
         custom,
         weapons,
         pet,
+        heal,
+        selfHeal,
         rotation,
       ],
     }),
@@ -66,6 +70,8 @@ export function useDeriveInputs(): { calc: CalcInput; ch: CharInput; custom: Spe
       custom,
       weapons,
       pet,
+      heal,
+      selfHeal,
       rotation,
     ],
   );
diff --git a/src/ui/talents/TalentTooltip.tsx b/src/ui/talents/TalentTooltip.tsx
index 00392a3..e247c5e 100644
--- a/src/ui/talents/TalentTooltip.tsx
+++ b/src/ui/talents/TalentTooltip.tsx
@@ -33,6 +33,12 @@ function ImpactLine({ label, x, testId }: { label: string; x: Impact; testId: st
       <span className={tone}>
         {fmtSigned(x.dps, fmtDec1)} DPS ({pctText(x.pct)})
       </span>
+      {Math.abs(x.hps) >= 0.05 && (
+        <span className={x.hps > 0 ? styles.green : styles.red} data-testid={`${testId}-hps`}>
+          {" "}
+          · {fmtSigned(x.hps, fmtDec1)} HPS ({pctText(x.hpsPct)})
+        </span>
+      )}
       {x.stats.length > 0 && (
         <div className={styles.grey}>
           {x.stats
````

### 7.7 Diff G: Playwright

Files: new `e2e/healing.spec.ts`, `e2e/healing-mobile.spec.ts`.

````diff
diff --git a/e2e/healing-mobile.spec.ts b/e2e/healing-mobile.spec.ts
new file mode 100644
index 0000000..47c56cd
--- /dev/null
+++ b/e2e/healing-mobile.spec.ts
@@ -0,0 +1,15 @@
+import { expect, test } from "@playwright/test";
+import { expectNoSeriousA11yIssues } from "./a11y";
+import { blockRemoteImages } from "./helpers";
+
+test("mobile: the Damage tab holds the Healing and Leveling panels", async ({ page }) => {
+  await blockRemoteImages(page);
+  await page.goto("./#v1.priest.60.0.vdgzDQ0LCw");
+  await page.getByRole("tab", { name: "Damage" }).click();
+  await expect(page.getByTestId("healing-panel")).toBeVisible();
+  await expect(page.getByTestId("hps-total")).toHaveText(/^\d+\.\d$/);
+  await page.getByTestId("leveling-toggle").click();
+  await expect(page.getByTestId("leveling-kph")).toBeVisible();
+  expect(await page.evaluate<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(393);
+  await expectNoSeriousA11yIssues(page, "mobile healing");
+});
diff --git a/e2e/healing.spec.ts b/e2e/healing.spec.ts
new file mode 100644
index 0000000..e5f4acb
--- /dev/null
+++ b/e2e/healing.spec.ts
@@ -0,0 +1,84 @@
+import { expect, test, type Page } from "@playwright/test";
+import { expectNoSeriousA11yIssues } from "./a11y";
+import { blockRemoteImages, node, watchErrors } from "./helpers";
+
+// Phase 8: Holy priest, 21 points in Holy (tiers 1-2): the Holy healing rotation (Renew, Greater Heal).
+const HOLY = "#v1.priest.60.0.vdgzDQ0LCw";
+
+test.beforeEach(async ({ page }) => {
+  await blockRemoteImages(page);
+});
+const num = async (page: Page, id: string) => Number(await page.getByTestId(id).textContent());
+
+test("healing panel: HPS, overheal and targets settings in the link, heal cards with HPM", async ({
+  page,
+}) => {
+  const w = watchErrors(page);
+  await page.goto(`./${HOLY}`);
+  await expect(page.getByTestId("healing-panel")).toBeVisible();
+  await expect(page.getByTestId("damage-panel")).toContainText("A healing rotation: see the Healing panel.");
+  const hps = await num(page, "hps-total");
+  expect(hps).toBeGreaterThan(300);
+  await expect(page.getByTestId("hps-row-greater-heal")).toBeVisible();
+  await expect(page.getByTestId("ability-greater-heal-hpm")).toHaveText(/^\d+\.\d\d$/);
+  await expect(page.getByTestId("ability-renew-healtick")).toHaveText(/ x 5$/);
+  await expect(page.getByTestId("heal-mana")).toContainText("out of mana after");
+  await node(page, "Improved Renew").hover(); // talent impact shows HPS for a healing rotation
+  await expect(page.getByTestId("impact-prev-hps")).toHaveText(/^ · −\d+\.\d HPS/);
+  await page.getByTestId("heal-overheal").fill("0");
+  await expect.poll(() => num(page, "hps-total")).toBeCloseTo(hps / 0.8, 0);
+  await page.getByTestId("heal-targets").selectOption("5");
+  await expect.poll(() => new URL(page.url()).hash).toBe("#v2.priest.60.0.vdgzDQ0LCw.CQMABQA");
+  // the link restores the settings
+  await page.goto("about:blank");
+  await page.goto("./#v2.priest.60.0.vdgzDQ0LCw.CQMABQA");
+  await expect(page.getByTestId("heal-overheal")).toHaveValue("0");
+  await expect(page.getByTestId("heal-targets")).toHaveValue("5");
+  w.check();
+});
+
+test("bonus healing and MP5 change the healing and the mana line", async ({ page }) => {
+  const w = watchErrors(page);
+  await page.goto(`./${HOLY}`);
+  const hps = await num(page, "hps-total");
+  await page.getByTestId("bonus-healing").fill("300");
+  await expect(page.getByTestId("stat-healing")).toContainText("300");
+  await expect.poll(() => num(page, "hps-total")).toBeGreaterThan(hps);
+  await page.getByTestId("bonus-mp5").fill("500"); // 100 mana per second, also while casting
+  await expect(page.getByTestId("heal-mana")).toContainText("100.0 regenerated while casting");
+  w.check();
+});
+
+test("leveling panel: kills per hour, self-heal between pulls in the link", async ({ page }) => {
+  const w = watchErrors(page);
+  await page.goto(`./${HOLY}`);
+  await expect(page.getByTestId("leveling-table")).toBeHidden();
+  await page.getByTestId("leveling-toggle").click();
+  await expect(page.getByTestId("leveling-panel")).toContainText(
+    "solo damage spells (Shadow Word: Pain, Holy Fire, Mind Blast, Smite)",
+  );
+  await expect(page.getByTestId("leveling-kph")).toContainText(/\d+\.\d/);
+  await expect(page.getByTestId("leveling-eat")).not.toContainText("0.0 s");
+  await page.getByTestId("leveling-selfheal").check();
+  await expect(page.getByTestId("leveling-selfheal")).toBeChecked();
+  await expect(page.getByTestId("leveling-eat")).toContainText("0.0 s");
+  await expect(page.getByTestId("leveling-healing")).toContainText("Greater Heal after each kill");
+  await expect.poll(() => new URL(page.url()).hash).toBe("#v2.priest.60.0.vdgzDQ0LCw.CQMUAwE");
+  await expectNoSeriousA11yIssues(page, "healing and leveling panels");
+  w.check();
+});
+
+test("simulation reports HPS; compare shows HPS and leveling rows", async ({ page }) => {
+  const w = watchErrors(page);
+  await page.goto(`./${HOLY}`);
+  await page.getByTestId("sim-iterations").fill("50");
+  await page.getByTestId("sim-run").click();
+  await expect(page.getByTestId("sim-hps")).toHaveText(/^\d+\.\d$/, { timeout: 30_000 });
+  await expect(page.getByTestId("sim-hps-ci")).toContainText("analytical");
+  await page.getByTestId("compare-pin").click();
+  await expect(page.getByTestId("compare-hps-delta")).toHaveText("+0.0");
+  await expect(page.getByTestId("compare-leveling-kph")).toBeVisible();
+  await page.getByTestId("heal-overheal").fill("50");
+  await expect(page.getByTestId("compare-hps-delta")).toHaveText(/^−\d+\.\d$/);
+  w.check();
+});
````

## 8. Tests (all in the diffs; numbers re-derived independently)

New Vitest tests: **29** (318 → 347): `src/engine/abilities/heal.test.ts` 10, `src/engine/leveling/leveling.test.ts` 3,
`src/engine/rotation/mana.test.ts` 4, `src/engine/sim/sim.test.ts` +6, `src/state/healing.test.ts` 6. Changed tests:
`stats.test.ts` (mapper names +aura 50/134/175), `special.test.ts` (27 handlers), `golden.test.ts` G12 (Holy Strike now
from the Protection rotation: the Holy rotation heals), `rotation.test.ts` (healer rotations must heal), `charCode.test.ts`
and `pets.test.ts` (tag 10 is the "unknown tag" example now), `manual.test.ts` (new effect keys), `perf.test.ts` (+2 cases).

### 8.1 Heal goldens (Python section 8.8 output = Vitest values, `toBeCloseTo(x, 6)`)
| # | Case | Value |
|---|---|---|
| H1 | Greater Heal r5, 300 bonus healing, no talents | hit **2217.1**; crit 3325.65; expected `2217.1 × (1 + crit × 0.5)` |
| H2 | Flash Heal r7 (level 56 rank at 60: 825 + 4.2 × 4) | **970.5** |
| H3 | Prayer of Healing, 3 targets | **734.8** × 3 |
| H4 | Renew | tick **226** × 5 (ticks crit, Q84) |
| H5 | Power Word: Shield | absorb **958**; HPM 958 × 0.8 / 500 |
| H6/H7 | Holy Light / Flash of Light | **1794.2** / **436.9** |
| H8–H10 | Healing Wave / Lesser Healing Wave / Chain Heal | **1872.1** / **948.7** / 720.7 + 360.35 + 180.175 = **1261.225** × (1 + crit × 0.5) |
| H11–H14 | Healing Touch / Rejuvenation / Regrowth / Tranquility | **2632** / tick **254** × 4 / **1106.8** + **163.3** × 7 / tick **305.1** × 5 × 3 targets, 10 s channel |
| T1 | On `2416e61` (or later), save the seven blocks of section 7 as `A.diff` … `G.diff`; `git apply --check` each, then `git apply` A, B, C, D, E, F, G. The groups depend on each other, so the tree compiles only after all seven | `git status` shows the 60 files of section 2/7 |
| T2 | Static checks | `tsc -b`, `eslint .`, `prettier --check .` clean |
| T3 | Unit tests | `vitest run` = **347** passed (heal 10, leveling 3, mana 4, sim +6, state healing 6); perf budgets met |
| T4 | Pipeline + manual data | `python3 -m unittest discover -s tools/pipeline/tests -t tools` = 59 OK with raw 71139; `report.manualValidation` 0 (new buffs validated) |
| T5 | Build | `npm run build` OK, main chunk ≈ 133 KB gzip |
| T6 | Manual check | `npm run dev`, open `#v1.priest.60.0.vdgzDQ0LCw`: Healing panel (≈ 618 HPS naked), Leveling panel; a mage link shows no Healing panel |
| T7 | e2e | port 4173 free, `npm run e2e` = **49** passed |
| T8 | Confirm no data change: rebuild to a temp dir with `--date 2026-12-02` and `diff -r` (empty) | empty diff |
| T9 | Docs (section 11): PLAN, KNOWN_LIMITS, CALC_MODEL, ARCHITECTURE, OPEN_QUESTIONS, README, CLAUDE.md; screenshots `docs/screenshots/phase8-healing.png`, `phase8-leveling.png` (Holy priest link, desktop) | docs reviewed; PLAN row 8 ✅ |
| T10 | Commit per diff group (or one commit per task), with the attribution lines | `git status` clean |

## 11. Documentation updates (task T9, exact text)

**PLAN.md** — tracker row after 7: `| 8 | Healing, mana efficiency & leveling | ✅ | HPS for 5 healer specs and hybrids, DPM/HPM, mana model with sustainable DPS/HPS, healing in the simulator, leveling panel, compare |` (also set row 7 to ✅). New section before "## Planned phases complete":
```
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
```
Replace "Next ideas" item 3 with `3. L1 item slots, then unlimited mana off by default (L40).` and add `8. L37: export the scripted heal spells (Holy Shock, Penance, Prayer of Mending) with a pipeline closure.`

**KNOWN_LIMITS.md** — set L2 to `✅ Phase 8: Int/Spirit/MP5/healing inputs, mana buffs, analytical mana model; unlimited mana stays on by default (L40)`, L7 to `✅ Phase 8: sustainable DPS/HPS and time to OOM with regeneration`, L30 `✅ Phase 8 (scripted heals: L37)`, L31 `✅ Phase 8`, L32 `✅ Phase 8 (simplified model: L39)`, L17 note "MP5 added (Q90)". New table "## Healing, mana and leveling (Phase 8)":
```
| L37 | Server-scripted heals are not modeled: Holy Shock, Penance, Prayer of Mending, Lay on Hands, Light's Vigil, Earth Shield, Lifebloom, Riptide's direct heal (their heal spells are not exported); coverage.json still classifies auras 134/136/175 as ignored | Holy paladin and Discipline priest HPS too low | Pipeline closure for these spells (manual id map, validated), then refresh coverage | ⬜ |
| L38 | Stat weights, tree totals and the heat map measure DPS only; HPS appears in talent tooltips and Compare | No healing EP | HPS weights with "Bonus healing" as the reference | ⬜ |
| L39 | Leveling is one same-level mob at a time: it always hits you (no avoidance, pets do not tank), 10 s between pulls, food/drink of your level, no resting regen beyond drinking, no travel, no mob resistances | Kills per hour is a comparison metric, not a prediction | Per-class pull habits, avoidance from defense | ⬜ |
| L40 | "Unlimited mana" stays on by default because the default character is naked (sustainable 6-9% for healers) | Burst numbers by default; sustainable shown next to them | Turn off once item slots (L1) give realistic mana | ⬜ |
| L41 | Heal procs and mana returns (Illumination, Water Shield, Divine Aegis, Bloom, Holy Binding) are expected values per cast, also in the simulator; Weakened Soul, Inspiration, Litany of Light, Renewed Hope are not modeled | Variance slightly low | Simulator events | ⬜ |
```

**CALC_MODEL.md** — new section "## 9. Healing, mana and leveling (Phase 8)" with the text of sections 4.1–4.5 of this plan (copy them), the decision on bonus healing (section 0), and the cross-check table (8.4).

**ARCHITECTURE.md** — new "## Phase 8: healing, mana, leveling" block with the module list of section 2 and: "Heals are parts of `AbilityResult` (`DamagePart.heal`/`absorb`); the simulator samples them like damage. URL tag 9 = `[overhealPct, targets, selfHeal]` (omitted at 20/3/0), bonus keys 20 healing, 21 mp5, 22 armor. Goldens: `#v2.priest.60.0..CQMoBQE`, `#v2.priest.60.0..AwgU2AQVKBboBw`." Add `src/engine/leveling` to the import-direction line (imports only `abilities` types).

**OPEN_QUESTIONS.md** — add Q84–Q90 (section 12) with status ❓.

**README.md** — in the Status paragraph add "and healing, mana efficiency and leveling (Phase 8: Healing panel with HPS, overheal and injured targets, DPM/HPM, sustainable DPS/HPS, Leveling panel)"; in the web-app paragraph add "The **Healing panel** (healer specs and any rotation with a heal) and the collapsible **Leveling panel** (time to kill, mana per kill, downtime, kills per hour vs a same-level mob) are under the Damage panel; their settings are part of the link."

**CLAUDE.md** — "(22 hand-written talent handlers" → "(27 hand-written talent handlers"; append to the Damage rules bullet: "Heals are heal/absorb parts of the same `AbilityResult` (`src/engine/abilities/heal.ts`); the simulator samples them; overheal and injured targets are URL tag 9." Add a bullet: "- Leveling (`src/engine/leveling`, pure) and the mana model (`manaModel` in `src/engine/rotation/analytical.ts`) only combine numbers of the evaluator; food/drink values come from Forever Food/Drink spells ([VERIFY Q88])."

## 12. Remaining uncertainties (add as Q84–Q90 to OPEN_QUESTIONS.md, status ❓)

| # | Question | Affects | How to check |
|---|---|---|---|
| Q84 | Heal crit = 150% (Holy Power → 175%)? Do HoT ticks crit in Forever (the engine assumes yes, like DoTs, Q47)? | Every HPS | Combat log of heal crits and Renew ticks |
| Q85 | Bonus healing = spell power (stat 45) + healing (stat 41) + aura 135; stat 42 and aura 13 do not heal; school spell power does not heal (e.g. "+holy damage") | Healing power | Character sheet "Bonus Healing" with a 41/42 item and Brilliant Wizard Oil |
| Q86 | Swiftmend heals the full 12 s Rejuvenation (with Rejuvenation's bonus healing) × Gift of Nature, and does not consume it; Riptide's direct heal; Chain Heal jump falloff exactly 50% | Druid/shaman HPS | Tooltips and logs |
| Q87 | Handler assumptions: Illumination returns 50% of the **base** cost of Holy Light/Flash of Light only (not Holy Shock, not modeled); Water Shield 2% of max mana per crit with no globe limit; Divine Aegis without the level cap; Holy Binding always triggers; Bloom always triggers on expiry | Mana and HPS of these talents | In-game mana and absorb logs |
| Q88 | Food/drink: the Classic item → spell link and Forever's per-5-s values (Drink 430 = 42 ...); does Spirit regeneration continue while drinking? | Leveling downtime | Drink at a known level, watch mana |
| Q89 | Leveling: mobs always hit (no avoidance), 10 s per pull, same-level mob ExpectedStat health/auto-attack DPS match real mobs | Kills per hour | Kill timings in a leveling zone |
| Q90 | Mana: MP5 also inside the five-second rule; out of mana the 5 s rule delay is ignored (sustainable share); armor = 2 × Agility + gear | Sustainable DPS/HPS, damage taken | Mana bar logs, character sheet armor |
