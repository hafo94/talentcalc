# Phase 9 implementation plan: Scripted heals + Shaman talent audit

Audience: the agent that implements this phase. Follow this document literally. When it says "exactly", copy the value or the code.
When something here contradicts an older doc, this document wins (diff E updates the older docs).

Everything below was checked against `data/raw/1.60.1.71139/` and implemented as a prototype in a scratch copy of the repo at commit
**`e6997dc`** (branch `claude/stoic-allen-90bng2`). The five diffs in section 12 were verified with `git apply --check` and applied in the
order A..E on a **fresh clone of `e6997dc`**; after regenerating the data (section 12.6) the tree was byte-identical to the prototype.

| Check | Before (e6997dc) | After (A..E + regenerated data) |
|---|---|---|
| `python3 -m unittest discover -s tools/pipeline/tests -t tools` (raw 71139 present) | 59 OK | **62 OK** (`test_phase9.py` +3) |
| `tsc -b`, `eslint .`, `prettier --check .` (full) | clean | clean |
| `vitest run` | 347 tests, 44 files | **371 tests, 47 files** |
| `vite build`, main chunk | 133.42 KB gzip | 138.05 KB gzip (+4.6 KB) |
| `playwright test --trace off` (pre-installed Chromium, desktop + mobile) | 49 | **51** (`e2e/shaman.spec.ts` +2) |
| perf budgets (`src/engine/sim/perf.test.ts`, `src/state/perf.test.ts`) | pass | pass (unchanged budgets) |
| `npm run audit:talents` (all 9 classes, 100 paired sims) | — | ~60 s; 447 talents; Shaman 1 flag (explained), other classes 75 (backlog L43) |
| `data/generated/**` | — | 12 files change; rebuild with `--date 2026-12-02`, sha256 in section 12.6 |

**How to apply.** Save each diff block of section 12 to a file and run `git apply <file>` in the order A, B, C, D, E; then run the
pipeline (section 12.6) and compare the checksums. The diffs touch disjoint file sets. If a hunk does not apply because the branch moved,
make the same change by hand. The generated data diff is 3.7 MB, so it is not embedded: regenerating it is deterministic and the
sha256 list is the exact expected result. Do not hand-edit `data/generated`.

---

## 0. Key decisions (summary)

| Topic | Decision | Evidence |
|---|---|---|
| **Where the scripted heals are** | Not a manual id map: the data names them. Every scripted ability's **tooltip** references the spells it really casts: Holy Shock r4 20930 "causing `$25902s1` Holy damage to an enemy, or `$25903s1` healing to an ally"; Penance r4 1316995 "`$1316993s1` Holy damage ... or `$1316991s1` healing ... every `$402261t2` sec for `$402261d`"; Light's Vigil r3 1311595 "`$1311596s1`". None of them is an `EffectTriggerSpell`, aura 332 override or misc value (their effects are a bare DUMMY, `Effect 3`, base 0). | `SpellEffect`/`Spell.Description_lang` of 71139 (section 1.1). |
| **Pipeline closure (generic)** | Pipeline **v5**: for every collected spell with source `ability`, follow the description references `$<id>` (`DESCRIPTION_REF_RE`). If the ability is scripted (an effect is DUMMY 3, DUMMY aura 4, periodic dummy aura 226, or the Forever weapon imbue effect 360) **all** references are followed; otherwise only references to a spell whose name starts with the ability's name. The followed ids are recorded in order as `Spell.links`. Effect 360 also exports its `SpellItemEnchantment` as `Spell.enchant` (`{id, spells:[{type, spell, points}]}`, types 1 on-hit and 3 while-enchanted) and follows those spells. Result: +165 spells (2,342 → 2,507), every other record unchanged except the new optional fields. | Quantified over all classes before choosing the rule (section 1.3): the same-name restriction keeps unrelated tooltips (Power Word: Shield → Weakened Soul) out. |
| **Evaluator** | New `scriptedCast` (`src/engine/abilities/scripted.ts`): an ability without own damage/heal effects but with links is evaluated with its linked spell's effects, school, family and crit attributes; cost, cast time, cooldown and rank stay the ability's. **Heal or damage**: `DamageContext.healer` (= rotation role "healer") → heal link first, else damage link first. So Holy Shock/Penance heal in the Holy paladin / Discipline rotations and deal damage in Retribution, Shadow and the healers' leveling (`solo`) rotations (derive now gives the solo rotation role "dps"). | Holy Shock heal 448.7 / damage 476.7 with 300 power (goldens G1). |
| **Channels** | Ticks from the ability's own periodic dummy (Blizzard: 8 s / 1 s) or from the first linked periodic-trigger aura with a duration (Penance 402261: 2000 ms / 1000 ms) **+1** when that aura has `Attributes_5 & 0x200` (START_PERIODIC_AT_APPLY, "instantly and every 1 sec") → Penance = **3** ticks over a 2 s channel. | 402261 attributes[5] = 1536. |
| **Prayer of Mending** | No heal spell is linked (401863 "heals" base 1, scripted): the value is the ability's own effect 0 (DUMMY 413 + 0.429 bonus healing at rank 3, tooltip `${($m1+($bh*$bc))*$<mult>}`), effect 1 = 5 jumps/charges. Heals per cast = `min(charges, setting)`, new Healing-panel setting "Prayer of Mending heals" (All 5 / 1..4), **URL tag 10** (absent = all charges; older decoders skip unknown tags). All heals counted at the cast. `[VERIFY Q91]` | 1240827 effects; aura 401877 `CumulativeAura 5`. |
| **Lay on Hands** | Effect 67 HEAL_MAX_HEALTH: heals the caster's maximum health, no crit, no modifiers; catalog kind **`burst`** → excluded from analytical HPS ("simulation only"), cast once per fight in the simulator (20 min category cooldown). Not in any default. `[VERIFY Q92]` | 10310 effects 67/30, category cooldown 1,200,000 ms. |
| **Light's Vigil** | Linked party heal 1311596 (704 + 0.143, target 132 → injured targets) counted **at the Light's Vigil cast** (in game it fires on the next Holy Shock, which it also makes cooldown-free; not modeled, L42). | 1311595/1311596. |
| **Earth Shield, Lifebloom** | Not learnable in Forever (no ability chain, no talent, only SoD rune remnants with a level-scaled `$healpower` description variable). They stay in `SCRIPTED_HEALS` for the reason text; L37 is closed. | `spells/<class>.json abilities`, `talents/*.json`. |
| **Other abilities with the same problem** | The same link fixes Blizzard, Rain of Fire, Hurricane, Volley, Consecration (aura 226 channels → linked tick spell) and Fire Nova (DUMMY). Not fixed: Flamestrike's DoT (aura 226 next to an own direct effect), Riptide's DUMMY direct part (base 0), Magma Totem/Inferno (summons, L22), talent dummies (Divine Aegis already a handler; Vindication, Lacerating Strikes, Contingency Plan, Spirit of Redemption → L43 backlog). | Section 1.3 table. |
| **New healer defaults** | Holy paladin: Divine Favor, **Light's Vigil**, **Holy Shock**, Holy Light (solo + Holy Shock). Discipline: Inner Focus, PW:S, **Penance**, Flash Heal (solo + Penance). Holy priest: Inner Focus, **Prayer of Mending**, Renew, Greater Heal. Retribution: + **Holy Shock** (skipped without the Holy talent). | HPS: Holy paladin 654.1 → 737.3, Discipline 555.9 → 571.3, Holy priest 824.1 → 955.8 (Phase 8 S-H scenario). |
| **Cross-check** | Scripted heals with a 1.5 s filler agree within 1% (Holy Shock + Flash of Light 0.0%, Penance + Flash Heal −1.0%, Prayer of Mending + Flash Heal +0.1%: S9-H, < 3%). The new **defaults** drift: Holy priest −4.3%, Holy paladin −3.0% (cooldown entries wait behind 2.5 s casts in the simulator; the analytical model has no collisions, CALC_MODEL section 6) → their test bound is 5% (S9-D); the Phase 8 S-H tests keep 3% with the Phase 8 entries pinned. | Section 8.4. |
| **Shaman imbues** | Modeled from the data for all four (`src/engine/abilities/imbues.ts`): Windfury (proc aura 439431: **20%, 1.5 s internal cooldown, procs on auto attacks and melee specials** — ProcTypeMask 0x14; linked 16361: 333 AP with talent mods, 2 attacks), Rockbiter (16313 aura 99 554 + 16.5/level above 54 = **653 AP** at 60, a stat), Flametongue (proc 100%: points of 16344 / 100 × weapon speed = **106.8** per 3.8 s hit + Flametongue Attack 0.1 SP), Frostbrand (16353, 169.2 + 0.1 SP at **9 PPM** `[VERIFY Q93]`). The hard-coded `WINDFURY {20, 2, 333}` (white hits only) is gone from the engine. Elemental Weapons now applies (op 3 on 16361/16313, op 0 on the procs). | Section 1.4. |
| **Choosing an imbue** | The Enhancement default keeps `selfBuffs: ["Windfury Weapon"]` (old links unchanged). The editor's catalog now offers the 4 imbues with the default entry `{kind: "maintain", buff: true}`; an imbue entry **replaces** the self-buff imbue, the first one counts (Forever shamans cannot dual wield), and an imbue entry is **never cast** (analytical skip reason "weapon imbue: applied before the fight", simulator `SimEntry.skip`). URL: no change (tag 6 entries; `buff` comes from the catalog default). | `classes.json` shaman `dualWield: false`. |
| **Shaman handlers (+3, 27 → 30)** | **Maelstrom Weapon** 408498 (every 5 stacks a free instant Lightning Bolt; stacks at PPM v1 × weapon speed per main-hand hit), **Stormstrike** 17364 (the aura-271 debuff +20% on the next LB/CL/ES within 12 s as a share of those casts), **Elemental Devastation** 30160 (+9% melee crit × uptime of direct spell crits; new `RotationEffect.meleeCritPct`). All expected values in both engines (not simulator events). | Formulas section 4.3, tests S1–S3. |
| **Shaman rotations** | Elemental: + Lightning Mastery (burst) + **Earth Shock** (cooldown; 555 per 1.5 s GCD beats Lightning Bolt's 595 per 2 s cast; shares the 6 s Shock category with Flame Shock, so Reverberation now counts). Enhancement: + Rage of the Farseer (burst) + Earth Shock. Lightning Shield is **not** added: its orbs only strike attackers. | Section 1.5. |
| **`learn` bug** | The Lightning Mastery chain holds the legacy *passive* rank 16582 (rank 5, cooldown 0) next to the talent's active 16166; `learn` picked 16582 and a burst entry with no cooldown, GCD or duration **hung the simulator** (infinite same-time wakes). Fix: active spells win over passive ranks. | Test S4. |
| **"No DPS effect" notes** | New pure `talentRelevance` (`src/engine/rotation/relevance.ts`) + derive: invested talents whose effects are threat/defensive/utility auras or ops, cost/regeneration only, or spell modifiers that match no spell the rotation casts get a `noEffect` / `manaOnly` note with a reason ("affects Fire Nova, Magma Totem, not in the rotation", "dodge: no damage or healing"); burst talents of the rotation get `simOnly`; 7 Shaman DUMMY talents have a manual reason (`SCRIPTED_NO_EFFECT`, each with tooltip evidence). The Stats panel note gets three sections; the talent tooltip shows the reason instead of "Not modeled". | e2e `shaman.spec.ts`. |
| **Audit tool** | `npm run audit:talents -- [--class x] [--spec n] [--sim N] [--seed s] [--out f.md] [--json f.json]`: `tools/audit/talents.mjs` runs Vitest with `TALENT_AUDIT=1` (vite.config.ts then includes only `src/**/*.audit.ts`), the runner `src/audit/talents.audit.ts` calls the pure `auditClass` (`src/audit/talentAudit.ts`): per talent of a fully talented spec (rules ignored), analytical ΔDPS/ΔHPS of removing it (through `derive`, like the tooltip), Δ net mana/s, simulated ΔDPS with paired seeds (± 95% CI) and ΔHPS; flags zero-impact talents whose max-rank tooltip matches `damage|critical|crit|haste|attack speed|attack power|spell power|heal(s/ed/ing)` and that have no explaining note. Fixed bench per class (`AUDIT_GEAR`: race, weapons; raid buffs + debuffs; boss; default pet). | Section 9. |
| **Not done (by design)** | Analytical burst uptimes (Rage of the Farseer, Lightning Mastery stay simulation only, L28); Lightning Shield (needs being attacked); Healing Stream / Mana Tide / fire totems (L22); Mental Dexterity's undocumented DUMMY effect 1 (Q94). | — |

Pre-existing finding (not fixed, reported): axe-core flags **color-contrast (serious)** on the shaman class name and ability-card names
(shaman blue `#0070DE` on the dark panel) whenever a shaman is selected; the existing a11y tests never select a shaman. Suggest a
follow-up (lighter shaman text color); `e2e/shaman.spec.ts` therefore does not call `expectNoSeriousA11yIssues`.

---
## 1. Verified data facts (build 1.60.1.71139)

### 1.1 Scripted heals (top ranks)

| Ability (id) | Own effects | Link (from the tooltip) | Value at 60 (+300 bonus healing / spell power) |
|---|---|---|---|
| Holy Shock r4 (20930), talent rank 1 = 1311606 | DUMMY base 0; cost 325; category 892, 10 s | heal 25903 (effect 10, 320, coef 0.429, target 21), damage 25902 (effect 2, 348, 0.429) | heal 448.7, damage 476.7 |
| Penance r4 (1316995), talent 402174 | DUMMY; channeled; cost 385; category 2414, 12 s | damage 1316993 (92, 0.19), heal 1316991 (425, 0.19), timing 402261 (aura 23 every 1000 ms, duration 2000 ms, Attributes_5 0x600) | 3 ticks: heal 3 × 482, damage 3 × 149 |
| Light's Vigil r3 (1311595), talent | 2 × DUMMY; 1.5 s cast; cost 1340; category 2576, 6 s | aura 1311597, party heal 1311596 (704, 0.143, targets [132, 31]) | 746.9 × injured targets (3) |
| Prayer of Mending r3 (1240827), talent 401859 | effect 0 DUMMY 413, coef 0.429; effect 1 DUMMY 5 (jumps); category 1181, 10 s | aura 401877 (stacks 5), radius 401880 — no heal value (401863 base 1) | 541.7 × 5 charges |
| Lay on Hands r3 (10310) | effect 67 HEAL_MAX_HEALTH, effect 30 (550 mana to the target); category 56, 1,200 s; no cost | — | caster's maximum health |
| Earth Shield 408514 / Lifebloom 408124 | DUMMY with `$<healpower>` variable formulas | — | **not learnable** in Forever (no chain, no talent) |

### 1.2 How the link was found (evidence per mechanism)
- `EffectTriggerSpell`: none of the parents trigger anything (Holy Shock, Penance, Light's Vigil, Prayer of Mending: `EffectTriggerSpell 0`). The
  Penance *child* auras do (402261 → 402284), which the existing closure already follows once 402261 is collected.
- Aura 332 (action bar override) only links the SoD "Gain the X ability" spells (402844 → 402174, 402832 → 401859): already followed.
- Misc values: 0 on all DUMMY parents. `SpellClassOptions` family masks: Holy Shock 25902/25903 share 0x200000 with the parent but so do other
  paladin spells; not a usable link.
- **Description tokens**: every parent names its children (`$25903s1`, `$1316991s1`, `$402261d`, `$1311596s1`). For Windfury Weapon
  (effect 360) the tooltip names its attack spell 16361 (`$16361s1` AP, `$16361s2` attacks) and the enchantment 1669 names the proc aura 439431.

### 1.3 All classes: abilities whose value is only reachable through a tooltip link
Measured with the pipeline seeds (class abilities and talents) over every description reference not yet collected:

| Group | Abilities | Phase 9 |
|---|---|---|
| DUMMY ability, linked damage/heal | Holy Shock, Penance, Light's Vigil, Fire Nova | fixed (scriptedCast) |
| Periodic dummy (aura 226) channel/AoE, linked tick spell | Blizzard, Rain of Fire, Hurricane, Volley, Consecration | fixed (Blizzard r6: 8 ticks of 1279949; Hurricane 10, Volley 6, Consecration 8, Rain of Fire 4) |
| Own direct effect + aura 226 DoT link | Flamestrike (DoT 1279983..) | not modeled (L42) |
| Weapon imbue (effect 360) | Windfury, Rockbiter, Flametongue, Frostbrand Weapon | fixed (imbues.ts) |
| Value in the ability's own DUMMY | Prayer of Mending (heal), Riptide (direct part base 0) | Prayer of Mending fixed; Riptide not (Q86, L42) |
| HEAL_MAX_HEALTH | Lay on Hands | fixed |
| Summons | Magma Totem (8187), Inferno (22699), Searing Totem "Attack" | L22 |
| Talent DUMMY proc auras | Divine Aegis (handler), Vindication, Lacerating Strikes, Contingency Plan, Spirit of Redemption, Ignite/Flurry/Enrage (handlers or backlog) | L43 backlog |

### 1.4 Shaman imbues

| Imbue (top rank) | Effect 360 misc → SpellItemEnchantment | Spells | Values at 60 |
|---|---|---|---|
| Windfury Weapon r4 16362 | 1669: Effect 3 (equip) 439431, points 20 | 439431 aura 4, proc chance 20, ProcCategoryRecovery 1500, ProcTypeMask 20 (auto attacks 0x4 + melee specials 0x10); link 16361: aura 99 333 AP (family 0x800000), effect 19 2 extra attacks | 333 AP (466.2 with Elemental Weapons 3/3, op 3 +40%) |
| Rockbiter Weapon r7 16316 | 1664: Effect 3 16313 | 16313 aura 99 554 (+16.5/level from 54, family 0x400000) | 653 AP (783.6 with Elemental Weapons, op 3 +20%) |
| Flametongue Weapon r6 16342 | 1666: Effect 3 436519, points 100 | 436519 proc chance 100, mask 20; links 16344 DUMMY 2498 (+78/level from 56) and 10444 Flametongue Attack (effect 2, 0, coef 0.1) | 2810 / 100 × 3.8 = 106.78 per hit (+15% Elemental Weapons, op 0) |
| Frostbrand Weapon r5 16356 | 1668: Effect 1 (combat) 16353, points 0 | 16353 effect 2 158 (+perLevel → 169.2 at 60), coef 0.1, slow | 169.2 at 9 PPM (no chance in the data) |

### 1.5 Shaman spells that matter for the rotations
Earth Shock r7 (10414) and Flame Shock share `category 19` with a 6 s category cooldown (Reverberation −1 s). With all Elemental talents and
+300 spell power: Earth Shock 555.1 per 1.5 s GCD (370/s), Lightning Bolt 595.2 per 2.0 s (298/s), Chain Lightning 762.5 per 2.0 s (6 s
cooldown), Fire Nova r5 329.7 per GCD (220/s, 6 s): Earth Shock is worth a slot, Fire Nova is not. Lightning Mastery: talent 16166 (15 s,
3 min cooldown) vs legacy passive chain rank 16582. Rage of the Farseer 425336: aura 342 +30% attack speed, 25 s, 3 min.

---

## 2. Module structure and import direction

```
tools/pipeline/{constants,spells}.py   PIPELINE_VERSION 5, DESCRIPTION_REF_RE, description_links, enchant_of; Spell.links/enchant
src/data/types.ts                      Spell.links?, Spell.enchant?
src/engine/abilities/scripted.ts       NEW scriptedCast, ATTR5_START_PERIODIC_AT_APPLY
src/engine/abilities/imbues.ts         NEW imbueOf, imbueStatEffects, procChance, isImbue, FROSTBRAND_PPM
src/engine/abilities/{evaluate,heal,spellbook,types}.ts   scripted casts, Flametongue script, Prayer of Mending, Lay on Hands,
                                       learn prefers active spells, HealSettings.mendingHeals, DamageContext.healer, RotationEffect.meleeCritPct
src/engine/rotation/{analytical,selfBuffs,prepare,evaluate,catalog}.ts   imbue lines (procRateWithCooldown, imbueOfCtx), imbue entries,
                                       Rockbiter stat, healer flag, catalog offers imbues and scripted abilities, Lay on Hands = burst
src/engine/rotation/relevance.ts       NEW talentRelevance, NO_EFFECT_AURAS, NO_EFFECT_OPS, SCRIPTED_NO_EFFECT
src/engine/talents/special/handlers.ts Maelstrom Weapon, Stormstrike, Elemental Devastation (30 handlers)
src/engine/sim/{model,engine,procs,petModel}.ts   imbues from the data (Windfury ICD + specials, Flametongue/Frostbrand procs), imbue entries never cast
src/engine/stats/talentEffects.ts      NotModeledReason + "noEffect" | "manaOnly" | "simOnly"
src/state/{charCode,character,derived}.ts   URL tag 10, heal.mendingHeals, solo rotation role "dps", notModeled with relevance
src/ui/{results/HealingPanel,stats/NotModeledNote,talents/TalentTooltip}.tsx   setting, note sections, tooltip reason
src/audit/{talentAudit.ts,talentAudit.test.ts,talents.audit.ts}, tools/audit/talents.mjs, package.json, vite.config.ts   audit tool
data/manual/rotations.json, e2e/shaman.spec.ts, docs/** (incl. docs/audits/shaman-talents.md), README.md, CLAUDE.md
```
Import direction unchanged: `stats` <- `combat` <- `abilities` (scripted, imbues) <- `talents/special` <- `rotation` (relevance) <- `pets`
<- `sim`. `src/audit` imports `state` and `engine` and is never imported by the app.

## 3. Data contracts

Pipeline v5 (`manifest.pipelineVersion` 5; counts.spells 2,507; raw table `SpellItemEnchantment` added to `rawTables`):
```ts
interface Spell {
  // ... unchanged fields ...
  links?: number[]; // description references followed (in order of appearance, deduplicated); only on class abilities that have some
  enchant?: { id: number; spells: { type: number; spell: number; points: number }[] }; // effect 360 only; type 1 on hit, 3 equip
}
```
Examples (exact): `20930.links = [25902, 25903]`; `1316995.links = [1316993, 1316991, 402261]`; `1240827.links = [401880, 401877]`;
`1311595.links = [1311597, 1311596]`; `16362.links = [16361]`, `16362.enchant = {id: 1669, spells: [{type: 3, spell: 439431, points: 20}]}`;
`16342.links = [16344, 10444]`; `16356.enchant.spells = [{type: 1, spell: 16353, points: 0}]`; `10187.links = [1279949]`.

`HealSettings.mendingHeals?: number` (absent = all charges). `CharacterCode.mending?: number` = URL **tag 10** `[n]`, 1 ≤ n ≤ `MENDING_MAX` 9,
omitted when absent (golden: `[10, 1, 2]` = `CgEC`, e.g. `#v2.priest.60.0.2dczCw0JCgkKCwoLCwkNDQ0LCw.CgEC`). Two tests that used tag 10 as
"unknown" now use 11. `NotModeledReason` adds `"noEffect" | "manaOnly" | "simOnly"`. `RotationEffect.meleeCritPct?`. `DamageContext.healer?`.
`StateEval` (sim) adds `windfuryProc` and `imbueProc`. Rotation entries: an imbue entry is `{ ability, kind: "maintain", buff: true }`.

## 4. Algorithms
Exact text in diff E (`docs/CALC_MODEL.md` section 10); summary:

### 4.1 Scripted casts (`scriptedCast`)
`mode = healer ? heal ?? damage : damage ?? heal`; spell' = ability ⊕ link {school, family, attributes, effects 2/10}; ticks = own
aura-226 period, else first linked aura-23 spell with a duration: `floor(duration/period) + (Attributes_5 & 0x200 ? 1 : 0)`; every direct
part's count × ticks; note "scripted: heals with X (id) x N ticks". Prayer of Mending and Lay on Hands are in `healParts`.

### 4.2 Imbues
Analytical (`imbueLines`, after white damage): `attempts/s = (MH landed white + (specials ? landed MH melee casts : 0)) / 60`;
Windfury `procs/s = r p / (1 + r p c)`; extra DPS = procs × attacks × expected white hit with +AP; extra hits = procs × attacks × hit%.
Proc imbues: `procs/min = (MH landed white + WF extra hits + specials) × chance/100`, chance = proc chance or `PPM × unhasted speed / 60`;
a "procs" cast line (like Seal of Command). Simulator: `weaponHit` rolls the proc imbue on every landed main-hand hit (extra attacks too,
specials if the data says so), then Windfury on non-extra hits when `t ≥ windfuryReady` (set to t + 1.5 s on a proc).

### 4.3 Shaman handlers
See CALC_MODEL 10.3. Maelstrom LBs/min = `hits × min(1, speed × v1/60) / v2`; Stormstrike share = `min(1, ss × (1 − e^(−elig × 12/60)) / elig)`;
Elemental Devastation = `v0 × (1 − e^(−crits × 10/60))` melee crit, only when the rotation has melee.

### 4.4 Relevance (`talentRelevance(t, book, cast)`)
Order: manual `SCRIPTED_NO_EFFECT[spellId]`; kind ability or no effects → null; per effect: 107/108 with a no-effect op → label; op not in
`OP_LABEL` → null; matches a cast spell → op 14 = mana, else null (DPS-relevant); else collect matching class ability names (none →
"unmatched"); auras 85/134 → mana; `NO_EFFECT_AURAS` → label; anything else → null. Result: names → `noEffect "affects A, B, not in the
rotation"` (more than 4 names → "A, B, C, D and N more"); unmatched → `noEffect "affects spells that are not in the rotation (totem or proc
effects)"`; mana → `manaOnly`; labels → `noEffect "<labels>: no damage or healing"`. `cast` = available rotation abilities, cast lines (procs),
self-buffs and their links/enchant spells (so Elemental Weapons counts as used through 16361).

## 5. UI
- Healing panel: "Prayer of Mending heals" select (`heal-mending`: "All 5", 1..4) next to Injured targets, only when the evaluated rotation
  has an available Prayer of Mending; tag 10 in the link.
- Stats panel note: summary "Talents not modeled or without DPS effect (n)"; new sections "Simulation only (burst cooldowns)", "Mana only
  (sustainable DPS/HPS, time to out of mana)", "No DPS or HPS effect".
- Talent tooltip: `impact-note` shows "No DPS or HPS effect: <detail>.", "Mana only: changes sustainable DPS/HPS and time to out of mana.",
  "Burst cooldown: counted in the simulation only.", "Inactive: <detail>." or the old "Not modeled: its DPS is not counted.".
- Rotation editor: the four imbues and the scripted abilities appear in the ability list (catalog).

## 6. Shaman audit (also `docs/audits/shaman-talents.md`, diff E)
Bench: Orc, Arcanite Reaper, raid buffs + debuffs, boss, every talent of the spec at max rank, default rotation; Δ = DPS lost without the
talent, sim = 200 paired fights. **Before** = e6997dc, **after** = Phase 9.

| Tree / talent | Expected (data, max rank) | Before ana / sim | After ana / sim | Verdict | Fix |
|---|---|---|---|---|---|
| E Convection | −10% cost (op 14) | 0 / 0 | 0 / 0, −21.1 mana/s | mana | note |
| E Concussion | +5% LB/CL/ES | 11.2 / 10.8 | 12.7 / 11.8 | correct | — |
| E Elemental Devastation | spell crits → +9% melee crit 10 s | 0 / 0 | 0 / 0 (Elemental); > 0 in hybrids | fixed | handler |
| E Reverberation | −1 s Shock cd | 0 / 0 | 6.9 / 3.5 | fixed (rotation) | Earth Shock |
| E Elemental Alacrity | −0.5 s LB/CL | 40.6 / 41.9 | 30.6 / 30.4 | correct | — |
| E Call of Flame | Flame Shock +15%, +9 s | 7.5 / 12.4 | 14.9 / 13.6 | correct | — |
| E Elemental Focus | Clearcasting | 0 / −1.0 | 0 / −2.2 ± 2.5 | mana | note |
| E Elemental Warding | −10% damage taken | 0 | 0 | no DPS effect | note |
| E Trial by Fire | Fire Nova, Magma Totem | 0 | 0 | no DPS effect | note |
| E Eye of the Storm | pushback | 0 | 0 | no DPS effect | note |
| E Earthbound | Earthbind roots | 0 | 0 | no DPS effect | manual note |
| E Elemental Reach | range | 0 | 0 | no DPS effect | manual note |
| E Call of Thunder | +5% crit LB/CL | 10.1 / 9.7 | 8.0 / 8.0 | correct | — |
| E Lightning Overload | 30% half copy | 30.7 / 29.9 | 24.2 / 24.8 | correct | — |
| E Elemental Fury | +100% crit bonus | 19.3 / 18.8 | 20.0 / 18.8 | correct | — |
| E Lightning Mastery | 15 s burst | 0 / 0 | 0 / −1.1 ± 2.2 | sim only | burst + `learn` fix |
| H Earth's Grasp | totems | 0 | 0 | no DPS effect | note |
| H Thundering Strikes | +5% crit (290) | 16.4 / 16.5 | 18.7 / 20.9 | correct (sim too) | — |
| H Ancestral Knowledge | +10% Int | 2.0 / 2.1 | 2.5 / 2.6 | correct | — |
| H Guardian Totems | totems | 0 | 0 | no DPS effect | note |
| H Mental Dexterity | AP = 100% Int (+ DUMMY 20) | 19.5 / 19.9 | 20.6 / 21.8 | correct (Q94) | — |
| H Improved Lightning Shield | orbs +15% | 0 | 0 | no DPS effect | note (attackers only) |
| H Elemental Weapons | imbues +20/+40/+15% | 0 / 0 | 4.0 / 4.4 | fixed | imbues from data |
| H Shamanistic Focus | −45% Shock cost | 0 | 0, −32.3 mana/s | mana | note |
| H Anticipation | dodge | 0 | 0 | no DPS effect | note |
| H Toughness | Stamina | 0 | 0 | no DPS effect | — |
| H Flurry | +30% speed 3 swings | 21.0 / 24.2 | 20.2 / 24.9 | correct | — |
| H Stormstrike | 100% weapon + 20% debuff | 50.4 / 55.0 | 80.7 / 82.2 | fixed | debuff handler, WF on specials |
| H Improved Ghost Wolf | travel | 0 | 0 | no DPS effect | manual note |
| H Spirit Weapons | parry, threat | 0 | 0 | no DPS effect | manual note |
| H Mental Quickness | SP/healing = 30% Int | 2.3 / 2.4 | 5.5 / 5.4 | correct | — |
| H Improved Stormstrike | regen, reset on dodge/parry | 0 | 0 | mana | manual note |
| H Maelstrom Weapon | 5 stacks → free instant LB | 0 / 0 | 16.3 / 16.5 | fixed | handler |
| H Rage of the Farseer | +30% attack speed 25 s | 0 / 0 | 0 / 7.9 ± 5.2 | sim only | burst |
| R Improved Healing Wave | −0.5 s | 115.5 HPS / 117.4 | same | correct | — |
| R Tidal Focus | cost, hit | 0 | 0, −11.9 mana/s | mana | — |
| R Mindfulness | regen while casting | 0 | 0, −13.2 mana/s | mana | note |
| R Natural Grace, Healing Focus, Ancestral Healing, Improved Reincarnation, Totemic Focus, Restorative Totems | threat, pushback, armor, Reincarnation, totems | 0 | 0 | no HPS effect | notes |
| R Water Shield | mana on crits | 0 | 0, −4.2 mana/s | mana | handler (Phase 8) |
| R Tidal Mastery | +5% heal crit | 17.2 / 16.7 | same | correct | — |
| R Mana Tide Totem | totem | 0 | 0 | mana (L22) | — |
| R Healing Way | +25% Healing Wave | 138.6 / 138.9 | same | correct | — |
| R Nature's Swiftness | instant | 0 / 1.2 | same | sim only | note |
| R Purification | +10% | 67.7 / 67.4 | same | correct | — |
| R Riptide | HoT; DUMMY direct base 0 | −25.8 / −30.5 | same | correct | Riptide's GCD heals less than Healing Wave's time |

Full specs: Elemental 280.4 → 312.0 DPS (sim 278.4 → 293.7), Enhancement 264.8 → 347.9 (sim 271.0 → 358.6), Restoration 744.4 HPS unchanged.
Answers to the owner's questions: Thundering Strikes did and does raise crit in both engines; Flurry and Windfury were simulated, Maelstrom
Weapon and Rage of the Farseer were not modeled at all; the imbue was a hard-coded Windfury (white hits only, no talent mods, Rockbiter/Flametongue/
Frostbrand absent); no shock except Flame Shock was in either rotation; Lightning Shield cannot deal damage without being attacked;
Mental Dexterity/Quickness work (AP and spell power from Int); Stormstrike's 100% weapon strike was right, its 71139 debuff was missing;
Earthbound, Trial by Fire and Lightning Mastery are crowd control, AoE/totem and a burst.

## 7. Notes for the implementer
- Apply A..E in order; run the pipeline (12.6) before `npm test` (the TS tests read the regenerated spells).
- `vite.config.ts` reads `process.env.TALENT_AUDIT`; `npm test` never runs `*.audit.ts`.
- The audit prints only the report (Vitest output is hidden); on failure run `TALENT_AUDIT=1 AUDIT_CLASS=shaman npx vitest run`.
- Do not "fix" the 5% bound of S9-D to 3%: the drift is real model behavior (section 0).

## 8. Tests (all in the diffs; numbers re-derived by the Python script of section 13)

### 8.1 Pipeline (`tools/pipeline/tests/test_phase9.py`, +3; `test_phase3/4.py`: version 5, 2,507 spells)
- Holy Shock 20930 links `[25902, 25903]` (heal 320, damage 348); Penance 1316995 `[1316993, 1316991, 402261]`, 402261 duration 2000;
  Light's Vigil 1311595 `[1311597, 1311596]`; 25903 has source `triggered`; the priest file contains 1316991/1316993/402261.
- Power Word: Shield 10901 has no `links` (Weakened Soul is another name).
- Windfury 16362 links `[16361]`, enchant `{1669, [{3, 439431, 20}]}`; 439431 chance 20, recovery 1500; 16361 effects `[(99, 333), (0, 2)]`;
  Rockbiter 16316 enchant `[{3, 16313, 0}]`; Flametongue 16342 links `[16344, 10444]`; Frostbrand 16356 enchant `[{1, 16353, 0}]`.

### 8.2 Goldens (`src/engine/abilities/scripted.test.ts`, 8 tests, `toBeCloseTo(x, 6)`)
| # | Scenario | Values |
|---|---|---|
| G1 | Holy Shock r4, talent only, Human paladin: healing rotation +300 healing / Retribution +300 spell power | heal 448.7, expected 448.7 × (1 + crit × 0.5); damage 476.7, no heal |
| G2 | Penance, talent only: Discipline +300 healing / Shadow +300 spell power | 3 ticks, channel 2 s; heal 482/tick; damage 149/tick |
| G3 | Light's Vigil / Prayer of Mending (talent only, +300 healing) | LV 746.9, 3 targets; PoM 541.7 × 5; setting 2 → 2 heals, expected × 2/5 |
| G4 | Lay on Hands as a burst entry | heal = maximum health, crit 0, skipped "… simulation only" |
| G5 | Blizzard r6, +300 spell power, boss | 8 ticks of 158.6 × 0.94 (average Frost resist) |
| G6 | Windfury, Orc + Arcanite Reaper, Stormstrike entry | `procRateWithCooldown(20/60, 0.2, 1.5) × 60 = 3.6363636363636362`; Elemental Weapons 3/3 raises the Windfury DPS |
| G7 | Rockbiter entry | AP +653 (783.6 with Elemental Weapons 3/3); no Windfury line; skipped "weapon imbue: applied before the fight" |
| G8 | Flametongue / Frostbrand entries | proc hit 106.78 × 0.94; Frostbrand 169.2 × 0.94; `FROSTBRAND_PPM` 9 |

### 8.3 Handlers (`src/engine/talents/special/shaman.test.ts`, 5 tests)
S1 Maelstrom 5/5 extra DPS = `(MH landed swings × 38/60 / 5) × LB expected / 60` (recomputed from the result); S2 Stormstrike debuff pct =
`20 × min(1, SS/min × land × (1 − e^(−ES/min × 12/60)) / ES/min)`, abilities `[LB, CL, ES]`; S3 Elemental Devastation = `9 × (1 − e^(−ES
crits/min × 10/60))` and the white crit rises by exactly that, none in the Elemental rotation; S4 `learn("Lightning Mastery")` = 16166;
S5 `talentRelevance`: Elemental Warding `{noEffect, "damage taken: no damage or healing"}`, Convection `manaOnly`, Trial by Fire
`"affects Fire Nova, Magma Totem, not in the rotation"`, Concussion `null`, Spirit Weapons `noEffect`.

### 8.4 Simulator (`src/engine/sim/sim.test.ts`, +8)
S9-1 Enhancement (all 18 talents, Arcanite Reaper, Stormstrike/Flame Shock/Earth Shock) analytical vs sim < 3% (190.2 vs 188.7, −0.8%), Windfury
source present. S9-2 Thundering Strikes paired ΔDPS > 10 (≈ 20). S9-H Holy Shock + Flash of Light 266.5/266.6, Penance + Flash Heal
548.1/542.7, Prayer of Mending + Flash Heal 1025.1/1025.8: < 3%. S9-D defaults < 5%: Holy priest 955.8/915.0 (−4.3%), Discipline 571.3/566.5
(−0.8%), Holy paladin 737.3/715.3 (−3.0%). Existing S-H tests pin the Phase 8 entries of the three changed healer rotations; M1 likewise.

### 8.5 Other changed tests
`special.test.ts` 30 handlers; `rotation.test.ts` accepts "needs the talent Holy Shock" in Retribution; `heal.test.ts` (Lifebloom is
"unknown ability Lifebloom"); `charCode.test.ts` (+1: tag 10 golden `[10,1,2]` = `CgEC`, bad value rejected; unknown tag example 11);
`pets.test.ts` unknown tag 11; `src/audit/talentAudit.test.ts` (+2, smoke: Enhancement 18 rows, the five fixed talents > 1 DPS and
> 0 simulated, Shamanistic Focus mana > 0, Rage of the Farseer `simOnly`, Anticipation `noEffect: dodge`, 0 flags, markdown rows).

### 8.6 e2e (`e2e/shaman.spec.ts`, +2)
1. `#v2.shaman.60.0.oZIzDQoJCh0RCwsVEw0.AgXwYwAAAA` (Enhancement 36 points, Arcanite Reaper): tooltips of Elemental Weapons, Maelstrom
   Weapon, Thundering Strikes show "Last point: −x.x DPS" (not −0.0); Rage of the Farseer "Burst cooldown: counted in the simulation only.";
   Shamanistic Focus "Mana only"; breakdown lists Windfury Weapon and Maelstrom Weapon; the note lists Improved Lightning Shield "affects
   Lightning Shield, not in the rotation".
2. `#v1.priest.60.0.2dczCw0JCgkKCwoLCwkNDQ0LCw` (Holy 48 with Prayer of Mending): select 2 heals → hash `#v2.priest.60.0.2dczCw0JCgkKCwoLCwkNDQ0LCw.CgEC`,
   HPS drops, the link restores the select.

## 9. All-class audit backlog (KNOWN_LIMITS L43)
`npm run audit:talents -- --sim 100` on the Phase 9 tree (447 talents; "zero" = no analytical DPS/HPS/mana change; "suspicious" = zero,
a damage/crit/haste/healing keyword, and no explaining note):

| Class | Talents | Zero | Suspicious | Suspicious talents (spec, current note, simulated Δ when ≥ 0.5) |
|---|---|---|---|---|
| warrior | 47 | 33 | 4 | Spearing Strike (Arms, ability); Blood Craze (Fury, special); Enrage (Fury, special); Shield Slam (Protection, ability) |
| paladin | 48 | 33 | 11 | Infusion of Light (Holy, special); Oath of Light (Holy, ability); Consecrated Ground (Holy, special); Shield Specialization (Protection, unsupported); Holy Shield (Protection, ability); Reckoning (Protection, special); Iron Creed (Protection, special); Vindication (Retribution, special); Eye for an Eye (Retribution, special); Repentance (Retribution, ability); Vengeance (Retribution, special) |
| hunter | 48 | 32 | 11 | Improved Mend Pet (BM, special); Summon Hawk (BM, ability); Intimidation (BM, ability); Bestial Wrath (BM, sim +10.0); Rapid Killing (MM, special); Trueshot Aura (MM, ability); Scatter Shot (MM, ability); Counterattack (SV, ability); Resourcefulness (SV, special); Strider Kick (SV, ability); Lacerating Strikes (SV, special) |
| rogue | 52 | 36 | 8 | Remorseless Attacks (Assassination, special); Vile Poisons (Assassination); Venom (Assassination, special); Puncturing Wounds (Combat, special); Riposte (Combat, ability); Opportunity (Subtlety); Ghostly Strike (Subtlety, ability); Death Mark (Subtlety, ability) |
| priest | 48 | 25 | 12 | Martyrdom (Disc, special); Renewed Hope (Disc, special); Power Infusion (Disc, ability); Holy Nova (Holy, ability); Blessed Recovery (Holy, special); Inspiration (Holy, special); Searing Light (Holy, special); Holy Binding (Holy); Litany of Light (Holy, special); Spirit of Redemption (Holy, special); Blackout (Shadow, special); Vampiric Embrace (Shadow, ability) |
| shaman | 50 | 25 | 1 | Elemental Devastation (Elemental: correct, no melee in the rotation) |
| mage | 53 | 37 | 11 | Arcane Concentration (Arcane, special, sim +2.9); Arcane Blast (Arcane, ability); Arcane Shielding (Arcane); Pyroblast (Fire, ability); Heating Up (Fire, special); Master of Elements (Fire, special); Blast Wave (Fire, ability); Ice Lance (Frost, ability); Shatter (Frost, special); Winter's Chill (Frost, special); Ice Barrier (Frost, ability) |
| warlock | 51 | 30 | 9 | Soul Siphon (Affliction, special); Wrack (Affliction, ability); Demonic Energies (Demonology, special); Demonic Sacrifice (Demonology); Improved Shadow Bolt (Destruction); Shadowburn (Destruction, ability); Pyroclasm (Destruction, special); Bane of Havoc (Destruction, ability); Shadow and Flame (Destruction) |
| druid | 50 | 25 | 8 | Nature's Grace (Balance, special); Moonkin Form (Balance, ability); Lacerate (Feral, ability); Predatory Discipline (Feral, special); Blood Frenzy (Feral, special); Leader of the Pack (Feral, special); Rend and Tear (Feral, special); Primal Bite (Feral, ability) |

Total 75 outside the Shaman. Before Phase 9 the Shaman had 18 flags (old keyword rule). Patterns for the next batches: "ability" =
talent abilities missing from the default rotations (Pyroblast, Shadowburn, Ghostly Strike, Ice Lance ...); "special" = DUMMY handlers
(Shatter, Master of Elements, Vengeance, Nature's Grace ...); no note = handlers or spell mods on spells not cast (Improved Shadow Bolt in
Destruction, Holy Binding without Flash Heal, Vile Poisons without poisons).

## 10. Ordered tasks (each with its acceptance check)
| # | Task | Acceptance |
|---|---|---|
| T1 | Apply diff A (pipeline) and run `python3 tools/pipeline/build_data.py --build 1.60.1.71139 --date 2026-12-02` | `sha256sum -c` of section 12.6 all OK; pipeline tests 62 OK |
| T2 | Apply diff B (types + engine + engine tests) | `tsc -b` clean; `vitest run src/engine` passes |
| T3 | Apply diff C (state, UI, audit tool, vite/package config) | `vitest run` 371 pass; `npm run audit:talents -- --class shaman --sim 200` prints "Suspicious zero-impact talents: 1" with the section 6 numbers |
| T4 | Apply diff D (rotations.json, e2e) | `npm run build`, `npm run e2e` 51 pass |
| T5 | Apply diff E (docs incl. `docs/audits/shaman-talents.md`, README, CLAUDE.md) | `npm run lint`, `npm run format:check` clean |
| T6 | Full run: pipeline tests, typecheck, lint, format:check, test, build, e2e; commit everything incl. `data/generated` | all green; one commit (or one per diff) on `claude/stoic-allen-90bng2` |

## 11. Remaining uncertainties (Q91–Q95 in OPEN_QUESTIONS, diff E)
- Q91 Prayer of Mending heals per cast (5 charges vs 1 + 5 jumps), crit per bounce.
- Q92 Lay on Hands crit/modifiers/mana drain.
- Q93 Flametongue speed formula, Frostbrand 9 PPM, Windfury 1.5 s internal cooldown and procs on specials.
- Q94 Mental Dexterity effect 1 (DUMMY 20).
- Q95 heal-vs-damage choice by role; Light's Vigil timing.
- Also: the description-reference rule depends on Forever's tooltips naming the scripted spells; a future build that rewrites a tooltip
  would silently drop a link (the pipeline tests pin the five key links).

## 12. The diffs (verified against e6997dc with `git apply --check`, applied in order A..E)

Fences are `~~~~` because diff E contains Markdown code fences. Save the text between the fences (without them) to a file.

### 12.1 Diff A: Pipeline v5: description links and imbue enchantments (tools/pipeline, tests)

~~~~diff
diff --git a/tools/pipeline/constants.py b/tools/pipeline/constants.py
index affc70b..8cc4b0c 100644
--- a/tools/pipeline/constants.py
+++ b/tools/pipeline/constants.py
@@ -3,7 +3,7 @@ import re
 
 BUILD_DEFAULT = "1.60.1.71139"
 ERA_BUILD_DEFAULT = "1.15.9.70576"
-PIPELINE_VERSION = 4
+PIPELINE_VERSION = 5
 
 # (ChrClasses.ID, token, TraitTreeID, ClassMask). Verified against SkillLineXTraitTree + SkillLineAbility.
 CLASS_TREES = [
@@ -66,6 +66,16 @@ EFFECT_DUMMY = 3
 AURA_DUMMY = 4
 JUDGEMENT_PARENT_PREFIXES = ("Seal of ", "Judgement of ")
 JUDGEMENT_CHILD_PREFIX = "Judgement of "
+# Phase 9: server-scripted abilities. A class ability whose effect is DUMMY (Holy Shock, Penance, Light's Vigil, Fire Nova),
+# a periodic dummy (aura 226: Blizzard, Rain of Fire, Consecration, Flamestrike's DoT) or a Forever weapon imbue (effect 360)
+# names the spells it really casts only in its tooltip ($25903s1, $402261d, $16361s2). Those description references are
+# followed and recorded as Spell.links. Other abilities follow only references to a spell of the same name (or a name that
+# starts with it: "Rockbiter Weapon (Passive)").
+EFFECT_WEAPON_IMBUE = 360
+AURA_PERIODIC_DUMMY = 226
+DESCRIPTION_REF_RE = re.compile(r"\$(?:@spell(?:desc|name|icon))?(\d{3,})")
+# SpellItemEnchantment.Effect_i values that cast a spell: 1 COMBAT_SPELL (on hit), 3 EQUIP_SPELL (aura while enchanted).
+ENCHANT_SPELL_EFFECTS = {1, 3}
 
 # ---- Coverage classification (modern aura enum; names uncertain tagged [VERIFY]) ----
 APPLY_AURA_EFFECTS = {6, 35, 65, 119, 128, 129, 143}
diff --git a/tools/pipeline/spells.py b/tools/pipeline/spells.py
index 8e2d6e1..ed09bf7 100644
--- a/tools/pipeline/spells.py
+++ b/tools/pipeline/spells.py
@@ -10,13 +10,15 @@ _RANK_RE = re.compile(r"^Rank (\d+)$")
 
 
 class Seed:
-    __slots__ = ("classes", "sources", "ability_classes", "skill_lines")
+    __slots__ = ("classes", "sources", "ability_classes", "skill_lines", "links", "enchant")
 
     def __init__(self):
         self.classes = set()
         self.sources = set()
         self.ability_classes = set()
         self.skill_lines = {}      # classId -> lowest skill line id
+        self.links = []            # Phase 9: description references followed (C.DESCRIPTION_REF_RE)
+        self.enchant = None        # Phase 9: weapon imbue (effect 360) -> SpellItemEnchantment record
 
 
 def spec_skill_lines(db):
@@ -39,6 +41,42 @@ def _is_dummy(e):
     return I(e["Effect"]) == C.EFFECT_DUMMY or (I(e["Effect"]) == 6 and I(e["EffectAura"]) == C.AURA_DUMMY)
 
 
+def _scripted(rows):
+    return any(_is_dummy(e) or I(e["Effect"]) == C.EFFECT_WEAPON_IMBUE or
+               (I(e["Effect"]) == 6 and I(e["EffectAura"]) == C.AURA_PERIODIC_DUMMY) for e in rows)
+
+
+def description_links(db, sid, rows):
+    """Phase 9: spell ids referenced by the description that the spell scripts (see C.DESCRIPTION_REF_RE)."""
+    names = db.by_id("SpellName")
+    name = names[str(sid)]["Name_lang"]
+    desc = (db.by_id("Spell").get(str(sid)) or {}).get("Description_lang", "") or ""
+    scripted = _scripted(rows)
+    out = []
+    for m in C.DESCRIPTION_REF_RE.finditer(desc):
+        k = int(m.group(1))
+        if k == sid or k in out or str(k) not in names:
+            continue
+        if scripted or names[str(k)]["Name_lang"].startswith(name):
+            out.append(k)
+    return out
+
+
+def enchant_of(db, rows):
+    """Phase 9: the SpellItemEnchantment of a Forever weapon imbue (effect 360, misc[0] = enchantment id), or None."""
+    for e in rows:
+        if I(e["Effect"]) != C.EFFECT_WEAPON_IMBUE:
+            continue
+        r = db.by_id("SpellItemEnchantment").get(e["EffectMiscValue_0"])
+        if not r:
+            return None
+        procs = [{"type": I(r["Effect_%d" % i]), "spell": I(r["EffectArg_%d" % i]),
+                  "points": I(r["EffectPointsMin_%d" % i])}
+                 for i in range(3) if I(r["Effect_%d" % i]) in C.ENCHANT_SPELL_EFFECTS and I(r["EffectArg_%d" % i])]
+        return {"id": I(r["ID"]), "spells": procs}
+    return None
+
+
 def collect_spells(db, talent_spell_class, report):
     """talent_spell_class: spellId -> classId. Returns dict spellId -> Seed."""
     names = db.by_id("SpellName")
@@ -81,8 +119,8 @@ def collect_spells(db, talent_spell_class, report):
     while work:
         sid = work.popleft()
         parent = seeds[sid]
+        kids = []
         for e in effects.get(str(sid), []):
-            kids = []
             t = I(e["EffectTriggerSpell"])
             if t:
                 kids.append(t)
@@ -92,19 +130,25 @@ def collect_spells(db, talent_spell_class, report):
                 j = int(F(e["EffectBasePointsF"]))
                 if str(j) in names and names[str(j)]["Name_lang"].startswith(C.JUDGEMENT_CHILD_PREFIX):
                     kids.append(j)
-            for k in kids:
-                if k == 0 or str(k) not in names:
-                    continue
-                child = seed(k)
-                changed = False
-                if "triggered" not in child.sources:
-                    child.sources.add("triggered")
-                    changed = True
-                if not parent.classes <= child.classes:
-                    child.classes |= parent.classes
-                    changed = True
-                if changed:
-                    work.append(k)
+        # Phase 9: description links and weapon imbue spells of class abilities
+        if "ability" in parent.sources:
+            rows = effects.get(str(sid), [])
+            parent.links = description_links(db, sid, rows)
+            parent.enchant = enchant_of(db, rows)
+            kids += parent.links + [x["spell"] for x in (parent.enchant or {}).get("spells", [])]
+        for k in kids:
+            if k == 0 or str(k) not in names:
+                continue
+            child = seed(k)
+            changed = False
+            if "triggered" not in child.sources:
+                child.sources.add("triggered")
+                changed = True
+            if not parent.classes <= child.classes:
+                child.classes |= parent.classes
+                changed = True
+            if changed:
+                work.append(k)
     return seeds
 
 
@@ -232,6 +276,10 @@ def build_spell(db, sid, seed, icons, report=None):
                        if eq and I(eq["EquippedItemClass"]) >= 0 else None)
     ss = db.by_spell("SpellShapeshift").get(s)
     rec["shapeshiftMask"] = u32(I(ss["ShapeshiftMask_0"])) if ss else 0
+    if seed.links:
+        rec["links"] = list(seed.links)
+    if seed.enchant:
+        rec["enchant"] = seed.enchant
     return rec
 
 
diff --git a/tools/pipeline/tests/test_phase3.py b/tools/pipeline/tests/test_phase3.py
index c85f798..bc24424 100644
--- a/tools/pipeline/tests/test_phase3.py
+++ b/tools/pipeline/tests/test_phase3.py
@@ -60,7 +60,7 @@ class TestPhase3(unittest.TestCase):
 
     def test_manual_values_match_spell_effects(self):
         self.assertEqual(load(self.d, "report.json")["manualValidation"], [])
-        self.assertEqual(load(self.d, "manifest.json")["pipelineVersion"], 4)
+        self.assertEqual(load(self.d, "manifest.json")["pipelineVersion"], 5)
 
 
 @needs_raw
diff --git a/tools/pipeline/tests/test_phase4.py b/tools/pipeline/tests/test_phase4.py
index 8fba361..88c28a1 100644
--- a/tools/pipeline/tests/test_phase4.py
+++ b/tools/pipeline/tests/test_phase4.py
@@ -21,7 +21,7 @@ class TestPhase4(unittest.TestCase):
             self.assertTrue(all(c["classId"] == f["classId"] for c in f["abilities"]), tok)
             ids |= {s["id"] for s in f["spells"]}
         self.assertEqual(ids, {s["id"] for s in full["spells"]})
-        self.assertEqual(len(full["spells"]), 2342)
+        self.assertEqual(len(full["spells"]), 2507)  # Phase 9: + description links and imbue spells
 
     def test_judgement_closure(self):
         pal = {s["id"]: s for s in load(self.d, "spells/paladin.json")["spells"]}
@@ -32,7 +32,7 @@ class TestPhase4(unittest.TestCase):
         self.assertEqual([(e["effect"], e["base"], e["spCoef"]) for e in jc["effects"]], [(2, 356, 0.429)])
         self.assertIn(20286, pal)  # Judgement of Righteousness
         self.assertNotIn(707, pal)  # Seal of Fury DUMMY base 707 (Immolate) is a number, not a judgement
-        self.assertEqual(load(self.d, "manifest.json")["pipelineVersion"], 4)
+        self.assertEqual(load(self.d, "manifest.json")["pipelineVersion"], 5)
 
 
 if __name__ == "__main__":
diff --git a/tools/pipeline/tests/test_phase9.py b/tools/pipeline/tests/test_phase9.py
new file mode 100644
index 0000000..3f4845d
--- /dev/null
+++ b/tools/pipeline/tests/test_phase9.py
@@ -0,0 +1,45 @@
+"""Phase 9 pipeline additions: description links of scripted abilities and weapon imbue enchantments."""
+import unittest
+
+from ._fixtures import build_dir, load, needs_raw
+
+
+@needs_raw
+class TestPhase9(unittest.TestCase):
+    def setUp(self):
+        self.d = build_dir()
+        self.sp = {s["id"]: s for s in load(self.d, "spells.json")["spells"]}
+
+    def test_scripted_heal_links(self):
+        # Holy Shock r4 (DUMMY) -> 25902 damage (348, 0.429) and 25903 heal (320, 0.429)
+        self.assertEqual(self.sp[20930]["links"], [25902, 25903])
+        self.assertEqual([(e["effect"], e["base"]) for e in self.sp[25903]["effects"]], [(10, 320)])
+        self.assertEqual([(e["effect"], e["base"]) for e in self.sp[25902]["effects"]], [(2, 348)])
+        # Penance r4 -> damage 1316993, heal 1316991 (425, 0.19), channel timing 402261 (2 s, 1 s ticks)
+        self.assertEqual(self.sp[1316995]["links"], [1316993, 1316991, 402261])
+        self.assertEqual(self.sp[402261]["duration"]["ms"], 2000)
+        # Light's Vigil r3 -> aura 1311597, party heal 1311596 (704, 0.143, target 132)
+        self.assertEqual(self.sp[1311595]["links"], [1311597, 1311596])
+        self.assertIn("triggered", self.sp[25903]["sources"])
+        pri = {s["id"] for s in load(self.d, "spells/priest.json")["spells"]}
+        self.assertTrue({1316991, 1316993, 402261} <= pri)
+
+    def test_unscripted_abilities_follow_same_name_only(self):
+        # Power Word: Shield names Weakened Soul (another name): not a link
+        self.assertNotIn("links", self.sp[10901])
+
+    def test_weapon_imbues(self):
+        wf = self.sp[16362]
+        self.assertEqual(wf["links"], [16361])
+        self.assertEqual(wf["enchant"], {"id": 1669, "spells": [{"type": 3, "spell": 439431, "points": 20}]})
+        self.assertEqual(self.sp[439431]["proc"]["chance"], 20)
+        self.assertEqual(self.sp[439431]["proc"]["categoryRecoveryMs"], 1500)
+        self.assertEqual([(e["aura"], e["base"]) for e in self.sp[16361]["effects"]], [(99, 333), (0, 2)])
+        self.assertEqual(self.sp[16316]["enchant"]["spells"], [{"type": 3, "spell": 16313, "points": 0}])
+        self.assertEqual(self.sp[16342]["links"], [16344, 10444])
+        self.assertEqual(self.sp[16356]["enchant"]["spells"], [{"type": 1, "spell": 16353, "points": 0}])
+        self.assertEqual(load(self.d, "manifest.json")["pipelineVersion"], 5)
+
+
+if __name__ == "__main__":
+    unittest.main()
~~~~

### 12.2 Diff B: Types and engine: scripted casts, Prayer of Mending, Lay on Hands, imbues, Shaman handlers, relevance, simulator, engine tests

~~~~diff
diff --git a/src/data/types.ts b/src/data/types.ts
index e2401e5..6745222 100644
--- a/src/data/types.ts
+++ b/src/data/types.ts
@@ -395,6 +395,10 @@ export interface Spell {
   effects: SpellEffect[];
   equipped: EquippedRequirement | null;
   shapeshiftMask: number;
+  /** Phase 9 (pipeline v5): spells the description references and the spell scripts (Holy Shock -> its heal and damage spells). */
+  links?: number[];
+  /** Phase 9: a Forever weapon imbue (effect 360): its SpellItemEnchantment and the spells it casts (1 on hit, 3 while enchanted). */
+  enchant?: { id: number; spells: { type: number; spell: number; points: number }[] };
 }
 export interface AbilityChain {
   classId: number;
diff --git a/src/engine/abilities/evaluate.ts b/src/engine/abilities/evaluate.ts
index 474894b..0d6e75d 100644
--- a/src/engine/abilities/evaluate.ts
+++ b/src/engine/abilities/evaluate.ts
@@ -21,6 +21,8 @@ import {
   type RollChances,
 } from "@/engine/combat";
 import { SCRIPTED_HEALS, healParts } from "./heal";
+import { imbueOf } from "./imbues";
+import { scriptedCast } from "./scripted";
 import { OP, collectMods, type ModTotals } from "./mods";
 import { learn } from "./spellbook";
 import type {
@@ -244,6 +246,25 @@ export const SCRIPTS: Readonly<Record<string, Script>> = {
       };
     },
   },
+  // Phase 9: Flametongue Weapon: proc points / 100 x weapon speed on top of Flametongue Attack (imbues.ts) [VERIFY Q93]
+  "Flametongue Weapon (proc)": {
+    directBonus: ({ ctx }) => {
+      const speed = ctx.stats.weapons.mainHand?.speed ?? 0;
+      const im = imbueOf(
+        ctx.selfBuffs,
+        ctx.book.spells,
+        ctx.mods,
+        ctx.book.classSet,
+        speed,
+        effectValue,
+        ctx.level,
+      );
+      const v = im?.proc?.bonus ?? 0;
+      return v > 0
+        ? { value: v, text: `${r1(v)} fire damage at ${speed} s weapon speed [VERIFY Q93]` }
+        : null;
+    },
+  },
   // "an additional $s2% damage if the target is afflicted by Immolate"
   Incinerate: {
     multiplier: ({ ctx, spell }) =>
@@ -307,7 +328,9 @@ function chancesFor(
   mods: ModTotals,
 ): RollChances | string {
   const kind = kindOf(spell);
-  const critMod = mods.flat(OP.CRIT_CHANCE);
+  // Phase 9: rotation uptime crit of melee attacks (Elemental Devastation)
+  const meleeCrit = kind === "melee" ? ctx.effects.reduce((a, fx) => a + (fx.meleeCritPct ?? 0), 0) : 0;
+  const critMod = mods.flat(OP.CRIT_CHANCE) + meleeCrit;
   const hitMod = mods.flat(OP.HIT_CHANCE);
   let c: RollChances;
   if (kind === "spell") c = spellChances(ctx.view, hitMod, critMod);
@@ -490,8 +513,11 @@ export function evaluateAbility(
     return {
       key,
       available: false,
-      reason: "server-scripted heal: its amount is not in the client data (L37)",
+      reason: "server-scripted heal: its amount is not in the client data",
     };
+  // Phase 9: a scripted ability heals or deals damage with the spells its tooltip names (Spell.links)
+  const scripted = procSpell ? null : scriptedCast(ctx.book, spell, ctx.healer === true);
+  if (scripted) spell = scripted.spell;
   const kind = kindOf(spell);
   const script = SCRIPTS[key];
   const slot: AttackSlot | null =
@@ -579,6 +605,10 @@ export function evaluateAbility(
       },
     }),
   );
+  if (scripted) {
+    if (scripted.ticks > 1) for (const p of parts) if (p.kind === "direct") p.count *= scripted.ticks;
+    notes.push(scripted.note);
+  }
   // combo points are awarded on a landed hit; an ability without damage (Slice and Dice) always "lands"
   const land = parts[0]?.chances.land ?? 100;
   comboPoints *= land / 100;
@@ -715,7 +745,9 @@ export function evaluateWhite(ctx: DamageContext, slot: AttackSlot, extraAp = 0)
   const o = ctx.view[slot];
   if (!w || !o) return null;
   const skill = ctx.stats.weaponSkill[slot]?.value ?? ctx.level * 5;
-  const t = whiteTable(o, slot, skill, ctx.view.level);
+  const meleeCrit = slot === "ranged" ? 0 : ctx.effects.reduce((a, fx) => a + (fx.meleeCritPct ?? 0), 0);
+  const ov = meleeCrit > 0 ? { ...o, crit: { ...o.crit, value: o.crit.value + meleeCrit } } : o;
+  const t = whiteTable(ov, slot, skill, ctx.view.level);
   const mult = damageMultiplier(ctx, slot === "ranged" ? "Auto Shot" : "Melee", 1, slot, []);
   const normalHit =
     (w.perSwing + (extraAp / AP_PER_DPS) * w.speed) *
diff --git a/src/engine/abilities/heal.test.ts b/src/engine/abilities/heal.test.ts
index eac8d52..327c24c 100644
--- a/src/engine/abilities/heal.test.ts
+++ b/src/engine/abilities/heal.test.ts
@@ -94,14 +94,16 @@ describe("heal goldens: no talents, 300 bonus healing, level 60 (hit = base + co
     expect(d.ability("Prayer of Healing").healTargets).toBe(5);
     expect(d.ability("Greater Heal").healTargets).toBe(1);
     expect(d.ability("Greater Heal").effectiveHeal).toBe(d.ability("Greater Heal").expectedHeal);
+    // Phase 9: Holy Shock heals through Spell.links; Lifebloom is not learnable in Forever (no ability chain, no talent)
     const p = runDamage({
-      classToken: "paladin",
-      race: "HUMAN",
-      talents: maxSpec("paladin", 0),
-      entries: [E("Holy Shock")],
+      classToken: "druid",
+      race: "TAUREN",
+      talents: maxSpec("druid", 2),
+      rotation: "druid-restoration",
+      entries: [E("Lifebloom")],
     });
-    const hs = p.result.abilities[0]!;
-    expect(hs.available ? "" : hs.reason).toMatch(/server-scripted heal/);
+    const lb = p.result.abilities[0]!;
+    expect(lb.available ? "" : lb.reason).toBe("unknown ability Lifebloom");
   });
 });
 
diff --git a/src/engine/abilities/heal.ts b/src/engine/abilities/heal.ts
index 71ad926..895467c 100644
--- a/src/engine/abilities/heal.ts
+++ b/src/engine/abilities/heal.ts
@@ -7,6 +7,9 @@ import type { DamageContext, DamagePart, SourceLine } from "./types";
 
 /** SpellEffect.Effect 10 HEAL, 35 APPLY_AREA_AURA_PARTY (Tranquility, Healing Stream). EffectAura 8 PERIODIC_HEAL, 69 SCHOOL_ABSORB. */
 export const HEAL_EFFECT = 10;
+/** Phase 9: SpellEffect.Effect 67 HEAL_MAX_HEALTH (Lay on Hands: "an amount equal to the Paladin's maximum health"). */
+export const HEAL_MAX_HEALTH_EFFECT = 67;
+const DUMMY = 3;
 export const AREA_AURA_PARTY = 35;
 export const AURA_PERIODIC_HEAL = 8;
 export const AURA_SCHOOL_ABSORB = 69;
@@ -22,22 +25,26 @@ export const PARTY_SIZE = 5;
 export const HEAL_CRIT_BONUS = 0.5;
 /** src: Chain Heal tooltip (Forever): "Each jump is 50% as effective as the previous target." */
 export const CHAIN_HEAL_JUMP_FACTOR = 0.5;
-/** Server-scripted heals whose amount is not in the class data (DUMMY effects; the heal spells are not exported, L37). */
-export const SCRIPTED_HEALS: ReadonlySet<string> = new Set([
-  "Holy Shock",
-  "Penance",
-  "Prayer of Mending",
-  "Lay on Hands",
-  "Light's Vigil",
-  "Earth Shield",
-  "Lifebloom",
-]);
+/**
+ * Phase 9: no server-scripted heal is left unmodeled. Holy Shock, Penance and Light's Vigil heal through Spell.links
+ * (scripted.ts), Prayer of Mending and Lay on Hands below. Earth Shield and Lifebloom (SoD rune spells with a level-scaled
+ * "$healpower" formula) are not learnable in Forever: no ability chain and no talent in the class data. Kept for names.
+ */
+export const SCRIPTED_HEALS: ReadonlySet<string> = new Set(["Earth Shield", "Lifebloom"]);
+/**
+ * src: Prayer of Mending tooltip (Forever, 401859): "heals them for ${($m1+($bh*$bc))*$<mult>} ... Jumps up to $s2 times":
+ * effect 0 (DUMMY) holds the heal and its coefficient, effect 1 the charges (5). Each charge heals once (the aura 401877
+ * stacks to 5) [VERIFY Q91]. All heals are counted at the cast (the bounces follow damage taken).
+ */
+export const MENDING_CHARGES_EFFECT = 1;
 
 /** Heal parts of a spell's effects: does the spell heal or absorb? */
 export function healsOf(spell: Spell): boolean {
   return spell.effects.some(
     (e) =>
       e.effect === HEAL_EFFECT ||
+      e.effect === HEAL_MAX_HEALTH_EFFECT ||
+      (spell.name === "Prayer of Mending" && e.effect === DUMMY && e.index === 0 && (e.spCoef ?? 0) > 0) ||
       ((e.effect === APPLY_AURA || e.effect === AREA_AURA_PARTY) && e.aura === AURA_PERIODIC_HEAL) ||
       (e.effect === APPLY_AURA && e.aura === AURA_SCHOOL_ABSORB && allyTarget(e)),
   );
@@ -125,6 +132,45 @@ export function healParts(a: HealArgs): DamagePart[] {
   };
   const effects = [...spell.effects].sort((x, y) => x.index - y.index);
   for (const e of effects) {
+    if (e.effect === HEAL_MAX_HEALTH_EFFECT) {
+      // Phase 9: Lay on Hands heals the caster's maximum health; no bonus healing, no crit, no healing mods [VERIFY Q92]
+      const value = ctx.stats.health.value;
+      lines.push({
+        label: spell.name,
+        kind: "rule",
+        text: "heals your maximum health (no crit) [VERIFY Q92]",
+      });
+      parts.push({
+        label: spell.name,
+        kind: "direct",
+        perHit: value,
+        count: 1,
+        chances: { land: 100, crit: 0, critBonus: HEAL_CRIT_BONUS },
+        critMultiplier: 1,
+        range: [value, value],
+        heal: true,
+      });
+      continue;
+    }
+    if (a.key === "Prayer of Mending" && e.effect === DUMMY && e.index === 0) {
+      const charges = effects.find((x) => x.index === MENDING_CHARGES_EFFECT)?.base ?? 1;
+      const n = Math.max(1, Math.min(charges, Math.round(ctx.heal.mendingHeals ?? charges)));
+      const k = mult * mods.mult(OP.DAMAGE);
+      const base = a.effectValue(spell, e, ctx.level, mods);
+      const spPart = sp(e, false);
+      lines.push({ label: spell.name, kind: "rule", text: `${n} of ${charges} charges heal [VERIFY Q91]` });
+      parts.push({
+        label: spell.name,
+        kind: "direct",
+        perHit: (base + spPart) * k,
+        count: n,
+        chances,
+        critMultiplier: critMult,
+        range: [(base + spPart) * k, (base + spPart) * k],
+        heal: true,
+      });
+      continue;
+    }
     if (e.effect === HEAL_EFFECT) {
       let base = a.effectValue(spell, e, ctx.level, mods);
       let spPart = sp(e, false);
diff --git a/src/engine/abilities/imbues.ts b/src/engine/abilities/imbues.ts
new file mode 100644
index 0000000..9129580
--- /dev/null
+++ b/src/engine/abilities/imbues.ts
@@ -0,0 +1,157 @@
+import type { Spell } from "@/data/types";
+import type { SourcedEffect } from "@/engine/stats";
+import { collectMods, type ModTotals } from "./mods";
+import type { ModSource } from "./types";
+
+/**
+ * Phase 9: shaman weapon imbues from the data (pipeline v5: `Spell.enchant` = the SpellItemEnchantment of effect 360,
+ * `Spell.links` = the spells the tooltip names). Shamans cannot dual wield in Forever (classes.json), so an imbue is on
+ * the main hand. The first imbue of the rotation counts (see selfBuffSpells).
+ *   Windfury Weapon: equip spell 439431 procs at `proc.chance` (20%) with a `categoryRecoveryMs` (1.5 s) internal
+ *     cooldown on melee auto attacks and melee specials (ProcTypeMask 0x14); linked 16361: aura 99 extra AP (333,
+ *     Elemental Weapons +40% via op 3) and effect 19 extra attacks (2).
+ *   Rockbiter Weapon: equip spell 16313 aura 99 attack power (554, Elemental Weapons +20% via op 3), a stat effect.
+ *   Flametongue Weapon: equip spell 436519 procs at 100% on the same hits; damage = linked "Flametongue Weapon Proc"
+ *     (16344) points / 100 x weapon speed (tooltip "$16344m1/77 .. $16344m1/25 based on the speed of the weapon") plus the
+ *     linked "Flametongue Attack" (10444: 0 + 0.1 x fire spell power), Elemental Weapons +15% (op 0) [VERIFY Q93].
+ *   Frostbrand Weapon: combat spell 16353 (158 Frost + 0.1 x spell power) at FROSTBRAND_PPM (the enchantment has no
+ *     chance: EffectPointsMin 0) [VERIFY Q93].
+ */
+export const EFFECT_WEAPON_IMBUE = 360;
+const ENCHANT_COMBAT_SPELL = 1;
+const ENCHANT_EQUIP_SPELL = 3;
+const APPLY_AURA = 6;
+const AURA_MOD_ATTACK_POWER = 99;
+const EXTRA_ATTACKS = 19;
+const SCHOOL_DAMAGE = 2;
+const DUMMY = 3;
+/** ProcTypeMask bit 0x10 DONE_SPELL_MELEE_DMG_CLASS: melee specials (Stormstrike) proc it too. */
+const PROC_MELEE_SPECIAL = 0x10;
+/** src: Classic 1.12 Frostbrand Weapon 9 procs per minute (no chance in Forever's enchantment). [VERIFY Q93] */
+export const FROSTBRAND_PPM = 9;
+
+export const isImbue = (s: Spell | undefined): boolean =>
+  !!s && s.effects.some((e) => e.effect === EFFECT_WEAPON_IMBUE);
+
+export interface WindfuryImbue {
+  chance: number; // % per eligible hit
+  icdSec: number; // internal cooldown between procs
+  attacks: number; // extra attacks per proc
+  attackPower: number; // extra AP of the extra attacks (after talent mods)
+  specials: boolean; // melee specials can proc it
+}
+export interface ProcImbue {
+  name: string; // "Flametongue Weapon (proc)"
+  spell: Spell; // the damage spell evaluated as a proc (Flametongue Attack, Frostbrand Attack)
+  chance: number | null; // % per landed hit; null: use ppm
+  ppm: number | null;
+  bonus: number; // Flametongue: extra direct damage before multipliers (proc points / 100 x weapon speed)
+  specials: boolean;
+}
+export interface Imbue {
+  spell: Spell;
+  windfury: WindfuryImbue | null;
+  proc: ProcImbue | null;
+  attackPower: number; // Rockbiter (applied as a stat effect by prepareDamage)
+}
+
+function linkedSpells(spell: Spell, spells: ReadonlyMap<number, Spell>): Spell[] {
+  return (spell.links ?? []).map((id) => spells.get(id)).filter((s): s is Spell => s !== undefined);
+}
+function enchantSpells(spell: Spell, spells: ReadonlyMap<number, Spell>, type: number) {
+  return (spell.enchant?.spells ?? [])
+    .filter((x) => x.type === type)
+    .map((x) => ({ spell: spells.get(x.spell), points: x.points }))
+    .filter((x): x is { spell: Spell; points: number } => x.spell !== undefined);
+}
+const value = (
+  spell: Spell,
+  index: number,
+  mods: ModTotals | null,
+  effectValue: EffectValue,
+  level: number,
+) => {
+  const e = spell.effects.find((x) => x.index === index);
+  return e ? effectValue(spell, e, level, mods) : 0;
+};
+type EffectValue = (
+  spell: Spell,
+  e: Spell["effects"][number],
+  level: number,
+  mods: ModTotals | null,
+) => number;
+
+/** The imbue of a rotation (first self-buff with effect 360) with talent modifiers applied. */
+const dummyIndex = (s: Spell) => s.effects.find((e) => e.effect === DUMMY)?.index ?? -1;
+
+export function imbueOf(
+  selfBuffs: readonly Spell[],
+  spells: ReadonlyMap<number, Spell>,
+  mods: readonly ModSource[],
+  classSet: number,
+  mainHandSpeed: number,
+  effectValue: EffectValue,
+  level: number,
+): Imbue | null {
+  const spell = selfBuffs.find(isImbue);
+  if (!spell) return null;
+  const links = linkedSpells(spell, spells);
+  const equip = enchantSpells(spell, spells, ENCHANT_EQUIP_SPELL);
+  const combat = enchantSpells(spell, spells, ENCHANT_COMBAT_SPELL);
+  const procAura = equip.find((x) => x.spell.proc && x.spell.proc.chance > 0)?.spell ?? null;
+  const specials = procAura ? ((procAura.proc!.typeMask[0] ?? 0) & PROC_MELEE_SPECIAL) !== 0 : true;
+  const apIndex = (s: Spell) =>
+    s.effects.find((e) => e.effect === APPLY_AURA && e.aura === AURA_MOD_ATTACK_POWER)?.index ?? -1;
+  const out: Imbue = { spell, windfury: null, proc: null, attackPower: 0 };
+  const wf = links.find((s) => s.effects.some((e) => e.effect === EXTRA_ATTACKS) && apIndex(s) >= 0);
+  if (wf && procAura) {
+    const m = collectMods(wf, mods, classSet);
+    out.windfury = {
+      chance: procAura.proc!.chance,
+      icdSec: procAura.proc!.categoryRecoveryMs / 1000,
+      attacks: wf.effects.find((e) => e.effect === EXTRA_ATTACKS)!.base,
+      attackPower: value(wf, apIndex(wf), m, effectValue, level),
+      specials,
+    };
+    return out;
+  }
+  const passive = equip.find((x) => apIndex(x.spell) >= 0)?.spell; // Rockbiter: an aura 99 while enchanted
+  if (passive) {
+    out.attackPower = value(
+      passive,
+      apIndex(passive),
+      collectMods(passive, mods, classSet),
+      effectValue,
+      level,
+    );
+    return out;
+  }
+  const attack = [...links, ...combat.map((x) => x.spell)].find((s) =>
+    s.effects.some((e) => e.effect === SCHOOL_DAMAGE),
+  );
+  if (!attack) return out;
+  const dummy = links.find((s) => s.effects.some((e) => e.effect === DUMMY));
+  const fromCombat = combat.find((x) => x.spell.id === attack.id);
+  out.proc = {
+    name: `${spell.name} (proc)`,
+    spell: attack,
+    chance:
+      fromCombat && fromCombat.points <= 0 ? null : (procAura?.proc?.chance ?? fromCombat?.points ?? null),
+    ppm: fromCombat && fromCombat.points <= 0 ? FROSTBRAND_PPM : null,
+    bonus: dummy ? (value(dummy, dummyIndex(dummy), null, effectValue, level) / 100) * mainHandSpeed : 0,
+    specials,
+  };
+  return out;
+}
+
+/** Rockbiter-style imbues: the attack power as a stat effect (prepareDamage). */
+export function imbueStatEffects(imbue: Imbue | null): SourcedEffect[] {
+  return imbue && imbue.attackPower > 0
+    ? [{ key: "meleeAttackPower", value: imbue.attackPower, label: imbue.spell.name, kind: "buff" }]
+    : [];
+}
+
+/** Proc chance per landed hit of a proc imbue (% ; PPM imbues use the unhasted weapon speed). */
+export function procChance(p: ProcImbue, speed: number): number {
+  return p.chance ?? (((p.ppm ?? 0) * speed) / 60) * 100;
+}
diff --git a/src/engine/abilities/index.ts b/src/engine/abilities/index.ts
index c12f169..93666c0 100644
--- a/src/engine/abilities/index.ts
+++ b/src/engine/abilities/index.ts
@@ -3,3 +3,5 @@ export * from "./spellbook";
 export * from "./mods";
 export * from "./evaluate";
 export * from "./heal";
+export * from "./imbues";
+export * from "./scripted";
diff --git a/src/engine/abilities/scripted.test.ts b/src/engine/abilities/scripted.test.ts
new file mode 100644
index 0000000..979a949
--- /dev/null
+++ b/src/engine/abilities/scripted.test.ts
@@ -0,0 +1,178 @@
+import { describe, expect, it } from "vitest";
+import type { RotationEntry } from "@/data/types";
+import { runDamage } from "@/testkit/damage";
+import { weapon } from "@/testkit/stats";
+import { procRateWithCooldown } from "@/engine/rotation";
+import { FROSTBRAND_PPM } from "./imbues";
+
+// Phase 9 goldens (plan section 8.1): re-derived by the independent Python script of the plan from spells.json.
+const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);
+const E = (ability: string, kind: RotationEntry["kind"] = "cooldown"): RotationEntry => ({ ability, kind });
+
+describe("scripted heals and damage through Spell.links (L37)", () => {
+  it("G1 Holy Shock r4 heals in a healing rotation (25903: 320 + 0.429 x 300) and damages in Retribution (25902: 348 + 0.429 x 300)", () => {
+    const heal = runDamage({
+      classToken: "paladin",
+      race: "HUMAN",
+      rotation: "paladin-holy",
+      talents: { "Holy Shock": 1 },
+      entries: [E("Holy Shock")],
+      bonus: { healing: 300 },
+    });
+    const h = heal.ability("Holy Shock");
+    expect(h.rank).toBe(4);
+    near(h.healHit, 448.7);
+    expect(h.expected).toBe(0);
+    near(h.expectedHeal, 448.7 * (1 + (h.critChance / 100) * 0.5));
+    expect(h.cooldown).toBe(10);
+    const dmg = runDamage({
+      classToken: "paladin",
+      race: "HUMAN",
+      rotation: "paladin-retribution",
+      talents: { "Holy Shock": 1 },
+      entries: [E("Holy Shock")],
+      bonus: { spellPower: 300 },
+    });
+    const d = dmg.ability("Holy Shock");
+    near(d.hit, 476.7); // Holy: no resist, no armor
+    expect(d.heals).toBe(false);
+  });
+  it("G2 Penance r4: 3 ticks over a 2 s channel (402261: 2000 ms / 1000 ms + 1 at apply); heal 425 + 0.19 x 300, damage 92 + 0.19 x 300", () => {
+    const heal = runDamage({
+      classToken: "priest",
+      race: "HUMAN",
+      rotation: "priest-discipline",
+      talents: { Penance: 1 },
+      entries: [E("Penance")],
+      bonus: { healing: 300 },
+    });
+    const h = heal.ability("Penance");
+    near(h.healHit, 482);
+    expect(h.parts[0]!.count).toBe(3);
+    near(h.channelTime, 2);
+    near(h.expectedHeal, 3 * 482 * (1 + (h.critChance / 100) * 0.5));
+    const dmg = runDamage({
+      classToken: "priest",
+      race: "HUMAN",
+      rotation: "priest-shadow",
+      talents: { Penance: 1 },
+      entries: [E("Penance")],
+      bonus: { spellPower: 300 },
+    });
+    const d = dmg.ability("Penance");
+    near(d.parts[0]!.perHit, 149);
+    expect(d.ticks).toBe(3);
+  });
+  it("G3 Light's Vigil r3 heals the party (1311596: 704 + 0.143 x 300, 3 injured targets); Prayer of Mending r3 (413 + 0.429 x 300) x 5 charges or the setting", () => {
+    const lv = runDamage({
+      classToken: "paladin",
+      race: "HUMAN",
+      rotation: "paladin-holy",
+      talents: { "Light's Vigil": 1 },
+      entries: [E("Light's Vigil")],
+      bonus: { healing: 300 },
+    }).ability("Light's Vigil");
+    near(lv.healHit, 746.9);
+    expect(lv.healTargets).toBe(3);
+    const pom = (mendingHeals?: number) =>
+      runDamage({
+        classToken: "priest",
+        race: "HUMAN",
+        rotation: "priest-holy",
+        talents: { "Prayer of Mending": 1 },
+        entries: [E("Prayer of Mending")],
+        bonus: { healing: 300 },
+        heal: { overhealPct: 20, targets: 3, ...(mendingHeals ? { mendingHeals } : {}) },
+      }).ability("Prayer of Mending");
+    const all = pom();
+    near(all.healHit, 541.7);
+    expect(all.healTargets).toBe(5);
+    expect(pom(2).healTargets).toBe(2);
+    near(pom(2).expectedHeal, (all.expectedHeal * 2) / 5);
+  });
+  it("G4 Lay on Hands heals the caster's maximum health, never crits; a burst entry (simulation only)", () => {
+    const d = runDamage({
+      classToken: "paladin",
+      race: "HUMAN",
+      rotation: "paladin-holy",
+      entries: [E("Lay on Hands", "burst"), E("Holy Light", "filler")],
+    });
+    const loh = d.result.abilities[0]!;
+    if (!loh.available) throw new Error(loh.reason);
+    expect(loh.healHit).toBe(d.stats.health.value);
+    expect(loh.critChance).toBe(0);
+    expect(d.result.rotation.skipped.find((s) => s.ability === "Lay on Hands")?.reason).toMatch(
+      /simulation only/,
+    );
+  });
+  it("G5 Blizzard r6: 8 ticks of 1279949 (158.6 with 300 spell power, x 0.94 average Frost resist vs a boss)", () => {
+    const b = runDamage({
+      classToken: "mage",
+      race: "HUMAN",
+      rotation: "mage-frost",
+      entries: [E("Blizzard", "filler")],
+      bonus: { spellPower: 300 },
+    }).ability("Blizzard");
+    expect(b.ticks).toBe(8);
+    near(b.parts[0]!.perHit, 158.6 * 0.94);
+  });
+});
+
+describe("shaman weapon imbues from the data (imbues.ts)", () => {
+  const enh = (entries?: RotationEntry[], talents: Record<string, number> = {}) =>
+    runDamage({
+      classToken: "shaman",
+      race: "ORC",
+      rotation: "shaman-enhancement",
+      weapons: { mainHand: weapon(12784) },
+      talents,
+      ...(entries ? { entries } : {}),
+    });
+  it("G6 Windfury Weapon: 20% with a 1.5 s internal cooldown on auto attacks and specials, 2 attacks with 333 AP (466.2 with Elemental Weapons 3/3)", () => {
+    near(procRateWithCooldown(20 / 60, 0.2, 1.5) * 60, 3.6363636363636362);
+    const a = enh([E("Stormstrike")], { Stormstrike: 1 });
+    const b = enh([E("Stormstrike")], { Stormstrike: 1, "Elemental Weapons": 3 });
+    const wf = (x: ReturnType<typeof enh>) =>
+      x.result.rotation.extras.find((e) => e.label === "Windfury Weapon")!.dps;
+    const mh = a.result.rotation.white.mainHand!;
+    const ss = a.result.rotation.casts.find((c) => c.key === "Stormstrike")!;
+    const attempts =
+      (mh.swingsPerMinute * mh.white.hitChance) / 100 + ss.perMinute * (ss.ability.hitChance / 100);
+    const procs = procRateWithCooldown(attempts / 60, 0.2, 1.5) * 60;
+    expect(wf(a)).toBeGreaterThan(0);
+    expect(wf(b)).toBeGreaterThan(wf(a)); // the extra attacks hit harder with 466.2 AP
+    expect(procs).toBeGreaterThan(0);
+  });
+  it("G7 Rockbiter Weapon (an imbue entry replaces Windfury): 554 + 16.5 x 6 = 653 attack power at 60, 783.6 with Elemental Weapons 3/3; never cast", () => {
+    const base = enh([E("Stormstrike")], { Stormstrike: 1 });
+    const rb = enh([{ ability: "Rockbiter Weapon", kind: "maintain", buff: true }, E("Stormstrike")], {
+      Stormstrike: 1,
+    });
+    const rbEw = enh([{ ability: "Rockbiter Weapon", kind: "maintain", buff: true }, E("Stormstrike")], {
+      Stormstrike: 1,
+      "Elemental Weapons": 3,
+    });
+    near(rb.stats.attackPower.value - base.stats.attackPower.value, 653);
+    near(rbEw.stats.attackPower.value - base.stats.attackPower.value, 783.6);
+    expect(rb.result.rotation.extras.find((e) => e.label === "Windfury Weapon")).toBeUndefined();
+    expect(rb.result.rotation.skipped[0]).toEqual({
+      ability: "Rockbiter Weapon",
+      reason: "weapon imbue: applied before the fight",
+    });
+  });
+  it("G8 Flametongue Weapon: (2498 + 78 x 4) / 100 x 3.8 s = 106.78 fire damage per hit; Frostbrand 158 + 11.2 = 169.2 at 9 PPM", () => {
+    const ft = enh([{ ability: "Flametongue Weapon", kind: "maintain", buff: true }, E("Stormstrike")], {
+      Stormstrike: 1,
+    });
+    const proc = ft.result.rotation.casts.find((c) => c.key === "Flametongue Weapon (proc)")!;
+    expect(proc.limit).toBe("procs");
+    // Flametongue Attack has 0 base points; spell power 0 here: only the speed-scaled part (x fire resist 0.94)
+    near(proc.ability.hit, 106.78 * 0.94);
+    const fb = enh([{ ability: "Frostbrand Weapon", kind: "maintain", buff: true }, E("Stormstrike")], {
+      Stormstrike: 1,
+    });
+    const fbp = fb.result.rotation.casts.find((c) => c.key === "Frostbrand Weapon (proc)")!;
+    near(fbp.ability.hit, 169.2 * 0.94);
+    expect(FROSTBRAND_PPM).toBe(9);
+  });
+});
diff --git a/src/engine/abilities/scripted.ts b/src/engine/abilities/scripted.ts
new file mode 100644
index 0000000..3336034
--- /dev/null
+++ b/src/engine/abilities/scripted.ts
@@ -0,0 +1,76 @@
+import type { Spell } from "@/data/types";
+import type { Spellbook } from "./spellbook";
+
+/**
+ * Phase 9: server-scripted abilities whose real spells are named only in their tooltip (pipeline v5 `Spell.links`).
+ * Holy Shock (DUMMY) casts 25902 on an enemy or 25903 on an ally; Penance channels 1316993/1316991 at the timing of
+ * 402261; Light's Vigil heals the party with 1311596; Blizzard/Rain of Fire/Hurricane/Volley/Consecration tick their
+ * linked damage spell from a periodic dummy aura (226). The evaluator replaces the ability's effects with the linked
+ * spell's effects and keeps the ability's own cost, cast time, cooldown and rank.
+ */
+const SCHOOL_DAMAGE = 2;
+const DUMMY = 3;
+const APPLY_AURA = 6;
+const HEAL = 10;
+const AURA_DUMMY = 4;
+const AURA_PERIODIC_TRIGGER = 23;
+const AURA_PERIODIC_DUMMY = 226;
+const OWN_EFFECTS = new Set([2, 10, 17, 31, 58, 67, 121]);
+const OWN_AURAS = new Set([3, 8, 23, 53, 69]);
+/** SpellMisc.Attributes_5 SPELL_ATTR5_START_PERIODIC_AT_APPLY: Penance "instantly and every 1 sec". */
+export const ATTR5_START_PERIODIC_AT_APPLY = 0x200;
+
+export interface ScriptedCast {
+  spell: Spell; // the ability with the linked spell's effects, school, family and crit attributes
+  mode: "damage" | "heal";
+  ticks: number; // hits per cast (1, or channel ticks)
+  note: string;
+}
+
+const scripted = (s: Spell) =>
+  s.effects.some(
+    (e) =>
+      e.effect === DUMMY ||
+      (e.effect === APPLY_AURA && (e.aura === AURA_DUMMY || e.aura === AURA_PERIODIC_DUMMY)),
+  );
+const ownValue = (s: Spell) =>
+  s.effects.some((e) => OWN_EFFECTS.has(e.effect) || (e.effect === APPLY_AURA && OWN_AURAS.has(e.aura)));
+
+/** The linked cast of a scripted ability (null when the ability deals or heals by itself, or has no links). */
+export function scriptedCast(book: Spellbook, spell: Spell, healer: boolean): ScriptedCast | null {
+  if (!spell.links?.length || !scripted(spell) || ownValue(spell)) return null;
+  const linked = spell.links.map((id) => book.spells.get(id)).filter((s): s is Spell => s !== undefined);
+  const damage = linked.find((s) => s.effects.some((e) => e.effect === SCHOOL_DAMAGE));
+  const heal = linked.find((s) => s.effects.some((e) => e.effect === HEAL));
+  const mode = healer ? (heal ? "heal" : damage ? "damage" : null) : damage ? "damage" : heal ? "heal" : null;
+  if (!mode) return null;
+  const src = (mode === "heal" ? heal : damage)!;
+  // timing: the ability's own periodic dummy (Blizzard), else a linked periodic aura spell (Penance's 402261)
+  const own = spell.effects.find((e) => e.aura === AURA_PERIODIC_DUMMY && (e.periodMs ?? 0) > 0);
+  const timer = own
+    ? { spell, period: own.periodMs! }
+    : linked
+        .map((s) => ({
+          spell: s,
+          e: s.effects.find((e) => e.aura === AURA_PERIODIC_TRIGGER && (e.periodMs ?? 0) > 0),
+        }))
+        .filter((x) => x.e && (x.spell.duration?.ms ?? 0) > 0)
+        .map((x) => ({ spell: x.spell, period: x.e!.periodMs! }))[0];
+  const durationMs = timer ? (timer.spell.duration?.ms ?? 0) : 0;
+  const atApply = timer && ((timer.spell.attributes[5] ?? 0) & ATTR5_START_PERIODIC_AT_APPLY) !== 0 ? 1 : 0;
+  const ticks = timer && durationMs > 0 ? Math.floor(durationMs / timer.period + 1e-9) + atApply : 1;
+  return {
+    spell: {
+      ...spell,
+      school: src.school,
+      family: src.family ?? spell.family,
+      attributes: src.attributes,
+      effects: src.effects.filter((e) => e.effect === SCHOOL_DAMAGE || e.effect === HEAL),
+      duration: timer && durationMs > 0 ? timer.spell.duration : spell.duration,
+      channeled: spell.channeled,
+    },
+    mode,
+    ticks,
+    note: `scripted: ${mode === "heal" ? "heals" : "damages"} with ${src.name} (${src.id})${ticks > 1 ? ` x ${ticks} ticks` : ""}`,
+  };
+}
diff --git a/src/engine/abilities/spellbook.ts b/src/engine/abilities/spellbook.ts
index 9adf451..77fd10c 100644
--- a/src/engine/abilities/spellbook.ts
+++ b/src/engine/abilities/spellbook.ts
@@ -41,7 +41,10 @@ export function learn(
     .sort(
       (a, b) => (a.levels?.base ?? 0) - (b.levels?.base ?? 0) || (a.rank ?? 0) - (b.rank ?? 0) || a.id - b.id,
     );
-  const spell = candidates[candidates.length - 1];
+  // Phase 9: a legacy passive rank in the chain (Lightning Mastery 16582, Classic's passive talent) never replaces the
+  // talent's active spell (16166)
+  const active = candidates.filter((s) => !s.passive);
+  const spell = (active.length ? active : candidates)[(active.length ? active : candidates).length - 1];
   if (!spell) return { reason: ids.length ? `not learned at level ${level}` : `unknown ability ${name}` };
   return { spell, talent: taken ?? null };
 }
diff --git a/src/engine/abilities/types.ts b/src/engine/abilities/types.ts
index 4e2280e..f07311d 100644
--- a/src/engine/abilities/types.ts
+++ b/src/engine/abilities/types.ts
@@ -30,12 +30,14 @@ export interface RotationEffect {
   meleeHastePct?: number; // white melee swing speed (Flurry)
   ragePerMinute?: number;
   extraDps?: number; // damage not tied to a rotation entry (Deep Wounds, extra attacks, Nightfall)
+  meleeCritPct?: number; // Phase 9: + crit chance of melee attacks, white and special (Elemental Devastation uptime)
 }
 
 /** Phase 8: healing assumptions (Healing panel, URL tag 9). */
 export interface HealSettings {
   overhealPct: number; // % of raw healing and absorbs assumed wasted (0..90)
   targets: number; // injured targets reached by group and chain heals (1..5)
+  mendingHeals?: number; // Phase 9: Prayer of Mending heals per cast (1..its charges; default: all charges)
 }
 /** Owner decision (Phase 8 plan): 20% overheal, 3 injured targets in a party. [assumption, not a game fact] */
 export const DEFAULT_HEAL_SETTINGS: HealSettings = { overhealPct: 20, targets: 3 };
@@ -56,6 +58,8 @@ export interface DamageContext {
   rotationAbilities: ReadonlySet<string>; // learned abilities of the rotation (Incinerate checks Immolate)
   abilityHooks: readonly AbilityHook[]; // talent handlers (section 7)
   heal: HealSettings; // Phase 8
+  /** Phase 9: the rotation heals (role "healer"): a spell that can heal or damage (Holy Shock, Penance) heals. */
+  healer?: boolean;
 }
 
 /** One damage component of a cast: `count` hits (or ticks) of `perHit` (after multipliers and mitigation, no crit). */
diff --git a/src/engine/rotation/analytical.ts b/src/engine/rotation/analytical.ts
index a619d03..597427b 100644
--- a/src/engine/rotation/analytical.ts
+++ b/src/engine/rotation/analytical.ts
@@ -1,7 +1,12 @@
 import type { RotationEntry, SpecRotation, Spell } from "@/data/types";
 import {
+  effectValue,
   evaluateAbility,
   evaluateWhite,
+  imbueOf,
+  isImbue,
+  procChance,
+  type Imbue,
   type AbilityEval,
   type AbilityResult,
   type DamageContext,
@@ -12,7 +17,6 @@ import {
   ENERGY_PER_SECOND,
   RAGE_PER_DAMAGE_FACTOR,
   SEAL_OF_COMMAND_PPM,
-  WINDFURY,
   rageConversion,
 } from "@/engine/combat";
 import { simOnlyReason } from "./conditions";
@@ -123,6 +127,10 @@ export function runRotation(input: RotationInput): RotationResult {
       skipped.push({ ability: entry.ability, reason: `needs ${entry.requires}` });
       continue;
     }
+    if (entry.buff && isImbue(ability.spell)) {
+      skipped.push({ ability: entry.ability, reason: "weapon imbue: applied before the fight" });
+      continue;
+    }
     if (entry.kind === "builder") {
       if (ability !== builder)
         skipped.push({ ability: entry.ability, reason: `${builder?.key} is the builder` });
@@ -242,16 +250,8 @@ export function runRotation(input: RotationInput): RotationResult {
 
   const soc = ctx.selfBuffs.find((s) => s.name === "Seal of Command");
   if (soc && white.mainHand) procLine(soc, white.mainHand, casts, ctx);
-  // Windfury Weapon: extra main-hand attacks with bonus attack power
-  const wf = ctx.selfBuffs.some((s) => s.name === "Windfury Weapon");
-  const wfWhite = wf && white.mainHand ? evaluateWhite(ctx, "mainHand", WINDFURY.attackPower) : null;
-  if (wfWhite && white.mainHand) {
-    const procs = (white.mainHand.swingsPerMinute * white.mainHand.white.hitChance * WINDFURY.chance) / 10000;
-    extras.push({
-      label: "Windfury Weapon",
-      dps: (procs * WINDFURY.attacks * wfWhite.expectedPerSwing) / MINUTE,
-    });
-  }
+  // Phase 9: weapon imbues from the data (Windfury extra attacks, Flametongue/Frostbrand procs)
+  if (white.mainHand) imbueLines(imbueOfCtx(ctx), white.mainHand, casts, extras, ctx);
   for (const fx of effects) if (fx.extraDps) extras.push({ label: fx.label, dps: fx.extraDps });
 
   const whiteDps = Object.values(white).reduce((s, w) => s + (w?.dps ?? 0), 0);
@@ -350,6 +350,71 @@ function procLine(seal: Spell, mh: WhiteLine, casts: CastLine[], ctx: DamageCont
   });
 }
 
+/** The rotation's weapon imbue (imbues.ts) in a damage context. */
+export function imbueOfCtx(ctx: DamageContext): Imbue | null {
+  return imbueOf(
+    ctx.selfBuffs,
+    ctx.book.spells,
+    ctx.mods,
+    ctx.book.classSet,
+    ctx.stats.weapons.mainHand?.speed ?? 0,
+    effectValue,
+    ctx.level,
+  );
+}
+
+/** src: Windfury proc rate with an internal cooldown c: attempts at rate r per s with chance p give r p / (1 + r p c). */
+export const procRateWithCooldown = (attemptsPerSec: number, chance: number, icdSec: number): number =>
+  (attemptsPerSec * chance) / (1 + attemptsPerSec * chance * icdSec);
+
+/**
+ * Phase 9 (section 4.3): Windfury Weapon procs on landed main-hand auto attacks and melee specials (data: ProcTypeMask
+ * 0x14) with an internal cooldown; its extra attacks cannot proc it. Flametongue/Frostbrand procs on every landed
+ * main-hand hit, extra attacks included.
+ */
+function imbueLines(
+  im: Imbue | null,
+  mh: WhiteLine,
+  casts: CastLine[],
+  extras: { label: string; dps: number }[],
+  ctx: DamageContext,
+): void {
+  if (!im) return;
+  const specials = casts
+    .filter((c) => c.ability.kind === "melee" && c.ability.slot === "mainHand")
+    .reduce((s, c) => s + c.perMinute * (c.ability.hitChance / 100), 0);
+  const whiteHits = (mh.swingsPerMinute * mh.white.hitChance) / 100;
+  let extraHits = 0;
+  const wf = im.windfury;
+  if (wf) {
+    const wfWhite = evaluateWhite(ctx, "mainHand", wf.attackPower);
+    const attempts = (whiteHits + (wf.specials ? specials : 0)) / MINUTE;
+    const procs = procRateWithCooldown(attempts, wf.chance / 100, wf.icdSec) * MINUTE;
+    if (wfWhite) {
+      extras.push({ label: im.spell.name, dps: (procs * wf.attacks * wfWhite.expectedPerSwing) / MINUTE });
+      extraHits = (procs * wf.attacks * wfWhite.hitChance) / 100;
+    }
+  }
+  const p = im.proc;
+  if (!p) return;
+  const a = evaluateAbility({ ability: p.name, kind: "cooldown" }, ctx, p.spell);
+  if (!a.available) return;
+  const hits = whiteHits + extraHits + (p.specials ? specials : 0);
+  const perMinute = (hits * procChance(p, ctx.stats.weapons.mainHand?.speed ?? 0)) / 100;
+  const dmg = perMinute * a.expected;
+  casts.push({
+    key: a.key,
+    entry: null,
+    ability: a,
+    perMinute,
+    damagePerMinute: dmg,
+    dps: dmg / MINUTE,
+    limit: "procs",
+    healingPerMinute: 0,
+    hps: 0,
+  });
+}
+
 /** Evaluates every entry of a rotation (unavailable entries keep their reason). */
 export function evaluateEntries(rotation: SpecRotation, ctx: DamageContext): RotationInput["evals"] {
   return rotation.entries.map((entry) => ({ entry, ability: evaluateAbility(entry, ctx) }));
diff --git a/src/engine/rotation/catalog.ts b/src/engine/rotation/catalog.ts
index 9c24e20..abae478 100644
--- a/src/engine/rotation/catalog.ts
+++ b/src/engine/rotation/catalog.ts
@@ -7,7 +7,7 @@ import type {
   Spell,
   Talent,
 } from "@/data/types";
-import { healsOf } from "@/engine/abilities";
+import { healsOf, isImbue, scriptedCast, type Spellbook } from "@/engine/abilities";
 import { selfApplied } from "./selfBuffs";
 
 /** One ability the rotation editor offers. `id` is its stable URL key (section 5.2). */
@@ -57,6 +57,8 @@ export function suggestKind(s: Spell): RotationEntryKind {
   if (s.effects.some((e) => (e.pointsPerCombo ?? 0) !== 0)) return "finisher";
   if (s.effects.some((e) => e.effect === 30 && e.misc[0] === COMBO_POINTS)) return "builder";
   // Phase 8: a heal-only HoT keeps one target like a DoT; other heals are fillers or cooldowns
+  // Phase 9: Lay on Hands (HEAL_MAX_HEALTH, 20 min cooldown) is a once-per-fight emergency heal: simulation only
+  if (s.effects.some((e) => e.effect === 67)) return "burst";
   if (!direct && !periodic && healsOf(s)) {
     if (!s.effects.some((e) => e.effect === 10 || e.aura === 69)) return "dot";
     return s.cooldownMs > 0 || s.categoryCooldownMs > 0 ? "cooldown" : "filler";
@@ -79,6 +81,7 @@ export function abilityCatalog(
   token: ClassToken,
 ): CatalogAbility[] {
   const spells = new Map(file.spells.map((s) => [s.id, s]));
+  const book: Spellbook = { classSet: 0, baseMana: 0, spells, chains: new Map() };
   const defaults = new Map<string, RotationEntry>();
   for (const r of rotations.rotations.filter((x) => x.class === token))
     for (const e of r.entries) if (!defaults.has(e.ability)) defaults.set(e.ability, e);
@@ -86,9 +89,28 @@ export function abilityCatalog(
   const add = (name: string, id: number, top: Spell | undefined, talent: string | null) => {
     if (!top || out.has(name)) return;
     // Phase 8: heals and absorbs are offered too (hybrids, Prayer of Healing, Chain Heal ...)
-    if (!defaults.has(name) && (top.passive || (!damaging(top, spells) && !burst(top) && !healsOf(top))))
+    // Phase 9: weapon imbues (applied before the fight) and scripted abilities (Holy Shock, Penance, Blizzard)
+    const imbue = isImbue(top);
+    const linked = scriptedCast(book, top, false) ?? scriptedCast(book, top, true);
+    if (
+      !defaults.has(name) &&
+      !imbue &&
+      !linked &&
+      (top.passive || (!damaging(top, spells) && !burst(top) && !healsOf(top)))
+    )
       return;
-    const entry = defaults.get(name) ?? { ability: name, kind: suggestKind(top) };
+    const entry =
+      defaults.get(name) ??
+      (imbue
+        ? { ability: name, kind: "maintain" as const, buff: true as const }
+        : {
+            ability: name,
+            kind: linked
+              ? top.cooldownMs > 0 || top.categoryCooldownMs > 0
+                ? "cooldown"
+                : "filler"
+              : suggestKind(top),
+          });
     out.set(name, { name, id, icon: top.icon, talent, entry: structuredClone(entry) });
   };
   for (const c of file.abilities) {
diff --git a/src/engine/rotation/evaluate.ts b/src/engine/rotation/evaluate.ts
index c91087b..c7a1247 100644
--- a/src/engine/rotation/evaluate.ts
+++ b/src/engine/rotation/evaluate.ts
@@ -57,6 +57,7 @@ export function evaluateDamage(input: DamageInput): DamageResult {
     rotationAbilities: new Set(),
     abilityHooks: input.handlers.flatMap((h) => (h.handler.ability ? [h.handler.ability(h.args)] : [])),
     heal: input.heal ?? DEFAULT_HEAL_SETTINGS,
+    healer: input.rotation.role === "healer", // Phase 9: Holy Shock / Penance heal in a healing rotation
   };
   const pass = (ctx: DamageContext) => {
     const evals = evaluateEntries(input.rotation, ctx);
diff --git a/src/engine/rotation/index.ts b/src/engine/rotation/index.ts
index 5eec38b..ed8f66a 100644
--- a/src/engine/rotation/index.ts
+++ b/src/engine/rotation/index.ts
@@ -5,3 +5,4 @@ export * from "./evaluate";
 export * from "./prepare";
 export * from "./conditions";
 export * from "./catalog";
+export * from "./relevance";
diff --git a/src/engine/rotation/mana.test.ts b/src/engine/rotation/mana.test.ts
index 2db17e3..cd95ef7 100644
--- a/src/engine/rotation/mana.test.ts
+++ b/src/engine/rotation/mana.test.ts
@@ -17,6 +17,12 @@ describe("Phase 8 mana model (section 4.3)", () => {
       race: "HUMAN",
       talents: maxSpec("priest", 1),
       rotation: "priest-holy",
+      // Phase 9: the Phase 8 Holy rotation (the default now starts with Prayer of Mending)
+      entries: [
+        { ability: "Inner Focus", kind: "burst" },
+        { ability: "Renew", kind: "maintain", everySec: 5 },
+        { ability: "Greater Heal", kind: "filler" },
+      ],
       bonus: { healing: 300 },
     });
     const m = d.result.rotation.mana!;
diff --git a/src/engine/rotation/prepare.ts b/src/engine/rotation/prepare.ts
index f15504d..0e6efd7 100644
--- a/src/engine/rotation/prepare.ts
+++ b/src/engine/rotation/prepare.ts
@@ -1,5 +1,12 @@
 import type { ClassSpellFile, SpecRotation, Spell, Talent } from "@/data/types";
-import { buildSpellbook, type Spellbook } from "@/engine/abilities";
+import {
+  buildSpellbook,
+  effectValue,
+  imbueOf,
+  imbueStatEffects,
+  talentModSources,
+  type Spellbook,
+} from "@/engine/abilities";
 import { CAT_FORM, formMask } from "@/engine/combat";
 import {
   assemble,
@@ -7,6 +14,7 @@ import {
   type AssembleArgs,
   type Assembled,
   type CharacterStats,
+  mapTalents,
   type SourcedEffect,
 } from "@/engine/stats";
 import { activeHandlers, type ActiveHandler } from "@/engine/talents/special";
@@ -57,6 +65,23 @@ export function prepareDamage(a: PrepareArgs): Prepared {
         ]
       : []),
     ...selfBuffEffects(selfBuffs),
+    // Phase 9: Rockbiter Weapon attack power with its talent modifiers (Elemental Weapons)
+    ...imbueStatEffects(
+      selfBuffs.some((s) => s.effects.some((e) => e.effect === 360))
+        ? imbueOf(
+            selfBuffs,
+            book.spells,
+            talentModSources(
+              mapTalents(a.talents, a.weapons, mask, a.petActive ?? false).spellMods,
+              a.talents,
+            ),
+            a.spellClassSet,
+            (a.weapons.mainHand?.speedMs ?? 0) / 1000,
+            effectValue,
+            a.level,
+          )
+        : null,
+    ),
     ...handlers.flatMap((h) => h.handler.stats?.(h.args, { weapons: a.weapons, form, level: a.level }) ?? []),
     ...(a.petOwnerEffects ?? []),
   ];
diff --git a/src/engine/rotation/relevance.ts b/src/engine/rotation/relevance.ts
new file mode 100644
index 0000000..367f367
--- /dev/null
+++ b/src/engine/rotation/relevance.ts
@@ -0,0 +1,129 @@
+import type { Spell, Talent } from "@/data/types";
+import { OP_LABEL, familyMatches, type Spellbook } from "@/engine/abilities";
+
+/**
+ * Phase 9: why a talent has no DPS/HPS effect in the evaluated rotation (shown in the "not modeled / no DPS effect"
+ * note instead of a silent 0). Data-driven: aura and SpellModOp of each effect; a spell modifier that matches no spell
+ * the rotation casts names the spells it does affect.
+ */
+const APPLY_AURA = new Set([6, 35, 65, 119, 128, 129, 143]);
+const ADD_FLAT = 107;
+const ADD_PCT = 108;
+const OP_COST = 14;
+const MANA_AURAS = new Set([85, 134]);
+/** Auras that never change damage or healing done. */
+export const NO_EFFECT_AURAS: Readonly<Record<number, string>> = {
+  10: "threat",
+  22: "resistance",
+  31: "movement speed",
+  33: "movement speed",
+  47: "parry",
+  49: "dodge",
+  51: "block",
+  69: "damage absorb",
+  87: "damage taken",
+  133: "maximum health",
+  142: "armor",
+  149: "spell pushback",
+  172: "movement speed",
+  232: "effect duration",
+  268: "armor",
+};
+/** SpellModOps that never change damage or healing. */
+export const NO_EFFECT_OPS: Readonly<Record<number, string>> = {
+  2: "threat",
+  4: "charges",
+  5: "range",
+  6: "radius",
+  9: "spell pushback",
+  18: "proc chance",
+  21: "global cooldown",
+};
+
+/**
+ * Server-scripted (DUMMY) talents without a damage or healing effect, by talent spell id, with the tooltip evidence
+ * (Phase 9 Shaman audit, docs/audits/shaman-talents.md). Other classes: audit backlog (KNOWN_LIMITS L43).
+ */
+export const SCRIPTED_NO_EFFECT: Readonly<Record<number, { kind: "noEffect" | "manaOnly"; detail: string }>> =
+  {
+    1222988: { kind: "noEffect", detail: "Earthbind Totem roots (crowd control)" }, // Earthbound
+    28999: { kind: "noEffect", detail: "range of Lightning Bolt, Chain Lightning and Fire Nova" }, // Elemental Reach
+    16268: { kind: "noEffect", detail: "parry chance and threat" }, // Spirit Weapons
+    16262: { kind: "noEffect", detail: "Ghost Wolf cast time (travel)" }, // Improved Ghost Wolf
+    1223031: {
+      kind: "manaOnly",
+      detail: "mana regeneration after Stormstrike; Stormstrike resets on dodge or parry (tanking)",
+    }, // Improved Stormstrike
+    16176: { kind: "noEffect", detail: "armor on the healed target after a heal crit (defensive)" }, // Ancestral Healing
+    16164: {
+      kind: "manaOnly",
+      detail: "Clearcasting: the next damage spell costs no mana (sampled by the simulator)",
+    }, // Elemental Focus
+  };
+
+export type Relevance = { kind: "noEffect"; detail: string } | { kind: "manaOnly"; detail: string } | null; // the talent can change DPS or HPS (or is handled elsewhere)
+
+/** `cast`: the spells the rotation casts (abilities, procs, self-buffs). */
+export function talentRelevance(t: Talent, book: Spellbook, cast: readonly Spell[]): Relevance {
+  const scripted = SCRIPTED_NO_EFFECT[t.spellId];
+  if (scripted) return { kind: scripted.kind, detail: scripted.detail };
+  if (t.kind === "ability" || t.effects.length === 0) return null;
+  const none = new Set<string>();
+  const other = new Set<string>();
+  let mana = false;
+  let unmatched = false; // a spell modifier that matches no spell the rotation casts nor a class ability
+  for (const e of t.effects) {
+    if (!APPLY_AURA.has(e.effect)) return null;
+    if (e.aura === ADD_FLAT || e.aura === ADD_PCT) {
+      const op = e.misc[0];
+      if (NO_EFFECT_OPS[op]) {
+        none.add(NO_EFFECT_OPS[op]!);
+        continue;
+      }
+      if (!(op in OP_LABEL)) return null;
+      if (cast.some((s) => familyMatches(e.mask, s, book.classSet))) {
+        if (op === OP_COST) {
+          mana = true;
+          continue;
+        }
+        return null;
+      }
+      const before = other.size;
+      for (const c of book.chains.values()) {
+        const top = book.spells.get(c.ranks[c.ranks.length - 1] ?? 0);
+        if (top && !top.passive && familyMatches(e.mask, top, book.classSet)) other.add(c.name);
+      }
+      if (other.size === before) unmatched = true;
+      if (op === OP_COST) mana = true;
+      continue;
+    }
+    if (MANA_AURAS.has(e.aura)) {
+      mana = true;
+      continue;
+    }
+    const label = NO_EFFECT_AURAS[e.aura];
+    if (!label) return null;
+    none.add(label);
+  }
+  const list = (s: Set<string>) => {
+    const all = [...s].sort();
+    return all.length > 4 ? `${all.slice(0, 4).join(", ")} and ${all.length - 4} more` : all.join(", ");
+  };
+  if (other.size)
+    return {
+      kind: "noEffect",
+      detail: `affects ${list(other)}, not in the rotation${none.size ? `; ${list(none)}` : ""}`,
+    };
+  if (unmatched)
+    return {
+      kind: "noEffect",
+      detail: "affects spells that are not in the rotation (totem or proc effects)",
+    };
+  if (mana)
+    return {
+      kind: "manaOnly",
+      detail: "mana cost or regeneration: changes sustainable DPS/HPS and time to OOM",
+    };
+  if (none.size) return { kind: "noEffect", detail: `${list(none)}: no damage or healing` };
+  return null;
+}
diff --git a/src/engine/rotation/rotation.test.ts b/src/engine/rotation/rotation.test.ts
index d7a1086..8269e75 100644
--- a/src/engine/rotation/rotation.test.ts
+++ b/src/engine/rotation/rotation.test.ts
@@ -75,8 +75,11 @@ describe("every rotation with its spec at max rank", () => {
       const out = r.role === "healer" ? rot.effectiveHps : rot.dps;
       expect(Number.isFinite(out) && out > 0).toBe(true);
       for (const c of rot.casts) expect(Number.isFinite(c.dps) && c.perMinute >= 0).toBe(true);
+      // Phase 9: Holy Shock (Holy talent) in the Retribution default is skipped without the talent
       const expected = (reason: string) =>
-        reason.endsWith("is the builder") || reason.endsWith("simulation only");
+        reason.endsWith("is the builder") ||
+        reason.endsWith("simulation only") ||
+        reason === "needs the talent Holy Shock";
       if (r.tier === 1) expect(rot.skipped.filter((s) => !expected(s.reason))).toEqual([]);
     });
   }
diff --git a/src/engine/rotation/selfBuffs.ts b/src/engine/rotation/selfBuffs.ts
index 38880c9..d2488a1 100644
--- a/src/engine/rotation/selfBuffs.ts
+++ b/src/engine/rotation/selfBuffs.ts
@@ -1,5 +1,5 @@
 import type { ClassToken, RotationsFile, SpecRotation, Spell, Talent } from "@/data/types";
-import { learn, type Spellbook } from "@/engine/abilities";
+import { isImbue, learn, type Spellbook } from "@/engine/abilities";
 import { mapAura, type RankedTalent, type SourcedEffect } from "@/engine/stats";
 
 const TARGET_CASTER = 1;
@@ -26,7 +26,11 @@ export function pickRotation(
   return pick;
 }
 
-/** Learned spells of the rotation's self-buffs and `buff: true` entries (Slice and Dice). */
+/**
+ * Learned spells of the rotation's self-buffs and `buff: true` entries (Slice and Dice). Phase 9: one weapon imbue
+ * (effect 360, applied before the fight): an imbue entry of the rotation replaces the self-buff imbue (Windfury Weapon of
+ * the Enhancement default), and only the first imbue entry counts (shamans have one weapon).
+ */
 export function selfBuffSpells(
   book: Spellbook,
   rotation: SpecRotation,
@@ -34,11 +38,14 @@ export function selfBuffSpells(
   talents: readonly RankedTalent[],
   classTalents: readonly Talent[],
 ): Spell[] {
-  const names = [...rotation.selfBuffs, ...rotation.entries.filter((e) => e.buff).map((e) => e.ability)];
-  return names.flatMap((n) => {
+  const learned = (n: string) => {
     const l = learn(book, n, level, talents, classTalents);
     return "spell" in l ? [l.spell] : [];
-  });
+  };
+  const own = rotation.selfBuffs.flatMap(learned);
+  const entries = rotation.entries.filter((e) => e.buff && !e.off).flatMap((e) => learned(e.ability));
+  const imbue = entries.find(isImbue) ?? own.find(isImbue);
+  return [...own, ...entries].filter((s) => !isImbue(s) || s === imbue);
 }
 
 /**
diff --git a/src/engine/sim/engine.ts b/src/engine/sim/engine.ts
index d34bcef..8eeeb62 100644
--- a/src/engine/sim/engine.ts
+++ b/src/engine/sim/engine.ts
@@ -11,7 +11,6 @@ import {
   ENERGY_PER_SECOND,
   RAGE_PER_DAMAGE_FACTOR,
   SEAL_OF_COMMAND_PPM,
-  WINDFURY,
   primarySchool,
   rageConversion,
   schoolsOf,
@@ -167,6 +166,7 @@ export class Fight implements ConditionState {
   private readonly deepWoundsSlot: number;
   private readonly prefix: string;
   private flurryCharges = 0;
+  private windfuryReady = 0; // Phase 9: Windfury Weapon internal cooldown
   private shadowTranceUntil = -1;
   private isbUntil = -1;
   // stats
@@ -912,12 +912,25 @@ export class Fight implements ConditionState {
     if (crit && pr.deepWoundsPct > 0) this.deepWounds();
     if (pr.unbridledWrathPct > 0 && this.rng() * 100 < pr.unbridledWrathPct) this.gain(1, "Unbridled Wrath");
     if (crit && pr.critBuff && this.rng() * 100 < pr.critBuff.chance) this.applyBuff(pr.critBuff.buff);
-    if (slot !== "mainHand" || extra) return;
+    if (slot !== "mainHand") return;
     const st = this.state();
+    // Phase 9: Flametongue/Frostbrand on every landed main-hand hit (extra attacks too), specials per the data
+    const ip = st.imbueProc;
+    if (ip && (white || ip.specials) && this.rng() * 100 < ip.chance) {
+      this.count(ip.ability.key, ip.ability.schoolMask).casts++;
+      for (const p of ip.ability.parts) if (p.kind === "direct") this.direct(ip.ability, p, ip.ability.key);
+    }
+    if (extra) return;
     if (pr.extraAttackPct > 0 && this.rng() * 100 < pr.extraAttackPct) this.whiteSwing(0, st, true, false);
+    // Phase 9: Windfury Weapon from the data: auto attacks and melee specials, internal cooldown
+    const wf = st.windfuryProc;
+    if (st.windfury && wf && (white || wf.specials) && this.t >= this.windfuryReady - EPS) {
+      if (this.rng() * 100 < wf.chance) {
+        this.windfuryReady = this.t + wf.icdSec;
+        for (let k = 0; k < wf.attacks; k++) this.whiteSwing(0, st, true, true);
+      }
+    }
     if (!white) return;
-    if (st.windfury && this.rng() * 100 < WINDFURY.chance)
-      for (let k = 0; k < WINDFURY.attacks; k++) this.whiteSwing(0, st, true, true);
     if (st.sealOfCommand) {
       const speed = st.ctx.stats.weapons.mainHand?.speed ?? 0;
       if (this.rng() * 60 < SEAL_OF_COMMAND_PPM * speed) {
diff --git a/src/engine/sim/model.ts b/src/engine/sim/model.ts
index 96df0e1..0713f92 100644
--- a/src/engine/sim/model.ts
+++ b/src/engine/sim/model.ts
@@ -2,6 +2,8 @@ import type { AttackSlot, ClassToken, RotationEntry, SpecRotation, Spell } from
 import {
   DEFAULT_HEAL_SETTINGS,
   evaluateAbility,
+  isImbue,
+  procChance,
   evaluateWhite,
   learn,
   weaponInfo,
@@ -10,9 +12,9 @@ import {
   type DamageContext,
   type PowerKind,
   type WhiteResult,
+  type WindfuryImbue,
 } from "@/engine/abilities";
-import { WINDFURY } from "@/engine/combat";
-import { evaluateDamage, prepareDamage, selfApplied, type Prepared } from "@/engine/rotation";
+import { evaluateDamage, imbueOfCtx, prepareDamage, selfApplied, type Prepared } from "@/engine/rotation";
 import { evaluateTarget, mapAura, type RankedTalent } from "@/engine/stats";
 import { activeProcs, SIM_PROC_TALENTS, type ActiveProcs } from "./procs";
 import type { SimInput } from "./types";
@@ -59,7 +61,9 @@ export interface StateEval {
   finisherAt(entryIndex: number, cp: number): AbilityEval;
   white: Record<AttackSlot, WhiteResult | null>;
   whiteSpread: Record<AttackSlot, number>; // half range of a normal white hit (uniform weapon roll)
-  windfury: WhiteResult | null;
+  windfury: WhiteResult | null; // the extra attack with the imbue's attack power
+  windfuryProc: WindfuryImbue | null; // Phase 9: chance, internal cooldown, attacks (imbues.ts)
+  imbueProc: { ability: AbilityResult; chance: number; specials: boolean } | null; // Phase 9: Flametongue/Frostbrand
   sealOfCommand: AbilityResult | null;
   extraDps: { label: string; dps: number }[]; // averaged handlers (expected values)
   ragePerSec: number; // averaged handlers (Dual Wield Specialization)
@@ -156,9 +160,11 @@ export function buffDef(index: number, spell: Spell, book: Prepared["book"], nam
   };
 }
 
-const noBuffFlags = (r: SpecRotation): SpecRotation => ({
+/** Buff finishers are dynamic in the simulator; weapon imbues (Phase 9) stay applied before the fight. */
+const noBuffFlags = (r: SpecRotation, imbue: (name: string) => boolean): SpecRotation => ({
   ...r,
   entries: r.entries.map((e) => {
+    if (imbue(e.ability)) return e;
     const rest = { ...e };
     delete rest.buff;
     return rest;
@@ -174,7 +180,13 @@ export function buildModel(input: SimInput): SimModel {
   const { prepare, rotation } = input;
   const level = prepare.level;
   // Buff finishers (Slice and Dice) are dynamic in the simulator: prepareDamage must not apply them permanently.
-  const prepRotation = noBuffFlags(rotation);
+  const chainTop = (name: string) => {
+    const c = prepare.spells.abilities.find((x) => x.name === name);
+    const id = c?.ranks[c.ranks.length - 1];
+    return id === undefined ? undefined : prepare.spells.spells.find((s) => s.id === id);
+  };
+  const imbueEntry = (name: string) => isImbue(chainTop(name));
+  const prepRotation = noBuffFlags(rotation, imbueEntry);
   const prepared = prepareDamage({ ...prepare, rotation: prepRotation });
   const book = prepared.book;
   const talents: readonly RankedTalent[] = prepare.talents;
@@ -200,7 +212,8 @@ export function buildModel(input: SimInput): SimModel {
     procs.combustion.buff = combustion;
   }
   const entries: SimEntry[] = rotation.entries.map((entry, index) => {
-    const spell = entry.kind === "burst" || entry.buff ? learned(entry.ability) : null;
+    const spell =
+      (entry.kind === "burst" || entry.buff) && !imbueEntry(entry.ability) ? learned(entry.ability) : null;
     return {
       index,
       entry,
@@ -208,7 +221,7 @@ export function buildModel(input: SimInput): SimModel {
       requires: entry.requires ? rotation.entries.findIndex((e) => e.ability === entry.requires) : -1,
       talentOk: !entry.requiresTalent || rank(entry.requiresTalent) > 0,
       explicitAuraLeft: (entry.conditions ?? []).some((c) => c.type === "auraLeft"),
-      skip: false,
+      skip: entry.buff === true && imbueEntry(entry.ability), // Phase 9: an imbue is applied before the fight
     };
   });
   if (procs.clearcasting) procs.clearcasting.buff = addBuff(procs.clearcasting.spell);
@@ -252,6 +265,12 @@ export function buildModel(input: SimInput): SimModel {
       return w && res && w.perSwing > 0 ? (w.spread * res.normalHit) / w.perSwing : 0;
     };
     const finishers = new Map<string, AbilityEval>();
+    // Phase 9: weapon imbue from the data (imbues.ts)
+    const im = melee ? imbueOfCtx(ctx) : null;
+    const procA =
+      im?.proc && white.mainHand
+        ? evaluateAbility({ ability: im.proc.name, kind: "cooldown" }, ctx, im.proc.spell)
+        : null;
     const soc = procs.sealOfCommand
       ? evaluateAbility({ ability: "Seal of Command (proc)", kind: "cooldown" }, ctx, procs.sealOfCommand)
       : null;
@@ -271,7 +290,16 @@ export function buildModel(input: SimInput): SimModel {
       white,
       whiteSpread: { mainHand: spread("mainHand"), offHand: spread("offHand"), ranged: spread("ranged") },
       windfury:
-        procs.windfury && white.mainHand ? evaluateWhite(ctx, "mainHand", WINDFURY.attackPower) : null,
+        im?.windfury && white.mainHand ? evaluateWhite(ctx, "mainHand", im.windfury.attackPower) : null,
+      windfuryProc: im?.windfury ?? null,
+      imbueProc:
+        im?.proc && procA && procA.available
+          ? {
+              ability: procA,
+              chance: procChance(im.proc, ctx.stats.weapons.mainHand?.speed ?? 0),
+              specials: im.proc.specials,
+            }
+          : null,
       sealOfCommand: soc && soc.available ? soc : null,
       extraDps: r.effects.filter((e) => e.extraDps).map((e) => ({ label: e.label, dps: e.extraDps! })),
       ragePerSec: r.effects.reduce((a, e) => a + (e.ragePerMinute ?? 0), 0) / 60,
@@ -281,7 +309,7 @@ export function buildModel(input: SimInput): SimModel {
   const base = build([], "");
   cache.set("", base);
   const builder = entries.find((e) => e.entry.kind === "builder" && base.abilities[e.index]!.available);
-  for (const e of entries) e.skip = e.entry.kind === "builder" && e !== builder;
+  for (const e of entries) e.skip ||= e.entry.kind === "builder" && e !== builder;
   const first = base.abilities.find((a): a is AbilityResult => a.available && a.power !== null);
   const power: PowerKind | null =
     first?.power ?? (prepared.stats.mana && prepared.stats.mana.value > 0 ? "mana" : null);
diff --git a/src/engine/sim/petModel.ts b/src/engine/sim/petModel.ts
index 0a35604..e7f821e 100644
--- a/src/engine/sim/petModel.ts
+++ b/src/engine/sim/petModel.ts
@@ -26,6 +26,8 @@ function toStateEval(st: PetState, key: string): StateEval {
     white: { mainHand: w, offHand: null, ranged: null },
     whiteSpread: { mainHand: spread, offHand: 0, ranged: 0 },
     windfury: null,
+    windfuryProc: null,
+    imbueProc: null,
     sealOfCommand: null,
     extraDps: [],
     ragePerSec: 0,
diff --git a/src/engine/sim/procs.ts b/src/engine/sim/procs.ts
index 861c743..948eede 100644
--- a/src/engine/sim/procs.ts
+++ b/src/engine/sim/procs.ts
@@ -1,4 +1,5 @@
 import type { School, SpecRotation, Spell } from "@/data/types";
+import { isImbue } from "@/engine/abilities";
 import type { Prepared } from "@/engine/rotation";
 import type { EquippedWeapons, RankedTalent } from "@/engine/stats";
 import type { BuffDef } from "./model";
@@ -126,8 +127,11 @@ export function activeProcs(
   const seal = prepared.selfBuffs.find((s) => s.name === "Seal of Command");
   const sealOfCommand = triggerOf(seal, book) ?? null;
   if (sealOfCommand) labels.push("Seal of Command: 7 procs per minute on main-hand swings");
-  const windfury = rotation.melee && prepared.selfBuffs.some((s) => s.name === "Windfury Weapon");
-  if (windfury) labels.push("Windfury Weapon: 20% chance of 2 extra attacks");
+  // Phase 9: weapon imbues from the data (chance, internal cooldown, procs on specials: imbues.ts)
+  const imbue = rotation.melee ? prepared.selfBuffs.find(isImbue) : undefined;
+  const windfury = imbue !== undefined;
+  if (imbue)
+    labels.push(`${imbue.name}: procs on main-hand hits (chance and internal cooldown from the data)`);
 
   return {
     ignitePct: pct(TALENT.IGNITE, 0, "rolling Ignite"),
diff --git a/src/engine/sim/sim.test.ts b/src/engine/sim/sim.test.ts
index e84436b..b55d126 100644
--- a/src/engine/sim/sim.test.ts
+++ b/src/engine/sim/sim.test.ts
@@ -8,7 +8,7 @@ import { DEFAULT_SIM_CONFIG, type SimConfig } from "./types";
 import { Fight } from "./engine";
 import { buildModel } from "./model";
 import { createRng, iterationSeed } from "./rng";
-import { runSim, summarize } from "./run";
+import { runDpsSamples, runSim, summarize } from "./run";
 
 const REAPER = { mainHand: weapon(12784) };
 const DUAL = { mainHand: weapon(18832), offHand: weapon(19352) };
@@ -315,6 +315,23 @@ describe("mechanics (section 4.4)", () => {
 
 describe("Phase 8: healing in the simulator (section 8.4)", () => {
   // Heal casts sample the evaluator's heal parts (crit roll, uniform range); HoTs tick per target; overheal is a factor.
+  // Phase 9: the Phase 8 entries of the three healer rotations that changed (the new defaults: section 8.4 of the Phase 9 plan)
+  const P8: Record<string, RotationEntry[]> = {
+    "priest-holy": [
+      { ability: "Inner Focus", kind: "burst" },
+      { ability: "Renew", kind: "maintain", everySec: 5 },
+      { ability: "Greater Heal", kind: "filler" },
+    ],
+    "priest-discipline": [
+      { ability: "Inner Focus", kind: "burst" },
+      { ability: "Power Word: Shield", kind: "maintain", everySec: 5 },
+      { ability: "Flash Heal", kind: "filler" },
+    ],
+    "paladin-holy": [
+      { ability: "Divine Favor", kind: "burst" },
+      { ability: "Holy Light", kind: "filler" },
+    ],
+  };
   const HEALERS: [ClassToken, number, string, string][] = [
     ["priest", 1, "priest-holy", "HUMAN"],
     ["priest", 0, "priest-discipline", "HUMAN"],
@@ -329,6 +346,7 @@ describe("Phase 8: healing in the simulator (section 8.4)", () => {
         race,
         talents: maxed(token, spec),
         rotation: id,
+        ...(P8[id] ? { entries: P8[id] } : {}),
         bonus: { healing: 300 },
       };
       const analytical = runDamage(s).result.rotation.effectiveHps;
@@ -354,3 +372,99 @@ describe("Phase 8: healing in the simulator (section 8.4)", () => {
     expect(m.mp5PerSec).toBe(10);
   });
 });
+
+describe("Phase 9: scripted heals, imbues and the Shaman audit in the simulator (section 8.4)", () => {
+  const ENH: SimScenario = {
+    classToken: "shaman",
+    race: "ORC",
+    talents: maxed("shaman", 1),
+    weapons: REAPER,
+    rotation: "shaman-enhancement",
+    // the default without its burst (Rage of the Farseer is simulation only)
+    entries: [
+      { ability: "Stormstrike", kind: "cooldown" },
+      { ability: "Flame Shock", kind: "dot" },
+      { ability: "Earth Shock", kind: "cooldown" },
+    ],
+  };
+  it("S9-1 Enhancement (Windfury from the data, Maelstrom, Stormstrike debuff): simulated DPS within 3% of analytical", () => {
+    const analytical = runDamage(ENH).result.rotation.dps;
+    const r = sim(ENH, { iterations: 300 });
+    expect(Math.abs(r.dps.mean / analytical - 1)).toBeLessThan(0.03);
+    // Windfury: about 2 attacks per analytical proc (internal cooldown 1.5 s, procs on Stormstrike too)
+    expect(source(r, "Windfury Weapon").casts).toBeGreaterThan(0);
+  });
+  it("S9-2 Thundering Strikes 5/5 raises simulated DPS (paired seeds)", () => {
+    const without = { ...ENH, talents: { ...maxed("shaman", 1), "Thundering Strikes": 0 } };
+    delete (without.talents as Record<string, number>)["Thundering Strikes"];
+    const a = runDpsSamples(simInput(ENH), cfg({ iterations: 200 }));
+    const b = runDpsSamples(simInput(without), cfg({ iterations: 200 }));
+    const diff = Array.from(a, (x, i) => x - b[i]!).reduce((s, x) => s + x, 0) / a.length;
+    expect(diff).toBeGreaterThan(10);
+  });
+  const HEALS: [string, ClassToken, number, string, string, RotationEntry[]][] = [
+    [
+      "Holy Shock + Flash of Light",
+      "paladin",
+      0,
+      "paladin-holy",
+      "HUMAN",
+      [
+        { ability: "Holy Shock", kind: "cooldown" },
+        { ability: "Flash of Light", kind: "filler" },
+      ],
+    ],
+    [
+      "Penance + Flash Heal",
+      "priest",
+      0,
+      "priest-discipline",
+      "HUMAN",
+      [
+        { ability: "Penance", kind: "cooldown" },
+        { ability: "Flash Heal", kind: "filler" },
+      ],
+    ],
+    [
+      "Prayer of Mending + Flash Heal",
+      "priest",
+      1,
+      "priest-holy",
+      "HUMAN",
+      [
+        { ability: "Prayer of Mending", kind: "cooldown" },
+        { ability: "Flash Heal", kind: "filler" },
+      ],
+    ],
+  ];
+  for (const [label, token, spec, id, race, entries] of HEALS)
+    it(`S9-H ${label}: simulated HPS within 3% of analytical (unlimited mana, 200 x 180 s)`, () => {
+      const s: SimScenario = {
+        classToken: token,
+        race,
+        talents: maxed(token, spec),
+        rotation: id,
+        entries,
+        bonus: { healing: 300 },
+      };
+      const analytical = runDamage(s).result.rotation.effectiveHps;
+      const r = sim(s, { iterations: 200 });
+      expect(Math.abs(r.hps.mean / analytical - 1)).toBeLessThan(0.03);
+    });
+  for (const [token, spec, id] of [
+    ["priest", 1, "priest-holy"],
+    ["priest", 0, "priest-discipline"],
+    ["paladin", 0, "paladin-holy"],
+  ] as const)
+    it(`S9-D ${id} default: within 5% (cooldowns drift behind 2.5 s casts in the simulator, CALC_MODEL section 6)`, () => {
+      const s: SimScenario = {
+        classToken: token,
+        race: "HUMAN",
+        talents: maxed(token, spec),
+        rotation: id,
+        bonus: { healing: 300 },
+      };
+      const analytical = runDamage(s).result.rotation.effectiveHps;
+      expect(Math.abs(sim(s, { iterations: 200 }).hps.mean / analytical - 1)).toBeLessThan(0.05);
+    });
+});
diff --git a/src/engine/stats/talentEffects.ts b/src/engine/stats/talentEffects.ts
index 1afd535..cef8586 100644
--- a/src/engine/stats/talentEffects.ts
+++ b/src/engine/stats/talentEffects.ts
@@ -55,7 +55,15 @@ const WEAPON_SKILL_LINES = new Set(Object.keys(WEAPON_SKILL_LINE_SUBCLASSES).map
 /** Phase 6: talents active only without a pet. Lone Wolf (415370): "while you do not have an active pet". */
 export const NO_PET_TALENTS: ReadonlySet<number> = new Set([415370]);
 
-export type NotModeledReason = "spellMod" | "special" | "unsupported" | "ability" | "inactive";
+export type NotModeledReason =
+  | "spellMod"
+  | "special"
+  | "unsupported"
+  | "ability"
+  | "inactive"
+  | "noEffect" // Phase 9: threat, defensive, utility, or only spells outside the rotation (derive)
+  | "manaOnly" // Phase 9: mana cost or regeneration only (sustainable DPS/HPS, time to OOM)
+  | "simOnly"; // Phase 9: a burst cooldown of the rotation (the analytical model skips bursts, L28)
 export interface NotModeled {
   nodeId: number;
   name: string;
diff --git a/src/engine/talents/special/handlers.ts b/src/engine/talents/special/handlers.ts
index 28487a4..170221c 100644
--- a/src/engine/talents/special/handlers.ts
+++ b/src/engine/talents/special/handlers.ts
@@ -322,6 +322,56 @@ const HANDLERS: SpecialHandler[] = [
     name: "Lone Wolf",
     modeled: "+20% damage (aura 79) while no pet is active; choosing a pet in the Pet panel turns it off.",
   },
+  // ---- Phase 9: Shaman audit (docs/audits/shaman-talents.md) ----
+  {
+    spellId: 408498,
+    name: "Maelstrom Weapon",
+    modeled:
+      "Main-hand hits add a stack at x procs per minute (weapon speed); every 5 stacks cast a free, instant Lightning Bolt (expected value; melee keeps swinging).",
+    rotation: (h, r, ctx) => {
+      const lbs = maelstromBoltsPerMinute(h.values, r, ctx);
+      if (lbs <= 0) return [];
+      const lb = evaluateAbility({ ability: "Lightning Bolt", kind: "filler" }, ctx);
+      if (!lb.available) return [];
+      const boost = stormstrikeBoost(r, ctx, lbs);
+      return [
+        { label: h.label, extraDps: (lbs * lb.expected * (1 + (boost.pct / 100) * boost.share)) / MINUTE },
+      ];
+    },
+  },
+  {
+    spellId: 17364,
+    name: "Stormstrike",
+    modeled:
+      "Stormstrike's debuff: the next Lightning Bolt, Chain Lightning or Earth Shock within 12 s deals x% more (share of those casts that follow a Stormstrike).",
+    rotation: (_h, r, ctx) => {
+      const mw = ctx.talents.find((t) => t.talent.spellId === 408498 && t.rank > 0);
+      const lbs = mw ? maelstromBoltsPerMinute(mw.talent.ranks[mw.rank - 1]?.values ?? [], r, ctx) : 0;
+      const b = stormstrikeBoost(r, ctx, lbs);
+      const pct = b.pct * b.share;
+      return pct > 0
+        ? [
+            {
+              label: "Stormstrike (debuff)",
+              damagePct: { schools: ["nature"], pct, abilities: [...STORMSTRIKE_SPELLS] },
+            },
+          ]
+        : [];
+    },
+  },
+  {
+    spellId: 30160,
+    name: "Elemental Devastation",
+    modeled: "Crits of direct damage spells give +x% melee crit for 10 s (average uptime).",
+    rotation: (h, r) => {
+      if (!r.white.mainHand && !r.casts.some((c) => c.ability.kind === "melee")) return [];
+      const crits = r.casts
+        .filter((c) => c.ability.kind === "spell" && c.ability.expectedDirect > 0)
+        .reduce((a, c) => a + c.perMinute * landed(c.ability) * critOfLanded(c.ability), 0);
+      const pct = v(h, 0) * uptime(crits, ELEMENTAL_DEVASTATION_SEC);
+      return pct > 0 ? [{ label: h.label, meleeCritPct: pct }] : [];
+    },
+  },
   // ---- Phase 8: healing talents (section 4.2) ----
   {
     spellId: 20210,
@@ -416,6 +466,38 @@ const HANDLERS: SpecialHandler[] = [
   },
 ];
 
+/** src: Elemental Devastation tooltip: "increase your chance to get a Critical Strike with melee attacks by x% for 10 sec". */
+const ELEMENTAL_DEVASTATION_SEC = 10;
+/** src: Stormstrike tooltip (71139): "your next Lightning Bolt, Chain Lightning, or Earth Shock spell by 20% for 12 sec"
+ * (aura 271 mask 0x100003 = Lightning Bolt, Chain Lightning, Earth Shock). */
+const STORMSTRIKE_SPELLS = ["Lightning Bolt", "Chain Lightning", "Earth Shock"] as const;
+const STORMSTRIKE_SEC = 12;
+
+/** Maelstrom Weapon: free Lightning Bolts per minute (values: [-% per stack, procs per minute, max stacks]). */
+function maelstromBoltsPerMinute(values: readonly number[], r: RotationResult, ctx: DamageContext): number {
+  const speed = ctx.stats.weapons.mainHand?.speed ?? 0;
+  const ppm = values[1] ?? 0;
+  const stacks = Math.max(1, values[2] ?? 1);
+  return (weaponHitsPerMinute(r, true) * Math.min(1, (speed * ppm) / MINUTE)) / stacks;
+}
+/**
+ * Stormstrike debuff (aura 271 value) and the share of eligible casts that follow a Stormstrike within 12 s:
+ * min(1, Stormstrikes x P(an eligible cast within 12 s) / eligible casts), eligible = rotation casts + Maelstrom bolts.
+ */
+function stormstrikeBoost(r: RotationResult, ctx: DamageContext, extraPerMinute: number) {
+  const ss = castsOf(r, "Stormstrike");
+  const a = ss[0]?.ability;
+  const pct = a?.spell.effects.find((e) => e.aura === 271)?.base ?? 0;
+  const ssPerMinute = ss.reduce((s, c) => s + c.perMinute * landed(c.ability), 0);
+  const eligible =
+    r.casts
+      .filter((c) => (STORMSTRIKE_SPELLS as readonly string[]).includes(c.key))
+      .reduce((s, c) => s + c.perMinute, 0) + extraPerMinute;
+  if (pct <= 0 || ssPerMinute <= 0 || eligible <= 0 || !ctx.talents.length) return { pct: 0, share: 0 };
+  const share = Math.min(1, (ssPerMinute * uptime(eligible, STORMSTRIKE_SEC)) / eligible);
+  return { pct, share };
+}
+
 /** src: Illumination tooltip (Forever): "your Flash of Light, Holy Light, Light's Vigil, or Holy Shock heal spell". */
 const ILLUMINATION_SPELLS = new Set(["Flash of Light", "Holy Light"]);
 /** src: Water Shield's globe spell 408511 (SpellEffect 137 ENERGIZE_PCT, base 2): 2% of maximum mana. */
diff --git a/src/engine/talents/special/shaman.test.ts b/src/engine/talents/special/shaman.test.ts
new file mode 100644
index 0000000..b068b7e
--- /dev/null
+++ b/src/engine/talents/special/shaman.test.ts
@@ -0,0 +1,101 @@
+import { describe, expect, it } from "vitest";
+import type { RotationEntry } from "@/data/types";
+import { learn } from "@/engine/abilities";
+import { talentRelevance } from "@/engine/rotation";
+import { runDamage } from "@/testkit/damage";
+import { ranked, weapon } from "@/testkit/stats";
+import { treeFor } from "@/testkit/talents";
+
+// Phase 9 Shaman audit (docs/audits/shaman-talents.md): handler formulas recomputed from the evaluated rotation.
+const E = (ability: string, kind: RotationEntry["kind"] = "cooldown"): RotationEntry => ({ ability, kind });
+const enh = (talents: Record<string, number>, entries: RotationEntry[]) =>
+  runDamage({
+    classToken: "shaman",
+    race: "ORC",
+    rotation: "shaman-enhancement",
+    weapons: { mainHand: weapon(12784) },
+    talents,
+    entries,
+  });
+const MINUTE = 60;
+
+describe("Phase 9 shaman handlers", () => {
+  it("Maelstrom Weapon 5/5: 10 PPM x 3.8 s per main-hand hit, a free Lightning Bolt per 5 stacks", () => {
+    const d = enh({ "Maelstrom Weapon": 5 }, [E("Flame Shock", "dot")]);
+    const r = d.result.rotation;
+    const mh = r.white.mainHand!;
+    const hits = (mh.swingsPerMinute * mh.white.hitChance) / 100;
+    const lbs = (hits * ((3.8 * 10) / MINUTE)) / 5;
+    const bolt = runDamage({
+      classToken: "shaman",
+      race: "ORC",
+      rotation: "shaman-enhancement",
+      weapons: { mainHand: weapon(12784) },
+      talents: { "Maelstrom Weapon": 5 },
+      entries: [E("Lightning Bolt", "filler")],
+    }).ability("Lightning Bolt");
+    const fx = d.result.effects.find((e) => e.label === "Maelstrom Weapon 5/5")!;
+    expect(fx.extraDps).toBeCloseTo((lbs * bolt.expected) / MINUTE, 6);
+    expect(r.extras.find((x) => x.label === "Maelstrom Weapon 5/5")!.dps).toBeCloseTo(fx.extraDps!, 9);
+  });
+  it("Stormstrike debuff: +20% x min(1, Stormstrikes x (1 - e^(-eligible x 12/60)) / eligible) on Earth Shock", () => {
+    const d = enh({ Stormstrike: 1 }, [E("Stormstrike"), E("Earth Shock")]);
+    const ss = d.result.rotation.casts.find((c) => c.key === "Stormstrike")!;
+    const es = d.result.rotation.casts.find((c) => c.key === "Earth Shock")!;
+    const share = Math.min(
+      1,
+      (ss.perMinute * (ss.ability.hitChance / 100) * (1 - Math.exp((-es.perMinute * 12) / MINUTE))) /
+        es.perMinute,
+    );
+    const fx = d.result.effects.find((e) => e.label === "Stormstrike (debuff)")!;
+    expect(fx.damagePct!.pct).toBeCloseTo(20 * share, 9);
+    expect(fx.damagePct!.abilities).toEqual(["Lightning Bolt", "Chain Lightning", "Earth Shock"]);
+  });
+  it("Elemental Devastation 3/3: +9% melee crit x the 10 s uptime of direct spell crits (hybrid builds)", () => {
+    const without = enh({ Stormstrike: 1 }, [E("Stormstrike"), E("Earth Shock")]);
+    const d = enh({ Stormstrike: 1, "Elemental Devastation": 3 }, [E("Stormstrike"), E("Earth Shock")]);
+    const es = d.result.rotation.casts.find((c) => c.key === "Earth Shock")!;
+    const crits = es.perMinute * (es.ability.hitChance / 100) * (es.ability.critChance / 100);
+    const pct = 9 * (1 - Math.exp((-crits * 10) / MINUTE));
+    expect(d.result.effects.find((e) => e.meleeCritPct)!.meleeCritPct).toBeCloseTo(pct, 9);
+    const wc = (x: typeof d) => x.result.rotation.white.mainHand!.white.critChance;
+    expect(wc(d) - wc(without)).toBeCloseTo(pct, 6);
+    const ele = runDamage({
+      classToken: "shaman",
+      race: "ORC",
+      rotation: "shaman-elemental",
+      talents: { "Elemental Devastation": 3 },
+    });
+    expect(ele.result.effects.some((e) => e.meleeCritPct)).toBe(false); // no melee in the Elemental rotation
+  });
+  it("learn: the talent's active Lightning Mastery (16166), not the legacy passive rank 16582", () => {
+    const d = enh({ "Lightning Mastery": 1 }, [E("Stormstrike")]);
+    const tree = treeFor("shaman");
+    const talents = ranked("shaman", { "Lightning Mastery": 1 });
+    const l = learn(
+      d.book,
+      "Lightning Mastery",
+      60,
+      talents,
+      [...tree.nodes.values()].map((n) => n.talent),
+    );
+    expect("spell" in l && l.spell.id).toBe(16166);
+  });
+  it("talentRelevance: no DPS effect, mana only, or spells outside the rotation", () => {
+    const d = runDamage({ classToken: "shaman", race: "ORC", rotation: "shaman-elemental" });
+    const t = (name: string) =>
+      [...treeFor("shaman").nodes.values()].find((n) => n.talent.name === name)!.talent;
+    const cast = d.result.abilities.flatMap((a) => (a.available ? [a.spell] : []));
+    expect(talentRelevance(t("Elemental Warding"), d.book, cast)).toEqual({
+      kind: "noEffect",
+      detail: "damage taken: no damage or healing",
+    });
+    expect(talentRelevance(t("Convection"), d.book, cast)?.kind).toBe("manaOnly");
+    expect(talentRelevance(t("Trial by Fire"), d.book, cast)).toEqual({
+      kind: "noEffect",
+      detail: "affects Fire Nova, Magma Totem, not in the rotation",
+    });
+    expect(talentRelevance(t("Concussion"), d.book, cast)).toBeNull();
+    expect(talentRelevance(t("Spirit Weapons"), d.book, cast)?.kind).toBe("noEffect");
+  });
+});
diff --git a/src/engine/talents/special/special.test.ts b/src/engine/talents/special/special.test.ts
index c4b1d69..c5a2a51 100644
--- a/src/engine/talents/special/special.test.ts
+++ b/src/engine/talents/special/special.test.ts
@@ -24,7 +24,7 @@ describe("special handler registry", () => {
       const t = talents.find((x) => x.spellId === h.spellId);
       expect(t?.name, String(h.spellId)).toBe(h.name);
     }
-    expect(SPECIAL_HANDLERS.size).toBe(27); // Phase 8: + 5 healing handlers
+    expect(SPECIAL_HANDLERS.size).toBe(30); // Phase 8: + 5 healing handlers; Phase 9: + 3 shaman handlers
   });
 });
 
~~~~

### 12.3 Diff C: State, UI, audit tool, config (URL tag 10, notes, Healing panel setting, npm run audit:talents)

~~~~diff
diff --git a/package.json b/package.json
index 686ce29..20b7544 100644
--- a/package.json
+++ b/package.json
@@ -17,7 +17,8 @@
     "test": "vitest run",
     "test:watch": "vitest",
     "e2e": "playwright test --trace off",
-    "e2e:install": "playwright install --with-deps chromium"
+    "e2e:install": "playwright install --with-deps chromium",
+    "audit:talents": "node tools/audit/talents.mjs"
   },
   "dependencies": {
     "react": "18.3.1",
diff --git a/src/audit/talentAudit.test.ts b/src/audit/talentAudit.test.ts
new file mode 100644
index 0000000..65b0323
--- /dev/null
+++ b/src/audit/talentAudit.test.ts
@@ -0,0 +1,44 @@
+import { describe, expect, it } from "vitest";
+import weaponsJson from "@data/weapons.json";
+import type { WeaponsFile } from "@/data/types";
+import { spellFile } from "@/testkit/damage";
+import { petFile } from "@/testkit/pets";
+import { treeFor } from "@/testkit/talents";
+import { auditClass, auditMarkdown } from "./talentAudit";
+
+// Phase 9: smoke test of the talent audit (`npm run audit:talents`), Enhancement only, 20 paired simulated fights.
+describe("talent audit", () => {
+  const [enh] = auditClass(
+    {
+      tree: treeFor("shaman"),
+      spells: spellFile("shaman"),
+      pets: petFile("shaman"),
+      weapons: weaponsJson as unknown as WeaponsFile,
+    },
+    { specs: [1], sim: { iterations: 20, seed: 1, fightSec: 180 } },
+  );
+  const row = (name: string) => enh!.rows.find((r) => r.name === name)!;
+  it("removing each Enhancement talent: the fixed talents add DPS in both engines", () => {
+    expect(enh!.rows).toHaveLength(18);
+    for (const name of [
+      "Elemental Weapons",
+      "Maelstrom Weapon",
+      "Stormstrike",
+      "Flurry",
+      "Thundering Strikes",
+    ]) {
+      expect(row(name).dps, name).toBeGreaterThan(1);
+      expect(row(name).simDps!, name).toBeGreaterThan(0);
+    }
+    expect(row("Shamanistic Focus").mana).toBeGreaterThan(0); // mana only
+    expect(row("Rage of the Farseer").notModeled).toMatch(/^simOnly/);
+    expect(row("Anticipation").notModeled).toMatch(/^noEffect: dodge/);
+  });
+  it("flags nothing in Enhancement after the audit fixes; the report lists every talent", () => {
+    expect(enh!.rows.filter((r) => r.suspicious).map((r) => r.name)).toEqual([]);
+    const md = auditMarkdown([enh!]);
+    expect(md).toContain("### shaman Enhancement");
+    expect(md).toContain("| Elemental Weapons 3/3 |");
+    expect(md).toContain("Suspicious zero-impact talents: 0");
+  });
+});
diff --git a/src/audit/talentAudit.ts b/src/audit/talentAudit.ts
new file mode 100644
index 0000000..78a22f3
--- /dev/null
+++ b/src/audit/talentAudit.ts
@@ -0,0 +1,233 @@
+import type { ClassSpellFile, ClassToken, PetFile, WeaponsFile } from "@/data/types";
+import { buffsFile } from "@/data";
+import { DEFAULT_HEAL_SETTINGS } from "@/engine/abilities";
+import { defaultPet } from "@/engine/pets";
+import { runDpsSamples, runSim, DEFAULT_SIM_CONFIG, type SimConfig } from "@/engine/sim";
+import { EMPTY_BONUS } from "@/engine/stats";
+import type { ClassTree, Ranks } from "@/engine/talents";
+import { DEFAULT_CUSTOM, NO_WEAPON_IDS, type WeaponIds } from "@/state/character";
+import { derive, simInputFor, type CalcInput, type CharInput } from "@/state/derived";
+
+/**
+ * Phase 9 talent audit (`npm run audit:talents`): for every talent of a fully talented spec, what removing it costs.
+ * Analytical numbers are differences of `derive` (like the talent tooltip); simulated DPS uses paired seeds (common
+ * random numbers), so the 95% CI of the difference is narrow. A talent with no analytical DPS/HPS change whose
+ * description mentions damage, crit, haste, attack speed or healing is flagged as suspicious.
+ */
+
+/** Race and weapons per class (and per spec where the spec wants other weapons). Not a recommendation: a fixed bench. */
+export interface AuditGear {
+  raceId: number;
+  weapons: Partial<WeaponIds>;
+  specWeapons?: Record<number, Partial<WeaponIds>>;
+}
+export const AUDIT_GEAR: Readonly<Record<ClassToken, AuditGear>> = {
+  warrior: {
+    raceId: 2,
+    weapons: { mainHand: 12784 },
+    specWeapons: { 1: { mainHand: 19352, offHand: 17075 } },
+  },
+  paladin: { raceId: 1, weapons: { mainHand: 12784 } },
+  hunter: { raceId: 2, weapons: { mainHand: 12784, ranged: 18713, ammo: 18042 } },
+  rogue: {
+    raceId: 1,
+    weapons: { mainHand: 18816, offHand: 18805 },
+    specWeapons: { 1: { mainHand: 19352, offHand: 17075 } },
+  },
+  priest: { raceId: 1, weapons: { mainHand: 18842 } },
+  shaman: { raceId: 2, weapons: { mainHand: 12784 } },
+  mage: { raceId: 2, weapons: { mainHand: 18842 } },
+  warlock: { raceId: 2, weapons: { mainHand: 18842 } },
+  druid: { raceId: 6, weapons: { mainHand: 18842 } },
+};
+/** Words that make a zero-impact talent suspicious. */
+export const AUDIT_KEYWORDS =
+  /damage|critical|\bcrit\b|haste|attack speed|attack power|spell power|\bheal(?:s|ed|ing)?\b/gi;
+/** "Not modeled" reasons that explain a zero (the UI says why): not suspicious. */
+export const EXPLAINED: ReadonlySet<string> = new Set(["noEffect", "manaOnly", "simOnly", "inactive"]);
+/** Below this (DPS or HPS) a delta counts as zero. */
+export const ZERO_DELTA = 0.05;
+
+export interface AuditData {
+  tree: ClassTree;
+  spells: ClassSpellFile;
+  pets: PetFile | null;
+  weapons: WeaponsFile;
+}
+export interface AuditOptions {
+  specs?: readonly number[]; // spec indexes (default all three)
+  sim?: Pick<SimConfig, "iterations" | "seed" | "fightSec"> | null; // null: analytical only
+}
+export interface AuditRow {
+  nodeId: number;
+  name: string;
+  maxRank: number;
+  description: string;
+  dps: number; // DPS lost when the talent is removed (owner + pet, analytical)
+  hps: number; // effective HPS lost (analytical)
+  mana: number; // net mana per second saved by the talent (drain without it - drain with it; mana talents)
+  simDps: number | null; // simulated DPS lost (paired seeds)
+  simDpsCi: number | null; // half width of the 95% CI of simDps
+  simHps: number | null; // simulated HPS lost (healing rotations only)
+  notModeled: string | null; // the talent's "not modeled" reason in the full spec, if any
+  keywords: string[];
+  zero: boolean; // |dps| and |hps| below ZERO_DELTA
+  suspicious: boolean; // zero, keywords, and no explaining note (EXPLAINED reasons)
+}
+export interface SpecAudit {
+  token: ClassToken;
+  specIndex: number;
+  spec: string;
+  rotation: string;
+  dps: number;
+  hps: number;
+  simDps: number | null;
+  simHps: number | null;
+  rows: AuditRow[];
+}
+
+function charInput(token: ClassToken, specIndex: number, weapons: WeaponsFile): CharInput {
+  const g = AUDIT_GEAR[token];
+  const ids: WeaponIds = { ...NO_WEAPON_IDS, ...g.weapons, ...(g.specWeapons?.[specIndex] ?? {}) };
+  return {
+    raceId: g.raceId,
+    weaponIds: ids,
+    bonus: EMPTY_BONUS,
+    buffIds: [...buffsFile.presets.raidBuffs, ...buffsFile.presets.raidDebuffs],
+    target: "boss",
+    custom: DEFAULT_CUSTOM,
+    weapons,
+    pet: defaultPet(token),
+    heal: DEFAULT_HEAL_SETTINGS,
+    selfHeal: false,
+  };
+}
+
+const keywordsOf = (text: string) => [
+  ...new Set((text.match(AUDIT_KEYWORDS) ?? []).map((k) => k.toLowerCase())),
+];
+
+/** Audits the specs of one class (pure: same data and options give the same rows). */
+export function auditClass(data: AuditData, opts: AuditOptions = {}): SpecAudit[] {
+  const { tree } = data;
+  const specs = opts.specs ?? [0, 1, 2];
+  const sim = opts.sim ? { ...DEFAULT_SIM_CONFIG, ...opts.sim, logLimit: 0 } : null;
+  return specs.map((specIndex) => {
+    const ids = tree.specNodeIds[specIndex] ?? [];
+    const full: Record<number, number> = {};
+    for (const id of ids) full[id] = tree.nodes.get(id)!.talent.maxRank;
+    const ch = charInput(tree.token, specIndex, data.weapons);
+    const calc = (ranks: Ranks): CalcInput => ({
+      tree,
+      ranks,
+      level: 60,
+      spells: data.spells,
+      pets: data.pets,
+    });
+    const evalAt = (ranks: Ranks) => {
+      const d = derive(calc(ranks), ch, null, { reference: false });
+      if (!d.ok || !d.damage) throw new Error(`audit: no damage for ${tree.token} spec ${specIndex}`);
+      return d;
+    };
+    const base = evalAt(full);
+    const baseDamage = base.damage!;
+    const baseHps = baseDamage.result.rotation.effectiveHps;
+    const baseInput = sim ? simInputFor(calc(full), ch, null) : null;
+    const baseSamples = sim && baseInput ? runDpsSamples(baseInput, sim) : null;
+    const healing = baseHps > 0;
+    const baseSimHps = sim && baseInput && healing ? runSim(baseInput, sim).hps.mean : null;
+    const mean = (a: ArrayLike<number>) => Array.from(a).reduce((s, x) => s + x, 0) / Math.max(1, a.length);
+    const rows = ids.map((nodeId): AuditRow => {
+      const t = tree.nodes.get(nodeId)!.talent;
+      const ranks: Record<number, number> = { ...full };
+      delete ranks[nodeId];
+      const d = evalAt(ranks);
+      const dps = baseDamage.totalDps - d.damage!.totalDps;
+      const hps = baseHps - d.damage!.result.rotation.effectiveHps;
+      const drain = (x: typeof d) => {
+        const m = x.damage!.result.rotation.mana;
+        return m ? m.spent - m.returned - m.regenCasting : 0;
+      };
+      const mana = drain(d) - drain(base);
+      let simDps: number | null = null;
+      let simDpsCi: number | null = null;
+      let simHps: number | null = null;
+      if (sim && baseSamples) {
+        const input = simInputFor(calc(ranks), ch, null)!;
+        const s = runDpsSamples(input, sim);
+        const diff = Array.from(baseSamples, (x, i) => x - s[i]!);
+        simDps = mean(diff);
+        const m = simDps;
+        const sd = Math.sqrt(diff.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, diff.length - 1));
+        simDpsCi = (1.96 * sd) / Math.sqrt(diff.length);
+        if (healing && baseSimHps !== null) simHps = baseSimHps - runSim(input, sim).hps.mean;
+      }
+      const description = t.ranks[t.maxRank - 1]?.description ?? "";
+      const keywords = keywordsOf(description);
+      const zero = Math.abs(dps) < ZERO_DELTA && Math.abs(hps) < ZERO_DELTA && Math.abs(mana) < 0.005;
+      const nm = base.notModeled.find((n) => n.nodeId === nodeId);
+      return {
+        nodeId,
+        name: t.name,
+        maxRank: t.maxRank,
+        description,
+        dps,
+        hps,
+        mana,
+        simDps,
+        simDpsCi,
+        simHps,
+        notModeled: nm ? `${nm.reason}: ${nm.detail}` : null,
+        keywords,
+        zero,
+        suspicious: zero && keywords.length > 0 && !(nm && EXPLAINED.has(nm.reason)),
+      };
+    });
+    return {
+      token: tree.token,
+      specIndex,
+      spec: tree.info.specs[specIndex]?.name ?? String(specIndex),
+      rotation: baseDamage.rotation.label,
+      dps: baseDamage.totalDps,
+      hps: baseHps,
+      simDps: baseSamples ? mean(baseSamples) : null,
+      simHps: baseSimHps,
+      rows,
+    };
+  });
+}
+
+const f1 = (n: number | null) => (n === null ? "" : (Math.abs(n) < 0.05 ? 0 : n).toFixed(1));
+const f2 = (n: number) => (Math.abs(n) < 0.005 ? 0 : n).toFixed(2);
+
+/** Markdown report: one table per spec, then the suspicious talents. */
+export function auditMarkdown(specs: readonly SpecAudit[]): string {
+  const out: string[] = [];
+  for (const s of specs) {
+    out.push(`### ${s.token} ${s.spec}`, "");
+    out.push(
+      `Rotation: ${s.rotation}. Full spec: ${f1(s.dps)} DPS, ${f1(s.hps)} HPS` +
+        (s.simDps !== null
+          ? `; simulated ${f1(s.simDps)} DPS${s.simHps !== null ? `, ${f1(s.simHps)} HPS` : ""}`
+          : "") +
+        ".",
+      "",
+    );
+    out.push(
+      "| Talent | ΔDPS | ΔHPS | Δ mana/s | Sim ΔDPS | Sim ΔHPS | Note | Flag |",
+      "|---|---|---|---|---|---|---|---|",
+    );
+    for (const r of s.rows)
+      out.push(
+        `| ${r.name} ${r.maxRank}/${r.maxRank} | ${f1(r.dps)} | ${f1(r.hps)} | ${f2(r.mana)} | ${
+          r.simDps === null ? "" : `${f1(r.simDps)} ± ${f1(r.simDpsCi)}`
+        } | ${f1(r.simHps)} | ${r.notModeled ?? ""} | ${r.suspicious ? `zero: ${r.keywords.join(", ")}` : ""} |`,
+      );
+    out.push("");
+  }
+  const sus = specs.flatMap((s) =>
+    s.rows.filter((r) => r.suspicious).map((r) => `${s.token} ${s.spec}: ${r.name}`),
+  );
+  out.push(`Suspicious zero-impact talents: ${sus.length}`, "", ...sus.map((x) => `- ${x}`), "");
+  return out.join("\n");
+}
diff --git a/src/audit/talents.audit.ts b/src/audit/talents.audit.ts
new file mode 100644
index 0000000..b1a1d7d
--- /dev/null
+++ b/src/audit/talents.audit.ts
@@ -0,0 +1,36 @@
+// Phase 9 talent audit runner: `npm run audit:talents -- --class shaman` (tools/audit/talents.mjs sets the env).
+// Not part of `npm test` (vite.config.ts includes *.audit.ts only when TALENT_AUDIT is set).
+import { writeFileSync } from "node:fs";
+import weaponsJson from "@data/weapons.json";
+import type { ClassSpellFile, ClassToken, PetFile, WeaponsFile } from "@/data/types";
+import { CLASS_TOKENS } from "@/data";
+import { spellFile } from "@/testkit/damage";
+import { petFile } from "@/testkit/pets";
+import { treeFor } from "@/testkit/talents";
+import { expect, test } from "vitest";
+import { auditClass, auditMarkdown, type SpecAudit } from "./talentAudit";
+
+const env = process.env;
+const classes = (env.AUDIT_CLASS ? env.AUDIT_CLASS.split(",") : CLASS_TOKENS) as ClassToken[];
+const specs = env.AUDIT_SPEC ? env.AUDIT_SPEC.split(",").map(Number) : undefined;
+const iterations = Number(env.AUDIT_SIM ?? 100);
+const seed = Number(env.AUDIT_SEED ?? 1);
+
+test(`talent audit: ${classes.join(", ")}`, () => {
+  const all: SpecAudit[] = [];
+  for (const token of classes) {
+    const data = {
+      tree: treeFor(token),
+      spells: spellFile(token) as ClassSpellFile,
+      pets: petFile(token) as PetFile | null,
+      weapons: weaponsJson as unknown as WeaponsFile,
+    };
+    all.push(
+      ...auditClass(data, { specs, sim: iterations > 0 ? { iterations, seed, fightSec: 180 } : null }),
+    );
+  }
+  const md = auditMarkdown(all);
+  if (env.AUDIT_OUT) writeFileSync(env.AUDIT_OUT, md);
+  if (env.AUDIT_JSON) writeFileSync(env.AUDIT_JSON, JSON.stringify(all, null, 1));
+  expect(all.length).toBeGreaterThan(0);
+}, 3_600_000);
diff --git a/src/state/charCode.test.ts b/src/state/charCode.test.ts
index 36b3d0b..914bffc 100644
--- a/src/state/charCode.test.ts
+++ b/src/state/charCode.test.ts
@@ -69,9 +69,18 @@ describe("character payload", () => {
       }),
     ).toBe(g);
   });
+  it("Phase 9: tag 10 holds the Prayer of Mending heals per cast (golden from the Python encoder: [10, 1, 2] = CgEC)", () => {
+    const c: CharacterCode = { ...DEFAULT_CHARACTER, mending: 2 };
+    const bytes = encodeCharacterBytes(c);
+    expect(bytes).toEqual([10, 1, 2]);
+    expect(bytesToBase64Url(Uint8Array.from(bytes))).toBe("CgEC");
+    expect(decodeCharacterBytes(Uint8Array.from(bytes))).toEqual(c);
+    expect(decodeCharacterBytes(Uint8Array.from([10, 1, 0]))).toBeNull(); // 1..9
+    expect(encodeCharacterBytes(DEFAULT_CHARACTER)).toEqual([]); // absent = all charges
+  });
   it("skips unknown tags, rejects bad ones", () => {
     const known = encodeCharacterBytes(WARRIOR_B);
-    const withUnknown = Uint8Array.from([...known, 10, 2, 1, 2]); // Phase 8: tag 9 is the heal record
+    const withUnknown = Uint8Array.from([...known, 11, 2, 1, 2]); // Phase 9: tag 10 is the Prayer of Mending record
     expect(decodeCharacterBytes(withUnknown)).toEqual(WARRIOR_B);
     expect(decodeCharacterBytes(Uint8Array.from([2, 1, 5]))).toBeNull(); // weapons need 4 varints
     expect(decodeCharacterBytes(Uint8Array.from([4, 1, 1, 1, 1, 2]))).toBeNull(); // tag order
diff --git a/src/state/charCode.ts b/src/state/charCode.ts
index 008126a..8b42339 100644
--- a/src/state/charCode.ts
+++ b/src/state/charCode.ts
@@ -94,6 +94,7 @@ export interface CharacterCode {
   sim?: SimCode; // Phase 5; absent = DEFAULT_SIM_CODE
   pet?: PetChoice; // Phase 6; absent = NO_PET (no pet, scaling on)
   heal?: HealCode; // Phase 8; absent = DEFAULT_HEAL_CODE
+  mending?: number; // Phase 9 (tag 10): Prayer of Mending heals per cast, 1..9; absent = all charges
 }
 
 export const TAG = {
@@ -106,7 +107,10 @@ export const TAG = {
   sim: 7,
   pet: 8,
   heal: 9, // Phase 8
+  mending: 10, // Phase 9: Prayer of Mending heals per cast (omitted: all charges)
 } as const;
+/** Phase 9: the most Prayer of Mending heals a link can ask for (the spell has 5 charges in 71139). */
+export const MENDING_MAX = 9;
 export const DEFAULT_SIM_CODE: SimCode = { fightSec: 180, iterations: 1000, seed: 1, unlimitedMana: true };
 /** Entry head bits above the kind (kind < 16). */
 const ENTRY_OFF = 16;
@@ -205,6 +209,7 @@ export function encodeCharacterBytes(c: CharacterCode): number[] {
   const h = c.heal;
   if (h && JSON.stringify(h) !== JSON.stringify(DEFAULT_HEAL_CODE))
     record(TAG.heal, [h.overhealPct, h.targets, h.selfHeal ? 1 : 0].flatMap(varint));
+  if (c.mending) record(TAG.mending, varint(c.mending));
   return out;
 }
 
@@ -351,6 +356,10 @@ export function decodeCharacterBytes(bytes: Uint8Array): CharacterCode | null {
         if (v.length !== 3 || v[2]! > 1) return null;
         c.heal = { overhealPct: v[0]!, targets: v[1]!, selfHeal: v[2] === 1 };
         break;
+      case TAG.mending:
+        if (v.length !== 1 || v[0]! < 1 || v[0]! > MENDING_MAX) return null;
+        c.mending = v[0]!;
+        break;
       default:
         break; // unknown tag from a newer version: ignore
     }
diff --git a/src/state/character.ts b/src/state/character.ts
index 4ebbffd..f614a77 100644
--- a/src/state/character.ts
+++ b/src/state/character.ts
@@ -6,6 +6,7 @@ import { EMPTY_BONUS, ammoFor, weaponsForSlot, type BonusStats } from "@/engine/
 import {
   BONUS_SCALE,
   DEFAULT_HEAL_CODE,
+  MENDING_MAX,
   type CharacterCode,
   type CustomTarget,
   type HealCode,
@@ -77,10 +78,10 @@ export interface CharacterState {
   custom: CustomTarget;
   weapons: WeaponsFile | null; // lazy weapons.json
   pet: PetChoice; // Phase 6: active pet, sacrificed demon, owner scaling (URL tag 8)
-  heal: { overhealPct: number; targets: number }; // Phase 8: Healing panel (URL tag 9)
+  heal: { overhealPct: number; targets: number; mendingHeals?: number }; // Phase 8: Healing panel (URL tag 9; Phase 9: tag 10)
   selfHeal: boolean; // Phase 8: leveling panel "self-heal between pulls" (URL tag 9)
   setRace(id: number): void;
-  setHeal(patch: Partial<HealCode>): void; // Phase 8
+  setHeal(patch: Partial<HealCode> & { mendingHeals?: number }): void; // Phase 8 (Phase 9: mendingHeals, 0 = all)
   setPet(patch: Partial<PetChoice>): void;
   /** Phase 6: the pet of a link, checked against pets/<class>.json (false if something was dropped). */
   applyPet(code: PetChoice | undefined, file: PetFile | null): boolean;
@@ -209,7 +210,12 @@ export function characterFromCode(
     : DEFAULT_CUSTOM;
   const h = clampHeal(code.heal ?? DEFAULT_HEAL_CODE);
   if (code.heal && JSON.stringify(h) !== JSON.stringify(code.heal)) ok = false;
-  const heal = { overhealPct: h.overhealPct, targets: h.targets };
+  const mending = code.mending ? Math.min(MENDING_MAX, Math.max(1, code.mending)) : 0;
+  const heal = {
+    overhealPct: h.overhealPct,
+    targets: h.targets,
+    ...(mending ? { mendingHeals: mending } : {}),
+  };
   return {
     value: {
       raceId,
@@ -241,7 +247,14 @@ export const useCharacter = create<CharacterState>()((set, get) => ({
   },
   setHeal(patch) {
     const h = clampHeal({ ...get().heal, selfHeal: get().selfHeal, ...patch });
-    set({ heal: { overhealPct: h.overhealPct, targets: h.targets }, selfHeal: h.selfHeal });
+    const m = Math.min(
+      MENDING_MAX,
+      Math.max(0, Math.round(patch.mendingHeals ?? get().heal.mendingHeals ?? 0)),
+    );
+    set({
+      heal: { overhealPct: h.overhealPct, targets: h.targets, ...(m ? { mendingHeals: m } : {}) },
+      selfHeal: h.selfHeal,
+    });
   },
   setPet(patch) {
     set({ pet: { ...get().pet, ...patch } });
@@ -320,8 +333,9 @@ export const useCharacter = create<CharacterState>()((set, get) => ({
       ...(s.heal.overhealPct !== DEFAULT_HEAL_CODE.overhealPct ||
       s.heal.targets !== DEFAULT_HEAL_CODE.targets ||
       s.selfHeal !== DEFAULT_HEAL_CODE.selfHeal
-        ? { heal: { ...s.heal, selfHeal: s.selfHeal } }
+        ? { heal: { overhealPct: s.heal.overhealPct, targets: s.heal.targets, selfHeal: s.selfHeal } }
         : {}),
+      ...(s.heal.mendingHeals ? { mending: s.heal.mendingHeals } : {}),
     };
   },
 }));
diff --git a/src/state/derived.ts b/src/state/derived.ts
index c4d6b62..16d4d9d 100644
--- a/src/state/derived.ts
+++ b/src/state/derived.ts
@@ -7,7 +7,7 @@ import {
   rotationsFile,
   targetsFile,
 } from "@/data";
-import type { ClassSpellFile, MagicSchool, PetFile, SpecRotation, TargetPresetId } from "@/data/types";
+import type { ClassSpellFile, MagicSchool, PetFile, SpecRotation, Spell, TargetPresetId } from "@/data/types";
 import { DEFAULT_HEAL_SETTINGS, evaluateAbility, type AbilityResult } from "@/engine/abilities";
 import { levelingEstimate, type LevelingResult } from "@/engine/leveling";
 import { PET_TALENT_IDS, evaluatePet, resolvePet, type PetDamage, type ResolvedPet } from "@/engine/pets";
@@ -18,6 +18,8 @@ import {
   evaluateDamage,
   pickRotation,
   prepareDamage,
+  SCRIPTED_NO_EFFECT,
+  talentRelevance,
   type DamageResult,
 } from "@/engine/rotation";
 import type { SimInput } from "@/engine/sim/types";
@@ -31,6 +33,7 @@ import {
   type CharacterStats,
   type EquippedWeapons,
   type NotModeled,
+  type RankedTalent,
   type TalentMapping,
   type TargetInput,
   type TargetView,
@@ -252,7 +255,8 @@ export function derive(
   if (prepared && opts.reference !== false) {
     const solo = rotation.role === "healer";
     const base = rotationsFile.rotations.find((r) => r.class === tree.token && r.spec === rotation.spec);
-    const levelRot = solo ? { ...rotation, entries: base?.solo ?? [] } : rotation;
+    // Phase 9: the solo entries are a damage rotation (Holy Shock and Penance deal damage there)
+    const levelRot = solo ? { ...rotation, role: "dps" as const, entries: base?.solo ?? [] } : rotation;
     const sameView = at("same");
     const lr = evaluateDamage({
       level: calc.level,
@@ -323,7 +327,7 @@ export function derive(
     view,
     reference,
     mapping: a.mapping,
-    notModeled: notModeled(a.mapping, tree, damage),
+    notModeled: notModeled(a.mapping, tree, damage, talents),
     damage,
     weaponsLoading: ch.weapons === null,
     leveling,
@@ -356,17 +360,54 @@ export function simInputFor(calc: CalcInput, ch: CharInput, custom: SpecRotation
   }
 }
 
-/** Talents the damage engine now models are dropped from the "not modeled" list. */
-function notModeled(mapping: TalentMapping, tree: ClassTree, damage: DamageView | null): NotModeled[] {
+/**
+ * Talents the damage engine now models are dropped from the "not modeled" list. Phase 9: burst talents of the rotation
+ * are "simulation only", and invested talents without a DPS/HPS effect say why (talentRelevance).
+ */
+function notModeled(
+  mapping: TalentMapping,
+  tree: ClassTree,
+  damage: DamageView | null,
+  talents: readonly RankedTalent[],
+): NotModeled[] {
   if (!damage) return mapping.notModeled;
   const used = new Set(damage.result.abilities.filter((x) => x.available).map((x) => x.key));
   for (const s of damage.rotation.selfBuffs) used.add(s);
-  return mapping.notModeled.filter((n) => {
+  const burst = new Set(damage.rotation.entries.filter((e) => e.kind === "burst").map((e) => e.ability));
+  const out: NotModeled[] = [];
+  for (const n of mapping.notModeled) {
     const t = tree.nodes.get(n.nodeId)?.talent;
-    if (!t) return true;
-    if (n.reason === "special" && SPECIAL_HANDLERS.has(t.spellId)) return false;
-    if (PET_TALENT_IDS.has(t.spellId)) return false; // Phase 6: modeled with the pet choice (Pet panel)
-    if (n.reason === "ability" && used.has(t.name)) return false;
-    return true;
-  });
+    if (!t) {
+      out.push(n);
+      continue;
+    }
+    if (n.reason === "special" && SPECIAL_HANDLERS.has(t.spellId)) continue;
+    if (n.reason === "special" && SCRIPTED_NO_EFFECT[t.spellId]) continue; // Phase 9: reported by talentRelevance
+    if (PET_TALENT_IDS.has(t.spellId)) continue; // Phase 6: modeled with the pet choice (Pet panel)
+    if (n.reason === "ability" && SPECIAL_HANDLERS.has(t.spellId)) continue; // Phase 9: Water Shield's handler
+    if (n.reason === "ability" && used.has(t.name)) {
+      if (burst.has(t.name))
+        out.push({ ...n, reason: "simOnly", detail: "burst cooldown: counted in the simulation only (L28)" });
+      continue;
+    }
+    out.push(n);
+  }
+  const ctx = damage.result.ctx;
+  const linked = (sp: Spell) =>
+    [...(sp.links ?? []), ...(sp.enchant?.spells.map((x) => x.spell) ?? [])].flatMap((id) => {
+      const x = ctx.book.spells.get(id);
+      return x ? [x] : [];
+    });
+  // the spells the rotation casts, incl. the spells of its self-buffs and imbues (Windfury's attack, Rockbiter's aura)
+  const cast = [
+    ...damage.result.abilities.flatMap((a) => (a.available ? [a.spell] : [])),
+    ...damage.result.rotation.casts.map((c) => c.ability.spell),
+    ...ctx.selfBuffs.flatMap((sp) => [sp, ...linked(sp)]),
+  ];
+  for (const { talent: t, rank } of talents) {
+    if (out.some((n) => n.nodeId === t.nodeId) || SPECIAL_HANDLERS.has(t.spellId)) continue;
+    const r = talentRelevance(t, ctx.book, cast);
+    if (r) out.push({ nodeId: t.nodeId, name: t.name, rank, reason: r.kind, detail: r.detail });
+  }
+  return out;
 }
diff --git a/src/state/pets.test.ts b/src/state/pets.test.ts
index 35d9733..71486f5 100644
--- a/src/state/pets.test.ts
+++ b/src/state/pets.test.ts
@@ -43,7 +43,7 @@ describe("URL tag 8 (pet)", () => {
     expect(encodeBuild(build("hunter", { ...DEFAULT_CHARACTER, pet: NO_PET }))).toBe("#v1.hunter.60.0");
     expect(decodeCharacterBytes(Uint8Array.from([8, 3, 2, 0, 2]))).toBeNull(); // flag > 1
     expect(decodeCharacterBytes(Uint8Array.from([8, 2, 2, 0]))).toBeNull(); // 3 varints
-    expect(decodeCharacterBytes(Uint8Array.from([8, 3, 2, 0, 0, 10, 1, 0]))?.pet).toEqual({
+    expect(decodeCharacterBytes(Uint8Array.from([8, 3, 2, 0, 0, 11, 1, 0]))?.pet).toEqual({
       family: 2,
       sacrifice: 0,
       scaling: true,
diff --git a/src/ui/results/HealingPanel.tsx b/src/ui/results/HealingPanel.tsx
index 8749401..be16bf9 100644
--- a/src/ui/results/HealingPanel.tsx
+++ b/src/ui/results/HealingPanel.tsx
@@ -11,7 +11,13 @@ import styles from "./DamagePanel.module.css";
 
 type Ok = Extract<Derived, { ok: true }>;
 
-function Settings() {
+/** Phase 9: charges of the rotation's Prayer of Mending (0 without it): its effect 1. */
+function mendingCharges(d: Ok): number {
+  const a = d.damage?.result.abilities.find((x) => x.available && x.key === "Prayer of Mending");
+  return a && a.available ? (a.spell.effects.find((e) => e.index === 1)?.base ?? 0) : 0;
+}
+
+function Settings({ mending }: { mending: number }) {
   const heal = useCharacter((s) => s.heal);
   const setHeal = useCharacter((s) => s.setHeal);
   const [lo, hi] = HEAL_LIMITS.overhealPct;
@@ -45,6 +51,26 @@ function Settings() {
           </option>
         ))}
       </select>
+      {mending > 0 && (
+        <>
+          <label htmlFor="heal-mending" className={styles.line}>
+            Prayer of Mending heals
+          </label>
+          <select
+            id="heal-mending"
+            data-testid="heal-mending"
+            value={heal.mendingHeals ?? 0}
+            onChange={(e) => setHeal({ mendingHeals: Number(e.target.value) })}
+          >
+            <option value={0}>All {mending}</option>
+            {Array.from({ length: mending - 1 }, (_, i) => i + 1).map((n) => (
+              <option key={n} value={n}>
+                {n}
+              </option>
+            ))}
+          </select>
+        </>
+      )}
     </div>
   );
 }
@@ -103,7 +129,7 @@ export function HealingPanel() {
           {fmtDec1(r.hps)} before {overheal}% overheal · analytical average
         </span>
       </div>
-      <Settings />
+      <Settings mending={mendingCharges(d)} />
       <p className={styles.line} data-testid="heal-mana">
         {r.mana ? manaText(r.mana, "HPS") : "No mana cost"}
         {r.mana && r.mana.hpm > 0 ? ` · ${fmtDec2(r.mana.hpm)} healing per mana` : ""}
diff --git a/src/ui/stats/NotModeledNote.tsx b/src/ui/stats/NotModeledNote.tsx
index ce0ca84..762cc7b 100644
--- a/src/ui/stats/NotModeledNote.tsx
+++ b/src/ui/stats/NotModeledNote.tsx
@@ -9,6 +9,9 @@ const SECTIONS: { reason: NotModeledReason; title: string }[] = [
   { reason: "special", title: "Special effects not modeled yet" },
   { reason: "ability", title: "Abilities and cooldowns outside the default rotation (Phase 5)" },
   { reason: "unsupported", title: "Not supported yet" },
+  { reason: "simOnly", title: "Simulation only (burst cooldowns)" },
+  { reason: "manaOnly", title: "Mana only (sustainable DPS/HPS, time to out of mana)" },
+  { reason: "noEffect", title: "No DPS or HPS effect" },
 ];
 
 export function NotModeledNote({ d, race }: { d: Extract<Derived, { ok: true }>; race: string }) {
@@ -19,7 +22,7 @@ export function NotModeledNote({ d, race }: { d: Extract<Derived, { ok: true }>;
   if (n === 0 && racials.length === 0) return null;
   return (
     <details className={styles.details} data-testid="not-modeled">
-      <summary>Talents not modeled yet ({n})</summary>
+      <summary>Talents not modeled or without DPS effect ({n})</summary>
       {SECTIONS.map(({ reason, title }) => {
         const list = notes.filter((x) => x.reason === reason);
         if (list.length === 0) return null;
diff --git a/src/ui/talents/TalentTooltip.tsx b/src/ui/talents/TalentTooltip.tsx
index e247c5e..7157e91 100644
--- a/src/ui/talents/TalentTooltip.tsx
+++ b/src/ui/talents/TalentTooltip.tsx
@@ -1,5 +1,6 @@
 import { useLayoutEffect, useMemo, useRef, useState } from "react";
 import { createPortal } from "react-dom";
+import type { NotModeled } from "@/engine/stats";
 import type { Impact } from "@/state/insight";
 import { pointsContext, useCalc } from "@/state/store";
 import { fmtDec1, fmtDec2, fmtInt, fmtSigned } from "@/ui/stats/format";
@@ -52,6 +53,22 @@ function ImpactLine({ label, x, testId }: { label: string; x: Impact; testId: st
   );
 }
 
+/** Phase 9: why a talent shows no DPS (no silent 0). */
+function notModeledText(n: NotModeled): string {
+  switch (n.reason) {
+    case "noEffect":
+      return `No DPS or HPS effect: ${n.detail}.`;
+    case "manaOnly":
+      return "Mana only: changes sustainable DPS/HPS and time to out of mana.";
+    case "simOnly":
+      return "Burst cooldown: counted in the simulation only.";
+    case "inactive":
+      return `Inactive: ${n.detail}.`;
+    default:
+      return "Not modeled: its DPS is not counted.";
+  }
+}
+
 export function TalentTooltip() {
   const nodeId = useTooltip((s) => s.nodeId);
   const anchor = useTooltip((s) => s.anchor);
@@ -66,7 +83,7 @@ export function TalentTooltip() {
     () => (inp && nodeId !== null ? insightCache.impact(inp, nodeId) : null),
     [inp, nodeId],
   );
-  const notModeled = d.ok && nodeId !== null && d.notModeled.some((n) => n.nodeId === nodeId);
+  const notModeled = d.ok && nodeId !== null ? (d.notModeled.find((n) => n.nodeId === nodeId) ?? null) : null;
   const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
 
   const model = useMemo(() => {
@@ -130,7 +147,11 @@ export function TalentTooltip() {
         <div className={styles.impact} data-testid="talent-impact">
           {impact.next && <ImpactLine label="Next point" x={impact.next} testId="impact-next" />}
           {impact.prev && <ImpactLine label="Last point" x={impact.prev} testId="impact-prev" />}
-          {notModeled && <div className={styles.grey}>Not modeled: its DPS is not counted.</div>}
+          {notModeled && (
+            <div className={styles.grey} data-testid="impact-note">
+              {notModeledText(notModeled)}
+            </div>
+          )}
         </div>
       )}
       {model.learnHint && <div className={styles.green}>Click to learn</div>}
diff --git a/tools/audit/talents.mjs b/tools/audit/talents.mjs
new file mode 100644
index 0000000..afc0901
--- /dev/null
+++ b/tools/audit/talents.mjs
@@ -0,0 +1,33 @@
+#!/usr/bin/env node
+// Talent audit (Phase 9): prints, per talent of a fully talented spec, the analytical DPS/HPS lost without it and the
+// simulated DPS lost (paired seeds). Usage:
+//   npm run audit:talents -- [--class shaman[,mage]] [--spec 0,1] [--sim 100] [--seed 1] [--out report.md] [--json rows.json]
+// --sim 0 skips the simulator. The report is printed and, with --out, also written to a file.
+import { spawnSync } from "node:child_process";
+import { mkdtempSync, readFileSync, rmSync } from "node:fs";
+import { tmpdir } from "node:os";
+import { join } from "node:path";
+import { fileURLToPath } from "node:url";
+
+const args = process.argv.slice(2);
+const opt = (name) => {
+  const i = args.indexOf(`--${name}`);
+  return i >= 0 ? args[i + 1] : undefined;
+};
+const dir = mkdtempSync(join(tmpdir(), "talent-audit-"));
+const report = opt("out") ?? join(dir, "audit.md");
+const env = { ...process.env, TALENT_AUDIT: "1", AUDIT_OUT: report };
+if (opt("class")) env.AUDIT_CLASS = opt("class");
+if (opt("spec")) env.AUDIT_SPEC = opt("spec");
+if (opt("sim")) env.AUDIT_SIM = opt("sim");
+if (opt("seed")) env.AUDIT_SEED = opt("seed");
+if (opt("json")) env.AUDIT_JSON = opt("json");
+const root = fileURLToPath(new URL("../..", import.meta.url));
+const vitest = join(root, "node_modules", "vitest", "vitest.mjs");
+const r = spawnSync(process.execPath, [vitest, "run", "--reporter=dot"], { cwd: root, env, stdio: ["ignore", "ignore", "inherit"] });
+if (r.status !== 0) {
+  console.error("talent audit failed (run with TALENT_AUDIT=1 npx vitest run to see the test output)");
+  process.exit(r.status ?? 1);
+}
+process.stdout.write(readFileSync(report, "utf8"));
+if (!opt("out")) rmSync(dir, { recursive: true, force: true });
diff --git a/vite.config.ts b/vite.config.ts
index 54f8d81..8cf9cde 100644
--- a/vite.config.ts
+++ b/vite.config.ts
@@ -18,7 +18,8 @@ export default defineConfig({
   },
   build: { target: "es2022", sourcemap: false, chunkSizeWarningLimit: 1100 },
   test: {
-    include: ["src/**/*.test.ts"],
+    // Phase 9: the talent audit (src/**/*.audit.ts) runs only through `npm run audit:talents`.
+    include: process.env.TALENT_AUDIT ? ["src/**/*.audit.ts"] : ["src/**/*.test.ts"],
     environment: "node",
   },
 });
~~~~

### 12.4 Diff D: Default rotations and e2e

~~~~diff
diff --git a/data/manual/rotations.json b/data/manual/rotations.json
index 6d375db..8c06a5e 100644
--- a/data/manual/rotations.json
+++ b/data/manual/rotations.json
@@ -30,14 +30,19 @@
       "entries": [{ "ability": "Heroic Strike", "kind": "nextSwing" }],
       "notes": ["Tank spec: basic damage only. Shield Slam and Revenge need a shield and block/dodge procs (Q46)."] },
 
-    { "id": "paladin-holy", "class": "paladin", "spec": 0, "label": "Holy healing: Holy Light", "role": "healer", "tier": 2,
+    { "id": "paladin-holy", "class": "paladin", "spec": 0, "label": "Holy healing: Light's Vigil, Holy Shock, Holy Light", "role": "healer", "tier": 2,
       "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Holy Light"],
       "entries": [
         { "ability": "Divine Favor", "kind": "burst" },
+        { "ability": "Light's Vigil", "kind": "cooldown" },
+        { "ability": "Holy Shock", "kind": "cooldown" },
         { "ability": "Holy Light", "kind": "filler" }
       ],
-      "solo": [{ "ability": "Holy Strike", "kind": "cooldown" }],
-      "notes": ["Healing rotation: Holy Light as the filler (Flash of Light heals more per mana: try it in the rotation editor). Holy Shock and Light's Vigil are server-scripted heals: not modeled (L37)."] },
+      "solo": [
+        { "ability": "Holy Shock", "kind": "cooldown" },
+        { "ability": "Holy Strike", "kind": "cooldown" }
+      ],
+      "notes": ["Healing rotation: Light's Vigil and Holy Shock on cooldown, Holy Light as the filler (Flash of Light heals more per mana: try it in the rotation editor). Light's Vigil's party heal is counted at its cast (in game it lands with the next Holy Shock, whose cooldown it resets; the reset is not modeled). Lay on Hands (once per fight) can be added as a burst entry (simulation only)."] },
     { "id": "paladin-protection", "class": "paladin", "spec": 1, "label": "Basic: Holy Strike", "role": "tank", "tier": 3,
       "selfBuffs": [], "melee": true, "autoShot": false, "selfHeal": ["Holy Light"],
       "entries": [{ "ability": "Holy Strike", "kind": "cooldown" }],
@@ -47,9 +52,10 @@
       "entries": [
         { "ability": "Hammer of Wrath", "kind": "cooldown" },
         { "ability": "Holy Strike", "kind": "cooldown" },
-        { "ability": "Judgement", "kind": "cooldown" }
+        { "ability": "Judgement", "kind": "cooldown" },
+        { "ability": "Holy Shock", "kind": "cooldown" }
       ],
-      "notes": ["Hammer of Wrath is an execute-phase (simulation only) entry; it needs no ranged weapon (Q66). Seal of Righteousness, Consecration and Exorcism (Undead/Demon only) are not modeled."] },
+      "notes": ["Hammer of Wrath is an execute-phase (simulation only) entry; it needs no ranged weapon (Q66). Holy Shock (Holy talent) deals damage in a damage rotation. Seal of Righteousness and Exorcism (Undead/Demon only) are not in the rotation."] },
 
     { "id": "hunter-beast-mastery", "class": "hunter", "spec": 0, "label": "Ranged: Aimed, Multi, Arcane Shot, Serpent Sting", "role": "dps", "tier": 2,
       "selfBuffs": ["Aspect of the Hawk", "Hunter's Mark"], "melee": false, "autoShot": true,
@@ -115,23 +121,26 @@
       ],
       "notes": ["Opener (Ambush, Premeditation) and Death Mark are not modeled."] },
 
-    { "id": "priest-discipline", "class": "priest", "spec": 0, "label": "Discipline healing: Power Word: Shield, Flash Heal", "role": "healer", "tier": 2,
+    { "id": "priest-discipline", "class": "priest", "spec": 0, "label": "Discipline healing: Power Word: Shield, Penance, Flash Heal", "role": "healer", "tier": 2,
       "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Greater Heal", "Heal", "Lesser Heal"],
       "entries": [
         { "ability": "Inner Focus", "kind": "burst" },
         { "ability": "Power Word: Shield", "kind": "maintain", "everySec": 5 },
+        { "ability": "Penance", "kind": "cooldown" },
         { "ability": "Flash Heal", "kind": "filler" }
       ],
       "solo": [
         { "ability": "Shadow Word: Pain", "kind": "dot" },
         { "ability": "Mind Blast", "kind": "cooldown" },
+        { "ability": "Penance", "kind": "cooldown" },
         { "ability": "Smite", "kind": "filler" }
       ],
-      "notes": ["Healing rotation: Power Word: Shield on a new target every 5 s (Weakened Soul allows one per target every 15 s, three injured targets), Flash Heal as the filler. Penance and Prayer of Mending are server-scripted heals: not modeled (L37)."] },
-    { "id": "priest-holy", "class": "priest", "spec": 1, "label": "Holy healing: Renew, Greater Heal", "role": "healer", "tier": 2,
+      "notes": ["Healing rotation: Power Word: Shield on a new target every 5 s (Weakened Soul allows one per target every 15 s, three injured targets), Penance on cooldown (three heals over its 2 s channel), Flash Heal as the filler. Prayer of Mending (Holy talent) can be added in the rotation editor."] },
+    { "id": "priest-holy", "class": "priest", "spec": 1, "label": "Holy healing: Prayer of Mending, Renew, Greater Heal", "role": "healer", "tier": 2,
       "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Greater Heal", "Heal", "Lesser Heal"],
       "entries": [
         { "ability": "Inner Focus", "kind": "burst" },
+        { "ability": "Prayer of Mending", "kind": "cooldown" },
         { "ability": "Renew", "kind": "maintain", "everySec": 5 },
         { "ability": "Greater Heal", "kind": "filler" }
       ],
@@ -141,7 +150,7 @@
         { "ability": "Mind Blast", "kind": "cooldown" },
         { "ability": "Smite", "kind": "filler" }
       ],
-      "notes": ["Healing rotation: Renew on a new target every 5 s (three injured targets), Greater Heal as the filler. Prayer of Healing and Flash Heal can be added in the rotation editor."] },
+      "notes": ["Healing rotation: Prayer of Mending on cooldown (its heals per cast are set in the Healing panel), Renew on a new target every 5 s (three injured targets), Greater Heal as the filler. Prayer of Healing and Flash Heal can be added in the rotation editor."] },
     { "id": "priest-shadow", "class": "priest", "spec": 2, "label": "Shadow: SW:P, Devouring Plague, Mind Blast, Mind Flay", "role": "dps", "tier": 1,
       "selfBuffs": ["Shadowform"], "melee": false, "autoShot": false, "selfHeal": ["Greater Heal", "Heal", "Lesser Heal"],
       "entries": [
@@ -153,21 +162,25 @@
       ],
       "notes": ["Power Infusion (Discipline talent) is a simulation-only cooldown, cast on yourself (Q67). Shadow Word: Death and Vampiric Embrace are not in the rotation."] },
 
-    { "id": "shaman-elemental", "class": "shaman", "spec": 0, "label": "Elemental: Flame Shock, Chain Lightning, Lightning Bolt", "role": "dps", "tier": 1,
+    { "id": "shaman-elemental", "class": "shaman", "spec": 0, "label": "Elemental: Flame Shock, Chain Lightning, Earth Shock, Lightning Bolt", "role": "dps", "tier": 1,
       "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Healing Wave"],
       "entries": [
+        { "ability": "Lightning Mastery", "kind": "burst" },
         { "ability": "Flame Shock", "kind": "dot" },
         { "ability": "Chain Lightning", "kind": "cooldown" },
+        { "ability": "Earth Shock", "kind": "cooldown" },
         { "ability": "Lightning Bolt", "kind": "filler" }
       ],
-      "notes": ["Single target. Clearcasting (Elemental Focus) only affects mana."] },
-    { "id": "shaman-enhancement", "class": "shaman", "spec": 1, "label": "Enhancement: Windfury Weapon, Stormstrike, Flame Shock", "role": "dps", "tier": 2,
+      "notes": ["Single target. Earth Shock shares the 6 s Shock cooldown with Flame Shock (Reverberation shortens it). Lightning Mastery is a burst cooldown (simulation only). Clearcasting (Elemental Focus) only affects mana. Talent audit: docs/audits/shaman-talents.md."] },
+    { "id": "shaman-enhancement", "class": "shaman", "spec": 1, "label": "Enhancement: Windfury Weapon, Stormstrike, Flame Shock, Earth Shock", "role": "dps", "tier": 2,
       "selfBuffs": ["Windfury Weapon"], "melee": true, "autoShot": false, "selfHeal": ["Healing Wave"],
       "entries": [
+        { "ability": "Rage of the Farseer", "kind": "burst" },
         { "ability": "Stormstrike", "kind": "cooldown" },
-        { "ability": "Flame Shock", "kind": "dot" }
+        { "ability": "Flame Shock", "kind": "dot" },
+        { "ability": "Earth Shock", "kind": "cooldown" }
       ],
-      "notes": ["Maelstrom Weapon and the Stormstrike debuff are not modeled."] },
+      "notes": ["Windfury Weapon is applied before the fight; add Rockbiter, Flametongue or Frostbrand Weapon in the rotation editor to use that imbue instead. Maelstrom Weapon: a free instant Lightning Bolt every 5 stacks (expected value). Stormstrike's debuff boosts the next Lightning Bolt, Chain Lightning or Earth Shock. Rage of the Farseer is a burst cooldown (simulation only). Talent audit: docs/audits/shaman-talents.md."] },
     { "id": "shaman-restoration", "class": "shaman", "spec": 2, "label": "Restoration healing: Riptide, Healing Wave", "role": "healer", "tier": 2,
       "selfBuffs": [], "melee": false, "autoShot": false, "selfHeal": ["Healing Wave"],
       "entries": [
@@ -179,7 +192,7 @@
         { "ability": "Flame Shock", "kind": "dot" },
         { "ability": "Lightning Bolt", "kind": "filler" }
       ],
-      "notes": ["Healing rotation: Riptide kept on one target, Healing Wave as the filler; Chain Heal reaches the injured targets set in the Healing panel. Riptide's direct heal and Earth Shield are server-scripted: not modeled (L37)."] },
+      "notes": ["Healing rotation: Riptide kept on one target, Healing Wave as the filler; Chain Heal reaches the injured targets set in the Healing panel. Riptide's direct part (DUMMY, base 0) and Earth Shield (level-scaled formula) are not modeled (L42)."] },
 
     { "id": "mage-arcane", "class": "mage", "spec": 0, "label": "Arcane: Arcane Wrath, Arcane Missiles", "role": "dps", "tier": 2,
       "selfBuffs": [], "melee": false, "autoShot": false,
diff --git a/e2e/shaman.spec.ts b/e2e/shaman.spec.ts
new file mode 100644
index 0000000..e074796
--- /dev/null
+++ b/e2e/shaman.spec.ts
@@ -0,0 +1,57 @@
+import { expect, test, type Page } from "@playwright/test";
+import { blockRemoteImages, node, watchErrors } from "./helpers";
+
+// Phase 9: Enhancement 36/0/0 (Elemental Weapons 3/3, Maelstrom Weapon 5/5, Stormstrike, Rage of the Farseer ...),
+// Orc, Arcanite Reaper (encoded with encodeBuild).
+const ENH = "#v2.shaman.60.0.oZIzDQoJCh0RCwsVEw0.AgXwYwAAAA";
+// Holy priest 48 points with Prayer of Mending (tier 7)
+const HOLY_POM = "#v1.priest.60.0.2dczCw0JCgkKCwoLCwkNDQ0LCw";
+
+test.beforeEach(async ({ page }) => {
+  await blockRemoteImages(page);
+});
+const num = async (page: Page, id: string) => Number(await page.getByTestId(id).textContent());
+
+test("Enhancement: the audited talents add DPS; burst, mana-only and defensive talents say why they show none", async ({
+  page,
+}) => {
+  const w = watchErrors(page);
+  await page.goto(`./${ENH}`);
+  await expect(page.getByTestId("dps-total")).toBeVisible();
+  const tip = page.locator("#talent-tooltip");
+  for (const name of ["Elemental Weapons", "Maelstrom Weapon", "Thundering Strikes"]) {
+    await node(page, name).hover();
+    await expect(tip.getByTestId("impact-prev")).toContainText(/Last point: −\d+\.\d DPS/);
+    await expect(tip.getByTestId("impact-prev")).not.toContainText("−0.0 DPS");
+  }
+  await node(page, "Rage of the Farseer").hover();
+  await expect(tip.getByTestId("impact-note")).toHaveText("Burst cooldown: counted in the simulation only.");
+  await node(page, "Shamanistic Focus").hover();
+  await expect(tip.getByTestId("impact-note")).toContainText("Mana only");
+  await node(page, "Anticipation").hover(); // not invested: no note, a defensive talent
+  await expect(page.getByTestId("dps-breakdown")).toContainText("Windfury Weapon");
+  await expect(page.getByTestId("dps-breakdown")).toContainText("Maelstrom Weapon");
+  await page.getByTestId("not-modeled").locator("summary").click();
+  await expect(page.getByTestId("not-modeled")).toContainText("Improved Lightning Shield");
+  await expect(page.getByTestId("not-modeled")).toContainText(
+    "affects Lightning Shield, not in the rotation",
+  );
+  w.check();
+});
+
+test("Holy priest: Prayer of Mending heals per cast are a Healing panel setting in the link", async ({
+  page,
+}) => {
+  const w = watchErrors(page);
+  await page.goto(`./${HOLY_POM}`);
+  await expect(page.getByTestId("healing-panel")).toBeVisible();
+  await expect(page.getByTestId("hps-row-prayer-of-mending")).toBeVisible();
+  const hps = await num(page, "hps-total");
+  await page.getByTestId("heal-mending").selectOption("2");
+  await expect.poll(() => new URL(page.url()).hash).toBe(`${HOLY_POM.replace("#v1", "#v2")}.CgEC`);
+  await expect.poll(() => num(page, "hps-total")).toBeLessThan(hps);
+  await page.goto("about:blank");
+  await page.goto(`./${HOLY_POM.replace("#v1", "#v2")}.CgEC`);
+  await expect(page.getByTestId("heal-mending")).toHaveValue("2");
+  w.check();
+});
~~~~

### 12.5 Diff E: Documentation (PLAN, KNOWN_LIMITS, CALC_MODEL, ARCHITECTURE, OPEN_QUESTIONS, README, CLAUDE.md, docs/audits/shaman-talents.md)

~~~~diff
diff --git a/CLAUDE.md b/CLAUDE.md
index 03da7a2..a650bae 100644
--- a/CLAUDE.md
+++ b/CLAUDE.md
@@ -24,6 +24,7 @@ calculator + DPS calculator. It is a static web app (Vite + React + TS web app;
 - Research dumps: `python3 tools/research/extract_research.py data/raw/<build> docs/research`
 
 - Launch assets: `node tools/assets/make_icons.mjs` (favicon PNGs from `public/favicon.svg`), `node tools/assets/make_og.mjs` (`public/og.png` from `vite preview` on :4173).
+- Talent audit: `npm run audit:talents -- [--class shaman] [--spec 1] [--sim 200] [--out report.md]` (Phase 9; not part of `npm test`)
 - Web app: `npm ci`, `npm run dev`, `npm test`, `npm run lint`, `npm run typecheck`, `npm run e2e`, `npm run build`
   (`npm run e2e:install` once for Playwright browsers; run e2e with `--trace off`)
 
@@ -33,7 +34,7 @@ calculator + DPS calculator. It is a static web app (Vite + React + TS web app;
 - `data/raw/` is git-ignored.
 - Data build for the app is set in `vite.config.ts` (`DATA_BUILD`) and `tsconfig.app.json` paths.
 - Talent rules live in `src/engine/talents` (pure). The UI never re-implements a rule.
-- Damage rules live in `src/engine/{combat,abilities,rotation}` and `src/engine/talents/special` (27 hand-written talent handlers keyed by talent spell id). Class spells come from `data/generated/<build>/spells/<class>.json` (lazy, pipeline v4). Default rotations: `data/manual/rotations.json`; the editor's rotation and sim settings are URL tags 6/7 of the v2 payload (`ENTRY_KINDS`, `PROC_AURAS`, `CONDITION_TYPES` are append-only). The simulator (`src/engine/sim`) never computes damage: it samples `AbilityResult.parts` and `WhiteResult` from the Phase 4 evaluator; seeded RNG only (`iterationSeed`). Spell values are Forever data, never Classic: golden tests in `src/engine/rotation/golden.test.ts`. Heals are heal/absorb parts of the same `AbilityResult` (`src/engine/abilities/heal.ts`); the simulator samples them; overheal and injured targets are URL tag 9.
+- Damage rules live in `src/engine/{combat,abilities,rotation}` and `src/engine/talents/special` (30 hand-written talent handlers keyed by talent spell id). Class spells come from `data/generated/<build>/spells/<class>.json` (lazy, pipeline v5: `Spell.links` names the spells a scripted ability casts, `src/engine/abilities/scripted.ts`; shaman imbues `imbues.ts`). Default rotations: `data/manual/rotations.json`; the editor's rotation and sim settings are URL tags 6/7 of the v2 payload (`ENTRY_KINDS`, `PROC_AURAS`, `CONDITION_TYPES` are append-only). The simulator (`src/engine/sim`) never computes damage: it samples `AbilityResult.parts` and `WhiteResult` from the Phase 4 evaluator; seeded RNG only (`iterationSeed`). Spell values are Forever data, never Classic: golden tests in `src/engine/rotation/golden.test.ts`. Heals are heal/absorb parts of the same `AbilityResult` (`src/engine/abilities/heal.ts`); the simulator samples them; overheal and injured targets are URL tag 9, Prayer of Mending heals per cast tag 10. A talent without DPS effect gets a "noEffect"/"manaOnly"/"simOnly" note (`src/engine/rotation/relevance.ts`).
 - Stat rules live in `src/engine/stats` (pure; every number is a `Stat` with parts). Character state is `src/state/character.ts`, derived values `src/state/derived.ts`.
 - Manual data is imported through the `@manual` alias. Buff/racial values carry `effects[].src`; the pipeline validates them against `SpellEffect`. Buff `code`s are never reused.
 - URL: `#v1` talent-only, `#v2` with character payload (`src/state/charCode.ts`). Existing links must keep decoding.
diff --git a/README.md b/README.md
index 55725c5..3ca9478 100644
--- a/README.md
+++ b/README.md
@@ -33,6 +33,7 @@ npm run dev                       # open http://localhost:5173/talentcalc/
 npm test                          # Vitest: data invariants, rules engine, URL codec, UI models
 npm run e2e:install && npm run e2e   # Playwright smoke tests (desktop + mobile)
 npm run build && npm run preview  # production build, served at http://localhost:4173/talentcalc/
+npm run audit:talents -- --class shaman   # talent audit: DPS/HPS lost per talent (analytical + simulated), suspicious zeros
 ```
 Builds are shareable by URL hash (`#v1.mage.60.0.<payload>` for talents only, `#v2...` when the character has race, weapons, bonus stats, buffs or a target set; see ARCHITECTURE). The **Rotation editor** (reorder, conditions, on/off, Based on / Reset) and the **Simulation panel** (Run simulation: DPS ± stdev, breakdown, resource graph, combat log) are below the Damage panel (Sim tab on mobile); an edited rotation and the sim settings are part of the shareable link. The **Pet panel** (hunters and warlocks: pet or demon, Demonic Sacrifice, "Pet scales with your stats" toggle) adds pet damage to the Damage and Simulation panels, and the pet is part of the shareable link. The **Healing panel** (healer specs and any rotation with a heal) and the collapsible **Leveling panel** (time to kill, mana per kill, downtime, kills per hour vs a same-level mob) are under the Damage panel; their settings are part of the link. Hover a talent for its DPS (next and last point), tick "Show the DPS of the next point on every talent" for a heat map, pick a **Level** (1-60), open **Stat weights** ("Simulate weights" for simulated EP) and **Compare builds** (pin A, edit B; the link shares both builds: `#<B>~<A>`). Screenshots: `docs/screenshots/`.
 
diff --git a/docs/ARCHITECTURE.md b/docs/ARCHITECTURE.md
index fcd0f8e..b0c1f14 100644
--- a/docs/ARCHITECTURE.md
+++ b/docs/ARCHITECTURE.md
@@ -252,3 +252,23 @@ data/manual/{rotations,buffs}.json
 Heals are parts of `AbilityResult` (`DamagePart.heal`/`absorb`); the simulator samples them like damage. URL tag 9 = `[overhealPct, targets, selfHeal]` (omitted at 20/3/0), bonus keys 20 healing, 21 mp5, 22 armor. Goldens: `#v2.priest.60.0..CQMoBQE`, `#v2.priest.60.0..AwgU2AQVKBboBw`.
 
 Import direction: `stats` <- `combat` <- `abilities` (incl. `heal`) <- `talents/special` <- `rotation` <- `pets` <- `sim`; `leveling` imports only `abilities` types; `state/derived` calls `levelingEstimate`.
+
+## Phase 9: scripted spells, imbues, talent audit
+
+```
+tools/pipeline/spells.py             description_links, enchant_of: Spell.links, Spell.enchant (pipeline v5)
+src/engine/abilities/scripted.ts     scriptedCast: a DUMMY / periodic-dummy ability evaluated with its linked spell (heal or damage)
+src/engine/abilities/imbues.ts       imbueOf, imbueStatEffects, procChance: shaman weapon imbues from SpellItemEnchantment + links
+src/engine/abilities/heal.ts         Prayer of Mending (DUMMY heal x charges), Lay on Hands (effect 67)
+src/engine/rotation/relevance.ts     talentRelevance, NO_EFFECT_AURAS/OPS, SCRIPTED_NO_EFFECT: "noEffect" / "manaOnly" notes
+src/engine/talents/special/handlers.ts   Maelstrom Weapon, Stormstrike (debuff), Elemental Devastation (30 handlers)
+src/state/{charCode,character}.ts    URL tag 10 (Prayer of Mending heals per cast)
+src/audit/talentAudit.ts             auditClass, auditMarkdown (pure, uses derive and the simulator)
+src/audit/talents.audit.ts           runner test (only with TALENT_AUDIT=1, see vite.config.ts); tools/audit/talents.mjs = npm run audit:talents
+```
+
+`Spell.links?: number[]` (description references followed by the pipeline) and `Spell.enchant?: { id, spells: { type, spell, points }[] }`
+(effect 360's SpellItemEnchantment: type 1 on hit, 3 while enchanted) are optional fields of every `spells/<class>.json` record.
+`DamageContext.healer` (role "healer") decides whether Holy Shock / Penance heal. A weapon imbue entry (`buff: true`) is applied before the
+fight and never cast (analytical: skipped "weapon imbue: applied before the fight"; simulator: `SimEntry.skip`). Import direction unchanged;
+`src/audit` imports `state` and `engine` (test-only code paths, not imported by the app).
diff --git a/docs/CALC_MODEL.md b/docs/CALC_MODEL.md
index d932955..c203a2d 100644
--- a/docs/CALC_MODEL.md
+++ b/docs/CALC_MODEL.md
@@ -356,3 +356,59 @@ Unlimited mana, 300 bonus healing, all talents of the healing spec, 200 iteratio
 | Restoration druid | 815.3 | 803.4 | -1.5% | 6.4% | 89.4 |
 
 The test (`S-H`, `src/engine/sim/sim.test.ts`) requires |difference| < 3%. The raw (before overheal) HPS is the effective HPS / 0.8.
+
+## 10. Scripted spells, imbues and the talent audit (Phase 9)
+
+### 10.1 Scripted spells (`scriptedCast`, pipeline v5 `Spell.links`)
+The pipeline records, for every class ability whose effects are DUMMY (3, or 6 + aura 4), a periodic dummy (aura 226) or a weapon
+imbue (effect 360), the spell ids its tooltip names (`$25903s1`, `$402261d`); other abilities keep only references to a spell of the
+same name (or a name that starts with it). The evaluator replaces such an ability's effects by its linked spell's:
+```
+mode   = healing rotation (role "healer") ? (heal link ?? damage link) : (damage link ?? heal link)   (link = first linked spell with effect 10 / 2)
+spell' = ability with { school, family, attributes, effects (effect 2 or 10 only) } of the link; cost, cast time, cooldown, rank stay the ability's
+ticks  = own aura 226 (Blizzard): floor(duration / period); else the first linked aura-23 spell with a duration (Penance 402261):
+         floor(duration / period) + (Attributes_5 & 0x200 START_PERIODIC_AT_APPLY ? 1 : 0) = 2 + 1 = 3; else 1
+parts  = the link's damage or heal parts, count x ticks (channel: spread over the channel)
+```
+Prayer of Mending: effect 0 (DUMMY) base + 0.429 x bonus healing per heal, `min(charges = effect 1 base, setting)` heals per cast, all
+at the cast [VERIFY Q91]. Lay on Hands (effect 67): heals maximum health, no crit, no modifiers; kind `burst` (simulation only) [VERIFY Q92].
+
+### 10.2 Shaman weapon imbues (`imbues.ts`)
+```
+imbue    = the first self-buff with effect 360 (an imbue entry of the rotation replaces the self-buff imbue; never cast)
+Windfury = proc aura (enchant equip spell 439431): chance p = proc.chance (20), icd c = categoryRecoveryMs (1.5 s),
+           on landed main-hand auto attacks + melee specials (ProcTypeMask 0x14); link 16361: AP = effect 0 with talent mods (op 3),
+           attacks = effect 19 (2). Analytical: procs/s = r p / (1 + r p c), r = landed attempts/s; DPS = procs x attacks x expected
+           white hit with +AP. Simulator: roll per eligible hit when t >= ready, ready = t + c.
+Rockbiter = equip spell 16313 aura 99 (554 + 16.5/level, 653 at 60) with talent mods: a stat effect (attack power).
+Flametongue = per landed main-hand hit (WF attacks included): Flametongue Attack (10444: 0 + 0.1 fire SP) + proc points/100 x
+           unhasted weapon speed (16344: 2810 at 60 -> 106.78 at 3.8 s), spell hit and crit, Elemental Weapons op 0 [VERIFY Q93].
+Frostbrand = combat spell 16353 (169.2 at 60 + 0.1 SP) at FROSTBRAND_PPM 9 x speed / 60 per landed hit [VERIFY Q93].
+```
+
+### 10.3 Shaman handlers
+Maelstrom Weapon: `LB/min = MH landed hits/min x min(1, speed x PPM(v1) / 60) / stacks(v2)`, extra DPS = LB/min x expected Lightning
+Bolt x (1 + Stormstrike boost) / 60 (free and instant at 5 x 20%; GCD ignored, melee keeps swinging). Stormstrike debuff:
+`share = min(1, SS landed/min x (1 - e^(-eligible x 12/60)) / eligible)`, eligible = LB/CL/ES casts/min + Maelstrom bolts; +20% x share
+on Lightning Bolt, Chain Lightning, Earth Shock. Elemental Devastation: `+9% x (1 - e^(-direct spell crits/min x 10/60))` melee crit
+(new `RotationEffect.meleeCritPct`, white and special melee). All three are expected values in both engines.
+
+### 10.4 "No DPS effect" notes (`talentRelevance`)
+A talent's effects are classified from the data: spell modifiers whose op never changes damage (threat, range, radius, pushback,
+charges, proc chance), auras that never do (threat, dodge, parry, armor, damage taken, health ...), cost modifiers and regeneration
+auras (mana only), and spell modifiers that match no spell the rotation casts ("affects X, not in the rotation"); a few DUMMY
+talents have a manual reason (`SCRIPTED_NO_EFFECT`). Burst talents of the rotation are "simulation only".
+
+### 10.5 Cross-check (Phase 9, no buffs, 300 bonus healing / spell power where noted)
+
+| Rotation | Analytical | Simulated | Difference |
+|---|---|---|---|
+| Enhancement 18/18 talents, Arcanite Reaper (without the burst) | 190.2 DPS | 188.7 | -0.8% |
+| Enhancement default (Rage of the Farseer burst) | 190.2 | 191.4 | +0.6% |
+| Elemental default, +300 spell power | 371.2 | 357.4 | -3.7% (Earth Shock / Chain Lightning drift behind Lightning Bolt) |
+| Holy Shock + Flash of Light, Holy paladin talents | 266.5 HPS | 266.6 | 0.0% |
+| Penance + Flash Heal, Discipline talents | 548.1 | 542.7 | -1.0% |
+| Prayer of Mending + Flash Heal, Holy talents | 1025.1 | 1025.8 | +0.1% |
+| Holy priest default (Prayer of Mending, Renew, Greater Heal) | 955.8 | 915.0 | -4.3% (cooldowns drift behind 2.5 s Greater Heals) |
+| Discipline default | 571.3 | 566.5 | -0.8% |
+| Holy paladin default | 737.3 | 715.3 | -3.0% |
diff --git a/docs/KNOWN_LIMITS.md b/docs/KNOWN_LIMITS.md
index 327505c..97b1167 100644
--- a/docs/KNOWN_LIMITS.md
+++ b/docs/KNOWN_LIMITS.md
@@ -89,8 +89,11 @@ When a limit is fixed, set ✅ with the phase or commit, and keep the row for hi
 
 | # | Limit | Effect | Fix idea | Status |
 |---|---|---|---|---|
-| L37 | Server-scripted heals are not modeled: Holy Shock, Penance, Prayer of Mending, Lay on Hands, Light's Vigil, Earth Shield, Lifebloom, Riptide's direct heal (their heal spells are not exported); coverage.json still classifies auras 134/136/175 as ignored | Holy paladin and Discipline priest HPS too low | Pipeline closure for these spells (manual id map, validated), then refresh coverage | ⬜ |
+| L37 | Server-scripted heals are not modeled: Holy Shock, Penance, Prayer of Mending, Lay on Hands, Light's Vigil, Earth Shield, Lifebloom, Riptide's direct heal (their heal spells are not exported); coverage.json still classifies auras 134/136/175 as ignored | Holy paladin and Discipline priest HPS too low | Pipeline closure for these spells (manual id map, validated), then refresh coverage | ✅ Phase 9: pipeline v5 follows tooltip links of scripted abilities (`Spell.links`, no manual id map needed); Holy Shock, Penance, Light's Vigil, Blizzard, Rain of Fire, Hurricane, Volley, Consecration, Fire Nova evaluate through them; Prayer of Mending and Lay on Hands are scripted in `heal.ts`. Earth Shield and Lifebloom are not learnable in Forever. Remaining simplifications: L42. coverage.json unchanged |
 | L38 | Stat weights, tree totals and the heat map measure DPS only; HPS appears in talent tooltips and Compare | No healing EP | HPS weights with "Bonus healing" as the reference | ⬜ |
 | L39 | Leveling is one same-level mob at a time: it always hits you (no avoidance, pets do not tank), 10 s between pulls, food/drink of your level, no resting regen beyond drinking, no travel, no mob resistances | Kills per hour is a comparison metric, not a prediction | Per-class pull habits, avoidance from defense | ⬜ |
 | L40 | "Unlimited mana" stays on by default because the default character is naked (sustainable 6-9% for healers) | Burst numbers by default; sustainable shown next to them | Turn off once item slots (L1) give realistic mana | ⬜ |
+| L42 | Phase 9 scripted spells are simplified: Light's Vigil's party heal is counted at its cast (it lands with the next Holy Shock, whose cooldown it resets: not modeled); all Prayer of Mending heals land at the cast (setting: heals per cast); Lay on Hands is a burst entry (simulation only) and does not drain mana; Penance's three ticks are spread evenly over 2 s in the simulator; Flamestrike's periodic part (aura 226 next to a direct effect) and Riptide's DUMMY direct part are not modeled | Small HPS/DPS differences on these spells | Simulator events per bounce / per Holy Shock | ⬜ |
+| L43 | Talent audit backlog (`npm run audit:talents`, Phase 9): 75 talents of the other classes have no DPS/HPS effect, a description that mentions damage, crit, haste or healing, and no explaining note (warrior 4, paladin 11, hunter 11, rogue 8, priest 12, mage 11, warlock 9, druid 8; Shaman: 1, Elemental Devastation, correct in a pure Elemental rotation). List in docs/phase9-implementation-plan.md section 9 | Some talents show 0 DPS without a reason | Audit one class per batch like the Shaman (docs/audits/shaman-talents.md) | ⬜ |
+| L44 | Shaman imbues: one main-hand imbue (Forever shamans cannot dual wield); Flametongue's speed formula and Frostbrand's 9 PPM are Classic assumptions (Q93); Maelstrom Weapon and the Stormstrike debuff are expected values in both engines; Mental Dexterity's second (DUMMY) effect is unknown (Q94) | Enhancement DPS within a few % | In-game logs | ⬜ |
 | L41 | Heal procs and mana returns (Illumination, Water Shield, Divine Aegis, Bloom, Holy Binding) are expected values per cast, also in the simulator; Weakened Soul, Inspiration, Litany of Light, Renewed Hope are not modeled | Variance slightly low | Simulator events | ⬜ |
diff --git a/docs/OPEN_QUESTIONS.md b/docs/OPEN_QUESTIONS.md
index 6db5b45..866cb44 100644
--- a/docs/OPEN_QUESTIONS.md
+++ b/docs/OPEN_QUESTIONS.md
@@ -94,3 +94,8 @@ Status: ❓ open · 🔬 investigating · ✅ resolved (record the answer and so
 | Q88 | Food/drink: the Classic item → spell link and Forever's per-5-s values (Drink 430 = 42 ...); does Spirit regeneration continue while drinking? | Leveling downtime | Drink at a known level, watch mana | ❓ |
 | Q89 | Leveling: mobs always hit (no avoidance), 10 s per pull, same-level mob ExpectedStat health/auto-attack DPS match real mobs | Kills per hour | Kill timings in a leveling zone | ❓ |
 | Q90 | Mana: MP5 also inside the five-second rule; out of mana the 5 s rule delay is ignored (sustainable share); armor = 2 × Agility + gear | Sustainable DPS/HPS, damage taken | Mana bar logs, character sheet armor | ❓ |
+| Q91 | Prayer of Mending: does each of the 5 charges (effect 1 "Jumps up to $s2 times", aura 401877 stacks to 5) heal once (5 heals), or are there 1 + 5 heals? Does every bounce get bonus healing x 0.429 and crit? | Holy priest HPS | Combat log of one Prayer of Mending | ❓ |
+| Q92 | Lay on Hands: heals exactly your maximum health (effect 67), cannot crit, ignores healing modifiers; does it drain all mana in Forever? | Emergency heal value | Combat log | ❓ |
+| Q93 | Imbues: Flametongue = proc points / 100 x weapon speed (2810 at 60: 106.8 per 3.8 s hit) + 10% fire spell power; Frostbrand 9 procs per minute (no chance in the enchantment); Windfury's 1.5 s internal cooldown (ProcCategoryRecovery) and procs on melee specials (ProcTypeMask 0x14) | Enhancement DPS | Weapon tooltip at two speeds; proc counts in logs | ❓ |
+| Q94 | Mental Dexterity effect 1 (DUMMY, 20 at every rank, not in the tooltip): SoD's rune also gave spell power from attack power. What does it do in Forever? | Enhancement spell damage | Character sheet spell power with and without the talent | ❓ |
+| Q95 | Holy Shock and Penance: heal or damage by target; the calculator heals in healing rotations and damages otherwise. Light's Vigil's heal lands with the next Holy Shock (counted at the cast) | Holy paladin HPS | Combat log | ❓ |
diff --git a/docs/PLAN.md b/docs/PLAN.md
index 740d5c2..577abb2 100644
--- a/docs/PLAN.md
+++ b/docs/PLAN.md
@@ -22,6 +22,7 @@ Status legend: ⬜ not started · 🟨 in progress · ✅ done · ⛔ blocked
 | 6 | Pets | ✅ | Hunter + Warlock pet damage included in total DPS |
 | 7 | Insight, levels & polish | ✅ | Talent-impact tooltips, stat weights, level selector with level-based targets, compare builds, mobile, deploy |
 | 8 | Healing, mana efficiency & leveling | ✅ | HPS for 5 healer specs and hybrids, DPM/HPM, mana model with sustainable DPS/HPS, healing in the simulator, leveling panel, compare |
+| 9 | Scripted heals + Shaman talent audit | ✅ | Holy Shock, Penance, Prayer of Mending, Light's Vigil, Lay on Hands modeled; every Shaman talent audited with a verdict; talent audit tool for all classes |
 
 ---
 
@@ -139,8 +140,18 @@ Output: manual `level1`/`minLevel` data, `src/state/{insight,weights,compare}.ts
 
 Output: `src/engine/abilities/heal.ts`, `src/engine/leveling`, Healing and Leveling panels, 27 talent handlers. 59 pipeline tests, 347 Vitest tests, 49 Playwright tests. Open items: Q84-Q90.
 
+## Phase 9 — Scripted heals + Shaman talent audit ✅
+- [x] Pipeline v5: `Spell.links` (tooltip references of scripted abilities and imbues) and `Spell.enchant` (weapon imbue enchantment); +165 spells
+- [x] Holy Shock (heal in healing rotations, damage otherwise), Penance (3 ticks), Light's Vigil, Prayer of Mending (heals per cast setting, URL tag 10), Lay on Hands (burst, simulation only); Blizzard, Rain of Fire, Hurricane, Volley, Consecration, Fire Nova through their links
+- [x] Healer defaults: Holy paladin + Light's Vigil, Holy Shock; Discipline + Penance; Holy priest + Prayer of Mending; Retribution + Holy Shock
+- [x] Shaman audit (docs/audits/shaman-talents.md): imbues from the data (Windfury, Rockbiter, Flametongue, Frostbrand), Maelstrom Weapon, Stormstrike debuff, Elemental Devastation handlers, Earth Shock in Elemental/Enhancement, Lightning Mastery / Rage of the Farseer bursts, `learn` prefers active spells
+- [x] "No DPS effect" / "Mana only" / "Simulation only" notes for talents (UI note and talent tooltip)
+- [x] Talent audit tool `npm run audit:talents` (all classes; backlog L43)
+
+Output: `src/engine/abilities/{scripted,imbues}.ts`, `src/engine/rotation/relevance.ts`, `src/audit`, `tools/audit/talents.mjs`, 30 talent handlers. 62 pipeline tests, 371 Vitest tests, 51 Playwright tests. Open items: Q91-Q95.
+
 ## Planned phases complete
-Phases 0–8 are done. Further work is driven by [KNOWN_LIMITS](KNOWN_LIMITS.md).
+Phases 0–9 are done. Further work is driven by [KNOWN_LIMITS](KNOWN_LIMITS.md).
 
 ## Launch polish (2026-12-02)
 - [x] L33: data refreshed to build 1.60.1.71139 (report in `docs/research/`; no golden moved; Fengus' Ferocity manual value fixed)
@@ -155,7 +166,7 @@ Phases 0–8 are done. Further work is driven by [KNOWN_LIMITS](KNOWN_LIMITS.md)
 5. L15: more procs as simulator events.
 6. L22: totems, Shadowfiend, Infernal as timed pets.
 7. The companion addon (section 12 of the Phase 7 plan) to verify Q4/Q25/Q33/Q69/Q76 with character-sheet exports.
-8. L37: export the scripted heal spells (Holy Shock, Penance, Prayer of Mending) with a pipeline closure.
+8. L43: audit the next class with `npm run audit:talents` (Phase 9 backlog).
 
 ---
 
diff --git a/docs/audits/shaman-talents.md b/docs/audits/shaman-talents.md
new file mode 100644
index 0000000..ea948e0
--- /dev/null
+++ b/docs/audits/shaman-talents.md
@@ -0,0 +1,88 @@
+# Shaman talent audit (Phase 9, build 1.60.1.71139)
+
+Owner report: "a lot of talents not adding up to dmg, like crit in Enhancement". Every Shaman talent was checked against its
+`SpellEffect` rows and tooltip at max rank, in the analytical model and in the simulator.
+
+**Bench** (`npm run audit:talents -- --class shaman --sim 200`): Orc, Arcanite Reaper (12784), raid buffs + raid debuffs, boss,
+level 60, every talent of the spec at max rank (point rules ignored), the spec's default rotation. Delta = DPS (or HPS) lost when the
+talent is removed; "Sim" = simulated DPS lost, 200 paired fights of 180 s (seed 1), ± the 95% CI of the difference. "Before" is
+commit e6997dc, "after" is Phase 9.
+
+Verdicts: **correct** (the engine already did what the data says), **fixed** (wrong or missing before Phase 9), **mana** (changes
+mana only: sustainable DPS/HPS and time to out of mana; unlimited mana is the default), **sim only** (a burst cooldown: the analytical
+model skips bursts, L28), **no DPS effect** (threat, defensive, utility, or spells outside the rotation; the UI now says so).
+
+## Elemental (rotation: Lightning Mastery (burst), Flame Shock, Chain Lightning, Earth Shock, Lightning Bolt)
+
+Full spec: 280.4 → 312.0 DPS analytical, 278.4 → 293.7 simulated (Earth Shock added; the simulator is 5.9% lower because Earth
+Shock, Flame Shock and Chain Lightning drift behind 2 s Lightning Bolts, CALC_MODEL section 6).
+
+| Talent (max) | Data at max rank | Before: ΔDPS / sim | After: ΔDPS / sim | Verdict | Fix |
+|---|---|---|---|---|---|
+| Convection 5/5 | 108 op 14 −10% cost, Shocks/LB/CL | 0 / 0 | 0 / 0 (−21.1 mana/s) | mana | UI note "Mana only" |
+| Concussion 5/5 | 108 op 0 +5% LB/CL/ES | 11.2 / 10.8 | 12.7 / 11.8 | correct | Earth Shock in the rotation now benefits |
+| Elemental Devastation 3/3 | DUMMY: spell crits give +9% melee crit 10 s | 0 / 0 | 0 / 0 | fixed (hybrids) | handler (+9% × uptime of direct spell crits, melee only); 0 in Elemental (no melee), counts in Enhancement hybrids |
+| Reverberation 5/5 | 107 op 11 −1 s Shock cooldown | 0 / 0 | 6.9 / 3.5 | fixed (rotation) | Earth Shock added: the shared 6 s Shock cooldown now limits casts |
+| Elemental Alacrity 3/3 | 107 op 10 −0.5 s LB/CL | 40.6 / 41.9 | 30.6 / 30.4 | correct | — |
+| Call of Flame 3/3 | +15% Flame Shock/Fire Nova/fire totems, +9 s Flame Shock | 7.5 / 12.4 | 14.9 / 13.6 | correct | fire totems not modeled (L22) |
+| Elemental Focus 1/1 | aura 42 Clearcasting (−100% next damage spell cost) | 0 / −1.0 | 0 / −2.2 ± 2.5 | mana | sampled by the simulator; UI note "Mana only" |
+| Elemental Warding 3/3 | aura 87 −10% damage taken | 0 / 0 | 0 / 0 | no DPS effect | UI note (defensive) |
+| Trial by Fire 2/2 | Fire Nova +20%, −4 s; Magma Totem +20 s | 0 / 0 | 0 / 0 | no DPS effect | Fire Nova now evaluates (Part A link) but is weaker than Lightning Bolt (330 vs 595 per cast); UI note "affects Fire Nova, Magma Totem, not in the rotation" |
+| Eye of the Storm 3/3 | 108 op 9 pushback | 0 / 0 | 0 / 0 | no DPS effect | UI note |
+| Earthbound 1/1 | DUMMY: Earthbind Totem roots | 0 / 0 | 0 / 0 | no DPS effect | UI note (manual, `SCRIPTED_NO_EFFECT`) |
+| Elemental Reach 2/2 | 107 op 5 range +6 yd, 2 DUMMY | 0 / 0 | 0 / 0 | no DPS effect | UI note (manual) |
+| Call of Thunder 1/1 | 107 op 7 +5% crit LB/CL | 10.1 / 9.7 | 8.0 / 8.0 | correct | — |
+| Lightning Overload 3/3 | DUMMY 30% half-damage copy | 30.7 / 29.9 | 24.2 / 24.8 | correct | handler (Phase 4) |
+| Elemental Fury 5/5 | 108 op 15 +100% crit bonus | 19.3 / 18.8 | 20.0 / 18.8 | correct | — |
+| Lightning Mastery 1/1 | 15 s: LB −0.5 s, CL no cooldown; 3 min | 0 / 0 | 0 / −1.1 ± 2.2 | sim only | in the rotation as a burst; `learn` picked the legacy passive rank 16582 (cooldown 0) and hung the simulator: fixed |
+
+## Enhancement (rotation: Windfury Weapon (imbue), Rage of the Farseer (burst), Stormstrike, Flame Shock, Earth Shock)
+
+Full spec: 264.8 → 347.9 DPS analytical, 271.0 → 358.6 simulated (+3.1%: Rage of the Farseer is simulation only).
+
+| Talent (max) | Data at max rank | Before: ΔDPS / sim | After: ΔDPS / sim | Verdict | Fix |
+|---|---|---|---|---|---|
+| Earth's Grasp 2/2 | Stoneclaw health, Earthbind radius | 0 / 0 | 0 / 0 | no DPS effect | UI note |
+| Thundering Strikes 5/5 | aura 290 +5% crit (all) | 16.4 / 16.5 | 18.7 / 20.9 | correct (also in the simulator) | — |
+| Ancestral Knowledge 5/5 | +10% Intellect | 2.0 / 2.1 | 2.5 / 2.6 | correct (via Mental Dexterity/Quickness) | — |
+| Guardian Totems 2/2 | totem mitigation, Grounding cooldown | 0 / 0 | 0 / 0 | no DPS effect | UI note |
+| Mental Dexterity 3/3 | aura 598 AP = 100% Int; effect 1 DUMMY 20 (no curve, not in the tooltip) | 19.5 / 19.9 | 20.6 / 21.8 | correct (effect 0) | effect 1 unknown (Q94) |
+| Improved Lightning Shield 3/3 | +15% orb damage | 0 / 0 | 0 / 0 | no DPS effect | orbs only strike attackers (the shaman is not attacked in the DPS model); UI note |
+| Elemental Weapons 3/3 | Rockbiter AP +20%, Windfury effect +40% (op 3 on 16361), Flametongue/Frostbrand +15% | 0 / 0 | 4.0 / 4.4 | fixed | imbues from the data: Windfury AP 333 → 466.2 |
+| Shamanistic Focus 1/1 | −45% Shock/Lightning Shield cost | 0 / 0 | 0 / 0 (−32.3 mana/s) | mana | UI note |
+| Anticipation 3/3 | +6% dodge | 0 / 0 | 0 / 0 | no DPS effect | UI note |
+| Toughness 5/5 | +10% Stamina | 0 / 0 | 0 / 0 | no DPS effect | health (no keyword) |
+| Flurry 5/5 | DUMMY +30% attack speed 3 swings after a crit | 21.0 / 24.2 | 20.2 / 24.9 | correct | sampled in the simulator |
+| Stormstrike 1/1 | 100% normalized weapon damage, aura 271 +20% next LB/CL/ES 12 s, 8 s cooldown | 50.4 / 55.0 | 80.7 / 82.2 | fixed | debuff handler (share of LB/CL/ES casts within 12 s, incl. Maelstrom bolts); Windfury procs on it (ProcTypeMask 0x14) |
+| Improved Ghost Wolf 2/2 | Ghost Wolf cast time | 0 / 0 | 0 / 0 | no DPS effect | UI note (manual) |
+| Spirit Weapons 1/1 | parry, threat | 0 / 0 | 0 / 0 | no DPS effect | UI note (manual) |
+| Mental Quickness 2/2 | aura 174/175: spell damage and healing = 30% Int | 2.3 / 2.4 | 5.5 / 5.4 | correct | Earth Shock and Maelstrom bolts use it |
+| Improved Stormstrike 2/2 | DUMMY: regen while casting after Stormstrike, reset on dodge/parry | 0 / 0 | 0 / 0 | mana | UI note (manual) |
+| Maelstrom Weapon 5/5 | DUMMY: 10 PPM stacks, −20% LB cast/cost per stack, 5 stacks | 0 / 0 | 16.3 / 16.5 | fixed | handler: a free instant Lightning Bolt per 5 stacks (expected value, both engines) |
+| Rage of the Farseer 1/1 | aura 342 +30% attack speed 25 s, 3 min | 0 / 0 | 0 / 7.9 ± 5.2 | sim only | in the rotation as a burst |
+| (Windfury Weapon) | enchant 1669: proc aura 439431 20%, 1.5 s internal cooldown, auto attacks and specials; 16361 333 AP, 2 attacks | hard-coded 20%/2/333, white hits only | from the data | fixed | `imbues.ts` |
+
+## Restoration (HPS; rotation: Nature's Swiftness (burst), Riptide, Healing Wave)
+
+Full spec: 744.4 HPS analytical, 741.4 simulated (unchanged).
+
+| Talent (max) | Data | ΔHPS / sim (unchanged) | Verdict | Note |
+|---|---|---|---|---|
+| Improved Healing Wave 5/5 | −0.5 s Healing Wave | 115.5 / 117.4 | correct | — |
+| Tidal Focus 5/5 | −5% heal cost, +5% hit | 0 (−11.9 mana/s) | mana (+hit for damage) | — |
+| Mindfulness 3/3 | aura 134 50% regen while casting | 0 (−13.2 mana/s) | mana | UI note |
+| Natural Grace 3/3 | threat | 0 | no HPS effect | UI note |
+| Totemic Focus 5/5 | totem cost | 0 | no HPS effect | totems not in the rotation (L22) |
+| Improved Reincarnation 2/2 | Reincarnation, +4% health | 0 | no HPS effect | UI note |
+| Ancestral Healing 3/3 | armor after a heal crit | 0 | no HPS effect | UI note (manual) |
+| Healing Focus 3/3 | pushback | 0 | no HPS effect | UI note |
+| Water Shield 1/1 | 2% max mana per crit | 0 (−4.2 mana/s) | mana | handler (Phase 8) |
+| Tidal Mastery 5/5 | +5% heal crit | 17.2 / 16.7 | correct | — |
+| Restorative Totems 5/5 | Mana Spring +25%, Healing Stream +50% | 0 | no HPS effect | the totems are not in the rotation (L22) |
+| Mana Tide Totem 1/1 | mana totem | 0 | mana | not modeled (L22) |
+| Healing Way 3/3 | +25% Healing Wave | 138.6 / 138.9 | correct | — |
+| Nature's Swiftness 1/1 | next nature spell instant | 0 / 1.2 | sim only | — |
+| Purification 5/5 | +10% healing | 67.7 / 67.4 | correct | — |
+| Riptide 1/1 | HoT 115 + 0.1 per 3 s; DUMMY direct part base 0 | −25.8 / −30.5 | correct | a Riptide GCD heals less than Healing Wave time; its DUMMY direct part (base 0, coefficient 0.214) is not modeled (Q86) |
+
+The full audit output of all classes is regenerated with `npm run audit:talents`; the backlog of other classes is KNOWN_LIMITS L43.
~~~~

### 12.6 Generated data (after diff A)

```
python3 tools/pipeline/build_data.py --build 1.60.1.71139 --date 2026-12-02
```
Expected output summary: `spells 2507` (was 2342), `abilityChains 547`, coverage unchanged (generic 275, special 162, unsupported 10),
`unresolvedTokens 151`, `manualValidation 0`. Exactly these 12 files change (everything else in `data/generated` is byte-identical):

```
5ebb746d7a84de1474f0ad7c8ec65ad54f4f64ecce746d613486f3278ac19dbf  data/generated/1.60.1.71139/manifest.json
559ce8af4f45836474840a92417713ad55da1cbe1428add94c055207ca7bb23c  data/generated/1.60.1.71139/report.json
aba4be4deb4cf626da56d5c57d12410798ab62db2012701078a6b85599e69e9e  data/generated/1.60.1.71139/spells.json
e0e1bb2ccd9121e33b51e9456cb0b70650fceb5d20e1859cb7e3882fcb0567be  data/generated/1.60.1.71139/spells/druid.json
f3e86eef706def2377de2c67029ca722f441cae2d1717761dd397e67fb1c5fb7  data/generated/1.60.1.71139/spells/hunter.json
a24a274f0a4c12aafdbefbfa887bb490c303832558c34079da826384074adea1  data/generated/1.60.1.71139/spells/mage.json
892242d142b5267122f68a9e5ab687cf8aefebe99abf60e84e2bc4ae9f12d9af  data/generated/1.60.1.71139/spells/paladin.json
8a9c87b7d4d5a6310deeb17d4054e804e71feb88305e7b1f18e90bda5837cdd3  data/generated/1.60.1.71139/spells/priest.json
956fe77fff582c31c4cc8265288879e3e036bdd26c44d07842917c9cf47ae421  data/generated/1.60.1.71139/spells/rogue.json
f3e8f6e1d9c0b4ab8778e261ae52d05d7edaf63007620bbbfabc8b57eb5ca5e7  data/generated/1.60.1.71139/spells/shaman.json
c4bc73dd9552c64d8a8291b31f0c5da1dcec0fed763a2b1a016e571fb1228e01  data/generated/1.60.1.71139/spells/warlock.json
7dd85fd07c3f064b762484b34034bd77213dc26f9c9140479fd5ed352a15db9d  data/generated/1.60.1.71139/spells/warrior.json
```
Check with `sha256sum -c` on that list. Content of the change: `manifest.json` pipelineVersion 4 → 5, `counts.spells` 2342 → 2507, a new
`rawTables` row `SpellItemEnchantment` (2220 rows, sha256 730a40df…ea6ca9); `report.json` only `unresolvedTokens."$a1"` 38 → 42 (new
spells' tooltips); `spells.json` and `spells/<class>.json`: +165 records with source `triggered` (per class file: warrior +4, paladin +30,
hunter +10, rogue +2, priest +23, shaman +65, mage +14, warlock +10, druid +7) and the optional `links`/`enchant` fields on the scripted abilities and imbues (section 3 examples).
No existing field of any existing record changes.

## 13. Independent Python goldens (section 8.2)

Reads only `data/generated/1.60.1.71139/spells.json` (run `python3 -I golden9.py <repo root>`):

```python
"""Phase 9 goldens, re-derived from data/generated/1.60.1.71139 only (no engine code)."""
import json, sys
G = sys.argv[1] + "/data/generated/1.60.1.71139/"
sp = {s["id"]: s for s in json.load(open(G + "spells.json"))["spells"]}
def eff(i, idx=0): return [e for e in sp[i]["effects"] if e["index"] == idx][0]
HP = SPP = 300
# Holy Shock r4 (20930) links -> heal 25903, damage 25902
h = eff(25903); d = eff(25902)
print("HS heal", h["base"] + h["spCoef"] * HP)
print("HS dmg", d["base"] + d["spCoef"] * SPP)
# Penance r4 (1316995): heal 1316991, damage 1316993; timing 402261: duration/period + 1 (ATTR5 0x200)
t = sp[402261]; per = [e for e in t["effects"] if e.get("periodMs")][0]["periodMs"]
ticks = t["duration"]["ms"] // per + (1 if t["attributes"][5] & 0x200 else 0)
ph = eff(1316991); pd = eff(1316993)
print("Penance ticks", ticks, "heal/tick", ph["base"] + ph["spCoef"] * HP, "dmg/tick", pd["base"] + pd["spCoef"] * SPP)
# Light's Vigil r3 (1311595) -> 1311596 party heal (3 targets)
lv = eff(1311596); print("LV heal", lv["base"] + lv["spCoef"] * HP, "targets", lv["targets"])
# Prayer of Mending r3 (1240827): effect 0 DUMMY base + coef, effect 1 charges
pm0 = eff(1240827, 0); pm1 = eff(1240827, 1)
print("PoM heal", pm0["base"] + pm0["spCoef"] * HP, "charges", pm1["base"])
# Blizzard r6 (10187) -> 1279949 per tick; ticks = duration / aura 226 period
bz = eff(1279949); bp = [e for e in sp[10187]["effects"] if e["aura"] == 226][0]["periodMs"]
print("Blizzard tick", bz["base"] + bz["spCoef"] * SPP, "ticks", sp[10187]["duration"]["ms"] // bp)
# Imbues
wf = sp[16361]; print("WF AP", wf["effects"][0]["base"], "x1.4 =", wf["effects"][0]["base"] * 1.4, "attacks", wf["effects"][1]["base"],
                      "chance", sp[439431]["proc"]["chance"], "icd", sp[439431]["proc"]["categoryRecoveryMs"] / 1000)
rb = sp[16313]["effects"][0]["base"]; print("RB AP", rb, "x1.2 =", rb * 1.2)
ft = eff(16344)["base"]; print("FT bonus at 3.8 s", ft / 100 * 3.8, "x1.15", ft / 100 * 3.8 * 1.15)
fb = eff(16353, 1); print("FB", fb["base"], fb["spCoef"], "chance at 3.8", 9 * 3.8 / 60 * 100)
# Windfury proc rate with ICD: attempts r/s, p, c
r, p, c = 20 / 60, 0.2, 1.5
print("WF procs/min at 20 attempts/min", r * p / (1 + r * p * c) * 60)
def at(i, idx=0, L=60):
    e = eff(i, idx); lv = sp[i]["levels"]
    return e["base"] + e.get("perLevel", 0) * max(0, (min(L, lv["max"]) if lv["max"] > 0 else L) - lv["base"])
print("level-scaled: RB AP", at(16313), "x1.2", at(16313) * 1.2, "FT bonus", at(16344) / 100 * 3.8, "FB", at(16353, 1),
      "WF AP", at(16361), "HS heal base", at(25903), "Penance heal", at(1316991), "PoM", at(1240827), "LV", at(1311596))
```
Output (2026-12-02):
```
HS heal 448.7
HS dmg 476.7
Penance ticks 3 heal/tick 482.0 dmg/tick 149.0
LV heal 746.9 targets [132, 31]
PoM heal 541.7 charges 5
Blizzard tick 158.6 ticks 8
WF AP 333 x1.4 = 466.2 attacks 2 chance 20 icd 1.5
RB AP 554 x1.2 = 664.8
FT bonus at 3.8 s 94.92399999999999 x1.15 109.16259999999998
FB 158 0.1 chance at 3.8 56.99999999999999
WF procs/min at 20 attempts/min 3.6363636363636362
level-scaled: RB AP 653.0 x1.2 783.6 FT bonus 106.78 FB 169.2 WF AP 333.0 HS heal base 320 Penance heal 425 PoM 413 LV 704.0
```
(The level-scaled line is the one the engine uses: Rockbiter, Flametongue and Frostbrand have `perLevel`.)
