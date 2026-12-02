import { useState } from "react";
import { ReportLink } from "./ReportLink";
import styles from "./feedback.module.css";

const KEY = "talentcalc.betaNoticeDismissed";

function wasDismissed(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function remember(): void {
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    /* storage blocked: the notice only stays hidden for this visit */
  }
}

/** Slim, dismissible "beta" notice under the title. The dismissal is remembered per viewer when storage works. */
export function BetaNotice() {
  const [hidden, setHidden] = useState(wasDismissed);
  if (hidden) return null;
  return (
    <div className={styles.beta} role="region" aria-label="Beta notice" data-testid="beta-notice">
      <span>
        Beta: many numbers are not yet confirmed in game. Found something wrong?{" "}
        <ReportLink className={styles.link} testId="beta-report">
          Report it
        </ReportLink>
      </span>
      <button
        type="button"
        className={styles.dismiss}
        aria-label="Dismiss the beta notice"
        onClick={() => {
          remember();
          setHidden(true);
        }}
      >
        ×
      </button>
    </div>
  );
}
