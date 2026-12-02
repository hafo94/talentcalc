import { useState, type ReactNode } from "react";
import { DATA_BUILD, manifest } from "@/data";
import { useCalc } from "@/state/store";
import { CharacterPanel } from "@/ui/character/CharacterPanel";
import { DamagePanel } from "@/ui/results/DamagePanel";
import { HealingPanel } from "@/ui/results/HealingPanel";
import { LevelingPanel } from "@/ui/results/LevelingPanel";
import { ComparePanel } from "@/ui/results/ComparePanel";
import { WeightsPanel } from "@/ui/results/WeightsPanel";
import { OUTDATED_AFTER_DAYS, dataAgeDays } from "@/ui/common/dataAge";
import { BetaNotice } from "@/ui/feedback/BetaNotice";
import { ErrorBoundary } from "@/ui/feedback/ErrorBoundary";
import { ReportLink } from "@/ui/feedback/ReportLink";
import { useMediaQuery } from "@/ui/common/useMediaQuery";
import { RotationEditor } from "@/ui/rotation/RotationEditor";
import { SimPanel } from "@/ui/sim/SimPanel";
import { StatsPanel } from "@/ui/stats/StatsPanel";
import { ClassPicker } from "@/ui/talents/ClassPicker";
import { TalentCalculator } from "@/ui/talents/TalentCalculator";
import styles from "./App.module.css";

/** One error boundary per major panel: a crash in one panel leaves the rest of the page working. */
function Panel({ scope, name, children }: { scope: string; name: string; children: ReactNode }) {
  return (
    <ErrorBoundary scope={scope} name={name}>
      {children}
    </ErrorBoundary>
  );
}

type Section = "Talents" | "Gear" | "Stats" | "Damage" | "Sim";
const SECTIONS: Section[] = ["Talents", "Gear", "Stats", "Damage", "Sim"];

const DATA_AGE = dataAgeDays(manifest.generatedAt, Date.now());

export function App() {
  const classToken = useCalc((s) => s.classToken);
  const status = useCalc((s) => s.status);
  const desktop = useMediaQuery("(min-width: 980px)");
  const [section, setSection] = useState<Section>("Talents");
  const notice = useCalc((s) => s.notice);
  const dismissNotice = useCalc((s) => s.dismissNotice);
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>WoW Forever Talent Calculator</h1>
      <BetaNotice />
      <ClassPicker />
      {notice && (
        <div className={styles.notice} role="status" data-testid="notice">
          <span>{notice}</span>
          <button type="button" className={styles.dismiss} aria-label="Dismiss" onClick={dismissNotice}>
            ×
          </button>
        </div>
      )}
      {!desktop && classToken && (
        <div className={styles.sections} role="tablist" aria-label="Sections">
          {SECTIONS.map((name) => (
            <button
              key={name}
              type="button"
              role="tab"
              aria-selected={section === name}
              className={styles.section}
              onClick={() => setSection(name)}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {(desktop || !classToken || section === "Talents") && (
        <Panel scope="talents" name="the talent trees">
          <TalentCalculator />
        </Panel>
      )}
      {classToken && status === "ready" && desktop && (
        <>
          <div className={styles.panels}>
            <Panel scope="character" name="the Character panel">
              <CharacterPanel />
            </Panel>
            <Panel scope="stats" name="the Stats panel">
              <StatsPanel />
            </Panel>
          </div>
          <Panel scope="damage" name="the Damage panel">
            <DamagePanel />
          </Panel>
          <Panel scope="healing" name="the Healing panel">
            <HealingPanel />
          </Panel>
          <Panel scope="leveling" name="the Leveling panel">
            <LevelingPanel />
          </Panel>
          <Panel scope="weights" name="the Stat weights panel">
            <WeightsPanel />
          </Panel>
          <Panel scope="compare" name="the Compare panel">
            <ComparePanel />
          </Panel>
          <div className={styles.panels}>
            <Panel scope="rotation" name="the Rotation editor">
              <RotationEditor />
            </Panel>
            <Panel scope="sim" name="the Simulator">
              <SimPanel />
            </Panel>
          </div>
        </>
      )}
      {classToken && status === "ready" && !desktop && section === "Gear" && (
        <Panel scope="character" name="the Character panel">
          <CharacterPanel />
        </Panel>
      )}
      {classToken && status === "ready" && !desktop && section === "Stats" && (
        <Panel scope="stats" name="the Stats panel">
          <StatsPanel />
        </Panel>
      )}
      {classToken && status === "ready" && !desktop && section === "Damage" && (
        <>
          <Panel scope="damage" name="the Damage panel">
            <DamagePanel />
          </Panel>
          <Panel scope="healing" name="the Healing panel">
            <HealingPanel />
          </Panel>
          <Panel scope="leveling" name="the Leveling panel">
            <LevelingPanel />
          </Panel>
          <Panel scope="weights" name="the Stat weights panel">
            <WeightsPanel />
          </Panel>
          <Panel scope="compare" name="the Compare panel">
            <ComparePanel />
          </Panel>
        </>
      )}
      {classToken && status === "ready" && !desktop && section === "Sim" && (
        <>
          <Panel scope="rotation" name="the Rotation editor">
            <RotationEditor />
          </Panel>
          <Panel scope="sim" name="the Simulator">
            <SimPanel />
          </Panel>
        </>
      )}
      <footer className={styles.footer}>
        <span data-testid="data-build">
          Data: WoW Forever build {DATA_BUILD} · generated {manifest.generatedAt}
        </span>
        {DATA_AGE > OUTDATED_AFTER_DAYS && (
          <span className={styles.outdated} data-testid="data-outdated">
            {" "}
            · The data is {DATA_AGE} days old: a newer Forever build may change some numbers
          </span>
        )}{" "}
        ·{" "}
        <ReportLink className={styles.footerLink} testId="footer-report">
          Report a problem
        </ReportLink>{" "}
        · Icons and art © Blizzard Entertainment
      </footer>
    </div>
  );
}
