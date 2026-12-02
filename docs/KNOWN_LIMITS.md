# Known limits

These are things the calculator does not do yet, or does in a simplified way. This file
lists *missing features and simplifications*. Unverified game facts are in
[OPEN_QUESTIONS.md](OPEN_QUESTIONS.md), and some rows link to an open question for the facts
behind them.

Status: ⬜ open · 🟨 planned (phase noted) · ✅ fixed (note the commit or phase)

## Gear and stats

| # | Limit | Effect | Fix idea | Status |
|---|---|---|---|---|
| L1 | No full item slots. Gear is a "bonus stats" panel; only weapons are real items | Users type gear totals by hand | v2 gear: item slots with the full item DB (armor needs Phase-1-style item export) | ⬜ |
| L2 | No mana, MP5 or spirit-regen gear, so casters have no regen from gear. **Unlimited mana is on by default** in the sim | A caster with no gear runs dry in 40–60 s; sim DPS with real mana is 66–83% lower | Add Int/Spirit/MP5 inputs and buffs, then turn unlimited mana off by default | ✅ Phase 8: Int/Spirit/MP5/healing inputs, mana buffs, analytical mana model; unlimited mana stays on by default (L40) |
| L3 | Weapons missing from Forever's client data come from Classic Era, with unverified stats (Q18/Q19); equip/use effects not exported | Some weapon stats may differ from Forever | Export ItemEffect; verify a sample in game | ⬜ |
| L4 | Shields not modeled (Q46) | Bastion/shield talents inactive | Off-hand shield slot | ⬜ |
| L5 | Level fixed at 60 in the UI (the engine takes a level) | No leveling builds | Phase 7 level selector | ✅ Phase 7: level selector 1–60 (base stats interpolated from level 1, `[VERIFY Q76]`) |
| L6 | Base stats, base crit and stat conversions are Classic values (Q4, Q25, Q33) | Crit can be off by up to 5 points if Forever uses a flat 5% | In-game checks with no gear on | ⬜ |
| L26 | Below 60, base stats are a linear interpolation between Classic level-1 and level-60 values (no level-stat table in Forever's client data, Q76); rating conversions (hit 10, crit 14, haste 10 per 1%) stay level-60 values; only the highest rank of a buff is modeled, so a buff does nothing below its `minLevel` | Leveling builds are approximate | Naked character sheets at several levels (Q76, Q78, Q79) | ⬜ |

## Damage engine (Phase 4, analytical)

| # | Limit | Effect | Fix idea | Status |
|---|---|---|---|---|
| L7 | Mana is reported, not enforced, in the analytical DPS | Instant DPS ignores going out of mana | Use sim DPS, or add a mana-limited analytical mode | ✅ Phase 8: sustainable DPS/HPS and time to OOM with regeneration |
| L8 | Analytical energy model is too simple: Combat Rogue sims about +15% above analytical | The instant Rogue DPS is too low | Model energy regen + talents/procs like the sim does | ✅ Quick fix (pre-Phase 6): buff finishers refreshed half a finisher cycle late; the sim keeps combo points for a finisher waiting for energy. Combat +0.4%, Assassination -2.3% |
| L9 | Hammer of Wrath is a ranged-type spell in the data, so the engine requires a ranged weapon; it is left out of the default rotations | Retribution execute damage missing | Treat it as a spell that doesn't need a ranged weapon | ✅ Quick fix (pre-Phase 6): ranged-type spells without weapon damage or equip requirement need no ranged weapon; Hammer of Wrath in the Retribution default (execute) |
| L10 | Power Infusion targets an ally, so its buff isn't applied when self-cast; left out of the default rotations | Shadow Priest burst missing | Self-target option for ally buffs | ✅ Quick fix (pre-Phase 6): ally-target (21) auras apply when self-cast; Power Infusion in the Shadow default |
| L11 | Tier-2 specs (BM, Survival, Assassination, Subtlety, Enhancement, Arcane, Affliction, Demonology, Feral) use a generic model; tier-3 (tanks/healers) only a basic damage rotation | Less accurate DPS for those specs | Promote specs to tier 1 one at a time | ⬜ |
| L12 | Only 22 scripted talents have hand-written handlers; other DUMMY-aura talents are listed as "not modeled" (e.g. Heating Up, Pyroblast procs) | Some talents show no DPS value | Add handlers by priority (most-picked talents first) | ⬜ |
| L13 | Several formulas are Classic/TBC assumptions: rage formula, finisher AP coefficients, Seal of Command PPM, Cat Form weapon, DoT crits (Q47–Q58) | Numbers may drift from Forever | In-game target-dummy tests | ⬜ |
| L14 | Spell base points are well below Classic in Forever's data (Q2); the calculator uses the data | Looks low vs Classic sims, but should match Forever | Confirm with tooltips | ⬜ |

## Simulation (Phase 5)

| # | Limit | Effect | Fix idea | Status |
|---|---|---|---|---|
| L15 | Only 15 talents (plus Seal of Command and Windfury) are real random procs in the sim; the rest are averages | Variance slightly understated | Convert more handlers to sim events | ⬜ |
| L16 | Hunters sim 8–9% below analytical because Aimed Shot resets Auto Shot (Q-list); behaviour unverified | Hunter DPS uncertainty | Verify in game | ⬜ |
| L17 | Mana-regen model (spirit, five-second rule) and Execute rage scaling unverified (Q59–Q68) | Caster and Warrior sim drift | In-game checks. MP5 added (Q90). | ⬜ |
| L18 | No movement, no multi-target, single boss only | Raid-like fights not modeled | Out of scope for v1 | ⬜ |

## Pets (Phase 6)

| # | Limit | Effect | Fix idea | Status |
|---|---|---|---|---|
| L19 | Pet damage is not included in DPS | Hunter/Warlock DPS too low | Phase 6 | ✅ Phase 6 |
| L22 | Other summons are not modeled: Searing/Magma Totem, Shadowfiend, Summon Hawk's 18 s assault, Inferno, Doomguard; Felguard has no summon spell in Forever | Totem, Shadowfiend and Infernal damage missing | Model summons as timed pet actors | ⬜ |
| L23 | Pet base stats, focus regeneration and owner scaling are Classic/TBC values (Q5, Q69-Q71) | Pet DPS may be off by up to about 30% | Pet character sheet checks in game | ⬜ |
| L24 | Pets get no raid buffs or consumables; pet mana is unlimited; pet buffs to the owner (Furious Howl, Blood Pact) and Intimidation are not applied; pet abilities have no attack power scaling (Q72) | Pet DPS slightly low | Pet buff list, AP coefficient test | ⬜ |
| L27 | Pet stats below 60 are interpolated (Q77) | Leveling hunters and warlocks are approximate | Pet sheet at two levels | ⬜ |

## Damage engine, later findings

| # | Limit | Effect | Fix idea | Status |
|---|---|---|---|---|
| L25 | Analytical buff finishers keep 100% aura uptime although their casts include the refresh gap (Combat Slice and Dice has about 70% uptime) | Within 3% of the simulation | Model uptime from the refresh gap | ⬜ |
| L28 | Talent impact, tree DPS and stat weights are analytical (simulation-only entries, bursts and the execute phase do not count); the simulated weights are on demand and sample the same simulator; the white-attack crit cap is not reported as a cap | Some talents show 0 DPS (Q81) | Optional simulated impact on demand | ⬜ |

## UI

| # | Limit | Effect | Fix idea | Status |
|---|---|---|---|---|
| L20 | The reference-target table scrolls sideways on phones | Minor | Card layout on narrow screens | ✅ Phase 7: card layout below 600 px |
| L21 | Tree background art is hotlinked from Wowhead's CDN (Q30) | Could break or be disallowed | Can be switched off; consider gradients only | ⬜ |
| L29 | Compare holds one pinned build (A); the URL grows by one build string | Minor | More slots if wanted | ⬜ |

## Healing, mana efficiency and leveling (found 2026-12-02)

| # | Limit | Effect | Fix idea | Status |
|---|---|---|---|---|
| L30 | No healing model at all: heal spells (SpellEffect 10 HEAL, periodic heal aura 8, absorbs), healing power, heal crits and healing talents are not evaluated; healer specs only get a basic damage rotation | No HPS for healers or hybrids | Healing engine reusing the Phase 4 evaluator (heal parts + coefficients), healer rotations | ✅ Phase 8 (scripted heals: L37) |
| L31 | Mana efficiency is only "mana per second" and "time to out of mana"; no damage-per-mana (DPM) or healing-per-mana (HPM) per ability or rotation | Can't compare efficient vs fast spells | DPM/HPM on ability cards and rotation totals | ✅ Phase 8 |
| L32 | No leveling metrics: time to kill a same-level mob (ExpectedStat CreatureHealth), mana per kill, kills per mana bar, downtime (eat/drink), self-healing between pulls | Leveling builds (incl. hybrids) can't be compared | Leveling panel using level presets + regen model | ✅ Phase 8 (simplified model: L39) |

## Launch readiness (found 2026-12-02)

| # | Limit | Effect | Fix idea | Status |
|---|---|---|---|---|
| L33 | App uses build 1.60.1.70888; wago.tools has 1.60.1.71139 (4 builds newer) | Talents/spells may be out of date at launch | `tools/refresh_build.py --switch`, review report, re-run goldens | ✅ App now on 1.60.1.71139 (2026-12-02, report in docs/research/refresh-1.60.1.70888-to-1.60.1.71139.md); 5 talent values and 17 spells changed, no golden moved; Fengus' Ferocity spell power 230 -> 115. Wrack, Maelstrom Weapon, Stormstrike (100%/8 s) and Vampiric Embrace mechanics changed (Q83) |
| L34 | No favicon, no social preview (Open Graph) tags | Looks unfinished when shared | Add icon + og/twitter meta | ✅ Launch polish: original SVG favicon + PNG fallbacks, Open Graph/Twitter tags, og.png (1200x630, Fire Mage). Regenerate with `tools/assets/make_icons.mjs` / `make_og.mjs`; og.png shows the current UI, so refresh it after big UI changes |
| L35 | No React error boundary: a render error blanks the whole page | Bad first impression on edge cases | Error boundary with "reset build" + report link | ✅ Launch polish: error boundary around the app and one per panel (`src/ui/feedback/ErrorBoundary.tsx`); message, error in a details block, "Reset this build", "Report a problem" (URL < 6000 chars). e2e uses `?__crash=<scope>` |
| L36 | No feedback / bug-report link, and no visible "beta: numbers unverified in game" notice despite ~80 open questions | Users can't report wrong numbers; may over-trust values | Header notice + link to GitHub issues (or a form) | ✅ Launch polish: dismissible beta notice under the title (remembered in localStorage, try/catch) and a footer "Report a problem" link; both open a prefilled GitHub issue (build link + data build). Template in .github/ISSUE_TEMPLATE |

When a limit is fixed, set ✅ with the phase or commit, and keep the row for history.

## Healing, mana and leveling (Phase 8)

| # | Limit | Effect | Fix idea | Status |
|---|---|---|---|---|
| L37 | Server-scripted heals are not modeled: Holy Shock, Penance, Prayer of Mending, Lay on Hands, Light's Vigil, Earth Shield, Lifebloom, Riptide's direct heal (their heal spells are not exported); coverage.json still classifies auras 134/136/175 as ignored | Holy paladin and Discipline priest HPS too low | Pipeline closure for these spells (manual id map, validated), then refresh coverage | ✅ Phase 9: pipeline v5 follows tooltip links of scripted abilities (`Spell.links`, no manual id map needed); Holy Shock, Penance, Light's Vigil, Blizzard, Rain of Fire, Hurricane, Volley, Consecration, Fire Nova evaluate through them; Prayer of Mending and Lay on Hands are scripted in `heal.ts`. Earth Shield and Lifebloom are not learnable in Forever. Remaining simplifications: L42. coverage.json unchanged |
| L38 | Stat weights, tree totals and the heat map measure DPS only; HPS appears in talent tooltips and Compare | No healing EP | HPS weights with "Bonus healing" as the reference | ⬜ |
| L39 | Leveling is one same-level mob at a time: it always hits you (no avoidance, pets do not tank), 10 s between pulls, food/drink of your level, no resting regen beyond drinking, no travel, no mob resistances | Kills per hour is a comparison metric, not a prediction | Per-class pull habits, avoidance from defense | ⬜ |
| L40 | "Unlimited mana" stays on by default because the default character is naked (sustainable 6-9% for healers) | Burst numbers by default; sustainable shown next to them | Turn off once item slots (L1) give realistic mana | ⬜ |
| L42 | Phase 9 scripted spells are simplified: Light's Vigil's party heal is counted at its cast (it lands with the next Holy Shock, whose cooldown it resets: not modeled); all Prayer of Mending heals land at the cast (setting: heals per cast); Lay on Hands is a burst entry (simulation only) and does not drain mana; Penance's three ticks are spread evenly over 2 s in the simulator; Flamestrike's periodic part (aura 226 next to a direct effect) and Riptide's DUMMY direct part are not modeled | Small HPS/DPS differences on these spells | Simulator events per bounce / per Holy Shock | ⬜ |
| L43 | Talent audit backlog (`npm run audit:talents`, Phase 9): 75 flagged talents in total, 74 of them in the other classes, have no DPS/HPS effect, a description that mentions damage, crit, haste or healing, and no explaining note (warrior 4, paladin 11, hunter 11, rogue 8, priest 12, mage 11, warlock 9, druid 8; Shaman: 1, Elemental Devastation, correct in a pure Elemental rotation). List in docs/phase9-implementation-plan.md section 9 | Some talents show 0 DPS without a reason | Audit one class per batch like the Shaman (docs/audits/shaman-talents.md) | ⬜ |
| L44 | Shaman imbues: one main-hand imbue (Forever shamans cannot dual wield); Flametongue's speed formula and Frostbrand's 9 PPM are Classic assumptions (Q93); Maelstrom Weapon and the Stormstrike debuff are expected values in both engines; Mental Dexterity's second (DUMMY) effect is unknown (Q94) | Enhancement DPS within a few % | In-game logs | ⬜ |
| L45 | ✅ Fixed in Phase 9: class names (Shaman blue `#0070dd`) and quality-colored item/buff names (`--q3`, `--q4`) were only 3.5-3.8:1 as text on the dark panels (axe color-contrast, serious). Text now uses `readableOnDark` (class colors, lightened only when below 4.5:1) and the `--qN-text` tokens; the class tint and `--qN` stay for borders and icons. The Shaman e2e runs axe | Was a serious a11y violation whenever a Shaman or a rare/epic weapon was shown | Keep new colored text on the `-text` tokens | ✅ |
| L41 | Heal procs and mana returns (Illumination, Water Shield, Divine Aegis, Bloom, Holy Binding) are expected values per cast, also in the simulator; Weakened Soul, Inspiration, Litany of Light, Renewed Hope are not modeled | Variance slightly low | Simulator events | ⬜ |
