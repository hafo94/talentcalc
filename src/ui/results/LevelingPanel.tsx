import { PULL_SEC } from "@/engine/leveling";
import { useCharacter } from "@/state/character";
import { fmtDec1, fmtInt } from "@/ui/stats/format";
import { useDerived } from "@/ui/stats/useDerived";
import { levelingRows } from "./healText";
import styles from "./DamagePanel.module.css";

/** Phase 8: time to kill and downtime against a same-level mob, collapsible like the stat weights. */
export function LevelingPanel() {
  const d = useDerived();
  const setHeal = useCharacter((s) => s.setHeal);
  if (!d.ok || !d.leveling) return null;
  const v = d.leveling;
  const r = v.result;
  return (
    <section className={styles.panel} data-testid="leveling-panel" aria-labelledby="leveling-title">
      <details>
        <summary className={styles.summaryToggle} data-testid="leveling-toggle">
          <h2 id="leveling-title" className={styles.titleInline}>
            Leveling
          </h2>
        </summary>
        <p className={styles.line}>
          One level-{v.mob.level} mob ({fmtInt(v.mob.health)} health, {fmtDec1(v.mob.autoAttackDps)} damage
          per second before armor) with {v.solo ? "the spec's solo damage spells" : "the rotation"} (
          {v.rotationLabel}
          ): {fmtDec1(v.dps)} DPS. Food and drink of your level ({r?.rest.items ?? "–"}), {PULL_SEC} s to find
          the next mob. All [VERIFY].
        </p>
        {v.selfHealName && (
          <label className={styles.line}>
            <input
              type="checkbox"
              data-testid="leveling-selfheal"
              checked={v.useSelfHeal}
              onChange={(e) => setHeal({ selfHeal: e.target.checked })}
            />{" "}
            Heal yourself with {v.selfHealName} instead of eating
          </label>
        )}
        {r ? (
          <table className={styles.table} data-testid="leveling-table">
            <caption>Per kill of a same-level mob</caption>
            <tbody>
              {levelingRows(v).map((x) => (
                <tr key={x.id} data-testid={`leveling-${x.id}`}>
                  <th scope="row">{x.label}</th>
                  <td>{x.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className={styles.line}>The rotation deals no damage.</p>
        )}
      </details>
    </section>
  );
}
