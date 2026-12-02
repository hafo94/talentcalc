# Shaman talent audit (Phase 9, build 1.60.1.71139)

Owner report: "a lot of talents not adding up to dmg, like crit in Enhancement". Every Shaman talent was checked against its
`SpellEffect` rows and tooltip at max rank, in the analytical model and in the simulator.

**Bench** (`npm run audit:talents -- --class shaman --sim 200`): Orc, Arcanite Reaper (12784), raid buffs + raid debuffs, boss,
level 60, every talent of the spec at max rank (point rules ignored), the spec's default rotation. Delta = DPS (or HPS) lost when the
talent is removed; "Sim" = simulated DPS lost, 200 paired fights of 180 s (seed 1), ± the 95% CI of the difference. "Before" is
commit e6997dc, "after" is Phase 9.

Verdicts: **correct** (the engine already did what the data says), **fixed** (wrong or missing before Phase 9), **mana** (changes
mana only: sustainable DPS/HPS and time to out of mana; unlimited mana is the default), **sim only** (a burst cooldown: the analytical
model skips bursts, L28), **no DPS effect** (threat, defensive, utility, or spells outside the rotation; the UI now says so).

## Elemental (rotation: Lightning Mastery (burst), Flame Shock, Chain Lightning, Earth Shock, Lightning Bolt)

Full spec: 280.4 → 312.0 DPS analytical, 278.4 → 293.7 simulated (Earth Shock added; the simulator is 5.9% lower because Earth
Shock, Flame Shock and Chain Lightning drift behind 2 s Lightning Bolts, CALC_MODEL section 6).

| Talent (max) | Data at max rank | Before: ΔDPS / sim | After: ΔDPS / sim | Verdict | Fix |
|---|---|---|---|---|---|
| Convection 5/5 | 108 op 14 −10% cost, Shocks/LB/CL | 0 / 0 | 0 / 0 (−21.1 mana/s) | mana | UI note "Mana only" |
| Concussion 5/5 | 108 op 0 +5% LB/CL/ES | 11.2 / 10.8 | 12.7 / 11.8 | correct | Earth Shock in the rotation now benefits |
| Elemental Devastation 3/3 | DUMMY: spell crits give +9% melee crit 10 s | 0 / 0 | 0 / 0 | fixed (hybrids) | handler (+9% × uptime of direct spell crits, melee only); 0 in Elemental (no melee), counts in Enhancement hybrids |
| Reverberation 5/5 | 107 op 11 −1 s Shock cooldown | 0 / 0 | 6.9 / 3.5 | fixed (rotation) | Earth Shock added: the shared 6 s Shock cooldown now limits casts |
| Elemental Alacrity 3/3 | 107 op 10 −0.5 s LB/CL | 40.6 / 41.9 | 30.6 / 30.4 | correct | — |
| Call of Flame 3/3 | +15% Flame Shock/Fire Nova/fire totems, +9 s Flame Shock | 7.5 / 12.4 | 14.9 / 13.6 | correct | fire totems not modeled (L22) |
| Elemental Focus 1/1 | aura 42 Clearcasting (−100% next damage spell cost) | 0 / −1.0 | 0 / −2.2 ± 2.5 | mana | sampled by the simulator; UI note "Mana only" |
| Elemental Warding 3/3 | aura 87 −10% damage taken | 0 / 0 | 0 / 0 | no DPS effect | UI note (defensive) |
| Trial by Fire 2/2 | Fire Nova +20%, −4 s; Magma Totem +20 s | 0 / 0 | 0 / 0 | no DPS effect | Fire Nova now evaluates (Part A link) but is weaker than Lightning Bolt (330 vs 595 per cast); UI note "affects Fire Nova, Magma Totem, not in the rotation" |
| Eye of the Storm 3/3 | 108 op 9 pushback | 0 / 0 | 0 / 0 | no DPS effect | UI note |
| Earthbound 1/1 | DUMMY: Earthbind Totem roots | 0 / 0 | 0 / 0 | no DPS effect | UI note (manual, `SCRIPTED_NO_EFFECT`) |
| Elemental Reach 2/2 | 107 op 5 range +6 yd, 2 DUMMY | 0 / 0 | 0 / 0 | no DPS effect | UI note (manual) |
| Call of Thunder 1/1 | 107 op 7 +5% crit LB/CL | 10.1 / 9.7 | 8.0 / 8.0 | correct | — |
| Lightning Overload 3/3 | DUMMY 30% half-damage copy | 30.7 / 29.9 | 24.2 / 24.8 | correct | handler (Phase 4) |
| Elemental Fury 5/5 | 108 op 15 +100% crit bonus | 19.3 / 18.8 | 20.0 / 18.8 | correct | — |
| Lightning Mastery 1/1 | 15 s: LB −0.5 s, CL no cooldown; 3 min | 0 / 0 | 0 / −1.1 ± 2.2 | sim only | in the rotation as a burst; `learn` picked the legacy passive rank 16582 (cooldown 0) and hung the simulator: fixed |

## Enhancement (rotation: Windfury Weapon (imbue), Rage of the Farseer (burst), Stormstrike, Flame Shock, Earth Shock)

Full spec: 264.8 → 347.9 DPS analytical, 271.0 → 358.6 simulated (+3.1%: Rage of the Farseer is simulation only).

| Talent (max) | Data at max rank | Before: ΔDPS / sim | After: ΔDPS / sim | Verdict | Fix |
|---|---|---|---|---|---|
| Earth's Grasp 2/2 | Stoneclaw health, Earthbind radius | 0 / 0 | 0 / 0 | no DPS effect | UI note |
| Thundering Strikes 5/5 | aura 290 +5% crit (all) | 16.4 / 16.5 | 18.7 / 20.9 | correct (also in the simulator) | — |
| Ancestral Knowledge 5/5 | +10% Intellect | 2.0 / 2.1 | 2.5 / 2.6 | correct (via Mental Dexterity/Quickness) | — |
| Guardian Totems 2/2 | totem mitigation, Grounding cooldown | 0 / 0 | 0 / 0 | no DPS effect | UI note |
| Mental Dexterity 3/3 | aura 598 AP = 100% Int; effect 1 DUMMY 20 (no curve, not in the tooltip) | 19.5 / 19.9 | 20.6 / 21.8 | correct (effect 0) | effect 1 unknown (Q94) |
| Improved Lightning Shield 3/3 | +15% orb damage | 0 / 0 | 0 / 0 | no DPS effect | orbs only strike attackers (the shaman is not attacked in the DPS model); UI note |
| Elemental Weapons 3/3 | Rockbiter AP +20%, Windfury effect +40% (op 3 on 16361), Flametongue/Frostbrand +15% | 0 / 0 | 4.0 / 4.4 | fixed | imbues from the data: Windfury AP 333 → 466.2 |
| Shamanistic Focus 1/1 | −45% Shock/Lightning Shield cost | 0 / 0 | 0 / 0 (−32.3 mana/s) | mana | UI note |
| Anticipation 3/3 | +6% dodge | 0 / 0 | 0 / 0 | no DPS effect | UI note |
| Toughness 5/5 | +10% Stamina | 0 / 0 | 0 / 0 | no DPS effect | health (no keyword) |
| Flurry 5/5 | DUMMY +30% attack speed 3 swings after a crit | 21.0 / 24.2 | 20.2 / 24.9 | correct | sampled in the simulator |
| Stormstrike 1/1 | 100% normalized weapon damage, aura 271 +20% next LB/CL/ES 12 s, 8 s cooldown | 50.4 / 55.0 | 80.7 / 82.2 | fixed | debuff handler (share of LB/CL/ES casts within 12 s, incl. Maelstrom bolts); Windfury procs on it (ProcTypeMask 0x14) |
| Improved Ghost Wolf 2/2 | Ghost Wolf cast time | 0 / 0 | 0 / 0 | no DPS effect | UI note (manual) |
| Spirit Weapons 1/1 | parry, threat | 0 / 0 | 0 / 0 | no DPS effect | UI note (manual) |
| Mental Quickness 2/2 | aura 174/175: spell damage and healing = 30% Int | 2.3 / 2.4 | 5.5 / 5.4 | correct | Earth Shock and Maelstrom bolts use it |
| Improved Stormstrike 2/2 | DUMMY: regen while casting after Stormstrike, reset on dodge/parry | 0 / 0 | 0 / 0 | mana | UI note (manual) |
| Maelstrom Weapon 5/5 | DUMMY: 10 PPM stacks, −20% LB cast/cost per stack, 5 stacks | 0 / 0 | 16.3 / 16.5 | fixed | handler: a free instant Lightning Bolt per 5 stacks (expected value, both engines) |
| Rage of the Farseer 1/1 | aura 342 +30% attack speed 25 s, 3 min | 0 / 0 | 0 / 7.9 ± 5.2 | sim only | in the rotation as a burst |
| (Windfury Weapon) | enchant 1669: proc aura 439431 20%, 1.5 s internal cooldown, auto attacks and specials; 16361 333 AP, 2 attacks | hard-coded 20%/2/333, white hits only | from the data | fixed | `imbues.ts` |

## Restoration (HPS; rotation: Nature's Swiftness (burst), Riptide, Healing Wave)

Full spec: 744.4 HPS analytical, 741.4 simulated (unchanged).

| Talent (max) | Data | ΔHPS / sim (unchanged) | Verdict | Note |
|---|---|---|---|---|
| Improved Healing Wave 5/5 | −0.5 s Healing Wave | 115.5 / 117.4 | correct | — |
| Tidal Focus 5/5 | −5% heal cost, +5% hit | 0 (−11.9 mana/s) | mana (+hit for damage) | — |
| Mindfulness 3/3 | aura 134 50% regen while casting | 0 (−13.2 mana/s) | mana | UI note |
| Natural Grace 3/3 | threat | 0 | no HPS effect | UI note |
| Totemic Focus 5/5 | totem cost | 0 | no HPS effect | totems not in the rotation (L22) |
| Improved Reincarnation 2/2 | Reincarnation, +4% health | 0 | no HPS effect | UI note |
| Ancestral Healing 3/3 | armor after a heal crit | 0 | no HPS effect | UI note (manual) |
| Healing Focus 3/3 | pushback | 0 | no HPS effect | UI note |
| Water Shield 1/1 | 2% max mana per crit | 0 (−4.2 mana/s) | mana | handler (Phase 8) |
| Tidal Mastery 5/5 | +5% heal crit | 17.2 / 16.7 | correct | — |
| Restorative Totems 5/5 | Mana Spring +25%, Healing Stream +50% | 0 | no HPS effect | the totems are not in the rotation (L22) |
| Mana Tide Totem 1/1 | mana totem | 0 | mana | not modeled (L22) |
| Healing Way 3/3 | +25% Healing Wave | 138.6 / 138.9 | correct | — |
| Nature's Swiftness 1/1 | next nature spell instant | 0 / 1.2 | sim only | — |
| Purification 5/5 | +10% healing | 67.7 / 67.4 | correct | — |
| Riptide 1/1 | HoT 115 + 0.1 per 3 s; DUMMY direct part base 0 | −25.8 / −30.5 | correct | a Riptide GCD heals less than Healing Wave time; its DUMMY direct part (base 0, coefficient 0.214) is not modeled (Q86) |

The full audit output of all classes is regenerated with `npm run audit:talents`; the backlog of other classes is KNOWN_LIMITS L43.
