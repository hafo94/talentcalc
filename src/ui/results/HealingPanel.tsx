import type { AbilityResult } from "@/engine/abilities";
import { HEAL_LIMITS, useCharacter } from "@/state/character";
import type { Derived } from "@/state/derived";
import { AbilityCard } from "@/ui/abilities/AbilityCard";
import abilityStyles from "@/ui/abilities/Abilities.module.css";
import { fmtDec1, fmtDec2, fmtPct } from "@/ui/stats/format";
import { useDerived } from "@/ui/stats/useDerived";
import { manaText } from "./healText";
import { slug } from "./slug";
import styles from "./DamagePanel.module.css";

type Ok = Extract<Derived, { ok: true }>;

/** Phase 9: charges of the rotation's Prayer of Mending (0 without it): its effect 1. */
function mendingCharges(d: Ok): number {
  const a = d.damage?.result.abilities.find((x) => x.available && x.key === "Prayer of Mending");
  return a && a.available ? (a.spell.effects.find((e) => e.index === 1)?.base ?? 0) : 0;
}

function Settings({ mending }: { mending: number }) {
  const heal = useCharacter((s) => s.heal);
  const setHeal = useCharacter((s) => s.setHeal);
  const [lo, hi] = HEAL_LIMITS.overhealPct;
  return (
    <div className={styles.actionsRow}>
      <label htmlFor="heal-overheal" className={styles.line}>
        Overheal %
      </label>
      <input
        id="heal-overheal"
        type="number"
        data-testid="heal-overheal"
        min={lo}
        max={hi}
        step={5}
        value={heal.overhealPct}
        onChange={(e) => setHeal({ overhealPct: Number(e.target.value) || 0 })}
      />
      <label htmlFor="heal-targets" className={styles.line}>
        Injured targets in range
      </label>
      <select
        id="heal-targets"
        data-testid="heal-targets"
        value={heal.targets}
        onChange={(e) => setHeal({ targets: Number(e.target.value) })}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
      {mending > 0 && (
        <>
          <label htmlFor="heal-mending" className={styles.line}>
            Prayer of Mending heals
          </label>
          <select
            id="heal-mending"
            data-testid="heal-mending"
            value={heal.mendingHeals ?? 0}
            onChange={(e) => setHeal({ mendingHeals: Number(e.target.value) })}
          >
            <option value={0}>All {mending}</option>
            {Array.from({ length: mending - 1 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );
}

function Breakdown({ d }: { d: Ok }) {
  const r = d.damage!.result.rotation;
  const rows = r.casts.filter((c) => c.healingPerMinute > 0).sort((a, b) => b.hps - a.hps);
  return (
    <table className={styles.table} data-testid="hps-breakdown">
      <caption>Healing per second by spell (after overheal, per minute averages)</caption>
      <thead>
        <tr>
          <th>Spell</th>
          <th>Per minute</th>
          <th>HPS</th>
          <th>Share</th>
          <th>Healing per mana</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.key} data-testid={`hps-row-${slug(c.key)}`}>
            <td>{c.key}</td>
            <td>{fmtDec2(c.perMinute)}</td>
            <td>{fmtDec1(c.hps)}</td>
            <td>{fmtPct(r.effectiveHps > 0 ? (c.hps / r.effectiveHps) * 100 : 0)}</td>
            <td>{c.ability.hpm === null ? "–" : fmtDec2(c.ability.hpm)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Phase 8: healing of the rotation (shown when it has a heal): HPS, settings, mana, breakdown and heal cards. */
export function HealingPanel() {
  const d = useDerived();
  if (!d.ok || !d.damage) return null;
  const { result } = d.damage;
  const heals = result.abilities.filter((a): a is AbilityResult => a.available && a.heals);
  if (heals.length === 0) return null;
  const r = result.rotation;
  const perMinute = new Map(r.casts.map((c) => [c.key, c.perMinute]));
  const overheal = d.damage ? result.ctx.heal.overhealPct : 0;
  return (
    <section className={styles.panel} data-testid="healing-panel" aria-labelledby="healing-title">
      <h2 className={styles.title} id="healing-title">
        Healing
      </h2>
      <div className={styles.summary}>
        <span className={styles.dps} data-testid="hps-total">
          {fmtDec1(r.effectiveHps)}
        </span>
        <span className={styles.unit}>HPS</span>
        <span className={styles.rotation}>
          {fmtDec1(r.hps)} before {overheal}% overheal · analytical average
        </span>
      </div>
      <Settings mending={mendingCharges(d)} />
      <p className={styles.line} data-testid="heal-mana">
        {r.mana ? manaText(r.mana, "HPS") : "No mana cost"}
        {r.mana && r.mana.hpm > 0 ? ` · ${fmtDec2(r.mana.hpm)} healing per mana` : ""}
      </p>
      <Breakdown d={d} />
      <div className={abilityStyles.grid}>
        {heals.map((a) => (
          <AbilityCard key={a.key} a={a} perMinute={perMinute.get(a.key) ?? null} />
        ))}
      </div>
    </section>
  );
}
