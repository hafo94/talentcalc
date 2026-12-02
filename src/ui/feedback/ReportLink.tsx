import { useState, type ReactNode } from "react";
import { DATA_BUILD } from "@/data";
import { issueUrl, wrongNumberReport } from "./report";

/** "Report it" / "Report a problem": the href is refreshed when the link is hovered, focused or clicked, because the build link (the hash) changes as the user edits. */
export function ReportLink({
  children,
  className,
  testId,
  build = () => issueUrl(wrongNumberReport(location.href, DATA_BUILD)),
}: {
  children: ReactNode;
  className?: string;
  testId?: string;
  build?: () => string;
}) {
  const [href, setHref] = useState(build);
  const refresh = () => setHref(build());
  return (
    <a
      href={href}
      className={className}
      data-testid={testId}
      target="_blank"
      rel="noopener noreferrer"
      onPointerEnter={refresh}
      onFocus={refresh}
      onClick={(e) => {
        e.currentTarget.href = build();
      }}
    >
      {children}
    </a>
  );
}
