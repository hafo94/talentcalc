import { Component, type ErrorInfo, type ReactNode } from "react";
import { DATA_BUILD } from "@/data";
import { ReportLink } from "./ReportLink";
import { crashReport, issueUrl } from "./report";
import { resetBuild } from "./reset";
import styles from "./feedback.module.css";

/** Test hook: `?__crash=<scope>` makes the scope throw while rendering (used by the e2e test; harmless otherwise). */
export function CrashProbe({ scope }: { scope: string }) {
  if (new URLSearchParams(location.search).get("__crash") === scope) {
    throw new Error(`Test crash in ${scope}`);
  }
  return null;
}

interface Props {
  /** Shown in the message and the report ("the app", "the Stats panel"). */
  name: string;
  scope: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[talentcalc] ${this.props.name} crashed`, error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    const { name, scope, children } = this.props;
    if (!error) {
      return (
        <>
          <CrashProbe scope={scope} />
          {children}
        </>
      );
    }
    return (
      <div className={styles.crash} role="alert" data-testid={`crash-${scope}`}>
        <strong>Something went wrong in {name}.</strong>
        <p>
          Sorry about that. Your build link is unchanged, so you can copy it. Resetting this build clears the
          link and loads the defaults.
        </p>
        <details>
          <summary>Error details</summary>
          <pre
            className={styles.pre}
          >{`${error.name}: ${error.message}\n${(error.stack ?? "").split("\n").slice(0, 12).join("\n")}`}</pre>
        </details>
        <div className={styles.actions}>
          <button type="button" className={styles.button} onClick={resetBuild}>
            Reset this build
          </button>
          <ReportLink
            className={styles.button}
            testId={`crash-report-${scope}`}
            build={() => issueUrl(crashReport(error, location.href, DATA_BUILD, name))}
          >
            Report a problem
          </ReportLink>
        </div>
      </div>
    );
  }
}
