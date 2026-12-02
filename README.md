# talentcalc

A Classic-style talent calculator for **WoW Forever** that also calculates hit, crit and damage
per ability, weapon damage, pet damage and rotation DPS for your build.

Status: data pipeline (Phase 1), talent calculator (Phase 2), character, gear, buffs, target and derived stats (Phase 3) and the analytical damage engine (Phase 4: Damage panel with per-ability cards, DPS breakdown, DPS per reference target) and rotations and simulation (Phase 5: Rotation editor, Simulation panel with seeded Monte Carlo runs in a Web Worker) and pets (Phase 6: Pet panel for hunters and warlocks) and insight, levels and polish (Phase 7: talent DPS tooltips and heat map, stat weights, compare builds, level selector, mobile cards, accessibility checks, data refresh script) and healing, mana efficiency and leveling (Phase 8: Healing panel with HPS, overheal and injured targets, DPM/HPM, sustainable DPS/HPS, Leveling panel) complete. See [docs/PLAN.md](docs/PLAN.md).

| Doc | Contents |
|---|---|
| [PLAN](docs/PLAN.md) | Phases and progress tracker |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Stack, layout, data contracts |
| [CALC_MODEL](docs/CALC_MODEL.md) | Damage, hit and crit formulas |
| [DATA_SOURCES](docs/DATA_SOURCES.md) | Where game data comes from; research findings |
| [KNOWN_LIMITS](docs/KNOWN_LIMITS.md) | Missing features and simplifications, with fix ideas |
| [OPEN_QUESTIONS](docs/OPEN_QUESTIONS.md) | Assumptions to verify in game |
| [research/](docs/research/) | Generated dumps of every Forever talent tree and class spell |

## Data pipeline (Phase 1)
1. Fetch client tables:  tools/research/fetch_db2.sh 1.60.1.71139
2. (Optional, recommended) Fetch Classic Era items for the weapon fallback:
   tools/pipeline/fetch_era_items.sh 1.15.9.70576
3. Build:  python3 tools/pipeline/build_data.py --build 1.60.1.71139
   → data/generated/1.60.1.71139/ (committed). Never hand-edit generated files.
4. Test:   python3 -m unittest discover -s tools/pipeline/tests -t tools -v
Options: --include-hidden-nodes (flag-8 talents), --no-era-fallback, --date YYYY-MM-DD.
Hand-maintained inputs live in data/manual/ (every value tagged [VERIFY] until confirmed in game).
Review data/generated/<build>/report.json after every new build.

## Web app (Phases 2-5)
```
npm ci
npm run dev                       # open http://localhost:5173/talentcalc/
npm test                          # Vitest: data invariants, rules engine, URL codec, UI models
npm run e2e:install && npm run e2e   # Playwright smoke tests (desktop + mobile)
npm run build && npm run preview  # production build, served at http://localhost:4173/talentcalc/
npm run audit:talents -- --class shaman   # talent audit: DPS/HPS lost per talent (analytical + simulated), suspicious zeros
```
Builds are shareable by URL hash (`#v1.mage.60.0.<payload>` for talents only, `#v2...` when the character has race, weapons, bonus stats, buffs or a target set; see ARCHITECTURE). The **Rotation editor** (reorder, conditions, on/off, Based on / Reset) and the **Simulation panel** (Run simulation: DPS ± stdev, breakdown, resource graph, combat log) are below the Damage panel (Sim tab on mobile); an edited rotation and the sim settings are part of the shareable link. The **Pet panel** (hunters and warlocks: pet or demon, Demonic Sacrifice, "Pet scales with your stats" toggle) adds pet damage to the Damage and Simulation panels, and the pet is part of the shareable link. The **Healing panel** (healer specs and any rotation with a heal) and the collapsible **Leveling panel** (time to kill, mana per kill, downtime, kills per hour vs a same-level mob) are under the Damage panel; their settings are part of the link. Hover a talent for its DPS (next and last point), tick "Show the DPS of the next point on every talent" for a heat map, pick a **Level** (1-60), open **Stat weights** ("Simulate weights" for simulated EP) and **Compare builds** (pin A, edit B; the link shares both builds: `#<B>~<A>`). Screenshots: `docs/screenshots/`.

Data refresh: `python3 tools/refresh_build.py` (see DATA_SOURCES). The app is on Forever build 1.60.1.71139.

Feedback: a dismissible beta notice and a footer "Report a problem" link open a GitHub issue prefilled with the build link and data build; every panel has an error boundary with a reset and a crash report. Favicon and social preview (Open Graph) assets are in `public/` (regenerate with `tools/assets/`).

Deploy: `.github/workflows/deploy.yml` runs only on pushes to `main` (or manually). The repository currently has only the
`claude/...` branch, so create `main` / merge into it. Enable Pages once: *Settings -> Pages -> Build and deployment -> Source:
GitHub Actions*. The site is then served at `https://<owner>.github.io/talentcalc/`. If the repository is renamed, change `base`
in `vite.config.ts`.
